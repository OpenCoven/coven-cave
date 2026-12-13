import { randomUUID } from "node:crypto";
import { execFileSync, spawn } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import {
  link as linkFile,
  mkdir,
  readFile,
  stat,
  unlink,
  writeFile,
} from "node:fs/promises";
import { homedir } from "node:os";
import { createServer } from "node:net";
import path from "node:path";
import { CAVE_PORTS } from "../../scripts/ports.mjs";
import { signMobileAccessToken } from "./mobile-access-token.ts";
import { scrubSidecarInternalEnv } from "./child-spawn-env.ts";
import { appTokenTtlMs } from "./mobile-token-refresh.ts";
import {
  BoundedProcessOutput,
  safeProcessErrorMessage,
  terminateProcessTree,
} from "./process-execution.ts";

export const MOBILE_INVITE_TTL_MS = 8 * 60 * 60 * 1000;
const TAILSCALE_SERVE_LEASE_VERSION = 1;
const TAILSCALE_SERVE_LEASE_FILE = "tailscale-serve-ownership.lock";
const TAILSCALE_SERVE_LEASE_TIMEOUT_MS = 1_500;
const TAILSCALE_SERVE_LEASE_POLL_MS = 50;
const TAILSCALE_SERVE_RECLAMATION_PORT = 61_987;
const TAILSCALE_SERVE_RECLAMATION_TIMEOUT_MS = 500;

type TailscaleServeLeaseRecord = {
  version: number;
  pid: number;
  token: string;
};

type TailscaleServeLeaseFileSystem = {
  mkdir(path: string, options?: { recursive?: boolean; mode?: number }): Promise<unknown>;
  writeFile(
    path: string,
    content: string,
    options?: { flag?: string; mode?: number },
  ): Promise<unknown>;
  link(source: string, destination: string): Promise<unknown>;
  readFile(path: string, encoding: "utf8"): Promise<string>;
  stat(path: string): Promise<{ dev: number; ino: number }>;
  unlink(path: string): Promise<unknown>;
};

export type TailscaleServeLease = {
  release(): Promise<void>;
};

type TailscaleServeReclamationFence = {
  release(): Promise<void>;
};

type AcquireTailscaleServeLeaseOptions = {
  path?: string;
  fs?: TailscaleServeLeaseFileSystem;
  pid?: number;
  token?: string;
  isProcessAlive?: (pid: number) => boolean;
  now?: () => number;
  sleep?: (milliseconds: number) => Promise<void>;
  timeoutMs?: number;
  pollMs?: number;
  acquireReclamationFence?: () => Promise<TailscaleServeReclamationFence | null>;
};

const tailscaleServeLeaseFs: TailscaleServeLeaseFileSystem = {
  mkdir,
  writeFile,
  link: linkFile,
  readFile: (file, encoding) => readFile(file, encoding),
  stat,
  unlink,
};

function nodeErrorCode(error: unknown): string | null {
  if (!error || typeof error !== "object" || !("code" in error)) return null;
  return typeof error.code === "string" ? error.code : null;
}

function parseTailscaleServeLeaseRecord(raw: string): TailscaleServeLeaseRecord | null {
  try {
    const value = JSON.parse(raw) as Partial<TailscaleServeLeaseRecord>;
    if (
      value.version !== TAILSCALE_SERVE_LEASE_VERSION
      || !Number.isSafeInteger(value.pid)
      || (value.pid ?? 0) <= 0
      || (value.pid ?? 0) > 2_147_483_647
      || typeof value.token !== "string"
      || !/^[A-Za-z0-9-]{1,128}$/.test(value.token)
    ) {
      return null;
    }
    return {
      version: value.version,
      pid: value.pid,
      token: value.token,
    } as TailscaleServeLeaseRecord;
  } catch {
    return null;
  }
}

function tailscaleServeLeaseCandidatePath(
  leasePath: string,
  record: TailscaleServeLeaseRecord,
): string {
  return `${leasePath}.${record.pid}.${record.token}.owner`;
}

function processIsAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return nodeErrorCode(error) === "EPERM";
  }
}

async function unlinkIfPresent(
  fs: TailscaleServeLeaseFileSystem,
  file: string,
): Promise<void> {
  try {
    await fs.unlink(file);
  } catch (error) {
    if (nodeErrorCode(error) !== "ENOENT") throw error;
  }
}

type RecoverStaleTailscaleServeLeaseOptions = {
  fs: TailscaleServeLeaseFileSystem;
  path: string;
  isProcessAlive: (pid: number) => boolean;
  acquireReclamationFence?: () => Promise<TailscaleServeReclamationFence | null>;
};

async function acquireTailscaleServeReclamationFence():
  Promise<TailscaleServeReclamationFence | null> {
  return new Promise((resolve) => {
    const server = createServer();
    let settled = false;
    const finish = (value: TailscaleServeReclamationFence | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(value);
    };
    const timer = setTimeout(() => {
      try {
        server.close();
      } catch {
        // A bind that has not completed has no listener to close yet.
      }
      finish(null);
    }, TAILSCALE_SERVE_RECLAMATION_TIMEOUT_MS);
    server.once("error", () => finish(null));
    server.listen({
      host: "127.0.0.1",
      port: TAILSCALE_SERVE_RECLAMATION_PORT,
      exclusive: true,
    }, () => {
      if (settled) {
        server.close();
        return;
      }
      server.unref();
      finish({
        release: () => new Promise<void>((released) => {
          server.close(() => released());
        }),
      });
    });
  });
}

export async function recoverStaleTailscaleServeLease({
  fs,
  path: leasePath,
  isProcessAlive,
  acquireReclamationFence = acquireTailscaleServeReclamationFence,
}: RecoverStaleTailscaleServeLeaseOptions): Promise<boolean> {
  let expectedRecord: TailscaleServeLeaseRecord;
  let expectedStat: { dev: number; ino: number };
  try {
    const [raw, stats] = await Promise.all([
      fs.readFile(leasePath, "utf8"),
      fs.stat(leasePath),
    ]);
    const record = parseTailscaleServeLeaseRecord(raw);
    if (!record || isProcessAlive(record.pid)) return false;
    expectedRecord = record;
    expectedStat = stats;
  } catch {
    return false;
  }

  const fence = await acquireReclamationFence();
  if (!fence) return false;
  try {
    const [currentRaw, currentStat] = await Promise.all([
      fs.readFile(leasePath, "utf8"),
      fs.stat(leasePath),
    ]);
    const currentRecord = parseTailscaleServeLeaseRecord(currentRaw);
    if (
      !currentRecord
      || currentRecord.pid !== expectedRecord.pid
      || currentRecord.token !== expectedRecord.token
      || currentStat.dev !== expectedStat.dev
      || currentStat.ino !== expectedStat.ino
      || isProcessAlive(currentRecord.pid)
    ) {
      return false;
    }
    await fs.unlink(leasePath);
    await unlinkIfPresent(fs, tailscaleServeLeaseCandidatePath(leasePath, currentRecord));
    return true;
  } catch {
    return false;
  } finally {
    await fence.release().catch(() => undefined);
  }
}

