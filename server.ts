import { execFile } from "node:child_process";
import { createHmac, randomUUID } from "node:crypto";
import {
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  unlinkSync,
} from "node:fs";
import { createServer, type IncomingMessage } from "node:http";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { getHeapStatistics, writeHeapSnapshot } from "node:v8";

import next from "next";
import { WebSocket, WebSocketServer, type RawData } from "ws";
// Event plane first: src/device-access-proxy.test.ts executes the bundled
// device-access region of server.mjs, so nothing may be bundled inside it.
import { CAVE_EVENT_PATH, MAX_EVENT_MESSAGE_BYTES, isEventPlaneEnabled } from "./src/lib/cave-event-plane-protocol.ts";
import {
  EVENT_RING_COUNT_DEFAULT,
  EVENT_RING_COUNT_MAX,
  boundedPositiveInt,
  createEventBroker,
  summarizeEventPlaneDiagnostics,
} from "./src/lib/server/cave-event-broker.ts";
import { ownStartupWorkerShutdown, coordinateStartupWorkerShutdown } from "./src/lib/server/startup-worker-shutdown.ts";
import type { CaveEventPlanePublisher } from "./src/lib/server/cave-event-plane-publisher.ts";
import {
  cleanupStandaloneClientV1Discovery,
  publishStandaloneClientV1DiscoveryRecord,
  reportClientV1DiscoveryUnavailable,
} from "./src/lib/server/standalone-client-v1-discovery.ts";
import {
  activePtySessionCount,
  handlePtyConnection,
  terminatePtySessions,
  validateCwd,
} from "./src/lib/server/server-pty-manager.ts";
import { dropInheritedGitEnv } from "./src/lib/server/inherited-git-env.ts";
import { warmHarnessSpawnPath } from "./src/lib/spawn-path-warmup.ts";
import {
  createRemoteJsonCompression,
  shouldCompressRemoteRequest,
} from "./src/lib/server/remote-json-compression.ts";
import { createDevServerMonitor } from "./src/lib/server/dev-server-monitor.ts";
import { createDeviceAccessStore } from "./src/lib/server/device-access/store.ts";
import { createDeviceAccessGateway } from "./src/lib/server/device-access/gateway.ts";
import { deferDeviceAccessStore } from "./src/lib/server/device-access/deferred.ts";

const require = createRequire(import.meta.url);
const execFileAsync = promisify(execFile);

// Before anything can run Git: Cave works in the folder it names, never in a
// repository the launching terminal, hook or editor happened to be using.
dropInheritedGitEnv(process.env);

// Packaged desktop builds (the Tauri sidecar) run this server from inside the
// .app bundle, where next.config.ts is not shipped. The standalone build
// serializes the resolved config into .next/required-server-files.json — hand
// it to Next the same way the generated standalone server.js does, before
// next() resolves config.
if (process.env.COVEN_CAVE_BUNDLE === "1" && !process.env.__NEXT_PRIVATE_STANDALONE_CONFIG) {
  try {
    const requiredServerFiles = JSON.parse(
      readFileSync(new URL(".next/required-server-files.json", import.meta.url), "utf8"),
    ) as { config?: unknown };
    if (requiredServerFiles.config) {
      process.env.__NEXT_PRIVATE_STANDALONE_CONFIG = JSON.stringify(requiredServerFiles.config);
    }
  } catch {
    // Not fatal — fall through to Next's normal config resolution.
  }
}

// Boot re-arm (cave-os73): a tokenless dev boot outside the packaged bundle
// re-arms COVEN_CAVE_ACCESS_TOKEN from the pairing secret that Settings ·
// Phone (or scripts/mobile-tailscale.sh — same state file) provisioned, so
// paired phones survive dev-server restarts and a still-configured Tailscale
// Serve route stays token-gated. Mirrors src/lib/server/mobile-access-
// provision.ts. These existing standalone copies remain pinned by their
// contract tests; new relative server imports are bundled into server.mjs.
// scripts/ports.mjs is the port authority and port-contract.test.mjs detects
// drift in this copy.
const CAVE_DEV_PORT = 3000;
const CAVE_PRODUCTION_PORT = 3020;

function parseCavePort(raw: string | undefined): number | null {
  const trimmed = (raw ?? "").trim();
  if (!trimmed || !/^\d+$/.test(trimmed)) return null;
  const parsed = Number(trimmed);
  return Number.isInteger(parsed) && parsed >= 1 && parsed <= 65535 ? parsed : null;
}

/**
 * COVEN_CAVE_PORT wins over PORT so Cave can be pinned without disturbing a
 * PORT that some parent set for its own reasons — pnpm exports its config to
 * children as env vars, and inheriting one by accident is how the port stopped
 * being dependable before. The packaged bundle takes the production port; a
 * `pnpm dev` server takes the dev port, so the two can run side by side.
 */
function cavePort(): number {
  const channelDefault =
    process.env.COVEN_CAVE_BUNDLE === "1" ? CAVE_PRODUCTION_PORT : CAVE_DEV_PORT;
  return (
    parseCavePort(process.env.COVEN_CAVE_PORT) ??
    parseCavePort(process.env.PORT) ??
    channelDefault
  );
}

function persistedMobileAccessSecretFile(): string {
  // Keyed by the port on purpose (it mirrors scripts/mobile-tailscale.sh), which
  // is precisely why the port had to stop moving: a per-launch port meant a
  // per-launch secret directory, so every desktop restart re-paired every phone.
  const port = String(cavePort());
  const stateRoot =
    process.env.COVEN_CAVE_MOBILE_STATE_ROOT?.trim() ||
    join(
      process.env.XDG_STATE_HOME?.trim() || join(homedir(), ".local", "state"),
      "coven-cave",
    );
  const stateDir =
    process.env.COVEN_CAVE_MOBILE_STATE_DIR?.trim() ||
    join(stateRoot, `mobile-tailscale-${port}`);
  return join(stateDir, "access-token");
}

