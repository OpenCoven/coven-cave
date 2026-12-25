"use client";

import { useState } from "react";

import "@/styles/project-first-chat.css";
import { FamiliarAvatar } from "@/components/familiar-avatar";
import { Button } from "@/components/ui/button";
import type { ResolvedFamiliar } from "@/lib/familiar-resolve";
import { Icon } from "@/lib/icon";

/** A familiar that can work here, and whether it may change files. */
export type ChatStarter = { familiar: ResolvedFamiliar; canEdit: boolean };

/** Why a chat can't start yet. `run` fixes it here and returns what went wrong;
 *  without it, the fix is already on the page. */
export type ChatBlock = { reason: string; label?: string; run?: () => Promise<string | null> | void };

/** Past this, the Access tab is the better list. */
const OTHERS_SHOWN = 4;

/** A project with no chats yet: who will work here, what they may do, and one
 *  press to begin. When a chat can't start, the press is the fix (issue 7128). */
export function ProjectFirstChat({
  starters,
  blocked,
  onStart,
  compact = false,
}: {
  /** The familiar New chat would pick comes first. */
  starters: readonly ChatStarter[];
  blocked: ChatBlock | null;
  onStart: (familiarId: string) => void;
  /** One row, for the Overview. */
  compact?: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const lead = blocked ? null : starters[0] ?? null;
  const others = blocked ? [] : starters.slice(1, 1 + OTHERS_SHOWN);

  const fix = async () => {
    setBusy(true);
    setError(null);
    setError((await blocked?.run?.()) ?? null);
    setBusy(false);
  };

  return (
    <section className="cave-first-chat" data-compact={compact || undefined} aria-label="First chat">
      <span className="cave-first-chat__face" aria-hidden>
        {lead ? <FamiliarAvatar familiar={lead.familiar} size={compact ? "md" : "lg"} /> : <Icon name="ph:chats-circle" />}
        {lead ? <span className="cave-first-chat__mark"><Icon name="ph:chat-circle-dots" width={12} /></span> : null}
      </span>
      <div className="cave-first-chat__text">
        <p className="cave-first-chat__title">{lead ? "Start the first chat" : "No chats yet"}</p>
        <p>
          {lead
            ? `${lead.familiar.display_name} can ${lead.canEdit ? "read and change" : "read"} this project’s files.`
            : blocked?.reason}
        </p>
        {error ? <p role="alert" className="cave-first-chat__error">{error}</p> : null}
      </div>
      {lead ? (
        <div className="cave-first-chat__actions">
          <Button variant={compact ? "secondary" : "primary"} size="sm" leadingIcon="ph:chats-circle" onClick={() => onStart(lead.familiar.id)}>
            Chat with {lead.familiar.display_name}
          </Button>
          {others.length > 0 ? (
            <div className="cave-first-chat__others">
              <span aria-hidden>or</span>
              {others.map(({ familiar, canEdit }) => (
                <button
                  key={familiar.id}
                  type="button"
                  className="cave-first-chat__other focus-ring"
                  aria-label={`Chat with ${familiar.display_name} instead${canEdit ? "" : ", read only"}`}
                  title={`Chat with ${familiar.display_name}${canEdit ? "" : " (read only)"}`}
                  onClick={() => onStart(familiar.id)}
                >
                  <FamiliarAvatar familiar={familiar} size="md" />
                </button>
              ))}
            </div>
          ) : null}
        </div>
      ) : blocked?.run ? (
        <div className="cave-first-chat__actions">
          <Button variant={compact ? "secondary" : "primary"} size="sm" loading={busy} onClick={() => void fix()}>
            {blocked.label}
          </Button>
        </div>
      ) : null}
    </section>
  );
}
