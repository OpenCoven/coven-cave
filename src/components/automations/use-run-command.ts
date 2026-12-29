"use client";

import { useEffect, useRef, useState } from "react";
import { useOptionalConfirm, type ConfirmOptions } from "@/components/ui/confirm-dialog";
import { newLifecycleAdoptionKey } from "@/lib/automations/lifecycle";

const RESEND_MS = 1_500;

export type RunCommandHooks = {
  /** Re-read the run: what Coven reports there is the truth, not the reply. */
  onAnswer: () => Promise<void>;
  /** Replaces the app's confirmation dialog where there is none, as in tests. */
  confirmCommand?: (options: ConfirmOptions) => Promise<boolean>;
  resendMs?: number;
};

/**
 * One command about a run: ask first, send under one adoption key, repeat only
 * what is safe to repeat, and keep the keyboard where the person left it.
 */
export function useRunCommand<Result extends { kind: string }>({
  url, question, parse, resendsFor, onAnswer, confirmCommand, resendMs = RESEND_MS,
}: RunCommandHooks & {
  url: string;
  question: ConfirmOptions;
  parse: (value: unknown) => Result | { kind: "unknown" } | { kind: "unavailable" };
  /** How often this answer's request may be repeated by itself. Null: Coven stored the answer, so its key is spent. */
  resendsFor: (result: Result | { kind: "unknown" } | { kind: "unavailable" }) => number | null;
}) {
  type Answer = ReturnType<typeof parse>;
  const confirm = useOptionalConfirm();
  const [sending, setSending] = useState(false);
  const [result, setResult] = useState<Answer | null>(null);
  /** The open request: a key belongs to exactly one body. */
  const open = useRef<{ command: string; adoptionKey: string } | null>(null);
  const busy = useRef(false);
  const button = useRef<HTMLButtonElement | null>(null);
  const note = useRef<HTMLParagraphElement | null>(null);
  const refocus = useRef(false);

  const post = async (body: object): Promise<Answer> => {
    try {
      const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      // Cave itself refused before anything was sent to Coven.
      if (res.status === 403) return { kind: "unavailable" };
      return parse(await res.json().catch(() => null));
    } catch {
      // The request may have reached Coven before the connection failed.
      return { kind: "unknown" };
    }
  };

  const send = async (command: object) => {
    if (busy.current) return;
    busy.current = true;
    try {
      const agreed = confirmCommand ? await confirmCommand(question) : await confirm?.(question);
      if (!agreed) return;
      refocus.current = true;
      setSending(true);
      const text = JSON.stringify(command);
      const adoptionKey = open.current?.command === text ? open.current.adoptionKey : newLifecycleAdoptionKey();
      open.current = { command: text, adoptionKey };
      const body = { ...command, adoptionKey };
      let answer = await post(body);
      const repeated: Record<string, number> = {};
      // Closing the panel doesn't stop this: until Coven takes the request, nothing has happened.
      for (let allowed = resendsFor(answer); allowed !== null; allowed = resendsFor(answer)) {
        repeated[answer.kind] = (repeated[answer.kind] ?? 0) + 1;
        if (repeated[answer.kind] > allowed) break;
        await new Promise((resolve) => setTimeout(resolve, resendMs));
        answer = await post(body);
      }
      if (resendsFor(answer) === null) open.current = null;
      setResult(answer);
      await onAnswer();
    } finally {
      busy.current = false;
      setSending(false);
    }
  };

  useEffect(() => {
    if (sending || !refocus.current) return;
    refocus.current = false;
    const active = document.activeElement;
    // Sending disables the button, which drops focus. Never take it from somewhere the person moved to.
    if (active === null || active === document.body) (button.current ?? note.current)?.focus({ preventScroll: true });
  }, [sending]);

  return { send, sending, result, button, note };
}
