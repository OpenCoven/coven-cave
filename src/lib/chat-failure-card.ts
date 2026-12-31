/** What Chat's failure card shows, apart from its buttons (#7205). */
import { chatErrorTitle } from "./chat-error-copy.ts";
import type { RecoveryFact } from "./chat-refusal.ts";
import type { HarnessAuthFailure } from "./harness-failure.ts";

/** "attention" waits on the person; "failure" means something stopped. */
export type FailureTone = "attention" | "failure";

/** Every other failure Cave has words for is a choice or a fix the person makes. */
const STOPPED = new Set([
  "chat_archive_failed",
  "chat_delete_failed",
  "chat_restore_failed",
  "harness_empty_response",
  "openclaw_gateway_indeterminate",
  "project_add_failed",
  "runtime_process_failed",
  "runtime_switch_failed",
  "runtime_timed_out",
  "transcript_save_failed",
  "NO_STREAM",
]);

export function failureTone(code: string | null | undefined): FailureTone {
  return code && !STOPPED.has(code) && chatErrorTitle(code) ? "attention" : "failure";
}

const READY = "Your message is ready to send again.";

/** What stopped and what to do, in at most two sentences. Anything the server
 *  said beyond that is returned as `more`, for Details. */
export function failureDescription(body: string, { retry }: { retry: boolean }): { text: string; more: string | null } {
  const sentences = body.trim().split(/(?<=[.!?…])\s+(?=[A-Z“‘`])/);
  if (retry && sentences.length === 1) sentences.push(READY);
  return { text: sentences.slice(0, 2).join(" "), more: sentences.slice(2).join(" ") || null };
}

/** Said beside Retry only when it changes something: another runtime will run
 *  the message, or the message box holds other text. */
export function retryNote({ draftWaiting, runtime }: { draftWaiting: boolean; runtime: string | null }): string | null {
  const note = [
    runtime ? `This chat now uses ${runtime}, so Retry will use that.` : draftWaiting ? "Retry sends your last message." : "",
    draftWaiting ? "What you’re typing now stays here." : "",
  ].filter(Boolean).join(" ");
  return note || null;
}

/** Details, as labelled facts. Callers pass fixed copy, validated launch lines
 *  and counts only: never a failed step's own input, output or label. */
export function failureFacts(input: {
  reasons: RecoveryFact[];
  /** What the server said beyond the card's two sentences. */
  more: string | null;
  /** The send was refused before anything ran. */
  nothingRan: boolean;
  process: string[];
  hiddenSteps: number;
  tips: string[];
  code: string | null;
}): RecoveryFact[] {
  const facts = [...input.reasons];
  const add = (label: string, text: string) => { if (text) facts.push({ label, text }); };
  add("More", input.more ?? "");
  if (input.nothingRan) add("What ran", "Nothing. The reason is above.");
  add("Runtime", input.process.join(" "));
  if (input.hiddenSteps > 0) {
    const count = input.hiddenSteps === 1 ? "One step failed." : `${input.hiddenSteps} steps failed.`;
    add("Steps", `${count} Cave hides what failed steps read and wrote because it can contain project files or keys.`);
  }
  add("Try", input.tips.join(" "));
  if (input.code) facts.push({ label: "Code", text: input.code, code: true });
  return facts;
}

/** What a signed-out runtime needs, by where that can be done. */
export function signInWords(failure: HarnessAuthFailure, at: { window: boolean; remote: boolean }): string {
  const runtime = failure.harnessLabel ?? "The runtime";
  if (failure.kind === "configuration") return `${runtime} needs its API key or credentials repaired. Fix them in this familiar’s Vault, then retry.`;
  const command = failure.loginCommand ? `Run \`${failure.loginCommand}\`` : null;
  if (at.remote) return `${runtime} isn’t signed in on this chat’s remote computer. ${command ?? "Sign in"} there, then retry.`;
  if (at.window) return `${runtime} isn’t signed in. Sign in, then retry.`;
  return `${runtime} isn’t signed in. ${command ? `${command} in` : "Sign in from"} a terminal, then retry.`;
}

/** The plan allowance for one model is spent; others may still run. */
export function usageLimitWords(model: string): string {
  return `You’ve used up the quota for ${model}. Pick another model for this message, or try again after the limit resets.`;
}
