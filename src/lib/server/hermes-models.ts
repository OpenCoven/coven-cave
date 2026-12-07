import { parseBoundedJsonBody } from "../voice/bounded-json.ts";
import { createHash } from "node:crypto";
import { cleanModelId, isSyntheticLocalModel } from "../chat-model-state.ts";
import { harnessSpawnEnv, warmHarnessSpawnPath } from "../harness-spawn-env.ts";
import {
  hermesApiConfig,
  hermesResponsesUrl,
  type HermesApiConfig,
} from "../hermes-responses-stream.ts";
import type { RuntimeModelOption } from "../runtime-models.ts";

const MODEL_LIST_TIMEOUT_MS = 2_500;
const MAX_MODEL_LIST_BYTES = 512 * 1024;
const CACHE_MS = 60_000;
const MAX_CACHE_ENTRIES = 64;
const MAX_CONCURRENT_DISCOVERIES = 4;

type HermesModelDependencies = {
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
  /** Warms the spawn-PATH cache off the event loop before the sync env builder runs. */
  warmSpawnPath?: () => Promise<void>;
  scopedEnv?: (
    familiarId?: string | null,
  ) => Record<string, string | undefined>;
  timeoutMs?: number;
  maxBytes?: number;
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

function hermesScopeKey(
  familiarId: string | null | undefined,
  config: HermesApiConfig,
): string {
  const credentialFingerprint = createHash("sha256")
    .update(config.apiKey)
    .digest("hex");
  return `${familiarId ?? ""}\u0000${config.baseUrl}\u0000${credentialFingerprint}`;
}

async function readBoundedPayload(
  response: Response,
  controller: AbortController,
  maxBytes: number,
  checkDeadline: () => void,
): Promise<unknown | null> {
  try {
    return await parseBoundedJsonBody({ headers: response.headers, body: response.body, signal: controller.signal }, maxBytes, checkDeadline);
  } catch {
    // Logical refusal and body cancellation do not prove transport settlement.
    controller.abort();
    return null;
  }
}

async function discoverHermesModels(
  config: HermesApiConfig,
  dependencies: HermesModelDependencies,
): Promise<RuntimeModelOption[]> {
  const timeoutMs = dependencies.timeoutMs ?? MODEL_LIST_TIMEOUT_MS;
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 2 ** 31 - 1) return [];
  const controller = new AbortController();
  const expires = performance.now() + timeoutMs;
  const checkDeadline = () => {
    if (performance.now() >= expires) controller.abort(new Error("Hermes model request timed out"));
    controller.signal.throwIfAborted();
  };
  const cancelled = Symbol("Hermes header timeout");
  let cancelWait!: () => void;
  const cancellation = new Promise<typeof cancelled>(resolve => { cancelWait = () => resolve(cancelled); });
  controller.signal.addEventListener("abort", cancelWait, { once: true });
  const timer = setTimeout(
    () => controller.abort(new Error("Hermes model request timed out")),
    timeoutMs,
  );
  try {
    checkDeadline();
    const pending = (dependencies.fetchImpl ?? fetch)(
      hermesResponsesUrl(config).replace(/\/responses$/, "/models"),
      {
        headers: { authorization: `Bearer ${config.apiKey}` },
        signal: controller.signal,
        redirect: "error",
      },
    ).then(response => {
      // Retain a reaction after logical timeout: a late transport response
      // must not publish models or retain an unread body.
      try { checkDeadline(); } catch (error) {
        void response.body?.cancel().catch(() => {});
        throw error;
      }
      return response;
    });
    const response = await Promise.race([pending, cancellation]);
    if (response === cancelled) return [];
    try { checkDeadline(); } catch (error) {
      void response.body?.cancel().catch(() => {});
      throw error;
    }
    if (!response.ok) {
      controller.abort();
      void response.body?.cancel().catch(() => {});
      return [];
    }
    const payload = await readBoundedPayload(
      response,
      controller,
      dependencies.maxBytes ?? MAX_MODEL_LIST_BYTES,
      checkDeadline,
    );
    checkDeadline();
    const data = payload && typeof payload === "object" && !Array.isArray(payload)
      ? (payload as { data?: unknown }).data
      : null;
    if (!Array.isArray(data)) return [];

    const models = new Map<string, RuntimeModelOption>();
    for (const item of data) {
      const id = cleanModelId(
        item && typeof item === "object"
          ? (item as { id?: unknown }).id
          : null,
      );
      if (id && !isSyntheticLocalModel(id, "hermes")) {
        // Hermes's model_routes inventory exposes aliases as id and their
        // configured backing model as root. Keep the alias for launch; the
        // configured value only informs the menu, never response identity.
        const root = cleanModelId((item as { root?: unknown }).root);
        const configuredModelId = root && root !== id ? root : null;
        models.set(id, {
          id,
          label: configuredModelId ? `${id} (configured: ${configuredModelId})` : id,
          ...(configuredModelId ? { configuredModelId } : {}),
        });
      }
    }
    checkDeadline();
    return [...models.values()];
  } catch {
    return [];
  } finally {
    controller.signal.removeEventListener("abort", cancelWait);
    clearTimeout(timer);
  }
}

