import { canonicalHarnessId, runtimeDisplayLabel } from "./harness-adapters.ts";
import type { RecoveryFact } from "./chat-refusal.ts";
import { runtimeModelProviderMismatch, runtimeServingModel } from "./runtime-models.ts";

/** What a failed chat says: a short title, one explanation, and next steps. */
export type ChatErrorCopy = {
  title: string;
  body: string;
  /** Things that can fix this failure, most likely first. */
  tips: string[];
  /** Labelled detail that would crowd the card (#7205). */
  facts: RecoveryFact[];
  /** The machine code, for Details only. */
  code: string | null;
};

const NOT_SENT = "Your message wasn’t sent";
const NO_REPLY = "No reply came back";

/** Titles say what the person lost; the explanation says why. */
const TITLES: Record<string, string> = {
  chat_archive_failed: "This chat wasn’t archived",
  chat_delete_failed: "This chat wasn’t deleted",
  chat_restore_failed: "This chat wasn’t restored",
  model_runtime_mismatch: "This chat’s runtime can’t use that model",
  chat_run_active: "Still working on an earlier message",
  familiar_unavailable: "This familiar isn’t available",
  flow_session_read_only: "This chat is read only",
  harness_auth_configuration_required: "Sign-in details are missing",
  harness_auth_remote_required: "Sign in on the remote computer",
  harness_auth_required: "Sign in to continue",
  harness_empty_response: NO_REPLY,
  harness_usage_limit: "Usage limit reached",
  openclaw_gateway_indeterminate: "The reply’s status is unknown",
  project_access_denied: "This familiar can’t use that project",
  project_add_failed: "The project wasn’t added",
  project_not_registered: "Choose a project",
  project_root_moved: "Project folder moved",
  project_root_required: "Choose a project",
  project_root_unavailable: "Project folder not found",
  project_root_unconfirmed: "Confirm the project folder",
  project_write_access_required: "This project is read only",
  read_only_unavailable: "Explore isn’t available here",
  runtime_claude_missing: "Claude Code isn’t installed",
  runtime_coven_missing: "Coven isn’t installed",
  runtime_launch_failed: "The runtime couldn’t start",
  runtime_missing: "The runtime isn’t installed",
  runtime_outdated: "The runtime needs an update",
  runtime_probe_failed: "The runtime couldn’t be checked",
  runtime_process_failed: "The reply stopped early",
  runtime_signed_out: "Sign in to continue",
  runtime_timed_out: "The reply ran out of time",
  runtime_switch_failed: "The runtime didn’t change",
  runtime_unlaunchable: "The runtime couldn’t start",
  runtime_unsupported: "This runtime can’t run here",
  runtime_write_scope_unavailable: "Build isn’t available here",
  scoped_write_unavailable: "Build isn’t available here",
  write_scope_aliases_unsupported: "Build isn’t available here",
  write_scope_environment_unsupported: "Build isn’t available here",
  write_scope_path_unsupported: "Build isn’t available here",
  write_scope_profile_unqualified: "Build isn’t available here",
  cave_private_state_overlap: "Build can’t use that folder",
  transcript_save_failed: "The reply wasn’t saved",
  write_permission_denied: "A change was blocked",
  action_refused: "An action was refused",
  ENOENT: "The runtime isn’t installed",
  NO_STREAM: NO_REPLY,
};
/** Families that share a title; the server's sentence names the exact problem. */
const TITLE_FAMILIES: [RegExp, string][] = [
  [/^local_/, "Your local model isn’t ready"],
  [/model|inference_route/, "That model can’t be used here"],
];

/** The title written for this code, if there is one. */
export function chatErrorTitle(code: string | null): string | null {
  if (!code) return null;
  return TITLES[code] ?? TITLE_FAMILIES.find(([pattern]) => pattern.test(code))?.[1] ?? null;
}

