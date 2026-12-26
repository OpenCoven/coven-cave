"use client";

import { useEffect, useId, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { useAnnouncer } from "@/components/ui/live-region";
import { humanRrule } from "@/lib/automations/human-rrule";
import type { ActivationCommand, WorkflowReview } from "@/lib/flow/workflow-activation";

async function request(id: string, command: ActivationCommand | "review", token?: string): Promise<WorkflowReview> {
  const response = await fetch("/api/flows/automation", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id, command, token }),
  });
  const result = await response.json();
  if (!response.ok || !result?.token) throw new Error(result?.error ?? "Check your connection and refresh.");
  return result;
}

const date = (value: string) => new Date(value).toLocaleString();

export function WorkflowActivation({ id, savedAt, clean, onKeepCopy, onOpenRoutine, onClose }: {
  onKeepCopy: () => void;
  onOpenRoutine: (id: string) => void;
  id: string; savedAt: string; clean: boolean; onClose: () => void;
}) {
  const { announce } = useAnnouncer();
  const [review, setReview] = useState<WorkflowReview>();
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [deactivating, setDeactivating] = useState(false);
  const promptId = useId();
  const [promptOpen, setPromptOpen] = useState(false);
  const sending = useRef(false);

  useEffect(() => {
    let disposed = false;
    request(id, "review").then(value => {
      if (!disposed) setReview(value);
    }).catch(() => {
      if (!disposed) setError("Couldn’t read automation status. Check your connection to Coven and refresh.");
    });
    return () => { disposed = true; };
  }, [attempt, id]);

  async function send(command: ActivationCommand) {
    if (!review || sending.current) return;
    sending.current = true;
    setBusy(true);
    try {
      const next = await request(id, command, review.token);
      setReview(next);
      announce("Automation is " + next.status + ".");
    } catch (reason) {
      setReview(undefined);
      const message = reason instanceof Error ? reason.message : "Refresh to check automation status.";
      setError(message);
      announce(message, "assertive");
    } finally {
      sending.current = false;
      setBusy(false);
      setDeactivating(false);
    }
  }

  const active = review?.status === "active";
  const stale = !clean || savedAt !== review?.updatedAt;
  const proposal = review?.proposal;
  const canActivate = proposal && !review?.problem && !stale && !active;
  const close = () => { if (!sending.current) onClose(); };

  return (
    <Modal open title={deactivating ? "Deactivate automation?" : "Review activation"} onClose={close}
      dismissOnEscape={!busy} dismissOnBackdrop={!busy}
      footerActions={<>
        <Button variant="secondary" disabled={busy} onClick={deactivating ? () => setDeactivating(false) : close}>Cancel</Button>
        {deactivating ? (
          <Button variant="danger" loading={busy} onClick={() => void send("disable")}>Confirm deactivation</Button>
        ) : active ? (
          <Button variant="primary" loading={busy} onClick={() => void send("pause")}>Pause automation</Button>
        ) : canActivate ? (
          <Button variant="primary" loading={busy} onClick={() => void send("activate")}>
            {review.current && review.status === "paused" ? "Resume automation" : review.revision ? "Approve and replace" : "Approve and activate"}
          </Button>
        ) : null}
      </>}>
      <div className="wfb-activation">
        {deactivating ? (
          <p>Coven will permanently stop future runs of {review?.previous?.name}. Runs already in progress may finish. History stays in Routines. To run it again, create a new workflow.</p>
        ) : <>
          {error ? <p role="alert">{error}</p> : !review ? <p role="status">Checking Coven…</p> : <>
            <p role="status"><strong>{review.status === "absent" ? "Not activated" : review.status === "disabled" ? "Deactivated" : review.status === "active" ? "Active" : review.status === "draft" ? "Draft" : "Paused"}</strong>
              {review.revision > 0 && <> · Revision {review.revision} in Routines</>}</p>
            {review.previous && <>
              <section>
                <strong>{review.previous.name}</strong>
                <p>{review.previous.familiarId} · {review.previous.runtime}</p>
                <p>{humanRrule(review.previous.rrule)} · {review.previous.timezone}</p>
                <Button variant="secondary" size="sm" disabled={busy} onClick={() => onOpenRoutine(review.id)}>Open in Routines</Button>
                {!review.current && <>
                  <Button variant="secondary" size="sm" aria-expanded={promptOpen} aria-controls={promptId}
                    onClick={() => setPromptOpen(open => !open)}>Current automation prompt</Button>
                  <p id={promptId} hidden={!promptOpen} className="wfb-activation__prompt">{review.previous.prompt}</p>
                </>}
              </section>
              <p>Last run · {review.last ? review.last.status + " · " + date(review.last.at) : review.last === null ? "No runs yet" : "History unavailable"}</p>
              {active && <p>Next run · {review.health?.nextDueAt ? date(review.health.nextDueAt) : "No time reported"}</p>}
              {review.health?.quarantined || review.health?.consecutiveFailures ? <p role="alert">Coven reported consecutive failures ({review.health.consecutiveFailures}). Check the run history in Routines and repair the runtime before resuming.</p> : null}
            </>}
            {stale && <p role="alert">Only the saved revision can be approved. Save your changes or reopen the latest workflow.</p>}
            {review.status === "disabled" && <Button variant="secondary" size="sm" onClick={onKeepCopy}>Keep a copy</Button>}
            {review.problem && <p role="note">{review.problem}</p>}
            {proposal && (!review.current || !active) && (
              <section>
                <strong>{review.revision && !review.current ? "Proposed replacement" : "Saved workflow"} · {proposal.name}</strong>
                <p>Saved {date(review.updatedAt)}</p>
                <p>{humanRrule(proposal.rrule)} · {proposal.timezone}</p>
                {review.nextSlot && <p>Next scheduled time in your local clock · {date(review.nextSlot)}</p>}
                <p>Intervals count from local midnight. Coven skips missing hours and uses the first repeated hour. Only the latest missed run can catch up.</p>
                <p>{proposal.familiarId} · {proposal.runtime} · {proposal.model || "Runtime default model"}</p>
                <p>{proposal.cwd}</p>
                <p className="wfb-activation__prompt">{proposal.prompt}</p>
                <p>Capability · sessions.launch. No delivery target. Coven keeps run history. No overlapping runs or automatic retries.</p>
                <p>As local owner, you authorize Coven to launch one unattended session per run for up to 10 minutes. The runtime’s existing permissions apply. It may use tools, change files, contact external services or incur charges. No additional permissions are granted.</p>
              </section>
            )}
            {review.revision > 0 && review.status !== "disabled" && (
              <Button size="sm" variant="secondary" disabled={busy} onClick={() => setDeactivating(true)}>Deactivate automation</Button>
            )}
          </>}
          {(review || error) && <Button size="sm" variant="ghost" disabled={busy} onClick={() => {
            setError(""); setReview(undefined); setAttempt(value => value + 1);
          }}>Refresh status</Button>}
        </>}
      </div>
    </Modal>
  );
}
