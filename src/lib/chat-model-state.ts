import { isSafeRuntimeModelId, runtimeModelProviderMismatch, runtimeOwnsModelDefault } from "./runtime-models.ts";
import { parseHarnessUsageLimit, type HarnessUsageLimit } from "./harness-failure.ts";

export type ModelScope =
  | "runtime-default"
  | "global-default"
  | "familiar-default"
  | "session"
  | "next-message";

export type ModelApplicationState =
  | "unknown"
  | "saved"
  | "pending"
  | "applied"
  | "unsupported"
  | "failed";

export type ChatModelState = {
  authentication?: { sessionId: string; mode: "api-key" | "runtime" | "default" };
  familiarId: string;
  harness: string;
  runtime: string | null;
  effectiveModel: string;
  source: ModelScope;
  /**
   * The familiar's own stored default, independent of which scope produced
   * `effectiveModel`. `source: "session"` only means a session intent exists —
   * it does NOT imply the session model differs from this — so anything
   * offering to promote a model to the familiar default must compare the two.
   */
  familiarDefaultModel: string | null;
  applicationState: ModelApplicationState;
  reason?: string;
  /** A saved model this chat's runtime can't run, which `effectiveModel` stands
   *  in for (#7192). `model` is null when the saved id is malformed. */
  replacedModel?: { model: string | null };
};

export type ModelApplicationInput = {
  supported?: boolean;
  confirmed?: boolean;
  failed?: boolean;
};

export type ModelApplicationResult = {
  state: ModelApplicationState;
  reason: string;
};

export type ResolveChatModelStateInput = {
  familiarId: string;
  harness: string;
  runtime?: string | null;
  globalDefaultModel: string;
  familiarModel?: string | null;
  sessionModel?: string | null;
  nextMessageModel?: string | null;
  lastResponseModel?: string | null;
  /** The model the runtime lists as its current default. Used only to replace
   *  a saved model the runtime can't run. */
  runtimeDefaultModel?: string | null;
  application?: ModelApplicationInput;
};

const UNSUPPORTED_REASON =
  "Saved in Cave. Runtime model application is not confirmed by this runtime path yet.";
const SYNTHETIC_LOCAL_MODELS = new Set([
  "codex-local",
  "claude-local",
  "copilot-local",
  "hermes-local",
  "grok-local",
  "openclaw-local",
]);

export function cleanModelId(value: unknown): string | null {
  if (typeof value !== "string") return null;

  const trimmed = value.trim();
  if (!trimmed) return null;
  if (trimmed.includes(" ") || trimmed.includes("..")) return null;
  if (!isSafeRuntimeModelId(trimmed)) return null;

  return trimmed;
}

export function isSyntheticLocalModel(model: unknown, harness: unknown): boolean {
  const cleanModel = cleanModelId(model);
  const cleanHarness = cleanModelId(harness);
  return (
    !!cleanModel &&
    (SYNTHETIC_LOCAL_MODELS.has(cleanModel) ||
      (!!cleanHarness && cleanModel === `${cleanHarness}-local`))
  );
}

function cleanEffectiveModelId(model: unknown, harness: unknown): string | null {
  const cleanModel = cleanModelId(model);
  if (!cleanModel || isSyntheticLocalModel(cleanModel, harness)) return null;
  return cleanModel;
}

function effectiveModelForHarness(model: unknown, harness: string): string | null {
  const cleanModel = cleanEffectiveModelId(model, harness);
  // A familiar rebound to another runtime keeps its chats on the old one (cody
  // moved codex → claude; older chats still run codex). A model from another
  // provider never reaches a single-provider runtime — send rejects it as
  // model_runtime_mismatch — so it falls through to the next source instead of
  // showing in the composer and failing the next send (#5954).
  if (cleanModel && runtimeModelProviderMismatch(harness, cleanModel)) return null;
  // A familiar can retain its old model after its runtime is switched in
  // Studio. Do not pass Cave's provider-qualified Codex/Claude/Copilot ids
  // to Grok Build, but preserve unqualified custom Grok model ids: Grok's
  // local catalog may expose user-defined models such as "my-model".
  if (
    harness === "grok" &&
    cleanModel &&
    /^(?:openai|anthropic|github|nous)\//i.test(cleanModel)
  ) {
    return null;
  }
  return cleanModel;
}

