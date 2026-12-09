import { ModelInventoryCache, positiveLimit } from "./model-inventory-cache.ts";
import { spawn } from "node:child_process";
import {
  CLAUDE_OPUS_5_CAVE_ID,
  parseClaudeCodeVersion,
  withClaudeOpusModels,
} from "../claude-models.ts";
import { canonicalProbeSpawnEnv, harnessSpawnEnv, warmHarnessSpawnPath } from "../harness-spawn-env.ts";
import { catalogForRuntime, type RuntimeModelOption } from "../runtime-models.ts";
import { claudeProbeEnvironment, collectClaudeProbeOutput } from "./claude-runtime-compatibility.ts";

const VERSION_TIMEOUT_MS = 2_500;
const FORCE_KILL_GRACE_MS = 250;
const MAX_VERSION_OUTPUT_BYTES = 4_096;
const CACHE_MS = 60_000;
const MAX_CACHE_ENTRIES = 64;
const MAX_CONCURRENT_DISCOVERIES = 4;

const CLAUDE_MODEL_ENV_KEYS = [
  "CLAUDE_CODE_USE_BEDROCK",
  "CLAUDE_CODE_USE_VERTEX",
  "CLAUDE_CODE_USE_FOUNDRY",
  "ANTHROPIC_BASE_URL",
  "ANTHROPIC_DEFAULT_OPUS_MODEL",
  "ANTHROPIC_DEFAULT_OPUS_MODEL_NAME",
] as const;

type ClaudeModelDependencies = {
  spawnImpl?: typeof spawn;
  scopedEnv?: (
    familiarId?: string | null,
  ) => Record<string, string | undefined>;
  probeEnv?: () => Record<string, string | undefined>;
  /** Warms the spawn-PATH cache off the event loop before the sync env builders run. */
  warmSpawnPath?: () => Promise<void>;
  timeoutMs?: number;
  forceKillGraceMs?: number;
  now?: () => number;
  cacheMs?: number;
  maxCacheEntries?: number;
  maxConcurrentDiscoveries?: number;
};

const cache = new ModelInventoryCache();
const inFlight = new Map<string, Promise<RuntimeModelOption[]>>();

function seedModels(): RuntimeModelOption[] {
  return [...(catalogForRuntime("claude")?.models ?? [])];
}

function modelEnvironment(
  env: Record<string, string | undefined>,
): Record<string, string | undefined> {
  return Object.fromEntries(
    CLAUDE_MODEL_ENV_KEYS.flatMap((key) => {
      const value = env[key]?.trim();
      return value ? [[key, value]] : [];
    }),
  );
}

function cacheKey(
  familiarId: string | null | undefined,
  env: Record<string, string | undefined>,
): string {
  return JSON.stringify([
    familiarId ?? "",
    ...CLAUDE_MODEL_ENV_KEYS.map((key) => env[key] ?? ""),
  ]);
}

function readVersion(dependencies: ClaudeModelDependencies): Promise<string | null> {
  const spawnImpl = dependencies.spawnImpl ?? spawn;
  try {
    const sourceEnv = (dependencies.probeEnv ?? canonicalProbeSpawnEnv)();
    const child = spawnImpl("claude", ["--version"], {
      env: claudeProbeEnvironment(sourceEnv) as NodeJS.ProcessEnv,
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });
    return collectClaudeProbeOutput(child, {
      timeoutMs: dependencies.timeoutMs ?? VERSION_TIMEOUT_MS,
      forceKillGraceMs: dependencies.forceKillGraceMs ?? FORCE_KILL_GRACE_MS,
      maxOutputBytes: MAX_VERSION_OUTPUT_BYTES,
      unrefForceKillTimer: true,
    });
  } catch {
    return Promise.resolve(null);
  }
}

async function discoverClaudeModels(
  key: string,
  env: Record<string, string | undefined>,
  dependencies: ClaudeModelDependencies,
): Promise<RuntimeModelOption[] | null> {
  const versionOutput = await readVersion(dependencies);
  if (!parseClaudeCodeVersion(versionOutput)) return null;

  const models = withClaudeOpusModels(seedModels(), { versionOutput, env });
  const currentTime = (dependencies.now ?? Date.now)();
  cache.set(
    key,
    { expiresAt: currentTime + (dependencies.cacheMs ?? CACHE_MS), models },
    positiveLimit(dependencies.maxCacheEntries, MAX_CACHE_ENTRIES),
    currentTime,
  );
  return models;
}

