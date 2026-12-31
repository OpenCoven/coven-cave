/** What Chat's failure card shows, apart from its buttons (#7205). */
import { chatErrorTitle } from "./chat-error-copy.ts";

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
