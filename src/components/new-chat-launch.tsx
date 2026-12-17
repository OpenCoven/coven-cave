"use client";

import "@/styles/cave-chat.css";
import "@/styles/new-chat-launch.css";
import "@/styles/empty-workspace.css";

import { useEffect, useRef, useState, type KeyboardEvent } from "react";

import { Icon } from "@/lib/icon";
import { FamiliarAvatar } from "@/components/familiar-avatar";
import { NewChatFamiliarCarousel } from "@/components/new-chat-familiar-carousel";
import { NewChatRecents } from "@/components/new-chat-recents";
import type { AgentsNewChatRequest } from "@/lib/agents-new-chat";
import { EmptyState } from "@/components/ui/empty-state";
import { Field } from "@/components/ui/field";
import { TextArea } from "@/components/ui/text-area";
import { filterVisibleChatSessions } from "@/lib/chat-projects";
import { useResolvedFamiliars } from "@/lib/familiar-resolve";
import { useDateTimePrefs } from "@/lib/datetime-format";
import { readComposerDraft, useDraftPersistence } from "@/lib/use-composer-draft";
import type { Familiar, SessionRow } from "@/lib/types";

const LAUNCH_DRAFT_KEY = "cave:new-chat-launch:draft:v1";

/**
 * The new-chat launch surface: a message to write first if you like, a
 * carousel of familiar cards (one press starts a chat with that familiar and
 * brings the message along, unsent), or a recent thread to resume. Nobody is
 * chosen until you choose.
 */
export function NewChatLaunch({
  familiars,
  sessions,
  onPick,
  onRequestActor,
  onResume,
  onArchive,
  onSeeAll,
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
  /** Opens the full chat list. */
  onSeeAll?: () => void;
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
  // The chats every list may show: runs nobody started (journal, enhance,
  // daemon-only) stay out, here and in "Your latest chat" (#7087).
  const chats = filterVisibleChatSessions(sessions, null).filter((session) => !archivedIds.has(session.id));

  const rootRef = useRef<HTMLElement | null>(null);
  const messageRef = useRef<HTMLTextAreaElement | null>(null);
  const [message, setMessage] = useState(() => readComposerDraft(LAUNCH_DRAFT_KEY));
  const { clearNow: clearSavedMessage } = useDraftPersistence(LAUNCH_DRAFT_KEY, message);
  const canWrite = Boolean(onRequestActor) && resolved.length > 0;
  useEffect(() => {
    // Ready to type at once, without taking focus from anything else or
    // raising a touch keyboard nobody asked for.
    if (!canWrite || window.matchMedia?.("(pointer: coarse)").matches) return;
    const active = document.activeElement;
    if (!active || active === document.body) messageRef.current?.focus({ preventScroll: true });
  }, [canWrite]);
  const onMessageKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    // To the cards, not through them: the choice is still yours to make.
    rootRef.current?.querySelector<HTMLButtonElement>('[data-fam-card][tabindex="0"]')?.focus();
  };
  const start = (familiarId?: string) => {
    const request: AgentsNewChatRequest = {
      ...(familiarId ? { familiarId } : {}),
      ...(readOnly || pendingProjectRoot ? { projectRoot: pendingProjectRoot } : {}),
      ...(readOnly ? { initialControls: { permissionMode: "read" as const } } : {}),
      // A draft, never a prompt: it lands in the composer and waits for Send.
      ...(message.trim() ? { initialDraft: message } : {}),
    };
    // The chat owns the words now. They stay in the box in case it can't open.
    clearSavedMessage();
    onRequestActor?.(Object.keys(request).length ? request : undefined);
  };

  return (
    <section ref={rootRef} className="cave-launch" data-empty-workspace aria-label="Start a new chat">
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

        {canWrite ? (
          <Field
            className="cave-launch__message"
            label="What do you need?"
            optional
            description="Press Enter to choose a familiar, or Shift+Enter for a new line. Nothing is sent yet."
          >
            <TextArea
              ref={messageRef}
              rows={2}
              value={message}
              placeholder="Describe the task…"
              onChange={(event) => setMessage(event.target.value)}
              onKeyDown={onMessageKeyDown}
            />
          </Field>
        ) : null}

        <div className="cave-launch__section" aria-label="Familiars">
          {onRequestActor && resolved.length ? (
            // The familiars themselves are the way in (#7075): one press on a
            // card starts a chat with that familiar through the same gated
            // path the chooser used. The switch makes the next chat read-only.
            <>
              <div className="cave-launch__section-head">
                <h3 className="cave-launch__label" id="cave-launch-familiars">Who is this chat with?</h3>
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
                sessions={chats}
                readOnly={readOnly}
                onStart={(familiarId) => start(familiarId)}
                onFind={() => start()}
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

        <NewChatRecents
          familiars={resolved}
          sessions={chats}
          onResume={onResume}
          onArchive={onArchive ? (session) => void archive(session) : undefined}
          onSeeAll={onSeeAll}
        />
      </div>
    </section>
  );
}
