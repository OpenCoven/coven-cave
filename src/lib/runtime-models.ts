// Runtime → provider → models map. Pure, dependency-free data + helpers.
//
// "Model parity" means every runtime gets the same first-class, working model
// selection, sourced from the provider tied to that runtime where one exists.
// Model ids follow Cave's existing namespaced convention (`provider/model`),
// preserving the provider and full model ID reported by discovery.
//
// Historical catalog metadata is generated from config/runtime-model-catalog.json.
// Current choices come from runtime/account-scoped discovery, never these seeds.
// `allowCustom` separately governs explicit custom IDs; runtime-managed adapters
// have no fabricated local inventory.

export type RuntimeProvider = "openai" | "anthropic" | "github" | "nous" | "xai" | "ollama" | "lmstudio" | null;

import {
  CLAUDE_OPUS_5_CAVE_ID,
  CLAUDE_OPUS_5_NATIVE_MODEL,
} from "./claude-models.ts";
import { GENERATED_RUNTIME_MODEL_CATALOG } from "./runtime-model-catalog.gen.ts";
import { REGISTRY_RUNTIMES } from "./runtime-registry.gen.ts";
import { canonicalHarnessId } from "./harness-adapters.ts";
import type { RuntimeSpeed } from "./runtime-speeds.ts";

export type RuntimeModelOption = {
  id: string;
  label: string;
  /** Discovery's configured backing model for an alias. Used only for menu
   * ordering; neither a launch ID nor confirmation of the served model. */
  configuredModelId?: string;
  /** Reasoning levels this model accepts, as its runtime reports them: the
   * Antigravity CLI per family (#6851); Claude Code, Codex and Copilot per
   * model from their own model lists. Absent when the runtime says nothing;
   * an empty list means the model takes no level. */
  efforts?: string[];
  /** The level the runtime applies to this model when none is sent. */
  defaultEffort?: string;
  /** Other speeds this model can reply at, as Codex's or Claude Code's own
   * list reports them (#7104). Absent when it lists none. Standard is never in the list. */
  speeds?: RuntimeSpeed[];
  /** The model the runtime runs when Cave sends no model. */
  runtimeDefault?: boolean;
};

export type RuntimeModelInventoryProvenance =
  | "live"
  | "cached"
  | "fallback"
  | "runtime-managed"
  | "unavailable";

export type RuntimeModelInventoryFreshness =
  | "fresh"
  | "cached"
  | "seed"
  | "runtime-managed"
  | "unavailable";

export type RuntimeModelInventoryRefreshState = "ready" | "degraded";
export type RuntimeModelInventoryAvailability = "available" | "degraded" | "unavailable";

/** Non-secret identity for the inventory request. Credential values and
 * provider URLs deliberately never cross this boundary. */
export type RuntimeModelInventoryScope = {
  familiarId: string | null;
  runtime: string;
  provider: RuntimeProvider;
  credentialScope: "familiar" | "global" | "runtime-managed" | "unavailable";
  providerConfiguration: "familiar" | "global" | "runtime-managed" | "unavailable";
};

export type RuntimeModelDiscoveryIssue =
  | "key-unavailable"
  | "key-access-denied"
  | "provider-rate-limit"
  | "no-models"
  | "discovery-failed"
  | "runtime-managed"
  | "remote-runtime"
  | "local-only"
  | "profile-managed"
  /** Codex local mode (#6049): the inference server did not answer. */
  | "local-server-unavailable"
  /** Codex local mode: the configured endpoint is malformed or remote without opt-in. */
  | "local-endpoint-invalid"
  /** Codex local mode: the server answered, with no chat model that supports tools. */
  | "local-no-tool-models"
  /** Codex local mode: every tool-capable model runs on another computer through LM Link (#6094). */
  | "local-models-on-other-computers"
  /** Codex local mode: every tool-capable model is an Ollama cloud model, which runs off this computer. */
  | "local-models-in-cloud";

