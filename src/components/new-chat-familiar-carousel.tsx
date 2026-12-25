"use client";

import { useId, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";

import { FamiliarAvatar } from "@/components/familiar-avatar";
import { IconButton } from "@/components/ui/icon-button";
import type { ResolvedFamiliar } from "@/lib/familiar-resolve";
import { Icon } from "@/lib/icon";
import { relativeTime } from "@/lib/relative-time";
import type { SessionRow } from "@/lib/types";
import { useDragScroll } from "@/lib/use-drag-scroll";
import { useScrollStripEdges } from "@/lib/use-scroll-strip-edges";

/** Past this many familiars a search beats scrolling, so the strip ends with
 *  a card that opens the searchable chooser. */
export const FIND_FAMILIAR_THRESHOLD = 6;

type Props = {
  familiars: ResolvedFamiliar[];
  sessions: SessionRow[];
  readOnly: boolean;
  /** Starts a chat with the familiar, through the gated new-chat path. */
  onStart: (familiarId: string) => void;
  /** Opens the searchable familiar chooser. */
  onFind: () => void;
};

/** When each familiar last chatted, from the session list. */
export function lastChatByFamiliar(sessions: SessionRow[]): Map<string, string> {
  const last = new Map<string, string>();
  for (const session of sessions) {
    if (session.archived_at || !session.familiarId || !session.updated_at) continue;
    const seen = last.get(session.familiarId);
    if (!seen || session.updated_at > seen) last.set(session.familiarId, session.updated_at);
  }
  return last;
}

/**
 * The familiars as a strip of cards: one press starts a chat with that
 * familiar. It shares its edge measurement with the Routines familiar carousel,
 * so arrows and fades appear only when the strip overflows. The strip holds a
 * single tab stop; arrow keys, Home and End move along it. A mouse can drag it:
 * it glides on when thrown and settles on a card.
 */
export function NewChatFamiliarCarousel({ familiars, sessions, readOnly, onStart, onFind }: Props) {
  const listRef = useRef<HTMLUListElement | null>(null);
  const idBase = useId();
  const [activeIndex, setActiveIndex] = useState(0);
  const showFind = familiars.length > FIND_FAMILIAR_THRESHOLD;
  const cardCount = familiars.length + (showFind ? 1 : 0);
  const { atStart, atEnd, measure } = useScrollStripEdges(listRef, [cardCount]);
  const stopGlide = useDragScroll(listRef);
  const lastChat = lastChatByFamiliar(sessions);
  let latestId: string | null = null;
  for (const [id, at] of lastChat) {
    if (familiars.some((familiar) => familiar.id === id) && (!latestId || at > lastChat.get(latestId)!)) latestId = id;
  }
  const tabIndexFor = (index: number) => (index === Math.min(activeIndex, cardCount - 1) ? 0 : -1);

  const scrollBy = (direction: -1 | 1) => {
    const reduced =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    const el = listRef.current;
    stopGlide();
    // A page at a time, keeping a sliver of the last card in view as a guide.
    if (el) el.scrollBy({ left: direction * Math.max(el.clientWidth * 0.85, 160), behavior: reduced ? "auto" : "smooth" });
  };

  const onKeyDown = (event: KeyboardEvent<HTMLUListElement>) => {
    // A held Enter that arrived from the message box must not press a card.
    if (event.key === "Enter" && event.repeat) {
      event.preventDefault();
      return;
    }
    const cards = [...(listRef.current?.querySelectorAll<HTMLButtonElement>("[data-fam-card]") ?? [])];
    const current = cards.indexOf(document.activeElement as HTMLButtonElement);
    if (current < 0) return;
    const next =
      event.key === "ArrowRight" ? Math.min(current + 1, cards.length - 1)
        : event.key === "ArrowLeft" ? Math.max(current - 1, 0)
          : event.key === "Home" ? 0
            : event.key === "End" ? cards.length - 1
              : null;
    if (next === null) return;
    event.preventDefault();
    setActiveIndex(next);
    cards[next]?.focus();
  };

  return (
    <div className="cave-fam-strip">
      <span aria-hidden className="cave-fam-strip__fade cave-fam-strip__fade--start" hidden={atStart} />
      <span aria-hidden className="cave-fam-strip__fade cave-fam-strip__fade--end" hidden={atEnd} />
      <IconButton
        icon="ph:caret-left"
        size="sm"
        className="cave-fam-strip__nav cave-fam-strip__nav--prev"
        aria-label="Scroll familiars left"
        hidden={atStart}
        onClick={() => scrollBy(-1)}
      />
      <IconButton
        icon="ph:caret-right"
        size="sm"
        className="cave-fam-strip__nav cave-fam-strip__nav--next"
        aria-label="Scroll familiars right"
        hidden={atEnd}
        onClick={() => scrollBy(1)}
      />
      <ul ref={listRef} className="cave-fam-strip__scroll" data-draggable={!(atStart && atEnd) || undefined} aria-label="Familiars" onScroll={measure} onKeyDown={onKeyDown}>
        {familiars.map((familiar, index) => {
          const at = lastChat.get(familiar.id);
          const detailId = `${idBase}-${index}`;
          return (
            <li key={familiar.id} className="cave-fam-strip__item">
              <button
                type="button"
                data-fam-card
                className="cave-fam-card focus-ring"
                data-latest={familiar.id === latestId || undefined}
                style={{ ["--familiar-accent" as string]: familiar.color } as CSSProperties}
                tabIndex={tabIndexFor(index)}
                aria-label={`Start a ${readOnly ? "read-only chat" : "chat"} with ${familiar.display_name}`}
                aria-describedby={detailId}
                onFocus={() => setActiveIndex(index)}
                onClick={() => onStart(familiar.id)}
              >
                <span className="cave-fam-card__face" aria-hidden>
                  <FamiliarAvatar familiar={familiar} size="xl" />
                </span>
                <span className="cave-fam-card__name">{familiar.display_name}</span>
                <span id={detailId} className="cave-fam-card__detail">
                  {familiar.role ? <span className="cave-fam-card__role">{familiar.role}</span> : null}
                  <span className="cave-fam-card__meta">
                    {familiar.id === latestId ? "Your latest chat" : at ? `Last chat ${relativeTime(at)}` : "No chats yet"}
                  </span>
                </span>
                <span className="cave-fam-card__go" aria-hidden>
                  {readOnly ? "Explore" : "Start chat"}
                  <Icon name="ph:arrow-right" width={12} />
                </span>
              </button>
            </li>
          );
        })}
        {showFind ? (
          <li className="cave-fam-strip__item">
            <button
              type="button"
              data-fam-card
              className="cave-fam-card cave-fam-card--find focus-ring"
              tabIndex={tabIndexFor(familiars.length)}
              onFocus={() => setActiveIndex(familiars.length)}
              onClick={onFind}
            >
              <span className="cave-fam-card__face" aria-hidden>
                <Icon name="ph:magnifying-glass" width={20} />
              </span>
              <span className="cave-fam-card__name">Find a familiar</span>
              <span className="cave-fam-card__detail">
                <span className="cave-fam-card__meta">Search all {familiars.length}</span>
              </span>
            </button>
          </li>
        ) : null}
      </ul>
    </div>
  );
}
