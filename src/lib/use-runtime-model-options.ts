"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { canonicalHarnessId } from "@/lib/harness-adapters";
import { LOCAL_HOST_ID } from "@/lib/chat-hosts";
import { usePausablePoll } from "@/lib/use-pausable-poll";
import {
  catalogForRuntime,
  runtimeModelInventoryAvailability,
  runtimeModelInventoryFreshness,
  runtimeModelInventoryRefreshState,
  runtimeModelInventoryScope,
  type RuntimeModelInventory,
  type RuntimeModelOption,
  type RuntimeModelInventoryProvenance,
} from "@/lib/runtime-models";
import type {
  RuntimeModelInventoryAvailability,
  RuntimeModelInventoryFreshness,
  RuntimeModelInventoryRefreshState,
} from "@/lib/runtime-models";

export type ModelInventoryProvenance = RuntimeModelInventoryProvenance;
type ModelResponse = { ok?: boolean } & Partial<RuntimeModelInventory>;
type RuntimeInventoryState = {
  key: string | null;
  inventory: RuntimeModelInventory | null;
  loading: boolean;
};
export type RuntimeModelInventoryResult = RuntimeModelInventory & {
  loading: boolean;
  key: string;
  refresh: () => void;
};

const DYNAMIC_INVENTORY_RUNTIMES = new Set([
  "codex",
  "codex-ollama",
  "codex-lmstudio",
  "claude",
  "copilot",
  "opencode",
  "grok",
  "hermes",
  "agy",
]);
const INVENTORY_REFRESH_MS = 60_000;
const PROVENANCE = new Set<RuntimeModelInventoryProvenance>([
  "live",
  "cached",
  "fallback",
  "runtime-managed",
  "unavailable",
]);
const FRESHNESS = new Set<RuntimeModelInventoryFreshness>([
  "fresh",
  "cached",
  "seed",
  "runtime-managed",
  "unavailable",
]);
const REFRESH_STATES = new Set<RuntimeModelInventoryRefreshState>([
  "ready",
  "degraded",
]);
const AVAILABILITY = new Set<RuntimeModelInventoryAvailability>([
  "available",
  "degraded",
  "unavailable",
]);
const PROVIDERS = new Set(["openai", "anthropic", "github", "nous", "xai", "ollama", "lmstudio", null]);
const SCOPE_STATES = new Set(["familiar", "global", "runtime-managed", "unavailable"]);

export function inventoryFailureProvenance(
  runtime: string,
  _staticModels: readonly RuntimeModelOption[],
): ModelInventoryProvenance {
  return catalogForRuntime(runtime)?.defaultOwner === "runtime"
    ? "runtime-managed"
    : "unavailable";
}

export function inventoryProvenanceLabel(
  provenance: ModelInventoryProvenance | null,
  loading = false,
): string {
  if (loading) return "Loading inventory";
  switch (provenance) {
    case "live": return "Live inventory";
    case "cached": return "Cached inventory";
    case "fallback": return "Fallback inventory";
    case "runtime-managed": return "Runtime-managed models";
    case "unavailable": return "Inventory unavailable";
    default: return "Model inventory";
  }
}

function fallbackInventory(
  runtime: string,
  staticModels: readonly RuntimeModelOption[],
  familiarId: string | null,
): RuntimeModelInventory {
  const catalog = catalogForRuntime(runtime);
  const provenance = inventoryFailureProvenance(runtime, staticModels);
  return {
    runtime,
    models: [],
    provenance,
    freshness: runtimeModelInventoryFreshness(provenance),
    refreshState: runtimeModelInventoryRefreshState(provenance),
    availability: runtimeModelInventoryAvailability(provenance),
    defaultOwner: catalog?.defaultOwner ?? "runtime",
    allowCustom: catalog?.allowCustom ?? false,
    discoveryIssue: DYNAMIC_INVENTORY_RUNTIMES.has(runtime) ? "discovery-failed" : "runtime-managed",
    scope: runtimeModelInventoryScope(runtime, familiarId),
  };
}