const MODEL_TIP = "Pick another model below the message box.";
const RUNTIME_TIP = "Pick another runtime below the message box.";

/** Runtime start failures Setup can install or repair (#7104). */
const SETUP_FIXES = new Set([
  "runtime_missing",
  "runtime_coven_missing",
  "runtime_claude_missing",
  "runtime_unsupported",
  "runtime_unlaunchable",
  "runtime_launch_failed",
  "runtime_probe_failed",
  "ENOENT",
]);

/** Whether Setup can clear this failure, so the card offers it. */
export function setupCanHelp(code: string | null | undefined): boolean {
  return Boolean(code && SETUP_FIXES.has(code));
}

function tipsFor(code: string | null, runtime: string, canRetry: boolean): string[] {
  if (setupCanHelp(code)) return ["Open Setup to install or repair the runtime.", RUNTIME_TIP];
  const retry = canRetry ? ["Retry. A one-off problem often clears on its own."] : [];
  if (code && /^local_/.test(code)) return ["Check that your local model app is open, then retry.", MODEL_TIP];
  if (code && /model|inference_route/.test(code)) return [MODEL_TIP];
  switch (code) {
    case "runtime_process_failed":
    case "harness_empty_response":
      return [...retry, `Run ${runtime} once in a terminal. It shows sign-in and setup problems there.`, RUNTIME_TIP];
    case "runtime_outdated":
      // Setup installs runtimes; it doesn't update one (#7104).
      return [`Update ${runtime === "the runtime" ? "it" : runtime}, then retry.`, RUNTIME_TIP];
    case "transcript_save_failed":
      return ["Copy anything you need from the reply before you leave this chat.", "Check that your disk has free space."];
    default:
      return retry;
  }
}

/** `request failed (409): code: sentence` → its parts. The prefix is plumbing. */
function unwrapBridgeMessage(message: string): { refused: boolean; code: string | null; text: string } {
  const wrapped = /^request failed \((\d{3})\)(?::\s*([\s\S]*))?$/.exec(message.trim());
  if (!wrapped) return { refused: false, code: null, text: message.trim() };
  const rest = (wrapped[2] ?? "").trim();
  // A leading `snake_case:` word is the code; plain text has none.
  const colon = rest.indexOf(":");
  const head = colon === -1 ? rest : rest.slice(0, colon);
  const code = /^[a-z][a-z0-9_]*$/.test(head) && head.includes("_") && !head.endsWith("_") ? head : null;
  return { refused: true, code, text: (code ? rest.slice(head.length + 1) : rest).trim() };
}

const CRASHED = /exited with an error.* before returning a response\./;
const KEPT_PRIVATE: RecoveryFact = {
  label: "Why",
  text: "It reported a problem. Cave keeps that text private because it can contain file paths or keys.",
};

/** The runtime crashed and said something Cave won't show. */
function crashTextWithheld(text: string): boolean {
  return CRASHED.test(text) && /withheld/.test(text);
}

