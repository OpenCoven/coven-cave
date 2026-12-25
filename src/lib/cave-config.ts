import { readFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { caveHome } from "./coven-paths.ts";
import { normalizeFlowSessionCompletions, normalizeFlowSessionReferences } from "./flow-session.ts";
import { writeJsonAtomic } from "./server/atomic-write.ts";
import { withCaveHomeReconciledStore } from "./server/cave-home-migration.ts";
import { readCachedStore } from "./server/store-read-cache.ts";
import { invalidateSessionsListCache } from "./server/sessions-list-cache.ts";
import {
  reconcileHubAccessTokenForOrigin,
  rememberHubAccessToken,
  splitHubAccessToken,
} from "./hub-access-token.ts";
import {
  type ChatAutoArchivePolicy,
  extendUntilIso,
  heldByPerson,
  normalizeChatAutoArchivePolicy,
  type ReflectionTrigger,
  shouldAutoArchiveOnReflection,
  SUMMON_GRACE_DAYS,
  waitingOnPerson,
} from "./chat-auto-archive.ts";
import { deriveChatAttention } from "./chat-attention.ts";
import { hasActiveChatRun } from "./server/chat-stop-registry.ts";
import {
  type ChatAutoRenamePolicy,
  normalizeChatAutoRenamePolicy,
} from "./chat-auto-rename.ts";
import {
  type FamiliarRuntime,
  normalizeFamiliarRuntime,
} from "./familiar-runtime.ts";
import { conversationAttentionEvidence, loadConversation } from "./cave-conversations.ts";
import { normalizeHermesProfileBinding, type HermesProfileBinding } from "./hermes-profiles.ts";
import {
  implicitNativeInferenceRoute,
  normalizeInferenceRoute,
  type InferenceRoute,
} from "./inference-routes.ts";
import { runtimeOwnsModelDefault } from "./runtime-models.ts";
import type { UserProfile } from "./user-profile-shared.ts";
import {
  defaultTravelState,
  normalizeFamiliarOmnigent,
  normalizeMultiHostConfig,
  normalizeOmnigentConfig,
  normalizeRemoteHosts,
  normalizeTravelState,
} from "./cave-config-normalize.ts";

export {
  defaultTravelState,
  normalizeFamiliarOmnigent,
  normalizeMultiHostConfig,
  normalizeOmnigentConfig,
  normalizeRemoteHosts,
  normalizeTravelState,
} from "./cave-config-normalize.ts";

const CONFIG_PATH = path.join(/* turbopackIgnore: true */ caveHome(), "config.json");
const STATE_PATH = path.join(/* turbopackIgnore: true */ caveHome(), "state.json");
const CONFIG_SCHEMA_VERSION = 1;

export class CaveConfigCompatibilityError extends Error {
  readonly code: "invalid_cave_config" | "unsupported_cave_config_version" | "invalid_cave_state";

  constructor(
    code: CaveConfigCompatibilityError["code"],
    message: string,
  ) {
    super(message);
    this.name = "CaveConfigCompatibilityError";
    this.code = code;
  }
}

export function isCaveConfigCompatibilityError(error: unknown): error is CaveConfigCompatibilityError {
  return error instanceof CaveConfigCompatibilityError;
}

const DEFAULT_CONFIG: CaveConfig = {
  version: CONFIG_SCHEMA_VERSION,
  defaults: { harness: "codex", model: "" },
  familiars: {},
  roles: [],
  addons: {
    github: false,
    code: false,
    browser: false,
    flow: false,
    journal: false,
    docs: false,
  },
  marketplace: { installed: {} },
  multiHost: { mode: "local", hubUrl: "", executorUrls: [] },
  omnigent: {
    enabled: false,
    baseUrl: "",
    defaultAgentId: "",
    defaultHostId: "",
    defaultWorkspace: "",
    hostMap: {},
    hostWorkspaceMap: {},
    exposeHostsInComposer: true,
  },
  inferenceRoutes: {},
  remoteHosts: [],
};

function defaultConfig(): CaveConfig {
  return {
    version: DEFAULT_CONFIG.version,
    defaults: { ...DEFAULT_CONFIG.defaults },
    familiars: {},
    roles: [],
    addons: { ...DEFAULT_CONFIG.addons },
    marketplace: { installed: {} },
    multiHost: { ...DEFAULT_CONFIG.multiHost, executorUrls: [] },
    omnigent: { ...DEFAULT_CONFIG.omnigent },
    inferenceRoutes: {},
    remoteHosts: [],
  };
}

export async function recordKnowledgePackSeed(
  packId: string,
  target: { target: "vault" | "project"; root?: string },
): Promise<string> {
  return withConfigLock(async () => {
    const cfg = await loadConfigUnlocked();
    const seededAt = new Date().toISOString();
    const nextEntry: KnowledgePackSeedEntry = {
      id: packId,
      target: target.target,
      ...(target.root ? { root: target.root } : {}),
      seededAt,
    };
    const existing = cfg.marketplace.knowledgePacks ?? [];
    const knowledgePacks = [
      ...existing.filter(
        (entry) =>
          !(entry.id === nextEntry.id && entry.target === nextEntry.target && (entry.root ?? "") === (nextEntry.root ?? "")),
      ),
      nextEntry,
    ];
    const updated: CaveConfig = {
      ...cfg,
      marketplace: {
        ...cfg.marketplace,
        knowledgePacks,
      },
    };
    await mkdir(path.dirname(CONFIG_PATH), { recursive: true });
    await writeJsonAtomic(CONFIG_PATH, updated);
    return seededAt;
  });
}

function defaultState(): CaveState {
  return {
    sessionFamiliar: {},
    sessionTitles: {},
    sessionTitleAuto: {},
    sessionTitleManual: {},
    sessionTitleRevision: {},
    sessionArchived: {},
    sessionSacrificed: {},
    sessionKeep: {},
    sessionPinned: {},
    sessionRestored: {},
    sessionReflected: {},
    sessionArchiveExtendedUntil: {},
    sessionOwned: {},
    sessionFlow: {},
    sessionFlowCompleted: {},
    sessionFlowAmbiguous: {},
    mergedPrAutoArchived: {},
    travel: defaultTravelState(),
  };
}

function normalizeSessionTitleManual(value: unknown): Record<string, true> {
  const normalized: Record<string, true> = {};
  if (!value || typeof value !== "object" || Array.isArray(value)) return normalized;
  for (const [sessionId, isManual] of Object.entries(value)) {
    if (sessionId && isManual === true) normalized[sessionId] = true;
  }
  return normalized;
}

function normalizeSessionTitleRevision(value: unknown): Record<string, number> {
  const normalized: Record<string, number> = {};
  if (!value || typeof value !== "object" || Array.isArray(value)) return normalized;
  for (const [sessionId, revision] of Object.entries(value)) {
    if (
      sessionId &&
      typeof revision === "number" &&
      Number.isSafeInteger(revision) &&
      revision >= 0
    ) {
      normalized[sessionId] = revision;
    }
  }
  return normalized;
}

/** Per-familiar overrides for Omnigent session create. */
export type FamiliarOmnigentBinding = {
  agentId?: string;
  hostId?: string;
  workspace?: string;
};

export type FamiliarBinding = {
  harness: string;
  model: string;
  /** Non-secret provider/protocol connection. Missing derives native:<harness>. */
  inferenceRouteId?: string;
  /** An explicit route id was missing, disabled, or incompatible with harness. */
  hasInvalidInferenceRouteBinding?: boolean;
  display_name?: string;
  role?: string;
  /** Explicit familiar Type id(s) (familiar-types.ts). May be a single id or
   *  comma-separated list of ids for multi-type selection. Absent/empty = "general". */
  familiarType?: string;
  pronouns?: string;
  description?: string;
  color?: string;
  note?: string;
  voiceProvider?: string;
  voiceModel?: string;
  voiceName?: string;
  /** Image generation (Brain tab): "" inherit | "openai" | "gemini" | "off". */
  imageProvider?: string;
  imageModel?: string;
  imageSize?: string;
  imageQuality?: string;
  autoSelfReport?: boolean;
  /** Per-agent Asana assignment. The PAT is app-wide (one connection); this
   *  decides whether THIS familiar works with Asana tasks. Undefined = on when
   *  the app is connected (the seamless default); false opts the agent out. */
  asanaEnabled?: boolean;
  /** Optional Asana workspace gid this familiar is scoped to (empty = all of
   *  the connected user's workspaces). */
  asanaWorkspaceGid?: string;
  /** Explicit per-familiar X research grant. Missing is always false. */
  xResearchEnabled?: boolean;
  /** Explicit per-familiar X publishing grant. Missing is always false. */
  xPublishEnabled?: boolean;
  runtime?: FamiliarRuntime;
  /** Explicit Hermes profile target. Never infer this from the sticky CLI profile. */
  hermesProfile?: HermesProfileBinding;
  /** A persisted profile target was present but failed validation. Launch
   * routes must reject it rather than silently using Hermes's sticky profile. */
  hasInvalidHermesProfileBinding?: boolean;
  /** Per-familiar Omnigent fleet defaults (agent/host/workspace). */
  omnigent?: FamiliarOmnigentBinding;
};

type FamiliarBindingPatch = {
  [K in keyof FamiliarBinding]?: FamiliarBinding[K] | null;
};

type CaveConfigPatch = Omit<
  Partial<CaveConfig>,
  "defaults" | "familiars" | "inferenceRoutes" | "chatAutoArchive" | "chatAutoRename"
> & {
  defaults?: Partial<FamiliarBinding>;
  familiars?: Record<string, FamiliarBindingPatch | null>;
  inferenceRoutes?: Record<string, InferenceRoute | null>;
  multiHost?: Partial<CaveMultiHostConfig>;
  omnigent?: Partial<CaveOmnigentConfig>;
  remoteHosts?: CaveRemoteHost[];
  chatAutoArchive?: Partial<ChatAutoArchivePolicy>;
  chatAutoRename?: Partial<ChatAutoRenamePolicy>;
};

export type RoleConfigEntry = {
  id: string;
  familiar: string;
  active: boolean;
  activatedAt?: string;
};

export type MarketplaceInstallEntry = {
  version: string;
  source: string;
  installedAt: string;
  /** Runtime that performed and verified the installation. Legacy entries omit it. */
  runtime?: string;
  /** ISO timestamp of the most recent runtime verification. */
  verifiedAt?: string;
  /** Version of the Craft specification/package that was verified. */
  craftVersion?: string;
};

export type MarketplaceInstallMetadata = Pick<
  MarketplaceInstallEntry,
  "runtime" | "verifiedAt" | "craftVersion"
>;

export type KnowledgePackSeedEntry = {
  id: string;
  target: "vault" | "project";
  root?: string;
  seededAt: string;
};

export type CaveMultiHostConfig = {
  mode: "local" | "hub";
  hubUrl: string;
  executorUrls: string[];
};

/** Omnigent control-plane settings for Cave Fleet. Token is never stored —
 *  server reads `~/.omnigent/auth_tokens.json` (or OMNIGENT_TOKEN). */
export type CaveOmnigentConfig = {
  /** Explicit opt-in (Settings → Daemon toggle). The toggle only appears once
   *  OMNIGENT_SERVER_URL is in the Cave Vault; until BOTH hold, every Omnigent
   *  surface stays hidden and Cave makes no Omnigent requests. Default off. */
  enabled: boolean;
  baseUrl: string;
  defaultAgentId: string;
  defaultHostId: string;
  defaultWorkspace: string;
  hostMap: Record<string, string>;
  /** host_id / name / hostMap alias → absolute workspace path on that host. */
  hostWorkspaceMap: Record<string, string>;
  exposeHostsInComposer: boolean;
};

/** A registered remote execution host chats can run on (over SSH). Cave never
 *  stores key material — `host` is an ssh alias/hostname the user's own ssh
 *  config can reach non-interactively. */
export type CaveRemoteHost = {
  host: string;
  /** Remote working directory harness sessions start in. */
  cwd: string;
  /** Remote Coven executable. Defaults to "coven". */
  command?: string;
};

export type CaveTravelQueueItem = {
  id: string;
  kind: "chat" | "workflow" | "job";
  summary: string;
  createdAt: string;
  status: "pending" | "syncing" | "failed" | "synced";
  payload?: unknown;
  lastError?: string;
};

export type CaveTravelState = {
  manualOffline: boolean;
  hubUnreachableSince: string | null;
  lastHubReachableAt: string | null;
  staleCache: boolean;
  localSubdaemonWakeRequestedAt: string | null;
  localBindHost: "127.0.0.1";
  offlineQueue: CaveTravelQueueItem[];
};

export type CaveConfig = {
  version: number;
  defaults: FamiliarBinding;
  familiars: Record<string, Partial<FamiliarBinding>>;
  inferenceRoutes: Record<string, InferenceRoute>;
  roles: RoleConfigEntry[];
  addons?: {
    github?: boolean;
    code?: boolean;
    browser?: boolean;
    flow?: boolean;
    journal?: boolean;
    docs?: boolean;
  };
  marketplace: {
    installed: Record<string, MarketplaceInstallEntry>;
    knowledgePacks?: KnowledgePackSeedEntry[];
  };
  multiHost: CaveMultiHostConfig;
  /** Omnigent server used for fleet runs (hosts / sessions / host chip). */
  omnigent: CaveOmnigentConfig;
  /** Chat-selectable remote hosts (beyond per-familiar runtime bindings). */
  remoteHosts: CaveRemoteHost[];
  /** Operator profile (Settings → Profile). Image lives in ~/.coven/user-avatar.*, not here. */
  profile?: UserProfile;
  /** Auto-archive policy for chats (see chat-auto-archive.ts). Absent = defaults. */
  chatAutoArchive?: ChatAutoArchivePolicy;
  /** Periodic context-aware rename policy for chats (see chat-auto-rename.ts). Absent = defaults. */
  chatAutoRename?: ChatAutoRenamePolicy;
};

export type CaveState = {
  /** Session to owning familiar id. */
  sessionFamiliar: Record<string, string>;
  /** Session to Cave-side title override. Wins over the daemon's title when present. */
  sessionTitles: Record<string, string>;
  /** Session to the last title auto-rename set (provenance). Present only while the
   *  current override still equals it. Lets the periodic rename tell its own
   *  titles from a person's (chat-auto-rename.ts). */
  sessionTitleAuto: Record<string, string>;
  /** Explicit manual title ownership. Unlike absence of auto provenance, this
   *  remains authoritative when a person chooses text equal to an auto default.
   *  Legacy sessions omit it and may still be recognized by known defaults. */
  sessionTitleManual: Record<string, true>;
  /** Monotonic ownership revision. Every manual or automatic title mutation
   *  increments it, including same-text ownership changes. */
  sessionTitleRevision: Record<string, number>;
  /** Session to ISO timestamp when archived in the Cave. Empty when unarchived. */
  sessionArchived: Record<string, string>;
  /** Session to ISO timestamp when sacrificed (soft-deleted) in the Cave. Hidden from lists. */
  sessionSacrificed: Record<string, string>;
  /** Session to ISO timestamp when marked keep (never auto-archived). */
  sessionKeep: Record<string, string>;
  /** Session id -> ISO stamp when it was pinned. Absent means unpinned. */
  sessionPinned: Record<string, string>;
  /** Session to ISO timestamp when last restored in the Cave. Overrides an
   *  older archive stamp Coven itself holds, which the Cave cannot clear. */
  sessionRestored: Record<string, string>;
  /** Session to ISO timestamp when an automatic reflection wrapped it up. The
   *  sweep archives it once it is idle; anything a person does clears it. */
  sessionReflected: Record<string, string>;
  /** Session to ISO deadline before which auto-archive sweeps must skip it. */
  sessionArchiveExtendedUntil: Record<string, string>;
  /** Sessions created through Cave's browser-facing session API. */
  sessionOwned: Record<string, string>;
  /** Durable execution ownership, independent of capped/clearable Flow history. */
  sessionFlow?: Record<string, import("./flow-session.ts").FlowSessionReference>;
  /** Reconciliation eligibility survives history clearing; false means pending. */
  sessionFlowCompleted?: Record<string, boolean>;
  /** Ambiguous legacy owners remain excluded after history eviction or clearing. */
  sessionFlowAmbiguous?: Record<string, boolean>;
  /** Session → PR key ("owner/repo#N") whose merge already auto-archived it
   *  once. Makes the merged-chat sweep one-shot: summoning the chat sticks. */
  mergedPrAutoArchived: Record<string, string>;
  /** Travel/offline authority state for laptop Cave when the server hub drops. */
  travel: CaveTravelState;
};

export function sessionTitleRevision(
  state: CaveState,
  sessionId: string,
): number {
  return state.sessionTitleRevision[sessionId] ?? 0;
}

function incrementSessionTitleRevision(state: CaveState, sessionId: string): void {
  const current = sessionTitleRevision(state, sessionId);
  if (current >= Number.MAX_SAFE_INTEGER) {
    throw new Error(`session title revision exhausted for ${sessionId}`);
  }
  state.sessionTitleRevision[sessionId] = current + 1;
}

async function loadConfigUnlocked(): Promise<CaveConfig> {
  let raw: string;
  try {
    raw = await readFile(CONFIG_PATH, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException | undefined)?.code === "ENOENT") return defaultConfig();
    throw error;
  }

  let parsed: Partial<CaveConfig>;
  try {
    const value: unknown = JSON.parse(raw);
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      throw new CaveConfigCompatibilityError(
        "invalid_cave_config",
        "Cave configuration is invalid. Restore a valid config.json backup before changing settings.",
      );
    }
    parsed = value as Partial<CaveConfig>;
  } catch (error) {
    if (isCaveConfigCompatibilityError(error)) throw error;
    throw new CaveConfigCompatibilityError(
      "invalid_cave_config",
      "Cave configuration is invalid. Restore a valid config.json backup before changing settings.",
    );
  }

  const version = parsed.version ?? CONFIG_SCHEMA_VERSION;
  if (!Number.isSafeInteger(version) || version < 1) {
    throw new CaveConfigCompatibilityError(
      "invalid_cave_config",
      "Cave configuration has an invalid schema version. Restore a valid config.json backup before changing settings.",
    );
  }
  if (version > CONFIG_SCHEMA_VERSION) {
    throw new CaveConfigCompatibilityError(
      "unsupported_cave_config_version",
      "Cave configuration was written by a newer version of Cave. Update Cave before changing settings.",
    );
  }

  try {
    const config: CaveConfig = {
      version,
      defaults: { ...DEFAULT_CONFIG.defaults, ...(parsed.defaults ?? {}) },
      familiars: parsed.familiars ?? {},
      inferenceRoutes: normalizeStoredInferenceRoutes(parsed.inferenceRoutes),
      roles: parsed.roles ?? [],
      addons: {
        github: parsed.addons?.github ?? false,
        code: parsed.addons?.code ?? false,
        browser: parsed.addons?.browser ?? false,
        flow: parsed.addons?.flow ?? false,
        // addons.roles was removed (cave-vp4h); stored configs that still
        // carry it parse fine — unknown keys are ignored and dropped on the
        // next write.
        journal: parsed.addons?.journal ?? false,
        docs: parsed.addons?.docs ?? false,
      },
      marketplace: {
        installed: parsed.marketplace?.installed ?? {},
        knowledgePacks: Array.isArray(parsed.marketplace?.knowledgePacks)
          ? parsed.marketplace.knowledgePacks.flatMap((entry): KnowledgePackSeedEntry[] => {
              if (!entry || typeof entry !== "object") return [];
              const seed = entry as Partial<KnowledgePackSeedEntry>;
              if (typeof seed.id !== "string" || !seed.id.trim()) return [];
              if (seed.target !== "vault" && seed.target !== "project") return [];
              if (typeof seed.seededAt !== "string" || !Number.isFinite(Date.parse(seed.seededAt))) return [];
              return [{
                id: seed.id,
                target: seed.target,
                ...(typeof seed.root === "string" && seed.root.trim() ? { root: seed.root } : {}),
                seededAt: seed.seededAt,
              }];
            })
          : [],
      },
      multiHost: normalizeMultiHostConfig(parsed.multiHost),
      omnigent: normalizeOmnigentConfig(parsed.omnigent),
      remoteHosts: normalizeRemoteHosts(parsed.remoteHosts),
      // Must be listed — this explicit shape drops unknown keys, and a dropped
      // profile would be erased by the next saveConfig round-trip.
      profile: parsed.profile,
      ...(parsed.chatAutoArchive !== undefined
        ? { chatAutoArchive: normalizeChatAutoArchivePolicy(parsed.chatAutoArchive) }
        : {}),
      ...(parsed.chatAutoRename !== undefined
        ? { chatAutoRename: normalizeChatAutoRenamePolicy(parsed.chatAutoRename) }
        : {}),
    };
    // Self-healing migration (cave-1v95): move an embedded token to
    // origin-bound vault custody and rewrite the config once. Token-free URLs
    // also reconcile legacy raw custody or clear custody bound to another
    // origin. Best-effort — a failed vault write keeps an embedded token
    // working exactly as before.
    if (sanitizeMultiHostHubToken(config)) {
      await writeJsonAtomic(CONFIG_PATH, config).catch(() => {});
    }
    return config;
  } catch (error) {
    if (isCaveConfigCompatibilityError(error)) throw error;
    throw new CaveConfigCompatibilityError(
      "invalid_cave_config",
      "Cave configuration is invalid. Restore a valid config.json backup before changing settings.",
    );
  }
}