export function tailscaleServeLeasePath(home = homedir()): string {
  return path.join(/* turbopackIgnore: true */ home, ".coven", "cave", TAILSCALE_SERVE_LEASE_FILE);
}

// Rust uses the same record and path. Linking a fully-written unique owner
// file makes acquisition atomic without a Node-native flock dependency; a
// dead PID is recovered only while both runtimes hold the same OS-released
// loopback fence and recheck the record and inode.
export async function acquireTailscaleServeLease(
  options: AcquireTailscaleServeLeaseOptions = {},
): Promise<TailscaleServeLease | null> {
  const leasePath = options.path ?? tailscaleServeLeasePath();
  const fs = options.fs ?? tailscaleServeLeaseFs;
  const pid = options.pid ?? process.pid;
  const token = options.token ?? randomUUID();
  const isProcessAlive = options.isProcessAlive ?? processIsAlive;
  const now = options.now ?? Date.now;
  const sleep = options.sleep ?? ((milliseconds) =>
    new Promise<void>((resolve) => setTimeout(resolve, milliseconds)));
  const timeoutMs = options.timeoutMs ?? TAILSCALE_SERVE_LEASE_TIMEOUT_MS;
  const pollMs = options.pollMs ?? TAILSCALE_SERVE_LEASE_POLL_MS;
  const acquireReclamationFence =
    options.acquireReclamationFence ?? acquireTailscaleServeReclamationFence;
  const record: TailscaleServeLeaseRecord = {
    version: TAILSCALE_SERVE_LEASE_VERSION,
    pid,
    token,
  };
  const candidatePath = tailscaleServeLeaseCandidatePath(leasePath, record);
  const deadline = now() + Math.max(0, timeoutMs);

  try {
    await fs.mkdir(path.dirname(leasePath), { recursive: true, mode: 0o700 });
    await fs.writeFile(candidatePath, `${JSON.stringify(record)}\n`, {
      flag: "wx",
      mode: 0o600,
    });
  } catch {
    await unlinkIfPresent(fs, candidatePath).catch(() => undefined);
    return null;
  }

  while (true) {
    try {
      await fs.link(candidatePath, leasePath);
      let released = false;
      return {
        async release() {
          if (released) return;
          released = true;
          try {
            const current = parseTailscaleServeLeaseRecord(
              await fs.readFile(leasePath, "utf8"),
            );
            if (current?.pid === pid && current.token === token) {
              await unlinkIfPresent(fs, leasePath);
            }
          } catch {
            // A missing or replaced lock is already released from this owner's perspective.
          }
          await unlinkIfPresent(fs, candidatePath).catch(() => undefined);
        },
      };
    } catch (error) {
      if (nodeErrorCode(error) !== "EEXIST") {
        await unlinkIfPresent(fs, candidatePath).catch(() => undefined);
        return null;
      }
    }

    if (await recoverStaleTailscaleServeLease({
      fs,
      path: leasePath,
      isProcessAlive,
      acquireReclamationFence,
    })) {
      continue;
    }
    if (now() >= deadline) {
      await unlinkIfPresent(fs, candidatePath).catch(() => undefined);
      return null;
    }
    await sleep(Math.max(1, Math.min(pollMs, deadline - now())));
  }
}

export function serveRouteFailure({
  backendUrl,
  serveError,
  statusError,
  routeReason,
}: {
  backendUrl: string;
  serveError?: string | null;
  statusError?: string | null;
  routeReason?: string | null;
}) {
  const guidance =
    `Tailscale Serve did not publish ${backendUrl}. ` +
    "Enable HTTPS for this tailnet at https://login.tailscale.com/admin/dns, then retry.";
  const stderr = serveError?.trim() || statusError?.trim() || undefined;
  const reason = routeReason?.trim();
  return {
    error: [stderr, reason, guidance].filter(Boolean).join(" "),
    stderr,
  };
}

type TailscaleServeStatus = {
  TCP?: Record<string, Record<string, unknown>>;
  Web?: Record<
    string,
    {
      Handlers?: Record<
        string,
        {
          Proxy?: string;
        }
      >;
    }
  >;
  Services?: unknown;
  AllowFunnel?: unknown;
  Foreground?: unknown;
};

type ServeRouteInspection = {
  httpsUrl: string | null;
  hasNonHttpsRoute: boolean;
};

export type ServeProxyBackend =
  | {
      kind: "loopback";
      raw: string;
      target: string;
    }
  | {
      kind: "protected";
      raw: string;
    };

export type ServeOwnershipAssessment = {
  kind: "owned" | "takeover" | "conflict";
  targets: string[];
};

export type TailscaleServeCommandResult = {
  ok: boolean;
  status: number | null;
  stdout: string;
  stderr: string;
  cleanupFailed: boolean;
};

const TAILSCALE_TIMED_OUT = "Tailscale command timed out";
const TAILSCALE_TERMINATION_FAILED =
  "Tailscale command timed out and its process tree could not be stopped";

export async function runTailscaleCommand(
  args: string[],
  timeoutMs = 8000,
): Promise<TailscaleServeCommandResult> {
  const first = await runTailscaleCommandOnce(args, timeoutMs);
  if (first.ok || first.cleanupFailed || first.stderr !== TAILSCALE_TIMED_OUT) return first;
  return runTailscaleCommandOnce(args, timeoutMs);
}

function runTailscaleCommandOnce(
  args: string[],
  timeoutMs = 8000,
): Promise<TailscaleServeCommandResult> {
  return new Promise((resolve) => {
    const bin = tailscaleBin();
    const child = spawn(/* turbopackIgnore: true */ bin, args, {
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
      env: tailscaleSpawnEnv(),
      detached: process.platform !== "win32",
    });
    const stdout = new BoundedProcessOutput(64 * 1024);
    const stderr = new BoundedProcessOutput(64 * 1024);
    let settled = false;
    let timedOut = false;
    const finish = (result: TailscaleServeCommandResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(result);
    };
    const timer = setTimeout(async () => {
      timedOut = true;
      const terminated = await terminateProcessTree(child);
      finish({
        ok: false,
        status: null,
        stdout: stdout.text(),
        stderr: terminated ? TAILSCALE_TIMED_OUT : TAILSCALE_TERMINATION_FAILED,
        cleanupFailed: !terminated,
      });
    }, timeoutMs);

    child.stdout.on("data", (chunk) => {
      stdout.append(chunk);
    });
    child.stderr.on("data", (chunk) => {
      stderr.append(chunk);
    });
    child.on("error", (error) => {
      if (timedOut) return;
      const missing = (error as NodeJS.ErrnoException).code === "ENOENT";
      finish({
        ok: false,
        status: null,
        stdout: stdout.text(),
        stderr: missing
          ? "Tailscale CLI not found. Install Tailscale or set TAILSCALE_BIN to the tailscale executable."
          : safeProcessErrorMessage(error, "Tailscale CLI"),
        cleanupFailed: false,
      });
    });
    child.on("close", (status) => {
      if (timedOut) return;
      finish({
        ok: status === 0,
        status,
        stdout: stdout.text(),
        stderr: stderr.text(),
        cleanupFailed: false,
      });
    });
  });
}

