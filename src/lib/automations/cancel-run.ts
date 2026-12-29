// Cancelling one occurrence of an automation from Cave (#5217).
//
// Coven decides whether anything was stopped. Cave repeats what it answered and
// never calls a run cancelled before Coven does: a request Coven is still
// working on reads as requested, and a lost answer reads as not confirmed.
//
// Client-safe: no node imports.

import { isLifecycleCommandErrorCode } from "./lifecycle.ts";
import type { OccurrenceState } from "./occurrences.ts";

export type CancelRunResult =
  /** Coven settled the occurrence as cancelled. */
  | { kind: "cancelled" }
  /** Coven stopped it but can't tell how the work ended. */
  | { kind: "recovery" }
  /** Coven has not settled it yet. `resend`: repeating this same request can move it forward. */
  | { kind: "pending"; resend: boolean }
  /** Coven refused with a typed `coven.automations.v1` code. */
  | { kind: "refused"; code: string }
  /** The request may have reached Coven, but no trustworthy answer came back. */
  | { kind: "unknown" }
  /** Coven has no such occurrence for this automation. */
  | { kind: "absent" }
  | { kind: "invalid" | "unsupported" | "unavailable" };

/** States Coven can cancel from. A finished occurrence, or one that needs recovery, is not one. */
const CANCELLABLE = new Set<OccurrenceState>(["planned", "eligible", "claimed", "dispatching", "running"]);

export function canCancelOccurrence(state: OccurrenceState): boolean {
  return CANCELLABLE.has(state);
}

export function parseCancelRunResult(value: unknown): CancelRunResult {
  if (typeof value === "object" && value !== null) {
    const { kind, resend, code } = value as Record<string, unknown>;
    if (kind === "pending" && typeof resend === "boolean") return { kind, resend };
    if (kind === "refused" && typeof code === "string" && isLifecycleCommandErrorCode(code)) return { kind, code };
    if (kind === "cancelled" || kind === "recovery" || kind === "absent" || kind === "invalid" ||
      kind === "unsupported" || kind === "unavailable") return { kind };
  }
  return { kind: "unknown" };
}

/**
 * Whether the next request must repeat this one's adoption key. Coven then
 * reconciles the two instead of acting twice. Every other answer is stored
 * under the key, so repeating it would only repeat the answer.
 */
export function keepsCancelKey(result: CancelRunResult): boolean {
  return result.kind === "unknown" || (result.kind === "pending" && result.resend);
}

export function cancelRunMessage(result: CancelRunResult): string {
  switch (result.kind) {
    case "cancelled": return "Run cancelled.";
    case "recovery": return "Coven stopped this run but can't tell how the work ended. Check what it did before running it again.";
    case "pending": return "Cancel requested. Coven hasn't stopped this run yet.";
    case "unknown": return "Cave couldn't confirm whether Coven got the request. Trying again is safe.";
    case "absent": return "Coven no longer reports this run.";
    case "refused": return result.code === "ILLEGAL_TRANSITION"
      ? "Coven had nothing left to stop. This run may have already ended."
      : `Coven refused to cancel this run (${result.code}).`;
    case "unsupported": return "This version of Coven can't cancel a run.";
    case "invalid": return "Cave sent a request Coven can't read. Nothing was cancelled.";
    case "unavailable": return "Coven can't be reached, so this run was not cancelled.";
  }
}
