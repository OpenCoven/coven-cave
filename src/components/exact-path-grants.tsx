"use client";

import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { SettingsGroup } from "@/components/ui/settings-group";
import { useAnnouncer } from "@/components/ui/live-region";
import type { SessionRow } from "@/lib/types";
import type { PathGrantSnapshot } from "@/lib/runtime-path-grants";

/** The human chooses one persisted conversation; no familiar-wide grant. */
export function ExactPathGrants({ familiarId, sessions = [] }: { familiarId: string; sessions?: SessionRow[] }) {
  const conversationListId = useId();
  const [sessionId, setSessionId] = useState("");
  const [snapshot, setSnapshot] = useState<PathGrantSnapshot | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const { announce } = useAnnouncer();
  if (familiarId !== "charm") return null;
  const request = async (enabled?: boolean) => {
    const selected = sessionId.trim();
    setBusy(true); setError("");
    try {
      const response = enabled === undefined
        ? await fetch(`/api/runtime-path-grants?targetFamiliarId=charm&sessionId=${encodeURIComponent(selected)}`, { cache: "no-store" })
        : await fetch("/api/runtime-path-grants", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ targetFamiliarId: "charm", sessionId: selected, enabled, expectedRevision: snapshot?.revision }) });
      const data = await response.json();
      if (!response.ok || !data.ok) throw new Error(data.error || "Runtime path access is unavailable.");
      setSnapshot(data.grant);
      announce(enabled === undefined ? "Conversation access loaded." : enabled ? "X account file access saved for this conversation." : "X account file access revoked. The active run was stopped if present.");
    } catch (cause) {
      setSnapshot(null);
      setError(cause instanceof Error ? cause.message : "Runtime path access is unavailable.");
    } finally { setBusy(false); }
  };
  return <SettingsGroup label="X account files" description="Exact paths for one Charm conversation. Saving or revoking access stops its active run.">
    <div className="space-y-3 px-4 py-3 text-[length:var(--text-sm)] text-[var(--text-secondary)]">
      <p>Read and write ~/.xurl, ~/.xurl.migrating and ~/.xurl.migrating.bak. Read ~/.twurlrc. The home folder is not granted.</p>
      <p className="text-[var(--text-muted)]">Use a local Codex runtime that supports exact paths. Conflicting managed or sandbox settings refuse the turn. Saving access does not authenticate an account or permit posting.</p>
      <label className="block space-y-1">
        <span>Charm conversation ID</span>
        <input list={conversationListId} className="ui-input focus-ring w-full" value={sessionId} disabled={busy} onChange={event => { setSessionId(event.target.value); setSnapshot(null); }} placeholder="Conversation ID" />
      </label>
      <datalist id={conversationListId}>{sessions.filter(session => session.familiarId === "charm" && session.hasLocalConversation).map(session => <option key={session.id} value={session.conversation_id ?? session.id}>{session.title}</option>)}</datalist>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" disabled={busy || !sessionId.trim()} onClick={() => void request()}>Review access</Button>
        {snapshot ? <Button size="sm" disabled={busy} onClick={() => void request(!snapshot.paths.length)}>{snapshot.paths.length ? "Revoke file access" : "Grant file access"}</Button> : null}
      </div>
      {snapshot ? <p role="status">{snapshot.paths.length ? "Granted for this conversation. The next turn checks runtime enforcement." : "No X account file access for this conversation."}</p> : null}
      {error ? <p role="alert" className="text-[var(--color-danger)]">{error}</p> : null}
    </div>
  </SettingsGroup>;
}