/**
 * Read the config, serving an unchanged file from the stat-keyed cache.
 *
 * A miss takes the original locked path below, unchanged. The cache exists
 * because this is the single hottest store read in the app: one
 * `computeSessionsList` calls it three times — via `callDaemon` ->
 * `loadDaemonTarget`, `sweepAutoArchive`, and `sweepMergedPrAutoArchive` — on a
 * four-second poll, and each call was measured at 8.0ms p50 / 49.4ms p95 for a
 * file of a few dozen bytes. That cost is the reconciliation lock, not the
 * parse. See `server/store-read-cache.ts`.
 */
export function loadConfig(): Promise<CaveConfig> {
  return readCachedStore(CONFIG_PATH, () =>
    withCaveHomeReconciledStore("cave-config.json", loadConfigUnlocked),
  );
}

/** Reconcile the configured hub URL with origin-bound vault custody, splitting
 *  an embedded access token in place. Returns whether the URL was rewritten. */
function sanitizeMultiHostHubToken(config: Pick<CaveConfig, "multiHost">): boolean {
  const { url, token } = splitHubAccessToken(config.multiHost.hubUrl);
  if (token) {
    if (!rememberHubAccessToken(token, url)) return false;
    config.multiHost = { ...config.multiHost, hubUrl: url };
    return true;
  }
  reconcileHubAccessTokenForOrigin(url);
  return false;
}

