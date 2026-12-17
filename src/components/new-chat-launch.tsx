"use client";

import "@/styles/cave-chat.css";
import "@/styles/new-chat-launch.css";
import "@/styles/empty-workspace.css";

import { useState } from "react";

import { Icon } from "@/lib/icon";
import { FamiliarAvatar } from "@/components/familiar-avatar";
import { NewChatFamiliarCarousel } from "@/components/new-chat-familiar-carousel";
import { IconButton } from "@/components/ui/icon-button";
import type { AgentsNewChatRequest } from "@/lib/agents-new-chat";
import { EmptyState } from "@/components/ui/empty-state";
import { useResolvedFamiliars } from "@/lib/familiar-resolve";
import { relativeTime } from "@/lib/relative-time";
import { formatTimestamp, readDateTimePrefs, useDateTimePrefs } from "@/lib/datetime-format";
import type { Familiar, SessionRow } from "@/lib/types";

/**
 * The new-chat launch surface: a carousel of familiar cards (one press starts
 * a chat with that familiar), or a recent thread to resume. One click into the
 * composer either way, and nobody is chosen until you choose.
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
  const [readOnly, setReadOnly] = useState(false);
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
            // The familiars themselves are the way in (#7075): one press on a
            // card starts a chat with that familiar through the same gated
            // path the chooser used. The switch makes the next chat read-only.
            <>
              <div className="cave-launch__section-head">
                <p className="cave-launch__label" id="cave-launch-familiars">Who is this chat with?</p>
                <button
                  type="button"
                  aria-pressed={readOnly}
                  title="Read-only chats explore and review work without changing it."
                  className="cave-launch__readonly focus-ring"
                  onClick={() => setReadOnly((value) => !value)}
                >
                  <Icon name={readOnly ? "ph:check" : "ph:book-open"} width={14} aria-hidden />
                  Read-only
                </button>
              </div>
              <NewChatFamiliarCarousel
                familiars={resolved}
                sessions={sessions}
                readOnly={readOnly}
                onStart={(familiarId) => onRequestActor(readOnly
                  ? { familiarId, projectRoot: pendingProjectRoot, initialControls: { permissionMode: "read" } }
                  : { familiarId, ...(pendingProjectRoot ? { projectRoot: pendingProjectRoot } : {}) })}
                onFind={() => onRequestActor(readOnly
                  ? { projectRoot: pendingProjectRoot, initialControls: { permissionMode: "read" } }
                  : pendingProjectRoot ? { projectRoot: pendingProjectRoot } : undefined)}
              />
            </>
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