/** A saved choice the runtime can't run. Empty means "runtime default" and a
 * `*-local` placeholder was never a choice, so neither counts. */
function unusableSavedModel(model: string | null | undefined, harness: string): ChatModelState["replacedModel"] {
  if (!model?.trim() || isSyntheticLocalModel(model, harness) || effectiveModelForHarness(model, harness)) return undefined;
  return { model: cleanModelId(model) };
}

export function modelApplicationForHarness(input?: ModelApplicationInput | null): ModelApplicationResult {
  if (input?.failed) {
    return {
      state: "failed",
      reason: "Runtime rejected the selected model.",
    };
  }

  if (input?.supported && input.confirmed) {
    return {
      state: "applied",
      reason: "Runtime confirmed the selected model.",
    };
  }

  if (input?.supported) {
    return {
      state: "pending",
      reason: "Cave saved the model intent and is waiting for runtime confirmation.",
    };
  }

  return {
    state: "unsupported",
    reason: UNSUPPORTED_REASON,
  };
}

// A run's error tail names the selected model. `coven run --model` warns (never
// errors) for adapters with no model mechanism, so the only way a forwarded
// model produces a hard error is the underlying CLI rejecting the id. coven
// emits no structured model-error event, so we match the error tail
// conservatively: a rejection word adjacent to the word "model", in either
// order ("model … not found" or "invalid … model"). Auth/network failures that
// merely contain "invalid"/"missing" without "model" are deliberately excluded.
const MODEL_REJECTION_RE =
  /\bmodel\b[^.\n]*\b(?:not found|not supported|unsupported|invalid|unknown|unrecognized|does not exist|no such|unavailable)\b|\b(?:invalid|unknown|unrecognized|unsupported)\b[^.\n]*\bmodel\b/i;

export function modelRejectionInError(errorText: unknown): boolean {
  return typeof errorText === "string" && MODEL_REJECTION_RE.test(errorText);
}

/** A spent plan allowance is not a model rejection: the id was accepted and
 * the provider refused to serve it right now. Checked BEFORE
 * modelRejectionInError because quota prose can also say "model unavailable"
 * (#5938). Verdict only; the error text never leaves this function. */
export function usageLimitInError(errorText: unknown): HarnessUsageLimit | null {
  return parseHarnessUsageLimit(errorText);
}

export const USAGE_LIMIT_APPLICATION_REASON = "Usage limit reached for the selected model.";

export type ModelApplicationRunResult = ModelApplicationInput & {
  /** Set when the run's error explains the state better than the generic
   *  application copy (a usage limit keeps the model pending, not failed). */
  reason?: string;
};

// Decide application state after a validated native model report. Callers must
// not pass an argv selection or a relay's system.init echo as confirmedModel.
// A usage limit keeps the model pending with its own reason; a model-specific
// rejection is failed; another run error leaves it pending.
// Missing native evidence leaves the caller's pre-run state untouched.
export function modelApplicationFromRun(input: {
  confirmedModel: string | null;
  isError: boolean;
  errorText: string;
}): ModelApplicationRunResult | null {
  if (!input.confirmedModel) return null;
  if (!input.isError) return { supported: true, confirmed: true };
  const limit = usageLimitInError(input.errorText);
  if (limit) {
    return limit.kind === "quota"
      ? { supported: true, reason: USAGE_LIMIT_APPLICATION_REASON }
      : { supported: true };
  }
  if (modelRejectionInError(input.errorText)) return { failed: true };
  return { supported: true };
}

/** One rule for the message box and the send route, so the model on screen is
 * the model that runs. */
