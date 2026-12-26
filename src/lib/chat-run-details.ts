import { responseMetadataIdentity, type ChatResponseMetadata } from "./chat-response-metadata.ts";
import { USAGE_LIMIT_APPLICATION_REASON, type ModelApplicationState, type ModelScope } from "./chat-model-state.ts";
import { normalizeRuntimeActivity, runtimeActivityStatusLines } from "./chat-runtime-activity.ts";

/** One row of the Run details disclosure. A row without a label is a note
 *  (the model application reason) and spans the value column. `gap` marks a
 *  fact the runtime did not report or confirm, in the words the summary uses
 *  for it, so the gaps stay visible while the disclosure is closed (#6026,
 *  #5765, #7104). */
export type RunDetailLine = { label?: string; value: string; gap?: string };

export type RunDetailGroup = {
  id: "runtime" | "model" | "controls" | "activity";
  label: string;
  lines: RunDetailLine[];
};

export type RunDetails = {
  groups: RunDetailGroup[];
  /** Sighted summary facts after the "Run details" title: runtime, a model that
   *  did not apply, then the unconfirmed facts and rejected controls by name. */
  facts: string[];
  unverified: number;
  rejected: number;
};

/** Exact IDs distinguish providers, deployments, versions, and aliases. */
function modelLabel(model: string): string {
  return model;
}

/** Plain words for a model that the runtime has not reported back. */
const statePhrases: Record<ModelApplicationState, string> = {
  unknown: "not confirmed",
  saved: "saved, waiting for the runtime",
  pending: "not confirmed by the runtime",
  applied: "applied, not reported back",
  unsupported: "not supported by the runtime",
  failed: "failed to apply",
};

/** What the closed line says about a model the runtime did not take. Any other
 *  unconfirmed model is named with the rest of the gaps. */
const stateFacts: Partial<Record<ModelApplicationState, string>> = {
  unsupported: "model not supported",
  failed: "model not applied",
};

const sourcePhrases: Record<ModelScope, string> = {
  "runtime-default": "runtime default",
  "global-default": "global default",
  "familiar-default": "familiar default",
  session: "this session",
  "next-message": "this message only",
};

/** The model application trail is separate from controls: a runtime echo can
 *  prove forwarding without proving provider application, and a runtime-owned
 *  default may intentionally have no model id at all. One Model row carries
 *  the fact (#6039): the model the runtime reported when it did, otherwise
 *  the selection with its state and source in plain words. The other rows
 *  appear only when they differ from it. */
function runtimeAndModelGroups(metadata: ChatResponseMetadata): { runtime: RunDetailLine[]; model: RunDetailLine[]; stateFact: string | null } {
  const requested = metadata.requestedModel;
  const desired = metadata.desiredModel ?? metadata.model;
  const forwarded = metadata.forwardedModel;
  const confirmed = metadata.confirmedModel;
  const state = metadata.modelApplicationState;
  const identity = responseMetadataIdentity(metadata);
  const reported = identity?.model ?? null;
  const legacy = Boolean(confirmed && !identity);
  const runtime: RunDetailLine[] = [
    identity
      ? { label: "Runtime", value: identity.version ? `${identity.harness} ${identity.version}` : `${identity.harness} · Version not reported`, gap: identity.version ? undefined : "version" }
      : { label: "Runtime", value: "Identity not recorded in this response", gap: "runtime" },
  ];
  const model: RunDetailLine[] = [];
  if (reported) {
    model.push({ label: "Model", value: `${modelLabel(reported)} · reported by the runtime` });
    if (desired && desired !== reported) model.push({ label: "Selected model", value: modelLabel(desired) });
  } else if (legacy) {
    model.push({ label: "Recorded model", value: modelLabel(confirmed!) });
    if (desired && desired !== confirmed) model.push({ label: "Selected model", value: modelLabel(desired) });
  } else {
    const phrase = state ? statePhrases[state] : "not confirmed by the runtime";
    const source = metadata.modelSource ? sourcePhrases[metadata.modelSource] : null;
    model.push({ label: "Model", value: [desired ? modelLabel(desired) : "Runtime default", phrase, source].filter(Boolean).join(" · "), gap: "model" });
  }
  const stateFact = state && !legacy && !reported ? stateFacts[state] ?? null : null;
  if (requested !== undefined && requested !== desired && (requested || desired)) {
    model.push({ label: "Requested model", value: requested ? modelLabel(requested) : "Runtime default" });
  }
  if (forwarded && forwarded !== desired) model.push({ label: "Forwarded model", value: modelLabel(forwarded) });
  // The reason explains a rejection or a failure; for a pending, saved or
  // applied model the state phrase already says it. A usage limit is the
  // exception: it is why the model was never confirmed (#7104).
  const reasonAdds = (state !== "pending" && state !== "saved" && state !== "applied")
    || metadata.modelApplicationReason === USAGE_LIMIT_APPLICATION_REASON;
  if (metadata.modelApplicationReason && !confirmed && reasonAdds) model.push({ value: metadata.modelApplicationReason });
  return { runtime, model, stateFact };
}

/** The panel's word for a control. */
function controlName(family: string): string {
  return family === "performance" ? "speed" : family;
}

/** Its name and value: the ids for Fast are "priority" in Codex and
 * "fast-mode" for Claude. */
function controlText(family: string, value: string): string {
  const fast = family === "performance" && (value === "priority" || value === "fast-mode");
  return `${controlName(family)} ${fast ? "fast" : value}`;
}

