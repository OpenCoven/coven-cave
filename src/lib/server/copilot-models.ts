import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { normalizeCopilotModels } from "../copilot-models.ts";
import { copilotStreamSpec } from "../copilot-stream.ts";
import { harnessSpawnEnv, warmHarnessSpawnPath } from "../harness-spawn-env.ts";
import type { RuntimeModelOption } from "../runtime-models.ts";
import {
  resolveCopilotRuntimeLaunch,
  type CopilotRuntimeLaunch,
} from "./copilot-runtime-launch.ts";

const RPC_TIMEOUT_MS = 8_000;
const FORCE_KILL_GRACE_MS = 250;
const MAX_HEADER_BYTES = 8 * 1024;
const MAX_BODY_BYTES = 1024 * 1024;
const MAX_TOTAL_BYTES = 2 * 1024 * 1024;
const RPC_HEADER_DELIMITER = Buffer.from("\r\n\r\n", "ascii");
const CACHE_MS = 60_000;
const MAX_CACHE_ENTRIES = 64;
const MAX_CONCURRENT_DISCOVERIES = 4;

type JsonRecord = Record<string, unknown>;

function record(value: unknown): JsonRecord | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as JsonRecord
    : null;
}

export class CopilotRpcFrameDecoder {
  private buffer = Buffer.alloc(0);
  private totalBytes = 0;
  private exceededTotalBudget = false;
  private readonly maxHeaderBytes: number;
  private readonly maxBodyBytes: number;
  private readonly maxTotalBytes: number;

  constructor(options: {
    maxHeaderBytes?: number;
    maxBodyBytes?: number;
    maxTotalBytes?: number;
  } = {}) {
    this.maxHeaderBytes = options.maxHeaderBytes ?? MAX_HEADER_BYTES;
    this.maxBodyBytes = options.maxBodyBytes ?? MAX_BODY_BYTES;
    this.maxTotalBytes = options.maxTotalBytes ?? MAX_TOTAL_BYTES;
    for (const limit of [this.maxHeaderBytes, this.maxBodyBytes, this.maxTotalBytes]) {
      if (!Number.isSafeInteger(limit) || limit < 0) {
        throw new Error("Copilot RPC byte budget must be a non-negative safe integer");
      }
    }
  }