function normalizeStoredInferenceRoutes(value: unknown): Record<string, InferenceRoute> {
  if (value === undefined) return {};
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Invalid inference routes.");
  }
  const routes: Record<string, InferenceRoute> = {};
  for (const [id, candidate] of Object.entries(value)) {
    const route = normalizeInferenceRoute(candidate);
    if (!route || route.id !== id) {
      throw new Error(`Invalid inference route: ${id}`);
    }
    routes[id] = route;
  }
  return routes;
}

function mergeInferenceRoutes(
  current: Record<string, InferenceRoute>,
  patch?: Record<string, InferenceRoute | null>,
): Record<string, InferenceRoute> {
  if (patch === undefined) return current;
  const routes = { ...current };
  for (const [id, candidate] of Object.entries(patch)) {
    if (candidate === null) {
      delete routes[id];
      continue;
    }
    const route = normalizeInferenceRoute(candidate);
    if (!route || route.id !== id) {
      throw new Error(`Invalid inference route: ${id}`);
    }
    routes[id] = route;
  }
  return routes;
}

function mergeFamiliarConfigs(
  current: CaveConfig["familiars"],
  patch: CaveConfigPatch["familiars"],
): CaveConfig["familiars"] {
  if (patch === undefined) return current;
  const updated: CaveConfig["familiars"] = { ...current };
  for (const [id, entry] of Object.entries(patch)) {
    if (entry === null) {
      delete updated[id];
      continue;
    }
    const next: Partial<FamiliarBinding> = { ...(updated[id] ?? {}) };
    for (const [key, value] of Object.entries(entry)) {
      if (
        key === "model" &&
        (value === null || (typeof value === "string" && value.trim() === ""))
      ) {
        // Model clearing is an intent, not an ordinary optional-field delete.
        // Keep the explicit sentinel so binding/config merges cannot resurrect
        // a previous Cave or provider default on the next launch.
        next.model = "";
      } else if (
        value === null ||
        value === undefined ||
        (typeof value === "string" && value.trim() === "" && key !== "model")
      ) {
        delete next[key as keyof FamiliarBinding];
      } else if (key === "omnigent" && value && typeof value === "object" && !Array.isArray(value)) {
        // Replace (not deep-merge) so cleared fields in Studio drop prior values.
        const merged = normalizeFamiliarOmnigent(value as FamiliarOmnigentBinding);
        if (merged) next.omnigent = merged;
        else delete next.omnigent;
      } else if (key === "hermesProfile") {
        const profile = normalizeHermesProfileBinding(value);
        if (!profile) throw new Error("Invalid Hermes profile binding.");
        next.hermesProfile = profile;
      } else {
        (next as Record<string, unknown>)[key] = value;
      }
    }
    if (Object.keys(next).length === 0) delete updated[id];
    else updated[id] = next;
  }
  return updated;
}