/** Read the familiar-scoped provider inventory for a bare-local Hermes
 * binding. The caller owns the profile/SSH gate; this resolver validates the
 * endpoint and caches only successful results against its credential scope. */
export async function listHermesModelInventory(
  familiarId?: string | null,
  dependencies: HermesModelDependencies = {},
): Promise<{ models: RuntimeModelOption[]; provenance: "live" | "cached" }> {
  const signal = dependencies.signal;
  const unavailable = () => ({ models: [] as RuntimeModelOption[], provenance: "live" as const });
  if (signal?.aborted) return unavailable();
  const timeoutMs = dependencies.timeoutMs ?? MODEL_LIST_TIMEOUT_MS;
  const maxBytes = dependencies.maxBytes ?? MAX_MODEL_LIST_BYTES;
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 2 ** 31 - 1
    || !Number.isSafeInteger(maxBytes) || maxBytes < 0) return unavailable();
  // Match CLI inventory: explicitly retain inherited/non-enumerable bindings
  // and do not reread caller options after asynchronous preparation.
  dependencies = {
    signal, timeoutMs, maxBytes,
    fetchImpl: dependencies.fetchImpl,
    scopedEnv: dependencies.scopedEnv,
    warmSpawnPath: dependencies.warmSpawnPath,
    now: dependencies.now,
    cacheMs: dependencies.cacheMs,
    maxCacheEntries: dependencies.maxCacheEntries,
    maxConcurrentDiscoveries: dependencies.maxConcurrentDiscoveries,
  };
  const cancelled = Symbol("cancelled Hermes inventory wait");
  let cancelWait = () => {};
  const cancellation = new Promise<typeof cancelled>((resolve) => { cancelWait = () => resolve(cancelled); });
  signal?.addEventListener("abort", cancelWait, { once: true });
  try {
    if (signal?.aborted) return unavailable();
    const now = dependencies.now ?? (() => performance.now());
    // Match the existing CLI inventory's caller-only wait: a cancelled waiter
    // neither cancels shared warmup nor takes ownership of shared discovery.
    const warm = dependencies.warmSpawnPath ?? (dependencies.scopedEnv ? undefined : warmHarnessSpawnPath);
    if (signal?.aborted) return unavailable();
    if (warm) {
      const prepared = await Promise.race([warm(), cancellation]);
      if (prepared === cancelled || signal?.aborted) return unavailable();
    }
    let config: HermesApiConfig | null;
    try {
      const env = (dependencies.scopedEnv ?? harnessSpawnEnv)(familiarId);
      config = hermesApiConfig({ HERMES_API_URL: env.HERMES_API_URL, HERMES_API_KEY: env.HERMES_API_KEY });
    } catch { return unavailable(); }
    if (signal?.aborted || !config) return unavailable();
    const key = hermesScopeKey(familiarId, config);
    pruneExpiredCache(now());
    const cached = cache.get(key);
    if (cached) {
      cache.delete(key); cache.set(key, cached);
      return signal?.aborted ? unavailable() : { models: [...cached.models], provenance: "cached" };
    }
    if (signal?.aborted) return unavailable();
    let pending = inFlight.get(key);
    if (!pending) {
      if (inFlight.size >= positiveLimit(dependencies.maxConcurrentDiscoveries, MAX_CONCURRENT_DISCOVERIES)) return unavailable();
      const queryDependencies = { ...dependencies, signal: undefined, timeoutMs, maxBytes };
      if (signal?.aborted) return unavailable();
      const discovery = discoverHermesModels(config, queryDependencies)
        .then((models) => {
          if (models.length > 0) {
            const cachedAt = now();
            pruneExpiredCache(cachedAt);
            cacheModels(key, { expiresAt: cachedAt + positiveLimit(queryDependencies.cacheMs, CACHE_MS), models }, positiveLimit(queryDependencies.maxCacheEntries, MAX_CACHE_ENTRIES));
          }
          return models;
        })
        .finally(() => { if (inFlight.get(key) === discovery) inFlight.delete(key); });
      inFlight.set(key, discovery); pending = discovery;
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
export async function listHermesModels(
  familiarId?: string | null,
  dependencies: HermesModelDependencies = {},
): Promise<RuntimeModelOption[]> {
  return (await listHermesModelInventory(familiarId, dependencies)).models;
}

export function clearHermesModelCache(): void {
  cache.clear();
  inFlight.clear();
}