  push(chunk: Buffer | string): unknown[] {
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    if (this.exceededTotalBudget || bytes.length > this.maxTotalBytes - this.totalBytes) {
      this.exceededTotalBudget = true;
      throw new Error("Copilot RPC output is too large");
    }
    this.totalBytes += bytes.length;
    this.buffer = Buffer.concat([this.buffer, bytes]);
    const frames: unknown[] = [];
    while (this.buffer.length > 0) {
      const headerEnd = this.buffer.indexOf(RPC_HEADER_DELIMITER);
      if (headerEnd < 0) {
        let delimiterPrefixBytes = 0;
        for (let size = Math.min(3, this.buffer.length); size > 0; size--) {
          if (this.buffer.subarray(this.buffer.length - size).equals(RPC_HEADER_DELIMITER.subarray(0, size))) {
            delimiterPrefixBytes = size;
            break;
          }
        }
        if (this.buffer.length - delimiterPrefixBytes > this.maxHeaderBytes) {
          throw new Error("Invalid Copilot RPC frame header");
        }
        break;
      }
      if (headerEnd > this.maxHeaderBytes) {
        throw new Error("Invalid Copilot RPC frame header");
      }
      const headers = this.buffer
        .subarray(0, headerEnd)
        .toString("latin1")
        .split("\r\n");
      const lengths: string[] = [];
      for (const line of headers) {
        // latin1 retains every byte for validation; ascii would mask high bits.
        if (/[^\t\x20-\x7e]/.test(line)) throw new Error("Invalid Copilot RPC frame header");
        const field = /^([!#$%&'*+.^_`|~0-9A-Za-z-]+):[ \t]*(.*)$/.exec(line);
        if (!field) throw new Error("Invalid Copilot RPC frame header");
        if (field[1]!.toLowerCase() === "content-length") {
          if (!/^\d+[ \t]*$/.test(field[2]!)) throw new Error("Invalid Copilot RPC frame header");
          lengths.push(field[2]!.trim());
        }
      }
      if (lengths.length !== 1) {
        throw new Error("Invalid Copilot RPC frame");
      }
      const bodyLength = Number(lengths[0]);
      if (!Number.isSafeInteger(bodyLength) || bodyLength > this.maxBodyBytes) {
        throw new Error("Copilot RPC frame is too large");
      }
      const bodyStart = headerEnd + 4;
      const frameEnd = bodyStart + bodyLength;
      if (!Number.isSafeInteger(frameEnd)) throw new Error("Copilot RPC frame is too large");
      if (this.buffer.length < frameEnd) break;
      const body = this.buffer.subarray(bodyStart, frameEnd);
      this.buffer = this.buffer.subarray(frameEnd);
      try {
        frames.push(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(body)));
      } catch {
        throw new Error("Invalid Copilot RPC frame JSON");
      }
    }
    return frames;
  }
}

export function encodeCopilotRpcFrame(value: unknown): Buffer {
  const body = Buffer.from(JSON.stringify(value), "utf8");
  return Buffer.concat([
    Buffer.from(`Content-Length: ${body.length}\r\n\r\n`, "ascii"),
    body,
  ]);
}

type CopilotModelDependencies = {
  spawnImpl?: typeof spawn;
  signal?: AbortSignal;
  /** Warms the spawn-PATH cache off the event loop before the sync env builder runs. */
  warmSpawnPath?: () => Promise<void>;
  scopedEnv?: (
    familiarId?: string | null,
  ) => Record<string, string | undefined>;
  resolveRuntimeLaunch?: typeof resolveCopilotRuntimeLaunch;
  timeoutMs?: number;
  forceKillGraceMs?: number;
  now?: () => number;
  cacheMs?: number;
  maxCacheEntries?: number;
  maxConcurrentDiscoveries?: number;
};

type CacheEntry = { expiresAt: number; models: RuntimeModelOption[] };
const cache = new Map<string, CacheEntry>();
const inFlight = new Map<string, Promise<RuntimeModelOption[]>>();

function positiveLimit(value: number | undefined, fallback: number): number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0
    ? value
    : fallback;
}

function pruneExpiredCache(now: number): void {
  for (const [key, entry] of cache) {
    if (entry.expiresAt <= now) cache.delete(key);
  }
}

function cacheModels(
  key: string,
  entry: CacheEntry,
  maxEntries: number,
): void {
  cache.delete(key);
  cache.set(key, entry);
  while (cache.size > maxEntries) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cache.delete(oldest);
  }
}

function copilotScopeKey(
  familiarId: string | null | undefined,
  env: Record<string, string | undefined>,
): string {
  const fingerprint = createHash("sha256")
    .update(
      Object.entries(env)
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([key, value]) => `${key}=${value ?? ""}`)
        .join("\u0000"),
    )
    .digest("hex");
  return `${familiarId ?? ""}\u0000${fingerprint}`;
}

