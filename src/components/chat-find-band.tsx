"use client";

import { useEffect, useRef } from "react";
import { FamiliarIcon } from "@/components/familiar-icon";
import { SearchField } from "@opencoven/ui/components/search-field";
import { Button as CovenButton } from "@opencoven/ui/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { Button } from "@/components/ui/button";
import type { TranscriptHit } from "@/lib/transcript-find";
import type { Familiar } from "@/lib/types";
import { platformizeHint, useKeySymbols } from "@/lib/platform-keys";

/**
 * Find in chat (Chat.dc.html 2a).
 *
 * The design promotes find from an icon in the header action cluster to a band
 * that slides open under the title row: a control row over a scrollable list
 * with access to every hit. The list is the point — a bare "3 / 17" makes you press Next
 * seventeen times to find out which one you wanted, while rows let you read
 * the matches and jump straight to the right one.
 */

export const CHAT_FIND_HIT_WINDOW_SIZE = 40;

function HitText({ hit }: { hit: TranscriptHit }) {
  const before = hit.snippet.slice(0, hit.snippetStart);
  const match = hit.snippet.slice(hit.snippetStart, hit.snippetEnd);
  const after = hit.snippet.slice(hit.snippetEnd);
  return (
    <span className="cave-find-hit__text">
      {hit.ellipsisStart ? <span aria-hidden>…</span> : null}
      {before}
      <mark className="cave-find-hit__mark">{match}</mark>
      {after}
      {hit.ellipsisEnd ? <span aria-hidden>…</span> : null}
    </span>
  );
}