export type RuntimeModelInventory = {
  runtime: string;
  models: RuntimeModelOption[];
  provenance: RuntimeModelInventoryProvenance;
  freshness: RuntimeModelInventoryFreshness;
  refreshState: RuntimeModelInventoryRefreshState;
  availability: RuntimeModelInventoryAvailability;
  defaultOwner: "cave" | "runtime";
  allowCustom: boolean;
  scope: RuntimeModelInventoryScope;
  /** Safe recovery guidance; never CLI stderr, credentials, or provider URLs. */
  discoveryIssue?: RuntimeModelDiscoveryIssue;
};

type RuntimeModelTransformMetadata = {
  id: string;
  modelIdTransform?: unknown;
};

const MODEL_PROVIDER_RE = /^[A-Za-z0-9][A-Za-z0-9._:@+-]*$/;
const MODEL_PATH_SEGMENT_RE = /^~?[A-Za-z0-9][A-Za-z0-9._:@+-]*$/;

export function isSafeRuntimeModelId(value: string): boolean {
  if (!value || value.includes("..")) return false;
  const [provider, ...modelPath] = value.split("/");
  if (!MODEL_PROVIDER_RE.test(provider ?? "")) return false;
  return modelPath.every((segment) => MODEL_PATH_SEGMENT_RE.test(segment));
}

/**
 * Apply the adapter registry's model-id transform using the same semantics as
 * Coven's Rust authority layer. Unknown or missing metadata defaults to
 * stripping one non-empty provider segment for compatibility with older
 * registries.
 */
export function transformModelIdForRuntime(
  runtimeId: string,
  modelId: string,
  runtimes: readonly RuntimeModelTransformMetadata[] = REGISTRY_RUNTIMES,
): string {
  const canonicalRuntime = canonicalHarnessId(runtimeId);
  const transform = runtimes.find((runtime) => runtime.id === canonicalRuntime)?.modelIdTransform;
  if (transform === "preserve") return modelId;

  const slash = modelId.indexOf("/");
  const remainder = slash > 0 ? modelId.slice(slash + 1) : "";
  return remainder && !remainder.startsWith("/") ? remainder : modelId;
}

/**
 * Return a model id safe to place in a direct runtime launch. Validation runs
 * after transformation because stripping can expose a flag-shaped value.
 */
export function runtimeModelIdForLaunch(runtimeId: string, modelId: string | null): string | null {
  if (!modelId) return null;
  const transformed = transformModelIdForRuntime(runtimeId, modelId);
  return isSafeRuntimeModelId(transformed) ? transformed : null;
}

export type RuntimeModelCatalog = {
  /** Harness id: codex | claude | copilot | hermes | openclaw. */
  runtime: string;
  provider: RuntimeProvider;
  /** Historical metadata; not a current supported-model inventory. */
  models: RuntimeModelOption[];
  /** Legacy catalog default metadata; never proof of the native default. */
  defaultModel?: string;
  /** User may type any model id not present in `models`. */
  allowCustom: boolean;
  /**
   * Who chooses the model when Cave has no explicit familiar/session/turn
   * selection. A runtime-owned default is represented by omitting the model
   * launch argument; catalog entries do not establish live choices or defaults.
   */
  defaultOwner: "cave" | "runtime";
};

export const RUNTIME_MODEL_CATALOG: Record<string, RuntimeModelCatalog> =
  GENERATED_RUNTIME_MODEL_CATALOG;

const DYNAMIC_INVENTORY_RUNTIMES = new Set([
  "codex",
  "codex-ollama",
  "codex-lmstudio",
  "claude",
  "copilot",
  "grok",
  "hermes",
  "opencode",
  "agy",
]);
const INVENTORY_FAMILIAR_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;