function queryCopilotModels(
  launch: CopilotRuntimeLaunch,
  dependencies: CopilotModelDependencies,
  remainingMs: () => number,
): Promise<unknown | null> {
  return new Promise((resolve) => {
    const spawnImpl = dependencies.spawnImpl ?? spawn;
    const timeoutMs = dependencies.timeoutMs ?? RPC_TIMEOUT_MS;
    const expired = () => remainingMs() <= 0;
    const forceKillGraceMs =
      dependencies.forceKillGraceMs ?? FORCE_KILL_GRACE_MS;
    if (expired()) { resolve(null); return; }
    let child: ReturnType<typeof spawn>;
    try {
      child = spawnImpl(
        launch.command,
        [
          ...launch.fixedArgs,
          "--headless",
          "--no-auto-update",
          "--log-level",
          "error",
          "--stdio",
        ],
        {
          env: launch.env,
          stdio: ["pipe", "pipe", "pipe"],
          windowsHide: true,
        },
      );
    } catch {
      resolve(null);
      return;
    }

    const decoder = new CopilotRpcFrameDecoder();
    let settled = false;
    let closed = false;
    let forceKillTimer: ReturnType<typeof setTimeout> | null = null;
    const terminate = () => {
      if (closed) return;
      try {
        child.stdin?.end();
      } catch {
        // A closed stdin needs no cleanup.
      }
      if (closed) return;
      try {
        child.kill("SIGTERM");
      } catch {
        return;
      }
      if (closed) return;
      forceKillTimer ??= setTimeout(() => {
        if (closed) return;
        try {
          child.kill("SIGKILL");
        } catch {
          // The process already exited.
        }
      }, forceKillGraceMs);
      forceKillTimer.unref?.();
    };
    const finish = (value: unknown | null, terminateChild = true) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      if (terminateChild) terminate();
      resolve(expired() ? null : value);
    };
    const send = (id: number, method: string) => {
      if (settled) return;
      if (expired()) { finish(null); return; }
      try {
        const frame = encodeCopilotRpcFrame({
          jsonrpc: "2.0",
          id,
          method,
          params: {},
        });
        if (expired()) { finish(null); return; }
        child.stdin?.write(frame);
      } catch {
        finish(null);
      }
    };
    const sendModels = () => send(2, "models.list");
    const handle = (value: unknown) => {
      if (settled) return;
      if (expired()) { finish(null); return; }
      const response = record(value);
      if (!response || typeof response.id !== "number") return;
      if (response.id === 1) {
        const error = record(response.error);
        if (error?.code === -32601) {
          send(3, "ping");
        } else if ("result" in response) {
          sendModels();
        } else {
          finish(null);
        }
        return;
      }
      if (response.id === 3) {
        if ("result" in response) sendModels();
        else finish(null);
        return;
      }
      if (response.id === 2) {
        finish("result" in response ? response.result : null);
      }
    };

    const timeout = setTimeout(
      () => finish(null),
      Math.min(timeoutMs, Math.max(1, Math.ceil(remainingMs()))),
    );
    // Keep error handlers through post-result drain; logical completion does
    // not establish descriptor settlement. Close retires only this handle.
    const onError = () => finish(null);
    child.on("error", onError);
    child.once("close", () => {
      closed = true;
      if (forceKillTimer) clearTimeout(forceKillTimer);
      finish(null, false);
    });
    child.stdin?.on("error", onError);
    child.stdout?.on("error", onError);
    child.stderr?.on("error", onError);
    child.stdout?.on("data", (chunk: Buffer | string) => {
      if (settled) return;
      if (expired()) { finish(null); return; }
      try {
        for (const value of decoder.push(chunk)) handle(value);
      } catch {
        finish(null);
      }
    });
    child.stderr?.resume();
    send(1, "connect");
  });
}

async function discoverCopilotModels(
  env: Record<string, string | undefined>,
  cacheKey: string,
  dependencies: CopilotModelDependencies,
): Promise<RuntimeModelOption[]> {
  const executable = copilotStreamSpec()?.executable ?? "copilot";
  let launch: CopilotRuntimeLaunch;
  try {
    launch = await (
      dependencies.resolveRuntimeLaunch ?? resolveCopilotRuntimeLaunch
    )(executable, {
      spawnEnv: () => env as NodeJS.ProcessEnv,
    });
  } catch {
    return [];
  }
  if (launch.availability.state !== "ready") return [];
  const monotonicNow = performance.now.bind(performance);
  const deadline = monotonicNow() + (dependencies.timeoutMs ?? RPC_TIMEOUT_MS);
  const remainingMs = () => deadline - monotonicNow();
  const expired = () => remainingMs() <= 0;
  const response = await queryCopilotModels(launch, dependencies, remainingMs);
  if (expired()) return [];
  const models = normalizeCopilotModels(response);
  if (expired()) return [];
  if (models.length > 0) {
    const now = dependencies.now ?? Date.now;
    const currentTime = now();
    if (expired()) return [];
    pruneExpiredCache(currentTime);
    if (expired()) return [];
    const entry = {
      expiresAt: currentTime + (dependencies.cacheMs ?? CACHE_MS),
      models,
    };
    cacheModels(
      cacheKey,
      entry,
      positiveLimit(dependencies.maxCacheEntries, MAX_CACHE_ENTRIES),
    );
    if (expired()) {
      if (cache.get(cacheKey) === entry) cache.delete(cacheKey);
      return [];
    }
  }
  return models;
}

