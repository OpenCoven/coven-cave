import { newestRuntimeModelFamilies } from "../runtime-model-families.ts";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { TextDecoder } from "node:util";
import { codexLaunchCommand } from "../codex-bin.ts";
import { harnessSpawnEnv, warmHarnessSpawnPath } from "../harness-spawn-env.ts";
import { isSafeRuntimeModelId, type RuntimeModelOption } from "../runtime-models.ts";

type Runtime = "codex" | "claude";
type RecordValue = Record<string, unknown>;
type Inventory = { models: RuntimeModelOption[]; provenance: "live" | "cached" | "unavailable" };
type Launch = { command: string; args: string[] };
type Dependencies = {
  /** Cancel this caller's wait, preserving shared discovery. */
  signal?: AbortSignal;
  spawnImpl?: typeof spawn;
  scopedEnv?: (familiarId?: string | null) => NodeJS.ProcessEnv;
  warmSpawnPath?: () => Promise<void>;
  launch?: (runtime: Runtime) => Launch;
  timeoutMs?: number;
  maxBytes?: number;
  now?: () => number;
};
const cache = new Map<string, { expiresAt: number; models: RuntimeModelOption[] }>();
const inFlight = new Map<string, Promise<RuntimeModelOption[] | null>>();
const unavailable = (): Inventory => ({ models: [], provenance: "unavailable" });

function record(value: unknown): RecordValue | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as RecordValue : null;
}

/** Use resolved launch IDs, never display aliases. Retired, hidden, and
 * migration-only choices are not advertised as current models. */
export function normalizeCliRuntimeModels(runtime: Runtime, values: unknown[]): RuntimeModelOption[] {
  const models = new Map<string, RuntimeModelOption>();
  const defaultRows = new Set<string>();
  for (const value of values) {
    const model = record(value);
    if (!model || model.hidden === true || model.deprecated === true || model.upgrade ||
      record(model.upgradeInfo)?.retirementAt) continue;
    const nativeId = runtime === "codex" ? model.model : model.resolvedModel;
    if (typeof nativeId !== "string" || nativeId.length > 256 || !isSafeRuntimeModelId(nativeId)) continue;
    const id = `${runtime === "codex" ? "openai" : "anthropic"}/${nativeId}`;
    const label = typeof model.displayName === "string" && model.displayName.trim() &&
      model.displayName.length <= 200 && !/[\u0000-\u001f\u007f]/.test(model.displayName)
      ? model.displayName.trim() : nativeId;
    // Claude's default row can resolve to the same ID as a named family row.
    if (!models.has(id) || (defaultRows.has(id) && model.value !== "default")) {
      models.set(id, { id, label });
      if (model.value === "default") defaultRows.add(id);
      else defaultRows.delete(id);
    }
  }
  return newestRuntimeModelFamilies([...models.values()]);
}

function launchFor(runtime: Runtime): Launch {
  if (runtime === "claude") {
    return { command: "claude", args: ["--input-format", "stream-json", "--output-format", "stream-json", "--verbose"] };
  }
  const launch = codexLaunchCommand();
  if (launch.unresolvedWindowsShim) throw new Error("Codex launch unavailable");
  return { command: launch.command, args: [...launch.fixedArgs, "app-server", "--stdio"] };
}

/** Initializes only the control protocol. No thread, prompt, turn, or tool is
 * executed. The response is reduced to model IDs/labels before retention. */
