"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { useOptionalConfirm } from "@/components/ui/confirm-dialog";
import {
  canCancelOccurrence,
  cancelRunMessage,
  keepsCancelKey,
  parseCancelRunResult,
  type CancelRunResult,
} from "@/lib/automations/cancel-run";
import { newLifecycleAdoptionKey } from "@/lib/automations/lifecycle";
import type { OccurrenceState } from "@/lib/automations/occurrences";

/** How often, and how many times, a request Coven can still move forward is repeated. */
const RESEND_MS = 1_500;
const PENDING_RESENDS = 6;
/** A lost answer is resent once on its own; after that the person decides. */
const LOST_RESENDS = 1;

async function post(url: string, adoptionKey: string): Promise<CancelRunResult> {
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ command: "cancel", adoptionKey }),
    });
    // Cave itself refused before anything was sent to Coven.
    if (res.status === 403) return { kind: "unavailable" };
    return parseCancelRunResult(await res.json().catch(() => null));
  } catch {
    // The request may have reached Coven before the connection failed.
    return { kind: "unknown" };
  }
}

export function CancelRun({
  url,
  state,
  allowed,
  onAnswer,
  confirmCancel,
  resendMs = RESEND_MS,
}: {
  url: string;
  state: OccurrenceState;
  /** Coven accepts a cancel from this Cave. */
  allowed: boolean;
  /** Re-read the run: what Coven reports there is the truth, not the reply. */
  onAnswer: () => Promise<void>;
  confirmCancel?: () => Promise<boolean>;
  resendMs?: number;
}) {
  const confirm = useOptionalConfirm();
  const [sending, setSending] = useState(false);
  const [result, setResult] = useState<CancelRunResult | null>(null);
  const key = useRef<string | null>(null);
  const busy = useRef(false);
  const button = useRef<HTMLButtonElement | null>(null);
  const note = useRef<HTMLParagraphElement | null>(null);
  const refocus = useRef(false);

  const cancel = async () => {
    if (busy.current) return;
    busy.current = true;
    try {
      const agreed = confirmCancel ? await confirmCancel() : await confirm?.({
        title: "Cancel this run?",
        body: "Coven stops it. Work it has already done stays as it is.",
        confirmLabel: "Cancel run",
        cancelLabel: "Keep it",
        danger: true,
      });
      if (!agreed) return;
      refocus.current = true;
      setSending(true);
      const adoptionKey = key.current ?? newLifecycleAdoptionKey();
      key.current = adoptionKey;
      let answer = await post(url, adoptionKey);
      // Closing the panel doesn't stop this: until Coven takes the request, nothing is being cancelled.
      for (let pending = 0, lost = 0; keepsCancelKey(answer); ) {
        if (answer.kind === "pending" ? ++pending > PENDING_RESENDS : ++lost > LOST_RESENDS) break;
        await new Promise((resolve) => setTimeout(resolve, resendMs));
        answer = await post(url, adoptionKey);
      }
      if (!keepsCancelKey(answer)) key.current = null;
      setResult(answer);
      await onAnswer();
    } finally {
      busy.current = false;
      setSending(false);
    }
  };

  const offered = allowed && canCancelOccurrence(state);
  // Once Coven reports the end itself, a "requested" note is out of date.
  const waiting = result?.kind === "pending" || result?.kind === "unknown";
  const message = result === null ? null
    : waiting && !canCancelOccurrence(state) ? (state === "cancelled" ? cancelRunMessage({ kind: "cancelled" }) : null)
    : cancelRunMessage(result);

  useEffect(() => {
    if (sending || !refocus.current) return;
    refocus.current = false;
    const active = document.activeElement;
    // Sending disables the button, which drops focus. Never take it from somewhere the person moved to.
    if (active === null || active === document.body) (button.current ?? note.current)?.focus({ preventScroll: true });
  }, [sending]);

  if (!offered && message === null) return null;
  return (
    <div className="flex flex-wrap items-center gap-2">
      {offered ? (
        <Button ref={button} variant="danger-ghost" size="xs" loading={sending} onClick={() => cancel()}>Cancel run</Button>
      ) : null}
      <p ref={note} role="status" tabIndex={-1} className="min-w-0 outline-none">{sending ? "Asking Coven to cancel…" : message}</p>
    </div>
  );
}