export function runtimeModelInventoryScope(
  runtime: string,
  familiarId?: string | null,
): RuntimeModelInventoryScope {
  const canonicalRuntime = canonicalHarnessId(runtime);
  const candidateFamiliarId = typeof familiarId === "string" ? familiarId.trim() : "";
  const normalizedFamiliarId = INVENTORY_FAMILIAR_ID.test(candidateFamiliarId)
    ? candidateFamiliarId
    : null;
  const catalog = catalogForRuntime(canonicalRuntime);
  const knownRuntime = catalog !== null;
  const credentialScope = !knownRuntime
    ? "unavailable"
    : DYNAMIC_INVENTORY_RUNTIMES.has(canonicalRuntime)
      ? normalizedFamiliarId ? "familiar" : "global"
      : catalog?.provider
        ? "global"
        : "runtime-managed";
  const providerConfiguration = !knownRuntime
    ? "unavailable"
    : DYNAMIC_INVENTORY_RUNTIMES.has(canonicalRuntime)
      ? normalizedFamiliarId ? "familiar" : "global"
      : catalog?.provider
        ? "global"
        : "runtime-managed";
  return {
    familiarId: normalizedFamiliarId,
    runtime: canonicalRuntime,
    provider: catalog?.provider ?? null,
    credentialScope,
    providerConfiguration,
  };
}

export function runtimeModelInventoryFreshness(
  provenance: RuntimeModelInventoryProvenance,
): RuntimeModelInventoryFreshness {
  switch (provenance) {
    case "live": return "fresh";
    case "cached": return "cached";
    case "fallback": return "seed";
    case "runtime-managed": return "runtime-managed";
    case "unavailable": return "unavailable";
  }
}

export function runtimeModelInventoryAvailability(
  provenance: RuntimeModelInventoryProvenance,
): RuntimeModelInventoryAvailability {
  switch (provenance) {
    case "live":
    case "cached":
      return "available";
    case "fallback":
    case "runtime-managed":
      return "degraded";
    case "unavailable":
      return "unavailable";
  }
}

export function runtimeModelInventoryRefreshState(
  provenance: RuntimeModelInventoryProvenance,
): RuntimeModelInventoryRefreshState {
  return provenance === "live" || provenance === "cached" ? "ready" : "degraded";
}

export function catalogForRuntime(runtime: string): RuntimeModelCatalog | null {
  const canonicalRuntime = canonicalHarnessId(runtime);
  const curated = RUNTIME_MODEL_CATALOG[canonicalRuntime];
  if (curated) return curated;
  // Registry-synced runtimes without a curated list get the runtime-managed
  // treatment: no menu, free-text only (same branch as openclaw above). The
  // Antigravity CLI has no catalog either: its menu is the live `agy models`
  // list (#6851), and an empty or failed list leaves the runtime default.
  if (
    canonicalRuntime === "agy" ||
    REGISTRY_RUNTIMES.some((entry) => entry.id === canonicalRuntime)
  ) {
    return {
      runtime: canonicalRuntime,
      provider: null,
      models: [],
      allowCustom: true,
      defaultOwner: "runtime",
    };
  }
  return null;
}

/** The runtimes the composer's Harnesses menu offers: every catalog runtime,
 * plus the Antigravity CLI, which has no catalog because its model menu is
 * its live `agy models` list (#6851, #6855). */
export function runtimePickerCatalogs(): RuntimeModelCatalog[] {
  const catalogs = Object.values(RUNTIME_MODEL_CATALOG);
  const agy = RUNTIME_MODEL_CATALOG.agy ? null : catalogForRuntime("agy");
  return agy ? [...catalogs, agy] : catalogs;
}

/** An unconfigured selection belongs to the runtime; a catalog seed cannot
 * establish its current configured or authenticated default. */
export function defaultModelForRuntime(_runtime: string): string {
  return "";
}

/** Whether an unselected launch must defer to the runtime/provider config. */
export function runtimeOwnsModelDefault(runtime: string): boolean {
  const canonical = canonicalHarnessId(runtime);
  return catalogForRuntime(canonical)?.defaultOwner === "runtime";
}

export type RuntimeModelProviderMismatch = {
  runtime: string;
  runtimeProvider: Exclude<RuntimeProvider, null>;
  modelProvider: string;
};

/**
 * A provider-qualified id that names a provider the runtime cannot route.
 *
 * Runtimes bound to one provider (Codex → OpenAI, Claude Code → Anthropic,
 * Copilot → GitHub, Grok → xAI) strip the `provider/` prefix at launch, so a
 * foreign prefix is not forwarded anywhere: `anthropic/claude-opus-5-5` reaches
 * Codex as `claude-opus-5-5` and the provider rejects it after the turn has
 * started. Runtimes that preserve the full id (Hermes, OpenCode) and runtimes
 * with no declared provider route several providers themselves, so they are
 * not constrained here. Bare ids carry no provider claim to check.
 */