type TailscaleServeOperationOptions = {
  backendUrl: string;
  runTailscale: (args: string[]) => Promise<TailscaleServeCommandResult>;
  probeBackend: (target: string) => Promise<boolean>;
  acquireLease?: () => Promise<TailscaleServeLease | null>;
  env?: Record<string, string | undefined>;
  afterVerifiedRouteRemoval?: () => void | Promise<void>;
  afterVerifiedRemoval?: () => void | Promise<void>;
};

type TailscaleServeOperationFailure =
  | { kind: "busy" }
  | { kind: "cleanup-failed"; stderr: string }
  | { kind: "process-cleanup-failed"; stderr: string }
  | { kind: "finalization-failed"; stderr: string }
  | { kind: "status-failed"; stderr: string }
  | { kind: "status-malformed"; stderr: string };

export type TailscaleServeClaimResult =
  | TailscaleServeOperationFailure
  | { kind: "conflict"; targets: string[] }
  | { kind: "owned"; status: unknown }
  | { kind: "claimed"; status: unknown; warning?: string }
  | { kind: "verification-failed"; status: unknown; stderr: string };

export type TailscaleServeResetResult =
  | TailscaleServeOperationFailure
  | { kind: "not-owned"; targets: string[] }
  | { kind: "reset-failed"; stderr: string; status: unknown }
  | { kind: "verification-failed"; status: unknown }
  | { kind: "removed"; alreadyAbsent: boolean };

export function serveResetAllowsCredentialRetirement(
  result: Pick<TailscaleServeResetResult, "kind">,
): boolean {
  return result.kind === "removed";
}

export function parseTailscaleServeStatus(
  raw: string,
): { value: unknown } | { error: string } {
  const trimmed = raw.trim();
  if (!trimmed) return { value: {} };
  try {
    return { value: JSON.parse(trimmed) };
  } catch {
    const start = trimmed.indexOf("{");
    const end = trimmed.lastIndexOf("}");
    if (start !== -1 && end > start) {
      try {
        return { value: JSON.parse(trimmed.slice(start, end + 1)) };
      } catch {
        // Fall through to the bounded diagnostic.
      }
    }
    return { error: trimmed.slice(0, 500) };
  }
}

function parseServeEndpoint(host: string) {
  const trimmed = host.trim();
  const candidate = /^[a-z][a-z\d+.-]*:\/\//i.test(trimmed)
    ? trimmed
    : `https://${trimmed}`;
  try {
    const url = new URL(candidate);
    return { host: url.host.replace(/:443$/, ""), port: url.port || "443" };
  } catch {
    return { host: trimmed.replace(/:443$/, ""), port: trimmed.match(/:(\d+)$/)?.[1] ?? "443" };
  }
}

function serveRouteProtocol(status: TailscaleServeStatus, host: string, port: string) {
  const scheme = host.match(/^([a-z][a-z\d+.-]*):\/\//i)?.[1].toLowerCase();
  const tcp = status.TCP?.[port];
  if (tcp && typeof tcp === "object") {
    const isHttps = tcp.HTTPS === true;
    const isHttp = tcp.HTTP === true;
    if (isHttps && !isHttp) return scheme === "http" ? ("unknown" as const) : ("https" as const);
    if (isHttp && !isHttps) return scheme === "https" ? ("unknown" as const) : ("http" as const);
    return "unknown" as const;
  }

  if (scheme === "https") return "https" as const;
  if (scheme === "http") return "http" as const;

  // A host key without an explicit port is the normal HTTPS Serve shape. For
  // non-443 routes, an absent protocol declaration is not enough evidence to
  // mint an HTTPS URL: it may be an HTTP-only listener.
  return port === "443" ? ("https" as const) : ("unknown" as const);
}

export function normalizeLoopbackBackendUrl(
  value: string | null | undefined,
): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    const hostname = url.hostname.toLowerCase();
    if (url.protocol !== "http:") return null;
    if (!["127.0.0.1", "localhost", "::1", "[::1]"].includes(hostname)) return null;
    return url.origin;
  } catch {
    return null;
  }
}

// Normalize cosmetic URL differences without collapsing distinct loopback
// address families. IPv4, IPv6, and localhost can reach different processes
// even when their ports match.
function normalizedLoopbackProxyTarget(target: string): string | null {
  try {
    const url = new URL(target.trim());
    const hostname = url.hostname.toLowerCase();
    if (url.protocol !== "http:") return null;
    if (!["127.0.0.1", "localhost", "::1", "[::1]"].includes(hostname)) return null;
    if (url.username || url.password || url.search || url.hash) return null;
    return url.origin;
  } catch {
    return null;
  }
}

function isLocalhostBackend(target: string): boolean {
  try {
    return new URL(target).hostname.toLowerCase() === "localhost";
  } catch {
    return false;
  }
}

export function packagedServeMayTakeOverHealthyLoopback(
  backendUrl: string,
  env: Record<string, string | undefined> = process.env,
): boolean {
  const backend = normalizedLoopbackProxyTarget(backendUrl);
  if (env.COVEN_CAVE_BUNDLE !== "1" || !backend) return false;
  const productionPort = String(CAVE_PORTS.production);
  return env.PORT?.trim() === productionPort && new URL(backend).port === productionPort;
}

function normalizeProxyTarget(target: string) {
  return normalizedLoopbackProxyTarget(target) ?? target.trim().replace(/\/+$/, "");
}

function serveStatusWebPort(host: string): string | null {
  const match = host.trim().match(/:(\d+)$/);
  if (!match) return null;
  const port = Number(match[1]);
  return Number.isInteger(port) && port >= 1 && port <= 65_535
    ? String(port)
    : null;
}

function isExpectedWebTcpListener(config: unknown): boolean {
  if (!config || typeof config !== "object" || Array.isArray(config)) return false;
  const typed = config as Record<string, unknown>;
  if (Object.keys(typed).some((key) => key !== "HTTP" && key !== "HTTPS")) return false;
  if ("HTTP" in typed && typeof typed.HTTP !== "boolean") return false;
  if ("HTTPS" in typed && typeof typed.HTTPS !== "boolean") return false;
  return (typed.HTTP === true) !== (typed.HTTPS === true);
}

function appendProtectedNonEmptySetting(
  backends: ServeProxyBackend[],
  status: TailscaleServeStatus,
  field: "Services" | "AllowFunnel" | "Foreground",
) {
  const value = status[field];
  if (value === undefined) return;
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    backends.push({ kind: "protected", raw: `<malformed ${field}>` });
    return;
  }
  if (Object.keys(value).length > 0) {
    backends.push({ kind: "protected", raw: `<protected ${field}>` });
  }
}

const CAVE_SERVE_HTTPS_PORT = "443";

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

/**
 * The part of a node's Serve config that Cave may own: the HTTPS listener on
 * :443, plus any listener whose handlers proxy to this backend. Other ports
 * belong to other apps on the same node (#6518), so Cave neither judges
 * ownership by them nor removes them. An entry without a readable port stays
 * in scope, so malformed config keeps failing closed.
 */