/**
 * Whether this familiar's Claude Code/provider configuration can still route
 * Opus 5 — asked at launch time, not only when the picker was built.
 *
 * Three-valued on purpose. `modelForRuntimeLaunch` hands Claude Code the family
 * alias `anthropic/opus`, and `modelForCaveFromRuntimeEcho` maps that echo back
 * to `anthropic/claude-opus-5`; the round trip is only truthful while the same
 * probe that gated the picker still holds. A selection persisted to a
 * conversation or a familiar default outlives that, so the launch boundary has
 * to re-ask.
 *
 * It deliberately does NOT reuse `listClaudeModelInventory` as the verdict.
 * That function degrades to the bare seed — which omits Opus 5 — on an env read
 * that throws, on the concurrent-discovery cap, and on a version probe that
 * times out. Reading any of those as "unavailable" would refuse a legitimate
 * turn for reasons that say nothing about the model, so an unusable probe
 * answers `unknown` and only a probe that actually ran answers `unavailable`.
 *
 * A cache hit is authoritative for free: `discoverClaudeModels` caches only
 * when the version parsed, so a cached entry is always a real verdict.
 */
export async function claudeOpus5Routability(
  familiarId?: string | null,
  dependencies: ClaudeModelDependencies = {},
): Promise<"available" | "unavailable" | "unknown"> {
  let providerEnv: Record<string, string | undefined>;
  // Only the real env builder needs the warm-up; an injected scopedEnv never
  // reads the spawn PATH (and tests stay off the user's login shell).
  // Awaited only when there is a warm-up to run: an unconditional await would
  // defer the synchronous discovery bookkeeping below by a microtask.
  const warmSpawnPath = dependencies.warmSpawnPath ?? (dependencies.scopedEnv ? undefined : warmHarnessSpawnPath);
  if (warmSpawnPath) await warmSpawnPath();
  try {
    providerEnv = modelEnvironment(
      (dependencies.scopedEnv ?? harnessSpawnEnv)(familiarId),
    );
  } catch {
    return "unknown";
  }
  const key = cacheKey(familiarId, providerEnv);
  const cached = cache.get(key, (dependencies.now ?? Date.now)());
  const models = cached?.models ?? await discoverClaudeModels(key, providerEnv, dependencies);
  if (!models) return "unknown";
  return models.some((model) => model.id === CLAUDE_OPUS_5_CAVE_ID)
    ? "available"
    : "unavailable";
}

/** Return the Claude seed augmented only when this familiar's concrete
 * Claude Code/provider configuration can route Opus 5. Version probing is an
 * availability check, not a provider entitlement listing, so this adapter
 * never claims a live/cached inventory for its seed-derived result. */
export async function listClaudeModelInventory(
  familiarId?: string | null,
  dependencies: ClaudeModelDependencies = {},
): Promise<{ models: RuntimeModelOption[]; provenance: "live" | "cached" | "fallback" }> {
  let providerEnv: Record<string, string | undefined>;
  // Only the real env builder needs the warm-up; an injected scopedEnv never
  // reads the spawn PATH (and tests stay off the user's login shell).
  // Awaited only when there is a warm-up to run: an unconditional await would
  // defer the synchronous discovery bookkeeping below by a microtask.
  const warmSpawnPath = dependencies.warmSpawnPath ?? (dependencies.scopedEnv ? undefined : warmHarnessSpawnPath);
  if (warmSpawnPath) await warmSpawnPath();
  try {
    providerEnv = modelEnvironment(
      (dependencies.scopedEnv ?? harnessSpawnEnv)(familiarId),
    );
  } catch {
    return { models: seedModels(), provenance: "fallback" };
  }
  const key = cacheKey(familiarId, providerEnv);
  const now = dependencies.now ?? Date.now;
  const cached = cache.get(key, now());
  if (cached) {
    return { models: [...cached.models], provenance: "fallback" };
  }
  const pending = inFlight.get(key);
  if (pending) {
    return { models: [...await pending], provenance: "fallback" };
  }
  if (
    inFlight.size >= positiveLimit(
      dependencies.maxConcurrentDiscoveries,
      MAX_CONCURRENT_DISCOVERIES,
    )
  ) {
    return { models: seedModels(), provenance: "fallback" };
  }

  const discovery = discoverClaudeModels(key, providerEnv, dependencies)
    .then((models) => models ?? seedModels())
    .finally(() => {
      if (inFlight.get(key) === discovery) inFlight.delete(key);
    });
  inFlight.set(key, discovery);
  return { models: [...await discovery], provenance: "fallback" };
}

export function clearClaudeModelCache(): void {
  cache.clear();
  inFlight.clear();
}