// In-process serialization of cave-config.json mutations. writeJsonAtomic makes
// each write torn-read-safe, but two concurrent load→merge→write calls both read
// the same snapshot and the second write drops the first patch's field. The
// Settings surface fires overlapping config PATCHes (palette-by-familiar loops,
// daemon + add-on toggles), so every config writer serializes its
// read-modify-write here — same pattern as stateMutex for cave-state.json.
let configMutex: Promise<unknown> = Promise.resolve();
async function withConfigLock<T>(fn: () => Promise<T>): Promise<T> {
  const previous = configMutex;
  let release!: () => void;
  configMutex = new Promise<void>((resolve) => { release = resolve; });
  try {
    await previous.catch(() => {});
    return await withCaveHomeReconciledStore("cave-config.json", fn);
  } finally {
    release();
  }
}

export async function saveConfig(patch: CaveConfigPatch): Promise<CaveConfig> {
  return withConfigLock(async () => {
  const current = await loadConfigUnlocked();
  const defaults = { ...current.defaults, ...(patch.defaults ?? {}) };
  // Profiles are always familiar-scoped. Drop legacy/manually supplied global
  // values before persistence so bare Hermes cannot inherit one.
  delete (defaults as Record<string, unknown>).hermesProfile;
  const updated: CaveConfig = {
    ...current,
    ...patch,
    // Deep-merge addons
    addons: {
      ...current.addons,
      ...(patch.addons ?? {}),
    },
    marketplace: {
      installed: {
        ...current.marketplace.installed,
        ...(patch.marketplace?.installed ?? {}),
      },
      knowledgePacks: patch.marketplace?.knowledgePacks ?? current.marketplace.knowledgePacks ?? [],
    },
    multiHost: normalizeMultiHostConfig({
      ...current.multiHost,
      ...(patch.multiHost ?? {}),
    }),
    omnigent: normalizeOmnigentConfig({
      ...current.omnigent,
      ...(patch.omnigent ?? {}),
    }),
    inferenceRoutes: mergeInferenceRoutes(
      current.inferenceRoutes,
      patch.inferenceRoutes,
    ),
    // Deep-merge defaults
    defaults,
    familiars: mergeFamiliarConfigs(current.familiars, patch.familiars),
    // Replace remoteHosts if provided (normalized + deduped, like roles)
    remoteHosts:
      patch.remoteHosts !== undefined ? normalizeRemoteHosts(patch.remoteHosts) : current.remoteHosts,
    // Replace roles if provided
    roles: patch.roles !== undefined ? patch.roles : current.roles,
    // Replace-if-provided ("in" so `{ profile: undefined }` clears the key).
    profile: "profile" in patch ? patch.profile : current.profile,
    // Merge-if-provided; partial patches inherit current values then defaults.
    chatAutoArchive:
      patch.chatAutoArchive !== undefined
        ? normalizeChatAutoArchivePolicy({
            ...current.chatAutoArchive,
            ...patch.chatAutoArchive,
          })
        : current.chatAutoArchive,
    chatAutoRename:
      patch.chatAutoRename !== undefined
        ? normalizeChatAutoRenamePolicy({
            ...current.chatAutoRename,
            ...patch.chatAutoRename,
          })
        : current.chatAutoRename,
  };
  // Split an embedded hub access token out before persisting (cave-1v95):
  // pasting the tokened invite URL stays the pairing UX, but the credential
  // goes to the local encrypted vault and only the clean URL reaches
  // config.json. Best-effort by design — if the vault write fails, the
  // embedded token is kept in place so hub connectivity never breaks.
  sanitizeMultiHostHubToken(updated);
  await mkdir(path.dirname(CONFIG_PATH), { recursive: true });
  await writeJsonAtomic(CONFIG_PATH, updated);
  return updated;
  });
}

export async function installMarketplacePlugin(
  pluginName: string,
  version: string,
  source: string,
  metadata: MarketplaceInstallMetadata = {},
): Promise<string> {
  return withConfigLock(async () => {
  const cfg = await loadConfigUnlocked();
  const installedAt = new Date().toISOString();
  const updated: CaveConfig = {
    ...cfg,
    marketplace: {
      ...cfg.marketplace,
      installed: {
        ...cfg.marketplace.installed,
        [pluginName]: {
          version,
          source,
          installedAt,
          ...(metadata.runtime ? { runtime: metadata.runtime } : {}),
          ...(metadata.verifiedAt ? { verifiedAt: metadata.verifiedAt } : {}),
          ...(metadata.craftVersion ? { craftVersion: metadata.craftVersion } : {}),
        },
      },
    },
  };
  await mkdir(path.dirname(CONFIG_PATH), { recursive: true });
  await writeJsonAtomic(CONFIG_PATH, updated);
  return installedAt;
  });
}