function isInventoryResponse(
  value: ModelResponse | null,
  runtime: string,
  familiarId: string | null,
): value is ModelResponse & RuntimeModelInventory & { ok: true } {
  return Boolean(
    value?.ok === true &&
    value.runtime === runtime &&
    Array.isArray(value.models) &&
    (value.provenance !== "fallback" || value.models.length === 0) &&
    // An empty successful response is not evidence of provider entitlement;
    // keep it degraded until discovery returns at least one validated model.
    (value.provenance !== "live" || value.models.length > 0) &&
    value.models.every((option) =>
      option &&
      typeof option.id === "string" &&
      typeof option.label === "string"
    ) &&
    (value.discoveryIssue === undefined || ["no-models", "discovery-failed", "runtime-managed", "remote-runtime", "local-only", "profile-managed", "local-server-unavailable", "local-endpoint-invalid", "local-no-tool-models", "local-models-on-other-computers", "local-models-in-cloud"].includes(value.discoveryIssue)) &&
    typeof value.provenance === "string" &&
    PROVENANCE.has(value.provenance as RuntimeModelInventoryProvenance) &&
    typeof value.freshness === "string" &&
    FRESHNESS.has(value.freshness as RuntimeModelInventoryFreshness) &&
    typeof value.refreshState === "string" &&
    REFRESH_STATES.has(value.refreshState as RuntimeModelInventoryRefreshState) &&
    typeof value.availability === "string" &&
    AVAILABILITY.has(value.availability as RuntimeModelInventoryAvailability) &&
    (value.defaultOwner === "cave" || value.defaultOwner === "runtime") &&
    typeof value.allowCustom === "boolean" &&
    value.scope &&
    typeof value.scope === "object" &&
    value.scope.runtime === runtime &&
    value.scope.familiarId === familiarId &&
    PROVIDERS.has(value.scope.provider as string | null) &&
    SCOPE_STATES.has(value.scope.credentialScope as string) &&
    SCOPE_STATES.has(value.scope.providerConfiguration as string),
  );
}

