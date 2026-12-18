"use client";

import { Input } from "@opencoven/ui/components/ui/input";
import { StandardSelect } from "@/components/ui/select";
import { DisclosurePanel } from "@/components/ui/disclosure";
import { ChartRoomClaimRecord } from "./chart-room-claim-record";
import { useState, type FormEvent } from "react";
import { Button } from "@opencoven/ui/components/ui/button";
import { useAnnouncer } from "@/components/ui/live-region";
import { publishBoardChanged } from "@/lib/board-cache-events";
import type { TaskClaim } from "@/lib/cave-board-types";
import type { ChartStep } from "./chart-room-model";

export function ChartRoomClaims({ step, refresh, thresholdDays }: { step: ChartStep; thresholdDays?: number; refresh: () => Promise<boolean> }) {
  const { announce } = useAnnouncer();
  const [editing, setEditing] = useState<TaskClaim | "new" | null>(null);
  const [requestId, setRequestId] = useState("");
  const [requestedState, setRequestedState] = useState<TaskClaim["state"]>("claimed");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const existing = editing && editing !== "new" ? editing : null;
  function edit(claim: TaskClaim | "new") {
    setEditing(claim);
    setRequestedState(claim === "new" ? "claimed" : claim.state);
    setRequestId(crypto.randomUUID());
    setMessage("");
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    setBusy(true);
    try {
      const response = await fetch(`/api/board/${encodeURIComponent(step.id)}/claims`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: existing?.id ?? requestId, revision: requestId, expectedRevision: existing?.revision ?? null,
          projectId: step.project, subject: existing?.subject ?? form.get("subject"), state: requestedState,
          source: form.get("source"), observer: form.get("observer") }),
      });
      if (!response.ok) {
        const error = await response.json();
        if (response.status === 409 && await refresh()) setEditing(null);
        throw new Error(error.error || "Evidence could not be recorded.");
      }
      publishBoardChanged();
      const current = await refresh();
      const status = current ? "Evidence recorded." : "Evidence recorded. Refresh the Board to view it.";
      setMessage(status);
      announce(status);
      setEditing(null);
    } catch (err) {
      const text = err instanceof Error ? err.message : "Evidence could not be recorded.";
      setMessage(text);
      announce(text, "assertive");
    } finally { setBusy(false); }
  }
  return <DisclosurePanel className="cr-claim-list" summary={<>Evidence ({step.claims?.length ?? 0})</>}>
    {step.claims?.map(claim => <div key={claim.id}>
      <ChartRoomClaimRecord claim={claim}/>
      {claim.state === "claimed" && <Button disabled={busy} onClick={() => edit(claim)}>Attach evidence</Button>}
      {claim.state === "acknowledged" && (thresholdDays && Date.now() >= Date.parse(claim.observedAt) + thresholdDays * 86_400_000
        ? <Button disabled={busy} onClick={() => edit(claim)}>Record follow-up</Button>
        : <p>{thresholdDays ? `Follow up after ${thresholdDays} days from acknowledgment.` : "Set a project inactivity threshold to schedule follow-up."}</p>)}

    </div>)}
    {!editing && <Button onClick={() => edit("new")}>Record a claim</Button>}
    {editing && <form key={requestId} onSubmit={submit}>
      <label>Claim <Input density="compact" name="subject" required maxLength={256} defaultValue={existing?.subject} readOnly={!!existing}/></label>
      <div>Evidence state <StandardSelect label="Evidence state" value={requestedState} onChange={setRequestedState} options={[
        { value: "claimed", label: "Claimed · reported by a source" },
        { value: "acknowledged", label: "Acknowledged · receipt confirmed" },
        { value: "verified", label: "Verified · primary record inspected" },
      ]}/></div>
      <label>Source record <Input density="compact" name="source" required={requestedState !== "verified"} maxLength={1024}/></label>
      {requestedState === "verified" && <p>Without a source reference, this observation is saved as claimed.</p>}
      <label>Observed by <Input density="compact" name="observer" required maxLength={160}/></label>
      <div><Button type="submit" disabled={busy}>Record evidence</Button>
        <Button type="button" variant="ghost" disabled={busy} onClick={() => setEditing(null)}>Cancel</Button></div>
    </form>}
    {message && <p role="status">{message}</p>}
  </DisclosurePanel>;
}