export function caveServeScope(status: unknown, backendUrl: string): unknown {
  if (!isPlainRecord(status)) return status;
  const { Web: web, TCP: tcp, AllowFunnel: funnel } = status;
  if (
    (web !== undefined && !isPlainRecord(web))
    || (tcp !== undefined && !isPlainRecord(tcp))
    || (funnel !== undefined && !isPlainRecord(funnel))
  ) {
    return status;
  }
  const desired = normalizedLoopbackProxyTarget(backendUrl);
  const ports = new Set([CAVE_SERVE_HTTPS_PORT]);
  for (const [host, config] of Object.entries(web ?? {})) {
    const port = serveStatusWebPort(host);
    const handlers = isPlainRecord(config) ? config.Handlers : undefined;
    if (!port || !desired || !isPlainRecord(handlers)) continue;
    const proxiesHere = Object.values(handlers).some((handler) =>
      isPlainRecord(handler)
      && typeof handler.Proxy === "string"
      && normalizedLoopbackProxyTarget(handler.Proxy) === desired);
    if (proxiesHere) ports.add(port);
  }
  const inScope = (port: string | null) => port === null || ports.has(port);
  const scoped: Record<string, unknown> = { ...status };
  if (web) {
    scoped.Web = Object.fromEntries(
      Object.entries(web).filter(([host]) => inScope(serveStatusWebPort(host))),
    );
  }
  if (tcp) {
    scoped.TCP = Object.fromEntries(
      Object.entries(tcp).filter(([port]) => inScope(serveStatusWebPort(`port:${port}`))),
    );
  }
  if (funnel) {
    scoped.AllowFunnel = Object.fromEntries(
      Object.entries(funnel).filter(([hostPort]) => inScope(serveStatusWebPort(hostPort))),
    );
  }
  return scoped;
}

/**
 * The `tailscale serve … off` commands that remove only Cave's listeners.
 * `serve reset` would also remove every other app's ports (#6518).
 */
export function caveServeRemovalCommands(status: unknown, backendUrl: string): string[][] {
  const scoped = caveServeScope(status, backendUrl);
  if (!isPlainRecord(scoped) || !isPlainRecord(scoped.Web)) return [];
  const tcp = isPlainRecord(scoped.TCP) ? scoped.TCP : {};
  const ports = [
    ...new Set(
      Object.keys(scoped.Web)
        .map(serveStatusWebPort)
        .filter((port): port is string => port !== null),
    ),
  ].sort((left, right) => Number(left) - Number(right));
  return ports.map((port) => {
    const listener = tcp[port];
    const http = isPlainRecord(listener) && listener.HTTP === true && listener.HTTPS !== true;
    return ["serve", `${http ? "--http" : "--https"}=${port}`, "off"];
  });
}

async function runServeRemovals(
  runTailscale: TailscaleServeOperationOptions["runTailscale"],
  commands: string[][],
): Promise<TailscaleServeCommandResult> {
  let result: TailscaleServeCommandResult = {
    ok: false,
    status: null,
    stdout: "",
    stderr: "No Cave Serve listener was found to remove.",
    cleanupFailed: false,
  };
  for (const args of commands) {
    result = await runTailscale(args);
    if (!result.ok || result.cleanupFailed) break;
  }
  return result;
}

/**
 * Lists Serve proxy backends, and marks anything Cave can't attribute as
 * protected. With `backendUrl`, only Cave's own scope is listed
 * (`caveServeScope`).
 */
export function enumerateServeProxyBackends(
  status: unknown,
  backendUrl?: string,
): ServeProxyBackend[] {
  if (backendUrl !== undefined) status = caveServeScope(status, backendUrl);
  if (!status || typeof status !== "object" || Array.isArray(status)) {
    return [{ kind: "protected", raw: "<malformed status>" }];
  }
  const typedStatus = status as TailscaleServeStatus;
  const web = typedStatus.Web;
  const backends: ServeProxyBackend[] = [];
  const webPorts = new Set<string>();
  if (web !== undefined) {
    if (!web || typeof web !== "object" || Array.isArray(web)) {
      backends.push({ kind: "protected", raw: "<malformed Web>" });
    } else {
      for (const [host, config] of Object.entries(web)) {
        const port = serveStatusWebPort(host);
        if (!port) {
          backends.push({ kind: "protected", raw: "<malformed Web host>" });
        }
        if (
          !config
          || typeof config !== "object"
          || Array.isArray(config)
          || !("Handlers" in config)
        ) {
          backends.push({ kind: "protected", raw: "<malformed Web config>" });
          continue;
        }
        const handlers = config.Handlers;
        if (
          !handlers
          || typeof handlers !== "object"
          || Array.isArray(handlers)
          || Object.keys(handlers).length === 0
        ) {
          backends.push({ kind: "protected", raw: "<malformed Handlers>" });
          continue;
        }
        if (port) webPorts.add(port);
        for (const handler of Object.values(handlers)) {
          if (
            !handler
            || typeof handler !== "object"
            || Array.isArray(handler)
            || Object.keys(handler).length !== 1
            || !Object.prototype.hasOwnProperty.call(handler, "Proxy")
          ) {
            backends.push({ kind: "protected", raw: "<protected Handler>" });
            continue;
          }
          const raw = handler.Proxy;
          if (typeof raw !== "string" || !raw.trim()) {
            backends.push({ kind: "protected", raw: "<malformed Proxy>" });
            continue;
          }
          const target = normalizedLoopbackProxyTarget(raw);
          backends.push(target
            ? { kind: "loopback", raw, target }
            : { kind: "protected", raw });
        }
      }
    }
  }

  const matchedWebPorts = new Set<string>();
  const tcp = typedStatus.TCP;
  if (tcp !== undefined) {
    if (!tcp || typeof tcp !== "object" || Array.isArray(tcp)) {
      backends.push({ kind: "protected", raw: "<malformed TCP>" });
    } else {
      for (const [port, config] of Object.entries(tcp)) {
        if (webPorts.has(port) && isExpectedWebTcpListener(config)) {
          matchedWebPorts.add(port);
        } else {
          backends.push({ kind: "protected", raw: `<protected TCP ${port}>` });
        }
      }
    }
  }
  for (const port of webPorts) {
    if (!matchedWebPorts.has(port)) {
      backends.push({ kind: "protected", raw: `<missing TCP ${port}>` });
    }
  }

  appendProtectedNonEmptySetting(backends, typedStatus, "Services");
  appendProtectedNonEmptySetting(backends, typedStatus, "AllowFunnel");
  appendProtectedNonEmptySetting(backends, typedStatus, "Foreground");
  return backends;
}

export function serveRouteOwnedByBackend(status: unknown, backendUrl: string): boolean {
  const desired = normalizedLoopbackProxyTarget(backendUrl);
  if (!desired) return false;
  const backends = enumerateServeProxyBackends(status, backendUrl);
  return backends.length > 0
    && backends.every((backend) => backend.kind === "loopback" && backend.target === desired);
}