if (
  process.env.COVEN_CAVE_BUNDLE !== "1" &&
  process.env.COVEN_CAVE_E2E !== "1" &&
  !process.env.COVEN_CAVE_ACCESS_TOKEN?.trim()
) {
  try {
    const file = persistedMobileAccessSecretFile();
    const stats = lstatSync(file);
    // The boot re-arm reads a plaintext credential with no ownership check in
    // the versions before this guard, and this server cannot import the async
    // guard (it runs unbundled). Verify synchronously on POSIX: the file must
    // not be a symlink, must be owned by the current user, and must not be
    // writable by group or others. Windows cannot answer synchronously, so the
    // pairing route re-verifies the armed value with the async DACL guard
    // before trusting it (cave-8pd39); here the read proceeds and is announced.
    if (stats.isSymbolicLink()) throw new Error("the persisted mobile access secret must not be a symbolic link");
    if (typeof process.getuid === "function") {
      if (stats.uid !== process.getuid()) throw new Error("the persisted mobile access secret must be owned by the current user");
      if ((stats.mode & 0o022) !== 0) throw new Error("the persisted mobile access secret must not be writable by group or others");
    } else {
      console.warn(
        "[cave] boot re-arm reads the persisted mobile access secret without an ownership check on "
        + process.platform + "; the pairing route re-verifies it with the async guard (cave-8pd39).",
      );
    }
    const persisted = readFileSync(file, "utf8").trim();
    if (persisted) process.env.COVEN_CAVE_ACCESS_TOKEN = persisted;
  } catch {
    // No provisioned (or unverifiable) secret — stay tokenless, exactly as
    // before. A refusal here never crashes boot.
  }
}

// Read lazily, not snapshotted: Settings · Phone can provision and arm the
// pairing secret mid-session (cave-os73), and the PTY upgrade gate must honor
// tokens signed with it without a server restart.
function accessToken(): string {
  return process.env.COVEN_CAVE_ACCESS_TOKEN ?? "";
}
const SIDECAR_TOKEN = process.env.COVEN_CAVE_AUTH_TOKEN ?? "";

// Local-peer stamp (cave-vn2r): only this file sees the raw TCP socket, so
// only it can prove a request truly came from this machine. Requests whose
// peer is loopback AND that carry no forwarding markers get LOCAL_PEER_HEADER
// stamped with a per-boot random secret; proxy.ts exempts exact matches from
// the mobile access-token gate. The secret is minted fresh every boot and
// deliberately OVERWRITES any inherited env value, so nothing outside this
// process can pre-arrange a passing stamp. Mirrors LOCAL_PEER_HEADER in
// src/proxy-helpers.ts (this file cannot import from src/).
const LOCAL_PEER_HEADER = "x-coven-cave-local-peer";
const LOCAL_PEER_SECRET = randomUUID();
process.env.COVEN_CAVE_LOCAL_PEER_SECRET = LOCAL_PEER_SECRET;
// `tailscale serve` (the paired-phone path) forwards over loopback but always
// adds forwarding headers — their presence means the true peer is remote.
const FORWARDING_HEADERS = [
  "forwarded",
  "x-forwarded-for",
  "x-forwarded-host",
  "x-forwarded-proto",
  "via",
] as const;

const ACCESS_COOKIE = "coven_cave_access";
const LEGACY_ACCESS_COOKIE = "coven_access_token";
const PRESENCE_COOKIE = "coven_passkey_presence";
const ACCESS_QUERY_PARAM = "coven_access_token";
const SIDECAR_QUERY_PARAM = "covenCaveToken";

const PACKAGED_CHILD_SHUTDOWN_BUDGET_MS = 1_200;

// Packaged sidecars receive stdin as a private pipe whose write end is owned
// only by the Tauri GUI (a Unix pipe plus process group, or the handle the
// Windows gated launcher inherits into Node). EOF therefore identifies the
// exact parent lifetime without polling a reusable PID, and a deliberate quit
// closes the same pipe so normal and abrupt teardown share one path. Startup
// workers drain beside direct-run teardown inside that one lease: the deadline
// reports unfinished work and never cancels or replays it. The native parent
// keeps its kernel fallback (Unix kill after two seconds, Windows Job
// termination after a shorter drain window), so this budget stays beneath it.
const PACKAGED_WINDOWS_CHILD_SHUTDOWN_BUDGET_MS = 400;
async function terminatePackagedSidecarTree(): Promise<void> {
  const budgetMs = process.platform === "win32"
    ? PACKAGED_WINDOWS_CHILD_SHUTDOWN_BUDGET_MS
    : PACKAGED_CHILD_SHUTDOWN_BUDGET_MS;
  // PTYs may own sessions/groups outside the server group. Stop them before
  // awaiting any JavaScript cleanup, and repeat in finally so an exception or
  // hung persistence path can never skip this OS boundary.
  terminatePtySessions();
  let exitCode = 0;
  // The HTTP listener dies with the process on this path; only the workers
  // need an observed drain here.
  const workerDrain = coordinateStartupWorkerShutdown(() => Promise.resolve(), { deadlineMs: budgetMs })
    .then(result => {
      const unfinished = Object.values(result.workers).some(outcome => outcome.status !== "drained");
      if (unfinished) {
        exitCode = 1;
        console.warn("[startup-workers] Worker drain did not finish inside the native parent lease:", result);
      }
    });
  try {
    const drainWarmWorkers = globalThis.__covenCaveDrainWarmHarnessWorkers;
    if (drainWarmWorkers) {
      await Promise.race([
        drainWarmWorkers(),
        new Promise<void>((resolve) => {
          const timer = setTimeout(resolve, budgetMs);
          timer.unref?.();
        }),
      ]).catch(() => {});
    }
    const terminateDirectRuns = globalThis.__covenCaveTerminateCopilotFlowRuns;
    if (terminateDirectRuns) {
      await Promise.race([
        terminateDirectRuns(),
        new Promise<never>((_resolve, reject) => {
          const timer = setTimeout(
            () => reject(new Error("direct Copilot shutdown exceeded its native parent lease")),
            budgetMs,
          );
          timer.unref?.();
        }),
      ]);
    }
  } catch (error) {
    // Direct runs are each owned by a native supervisor whose stdin closes when
    // this server dies. Report the failed graceful proof, then let that exact
    // EOF/Job boundary finish cleanup instead of waiting past Tauri's lease.
    exitCode = 1;
    console.error("[cave] direct Copilot process-tree shutdown could not be proved", error);
  } finally {
    await workerDrain;
    cleanupStandaloneClientV1Discovery();
    terminatePtySessions();
    if (process.platform === "win32") {
      // The Job Object owns descendants; a plain exit lets the native parent
      // observe the drained child before its own fallback fires.
      process.exit(exitCode);
      return;
    }
    try {
      process.kill(-process.pid, "SIGKILL");
    } catch {
      process.exit(1);
    }
  }
}

if (process.env.COVEN_CAVE_PARENT_WATCHDOG === "stdin-eof") {
  let parentShutdownStarted = false;
  const onParentShutdown = () => {
    if (parentShutdownStarted) return;
    parentShutdownStarted = true;
    void terminatePackagedSidecarTree();
  };
  process.stdin.once("end", onParentShutdown);
  process.stdin.once("error", onParentShutdown);
  process.stdin.resume();
}

function parseCookies(header: string | undefined): Map<string, string> {
  const map = new Map<string, string>();
  if (!header) return map;
  for (const part of header.split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (!key) continue;
    try {
      map.set(key, decodeURIComponent(rest.join("=")));
    } catch {
      // Leave malformed percent-encoded values out of the map.
    }
  }
  return map;
}