export async function uninstallMarketplacePlugin(pluginName: string): Promise<void> {
  return withConfigLock(async () => {
  const cfg = await loadConfigUnlocked();
  const installed = { ...cfg.marketplace.installed };
  delete installed[pluginName];
  const updated: CaveConfig = {
    ...cfg,
    marketplace: { ...cfg.marketplace, installed },
  };
  await mkdir(path.dirname(CONFIG_PATH), { recursive: true });
  await writeJsonAtomic(CONFIG_PATH, updated);
  });
}

export function bindingFor(config: CaveConfig, familiarId: string): FamiliarBinding {
  const f = config.familiars[familiarId] ?? {};
  const omnigent = normalizeFamiliarOmnigent(f.omnigent ?? config.defaults.omnigent);
  const harness = f.harness ?? config.defaults.harness;
  // Hermes profiles are intentionally familiar-scoped. A bare Hermes familiar
  // must remain bare even if an older or manually-edited config has a profile
  // under defaults; the CLI's sticky default is never Cave's selection.
  const rawHermesProfile = f.hermesProfile;
  const hermesProfile = normalizeHermesProfileBinding(rawHermesProfile);
  const hasInvalidHermesProfileBinding =
    rawHermesProfile !== undefined && rawHermesProfile !== null && !hermesProfile;
  const rawInferenceRouteId =
    f.inferenceRouteId ?? config.defaults.inferenceRouteId;
  const normalizedInferenceRouteId =
    typeof rawInferenceRouteId === "string" ? rawInferenceRouteId.trim() : "";
  const implicitInferenceRouteId = implicitNativeInferenceRoute(harness).id;
  const usesImplicitInferenceRoute =
    normalizedInferenceRouteId === implicitInferenceRouteId;
  const explicitInferenceRoute =
    normalizedInferenceRouteId && !usesImplicitInferenceRoute
      ? config.inferenceRoutes[normalizedInferenceRouteId]
      : undefined;
  const hasInvalidInferenceRouteBinding = Boolean(
    normalizedInferenceRouteId &&
      !usesImplicitInferenceRoute &&
      (!explicitInferenceRoute ||
        !explicitInferenceRoute.enabled ||
        explicitInferenceRoute.harness !== harness),
  );
  const inferenceRouteId = hasInvalidInferenceRouteBinding
    ? normalizedInferenceRouteId
    : explicitInferenceRoute?.id ?? implicitInferenceRouteId;
  return {
    harness,
    // Missing is meaningful for runtime-owned defaults: preserve it as an
    // empty launch value instead of silently reconstructing Cave's global
    // model. Callers omit empty launch values at the daemon boundary.
    model: f.model ?? (runtimeOwnsModelDefault(harness) ? "" : config.defaults.model),
    inferenceRouteId,
    display_name: f.display_name,
    role: f.role,
    familiarType: f.familiarType,
    pronouns: f.pronouns,
    description: f.description,
    color: f.color,
    note: f.note,
    voiceProvider: f.voiceProvider,
    voiceModel: f.voiceModel,
    voiceName: f.voiceName,
    imageProvider: f.imageProvider,
    imageModel: f.imageModel,
    imageSize: f.imageSize,
    imageQuality: f.imageQuality,
    autoSelfReport: f.autoSelfReport ?? false,
    asanaEnabled: f.asanaEnabled,
    asanaWorkspaceGid: f.asanaWorkspaceGid,
    xResearchEnabled: f.xResearchEnabled === true,
    xPublishEnabled: f.xPublishEnabled === true,
    runtime: normalizeFamiliarRuntime(f.runtime ?? config.defaults.runtime),
    ...(hermesProfile ? { hermesProfile } : {}),
    ...(hasInvalidHermesProfileBinding ? { hasInvalidHermesProfileBinding: true } : {}),
    ...(hasInvalidInferenceRouteBinding
      ? { hasInvalidInferenceRouteBinding: true }
      : {}),
    ...(omnigent ? { omnigent } : {}),
  };
}

async function loadStateUnlocked(): Promise<CaveState> {
  let raw: string;
  try {
    raw = await readFile(STATE_PATH, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException | undefined)?.code === "ENOENT") return defaultState();
    throw error;
  }
  try {
    const value: unknown = JSON.parse(raw);
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      throw new CaveConfigCompatibilityError(
        "invalid_cave_state",
        "Cave state is invalid. Restore a valid state.json backup before changing sessions.",
      );
    }
    const parsed = value as Partial<CaveState>;
    const sessionFlow = normalizeFlowSessionReferences(parsed.sessionFlow);
    const sessionFlowAmbiguous = normalizeFlowSessionCompletions(parsed.sessionFlowAmbiguous);
    for (const [id, excluded] of Object.entries(sessionFlowAmbiguous)) {
      if (excluded) delete sessionFlow[id];
    }
    return {
      sessionFamiliar: parsed.sessionFamiliar ?? {},
      sessionTitles: parsed.sessionTitles ?? {},
      sessionTitleAuto: parsed.sessionTitleAuto ?? {},
      sessionTitleManual: normalizeSessionTitleManual(parsed.sessionTitleManual),
      sessionTitleRevision: normalizeSessionTitleRevision(parsed.sessionTitleRevision),
      sessionArchived: parsed.sessionArchived ?? {},
      sessionSacrificed: parsed.sessionSacrificed ?? {},
      sessionKeep: parsed.sessionKeep ?? {},
      sessionPinned: parsed.sessionPinned ?? {},
      sessionRestored: parsed.sessionRestored ?? {},
      sessionReflected: parsed.sessionReflected ?? {},
      sessionArchiveExtendedUntil: parsed.sessionArchiveExtendedUntil ?? {},
      sessionOwned: parsed.sessionOwned ?? {},
      sessionFlow,
      sessionFlowCompleted: normalizeFlowSessionCompletions(parsed.sessionFlowCompleted),
      sessionFlowAmbiguous,
      mergedPrAutoArchived: parsed.mergedPrAutoArchived ?? {},
      travel: normalizeTravelState(parsed.travel),
    };
  } catch (error) {
    if (isCaveConfigCompatibilityError(error)) throw error;
    throw new CaveConfigCompatibilityError(
      "invalid_cave_state",
      "Cave state is invalid. Restore a valid state.json backup before changing sessions.",
    );
  }
}

export function loadState(): Promise<CaveState> {
  return readCachedStore(STATE_PATH, () =>
    withCaveHomeReconciledStore("cave-state.json", loadStateUnlocked),
  );
}

/** A coherent, cached snapshot for the frequent daemon status poll. */
export async function loadDaemonStatusSnapshot(): Promise<{ config: CaveConfig; state: CaveState }> {
  const [config, state] = await Promise.all([loadConfig(), loadState()]);
  return { config, state };
}

async function saveStateUnlocked(state: CaveState): Promise<void> {
  await mkdir(path.dirname(STATE_PATH), { recursive: true });
  await writeJsonAtomic(STATE_PATH, state);
}

// In-process serialization of cave-state.json mutations. Without this, two
// concurrent load→mutate→save calls both load the same snapshot, each writes
// a different key, and the second saveState silently clobbers the first.
let stateMutex: Promise<unknown> = Promise.resolve();

async function updateState<T>(
  mutator: (state: CaveState) => T | Promise<T>,
  shouldSave: () => boolean = () => true,
): Promise<T> {
  const previous = stateMutex;
  let release!: () => void;
  stateMutex = new Promise<void>((resolve) => { release = resolve; });
  try {
    await previous.catch(() => {});
    return await withCaveHomeReconciledStore("cave-state.json", async () => {
      const state = await loadStateUnlocked();
      const result = await mutator(state);
      if (shouldSave()) await saveStateUnlocked(state);
      return result;
    });
  } finally {
    release();
  }
}