export async function probeLoopbackBackend(target: string): Promise<boolean> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 1200);
  try {
    await fetch(new URL("/api/familiars", target), {
      headers: { accept: "application/json" },
      redirect: "manual",
      signal: controller.signal,
    });
    // Any HTTP response proves that a different instance is alive. In
    // particular, 401/403 are healthy credential boundaries, not stale routes.
    return true;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

export async function assessServeOwnership(
  status: unknown,
  backendUrl: string,
  probe: (target: string) => Promise<boolean>,
  options: { takeOverHealthyLoopback?: boolean } = {},
): Promise<ServeOwnershipAssessment> {
  const desired = normalizedLoopbackProxyTarget(backendUrl);
  const backends = enumerateServeProxyBackends(status, backendUrl);
  const targets = backends.map((backend) =>
    backend.kind === "loopback" ? backend.target : backend.raw);
  if (!desired || backends.some((backend) => backend.kind === "protected")) {
    return { kind: "conflict", targets };
  }
  const loopbackBackends = backends.filter(
    (backend): backend is Extract<ServeProxyBackend, { kind: "loopback" }> =>
      backend.kind === "loopback",
  );
  if (loopbackBackends.length > 0 && loopbackBackends.every((backend) => backend.target === desired)) {
    return { kind: "owned", targets };
  }

  const differentTargets = [
    ...new Set(
      loopbackBackends
        .filter((backend) => backend.target !== desired)
        .map((backend) => backend.target),
    ),
  ];
  if (
    differentTargets.length > 0
    && (isLocalhostBackend(desired) || differentTargets.some(isLocalhostBackend))
  ) {
    return { kind: "conflict", targets };
  }
  if (options.takeOverHealthyLoopback) {
    return { kind: "takeover", targets };
  }
  for (const target of differentTargets) {
    try {
      if (await probe(target)) return { kind: "conflict", targets };
    } catch {
      // A failed bounded probe is the stale-owner signal.
    }
  }
  return { kind: "takeover", targets };
}

async function readTailscaleServeStatus(
  runTailscale: TailscaleServeOperationOptions["runTailscale"],
): Promise<
  | { kind: "status"; status: unknown }
  | Extract<
      TailscaleServeOperationFailure,
      { kind: "cleanup-failed" | "status-failed" | "status-malformed" }
    >
> {
  const result = await runTailscale(["serve", "status", "--json"]);
  if (result.cleanupFailed) {
    return { kind: "cleanup-failed", stderr: result.stderr };
  }
  if (!result.ok) {
    return { kind: "status-failed", stderr: result.stderr };
  }
  const parsed = parseTailscaleServeStatus(result.stdout);
  if ("error" in parsed) {
    return { kind: "status-malformed", stderr: parsed.error };
  }
  return { kind: "status", status: parsed.value };
}

function stableServeStatusValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stableServeStatusValue);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, child]) => [key, stableServeStatusValue(child)]),
  );
}

export function serveStatusFingerprint(status: unknown): string {
  return JSON.stringify(stableServeStatusValue(status));
}

function serveTargets(status: unknown, backendUrl: string): string[] {
  return enumerateServeProxyBackends(status, backendUrl).map((target) =>
    target.kind === "loopback" ? target.target : target.raw);
}

export async function claimTailscaleServeRoute({
  backendUrl,
  runTailscale,
  probeBackend,
  acquireLease = acquireTailscaleServeLease,
  env = process.env,
}: TailscaleServeOperationOptions): Promise<TailscaleServeClaimResult> {
  const lease = await acquireLease();
  if (!lease) return { kind: "busy" };
  try {
    const current = await readTailscaleServeStatus(runTailscale);
    if (current.kind !== "status") return current;
    const ownership = await assessServeOwnership(
      current.status,
      backendUrl,
      probeBackend,
      {
        takeOverHealthyLoopback: packagedServeMayTakeOverHealthyLoopback(
          backendUrl,
          env,
        ),
      },
    );
    if (ownership.kind === "conflict") {
      return { kind: "conflict", targets: ownership.targets };
    }
    if (ownership.kind === "owned") {
      return { kind: "owned", status: current.status };
    }

    const beforeMutation = await readTailscaleServeStatus(runTailscale);
    if (beforeMutation.kind !== "status") return beforeMutation;
    if (
      serveStatusFingerprint(beforeMutation.status)
      !== serveStatusFingerprint(current.status)
    ) {
      return { kind: "conflict", targets: serveTargets(beforeMutation.status, backendUrl) };
    }

    const mutation = await runTailscale(["serve", "--bg", backendUrl]);
    if (mutation.cleanupFailed) {
      return { kind: "cleanup-failed", stderr: mutation.stderr };
    }
    const verified = await readTailscaleServeStatus(runTailscale);
    if (verified.kind !== "status") return verified;
    if (!serveRouteOwnedByBackend(verified.status, backendUrl)) {
      return {
        kind: "verification-failed",
        status: verified.status,
        stderr: mutation.stderr,
      };
    }
    return {
      kind: "claimed",
      status: verified.status,
      warning: mutation.ok
        ? undefined
        : mutation.stderr || "Tailscale Serve reported an error after publishing the route.",
    };
  } finally {
    await lease.release();
  }
}

export async function resetTailscaleServeRoute({
  backendUrl,
  runTailscale,
  acquireLease = acquireTailscaleServeLease,
  afterVerifiedRouteRemoval,
  afterVerifiedRemoval,
}: TailscaleServeOperationOptions): Promise<TailscaleServeResetResult> {
  const lease = await acquireLease();
  if (!lease) return { kind: "busy" };
  try {
    const finishVerifiedRemoval = async (
      alreadyAbsent: boolean,
    ): Promise<TailscaleServeResetResult> => {
      try {
        await afterVerifiedRouteRemoval?.();
      } catch (error) {
        return { kind: "process-cleanup-failed", stderr: (error as Error).message };
      }
      if (afterVerifiedRouteRemoval) {
        const finalStatus = await readTailscaleServeStatus(runTailscale);
        if (finalStatus.kind !== "status") return finalStatus;
        if (enumerateServeProxyBackends(finalStatus.status, backendUrl).length > 0) {
          return { kind: "verification-failed", status: finalStatus.status };
        }
      }
      try {
        await afterVerifiedRemoval?.();
      } catch (error) {
        return { kind: "finalization-failed", stderr: (error as Error).message };
      }
      return { kind: "removed", alreadyAbsent };
    };
    const current = await readTailscaleServeStatus(runTailscale);
    if (current.kind !== "status") return current;
    const currentTargets = enumerateServeProxyBackends(current.status, backendUrl);
    if (currentTargets.length === 0) {
      return await finishVerifiedRemoval(true);
    }
    if (!serveRouteOwnedByBackend(current.status, backendUrl)) {
      return {
        kind: "not-owned",
        targets: currentTargets.map((target) =>
          target.kind === "loopback" ? target.target : target.raw),
      };
    }

    const beforeReset = await readTailscaleServeStatus(runTailscale);
    if (beforeReset.kind !== "status") return beforeReset;
    if (
      serveStatusFingerprint(beforeReset.status)
      !== serveStatusFingerprint(current.status)
      || !serveRouteOwnedByBackend(beforeReset.status, backendUrl)
    ) {
      return { kind: "not-owned", targets: serveTargets(beforeReset.status, backendUrl) };
    }

    const reset = await runServeRemovals(
      runTailscale,
      caveServeRemovalCommands(beforeReset.status, backendUrl),
    );
    if (reset.cleanupFailed) {
      return { kind: "cleanup-failed", stderr: reset.stderr };
    }
    const verified = await readTailscaleServeStatus(runTailscale);
    if (verified.kind !== "status") return verified;
    if (!reset.ok) {
      return {
        kind: "reset-failed",
        stderr: reset.stderr,
        status: verified.status,
      };
    }
    if (enumerateServeProxyBackends(verified.status, backendUrl).length > 0) {
      return { kind: "verification-failed", status: verified.status };
    }
    return await finishVerifiedRemoval(false);
  } finally {
    await lease.release();
  }
}