function getTokensFromCookie(header: string | undefined): string[] {
  const cookies = parseCookies(header);
  const tokens: string[] = [];
  for (const name of [ACCESS_COOKIE, LEGACY_ACCESS_COOKIE]) {
    const value = cookies.get(name);
    if (value !== undefined) tokens.push(value);
  }
  return tokens;
}

function getCookie(header: string | undefined, name: string): string | null {
  return parseCookies(header).get(name) ?? null;
}

function timingSafeEqualString(a: string, b: string): boolean {
  const aBytes = Buffer.from(a);
  const bBytes = Buffer.from(b);
  if (aBytes.length !== bBytes.length) return false;

  let diff = 0;
  for (let i = 0; i < aBytes.length; i += 1) {
    diff |= aBytes[i] ^ bBytes[i];
  }
  return diff === 0;
}

function isExpectedAccessToken(value: string | undefined | null): boolean {
  const secret = accessToken();
  if (!secret || !value) return false;
  if (timingSafeEqualString(value, secret)) return true;
  return isValidSignedAccessToken(value, secret);
}

function isExpectedSidecarToken(value: string | undefined | null): boolean {
  return Boolean(SIDECAR_TOKEN && value && timingSafeEqualString(value, SIDECAR_TOKEN));
}

function isExpectedPtyToken(value: string | undefined | null): boolean {
  return isExpectedAccessToken(value) || isExpectedSidecarToken(value);
}

// Mirrors src/lib/mobile-access-token.ts (server.mjs is transpiled standalone,
// so it can't import from src/): `v1.<expiresAtMs>.<nonce>.<sig>` where
// sig = base64url(HMAC-SHA256(secret, "v1.<expiresAtMs>.<nonce>")). Paired
// phones and QR-paired browsers hold these SIGNED tokens — not the raw secret
// — so the PTY upgrade must honour them or every paired terminal 401s.
function isValidSignedAccessToken(value: string, secret: string): boolean {
  const parts = value.split(".");
  if (parts.length !== 4 || parts[0] !== "v1") return false;
  const expiresAt = Number(parts[1]);
  if (!Number.isFinite(expiresAt) || expiresAt <= Date.now()) return false;
  if (!parts[2] || !parts[3]) return false;
  const expected = createHmac("sha256", secret)
    .update(`v1.${parts[1]}.${parts[2]}`)
    .digest("base64url");
  return timingSafeEqualString(parts[3], expected);
}

// Mirrors src/lib/passkey-presence.ts. server.mjs is emitted without bundling,
// so this entrypoint cannot import from src/ at runtime.
function hasValidPasskeyPresence(req: IncomingMessage, tailnetNodeId: string | null): boolean {
  if (!tailnetNodeId) return false;
  const secret = process.env.COVEN_CAVE_PASSKEY_SESSION_SECRET;
  const token = getCookie(req.headers.cookie, PRESENCE_COOKIE);
  if (!secret || !token) return false;

  const parts = token.split(".");
  if (parts.length !== 6 || parts[0] !== "v1") return false;
  const expiresAt = Number(parts[1]);
  const field = /^[A-Za-z0-9_-]+$/;
  if (
    !Number.isFinite(expiresAt) ||
    expiresAt <= 0 ||
    !field.test(parts[2]) ||
    !field.test(parts[3]) ||
    !parts[4] ||
    !parts[5]
  ) {
    return false;
  }
  const body = parts.slice(0, 5).join(".");
  const expected = createHmac("sha256", secret).update(body).digest("base64url");
  return (
    timingSafeEqualString(parts[5], expected) &&
    expiresAt > Date.now() &&
    parts[2] === tailnetNodeId
  );
}

function bearerToken(req: IncomingMessage): string | null {
  const auth = req.headers.authorization ?? "";
  return auth.startsWith("Bearer ") ? auth.slice("Bearer ".length).trim() : null;
}

function isLoopbackHost(host: string | null | undefined): boolean {
  if (!host) return false;
  const hostname = host.startsWith("[") ? host.slice(1, host.indexOf("]")) : host.split(":")[0];
  return hostname === "127.0.0.1" || hostname === "localhost" || hostname === "::1";
}

function isLoopbackAddress(value: string | undefined): boolean {
  if (!value) return false;
  if (value === "::1" || value === "127.0.0.1") return true;
  if (value.startsWith("::ffff:")) return value.slice("::ffff:".length) === "127.0.0.1";
  return false;
}

/**
 * True for a Tailscale CGNAT address: 100.64.0.0/10 (v4) or the fd7a:115c:a1e0::/48
 * ULA range (v6). Mirrors isTailscaleIpHost in src/proxy-helpers.ts.
 */
function isTailscaleAddress(value: string): boolean {
  const address = value.startsWith("::ffff:") ? value.slice("::ffff:".length) : value;
  if (address.includes(".")) {
    const parts = address.split(".").map((part) => Number(part));
    return (
      parts.length === 4 &&
      parts.every((part) => Number.isInteger(part) && part >= 0 && part <= 255) &&
      parts[0] === 100 &&
      parts[1] >= 64 &&
      parts[1] <= 127
    );
  }
  return address.toLowerCase().startsWith("fd7a:115c:a1e0:");
}

/**
 * Normalizes an x-forwarded-for hop into a bare address: strips IPv6 brackets
 * and any `:port` suffix, and unwraps IPv4-mapped IPv6.
 */
function normalizeForwardedAddress(value: string): string {
  let address = value.trim();
  if (address.startsWith("[")) {
    const close = address.indexOf("]");
    if (close > 0) return address.slice(1, close).toLowerCase();
  }
  // A bare IPv6 literal contains multiple colons and carries no port here; only
  // strip a trailing :port from IPv4 (or bracket-less host:port) forms.
  if ((address.match(/:/g) ?? []).length === 1) address = address.split(":")[0];
  if (address.startsWith("::ffff:")) address = address.slice("::ffff:".length);
  return address.toLowerCase();
}

// Tailnet identity gate (cave-zm6pn). Remote (phone) access is authorized by
// per-device Tailscale identity rather than a shared bearer secret. Only stable
// node IDs named in COVEN_CAVE_TAILNET_ALLOWED_NODES are admitted; an empty
// allowlist disables the feature entirely (fail closed — no allowlist, no
// tailnet access).
//
// Why x-forwarded-for is trustworthy HERE specifically: the TCP peer must
// already be loopback, because `tailscale serve` terminates TLS and forwards to
// 127.0.0.1. A local process able to forge this header could instead connect
// directly to loopback, which grants strictly MORE authority (full local-peer
// trust via isDirectLoopbackRequest). So reading it adds no new exposure while
// upgrading remote auth from a shared secret to WireGuard-backed device
// identity.
const TAILNET_PEER_HEADER = "x-coven-cave-tailnet-peer";
const TAILNET_PEER_SECRET = randomUUID();
process.env.COVEN_CAVE_TAILNET_PEER_SECRET = TAILNET_PEER_SECRET;
const TAILNET_STATUS_REFRESH_MS = 30_000;

