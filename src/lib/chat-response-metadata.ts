import type { ModelApplicationState, ModelScope } from "./chat-model-state.ts";
import type { ModelControlValues } from "./model-control-capabilities.ts";
import type { ChatAttentionReason } from "./chat-attention-marker.ts";
import { normalizeRuntimeIdentity, type ChatRuntimeIdentity } from "./chat-runtime-identity.ts";
import type {
  InferenceProtocol,
  InferenceSupportTier,
} from "./inference-routes.ts";

/** Claude Code's `fast_mode_state`: "off, in cooldown after rate limit, or
 * actively enabled" (2.1.358). */
export type ClaudeFastModeState = "on" | "cooldown" | "off";

export function claudeFastModeState(value: unknown): ClaudeFastModeState | undefined {
  return value === "on" || value === "cooldown" || value === "off" ? value : undefined;
}

export type ChatResponseMetadata = {
  familiarId: string;
  harness: string;
  /** Actual runtime report; absent on legacy transcripts. Never reconstructed
   * from confirmedModel, which older versions inferred from argv + exit. */
  runtimeIdentity?: ChatRuntimeIdentity;
  inferenceRouteId?: string;
  inferenceRouteFingerprint?: string;
  inferenceProvider?: string;
  inferenceProtocol?: InferenceProtocol;
  inferenceSupportTier?: InferenceSupportTier;
  model: string;
  runtime: string;
  /** Explicit user model intent, including the empty runtime-default sentinel. */
  requestedModel?: string;
  desiredModel?: string;
  /** Model id actually handed to the selected runtime boundary, after the
   * registry-owned canonical-to-native transform. */
  forwardedModel?: string;
  confirmedModel?: string;
  /** Exact model safe to pin for a retry. Omitted for dynamic CLI defaults. */
  retryModel?: string;
  modelSource?: ModelScope;
  modelApplicationState?: ModelApplicationState;
  modelApplicationReason?: string;
  /** Controls the client asked Cave to apply for this selected model. */
  requestedControls?: ModelControlValues;
  /** Accepted controls delivered as native parameters, CLI arguments, or
   * explicitly generated prompt guidance for this attempt. */
  forwardedControls?: ModelControlValues;
  /** Requested controls delivered only as explicit prompt guidance. */
  promptGuidanceControls?: ModelControlValues;
  /** Controls the provider/runtime accepted for this completed attempt. */
  appliedControls?: ModelControlValues;
  /** What Claude Code reported about its fast mode, on a turn that asked for
   * it. Absent when Claude reported nothing. */
  fastModeState?: ClaudeFastModeState;
  /** Capability families rejected before a runtime launch. */
  rejectedControlFamilies?: string[];
  openclawAgentId?: string;
  openclawAgentSource?: "explicit" | "id-match" | "name-match" | "default" | "fallback";
  caveSessionId?: string;
  gatewaySessionId?: string;
  sessionKey?: string;
  attentionRequest?: {
    sessionId: string;
    turnId: string;
    requestedAt: string;
    reason: ChatAttentionReason;
  };
};

/** Presentation of a response uses only its validated native report. Legacy
 * intent remains available in the separately labeled model-status trail. */
export function responseMetadataIdentity(metadata?: ChatResponseMetadata): ChatRuntimeIdentity | undefined {
  return typeof metadata?.harness === "string"
    ? normalizeRuntimeIdentity(metadata.runtimeIdentity, metadata.harness) : undefined;
}

export function responseMetadataModel(metadata?: ChatResponseMetadata): string | null {
  return responseMetadataIdentity(metadata)?.model ?? null;
}

/** What the runtime did not report about itself, in reading order. The chat
 *  header shows one short muted marker for any gap (#5953) that says which
 *  (#7104): the facts stay honest, the presentation stays short. */
export function runtimeIdentityGaps(identity: ChatRuntimeIdentity | undefined): string[] {
  if (!identity) return ["Runtime not recorded"];
  const gaps: string[] = [];
  if (!identity.version) gaps.push("Runtime version not reported");
  if (!identity.model) gaps.push("Model not reported");
  return gaps;
}

/** The header's one marker, in place of a bare "unverified" (#7104). */
export function identityGapLabel(gaps: readonly string[]): string {
  return gaps.length > 1 ? "version and model not reported" : (gaps[0] ?? "").replace(/^Runtime version/, "version").toLowerCase();
}

/** The same fact as a sentence, for a tooltip and the run summary. */
export function identityGapSentence(gaps: readonly string[]): string {
  if (gaps.length > 1) return "The runtime didn’t report its version or model.";
  if (gaps[0] === "Model not reported") return "The runtime didn’t report its model.";
  if (gaps[0] === "Runtime version not reported") return "The runtime didn’t report its version.";
  return "Cave has no record of which runtime version or model wrote this.";
}

/** Collapse a user home prefix to "~" so the directory reads as a location the
 *  user can place, not a machine-specific absolute path. Matches the macOS
 *  /Users/<name> and Linux /home/<name> conventions the daemon emits. */
function homeRelative(p: string): string {
  return p.replace(/^\/(?:Users|home)\/[^/]+(?=\/|$)/, "~");
}

/** Keep the path legible at header widths by left-truncating: first segment +
 *  last segment with an ellipsis between, so the meaningful repo folder
 *  survives instead of being clipped off the end. Short paths (≤2 segments)
 *  pass through whole. */
function shortenPath(p: string): string {
  const isAbs = p.startsWith("/");
  const parts = p.split("/").filter(Boolean);
  if (parts.length <= 2) return p;
  return `${isAbs ? "/" : ""}${parts[0]}/…/${parts[parts.length - 1]}`;
}

/** The conversation's `runtime` is not a "runtime" the user thinks about — it's
 *  the working directory the harness runs in. Render it as a directory:
 *  `local:<cwd>` → the cwd (home-relative, shortened); `ssh:<host>:<cwd>` →
 *  `host:<cwd>`. `label` is what shows next to the folder icon; `title` carries
 *  the full, unshortened location for the hover tooltip. */
export function formatRuntime(
  runtime?: string | null,
): { label: string; title: string } | null {
  const trimmed = runtime?.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith("ssh:")) {
    const rest = trimmed.slice(4);
    const sep = rest.indexOf(":");
    const host = sep >= 0 ? rest.slice(0, sep) : rest;
    const cwd = sep >= 0 ? homeRelative(rest.slice(sep + 1)) : "";
    if (!cwd) return { label: host, title: `${host} (ssh)` };
    return { label: `${host}:${shortenPath(cwd)}`, title: `${host}:${cwd} (ssh)` };
  }
  const cwd = homeRelative(trimmed.startsWith("local:") ? trimmed.slice(6) : trimmed);
  return { label: shortenPath(cwd), title: cwd };
}
