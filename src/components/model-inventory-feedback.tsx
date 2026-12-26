"use client";

import type { RuntimeModelInventoryResult } from "@/lib/use-runtime-model-options";
import { runtimeDisplayName } from "@/components/runtime-logo";
import { localCodexBackendInfo } from "@/lib/local-codex";
import { Button } from "@/components/ui/button";
import { PopoverItem } from "@/components/ui/popover";
import "@/styles/composer-runtime-chip.css";

export type ComposerModelInventory = Pick<RuntimeModelInventoryResult, "loading" | "provenance" | "discoveryIssue" | "refresh">;

export function ModelInventoryFeedback({ runtime, modelInventory, modelCount, menu = false }: {
  runtime: string;
  modelInventory?: ComposerModelInventory;
  modelCount: number;
  menu?: boolean;
}) {
  const loading = modelInventory?.loading ?? false;
  const issue = modelInventory?.discoveryIssue;
  const managed = issue === "runtime-managed" || (!issue && runtime === "openclaw");
  const canRefresh = Boolean(modelInventory) && !managed &&
    issue !== "remote-runtime" && issue !== "local-only" && issue !== "profile-managed";
  const name = runtimeDisplayName(runtime);
  // Local servers have no runtime default to fall back on, so their copy says what to do instead.
  const local = localCodexBackendInfo(runtime);
  const status = loading && modelCount > 0 ? `Refreshing ${name} models… Showing the cached list.`
    : loading ? `Loading ${name} models…`
    : local && issue === "local-server-unavailable" ? `${local.product} isn’t answering. ${local.startHint} Then retry model discovery.`
    : local && issue === "local-endpoint-invalid" ? `${local.endpointEnv} isn’t a usable endpoint for ${local.product}. Fix or unset it, then retry.`
    : local && issue === "local-no-tool-models" ? `${local.product} has no model with tool support, which Codex needs. ${local.addModelHint}`
    : local && issue === "local-models-on-other-computers" ? `${local.product}’s tool-capable models run on another computer through LM Link. Load one on this computer, or allow servers on other computers in Settings → Local models.`
    : local && issue === "local-models-in-cloud" ? `${local.product}’s tool-capable models are all cloud models, which run off this computer. ${local.addModelHint}`
    : local && issue === "remote-runtime" ? "Choose a model on the remote computer."
    : local && modelCount === 0 ? `Couldn’t load ${name} models. Check the local server and retry discovery.`
    : issue === "remote-runtime" ? "Models are managed on the remote machine. Use Harness default or set a model with /model."
    : issue === "local-only" ? "Open Cave on this computer to discover models. You can still use Harness default or /model."
    : issue === "profile-managed" ? "This profile manages its own models. Use Harness default or set a model with /model."
    : issue === "key-unavailable" ? "Save the provider key in Vault and grant this familiar access, then retry model discovery."
    : issue === "key-access-denied" ? "The provider denied model access for this key. Check the key and its permissions, then retry."
    : issue === "provider-rate-limit" ? "The provider is limiting model requests. Wait a moment, then retry."
    : managed ? `${name} manages its own models. Use Harness default or set a model with /model.`
    : issue === "no-models" ? `${name} reported no models.`
    : modelCount === 0 ? `Couldn’t load ${name} models. Retry discovery, or continue with Harness default. If it persists, check the harness setup and sign-in in Settings.`
    : modelInventory?.provenance === "cached" ? (issue === "discovery-failed" ? "Refresh failed. Showing the cached model list." : "Showing the cached model list.")
    : null;

  const action = loading ? "Refreshing models…" : modelCount === 0 ? "Retry model discovery" : "Refresh models";
  return <>
    {status ? <p className="composer-model-inventory-status" role="status" aria-live="polite">{status}</p> : null}
    {canRefresh ? menu ? (
      <PopoverItem disabled={loading} onSelect={modelInventory?.refresh}>{action}</PopoverItem>
    ) : (
      <Button variant="ghost" size="xs" disabled={loading} onClick={modelInventory?.refresh}>{action}</Button>
    ) : null}
  </>;
}
