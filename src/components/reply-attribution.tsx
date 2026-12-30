"use client";

import "@/styles/reply-attribution.css";
import { useEffect, useRef, useState } from "react";
import { useAnnouncer } from "@/components/ui/live-region";
import { TextArea } from "@/components/ui/text-area";
import { Button } from "@/components/ui/button";
import { AUTHOR_CHECK_FAILED, AUTHOR_OLDER_THAN_RECORDS, AUTHOR_TEXT_DIFFERS, AUTHOR_UNCONFIRMED, authorConfirmed } from "@/lib/reply-authorship";
import type { ReplyCheck } from "@/lib/server/reply-attribution";

export async function describeReply(result: ReplyCheck & { textDigest?: string }, text: string) {
  if (result.label === "unverified_historical_text") return AUTHOR_OLDER_THAN_RECORDS;
  if (!("speaker" in result) || typeof result.speaker !== "string" || !result.speaker.trim()) return AUTHOR_UNCONFIRMED;
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  const hex = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, "0")).join("");
  if (hex !== result.textDigest) return AUTHOR_TEXT_DIFFERS;
  const run = result.runCompleted === true ? " · the run that wrote it finished" : "";
  switch (result.label) {
    case "direct_quotation": return "Verified quotation from " + result.speaker + run;
    case "attributed_summary": return "Verified summary from " + result.speaker + run;
    case "isolated_session_output": return "Verified isolated session output from " + result.speaker + run;
    case "represented_role": return typeof result.role === "string" && result.role.trim()
      ? result.speaker + " speaking as " + result.role + run : AUTHOR_UNCONFIRMED;
    default: return AUTHOR_UNCONFIRMED;
  }
}

type Proposal = { id: string; prompt: string };
type Props = { sessionId: string; turnId: string; text: string };
/** `asked` counts presses of the reply's More menu item. Each one checks again. */
type ViewProps = Props & { asked?: number };

export function ReplyAttribution({ sessionId, turnId, text, asked = 0 }: ViewProps) {
  const { announce } = useAnnouncer();
  const [check, setCheck] = useState<(Props & { description: string; citation?: string; pending?: Proposal }) | null>(null);
  const [sending, setSending] = useState(false);
  const inFlight = useRef(false);
  /** Counts checks and sends: an answer that something newer passed is dropped. */
  const latest = useRef(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const url = "/api/chat/conversation/" + encodeURIComponent(sessionId) +
    "/attribution?turnId=" + encodeURIComponent(turnId);
  const current = check?.sessionId === sessionId && check.turnId === turnId && check.text === text ? check : null;
  async function inspect() {
    const mine = ++latest.current;
    setCheck({ sessionId, turnId, text, description: "" });
    let description = AUTHOR_CHECK_FAILED;
    let citation: string | undefined;
    let pending: Proposal | undefined;
    try {
      const response = await fetch(url, { cache: "no-store" });
      if (response.ok) {
        const result = await response.json();
        description = await describeReply(result, text);
        if (authorConfirmed(description) && ["direct_quotation", "represented_role"].includes(result.label)
            && result.canContinue === true && typeof result.citation === "string") citation = result.citation;
        if (citation && typeof result.pending?.id === "string" && typeof result.pending.prompt === "string") {
          pending = result.pending;
        }
      }
    } catch { /* No answer: the check failed, which says nothing about the author. */ }
    if (mine === latest.current) setCheck({ sessionId, turnId, text, description, citation, pending });
  }
  useEffect(() => {
    // A message on its way keeps this view: asking again must not free its form.
    if (!asked || inFlight.current) return;
    rootRef.current?.scrollIntoView({ block: "nearest" });
    void inspect();
    // The press is the request; a later change of text offers the button again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [asked]);
  async function send(prompt: string, decision?: "approve" | "decline") {
    if (inFlight.current || !current?.citation || !prompt.trim()) return;
    inFlight.current = true;
    latest.current += 1;
    setSending(true);
    let description = "Delivery unknown. Check the conversation before sending again.";
    try {
      const response = await fetch(url, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(decision ? { decision, requestId: current.pending?.id, citation: current.citation }
          : { prompt, citation: current.citation }),
      });
      const result = await response.json();
      if (response.ok && result.delivery === "delivered") description = "Sent to the cited conversation.";
      if (response.ok && result.delivery === "declined") description = "Request declined. Nothing sent.";
      if (response.status === 202 && result.delivery === "awaiting_desktop") description = "Waiting for desktop confirmation.";
      if (response.status === 409 && result.delivery === "unavailable") {
        description = "Continuation unavailable. No new conversation started.";
      }
    } catch { /* An interrupted request may have reached the daemon. */ }
    setCheck({ sessionId, turnId, text, description });
    announce(description);
    setSending(false);
    inFlight.current = false;
  }
  return (
    <div ref={rootRef} className="cave-reply-source">
      <Button size="xs" variant="ghost" loading={current?.description === ""} disabled={sending} onClick={inspect}>
        {current ? "Check again" : "Check who wrote this"}
      </Button>
      <span role="status">{current?.description}</span>
      {current?.pending && (
        <section aria-label="Mobile continuation request">
          <p>Review this request before sending it to the cited conversation.</p>
          <pre className="whitespace-pre-wrap break-words">{current.pending.prompt}</pre>
          <div className="cave-reply-source__actions">
            <Button size="sm" disabled={sending} onClick={() => send(current.pending!.prompt, "approve")}>Approve and send</Button>
            <Button size="sm" variant="ghost" disabled={sending} onClick={() => send(current.pending!.prompt, "decline")}>Decline</Button>
          </div>
        </section>
      )}
      {current?.citation && !current.pending && (
        <form key={current.citation} onSubmit={event => {
          event.preventDefault();
          void send(String(new FormData(event.currentTarget).get("prompt") ?? ""));
        }}>
          <label>Reply to the cited conversation<TextArea name="prompt" required maxLength={65536} disabled={sending} /></label>
          <Button type="submit" size="sm" loading={sending}>Continue conversation</Button>
        </form>
      )}
    </div>
  );
}