// Session-list mutators below call invalidateSessionsListCache() after their
// state write (cave-53yx): the SWR cache behind /api/sessions/list would
// otherwise serve the pre-mutation list to the event-driven refresh fired
// right after the mutation, delaying the visible change by 1-2 polls.
export async function recordFlowSessionReferences(
  references: Record<string, import("./flow-session.ts").FlowSessionReference>,
  completed: readonly string[] = [],
  ambiguous: readonly string[] = [],
): Promise<void> {
  const normalized = normalizeFlowSessionReferences(references);
  const state = await loadState();
  if (ambiguous.every((id) => state.sessionFlowAmbiguous?.[id]) &&
      Object.keys(normalized).every((id) => state.sessionFlowAmbiguous?.[id] ||
        (Object.hasOwn(state.sessionFlow ?? {}, id) && Object.hasOwn(state.sessionFlowCompleted ?? {}, id)))) return;
  await updateState((latest) => {
    // Existing ownership is immutable; an old history snapshot cannot retarget it.
    latest.sessionFlowAmbiguous = { ...latest.sessionFlowAmbiguous,
      ...Object.fromEntries(ambiguous.map((id) => [id, true])) };
    latest.sessionFlow = { ...normalized, ...latest.sessionFlow };
    latest.sessionFlowCompleted = {
      ...Object.fromEntries(Object.keys(normalized).map((id) => [id, completed.includes(id)])),
      ...latest.sessionFlowCompleted,
    };
    for (const [id, excluded] of Object.entries(latest.sessionFlowAmbiguous)) {
      if (!excluded) continue;
      delete latest.sessionFlow[id];
      delete latest.sessionFlowCompleted[id];
    }
  });
  invalidateSessionsListCache();
}

export async function markFlowSessionCompleted(sessionId: string): Promise<void> {
  await updateState((latest) => {
    if (!Object.hasOwn(latest.sessionFlow ?? {}, sessionId)) {
      throw new Error("Cannot settle a session without Flow ownership");
    }
    latest.sessionFlowCompleted = { ...latest.sessionFlowCompleted, [sessionId]: true };
  });
}

export async function recordOwnedSession(sessionId: string): Promise<void> {
  try {
    await updateState((state) => {
      state.sessionOwned[sessionId] = new Date().toISOString();
    });
    invalidateSessionsListCache();
  } catch {
    /* best effort */
  }
}

function nowIso(now: Date = new Date()): string {
  return now.toISOString();
}

function hasPendingTravelQueue(state: CaveTravelState): boolean {
  return state.offlineQueue.some((item) => item.status === "pending" || item.status === "syncing" || item.status === "failed");
}

export async function setManualTravelMode(enabled: boolean, now = new Date()): Promise<string | null> {
  return updateState((state) => {
    state.travel = normalizeTravelState(state.travel);
    if (enabled) {
      const iso = nowIso(now);
      state.travel.manualOffline = true;
      state.travel.staleCache = true;
      state.travel.localSubdaemonWakeRequestedAt = iso;
      state.travel.localBindHost = "127.0.0.1";
      return iso;
    }
    state.travel.manualOffline = false;
    state.travel.localSubdaemonWakeRequestedAt = null;
    if (!state.travel.hubUnreachableSince && !hasPendingTravelQueue(state.travel)) {
      state.travel.staleCache = false;
    }
    return null;
  });
}

export async function recordTravelHubReachability(reachable: boolean, now = new Date()): Promise<CaveTravelState> {
  return updateState((state) => {
    state.travel = normalizeTravelState(state.travel);
    const iso = nowIso(now);
    if (reachable) {
      state.travel.lastHubReachableAt = iso;
      state.travel.hubUnreachableSince = null;
      if (!state.travel.manualOffline && !hasPendingTravelQueue(state.travel)) {
        state.travel.staleCache = false;
        state.travel.localSubdaemonWakeRequestedAt = null;
      }
      return state.travel;
    }
    state.travel.hubUnreachableSince ??= iso;
    state.travel.staleCache = true;
    return state.travel;
  });
}

export async function recordLocalSubdaemonWakeRequest(now = new Date()): Promise<CaveTravelState> {
  return updateState((state) => {
    state.travel = normalizeTravelState(state.travel);
    state.travel.localSubdaemonWakeRequestedAt = nowIso(now);
    state.travel.localBindHost = "127.0.0.1";
    state.travel.staleCache = true;
    return state.travel;
  });
}

export async function enqueueOfflineTravelItem(
  item: {
    kind: CaveTravelQueueItem["kind"];
    summary: string;
    payload?: unknown;
  },
  now = new Date(),
): Promise<CaveTravelQueueItem> {
  return updateState((state) => {
    state.travel = normalizeTravelState(state.travel);
    const createdAt = nowIso(now);
    const queued: CaveTravelQueueItem = {
      id: `travel-${createdAt.replace(/[^0-9]/g, "")}-${Math.random().toString(36).slice(2, 8)}`,
      kind: item.kind,
      summary: item.summary.trim() || "Offline work",
      createdAt,
      status: "pending",
      payload: item.payload,
    };
    state.travel.offlineQueue.push(queued);
    state.travel.staleCache = true;
    return queued;
  });
}

export async function offlineTravelItemsNeedingSync(): Promise<CaveTravelQueueItem[]> {
  const state = await loadState();
  return normalizeTravelState(state.travel).offlineQueue.filter((item) => item.status !== "synced");
}

export async function markOfflineTravelItemSyncing(itemId: string): Promise<CaveTravelQueueItem | null> {
  return updateState((state) => {
    state.travel = normalizeTravelState(state.travel);
    let marked: CaveTravelQueueItem | null = null;
    state.travel.offlineQueue = state.travel.offlineQueue.map((item) => {
      if (item.id !== itemId || item.status === "synced") return item;
      marked = { ...item, status: "syncing", lastError: undefined };
      return marked;
    });
    return marked;
  });
}

export async function updateOfflineTravelItemPayload(
  itemId: string,
  payload: unknown,
): Promise<CaveTravelQueueItem | null> {
  return updateState((state) => {
    state.travel = normalizeTravelState(state.travel);
    let updated: CaveTravelQueueItem | null = null;
    state.travel.offlineQueue = state.travel.offlineQueue.map((item) => {
      if (item.id !== itemId) return item;
      updated = { ...item, payload };
      return updated;
    });
    return updated;
  });
}

export async function failOfflineTravelItem(itemId: string, error: string): Promise<void> {
  await updateState((state) => {
    state.travel = normalizeTravelState(state.travel);
    state.travel.offlineQueue = state.travel.offlineQueue.map((item) =>
      item.id === itemId
        ? { ...item, status: "failed", lastError: error.trim() || "sync failed" }
        : item,
    );
    state.travel.staleCache = true;
  });
}

export async function completeOfflineTravelItem(itemId: string): Promise<void> {
  await updateState((state) => {
    state.travel = normalizeTravelState(state.travel);
    state.travel.offlineQueue = state.travel.offlineQueue.map((item) =>
      item.id === itemId ? { ...item, status: "synced", lastError: undefined } : item,
    );
    if (!state.travel.manualOffline && !state.travel.hubUnreachableSince && !hasPendingTravelQueue(state.travel)) {
      state.travel.staleCache = false;
    }
  });
}

export async function isOwnedSession(sessionId: string): Promise<boolean> {
  const state = await loadState();
  return Boolean(state.sessionOwned[sessionId] || state.sessionFamiliar[sessionId]);
}

export async function recordSessionFamiliar(sessionId: string, familiarId: string): Promise<void> {
  try {
    await updateState((state) => {
      state.sessionFamiliar[sessionId] = familiarId;
    });
    invalidateSessionsListCache();
  } catch {
    /* best effort */
  }
}

/**
 * Set or clear a Cave-side title override for a session.
 * Non-empty titles are explicitly marked as manually owned.
 * Pass an empty/whitespace-only title to clear the override.
 */