/** Why a turn that asked for Claude's Fast ran at the usual speed. */
const standardSpeedReasons = {
  credits: "Your Claude account is out of usage credits. Add credits to use Fast, or switch back to Standard.",
  cooldown: "Claude paused Fast after a rate limit. It comes back by itself.",
  off: "Claude had Fast turned off. Check that your Claude account has fast mode and usage credits, or switch back to Standard.",
} as const;

function ranAtStandard(metadata: ChatResponseMetadata): { label: string; value: string } | null {
  const fast = metadata.claudeFast;
  if (!metadata.requestedControls?.performance || !fast || fast.served === "fast") return null;
  return {
    label: fast.served === "partly" ? "Partly ran at Standard speed" : "Ran at Standard speed",
    value: fast.reason ? standardSpeedReasons[fast.reason] : "Claude didn’t say why. Switch back to Standard if this keeps happening.",
  };
}

/** Per-turn control outcome: requested, prompt guidance, applied, or rejected. */
function controlLines(metadata: ChatResponseMetadata): { lines: RunDetailLine[]; rejected: string[] } {
  const requested = Object.entries(metadata.requestedControls ?? {});
  const rejected = new Set(metadata.rejectedControlFamilies ?? []);
  const promptOnly = new Set(Object.keys(metadata.promptGuidanceControls ?? {}));
  const forwarded = new Set(Object.keys(metadata.forwardedControls ?? {}));
  const applied = new Set(Object.keys(metadata.appliedControls ?? {}));
  if (!requested.length && !rejected.size) return { lines: [], rejected: [] };
  const lines: RunDetailLine[] = requested.map(([family, picked]) => {
    const value = controlText(family, picked);
    const standard = family === "performance" ? ranAtStandard(metadata) : null;
    if (standard) return standard;
    if (rejected.has(family)) return { label: "Rejected", value };
    if (promptOnly.has(family)) return { label: "Prompt guidance", value };
    if (applied.has(family)) return { label: "Applied", value };
    if (forwarded.has(family)) return { label: "Forwarded — not confirmed", value, gap: controlName(family) };
    return { label: "Requested — not confirmed", value, gap: controlName(family) };
  });
  for (const family of rejected) {
    if (!requested.some(([requestedFamily]) => requestedFamily === family)) lines.push({ label: "Rejected", value: controlName(family) });
  }
  return { lines, rejected: [...rejected].map(controlName) };
}

/** Availability of Cave's selected display adapter for this turn. Only an
 *  `unknown` state is a gap; unsupported, partial and disabled are facts. */
function activityLines(activity: unknown): RunDetailLine[] {
  const normalized = normalizeRuntimeActivity(activity);
  const texts = runtimeActivityStatusLines(activity);
  if (!normalized) return [{ label: "Activity", value: "not recorded for this turn", gap: "activity" }];
  const gaps = [normalized.path === "unknown", normalized.tools === "unknown", normalized.reasoning === "unknown"];
  return texts.map((text, index) => {
    const separator = text.indexOf(": ");
    const label = text.slice(0, separator);
    return { label, value: text.slice(separator + 2), gap: gaps[index] ? label.toLowerCase() : undefined };
  });
}

const NAMED_IN_SUMMARY = 3;

/** "version, model, runtime path and 2 more": names, never a bare count. */
function nameList(names: string[]): string {
  const extra = names.length - NAMED_IN_SUMMARY;
  return extra > 0 ? `${names.slice(0, NAMED_IN_SUMMARY).join(", ")} and ${extra} more` : names.join(", ");
}

export function responseRunDetails(metadata?: ChatResponseMetadata): RunDetails | null {
  if (!metadata) return null;
  const { runtime, model, stateFact } = runtimeAndModelGroups(metadata);
  const controls = controlLines(metadata);
  const identity = responseMetadataIdentity(metadata);
  const activity = activityLines(identity?.activity);
  const groups: RunDetailGroup[] = [
    { id: "runtime", label: "Runtime", lines: runtime },
    ...(model.length ? [{ id: "model" as const, label: "Model", lines: model }] : []),
    ...(controls.lines.length ? [{ id: "controls" as const, label: "Controls", lines: controls.lines }] : []),
    { id: "activity", label: "Activity", lines: activity },
  ];
  const gaps = groups.flatMap((group) => group.lines.flatMap((line) => line.gap ? [line.gap] : []));
  // Facts the line already states are not repeated in the list of gaps.
  const unnamed = gaps.filter((gap) => gap !== "runtime" && !(stateFact && gap === "model"));
  const standardSpeed = ranAtStandard(metadata);
  const facts = [
    identity ? `${identity.harness}${identity.version ? ` ${identity.version}` : ""}` : "runtime not recorded",
    ...(stateFact ? [stateFact] : []),
    ...(standardSpeed ? [standardSpeed.label.replace(/^./, (first) => first.toLowerCase())] : []),
    ...(unnamed.length ? [`not confirmed: ${nameList(unnamed)}`] : []),
    ...(controls.rejected.length ? [`rejected: ${nameList(controls.rejected)}`] : []),
  ];
  return { groups, facts, unverified: gaps.length, rejected: controls.rejected.length };
}

/** The closed disclosure's whole text, as a screen reader hears it. */
export function runDetailsSummaryText(details: RunDetails): string {
  return ["Run details", ...details.facts].join(" · ");
}

/** Every line as "Label: value" text, for callers that still want the flat
 *  trail (tests, copy, accessible descriptions). */
export function runDetailsLineTexts(details: RunDetails): string[] {
  return details.groups.flatMap((group) => group.lines.map((line) => line.label ? `${line.label}: ${line.value}` : line.value));
}