type ResolveTailscaleBinOptions = {
  envBin?: string | null;
  pathEnv?: string | null;
  exists?: (candidate: string) => boolean;
  candidatePaths?: string[];
};

const TAILSCALE_APP_DIR = "/Applications/Tailscale.app/Contents/MacOS";
const DEFAULT_TAILSCALE_PATHS = [
  path.join(/* turbopackIgnore: true */ TAILSCALE_APP_DIR, "tailscale"),
  path.join(/* turbopackIgnore: true */ TAILSCALE_APP_DIR, "Tailscale"),
  "/opt/homebrew/bin/tailscale",
  "/usr/local/bin/tailscale",
  "/usr/bin/tailscale",
  "/bin/tailscale",
];

let cachedTailscaleBin: string | null = null;
let cachedTailscalePath: string | null = null;

function executableExists(candidate: string) {
  try {
    const st = statSync(candidate);
    return st.isFile() || st.isSymbolicLink();
  } catch {
    return false;
  }
}

function loginShellPath(): string | null {
  // Windows has no POSIX login shell to source — skip the `-ilc` probe (which
  // would try /bin/zsh and always fail) and fall back to the system PATH.
  if (process.platform === "win32") return null;
  const env = process.env as Record<string, string | undefined>;
  const shell = env["SHELL"] ?? ["/bin", "zsh"].join("/");
  try {
    const out = execFileSync(shell, ["-ilc", "echo $PATH"], {
      windowsHide: true,
      encoding: "utf-8",
      timeout: 4000,
    });
    const lastLine = out
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean)
      .at(-1);
    return lastLine || null;
  } catch {
    return null;
  }
}

function pathCandidates(pathEnv: string | null | undefined) {
  if (!pathEnv) return [];
  return pathEnv
    .split(path.delimiter)
    .filter(Boolean)
    .map((dir) => path.join(/* turbopackIgnore: true */ dir, "tailscale"));
}

export function resolveTailscaleBin({
  envBin = process.env.TAILSCALE_BIN,
  pathEnv = process.env.PATH,
  exists = executableExists,
  candidatePaths = DEFAULT_TAILSCALE_PATHS,
}: ResolveTailscaleBinOptions = {}) {
  if (envBin && exists(envBin)) return envBin;

  for (const candidate of [...candidatePaths, ...pathCandidates(pathEnv)]) {
    if (exists(candidate)) return candidate;
  }

  return "tailscale";
}

export function tailscaleBin() {
  if (!cachedTailscaleBin) cachedTailscaleBin = resolveTailscaleBin();
  return cachedTailscaleBin;
}

export function tailscaleSpawnEnv(): NodeJS.ProcessEnv {
  if (cachedTailscalePath === null) {
    const delimiter = path.delimiter;
    const fromShell = loginShellPath();
    const parts = [
      TAILSCALE_APP_DIR,
      "/opt/homebrew/bin",
      "/usr/local/bin",
      ...(fromShell ? fromShell.split(delimiter) : []),
      ...(process.env.PATH ? process.env.PATH.split(delimiter) : []),
    ];
    const seen = new Set<string>();
    const dedup: string[] = [];
    for (const p of parts) {
      if (!p || seen.has(p) || !existsSync(p)) continue;
      seen.add(p);
      dedup.push(p);
    }
    const joined = dedup.join(delimiter);
    cachedTailscalePath = joined || process.env.PATH || "";
  }

  // Second GUI-launch repair, same shape as the PATH one above. A process
  // launched from the Finder/Dock inherits no TERM, and the macOS
  // Tailscale.app CLI refuses to reach the running backend without one: it
  // writes "The Tailscale GUI failed to start" to STDOUT and still exits 0, so
  // every probe from the packaged sidecar reads as a stopped tunnel while the
  // same command works in a terminal. Any value clears it (cave #5438).
  const term = process.env.TERM?.trim() ? process.env.TERM : "dumb";

  return scrubSidecarInternalEnv({ ...process.env, PATH: cachedTailscalePath, TERM: term });
}

type TailscaleSelfStatus = {
  TailscaleIPs?: string[];
  Self?: { DNSName?: string; TailscaleIPs?: string[] };
};

// The device's MagicDNS name from `tailscale status --self --json`, with the
// trailing root dot the daemon appends to DNSName stripped so it can prefix a
// `https://` URL.
export function magicDnsHost(selfStatus: unknown): string | null {
  const dns = (selfStatus as TailscaleSelfStatus | null)?.Self?.DNSName;
  if (typeof dns !== "string") return null;
  const host = dns.trim().replace(/\.+$/, "");
  return host || null;
}

// Fallback serve URL when `tailscale serve status` can't be read (e.g. the GUI
// failed to start): the MagicDNS host is the same host key `findServeUrl`
// returns, so the invite link/QR are still well-formed. The link resolves once
// a serve config is live — which it often already is, since serve config
// persists in the daemon independently of the GUI helper that errored.
export function magicDnsServeUrl(selfStatus: unknown): string | null {
  const host = magicDnsHost(selfStatus);
  return host ? `https://${host}/` : null;
}

function selfTailscaleIps(selfStatus: unknown): string[] {
  const status = selfStatus as TailscaleSelfStatus | null;
  const ips = status?.Self?.TailscaleIPs ?? status?.TailscaleIPs;
  if (!Array.isArray(ips)) return [];
  return ips.filter((candidate): candidate is string => typeof candidate === "string");
}

export function tailscaleIpHost(selfStatus: unknown): string | null {
  const ip = selfTailscaleIps(selfStatus).find((candidate) => /^100\.\d+\.\d+\.\d+$/.test(candidate));
  return ip ?? null;
}

function backendPort(backendUrl: string) {
  try {
    return new URL(backendUrl).port || "3000";
  } catch {
    return "3000";
  }
}

export function nativeHttpServeUrl(selfStatus: unknown, backendUrl: string): string | null {
  const host = tailscaleIpHost(selfStatus);
  if (!host) return null;
  return `http://${host}:${backendPort(backendUrl)}/`;
}

export type TailnetDiscoveryProof =
  | {
      ok: true;
      host: string;
      serveUrl: string;
      source: "serve-status" | "magicdns-self-status";
    }
  | {
      ok: false;
      reason: string;
    };