export async function setSessionTitle(sessionId: string, title: string): Promise<string | null> {
  const next = await updateState((state) => {
    const trimmed = title.trim();
    if (!trimmed) {
      delete state.sessionTitles[sessionId];
      delete state.sessionTitleManual[sessionId];
    } else {
      state.sessionTitles[sessionId] = trimmed;
      state.sessionTitleManual[sessionId] = true;
    }
    delete state.sessionTitleAuto[sessionId];
    incrementSessionTitleRevision(state, sessionId);
    return trimmed || null;
  });
  invalidateSessionsListCache();
  return next;
}

/**
 * Set a session title from the periodic auto-rename (chat-auto-rename.ts),
 * recording provenance so a later rename knows it still owns the title while a
 * person's manual rename (which records explicit ownership via setSessionTitle)
 * is left untouched. Pass an empty title to no-op.
 */
export async function setSessionTitleAuto(sessionId: string, title: string): Promise<string | null> {
  const trimmed = title.trim();
  if (!trimmed) return null;
  const next = await updateState((state) => {
    state.sessionTitles[sessionId] = trimmed;
    state.sessionTitleAuto[sessionId] = trimmed;
    delete state.sessionTitleManual[sessionId];
    incrementSessionTitleRevision(state, sessionId);
    return trimmed;
  });
  invalidateSessionsListCache();
  return next;
}

/**
 * Atomically set a session title with auto-provenance, but only when the
 * current title has no explicit manual marker and is absent, matches one of the
 * supplied autoDefaults, or matches the current sessionTitleAuto provenance.
 * This lets legacy defaults be claimed without confusing an equal manually
 * chosen title for an automatic one. When preserveManualTitles is false, the
 * caller may explicitly take ownership of any current title. Optional expected
 * title/revision values make that takeover a compare-and-set, so even a
 * same-text manual ownership change after observation wins. Returns the written
 * title, or null if a manual title or observation conflict was preserved.
 * Trim/empty input is a no-op (returns null).
 */
export async function setSessionTitleAutoIfOwned(
  sessionId: string,
  title: string,
  autoDefaults: ReadonlySet<string>,
  preserveManualTitles = true,
  expectedRevision?: number,
  expectedTitle?: string,
): Promise<string | null> {
  const trimmed = title.trim();
  if (!trimmed) return null;
  let changed = false;
  const result = await updateState((state) => {
    const current = state.sessionTitles[sessionId];
    const explicitlyManual = state.sessionTitleManual[sessionId] === true;
    if (
      expectedRevision !== undefined &&
      (
        sessionTitleRevision(state, sessionId) !== expectedRevision ||
        (current !== undefined && current !== expectedTitle)
      )
    ) {
      return null;
    }
    const currentAuto = state.sessionTitleAuto[sessionId];
    // Write only when the title is absent, is a known auto default, or was
    // previously written by an auto path (provenance match). Explicit manual
    // ownership wins over text equality with a default.
    if (
      preserveManualTitles &&
      (
        explicitlyManual ||
        (
          current &&
          !autoDefaults.has(current) &&
          current !== currentAuto
        )
      )
    ) {
      return null; // manual title present — preserve it
    }
    if (current === trimmed && currentAuto === trimmed && !explicitlyManual) return trimmed;
    state.sessionTitles[sessionId] = trimmed;
    state.sessionTitleAuto[sessionId] = trimmed;
    delete state.sessionTitleManual[sessionId];
    incrementSessionTitleRevision(state, sessionId);
    changed = true;
    return trimmed;
  }, () => changed);
  if (changed) invalidateSessionsListCache();
  return result;
}

/**
 * Initialize an automatically generated title for a newly exposed session.
 * Existing titles are never treated as defaults: the ownership check and
 * provenance write happen in one state mutation, so a concurrent manual rename
 * wins rather than being cleared by initialization.
 */
export async function initializeSessionTitleOwnership(
  sessionId: string,
  title: string,
): Promise<string | null> {
  return setSessionTitleAutoIfOwned(sessionId, title, new Set());
}

async function markSessionLocally(field: "sessionArchived" | "sessionSacrificed", sessionId: string) {
  const now = new Date().toISOString();
  await updateState((state) => {
    state[field][sessionId] = now;
  });
  invalidateSessionsListCache();
  return now;
}

/** Mark a session as archived in the Cave (does not touch the daemon row). */
export function archiveSessionLocal(sessionId: string): Promise<string> {
  return markSessionLocally("sessionArchived", sessionId);
}

/** Restore a previously archived session in the Cave. Applies a short
 *  auto-archive grace extension so an idle-based sweep doesn't immediately
 *  re-archive the freshly summoned chat. */
export async function summonSessionLocal(sessionId: string): Promise<void> {
  await updateState((state) => {
    const now = new Date();
    restoreInState(state, sessionId, now);
    state.sessionArchiveExtendedUntil[sessionId] = extendUntilIso(now, SUMMON_GRACE_DAYS);
  });
  invalidateSessionsListCache();
}

function restoreInState(state: CaveState, sessionId: string, now: Date): void {
  delete state.sessionArchived[sessionId];
  delete state.sessionReflected[sessionId];
  state.sessionRestored[sessionId] = now.toISOString();
}

/** A message was accepted for this chat, so it is active again: bring it back
 *  if it was archived, and forget any reflection that had wrapped it up. The
 *  restore is stamped even when Cave holds no archive mark, because Coven may
 *  hold its own (see sessionRestored). */
export async function recordChatSendLocal(sessionId: string): Promise<void> {
  await updateState((state) => {
    const now = new Date();
    if (state.sessionArchived[sessionId]) {
      state.sessionArchiveExtendedUntil[sessionId] = extendUntilIso(now, SUMMON_GRACE_DAYS);
    }
    restoreInState(state, sessionId, now);
  });
  invalidateSessionsListCache();
}

async function setSessionFlag(
  field: "sessionKeep" | "sessionPinned",
  sessionId: string,
  enabled: boolean,
): Promise<boolean> {
  await updateState((state) => {
    if (enabled) {
      state[field][sessionId] = new Date().toISOString();
      delete state.sessionReflected[sessionId];
    } else {
      delete state[field][sessionId];
    }
  });
  invalidateSessionsListCache();
  return enabled;
}

/** Mark or unmark a session keep (never auto-archived). Manual archive still works. */
export async function setSessionKeepLocal(sessionId: string, keep: boolean): Promise<boolean> {
  return setSessionFlag("sessionKeep", sessionId, keep);
}

/** Pin or unpin a session so chat lists sort it to the top. */
export async function setSessionPinnedLocal(sessionId: string, pinned: boolean): Promise<boolean> {
  return setSessionFlag("sessionPinned", sessionId, pinned);
}

/** Push a session's auto-archive deadline out to `untilIso`. */
export async function extendSessionAutoArchiveLocal(
  sessionId: string,
  untilIso: string,
): Promise<string> {
  await updateState((state) => {
    state.sessionArchiveExtendedUntil[sessionId] = untilIso;
    delete state.sessionReflected[sessionId];
  });
  invalidateSessionsListCache();
  return untilIso;
}

/**
 * Archive a single session after a successful reflection, atomically.
 *
 * Unlike the sweep-internal `autoArchiveSessionsLocal`, this helper applies the
 * reflection policy against `sessionKeep`, `sessionPinned` and
 * `sessionArchived`, and checks `sessionSacrificed`, inside the same `updateState` write that sets the archive
 * timestamp. A concurrent `setSessionKeepLocal` queued first therefore wins.
 * Authoritative session existence is checked before entering the write so no
 * external I/O holds the state lock. The sessions-list cache is invalidated
 * only when the write actually archives.
 *
 * An automatic reflection usually lands before the chat has been idle long
 * enough. It is then remembered in `sessionReflected`, and the sweep archives
 * the chat once it has.
 *
 * Returns the archive timestamp when archived, else null.
 */
