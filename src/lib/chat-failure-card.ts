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
