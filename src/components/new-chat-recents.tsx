"use client";

import { useId } from "react";

import { FamiliarAvatar } from "@/components/familiar-avatar";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { expandedChatTitle } from "@/lib/cave-chat-titles";
import { formatTimestamp, readDateTimePrefs } from "@/lib/datetime-format";
import type { ResolvedFamiliar } from "@/lib/familiar-resolve";
import { requestGlobalSearch } from "@/lib/global-search-request";
import { Icon } from "@/lib/icon";
import { newChatRecents } from "@/lib/new-chat-recents";
import { relativeTime } from "@/lib/relative-time";
import { needsYou, sessionLifecycle, sessionLifecycleLabel, type SessionLifecycle } from "@/lib/session-lifecycle";
import type { SessionRow } from "@/lib/types";

const RECENT_LIMIT = 5;

/** The states worth a word here. A finished or idle chat says nothing. */
function liveState(session: SessionRow): SessionLifecycle | null {
  const lifecycle = sessionLifecycle({ status: session.status, attention: session.attention });
  return lifecycle === "running" || needsYou(lifecycle) ? lifecycle : null;
}

/**
 * "Pick up where you left off": the latest chats, each with its familiar's
 * face, its whole name and its state, and a way on to the rest (#7087).
 */
export function NewChatRecents({
  familiars,
  sessions,
  onResume,
  onArchive,
  onSeeAll,
}: {
  familiars: ResolvedFamiliar[];
  /** The chats a list may show, newest first. */
  sessions: SessionRow[];
  onResume: (sessionId: string) => void;
  onArchive?: (session: SessionRow) => void;
  onSeeAll?: () => void;
}) {
  const idBase = useId();
  const recents = newChatRecents(sessions, RECENT_LIMIT);
  if (recents.length === 0) return null;

  return (
    <section className="cave-launch__section" aria-labelledby={`${idBase}-label`}>
      <div className="cave-launch__section-head">
        <h3 className="cave-launch__label" id={`${idBase}-label`}>Pick up where you left off</h3>
        <span className="cave-launch__more">
          <IconButton
            icon="ph:magnifying-glass"
            size="sm"
            aria-label="Search all chats"
            title="Search all chats"
            onClick={() => requestGlobalSearch("type:chat")}
          />
          {onSeeAll && sessions.length > recents.length ? (
            <Button variant="ghost" size="sm" onClick={onSeeAll}>
              {`See all ${sessions.length} chats`}
            </Button>
          ) : null}
        </span>
      </div>
      <ul className="cave-launch__recents">
        {recents.map(({ session, earlier }) => {
          const familiar = session.familiarId ? familiars.find((f) => f.id === session.familiarId) : undefined;
          // A name cut short from the opening message shows more of it (#7091).
          // Checked again here so a rename since the list loaded wins at once.
          const title = expandedChatTitle(session.title, session.longTitle, session.longTitleFrom) ?? (session.title || "New chat");
          const state = liveState(session);
          const metaId = `${idBase}-${session.id}`;
          const facts = [
            familiar?.display_name,
            relativeTime(session.updated_at),
            earlier ? `${earlier} earlier with this name` : null,
          ].filter(Boolean).join(" · ");
          return (
            <li key={session.id} className="cave-launch__recent reveal-scope">
              <button
                type="button"
                className="cave-launch__recent-open focus-ring"
                aria-label={`Resume ${title}`}
                aria-describedby={metaId}
                title={title}
                onClick={() => onResume(session.id)}
              >
                {familiar ? (
                  <span className="cave-launch__recent-face" aria-hidden>
                    <FamiliarAvatar familiar={familiar} size="md" />
                  </span>
                ) : (
                  <span className="cave-launch__recent-face cave-launch__recent-face--none" aria-hidden>
                    <Icon name="ph:chat-circle-dots" width={14} />
                  </span>
                )}
                <span className="cave-launch__recent-copy">
                  <span className="cave-launch__recent-title">{title}</span>
                  <span
                    id={metaId}
                    className="cave-launch__recent-meta"
                    title={session.updated_at ? formatTimestamp(session.updated_at, readDateTimePrefs()) : undefined}
                  >
                    {state ? (
                      <>
                        <span className="cave-launch__recent-state" data-lifecycle={state}>{sessionLifecycleLabel(state)}</span>
                        {" · "}
                      </>
                    ) : null}
                    {facts}
                  </span>
                </span>
              </button>
              <span className="cave-launch__recent-actions reveal-on-hover">
                <IconButton icon="ph:arrow-up-right" size="sm" aria-label={`Open “${title}”`} title="Open" onClick={() => onResume(session.id)} />
                {onArchive ? (
                  <IconButton icon="ph:archive" size="sm" aria-label={`Archive “${title}”`} title="Archive" onClick={() => onArchive(session)} />
                ) : null}
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
