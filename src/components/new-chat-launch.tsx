"use client";

import "@/styles/cave-chat.css";
import "@/styles/new-chat-launch.css";
import "@/styles/empty-workspace.css";

import { useState } from "react";

import { Icon } from "@/lib/icon";
import { FamiliarAvatar } from "@/components/familiar-avatar";
import { IconButton } from "@/components/ui/icon-button";
import type { AgentsNewChatRequest } from "@/lib/agents-new-chat";
import { EmptyState } from "@/components/ui/empty-state";
import { useResolvedFamiliars } from "@/lib/familiar-resolve";
import { relativeTime } from "@/lib/relative-time";
import { formatTimestamp, readDateTimePrefs, useDateTimePrefs } from "@/lib/datetime-format";
import type { Familiar, SessionRow } from "@/lib/types";

/**
 * The new-chat launch surface. Replaces the old dead-end ("pick a familiar from
 * the sidebar selector") with an actionable hub: choose who handles the chat
 * from an inline familiar grid, or resume a recent thread — one click into the
 * composer either way.
 */
export function NewChatLaunch({
  familiars,
  sessions,
  onPick,
  onRequestActor,
  onResume,
  onArchive,
  pendingProjectRoot,
}: {
  familiars: Familiar[];
  sessions: SessionRow[];
  onPick: (familiarId: string) => void;
  onRequestActor?: (request?: AgentsNewChatRequest) => void;
  onResume: (sessionId: string) => void;
  /** Archives a recent chat; resolves false when the desktop refused. Without
   *  it the rows offer Open only. */
  onArchive?: (session: SessionRow) => Promise<boolean>;
  pendingProjectRoot?: string | null;
}) {
  useDateTimePrefs(); // subscribe: re-render when the date/time density pref changes
  // Resolve glyphs/avatars/order the same way the rest of the app does so the
  // cards match the switcher (and FamiliarAvatar gets a ResolvedFamiliar).
  const resolved = useResolvedFamiliars(familiars);
  // Archived from here but not yet gone from the poll.
  const [archivedIds, setArchivedIds] = useState<ReadonlySet<string>>(() => new Set());
  const archive = async (session: SessionRow) => {
    if (!onArchive) return;
    setArchivedIds((ids) => new Set(ids).add(session.id));
    if (await onArchive(session)) return;
    setArchivedIds((ids) => {
      const next = new Set(ids);
      next.delete(session.id);
      return next;
    });
  };
  const recents = [...sessions]
    .filter((s) => !s.archived_at && !archivedIds.has(s.id))
    .sort((a, b) => (b.updated_at ?? "").localeCompare(a.updated_at ?? ""))
    .slice(0, 5);
  const famName = (id?: string | null) =>
    id ? resolved.find((f) => f.id === id)?.display_name : undefined;

  return (
    <section className="cave-launch" data-empty-workspace aria-label="Start a new chat">
      <div className="cave-launch__shell">
        <header className="cave-launch__hero">
          <h2 className="cave-launch__title">Start a new chat</h2>
          {pendingProjectRoot ? (
            <p className="cave-launch__project">
              <Icon name="ph:folder" width={14} aria-hidden />
              <span>{pendingProjectRoot}</span>
            </p>
          ) : null}
        </header>

        <div className="cave-launch__section" aria-label="Familiars">
          {onRequestActor && resolved.length ? (
            // One row of two compact choices (#6846): the label says what it
            // does, the hint says how, and the hint folds away when the row is
            // too narrow for both.
            <div className="cave-launch__choices">
              <button
                type="button"
                aria-label="Choose familiar"
                title="Start a conversation."
                className="cave-launch__choice focus-ring"
                onClick={() => onRequestActor(pendingProjectRoot ? { projectRoot: pendingProjectRoot } : undefined)}
              >
                <Icon name="ph:chat-circle-dots" width={16} className="cave-launch__choice-icon" aria-hidden />
                <span className="cave-launch__choice-name">Choose familiar</span>
                <span className="cave-launch__choice-hint">Start a conversation</span>
              </button>
              <button
                type="button"
                aria-label="Start a read-only chat"
                title="Explore or review work with a familiar."
                className="cave-launch__choice focus-ring"
                onClick={() => onRequestActor({ projectRoot: pendingProjectRoot, initialControls: { permissionMode: "read" } })}
              >
                <Icon name="ph:book-open" width={16} className="cave-launch__choice-icon" aria-hidden />
                <span className="cave-launch__choice-name">Read-only chat</span>
                <span className="cave-launch__choice-hint">Explore or review work</span>
              </button>
            </div>
          ) : resolved.length === 0 ? (
            <EmptyState
              compact
              headline="No familiars yet"
              subtitle="Add a familiar in Familiars, then return to start a chat."
            />
          ) : (
            <div className="cave-launch__grid">
              {resolved.map((f) => (
                <button
                  key={f.id}
                  type="button"
                  className="cave-launch__card focus-ring reveal-scope"
                  aria-label={`Start a chat with ${f.display_name}`}
                  onClick={() => onPick(f.id)}
                >
                  <FamiliarAvatar familiar={f} size="md" />
                  <span className="cave-launch__card-copy">
                    <span className="cave-launch__card-name">{f.display_name}</span>
                    {f.harness || f.model ? (
                      <span className="cave-launch__card-meta">
                        {[f.harness, f.model].filter(Boolean).join(" · ")}
                      </span>
                    ) : null}
                  </span>
                  <Icon name="ph:arrow-right-bold" width={13} className="cave-launch__card-go reveal-on-hover" aria-hidden />
                </button>
              ))}
            </div>
          )}
        </div>

        {recents.length > 0 ? (
          <div className="cave-launch__section" aria-label="Recent chats">
            <p className="cave-launch__label">Pick up where you left off</p>
            <ul className="cave-launch__recents">
              {recents.map((s) => {
                const fam = s.familiarId ? resolved.find((f) => f.id === s.familiarId) : undefined;
                const title = s.title || "New chat";
                return (
                  <li key={s.id} className="cave-launch__recent reveal-scope">
                    <button
                      type="button"
                      className="cave-launch__recent-open focus-ring"
                      aria-label={`Resume ${title}`}
                      onClick={() => onResume(s.id)}
                    >
                      {fam ? (
                        <span className="cave-launch__recent-face" aria-hidden>
                          <FamiliarAvatar familiar={fam} size="md" />
                        </span>
                      ) : (
                        <span className="cave-launch__recent-face cave-launch__recent-face--none" aria-hidden>
                          <Icon name="ph:chat-circle-dots" width={14} />
                        </span>
                      )}
                      <span className="cave-launch__recent-copy">
                        <span className="cave-launch__recent-title">{title}</span>
                        <span
                          className="cave-launch__recent-meta"
                          title={s.updated_at ? formatTimestamp(s.updated_at, readDateTimePrefs()) : undefined}
                        >
                          {famName(s.familiarId) ? `${famName(s.familiarId)} · ` : ""}
                          {relativeTime(s.updated_at)}
                        </span>
                      </span>
                    </button>
                    <span className="cave-launch__recent-actions reveal-on-hover">
                      <IconButton icon="ph:arrow-up-right" size="sm" aria-label={`Open “${title}”`} title="Open" onClick={() => onResume(s.id)} />
                      {onArchive ? (
                        <IconButton icon="ph:archive" size="sm" aria-label={`Archive “${title}”`} title="Archive" onClick={() => void archive(s)} />
                      ) : null}
                    </span>
                  </li>
                );
              })}
            </ul>
          </div>
        ) : null}
      </div>
    </section>
  );
}
