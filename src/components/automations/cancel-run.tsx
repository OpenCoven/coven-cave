"use client";

import { Button } from "@/components/ui/button";
import { useRunCommand, type RunCommandHooks } from "@/components/automations/use-run-command";
import { canCancelOccurrence, cancelRunMessage, keepsCancelKey, parseCancelRunResult, type CancelRunResult } from "@/lib/automations/cancel-run";
import type { OccurrenceState } from "@/lib/automations/occurrences";

const QUESTION = {
  title: "Cancel this run?",
  body: "Coven stops it. Work it has already done stays as it is.",
  confirmLabel: "Cancel run",
  cancelLabel: "Keep it",
  danger: true,
};

/** A cancel Coven can still move forward is repeated for a while; a lost answer once, then the person decides. */
function resendsFor(result: CancelRunResult): number | null {
  return !keepsCancelKey(result) ? null : result.kind === "pending" ? 6 : 1;
}

export function CancelRun({ url, state, allowed, ...hooks }: RunCommandHooks & {
  url: string;
  state: OccurrenceState;
  /** Coven accepts a cancel from this Cave. */
  allowed: boolean;
}) {
  const { send, sending, result, button, note } = useRunCommand<CancelRunResult>({ url, question: QUESTION, parse: parseCancelRunResult, resendsFor, ...hooks });
  const offered = allowed && canCancelOccurrence(state);
  // Once Coven reports the end itself, a "requested" note is out of date.
  const waiting = result?.kind === "pending" || result?.kind === "unknown";
  const message = result === null ? null
    : waiting && !canCancelOccurrence(state) ? (state === "cancelled" ? cancelRunMessage({ kind: "cancelled" }) : null)
    : cancelRunMessage(result);

  if (!offered && message === null) return null;
  return (
    <div className="flex flex-wrap items-center gap-2">
      {offered ? (
        <Button ref={button} variant="danger-ghost" size="xs" loading={sending} onClick={() => send({ command: "cancel" })}>Cancel run</Button>
      ) : null}
      <p ref={note} role="status" tabIndex={-1} className="min-w-0 outline-none">{sending ? "Asking Coven to cancel…" : message}</p>
    </div>
  );
}