function query(runtime: Runtime, launch: Launch, env: NodeJS.ProcessEnv, dependencies: Dependencies, ownerRemainingMs?: () => number): Promise<RuntimeModelOption[] | null> {
  const timeoutMs = dependencies.timeoutMs ?? 8_000;
  const maxBytes = dependencies.maxBytes ?? 2 * 1024 * 1024;
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs <= 0 || timeoutMs > 2_147_483_647
    || !Number.isSafeInteger(maxBytes) || maxBytes <= 0) return Promise.resolve(null);
  const now = performance.now.bind(performance);
  const expires = now() + timeoutMs;
  const remainingMs = ownerRemainingMs ?? (() => expires - now());
  const expired = () => remainingMs() <= 0;
  if (expired()) return Promise.resolve(null);
  return new Promise((resolve) => {
    let child: ReturnType<typeof spawn>;
    try {
      child = (dependencies.spawnImpl ?? spawn)(launch.command, launch.args, {
        env, stdio: ["pipe", "pipe", "pipe"], windowsHide: true, shell: false,
      });
    } catch { resolve(null); return; }
    let settled = false;
    let closed = false;
    let killTimer: ReturnType<typeof setTimeout> | undefined;
    let bytes = 0;
    let buffer = "";
    const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
    const rows: unknown[] = [];
    const cursors = new Set<string>();
    let requestId = 1;
    let initialized = false;
    const finish = (models: RuntimeModelOption[] | null, terminate = true) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (terminate && !closed) {
        try { child.stdin?.end(); } catch { /* Drain unavailable; still attempt termination. */ }
        if (!closed) { try { child.kill("SIGTERM"); } catch { /* Unavailable; settlement is not proven. */ } }
        if (!closed) {
          killTimer = setTimeout(() => {
            if (!closed) { try { child.kill("SIGKILL"); } catch { /* Unavailable; settlement is not proven. */ } }
          }, 250);
          killTimer.unref();
        }
      }
      resolve(expired() ? null : models);
    };
    const timer = setTimeout(() => finish(null), Math.min(timeoutMs, Math.max(1, Math.ceil(remainingMs()))));
    const send = (value: unknown) => {
      if (settled) return;
      if (expired()) { finish(null); return; }
      try {
        const encoded = JSON.stringify(value) + "\n";
        if (expired()) { finish(null); return; }
        child.stdin?.write(encoded);
      } catch { finish(null); }
    };
    const handle = (value: unknown) => {
      if (expired()) { finish(null); return; }
      const message = record(value);
      if (!message) return;
      if (runtime === "claude") {
        const response = record(message.response);
        if (message.type !== "control_response" || response?.request_id !== "cave-model-inventory") return;
        const models = record(response.response)?.models;
        finish(response.subtype === "success" && Array.isArray(models)
          ? normalizeCliRuntimeModels(runtime, models) : null);
        return;
      }
      if (message.id !== requestId) return;
      const result = record(message.result);
      if (!result || message.error) { finish(null); return; }
      if (!initialized) {
        initialized = true;
        send({ method: "initialized" });
      } else {
        if (!Array.isArray(result.data)) { finish(null); return; }
        rows.push(...result.data);
        if (result.nextCursor == null) { finish(normalizeCliRuntimeModels(runtime, rows)); return; }
        if (typeof result.nextCursor !== "string" || cursors.has(result.nextCursor) || cursors.size >= 20) {
          finish(null); return;
        }
        cursors.add(result.nextCursor);
      }
      send({ id: ++requestId, method: "model/list", params: {
        limit: 100, includeHidden: false, ...(initialized && result.nextCursor ? { cursor: result.nextCursor } : {}),
      } });
    };
    const account = (chunk: Buffer | string): Buffer | false => {
      if (settled) return false;
      if (expired()) { finish(null); return false; }
      const raw = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      if (raw.length > maxBytes - bytes) { finish(null); return false; }
      bytes += raw.length;
      return raw;
    };
    const onError = () => finish(null);
    // Errors remain consumed during post-result drain; close retires this handle only.
    child.on("error", onError);
    child.stdin?.on("error", onError);
    child.stdout?.on("error", onError);
    child.stderr?.on("error", onError);
    child.once("close", () => { closed = true; clearTimeout(killTimer); finish(null, false); });
    if (expired()) finish(null);
    if (!settled) child.stdout?.on("data", (chunk: Buffer | string) => {
      const raw = account(chunk);
      if (raw === false) return;
      let decoded: string;
      try { decoded = decoder.decode(raw, { stream: true }); }
      catch { finish(null); return; }
      const next = buffer + decoded;
      if (Buffer.byteLength(next, "utf8") > maxBytes) { finish(null); return; }
      buffer = next;
      let newline;
      while (!settled && (newline = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, newline).trim();
        buffer = buffer.slice(newline + 1);
        if (!line) continue;
        try { handle(JSON.parse(line)); } catch { finish(null); }
      }
    });
    if (!settled) child.stderr?.on("data", (chunk: Buffer | string) => { account(chunk); });
    send(runtime === "codex"
      ? { id: 1, method: "initialize", params: { clientInfo: { name: "coven_cave_models", version: "1" } } }
      : { type: "control_request", request_id: "cave-model-inventory", request: { subtype: "initialize" } });
  });
}