// Passkey presence (cave-brksh). A verified WebAuthn assertion proves a human
// authenticated on the device just now; this per-boot secret is what carries
// that fact from the assert route to the proxy on subsequent requests. Minted
// here for the same reason as the two secrets above — the value never leaves
// the process, and a restart invalidating every outstanding presence token is
// the desired behavior rather than a limitation.
process.env.COVEN_CAVE_PASSKEY_SESSION_SECRET = randomUUID();

function allowedTailnetNodeIds(): Set<string> {
  const raw = process.env.COVEN_CAVE_TAILNET_ALLOWED_NODES ?? "";
  return new Set(
    raw
      .split(",")
      .map((entry) => entry.trim())
      .filter((entry) => entry.length > 0),
  );
}

/**
 * address -> stable node ID, for allowlisted peers only. Refreshed off a
 * `tailscale status --json` poll rather than resolved per request: the request
 * handler below is synchronous and a per-request subprocess would add tens of
 * milliseconds to every request. A stale entry can only ever name a node that
 * was allowlisted anyway, and the refresh interval bounds how long a revoked
 * device keeps working.
 */
let tailnetPeerAddresses = new Map<string, string>();
let tailnetRefreshInFlight = false;

async function refreshTailnetPeers(): Promise<void> {
  const allowed = allowedTailnetNodeIds();
  if (allowed.size === 0) {
    tailnetPeerAddresses = new Map();
    return;
  }
  if (tailnetRefreshInFlight) return;
  tailnetRefreshInFlight = true;
  try {
    const { stdout } = await execFileAsync(
      process.env.COVEN_CAVE_TAILSCALE_BIN ?? "tailscale",
      ["status", "--json"],
      { timeout: 10_000, maxBuffer: 16 * 1024 * 1024, windowsHide: true },
    );
    const status = JSON.parse(stdout) as {
      Peer?: Record<string, { ID?: string; TailscaleIPs?: string[] }>;
    };
    const next = new Map<string, string>();
    for (const peer of Object.values(status.Peer ?? {})) {
      const nodeId = peer.ID;
      if (!nodeId || !allowed.has(nodeId)) continue;
      for (const ip of peer.TailscaleIPs ?? []) {
        next.set(normalizeForwardedAddress(ip), nodeId);
      }
    }
    tailnetPeerAddresses = next;
  } catch (err) {
    // Fail closed: an unreadable tailnet status must never leave a previously
    // built allowlist standing, or a revoked device would keep its access for
    // as long as `tailscale` stayed broken.
    tailnetPeerAddresses = new Map();
    console.warn("[cave] tailnet peer refresh failed:", (err as Error)?.message ?? err);
  } finally {
    tailnetRefreshInFlight = false;
  }
}

/**
 * The allowlisted stable node ID behind a Tailscale-Serve-forwarded request, or
 * null. Requires a loopback TCP peer (Serve always forwards over loopback) and
 * a forwarded-for hop that is both a Tailscale CGNAT address and currently
 * mapped to an allowlisted node.
 */
function resolveTailnetPeer(req: IncomingMessage): string | null {
  if (tailnetPeerAddresses.size === 0) return null;
  if (!isLoopbackAddress(req.socket.remoteAddress)) return null;
  const forwarded = req.headers["x-forwarded-for"];
  const first = (Array.isArray(forwarded) ? forwarded[0] : forwarded)?.split(",")[0];
  if (!first) return null;
  const address = normalizeForwardedAddress(first);
  if (!isTailscaleAddress(address)) return null;
  return tailnetPeerAddresses.get(address) ?? null;
}

/**
 * A request that provably originated on this machine: the TCP peer is
 * loopback (non-spoofable — read off the socket), no proxy forwarded it
 * (Tailscale Serve delivers remote phones over loopback but always adds
 * forwarding headers the remote client cannot strip), and the Host is a
 * loopback authority (a Serve route that forwards the ts.net Host fails this
 * even if its forwarding headers were ever absent). Deliberately redundant:
 * both the forwarding-marker and Host checks must fail for a forwarded
 * request to be misclassified as local.
 */
function isDirectLoopbackRequest(req: IncomingMessage): boolean {
  if (!isLoopbackAddress(req.socket.remoteAddress)) return false;
  for (const header of FORWARDING_HEADERS) {
    if (req.headers[header] !== undefined) return false;
  }
  return isLoopbackHost(req.headers.host);
}

function sameOrigin(value: string | undefined, expectedOrigin: string): boolean {
  if (!value) return true;
  try {
    const url = new URL(value);
    if (url.origin === expectedOrigin) return true;

    const expected = new URL(expectedOrigin);
    // Scheme-agnostic host match: `tailscale serve` terminates TLS upstream,
    // so a browser page served over https://<host>.ts.net opens its terminal
    // socket with Origin https://… while the expectation string here is built
    // as http://<Host>. The host (incl. port) equality is the actual
    // cross-site defence — a hostile page cannot declare this host as its
    // Origin — so the scheme difference must not 403 the upgrade.
    if (url.host === expected.host) return true;
    return (
      url.protocol === expected.protocol &&
      url.port === expected.port &&
      isLoopbackHost(url.host) &&
      isLoopbackHost(expected.host)
    );
  } catch {
    return false;
  }
}

function isAllowedUpgradeSource(req: IncomingMessage, tokenAuthenticated = false): boolean {
  const host = req.headers.host;
  // The peer must always be loopback: `tailscale serve` terminates TLS and
  // forwards to 127.0.0.1, so a legitimate tailnet client still arrives over
  // loopback. A non-loopback peer is a direct LAN/WAN connection — never trust.
  if (!isLoopbackAddress(req.socket.remoteAddress)) return false;
  if (!isLoopbackHost(host)) {
    // A meaningful same-origin/host gate needs a Host header; fail closed on
    // malformed upgrade requests instead of letting them ride a relaxation.
    if (!host) return false;
    // The only way a non-loopback Host is legitimate is a token-authenticated
    // upgrade (paired iOS app / handoff browser holding a signed access token)
    // arriving via `tailscale serve`, which forwards the request's
    // `<host>.ts.net` Host, NOT 127.0.0.1: the credential proves the caller,
    // exactly like proxy.ts's isAllowedApiHost(mobileAccessAuthenticated)
    // relaxation on REST. Without this, a paired phone's terminal 403s at the
    // host gate while every REST call works (the "terminal tab never
    // connects" bug). The sameOrigin gate below still blocks cross-site
    // browser upgrades. Tailnet membership alone is NOT authorization:
    // credential-less upgrades remain loopback-host only.
    if (tokenAuthenticated) return sameOrigin(req.headers.origin, `http://${host}`);
    return false;
  }
  return sameOrigin(req.headers.origin, `http://${host}`);
}