/** Only runtime-reported choices are selectable; discovery failures stay empty. */
export function useRuntimeModelInventory(
  runtime: string,
  familiarId?: string | null,
  executionRuntime?: string | null,
  pendingHost?: string | null,
  credentialMode: "runtime" | "api-key" = "runtime",
): RuntimeModelInventoryResult {
  // Configs created by older/package-based setup flows can retain an alias
  // such as `opencode-ai`. Keep the local inventory on the same canonical
  // runtime that the send route uses.
  const canonicalRuntime = canonicalHarnessId(runtime);
  const inventoryFamiliarId = familiarId ?? null;
  // The explicit Host pick controls the next send before model-state catches
  // up. The server still enforces the familiar's own SSH binding separately.
  const remoteExecution = pendingHost
    ? pendingHost !== LOCAL_HOST_ID
    : executionRuntime?.startsWith("ssh:") ?? false;
  const inventoryKey = `${canonicalRuntime}\u0000${inventoryFamiliarId ?? ""}${remoteExecution ? "\u0000remote" : ""}${credentialMode === "api-key" ? "\u0000api-key" : ""}`;
  const staticModels = useMemo(
    () => catalogForRuntime(canonicalRuntime)?.models ?? [],
    [canonicalRuntime],
  );
  const fallback = useMemo(
    () => fallbackInventory(canonicalRuntime, staticModels, inventoryFamiliarId),
    [canonicalRuntime, inventoryFamiliarId, staticModels],
  );
  const [runtimeInventory, setRuntimeInventory] = useState<RuntimeInventoryState>({
    key: null,
    inventory: null,
    loading: false,
  });
  const [refreshRevision, setRefreshRevision] = useState(0);
  const inventoryRequestGenerationRef = useRef(0);
  const dynamicInventory = DYNAMIC_INVENTORY_RUNTIMES.has(canonicalRuntime);

  const explicitRefreshKey = useRef<string | null>(null);
  const scheduleRefresh = useCallback(() => {
    if (!dynamicInventory) return;
    inventoryRequestGenerationRef.current += 1;
    setRuntimeInventory((current) => current.key === inventoryKey
      ? { ...current, loading: true }
      : current);
    setRefreshRevision((revision) => revision + 1);
  }, [dynamicInventory, inventoryKey]);

  const refresh = useCallback(() => {
    explicitRefreshKey.current = inventoryKey;
    scheduleRefresh();
  }, [inventoryKey, scheduleRefresh]);

  usePausablePoll(scheduleRefresh, INVENTORY_REFRESH_MS, { enabled: dynamicInventory });

  // Runtime/profile edits are persisted before this event is dispatched.
  // Re-read the same key immediately so an optimistic Hermes request that
  // raced ahead of the config PATCH cannot leave an empty fallback for 60s.
  useEffect(() => {
    if (!dynamicInventory || typeof window === "undefined") return;
    const refreshAfterConfigWrite = () => {
      // A config event may change provider credentials or a runtime profile
      // without changing the familiar/runtime key. Mask the old scope first;
      // timer refreshes are the only path allowed to retain same-scope data.
      // Invalidate the in-flight request before scheduling the replacement so
      // a stale response cannot win the event/effect-cleanup race.
      inventoryRequestGenerationRef.current += 1;
      setRuntimeInventory({ key: null, inventory: null, loading: true });
      setRefreshRevision((revision) => revision + 1);
    };
    window.addEventListener("cave:vault-changed", refreshAfterConfigWrite);
    window.addEventListener("cave:familiars-refresh", refreshAfterConfigWrite);
    return () => {
      window.removeEventListener("cave:vault-changed", refreshAfterConfigWrite);
      window.removeEventListener("cave:familiars-refresh", refreshAfterConfigWrite);
    };
  }, [dynamicInventory]);

  useEffect(() => {
    if (!dynamicInventory) return;
    let cancelled = false;
    const controller = new AbortController();
    // Discovery has bounded server probes; also bound a stalled connection.
    const timeout = setTimeout(() => controller.abort(), 15_000);
    const requestGeneration = ++inventoryRequestGenerationRef.current;
    // A scope change fails closed synchronously. A background refresh for the
    // same scope may keep its already-validated inventory mounted.
    setRuntimeInventory((current) => current.key === inventoryKey
      ? { ...current, loading: true }
      : { key: inventoryKey, inventory: null, loading: true });
    const params = new URLSearchParams();
    if (inventoryFamiliarId) params.set("familiarId", inventoryFamiliarId);
    if (credentialMode === "api-key") params.set("credentialMode", credentialMode);
    if (remoteExecution) params.set("remote", "true");
    if (explicitRefreshKey.current === inventoryKey) params.set("refresh", "1");
    explicitRefreshKey.current = null;
    const base = `/api/runtime-models/${encodeURIComponent(canonicalRuntime)}`;
    const url = params.size ? `${base}?${params.toString()}` : base;
    void fetch(url, { cache: "no-store", signal: controller.signal })
      .then(async (res) => {
        // Any refusal is transient for a scope that already has a list: a
        // 408, 429 or a proxy's 401 must not empty it any more than a 503.
        if (!res.ok) {
          if (credentialMode === "api-key") {
            const issue = (await res.json())?.discoveryIssue;
            if (issue === "key-unavailable" || issue === "key-access-denied" || issue === "provider-rate-limit") {
              if (!cancelled && requestGeneration === inventoryRequestGenerationRef.current) {
                setRuntimeInventory({ key: inventoryKey, inventory: { ...fallback, discoveryIssue: issue }, loading: false });
              }
              return;
            }
          }
          throw new Error("Discovery unavailable");
        }
        const json: ModelResponse | null = await res.json();
        if (cancelled || requestGeneration !== inventoryRequestGenerationRef.current) return;
        const inventory = isInventoryResponse(json, canonicalRuntime, inventoryFamiliarId) ? json : fallback;
        if (inventory !== fallback && inventory.discoveryIssue === "discovery-failed") {
          throw new Error("Model discovery failed");
        }
        setRuntimeInventory({
          key: inventoryKey,
          inventory,
          loading: false,
        });
      })
      .catch(() => {
        if (cancelled || requestGeneration !== inventoryRequestGenerationRef.current) return;
        setRuntimeInventory(current => {
          const previous = current.key === inventoryKey ? current.inventory : null;
          const inventory: RuntimeModelInventory = previous?.models.length && credentialMode !== "api-key"
            ? { ...previous, provenance: "cached", freshness: "cached", refreshState: "degraded", availability: "degraded", discoveryIssue: "discovery-failed" }
            : fallback;
          return { key: inventoryKey, inventory, loading: false };
        });
      })
      .finally(() => clearTimeout(timeout));
    return () => {
      cancelled = true;
      clearTimeout(timeout);
      controller.abort();
    };
  }, [
    canonicalRuntime,
    credentialMode,
    dynamicInventory,
    fallback,
    inventoryFamiliarId,
    inventoryKey,
    refreshRevision,
    remoteExecution,
  ]);

  if (!dynamicInventory) {
    return { ...fallback, loading: false, key: inventoryKey, refresh };
  }
  if (
    runtimeInventory.key === inventoryKey &&
    runtimeInventory.inventory !== null
  ) {
    return {
      ...runtimeInventory.inventory,
      loading: runtimeInventory.loading,
      key: inventoryKey,
      refresh,
    };
  }
  return {
    ...fallback,
    models: [],
    provenance: "unavailable",
    freshness: "unavailable",
    refreshState: "degraded",
    availability: "unavailable",
    loading: true,
    key: inventoryKey,
    refresh,
  };
}