export async function listCliRuntimeModels(runtime: Runtime, familiarId?: string | null, dependencies: Dependencies = {}): Promise<Inventory> {
  const signal = dependencies.signal;
  if (signal?.aborted) return unavailable();
  const timeoutMs = dependencies.timeoutMs ?? 8_000;
  const maxBytes = dependencies.maxBytes ?? 2 * 1024 * 1024;
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs <= 0 || timeoutMs > 2_147_483_647
    || !Number.isSafeInteger(maxBytes) || maxBytes <= 0) return unavailable();
  const cacheNow = dependencies.now ?? performance.now.bind(performance);
  // Read declared bindings explicitly: spread would discard inherited/non-enumerable injections.
  dependencies = {
    signal, timeoutMs, maxBytes,
    spawnImpl: dependencies.spawnImpl,
    scopedEnv: dependencies.scopedEnv,
    warmSpawnPath: dependencies.warmSpawnPath,
    launch: dependencies.launch,
    now: cacheNow,
  };
  const cancelled = Symbol("cancelled CLI inventory wait");
  let cancelWait = () => {};
  const cancellation = new Promise<typeof cancelled>((resolve) => { cancelWait = () => resolve(cancelled); });
  signal?.addEventListener("abort", cancelWait, { once: true });
  try {
    if (signal?.aborted) return unavailable();
    const warm = dependencies.warmSpawnPath ?? (dependencies.scopedEnv ? undefined : warmHarnessSpawnPath);
    if (warm) {
      const prepared = await Promise.race([warm(), cancellation]);
      if (prepared === cancelled || signal?.aborted) return unavailable();
    }
    if (signal?.aborted) return unavailable();
    let env: NodeJS.ProcessEnv;
    let launch: Launch;
    try {
      env = (dependencies.scopedEnv ?? harnessSpawnEnv)(familiarId);
      launch = (dependencies.launch ?? launchFor)(runtime);
    } catch { return unavailable(); }
    if (signal?.aborted) return unavailable();
    const now = cacheNow();
    if (!Number.isFinite(now)) return unavailable();
    for (const [key, entry] of cache) if (entry.expiresAt <= now) cache.delete(key);
    const fingerprint = createHash("sha256").update(JSON.stringify([
      launch, Object.entries(env).sort(([a], [b]) => a.localeCompare(b)),
    ])).digest("hex");
    const key = `${runtime}\0${familiarId ?? ""}\0${fingerprint}`;
    const cached = cache.get(key);
    if (cached) return signal?.aborted ? unavailable() : { models: cached.models.map((m) => ({ ...m })), provenance: "cached" };
    if (signal?.aborted) return unavailable();
    let pending = inFlight.get(key);
    if (!pending) {
      if (inFlight.size >= 4) return unavailable();
      const monotonicNow = performance.now.bind(performance);
      const deadline = monotonicNow() + timeoutMs;
      const remainingMs = () => deadline - monotonicNow();
      const expired = () => remainingMs() <= 0;
      pending = query(runtime, launch, env, { ...dependencies, signal: undefined }, remainingMs).then((models) => {
        if (expired()) return null;
        if (models?.length) {
          const currentTime = cacheNow();
          if (expired() || !Number.isFinite(currentTime)) return null;
          const entry = { models, expiresAt: currentTime + 60_000 };
          cache.set(key, entry);
          if (expired()) {
            if (cache.get(key) === entry) cache.delete(key);
            return null;
          }
          while (cache.size > 64) cache.delete(cache.keys().next().value!);
          if (expired()) {
            if (cache.get(key) === entry) cache.delete(key);
            return null;
          }
        }
        return models;
      }).finally(() => { inFlight.delete(key); });
      inFlight.set(key, pending);
    }
    const models = await Promise.race([pending, cancellation]);
    if (models === cancelled || signal?.aborted) return unavailable();
    return models ? { models: models.map((m) => ({ ...m })), provenance: "live" } : unavailable();
  } catch (error) {
    if (signal?.aborted) return unavailable();
    throw error;
  } finally {
    signal?.removeEventListener("abort", cancelWait);
  }
}

export function clearCliRuntimeModelCache(): void { cache.clear(); inFlight.clear(); }