export function ChatFindBand({
  open,
  query,
  hits,
  activeIndex: requestedActiveIndex,
  matchCase,
  wholeWord,
  focusNonce,
  familiar,
  operatorName,
  onQueryChange,
  onToggleMatchCase,
  onToggleWholeWord,
  onSelectHit,
  onNext,
  onPrev,
  onClose,
}: {
  open: boolean;
  query: string;
  hits: TranscriptHit[];
  /** 0-based index into `hits`; rendered 1-based. */
  activeIndex: number;
  matchCase: boolean;
  wholeWord: boolean;
  /** Bumped on every ⌘F so an already-open band refocuses its input. */
  focusNonce: number;
  familiar: Familiar;
  operatorName: string;
  onQueryChange: (value: string) => void;
  onToggleMatchCase: () => void;
  onToggleWholeWord: () => void;
  onSelectHit: (index: number) => void;
  onNext: () => void;
  onPrev: () => void;
  onClose: () => void;
}) {
  const keys = useKeySymbols();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLUListElement | null>(null);
  // Keep global result indexes/counts, but mount only a window around the
  // selected occurrence. Even a query matching every turn stays bounded.
  const activeIndex = Math.max(0, Math.min(requestedActiveIndex, hits.length - 1));
  const windowStart = Math.max(0, Math.min(
    activeIndex - Math.floor(CHAT_FIND_HIT_WINDOW_SIZE / 2),
    hits.length - CHAT_FIND_HIT_WINDOW_SIZE,
  ));
  const windowEnd = Math.min(hits.length, windowStart + CHAT_FIND_HIT_WINDOW_SIZE);
  const visibleHits = hits.slice(windowStart, windowEnd);
  const activeHit = hits[activeIndex];
  const activeHitKey = activeHit ? `${activeHit.turnId}-${activeHit.occurrenceInTurn}` : null;

  useEffect(() => {
    if (!open) return;
    inputRef.current?.focus();
    inputRef.current?.select();
  }, [open, focusNonce]);

  // Move only the results list. Scrolling every ancestor can hide the query beneath the mobile header.
  useEffect(() => {
    if (!open) return;
    const list = listRef.current;
    const row = list?.querySelector<HTMLElement>('[data-active="true"]');
    if (!list || !row) return;
    const bounds = list.getBoundingClientRect();
    const hit = row.getBoundingClientRect();
    if (hit.top < bounds.top) list.scrollTop += hit.top - bounds.top;
    else if (hit.bottom > bounds.bottom) list.scrollTop += hit.bottom - bounds.bottom;
  }, [open, activeIndex, hits.length, activeHitKey]);

  if (!open) return null;

  const trimmed = query.trim();
  const hasQuery = trimmed.length > 0;

  return (
    <div
      className="cave-find-band"
      role="search"
      aria-label="Find in conversation"
      onKeyDown={(e) => {
        // Filters, result rows and paging controls share the same dismissal
        // as the query field. Keep Escape inside this surface so it cannot
        // also close an enclosing Chat drawer.
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          onClose();
        }
      }}
    >
      <div className="cave-find-band__controls">
        <SearchField
          ref={inputRef}
          value={query}
          onChange={(e) => onQueryChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              e.stopPropagation();
              if (e.shiftKey) onPrev();
              else onNext();
              return;
            }
            // Walk the hit list without leaving the input.
            if (e.key === "ArrowDown") {
              e.preventDefault();
              onNext();
              return;
            }
            if (e.key === "ArrowUp") {
              e.preventDefault();
              onPrev();
            }
          }}
          placeholder="Find in chat…"
          aria-label="Find in conversation"
          className="cave-find-band__query"
        />
        <div className="cave-find-band__group" role="group" aria-label="Match options">
          <CovenButton
            type="button"
            density="compact"
            variant={matchCase ? "secondary" : "ghost"}
            aria-pressed={matchCase}
            title="Match case"
            aria-label="Match case"
            onClick={onToggleMatchCase}
          >
            Aa
          </CovenButton>
          <CovenButton
            type="button"
            density="compact"
            variant={wholeWord ? "secondary" : "ghost"}
            aria-pressed={wholeWord}
            title="Whole word"
            aria-label="Whole word"
            onClick={onToggleWholeWord}
          >
            ab|
          </CovenButton>
        </div>
        <div className="cave-find-band__group" role="group" aria-label="Match navigation">
          {/* Tabular so the count does not jitter the controls as it changes. */}
          <span className="cave-find-band__count" aria-live="polite">
            {hits.length > 0 ? `${activeIndex + 1}/${hits.length}` : hasQuery ? "0/0" : ""}
          </span>
          <IconButton
            icon="ph:caret-up"
            size="sm"
            aria-label="Previous match"
            title="Previous match (shift+enter)"
            disabled={hits.length === 0}
            onClick={onPrev}
          />
          <IconButton
            icon="ph:caret-down"
            size="sm"
            aria-label="Next match"
            title="Next match (enter)"
            disabled={hits.length === 0}
            onClick={onNext}
          />
          <IconButton
            icon="ph:x"
            size="sm"
            aria-label="Close find"
            title="Close find (esc)"
            onClick={onClose}
          />
        </div>
      </div>

      {hasQuery ? (
        hits.length > 0 ? (
          <>
            <ul className="cave-find-band__list" ref={listRef} aria-label="Search results">
              {visibleHits.map((hit, offset) => {
                const index = windowStart + offset;
                return (
                  <li
                    key={`${hit.turnId}-${hit.occurrenceInTurn}`}
                    aria-posinset={index + 1}
                    aria-setsize={hits.length}
                  >
                    <CovenButton
                      type="button"
                      variant={index === activeIndex ? "secondary" : "ghost"}
                      density="compact"
                      className="cave-find-hit"
                      data-active={index === activeIndex ? "true" : undefined}
                      aria-current={index === activeIndex ? "true" : undefined}
                      onClick={() => onSelectHit(index)}
                    >
                      <span className="cave-find-hit__who">
                        {/* Non-interactive avatars only: the whole row is already
                            a button, and UserChatAvatar is itself a button that
                            navigates to settings — nesting it would be invalid
                            markup and would steal the row's click. */}
                        {hit.role === "user" ? (
                          <span className="cave-find-hit__initial" aria-hidden>
                            {operatorName.trim().charAt(0).toUpperCase() || "?"}
                          </span>
                        ) : (
                          <FamiliarIcon familiar={familiar} size="sm" />
                        )}
                        <span
                          className="cave-find-hit__name"
                          data-role={hit.role}
                        >
                          {hit.role === "user" ? operatorName : familiar.display_name}
                        </span>
                      </span>
                      <HitText hit={hit} />
                      <span className="cave-find-hit__where">
                        {/* Where in the thread, and which hit inside that turn when
                            the turn holds more than one. */}
                        <span className="cave-find-hit__step">#{hit.turnIndex + 1}</span>
                        {hit.occurrencesInTurn > 1 ? (
                          <span className="cave-find-hit__nth">
                            {hit.occurrenceInTurn}/{hit.occurrencesInTurn}
                          </span>
                        ) : null}
                      </span>
                    </CovenButton>
                  </li>
                );
              })}
            </ul>
            {hits.length > CHAT_FIND_HIT_WINDOW_SIZE ? (
              <div className="flex flex-wrap items-center justify-center gap-2 px-3 py-2" role="group" aria-label="Search result pages">
                <Button
                  variant="ghost"
                  size="xs"
                  className="focus-ring"
                  aria-disabled={windowStart === 0}
                  onClick={() => {
                    if (windowStart > 0) onSelectHit(Math.max(0, activeIndex - CHAT_FIND_HIT_WINDOW_SIZE));
                  }}
                >
                  Earlier matches
                </Button>
                <span className="text-xs text-[var(--text-muted)]">
                  Matches {windowStart + 1}–{windowEnd} of {hits.length}
                </span>
                <Button
                  variant="ghost"
                  size="xs"
                  className="focus-ring"
                  aria-disabled={windowEnd === hits.length}
                  onClick={() => {
                    if (windowEnd < hits.length) onSelectHit(Math.min(hits.length - 1, activeIndex + CHAT_FIND_HIT_WINDOW_SIZE));
                  }}
                >
                  Later matches
                </Button>
              </div>
            ) : null}
          </>
        ) : (
          <div className="cave-find-band__empty" role="status">
            <span className="cave-find-band__empty-title">No matches in this chat</span>
            {/* Only offer to relax a filter that is actually on — suggesting
                "turn off Match case" when it is already off is noise. ⌘K is a
                hint, not a control: the palette is the workspace's own state
                and the shortcut already works from here. */}
            <span className="cave-find-band__empty-hint">
              {matchCase || wholeWord ? (
                <>
                  Try turning off{" "}
                  {matchCase ? (
                    <CovenButton type="button" variant="link" density="compact" onClick={onToggleMatchCase}>
                      Match case
                    </CovenButton>
                  ) : null}
                  {matchCase && wholeWord ? " or " : null}
                  {wholeWord ? (
                    <CovenButton type="button" variant="link" density="compact" onClick={onToggleWholeWord}>
                      Whole word
                    </CovenButton>
                  ) : null}
                  , or search every session with <kbd className="cave-find-band__kbd">{platformizeHint("⌘K", keys)}</kbd>.
                </>
              ) : (
                <>
                  Search every session instead with{" "}
                  <kbd className="cave-find-band__kbd">{platformizeHint("⌘K", keys)}</kbd>.
                </>
              )}
            </span>
          </div>
        )
      ) : null}
    </div>
  );
}