/** Read the authenticated, account-policy-scoped model inventory from Cave's
 * exact resolved Copilot CLI. */
export async function listCopilotModelInventory(
  familiarId?: string | null,
  dependencies: CopilotModelDependencies = {},
): Promise<{ models: RuntimeModelOption[]; provenance: "live" | "cached" }> {
  const unavailable = () => ({ models: [] as RuntimeModelOption[], provenance: "live" as const });
  const signal = dependencies.signal;
  if (signal?.aborted) return unavailable();
  const cancelled = Symbol("cancelled Copilot inventory wait");
  let cancelWait = () => {};
  const cancellation = new Promise<typeof cancelled>(resolve => { cancelWait = () => resolve(cancelled); });
  signal?.addEventListener("abort", cancelWait, { once: true });
  try {
    if (signal?.aborted) return unavailable();
    const timeoutMs = dependencies.timeoutMs ?? RPC_TIMEOUT_MS;
    const forceKillGraceMs = dependencies.forceKillGraceMs ?? FORCE_KILL_GRACE_MS;
    for (const timer of [timeoutMs, forceKillGraceMs]) {
      if (!Number.isSafeInteger(timer) || timer < 1 || timer > 2 ** 31 - 1) return unavailable();
    }
    // Explicit reads retain inherited/non-enumerable injected bindings. The
    // caller signal controls this wait, never the shared query's ownership.
    const capturedDependencies: CopilotModelDependencies = {
      signal: undefined,
      timeoutMs,
      forceKillGraceMs,
      spawnImpl: dependencies.spawnImpl,
      warmSpawnPath: dependencies.warmSpawnPath,
      scopedEnv: dependencies.scopedEnv,
      resolveRuntimeLaunch: dependencies.resolveRuntimeLaunch,
      now: dependencies.now,
      cacheMs: dependencies.cacheMs,
      maxCacheEntries: dependencies.maxCacheEntries,
      maxConcurrentDiscoveries: dependencies.maxConcurrentDiscoveries,
    };
    if (signal?.aborted) return unavailable();
    const warm = capturedDependencies.warmSpawnPath ?? (capturedDependencies.scopedEnv ? undefined : warmHarnessSpawnPath);
    if (warm) {
      const prepared = await Promise.race([warm(), cancellation]);
      if (prepared === cancelled || signal?.aborted) return unavailable();
    }
    if (signal?.aborted) return unavailable();
    let env: Record<string, string | undefined>;
    try { env = (capturedDependencies.scopedEnv ?? harnessSpawnEnv)(familiarId); }
    catch { return unavailable(); }
    if (signal?.aborted) return unavailable();
    const key = copilotScopeKey(familiarId, env);
    const now = capturedDependencies.now ?? Date.now;
    pruneExpiredCache(now());
    if (signal?.aborted) return unavailable();
    const cached = cache.get(key);
    if (cached) {
      cache.delete(key);
      cache.set(key, cached);
      return signal?.aborted ? unavailable() : { models: [...cached.models], provenance: "cached" };
    }
    let pending = inFlight.get(key);
    if (!pending) {
      if (inFlight.size >= positiveLimit(capturedDependencies.maxConcurrentDiscoveries, MAX_CONCURRENT_DISCOVERIES)) return unavailable();
      if (signal?.aborted) return unavailable();
      const discovery = discoverCopilotModels(env, key, capturedDependencies)
        .finally(() => { if (inFlight.get(key) === discovery) inFlight.delete(key); });
      inFlight.set(key, discovery);
      pending = discovery;
    }
    const models = await Promise.race([pending, cancellation]);
    if (models === cancelled || signal?.aborted) return unavailable();
    return { models: [...models], provenance: "live" };
  } catch (error) {
    if (signal?.aborted) return unavailable();
    throw error;
  } finally {
    signal?.removeEventListener("abort", cancelWait);
  }
}

/** Compatibility projection for callers that only need the entries. */
export async function listCopilotModels(
  familiarId?: string | null,
  dependencies: CopilotModelDependencies = {},
): Promise<RuntimeModelOption[]> {
  return (await listCopilotModelInventory(familiarId, dependencies)).models;
}

export function clearCopilotModelCache(): void {
  cache.clear();
  inFlight.clear();
}
