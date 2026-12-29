"use client";

import { Button } from "@/components/ui/button";
import { useRunCommand, type RunCommandHooks } from "@/components/automations/use-run-command";
import type { AutomationOccurrenceDetailView } from "@/lib/automations/occurrences";
import { keepsRetryKey, parseRetryRunResult, retryRunMessage, retryTarget, type RetryRunResult } from "@/lib/automations/retry-run";

const QUESTION = {
  title: "Retry this run?",
  body: "Coven runs the whole job again. Anything the last try already did may happen twice.",
  confirmLabel: "Retry run",
  cancelLabel: "Not now",
};

function resendsFor(result: RetryRunResult): number | null {
  return keepsRetryKey(result) ? 1 : null;
}

/** Whether the attempt Coven opened is still waiting to start. */
function stillWaiting(occurrence: AutomationOccurrenceDetailView, attemptNumber: number): boolean {
  const opened = occurrence.runs.flatMap((run) => run.attempts).filter((attempt) => attempt.attemptNumber === attemptNumber);
  return opened.length === 0 || opened.some((attempt) => attempt.state === "adopted");
}

export function RetryRun({ url, occurrence, allowed, ...hooks }: RunCommandHooks & {
  url: string;
  occurrence: AutomationOccurrenceDetailView;
  /** Coven accepts a retry from this Cave. */
  allowed: boolean;
}) {
  const { send, sending, result, button, note } = useRunCommand<RetryRunResult>({ url, question: QUESTION, parse: parseRetryRunResult, resendsFor, ...hooks });
  const target = allowed ? retryTarget(occurrence, Date.now()) : null;
  const message = result === null || (result.kind === "retried" && !stillWaiting(occurrence, result.attemptNumber)) ? null : retryRunMessage(result);

  if (!target && message === null) return null;
  return (
    <div className="flex flex-wrap items-center gap-2">
      {target ? (
        <Button ref={button} variant="ghost" size="xs" loading={sending} onClick={() => send({ command: "retry", ...target })}>Retry run</Button>
      ) : null}
      <p ref={note} role="status" tabIndex={-1} className="min-w-0 outline-none">{sending ? "Asking Coven to retry…" : message}</p>
    </div>
  );
}