export type ReflectionArchiveRequest = {
  trigger: ReflectionTrigger;
  policy: ChatAutoArchivePolicy;
  lastActivityAt?: string | null;
  /** The landed report carries a call-to-action for the human; the thread
   *  stays visible (see selfReportRequiresHumanAction). */
  requiresHumanAction?: boolean;
  sessionExists?: () => Promise<boolean>;
};

/** Whether the saved chat has asked a person for something still unanswered. */
async function conversationWaitsOnPerson(sessionId: string): Promise<boolean> {
  const conversation = await loadConversation(sessionId);
  if (!conversation) return false;
  return waitingOnPerson(deriveChatAttention({
    evidence: conversationAttentionEvidence(conversation),
    status: "completed",
    archivedAt: null,
    now: Date.now(),
  }));
}

export async function autoArchiveReflectedSessionLocal(
  sessionId: string,
  request: ReflectionArchiveRequest,
): Promise<string | null> {
  const sessionExists = request.sessionExists ?? (async () =>
    Boolean(await loadConversation(sessionId)));
  let waiting: boolean;
  try {
    if (!await sessionExists()) return null;
    waiting = await conversationWaitsOnPerson(sessionId);
  } catch {
    return null;
  }

  let archivedAt: string | null = null;
  await updateState((state) => {
    if (state.sessionSacrificed[sessionId]) return;
    const context = {
      keep: state.sessionKeep,
      pinned: state.sessionPinned,
      extendedUntil: state.sessionArchiveExtendedUntil,
      archivedSessionIds: Object.keys(state.sessionArchived),
      running: hasActiveChatRun(sessionId),
      waiting,
      requiresHumanAction: request.requiresHumanAction,
    };
    const archives = (lastActivityAt: string | null | undefined) =>
      shouldAutoArchiveOnReflection(sessionId, request.trigger, request.policy, { ...context, lastActivityAt });
    const now = new Date().toISOString();
    delete state.sessionReflected[sessionId];
    if (!archives(request.lastActivityAt)) {
      // Only the idle wait stands in the way: remember it for the sweep.
      if (request.lastActivityAt && archives(new Date(0).toISOString())) state.sessionReflected[sessionId] = now;
      return;
    }
    state.sessionArchived[sessionId] = now;
    archivedAt = now;
  });
  if (archivedAt) invalidateSessionsListCache();
  return archivedAt;
}

/**
 * Archive the one-shot review run — the `enhance`-origin session that produced
 * a thread self-report — once its report has landed. The run is machine
 * scaffolding (its transcript is the reflect prompt and a JSON blob) that no
 * chat list shows, so it files away whether or not the report raised a
 * call-to-action; the CTA stays actionable on the reflected thread itself.
 *
 * The id arrives from the client, so `isReviewRun` must confirm server-side
 * that it names an existing `enhance` run of the reporting familiar; an
 * unknown id or an ordinary chat is never archived (no ghost tombstones).
 * Keep-marked, sacrificed and already-archived runs are left alone, decided
 * inside the same state write that sets the timestamp. Returns the archive
 * timestamp when archived by this call, else null.
 */
export async function autoArchiveReviewRunLocal(
  sessionId: string,
  isReviewRun: () => Promise<boolean>,
): Promise<string | null> {
  let verified: boolean;
  try {
    verified = await isReviewRun();
  } catch {
    return null;
  }
  if (!verified) return null;

  let archivedAt: string | null = null;
  await updateState((state) => {
    if (state.sessionSacrificed[sessionId]) return;
    if (state.sessionKeep[sessionId]) return;
    if (state.sessionArchived[sessionId]) return;
    const now = new Date().toISOString();
    state.sessionArchived[sessionId] = now;
    archivedAt = now;
  });
  if (archivedAt) invalidateSessionsListCache();
  return archivedAt;
}

function heldFromSweep(state: CaveState, sessionId: string, now: Date): boolean {
  return hasActiveChatRun(sessionId) || heldByPerson({
    keep: state.sessionKeep,
    pinned: state.sessionPinned,
    extendedUntil: state.sessionArchiveExtendedUntil,
  }, sessionId, now);
}

/**
 * Archive a batch of sessions in one state write (auto-archive sweep).
 * Sessions already archived or sacrificed are skipped, and so is one that a
 * person kept, pinned or extended, or that began a reply, after the caller read
 * its rows: those are checked again here, inside the write. Returns the ids
 * that were archived now, mapped to their shared archive timestamp.
 *
 * Deliberately does NOT invalidate the sessions-list cache: the sweeps run
 * INSIDE the list compute and their result is already folded into the
 * returned rows (applySweptRows); invalidating mid-compute would version-bump
 * the entry away and leave the cache permanently cold.
 */
export async function autoArchiveSessionsLocal(
  sessionIds: string[],
  now: Date = new Date(),
): Promise<Map<string, string>> {
  const archived = new Map<string, string>();
  if (sessionIds.length === 0) return archived;
  await updateState((state) => {
    const at = new Date().toISOString();
    for (const sessionId of sessionIds) {
      if (state.sessionArchived[sessionId] || state.sessionSacrificed[sessionId]) continue;
      if (heldFromSweep(state, sessionId, now)) continue;
      state.sessionArchived[sessionId] = at;
      archived.set(sessionId, at);
    }
  });
  return archived;
}

/**
 * Archive a batch of sessions whose pull requests just merged, recording each
 * (session, PR) pair so the sweep is one-shot — summoning the chat later won't
 * be undone by the next poll. Holds are checked again inside the write, as in
 * autoArchiveSessionsLocal, and a held chat's pair is not recorded, so the merge
 * still counts once the hold ends. Returns the ids archived now with their
 * timestamp.
 * Sweep-internal: no sessions-list cache invalidation (see
 * autoArchiveSessionsLocal).
 */
export async function archiveSessionsForMergedPrs(
  entries: Array<{ sessionId: string; prKey: string }>,
  now: Date = new Date(),
): Promise<Map<string, string>> {
  const archived = new Map<string, string>();
  await updateState((state) => {
    const at = new Date().toISOString();
    for (const { sessionId, prKey } of entries) {
      if (!state.sessionArchived[sessionId]) {
        if (heldFromSweep(state, sessionId, now)) continue;
        state.sessionArchived[sessionId] = at;
        archived.set(sessionId, at);
      }
      state.mergedPrAutoArchived[sessionId] = prKey;
    }
  });
  return archived;
}

/**
 * Soft-delete a session in the Cave (hides it from all lists).
 * The daemon-side row is left intact; sacrifice is reversible by editing
 * cave-state.json if the user changes their mind.
 */
export function sacrificeSessionLocal(sessionId: string): Promise<string> {
  return markSessionLocally("sessionSacrificed", sessionId);
}

/** Upsert a role's config entry (active state, activatedAt). */
export async function upsertRoleConfig(
  roleId: string,
  familiar: string,
  active: boolean,
): Promise<void> {
  return withConfigLock(async () => {
  const cfg = await loadConfigUnlocked();
  const now = new Date().toISOString();
  const idx = cfg.roles.findIndex(r => r.id === roleId && r.familiar === familiar);
  if (idx >= 0) {
    cfg.roles[idx] = { ...cfg.roles[idx], active, activatedAt: active ? now : cfg.roles[idx].activatedAt };
  } else {
    cfg.roles.push({ id: roleId, familiar, active, activatedAt: active ? now : undefined });
  }
  await mkdir(path.dirname(CONFIG_PATH), { recursive: true });
  await writeJsonAtomic(CONFIG_PATH, cfg);
  });
}
