"use client";

import { useId, useState } from "react";
import { Button } from "@opencoven/ui/components/ui/button";
import { Modal } from "@/components/ui/modal";

type Props = {
  sessionId: string;
  destinations: readonly { id: string; name: string }[];
  project: { id: string; name: string };
  initialBrief: string;
  onClose: () => void;
  onDelivered?: () => void;
};

export function DirectChatHandoffDialog({ sessionId, destinations, project, initialBrief, onClose, onDelivered }: Props) {
  const [familiarId, setFamiliarId] = useState("");
  const [brief, setBrief] = useState(initialBrief);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [receipt, setReceipt] = useState<{ sessionId: string; turnId: string }>();
  const formId = useId();
  const canDeliver = Boolean(familiarId && brief.trim() && brief.length <= 32_000);
  const close = () => { if (!busy) onClose(); };

  async function deliver() {
    if (!canDeliver || busy || receipt) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/client/v1/admin/direct-chat-handoff", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ sourceSessionId: sessionId, familiarId, projectId: project.id, brief }),
      });
      const payload = await response.json();
      if (!response.ok) {
        setError(typeof payload?.error === "string" ? payload.error : "Cave could not approve this handoff in this client.");
        return;
      }
      if (typeof payload?.sessionId !== "string" || typeof payload?.turnId !== "string") {
        throw new Error("Missing receipt");
      }
      setReceipt({ sessionId: payload.sessionId, turnId: payload.turnId });
      onDelivered?.();
    } catch {
      setError("Delivery could not be confirmed. Retry with the same brief and destination.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open
      ariaLabel="Review familiar handoff"
      onClose={close}
      dismissOnBackdrop={!busy}
      dismissOnEscape={!busy}
      footerActions={(
        <>
          <Button type="button" variant="secondary" disabled={busy} onClick={close}>{receipt ? "Close" : "Cancel"}</Button>
          {!receipt && <Button type="submit" form={formId} disabled={busy || !canDeliver}>{busy ? "Delivering…" : "Approve and deliver"}</Button>}
        </>
      )}
    >
      {receipt ? (
        <div role="status">
          <p>Brief saved and verified in the destination conversation. No familiar run was started.</p>
          <p>Conversation: <code>{receipt.sessionId}</code></p>
          <p>Message: <code>{receipt.turnId}</code></p>
        </div>
      ) : (
        <form id={formId} onSubmit={(event) => { event.preventDefault(); void deliver(); }}>
          <p>Project: <strong>{project.name}</strong>. Cave will check the destination familiar’s access before saving.</p>
          <label>
            Destination familiar
            <select value={familiarId} onChange={(event) => setFamiliarId(event.target.value)} disabled={busy} required>
              <option value="" disabled>Choose a familiar</option>
              {destinations.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
            </select>
          </label>
          <label>
            Exact brief to deliver
            <textarea rows={12} value={brief} onChange={(event) => setBrief(event.target.value)} disabled={busy} required />
          </label>
          {brief.length > 32_000 && <p role="status">Shorten the brief to 32,000 characters or fewer.</p>}
          {error && <p role="alert">{error}</p>}
        </form>
      )}
    </Modal>
  );
}