export function tailnetDiscoveryProof({
  selfStatus,
  serveStatus,
  backendUrl,
  allowMagicDnsFallback = true,
}: {
  selfStatus: unknown;
  serveStatus: unknown;
  backendUrl: string;
  allowMagicDnsFallback?: boolean;
}): TailnetDiscoveryProof {
  const routes = inspectServeRoutes(serveStatus, backendUrl);
  if (routes.hasNonHttpsRoute && !routes.httpsUrl) {
    return {
      ok: false,
      reason: `tailscale serve route for ${backendUrl} is not an HTTPS listener`,
    };
  }

  const fromServe = routes.httpsUrl;
  const host = magicDnsHost(selfStatus);
  if (fromServe) {
    return {
      ok: true,
      host: host ?? new URL(fromServe).host,
      serveUrl: fromServe,
      source: "serve-status",
    };
  }

  const fromMagicDns = allowMagicDnsFallback ? magicDnsServeUrl(selfStatus) : null;
  if (fromMagicDns && host) {
    return {
      ok: true,
      host,
      serveUrl: fromMagicDns,
      source: "magicdns-self-status",
    };
  }

  return {
    ok: false,
    reason: allowMagicDnsFallback
      ? "tailscale serve URL not found and status --self had no MagicDNS DNSName"
      : `tailscale serve route not found for ${backendUrl}`,
  };
}

export type NativeAppDiscoveryProof =
  | {
      ok: true;
      host: string;
      serveUrl: string;
      source: "serve-status" | "magicdns-self-status" | "tailscale-ip-http";
    }
  | {
      ok: false;
      reason: string;
    };

export function nativeAppDiscoveryProof({
  selfStatus,
  serveStatus,
  backendUrl,
  allowMagicDnsFallback = true,
}: {
  selfStatus: unknown;
  serveStatus: unknown;
  backendUrl: string;
  allowMagicDnsFallback?: boolean;
}): NativeAppDiscoveryProof {
  const tailnet = tailnetDiscoveryProof({
    selfStatus,
    serveStatus,
    backendUrl,
    allowMagicDnsFallback,
  });
  if (tailnet.ok) return tailnet;

  const serveUrl = nativeHttpServeUrl(selfStatus, backendUrl);
  const host = tailscaleIpHost(selfStatus);
  if (serveUrl && host) {
    return {
      ok: true,
      host: `${host}:${backendPort(backendUrl)}`,
      serveUrl,
      source: "tailscale-ip-http",
    };
  }

  return {
    ok: false,
    reason: "tailscale serve URL not found and status --self had no MagicDNS DNSName or Tailscale IPv4",
  };
}

export function findServeUrl(status: unknown, backendUrl: string) {
  return inspectServeRoutes(status, backendUrl).httpsUrl;
}

function inspectServeRoutes(status: unknown, backendUrl: string): ServeRouteInspection {
  const typedStatus = status as TailscaleServeStatus | null;
  const web = typedStatus?.Web;
  if (!web || typeof web !== "object") {
    return { httpsUrl: null, hasNonHttpsRoute: false };
  }

  const wantTarget = normalizeProxyTarget(backendUrl);
  let httpsUrl: string | null = null;
  let hasNonHttpsRoute = false;
  for (const [host, config] of Object.entries(web)) {
    const handlers = config?.Handlers;
    if (!handlers || typeof handlers !== "object") continue;
    for (const [path, handler] of Object.entries(handlers)) {
      if (!handler?.Proxy || normalizeProxyTarget(handler.Proxy) !== wantTarget) continue;
      const normalizedPath = path.startsWith("/") ? path : `/${path}`;
      const suffix = normalizedPath === "/" ? "/" : normalizedPath;
      const endpoint = parseServeEndpoint(host);
      if (serveRouteProtocol(typedStatus ?? {}, host, endpoint.port) === "https") {
        httpsUrl ??= `https://${endpoint.host}${suffix}`;
      } else {
        hasNonHttpsRoute = true;
      }
    }
  }

  return { httpsUrl, hasNonHttpsRoute };
}

export function buildInviteUrl({
  baseUrl,
  mobileAccessToken,
  sidecarToken,
}: {
  baseUrl: string;
  mobileAccessToken: string;
  sidecarToken?: string | null;
}) {
  const url = new URL(baseUrl);
  url.searchParams.set("coven_access_token", mobileAccessToken);
  if (sidecarToken) url.searchParams.set("covenCaveToken", sidecarToken);
  return url.toString();
}

/** Golden path 5 (cave-i74f): "Continue on phone" hands off the MOMENT, not
 *  just the app. Appending `#chat-<id>` to the invite URL rides the existing
 *  web deep-link (the chat router already resolves the fragment on boot), so
 *  the scanned QR opens the same conversation — no new API surface. Session
 *  ids are validated against the shapes the daemon mints; anything else
 *  returns the URL untouched (a malformed id must never break pairing). */
export function withChatFragment(url: string, chatId: string | null | undefined): string {
  if (!chatId) return url;
  const id = chatId.trim();
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(id)) return url;
  const base = url.split("#")[0];
  return `${base}#chat-${id}`;
}

/** Deep link the native app registers (`covencave://connect`) — tapping it on
 *  the device configures host + credential in one step, no typing. */
export function buildAppInviteUrl({
  host,
  mobileAccessToken,
}: {
  host: string;
  mobileAccessToken: string;
}) {
  const url = new URL("covencave://connect");
  url.searchParams.set("host", host);
  url.searchParams.set("token", mobileAccessToken);
  return url.toString();
}

export async function createMobileInvite({
  baseUrl,
  accessSecret,
  sidecarToken,
  ttlMs = MOBILE_INVITE_TTL_MS,
  appTtlMs,
  now = Date.now(),
  nonce,
}: {
  baseUrl: string;
  accessSecret: string;
  sidecarToken?: string | null;
  ttlMs?: number;
  /** Lifetime of the native-app deep-link token (defaults to the rolling
   *  30-day app TTL — see mobile-token-refresh.ts). */
  appTtlMs?: number;
  now?: number;
  nonce?: string;
}) {
  const expiresAt = now + ttlMs;
  const mobileAccessToken = await signMobileAccessToken({
    secret: accessSecret,
    expiresAt,
    nonce,
  });
  // The app link carries its own longer-lived token: a QR on screen is easy
  // to re-scan every 8h, but a paired device should renew silently instead.
  const appTokenExpiresAt = now + (appTtlMs ?? appTokenTtlMs());
  const appAccessToken = await signMobileAccessToken({
    secret: accessSecret,
    expiresAt: appTokenExpiresAt,
    nonce: nonce ? `${nonce}-app` : undefined,
  });
  return {
    expiresAt,
    expiresAtIso: new Date(expiresAt).toISOString(),
    url: buildInviteUrl({ baseUrl, mobileAccessToken, sidecarToken }),
    appInviteUrl: buildAppInviteUrl({
      host: new URL(baseUrl).host,
      mobileAccessToken: appAccessToken,
    }),
    appTokenExpiresAt,
  };
}

// ─── Guided pairing checklist (cave-jr4r.1) ─────────────────────────────────────
// The app-start flow runs a fixed probe ladder; these types let the route
// report the WHOLE ladder instead of one opaque first-failure string, so the
// Phone card can render "Tailscale installed → running → signed in → route
// live → phone seen" as a real checklist.

export type PairingStepId = "access" | "backend" | "tailscale" | "route" | "phone";

