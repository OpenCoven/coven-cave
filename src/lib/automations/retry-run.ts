// Retrying a run Coven is holding after a failure (#5217).
//
// When a run fails and no automatic retry is left, Coven holds it open until
// its deadline. Until then a person can ask for one more attempt. Coven checks
// every rule itself; Cave only avoids offering what it would refuse.
//
// Client-safe: no node imports.

import { isLifecycleCommandErrorCode } from "./lifecycle.ts";
import type { AutomationOccurrenceDetailView } from "./occurrences.ts";

/** How the last attempt ended. An ambiguous ending needs recovery, never a retry. */
export const RETRY_DISPOSITIONS = ["failed", "timed_out", "cancelled"] as const;
export type RetryDisposition = typeof RETRY_DISPOSITIONS[number];

/** The attempt the person saw fail. Coven refuses if it is no longer the last one. */
export type RetryTarget = { runId: string; attemptNumber: number; disposition: RetryDisposition };

export type RetryRunResult =
  /** Coven opened the next attempt. Its scheduler starts it. */
  | { kind: "retried"; attemptNumber: number }
  /** Coven refused with a typed `coven.automations.v1` code. */
  | { kind: "refused"; code: string }
  /** The request may have reached Coven, but no trustworthy answer came back. */
  | { kind: "unknown" }
  /** Coven has no such run for this automation. */
  | { kind: "absent" }
  | { kind: "invalid" | "unsupported" | "unavailable" };

export function isRetryDisposition(value: unknown): value is RetryDisposition {
  return (RETRY_DISPOSITIONS as readonly unknown[]).includes(value);
}

/** What a retry would name, or null when this occurrence has nothing Coven would retry. */
export function retryTarget(
  { state, runs }: Pick<AutomationOccurrenceDetailView, "state" | "runs">,
  nowMs: number,
): RetryTarget | null {
  if (state !== "claimed" && state !== "running") return null;
  for (const run of runs) {
    if (run.status !== "running" || run.finishedAt !== null) continue;
    if (run.timeoutAt === null || Date.parse(run.timeoutAt) <= nowMs) continue;
    const last = run.attempts.reduce<typeof run.attempts[number] | null>(
      (latest, attempt) => latest === null || attempt.attemptNumber > latest.attemptNumber ? attempt : latest, null,
    );
    if (last && isRetryDisposition(last.state)) return { runId: run.id, attemptNumber: last.attemptNumber, disposition: last.state };
  }
  return null;
}

export function parseRetryRunResult(value: unknown): RetryRunResult {
  if (typeof value === "object" && value !== null) {
    const { kind, attemptNumber, code } = value as Record<string, unknown>;
    if (kind === "retried" && typeof attemptNumber === "number" && Number.isSafeInteger(attemptNumber) && attemptNumber > 1) return { kind, attemptNumber };
    if (kind === "refused" && typeof code === "string" && isLifecycleCommandErrorCode(code)) return { kind, code };
    if (kind === "absent" || kind === "invalid" || kind === "unsupported" || kind === "unavailable") return { kind };
  }
  return { kind: "unknown" };
}

/** Coven stores every answer under the request's key, so only a lost one is worth repeating. */
export function keepsRetryKey(result: RetryRunResult): boolean {
  return result.kind === "unknown";
}

const REFUSED: Record<string, string> = {
  DEADLINE_EXCEEDED: "This run's deadline has passed, so it can't be retried. Use Run now to start a new one.",
  ILLEGAL_TRANSITION: "Coven can't retry this run now. Its cron may be paused, or the run may have moved on or used all its attempts.",
  RETRY_DISPOSITION_INVALID: "This run changed since Cave read it. Check its newest attempt first.",
  CANCEL_PENDING: "Coven is still stopping this run, so it can't be retried yet.",
};

export function retryRunMessage(result: RetryRunResult): string {
  switch (result.kind) {
    case "retried": return `Coven accepted the retry. Attempt ${result.attemptNumber} starts within about a minute.`;
    case "refused": return REFUSED[result.code] ?? `Coven refused to retry this run (${result.code}).`;
    case "unknown": return "Cave couldn't confirm whether Coven got the retry. Trying again is safe.";
    case "absent": return "Coven no longer reports this run.";
    case "unsupported": return "This version of Coven can't retry a run.";
    case "invalid": return "Cave sent a request Coven can't read. Nothing was retried.";
    case "unavailable": return "Coven can't be reached, so this run was not retried.";
  }
}
