"use client";

import { Input } from "@opencoven/ui/components/ui/input";
import { Textarea } from "@opencoven/ui/components/ui/textarea";
import { DisclosurePanel } from "@/components/ui/disclosure";
import { ChartRoomHandoffReference } from "./chart-room-handoff-reference";
import { useRef, useState, type FormEvent } from "react";
import { Button } from "@opencoven/ui/components/ui/button";
import { useAnnouncer } from "@/components/ui/live-region";
import { copyText } from "@/lib/clipboard";
import { publishBoardChanged } from "@/lib/board-cache-events";
import type { ChartStep } from "./chart-room-model";

export function ChartRoomHandoff({ step, refresh }: { step: ChartStep; refresh: () => Promise<boolean> }) {
  const { announce } = useAnnouncer();
  const requestId = useRef("");
  const [manualCopyId, setManualCopyId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  async function prepare(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    requestId.current ||= crypto.randomUUID();
    setBusy(true);
    try {
      const response = await fetch(`/api/board/${encodeURIComponent(step.id)}/handoff`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: requestId.current, projectId: step.project, sender: form.get("sender"),
          recipient: form.get("recipient"), instruction: form.get("instruction") }),
      });
      if (!response.ok) {
        if (response.status === 409) await refresh();
        throw new Error((await response.json()).error || "Handoff could not be prepared.");
      }
      publishBoardChanged();
      const current = await refresh();
      const message = current ? "Handoff prepared." : "Handoff prepared. Refresh the Board to view it.";
      setStatus(message);
      announce(message);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Handoff could not be prepared.";
      setStatus(message);
      announce(message, "assertive");
    } finally { setBusy(false); }
  }
  const handoff = step.handoff;
  const packet = handoff ? [
    `Task: ${step.title} (${step.id})`,
    `From: ${handoff.sender}`, `To: ${handoff.recipient}`,
    `Requested action: ${handoff.instruction}`, `Handoff ID: ${handoff.id}`,
    `Receipt marker: ${handoff.marker ?? "No marker recorded"}`,
    `Prepared: ${handoff.preparedAt}`,
    handoff.marker ? "Please acknowledge receipt with the handoff ID and receipt marker. Record your decision separately." :
      "Please reference the handoff ID in your reply.",
  ].join("\n") : "";
  return <DisclosurePanel className="cr-claim-list" key={handoff?.id ?? "prepare"} defaultOpen={Boolean(handoff)} summary={handoff ? "Handoff · Prepared, unsent" : "Prepare a handoff"}>
    {handoff ? <div><strong>{handoff.instruction}</strong><p>Next move: {handoff.sender} sends to {handoff.recipient}.</p>
      <ChartRoomHandoffReference handoff={handoff} taskId={step.id}/>
      <Button variant="outline" density="compact" type="button" onClick={async () => {
        const copied = await copyText(packet);
        setManualCopyId(copied ? null : handoff.id);
        const message = copied ? "Handoff copied for relay. Delivery is still pending." : "Copy failed. Select and copy the relay text below.";
        setStatus(message);
        announce(message, copied ? "polite" : "assertive");
      }}>Copy handoff for relay</Button>
      {manualCopyId === handoff.id && <label>Relay text
        <Textarea readOnly rows={7} value={packet} onFocus={event => event.currentTarget.select()} />
      </label>}</div> :
      <form onSubmit={prepare}>
        <label>Sender <Input density="compact" name="sender" defaultValue={step.owner ?? ""} maxLength={160} required /></label>
        <label>Recipient <Input density="compact" name="recipient" maxLength={160} required /></label>
        <label>Requested action <Input density="compact" name="instruction" maxLength={1024} required /></label>
        <Button type="submit" disabled={busy}>Save preparation</Button>
      </form>}
    {status && <p role="status">{status}</p>}
  </DisclosurePanel>;
}