/** Server phrases that describe plumbing, said the way a person would. */
function plainBody(text: string, code: string | null, runtime: string): string {
  if (crashTextWithheld(text)) return `${runtime} closed before it finished.`;
  if (CRASHED.test(text)) return `${runtime} closed before it finished and didn’t say why.`;
  const mismatch = /^This chat runs on (.+?), which only serves (.+?) models, so it cannot run (\S+)\. /.exec(text);
  if (mismatch) return `This chat runs on ${mismatch[1]}, which only runs ${mismatch[2]} models. It was asked to use ${mismatch[3]}.`;
  if (code === "harness_empty_response") return `${runtime} finished without writing a reply.`;
  if (/^the agent run ended with an error\.?$/i.test(text)) return `${runtime} stopped before it finished and didn’t say why.`;
  if (/^(?:failed to fetch|load failed|networkerror\b.*|send failed|fetch failed)$/i.test(text)) return "Cave lost its connection. Check that Cave is still running, then try again.";
  if (!text || /^<!doctype|^<html|^[{[]/i.test(text)) return "Cave couldn’t finish the request and got no explanation.";
  return /[.!?…)`]$/.test(text) ? text : `${text}.`;
}

/** Where Cave updates this runtime, when it can (#7104). */
export function runtimeUpdateHref(harness: string | null | undefined): string | null {
  return harness && canonicalHarnessId(harness) === "agy" ? "/settings#agy" : null;
}

/** Refusals that stay refused however often the same message is sent. */
export function retryCanHelp(code: string | null): boolean {
  return code !== "flow_session_read_only";
}

/** Refusals that name a model. Sending the same one again is refused again. */
const MODEL_REFUSALS = new Set([
  "model_runtime_mismatch",
  "unsupported_model_override",
  "unsupported_saved_model",
  "invalid_saved_model",
  "unroutable_opus5_selection",
]);

/** The code of a refusal, whether it arrived as a field or inside the message. */
export function chatErrorCode(message: string, code?: string | null): string | null {
  return unwrapBridgeMessage(message).code ?? code ?? null;
}

export type ModelRefusalFix = {
  /** Move the chat to this runtime, with this model (empty = its default). */
  move: { runtime: string; model: string } | null;
  /** Keep the chat's runtime and use a model it can run (empty = its default). */
  stay: { runtime: string; model: string } | null;
};

/** What can clear a refused model. Every choice names a runtime and a model
 *  that fit each other, so none of them can be refused for the same reason. */
export function modelRefusalFix(input: {
  code: string | null;
  failedHarness?: string | null;
  failedModel?: string | null;
  /** What the message box shows now. */
  currentHarness: string;
  currentModel?: string | null;
}): ModelRefusalFix | null {
  if (!input.code || !MODEL_REFUSALS.has(input.code) || !input.failedHarness) return null;
  const failed = canonicalHarnessId(input.failedHarness);
  const current = canonicalHarnessId(input.currentHarness);
  const picked = input.currentModel && input.currentModel !== "unknown" ? input.currentModel : "";
  const fits = (runtime: string, model: string) => Boolean(model) && !runtimeModelProviderMismatch(runtime, model);
  // The message box already names another runtime: make the chat agree with it.
  if (current !== failed) {
    return { move: { runtime: current, model: fits(current, picked) ? picked : "" }, stay: null };
  }
  const stay = { runtime: failed, model: picked !== input.failedModel && fits(failed, picked) ? picked : "" };
  const model = input.failedModel ?? "";
  const server = input.code === "model_runtime_mismatch" ? runtimeServingModel(model) : null;
  return { move: server && server !== failed ? { runtime: server, model } : null, stay };
}

/** `message` must be text Cave already shows; this never sees tool output. */
export function describeChatError(input: {
  message: string;
  code?: string | null;
  /** The runtime that failed, when the failure named one. */
  harness?: string | null;
  canRetry: boolean;
}): ChatErrorCopy {
  const bridge = unwrapBridgeMessage(input.message);
  const transport = /^HTTP \d{3}$/.test(input.code ?? "");
  const code = bridge.code ?? (transport ? null : input.code ?? null);
  // Older servers name the runtime only inside the sentence.
  const runtime = (input.harness ? runtimeDisplayLabel(input.harness) : null) ?? /^(.{2,40}?)(?: CLI)? exited with an error/.exec(bridge.text)?.[1] ?? "The runtime";
  const title = chatErrorTitle(code)
    ?? (bridge.refused || transport ? NOT_SENT : "Something interrupted this chat");
  return {
    title,
    body: plainBody(bridge.text, code, runtime),
    tips: tipsFor(code, runtime === "The runtime" ? "the runtime" : runtime, input.canRetry),
    facts: crashTextWithheld(bridge.text) ? [KEPT_PRIVATE] : [],
    code: code ?? input.code ?? null,
  };
}