export function resolveChatModelState(input: ResolveChatModelStateInput): ChatModelState {
  const replacedModel = input.sessionModel === "" || effectiveModelForHarness(input.sessionModel, input.harness)
    ? undefined
    : unusableSavedModel(input.sessionModel, input.harness) ?? unusableSavedModel(input.familiarModel, input.harness);
  // Empty string is the explicit one-turn Runtime-default sentinel. It must be
  // evaluated before the durable session intent so regenerate/retry can use
  // the provider default once without changing the chat's saved selection.
  if (input.nextMessageModel === "") {
    return chatModelState(input, {
      effectiveModel: "",
      source: "runtime-default",
      applicationState: "saved",
      reason: "Using the runtime's configured default model for this message.",
      ...(replacedModel ? { replacedModel } : {}),
    });
  }
  const nextMessageModel = effectiveModelForHarness(input.nextMessageModel, input.harness);
  if (nextMessageModel) {
    return chatModelState(input, {
      effectiveModel: nextMessageModel,
      source: "next-message",
      applicationState: "saved",
      reason: "Selected for the next message only.",
    });
  }

  const sessionModel = effectiveModelForHarness(input.sessionModel, input.harness);
  if (sessionModel) {
    const application = input.application ? modelApplicationForHarness(input.application) : null;
    return chatModelState(input, {
      effectiveModel: sessionModel,
      source: "session",
      applicationState: application?.state ?? "saved",
      reason: application?.reason ?? UNSUPPORTED_REASON,
    });
  }

  // An empty persisted session intent is deliberately distinct from an absent
  // intent: it is the user's durable request to defer to the runtime, even
  // when the familiar or Cave has a concrete fallback model.
  if (input.sessionModel === "") {
    return chatModelState(input, {
      effectiveModel: "",
      source: "runtime-default",
      applicationState: "saved",
      reason: "Using the runtime's configured default model.",
    });
  }

  // A familiar-scoped empty value is the durable clear sentinel. It is
  // intentionally distinct from an absent config field, which may inherit
  // Cave's configured global default for Cave-owned runtimes.
  if (input.familiarModel === "" && !replacedModel) {
    return chatModelState(input, {
      effectiveModel: "",
      source: "runtime-default",
      applicationState: "saved",
      reason: "Using the runtime's configured default model.",
    });
  }

  const familiarModel = effectiveModelForHarness(input.familiarModel, input.harness);
  if (familiarModel) {
    const application = input.application ? modelApplicationForHarness(input.application) : null;
    return chatModelState(input, {
      effectiveModel: familiarModel,
      source: "familiar-default",
      applicationState: application?.state ?? "saved",
      reason: application?.reason ?? UNSUPPORTED_REASON,
      ...(replacedModel ? { replacedModel } : {}),
    });
  }

  // The runtime's own current default, not Cave's stored global default: that
  // one can name a model the runtime has since retired (#7192).
  if (replacedModel) {
    return chatModelState(input, {
      effectiveModel: effectiveModelForHarness(input.runtimeDefaultModel, input.harness) ?? "",
      source: "runtime-default",
      applicationState: "saved",
      reason: "The saved model can't run on this runtime.",
      replacedModel,
    });
  }

  // Runtime-owned defaults are represented by no model id. Inventory entries
  // may still be offered as explicit choices, but a seed/fallback must never
  // become an implicit launch override.
  if (runtimeOwnsModelDefault(input.harness)) {
    return chatModelState(input, {
      effectiveModel: "",
      source: "runtime-default",
      applicationState: "saved",
      reason: "Using the runtime's configured default model.",
    });
  }

  const globalDefault = effectiveModelForHarness(input.globalDefaultModel, input.harness);
  return chatModelState(input, {
    effectiveModel: globalDefault ?? "",
    source: globalDefault ? "global-default" : "runtime-default",
    applicationState: "saved",
    reason: globalDefault ? "Inherited from Cave defaults." : "Using the runtime's configured default model.",
  });
}

function chatModelState(
  input: ResolveChatModelStateInput,
  state: Omit<ChatModelState, "familiarId" | "harness" | "runtime" | "familiarDefaultModel">,
): ChatModelState {
  return {
    familiarId: input.familiarId,
    harness: input.harness,
    runtime: input.runtime ?? null,
    // Normalized through the same helper the resolver uses on every other
    // model id, so a caller can compare it to `effectiveModel` directly. Set
    // here rather than per-branch because it describes the familiar's stored
    // default, which does not vary with the scope that happened to win.
    familiarDefaultModel: effectiveModelForHarness(input.familiarModel, input.harness) || null,
    ...state,
  };
}