export function runtimeModelProviderMismatch(
  runtime: string,
  modelId: string,
  runtimes: readonly RuntimeModelTransformMetadata[] = REGISTRY_RUNTIMES,
): RuntimeModelProviderMismatch | null {
  const canonicalRuntime = canonicalHarnessId(runtime);
  const catalog = catalogForRuntime(canonicalRuntime);
  if (!catalog?.provider) return null;
  const transform = runtimes.find((entry) => entry.id === canonicalRuntime)?.modelIdTransform;
  if (transform === "preserve") return null;
  const slash = modelId.indexOf("/");
  if (slash <= 0) return null;
  const modelProvider = modelId.slice(0, slash);
  if (modelProvider.toLowerCase() === catalog.provider.toLowerCase()) return null;
  return { runtime: canonicalRuntime, runtimeProvider: catalog.provider, modelProvider };
}

/** The runtime that runs this provider's models itself, or null when the id
 * names no provider or none of Cave's own runtimes is bound to it. */
export function runtimeServingModel(modelId: string): string | null {
  const provider = modelId.slice(0, Math.max(0, modelId.indexOf("/"))).toLowerCase();
  if (!provider) return null;
  return ["codex", "claude", "copilot", "grok"].find(
    (runtime) => catalogForRuntime(runtime)?.provider?.toLowerCase() === provider,
  ) ?? null;
}

/** Enforce the selected runtime's custom-id policy at every write/launch
 * boundary, not only in picker rendering. Known catalogs that allow custom
 * ids accept safe ids from the runtime's own provider; runtimes without a
 * catalog fail closed. */
export function isModelAllowedByRuntime(runtime: string, modelId: string): boolean {
  const catalog = catalogForRuntime(runtime);
  if (!catalog || !modelId) return false;
  if (runtimeModelProviderMismatch(runtime, modelId)) return false;
  return catalog.allowCustom || catalog.models.some((model) => model.id === modelId);
}

/**
 * Resolve the model value persisted during a runtime switch. Explicit user
 * selections win; otherwise the explicit empty value records runtime-default
 * intent so config merge paths do not reconstruct a stale previous model.
 */
export function modelForRuntimeSwitch(
  _runtime: string,
  selectedModel?: string | null,
): string {
  const explicitModel = selectedModel?.trim() ?? "";
  if (explicitModel) return explicitModel;
  // A runtime switch without a user model pick is a default-intent change.
  // Catalog entries are conservative seeds, never an implicit launch override.
  return "";
}

export function isModelInCatalog(runtime: string, modelId: string): boolean {
  const catalog = catalogForRuntime(runtime);
  if (!catalog) return false;
  return catalog.models.some((model) => model.id === modelId);
}

/** Translate a stable Cave model id only at the native runtime boundary. */
export function modelForRuntimeLaunch(runtime: string, modelId: string): string {
  const canonicalRuntime = canonicalHarnessId(runtime);
  if (canonicalRuntime === "claude" && modelId === CLAUDE_OPUS_5_CAVE_ID) {
    return CLAUDE_OPUS_5_NATIVE_MODEL;
  }
  return modelId;
}

function bareModelId(modelId: string): string {
  return modelId.includes("/")
    ? modelId.slice(modelId.indexOf("/") + 1)
    : modelId;
}

/**
 * Convert a transport/native echo back to the stable id Cave selected.
 * Runtimes may echo either the namespaced transport value or the bare value
 * they received after Coven/native argv normalization. An unexpected resolved
 * model remains authoritative.
 */
export function modelForCaveFromRuntimeEcho(
  runtime: string,
  requestedModelId: string,
  echoedModelId: string,
): string {
  const transportModelId = modelForRuntimeLaunch(runtime, requestedModelId);
  const expectedEchoes = new Set([
    requestedModelId,
    bareModelId(requestedModelId),
    transportModelId,
    bareModelId(transportModelId),
  ]);
  return expectedEchoes.has(echoedModelId)
    ? requestedModelId
    : echoedModelId;
}