export type PairingStep = {
  id: PairingStepId;
  label: string;
  /** ok = proven; fail = this rung broke (detail says what to do); skipped =
   *  never attempted because an earlier rung failed; pending = healthy but
   *  waiting on the outside world (a phone that hasn't scanned yet). */
  state: "ok" | "fail" | "skipped" | "pending";
  detail?: string;
};

export type TailscaleSelfClassification =
  | { kind: "running" }
  | { kind: "needs-login"; detail: string }
  | { kind: "not-running"; detail: string }
  | { kind: "not-installed"; detail: string }
  /** The CLI ran and exited 0, but answered with something that is not status
   *  JSON — the tunnel's state is unknown, not stopped. */
  | { kind: "cli-unusable"; detail: string };

const CLI_UNUSABLE_DETAIL = "The Tailscale CLI did not return status JSON, so the tunnel state is unknown.";

/** Quote the CLI's own first line of output — for the TERM-less GUI launch it
 *  reads "The Tailscale GUI failed to start", which is the whole diagnosis and
 *  is otherwise thrown away (the probe's stderr is empty in that case). */
function cliUnusableDetail(stdout: string): string {
  const firstLine = stdout
    .split("\n")
    .map((line) => line.trim())
    .find((line) => line.length > 0);
  if (!firstLine) return `${CLI_UNUSABLE_DETAIL} It printed nothing.`;
  const quoted = firstLine.length > 200 ? `${firstLine.slice(0, 200)}…` : firstLine;
  return `${CLI_UNUSABLE_DETAIL} It said: ${quoted}`;
}

/**
 * Read the story out of a `tailscale status --self --json` probe. The exit
 * code alone only proves the CLI exists — BackendState is what separates
 * "open the app and sign in" from "start Tailscale" for the checklist.
 */
export function classifyTailscaleSelf(probe: {
  ok: boolean;
  stdout: string;
  stderr: string;
}): TailscaleSelfClassification {
  if (!probe.ok) {
    if (/not found/i.test(probe.stderr)) {
      return {
        kind: "not-installed",
        detail: "Install Tailscale (tailscale.com/download), sign in, then retry.",
      };
    }
    return {
      kind: "not-running",
      detail: probe.stderr.trim() || "Open Tailscale and connect, then retry.",
    };
  }
  let backendState = "";
  try {
    const parsed = JSON.parse(probe.stdout) as unknown;
    if (
      typeof parsed !== "object" ||
      parsed === null ||
      Array.isArray(parsed) ||
      typeof (parsed as { BackendState?: unknown }).BackendState !== "string"
    ) {
      return { kind: "cli-unusable", detail: cliUnusableDetail(probe.stdout) };
    }
    backendState = (parsed as { BackendState: string }).BackendState;
  } catch {
    // Exit 0 with output that is not status JSON means the CLI never reached
    // the backend, so its state is UNKNOWN. Reporting that as "not running"
    // sends the operator to restart a tunnel that is already up and hides the
    // only evidence there is — the line the CLI actually printed (#5438).
    return { kind: "cli-unusable", detail: cliUnusableDetail(probe.stdout) };
  }
  if (backendState === "Running") return { kind: "running" };
  if (backendState === "NeedsLogin" || backendState === "NeedsMachineAuth") {
    return {
      kind: "needs-login",
      detail: "Open Tailscale and sign in — pairing resumes here automatically.",
    };
  }
  return {
    kind: "not-running",
    detail: "Open Tailscale and connect, then retry.",
  };
}

const PAIRING_STEP_LABELS: Record<PairingStepId, string> = {
  access: "Pairing service ready",
  backend: "Cave server reachable",
  tailscale: "Tailscale connected",
  route: "Tailnet route live",
  phone: "Phone seen",
};

/**
 * Build the checklist from however far the ladder got. Pass detail-bearing
 * outcomes for the rungs that ran; everything after the first failure reads
 * "skipped". The phone rung is never a failure — it's "pending" until a
 * paired device has actually been seen.
 */
export function buildPairingSteps(outcome: {
  access: { ok: boolean; detail?: string };
  backend?: { ok: boolean; detail?: string };
  tailscale?: TailscaleSelfClassification;
  route?: { ok: boolean; detail?: string };
  phoneSeenAt?: number | null;
}): PairingStep[] {
  const steps: PairingStep[] = [];
  let failed = false;
  const push = (id: PairingStepId, rung?: { ok: boolean; detail?: string }) => {
    if (failed || rung === undefined) {
      steps.push({ id, label: PAIRING_STEP_LABELS[id], state: "skipped" });
      return;
    }
    if (rung.ok) {
      steps.push({ id, label: PAIRING_STEP_LABELS[id], state: "ok" });
      return;
    }
    failed = true;
    steps.push({ id, label: PAIRING_STEP_LABELS[id], state: "fail", detail: rung.detail });
  };

  push("access", outcome.access);
  push("backend", outcome.backend);
  push(
    "tailscale",
    outcome.tailscale === undefined
      ? undefined
      : outcome.tailscale.kind === "running"
        ? { ok: true }
        : { ok: false, detail: outcome.tailscale.detail },
  );
  push("route", outcome.route);
  if (failed) {
    steps.push({ id: "phone", label: PAIRING_STEP_LABELS.phone, state: "skipped" });
  } else {
    steps.push(
      outcome.phoneSeenAt
        ? { id: "phone", label: PAIRING_STEP_LABELS.phone, state: "ok" }
        : {
            id: "phone",
            label: PAIRING_STEP_LABELS.phone,
            state: "pending",
            detail: "Waiting for the first scan.",
          },
    );
  }
  return steps;
}

// ─── Install-the-app QR (cave-jr4r.3, #3802) ─────────────────────────────────
//
// The Phone card shows an install-the-app QR before the pairing QR matters —
// a phone without the app can't act on the pairing code. No public TestFlight
// link exists yet (O4, cave-f1wo, owns producing one), so the source is
// config-gated rather than invented: fill in OFFICIAL_IOS_INSTALL_URL once the
// lane publishes a link, or set COVEN_CAVE_IOS_INSTALL_URL to test a manual
// build. Anything that isn't a real Apple install link resolves to null and
// the card simply doesn't render.

/** One-line fill-in once O4 publishes the TestFlight public link
 *  (e.g. "https://testflight.apple.com/join/XXXXXXXX"). */
export const OFFICIAL_IOS_INSTALL_URL: string | null = null;

export const IOS_INSTALL_URL_ENV = "COVEN_CAVE_IOS_INSTALL_URL";

/** Only real Apple install destinations qualify — a typo'd or placeholder
 *  value must yield "not configured", never a QR pointing somewhere weird. */
const IOS_INSTALL_HOSTS = new Set(["testflight.apple.com", "apps.apple.com"]);

export function resolveIosInstallUrl(
  env: Record<string, string | undefined> = process.env,
): string | null {
  const candidate = env[IOS_INSTALL_URL_ENV]?.trim() || OFFICIAL_IOS_INSTALL_URL;
  if (!candidate) return null;
  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:") return null;
  if (!IOS_INSTALL_HOSTS.has(parsed.hostname)) return null;
  return parsed.toString();
}