function firstQueryValue(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

/** `-1` is a capability probe: cursor-aware clients use it on their first
 * attach, then send the last delivered absolute byte cursor on reconnect.
 * Absence remains the legacy full-replay protocol. */
function parsePtyReplayCursor(value: string | string[] | undefined): number | undefined | null {
  const raw = firstQueryValue(value);
  if (raw === undefined) return undefined;
  if (raw === "-1") return -1;
  if (!/^(?:0|[1-9]\d*)$/.test(raw)) return null;
  const cursor = Number(raw);
  return Number.isSafeInteger(cursor) ? cursor : null;
}

type UpgradeQuery = Record<string, string | string[] | undefined>;

const UPGRADE_URL_BASE = "http://localhost";
const MAX_UPGRADE_QUERY_SEGMENTS = 1_000;
const ABSOLUTE_FORM_RE = /^[a-z][a-z\d+.-]*:\/\//i;

function boundedUpgradeQuery(suffix: string): string {
  if (!suffix.startsWith("?")) return "";

  const fragmentStart = suffix.indexOf("#", 1);
  const rawQuery = suffix.slice(1, fragmentStart === -1 ? undefined : fragmentStart);
  let segmentCount = 1;
  for (let index = 0; index < rawQuery.length; index += 1) {
    if (rawQuery[index] !== "&") continue;
    if (segmentCount >= MAX_UPGRADE_QUERY_SEGMENTS) return rawQuery.slice(0, index);
    segmentCount += 1;
  }
  return rawQuery;
}

function parseUpgradeTarget(rawUrl: string): { pathname: string; query: UpgradeQuery } {
  const pathEnd = rawUrl.search(/[?#]/);
  const rawPath = pathEnd === -1 ? rawUrl : rawUrl.slice(0, pathEnd);
  const suffix = pathEnd === -1 ? "" : rawUrl.slice(pathEnd);
  const normalizedPath = rawPath.replaceAll("\\", "/");
  const absoluteForm = ABSOLUTE_FORM_RE.exec(normalizedPath);

  // Prefix relative and origin-form targets with `/.` so WHATWG parsing cannot
  // reinterpret a leading `//` as an authority. The raw request remains
  // untouched when a valid non-PTY upgrade is forwarded to Next.
  const rootedPath = normalizedPath.startsWith("/") ? normalizedPath : `/${normalizedPath}`;
  const parsedUrl = absoluteForm
    ? new URL(normalizedPath)
    : new URL(`/.${rootedPath}`, UPGRADE_URL_BASE);

  // Bound the raw `&`-separated segments before URLSearchParams sees them.
  // querystring.parse() counts empty segments toward maxKeys, while iterating
  // URLSearchParams alone would skip them and parse the entire query first.
  parsedUrl.search = `?${boundedUpgradeQuery(suffix)}`;

  // WHATWG URL canonicalizes dot segments. Route against the pre-canonical
  // path so unusual request targets cannot broaden into /api/pty-ws. For a
  // standard absolute-form target, strip only its scheme and authority.
  let pathname = normalizedPath;
  if (absoluteForm) {
    const pathStart = normalizedPath.indexOf("/", absoluteForm[0].length);
    pathname = pathStart === -1 ? "/" : normalizedPath.slice(pathStart);
  }

  // node:querystring, used by url.parse(..., true), returns a null-prototype
  // object and processes at most 1,000 segments by default. Preserve both
  // details while retaining first-value and duplicate ordering semantics.
  const query: UpgradeQuery = Object.create(null);
  for (const [key, value] of parsedUrl.searchParams) {
    const current = query[key];
    if (current === undefined) query[key] = value;
    else if (Array.isArray(current)) current.push(value);
    else query[key] = [current, value];
  }

  return { pathname, query };
}

function isPtyAuthRequired(): boolean {
  return Boolean(accessToken() || SIDECAR_TOKEN);
}

function shouldRejectUnauthenticatedPtyUpgrade({
  sidecarTokenConfigured = false,
  accessTokenConfigured = false,
  tokenAuthenticated = false,
  directLoopback = false,
} = {}) {
  if (tokenAuthenticated || directLoopback) return false;
  return sidecarTokenConfigured || accessTokenConfigured;
}

/**
 * Authorize an /api/events-ws upgrade (#5830). It shares the PTY upgrade's
 * source, origin and credential checks, so a remote or forwarded client needs
 * the paired access or sidecar credential. It deliberately omits the PTY's
 * remote passkey-presence gate: the event socket exposes only invalidation
 * metadata, never a shell, and paired apps must refresh without a passkey
 * prompt. Failures return a bare status and disclose nothing about the broker.
 */
function authorizeEventUpgrade(req: IncomingMessage, query: UpgradeQuery): 200 | 401 | 403 {
  const tokenAuthenticated = isPtyAuthRequired() ? isAuthorized(req, query) : false;
  if (!isAllowedUpgradeSource(req, tokenAuthenticated)) return 403;
  if (shouldRejectUnauthenticatedPtyUpgrade({
    sidecarTokenConfigured: Boolean(SIDECAR_TOKEN),
    accessTokenConfigured: Boolean(accessToken()),
    tokenAuthenticated,
    directLoopback: isDirectLoopbackRequest(req),
  })) return 401;
  return 200;
}

function isAuthorized(req: IncomingMessage, query: Record<string, string | string[] | undefined>): boolean {
  if (!isPtyAuthRequired()) return false;

  const queryToken = firstQueryValue(query[ACCESS_QUERY_PARAM]);
  const sidecarQueryToken = firstQueryValue(query[SIDECAR_QUERY_PARAM]);
  const candidates = [bearerToken(req), queryToken, sidecarQueryToken, ...getTokensFromCookie(req.headers.cookie)];
  return candidates.some(isExpectedPtyToken);
}

function loopbackHostname(raw = process.env.HOSTNAME) {
  if (raw === "127.0.0.1" || raw === "localhost" || raw === "::1") {
    return raw;
  }
  return "127.0.0.1";
}

function loopbackHttpEndpoint(hostname: string, port: number): string {
  const urlHostname = hostname === "::1" ? `[${hostname}]` : hostname;
  return `http://${urlHostname}:${port}`;
}

const dev = process.env.NODE_ENV !== "production";
const hostname = loopbackHostname();
const port = cavePort();

ownStartupWorkerShutdown();
const app = next({ dev, hostname, port });
const handle = app.getRequestHandler();
// src/instrumentation.ts starts background services explicitly; routes load on demand.

const wss = new WebSocketServer({ noServer: true });
const remotePtyClients = new Set<WebSocket>();

// ── Event plane (#5830) ───────────────────────────────────────────────────────
// Invalidations only, over /api/events-ws: "this snapshot may be stale". Off
// unless COVEN_CAVE_EVENT_PLANE_ENABLED=1; with the switch off there is no
// broker, the upgrade is refused, and publishing is a quiet no-op. Next routes
// reach the broker through this globalThis bridge because Next bundles them
// apart from this server.
const eventBroker = isEventPlaneEnabled(process.env)
  ? createEventBroker({
    ringCountLimit: boundedPositiveInt(
      process.env.COVEN_CAVE_EVENT_RING_COUNT,
      EVENT_RING_COUNT_DEFAULT,
      EVENT_RING_COUNT_MAX,
    ),
  })
  : null;
const eventPlanePublisher: CaveEventPlanePublisher = {
  enabled: eventBroker !== null,
  markResourceChanged: (topic, entityIds) => eventBroker?.publish(topic, entityIds),
};
globalThis.__covenCaveEventPlanePublisher = eventPlanePublisher;
// Aggregate counters only, for /api/daemon/diagnostics (#5862).
globalThis.__covenCaveEventPlaneDiagnostics = () => summarizeEventPlaneDiagnostics(eventBroker?.diagnostics() ?? null);
// ws refuses anything past maxPayload with its own 1009 close; frames between
// the protocol bound and this get the protocol's 4402 from the broker.
const eventWss = new WebSocketServer({ noServer: true, maxPayload: MAX_EVENT_MESSAGE_BYTES * 4 });
const remoteEventClients = new Set<WebSocket>();

function refuseEventUpgrade(socket: { write(chunk: string): unknown; destroy(): void }, status: 401 | 403 | 404): void {
  const line = status === 401 ? "401 Unauthorized" : status === 403 ? "403 Forbidden" : "404 Not Found";
  socket.write(`HTTP/1.1 ${line}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
  socket.destroy();
}

/**
 * Authorize first, so a refused client learns nothing about the plane, then
 * refuse a disabled plane, then hand the socket to the broker. Remote clients
 * are tracked so a device-access policy change ends their sessions, as it
 * does for remote terminals.
 */
function handleEventUpgrade(
  req: IncomingMessage,
  socket: Parameters<WebSocketServer["handleUpgrade"]>[1],
  head: Buffer,
  query: UpgradeQuery,
): void {
  const status = authorizeEventUpgrade(req, query);
  if (status !== 200) {
    refuseEventUpgrade(socket, status);
    return;
  }
  const broker = eventBroker;
  if (!broker) {
    refuseEventUpgrade(socket, 404);
    return;
  }
  eventWss.handleUpgrade(req, socket, head, (ws: WebSocket) => {
    const handlers = broker.attach(ws);
    const remote = !isDirectLoopbackRequest(req);
    const releaseRemote = remote ? deviceAccess.holdRemoteConnection() : null;
    if (remote) remoteEventClients.add(ws);
    const closed = () => {
      remoteEventClients.delete(ws);
      releaseRemote?.();
      handlers.closed();
    };
    ws.on("message", (data: RawData, isBinary: boolean) => handlers.message(data, isBinary));
    ws.on("pong", () => handlers.pong());
    ws.once("close", closed);
    ws.once("error", closed);
  });
}
const deviceAccessSecret = randomUUID();
process.env.COVEN_CAVE_DEVICE_ACCESS_SECRET = deviceAccessSecret;
// NOT awaited. Hardening the device-access store spawns a PowerShell ACL probe
// per file on Windows, and when those stall the server never reaches listen() —
// the packaged-server probe then reports "did not answer within 90000 ms"
// (cave-9jt60). Device pairing is one feature; it does not get to decide
// whether the server exists. It fails closed on its own instead.
// Discovery hardens the parent Cave directory. Windows inheritance propagation
// can undo a concurrent child DACL repair, so finish that attempt first.
const discoveryInitialization = Promise.withResolvers<void>();
const deferredDeviceAccess = deferDeviceAccessStore(async () => {
  await discoveryInitialization.promise;
  return createDeviceAccessStore();
});
const deviceAccessStore = deferredDeviceAccess.store;
const deviceAccess = createDeviceAccessGateway({
  store: deviceAccessStore,
  isDirectLoopback: isDirectLoopbackRequest,
  sidecarToken: SIDECAR_TOKEN,
  packaged: process.env.COVEN_CAVE_BUNDLE === "1",
  stampSecret: deviceAccessSecret,
  onAuthenticated(req, device) {
    req.headers[TAILNET_PEER_HEADER] = `${TAILNET_PEER_SECRET}:${device.peer.nodeId}`;
  },
  onPolicyChanged() {
    for (const client of remotePtyClients) client.terminate();
    for (const client of remoteEventClients) client.terminate();
  },
});

let closeHttpForShutdown: (() => Promise<void>) | undefined;
let httpShutdownStarted = false;
function shutdownHttpServer(): void {
  if (httpShutdownStarted) return;
  httpShutdownStarted = true;
  cleanupStandaloneClientV1Discovery();
  terminatePtySessions();
  void globalThis.__covenCaveDrainWarmHarnessWorkers?.().catch(() => {});
  eventBroker?.shutdown();
  void coordinateStartupWorkerShutdown(closeHttpForShutdown ?? (() => Promise.resolve())).then(result => {
    const complete = [result.http, ...Object.values(result.workers)].every(outcome => outcome.status === "drained");
    if (!complete) console.warn("[startup-workers] Incomplete shutdown:", result);
    process.exit(complete ? 0 : 1);
  }, error => {
    console.error("[startup-workers] Shutdown failed:", error);
    process.exit(1);
  });
}

process.on("SIGINT", shutdownHttpServer);
process.on("SIGTERM", shutdownHttpServer);

await app.prepare();
const nextUpgradeHandler = app.getUpgradeHandler();

// Next's own bundled middleware (the one its router-server applies for
// `compress`), which this custom server otherwise bypasses (#5576).
const remoteJsonCompression = createRemoteJsonCompression(require("next/dist/compiled/compression"));

const server = createServer((req, res) => {
  // Both stamps are trustworthy only because any client-supplied copy dies
  // here, before Next (and proxy.ts) ever see the request.
  delete req.headers[LOCAL_PEER_HEADER];
  delete req.headers[TAILNET_PEER_HEADER];
  const directLoopback = isDirectLoopbackRequest(req);
  if (directLoopback) {
    req.headers[LOCAL_PEER_HEADER] = LOCAL_PEER_SECRET;
  }
  const tailnetNodeId = resolveTailnetPeer(req);
  if (tailnetNodeId) {
    req.headers[TAILNET_PEER_HEADER] = `${TAILNET_PEER_SECRET}:${tailnetNodeId}`;
  }
  const dispatch = () => {
    void deviceAccess.handle(req, res).then((handled) => {
      if (!handled) return handle(req, res);
    }).catch((error: unknown) => {
      console.error("[device-access] Request handling failed:", error);
      res.destroy(error instanceof Error ? error : undefined);
    });
  };
  if (shouldCompressRemoteRequest(req, directLoopback)) remoteJsonCompression(req, res, dispatch);
  else dispatch();
});

server.on("close", () => {
  void deviceAccess.close().then(() => deviceAccessStore.close()).catch((error: unknown) => {
    console.error("[device-access] Shutdown failed:", error);
  });
});

server.on("upgrade", async (req, socket, head) => {
  try {
    if (await deviceAccess.blocksUpgrade(req)) {
      socket.write("HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n");
      socket.destroy();
      return;
    }
  } catch (error) {
    console.error("[device-access] Upgrade refused:", error);
    socket.destroy();
    return;
  }
  let pathname: string;
  let query: UpgradeQuery;
  try {
    ({ pathname, query } = parseUpgradeTarget(req.url ?? "/"));
  } catch {
    socket.write("HTTP/1.1 400 Bad Request\r\nConnection: close\r\nContent-Length: 0\r\n\r\n");
    socket.destroy();
    return;
  }

  if (pathname === CAVE_EVENT_PATH) {
    handleEventUpgrade(req, socket, head, query);
    return;
  }

  if (pathname !== "/api/pty-ws") {
    if (pathname === "/_next/hmr") devServerMonitor?.noteLiveReload(String(query.id ?? ""), req.headers["user-agent"]);
    void nextUpgradeHandler(req, socket, head).catch((err) => {
      console.error(`Failed to handle websocket upgrade for ${req.url ?? "unknown url"}`, err);
      socket.destroy();
    });
    return;
  }

  // Verify credentials before the host gate: a valid signed access token
  // (paired iOS terminal / handoff browser over `tailscale serve`, which
  // forwards the `<host>.ts.net` Host) legitimately arrives with a
  // non-loopback Host and must pass the source gate on the strength of its
  // token — mirroring proxy.ts's isAllowedApiHost relaxation on REST.
  // Forwarding headers are not credentials at this boundary: a local process
  // can forge them, so allowlisted tailnet identity alone must never authorize
  // spawning or adopting a shell. The resolved tailnet node id is still needed
  // below to verify the passkey presence token's tailnet-device binding.
  const tailnetNodeId = resolveTailnetPeer(req);
  const tokenAuthenticated = isPtyAuthRequired() ? isAuthorized(req, query) : false;

  if (!isAllowedUpgradeSource(req, tokenAuthenticated)) {
    socket.write("HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n");
    socket.destroy();
    return;
  }

  // Direct, unforwarded loopback is the browser's no-prompt PTY path. Remote
  // and forwarded clients still need a configured credential before they can
  // spawn or adopt a shell.
  if (shouldRejectUnauthenticatedPtyUpgrade({
    sidecarTokenConfigured: Boolean(SIDECAR_TOKEN),
    accessTokenConfigured: Boolean(accessToken()),
    tokenAuthenticated,
    directLoopback: isDirectLoopbackRequest(req),
  })) {
    socket.write("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\nContent-Length: 0\r\n\r\n");
    socket.destroy();
    return;
  }

  // Unlike ordinary API requests, this upgrade is handled here rather than by
  // Next middleware. Apply the same remote passkey gate before granting shell
  // access; direct loopback remains exempt just as it is in proxy.ts.
  if (
    process.env.COVEN_CAVE_PASSKEY_REQUIRED === "1" &&
    !isDirectLoopbackRequest(req) &&
    !hasValidPasskeyPresence(req, tailnetNodeId)
  ) {
    socket.write("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\nContent-Length: 0\r\n\r\n");
    socket.destroy();
    return;
  }

  const threadId = String(query.threadId ?? "");
  if (!threadId) {
    socket.write("HTTP/1.1 400 Bad Request\r\nConnection: close\r\nContent-Length: 0\r\n\r\n");
    socket.destroy();
    return;
  }

  const replayCursor = parsePtyReplayCursor(query.ptyReplayCursor);
  if (replayCursor === null) {
    socket.write("HTTP/1.1 400 Bad Request\r\nConnection: close\r\nContent-Length: 0\r\n\r\n");
    socket.destroy();
    return;
  }

  let cwd: string | undefined;
  try {
    cwd = validateCwd(query.projectRoot ? String(query.projectRoot) : undefined);
  } catch {
    socket.write("HTTP/1.1 400 Bad Request\r\nConnection: close\r\nContent-Length: 0\r\n\r\n");
    socket.destroy();
    return;
  }

  const cols = Number.parseInt(String(query.cols ?? "120"), 10);
  const rows = Number.parseInt(String(query.rows ?? "40"), 10);

  wss.handleUpgrade(req, socket, head, (ws: WebSocket) => {
    if (!isDirectLoopbackRequest(req)) {
      remotePtyClients.add(ws);
      const releaseRemote = deviceAccess.holdRemoteConnection();
      ws.once("close", () => { remotePtyClients.delete(ws); releaseRemote(); });
    }
    handlePtyConnection(ws, threadId, cols, rows, cwd, replayCursor);
  });
});

closeHttpForShutdown = () => new Promise<void>((resolve, reject) => {
  if (!server.listening) { resolve(); return; }
  server.close(error => { if (error) reject(error); else resolve(); });
});

// Keep idle HTTP/1.1 connections open longer than clients hold them for
// reuse. Node's 5s default races connection pooling in URLSession (the iOS
// app) and `tailscale serve`'s upstream proxying — the server closes an idle
// socket just as the client reuses it, surfacing as sporadic "network
// connection lost" errors. headersTimeout must exceed keepAliveTimeout so a
// reused socket isn't reaped while request headers are mid-flight.
server.keepAliveTimeout = 75_000;
server.headersTimeout = 80_000;

if (!httpShutdownStarted) server.listen(port, hostname, () => {
  try {
    publishStandaloneClientV1DiscoveryRecord(loopbackHttpEndpoint(hostname, port));
  } catch (error) {
    reportClientV1DiscoveryUnavailable(error);
  } finally {
    // A refused discovery record disables client v1, but pairing still gets
    // its own independent, fail-closed ownership verification.
    discoveryInitialization.resolve();
  }
  logStartupHeapCeiling();
  console.log(`> Ready on ${loopbackHttpEndpoint(hostname, port)}`);
  // Discover the spawn PATH (the user's login shell) off the event loop now,
  // not on whichever request first needs it (#5448). Synchronous callers
  // (harness routes, onboarding install, SSH checks, model discovery) then read
  // the shared cache instead of blocking every request for the shell's
  // startup. Not awaited: startup is unchanged, and a request that arrives
  // first joins this same in-flight warm-up.
  void warmHarnessSpawnPath();
});



// Prime the tailnet allowlist immediately, then keep it fresh. unref() so the
// poll never holds the process open on its own.
if (allowedTailnetNodeIds().size > 0) {
  void refreshTailnetPeers();
  setInterval(() => void refreshTailnetPeers(), TAILNET_STATUS_REFRESH_MS).unref();
}

server.once("error", (err: NodeJS.ErrnoException) => {
  cleanupStandaloneClientV1Discovery();
  // The launcher keeps a bounded tail of this output and shows it verbatim when
  // the sidecar dies before it is ready (src-tauri/src/sidecar_startup.rs).
  // Printing the Error object alone put a stack and a properties dump —
  // `errno: -4091, syscall: 'listen'` — on the desktop startup screen, in front
  // of someone whose only real problem was that another copy already held the
  // port. Lead with one legible line; the object still follows it for the log.
  if (err.code === "EADDRINUSE") {
    console.error(
      `> Port ${port} on ${hostname} is already in use (EADDRINUSE); CovenCave cannot serve here.`,
    );
  }
  console.error(err);
  process.exit(1);
});

// ── Heap telemetry (cave-ksjt) ────────────────────────────────────────────────
// Long-lived servers (the packaged sidecar and dev runs alike) have died with
// "Ineffective mark-compacts near heap limit" after hours of uptime, leaving
// no evidence of WHAT filled the heap. This monitor makes the next episode
// diagnosable: it logs a structured warning once heap usage crosses a high
// watermark, and writes ONE heap snapshot per episode as the process
// approaches the limit — before the OOM kill destroys the evidence.
//
// Mirrors src/lib/coven-paths.ts covenHome()/caveHome() for the snapshot
// destination (server.ts is transpiled standalone and cannot import src/).

const HEAP_MONITOR_ENABLED = process.env.COVEN_CAVE_HEAP_MONITOR !== "0";
const HEAP_MONITOR_INTERVAL_MS = (() => {
  const env = Number.parseInt(process.env.COVEN_CAVE_HEAP_MONITOR_INTERVAL_MS ?? "", 10);
  return Number.isFinite(env) && env > 0 ? env : 300_000; // 5 minutes
})();
/** Log a structured warning at ≥85% of the V8 heap limit. */
const HEAP_WARN_RATIO = 0.85;
/** Write the per-episode heap snapshot at ≥95% — about to OOM, capture now. */
const HEAP_SNAPSHOT_RATIO = 0.95;
/** Snapshots kept in the diagnostics dir (oldest pruned first). */
const HEAP_SNAPSHOT_KEEP = 2;
/** Disambiguates snapshots written within the same millisecond. */
let heapSnapshotSeq = 0;

function heapDiagnosticsDir(): string {
  const covenHome = process.env.COVEN_HOME || join(homedir(), ".coven");
  const caveHome = process.env.COVEN_CAVE_HOME || join(covenHome, "cave");
  return join(caveHome, "diagnostics");
}

const mb = (bytes: number): string => `${Math.round(bytes / (1024 * 1024))}MB`;

/** Log the effective V8 heap ceiling once, alongside the ready/port line. */
function logStartupHeapCeiling(): void {
  console.log(`[heap-ceiling] heapLimit=${mb(getHeapStatistics().heap_size_limit)}`);
}

/** Prune oldest heap snapshots so the diagnostics dir never grows unbounded. */
function pruneHeapSnapshots(dir: string): void {
  const snapshots = readdirSync(dir)
    .filter((name) => name.startsWith("cave-heap-") && name.endsWith(".heapsnapshot"))
    .sort(); // names embed an ISO-like timestamp, so lexical order = age order
  while (snapshots.length > HEAP_SNAPSHOT_KEEP) {
    const oldest = snapshots.shift()!;
    try {
      unlinkSync(join(dir, oldest));
    } catch {
      // Already gone — fine.
    }
  }
}

function startHeapMonitor(): void {
  if (!HEAP_MONITOR_ENABLED) return;
  // Latches once per high-heap episode; re-arms after usage recovers below
  // the warn watermark so a later, separate episode captures its own snapshot.
  let snapshotWritten = false;

  const tick = (): void => {
    const heap = getHeapStatistics();
    const ratio = heap.used_heap_size / heap.heap_size_limit;
    if (ratio < HEAP_WARN_RATIO) {
      snapshotWritten = false;
      return;
    }

    const usage = process.memoryUsage();
    console.warn(
      `[heap-monitor] heapUsed=${mb(heap.used_heap_size)} heapLimit=${mb(heap.heap_size_limit)} ` +
        `(${Math.round(ratio * 100)}%) rss=${mb(usage.rss)} external=${mb(usage.external)} ` +
        `ptySessions=${activePtySessionCount()} uptimeMin=${Math.round(process.uptime() / 60)}`,
    );

    if (ratio < HEAP_SNAPSHOT_RATIO || snapshotWritten) return;
    // writeHeapSnapshot is synchronous and stop-the-world (seconds at GB
    // scale) — acceptable exactly once, when the alternative is dying with
    // no evidence minutes later.
    try {
      const dir = heapDiagnosticsDir();
      mkdirSync(dir, { recursive: true });
      const stamp = new Date().toISOString().replace(/[:.]/g, "-");
      const seq = String((heapSnapshotSeq += 1)).padStart(3, "0");
      const file = join(dir, `cave-heap-${stamp}-pid${process.pid}-${seq}.heapsnapshot`);
      writeHeapSnapshot(file);
      snapshotWritten = true;
      pruneHeapSnapshots(dir);
      console.warn(`[heap-monitor] wrote heap snapshot ${file}`);
    } catch (err) {
      // Diagnostics must never take the server down with it.
      snapshotWritten = true; // don't retry a failing write every tick
      console.warn(`[heap-monitor] failed to write heap snapshot`, err);
    }
  };

  // unref: telemetry must never keep the process alive on shutdown.
  setInterval(tick, HEAP_MONITOR_INTERVAL_MS).unref();
}

startHeapMonitor();

// The heap monitor sees only JavaScript memory. A development server also holds
// Turbopack's native memory, which once reached 142 GB unreported (#7233).
const devServerMonitor = dev && HEAP_MONITOR_ENABLED ? createDevServerMonitor() : null;
if (devServerMonitor) setInterval(() => void devServerMonitor.check(), HEAP_MONITOR_INTERVAL_MS).unref();
