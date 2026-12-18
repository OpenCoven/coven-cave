"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { Familiar, SessionRow } from "@/lib/types";
import type { Card, CardStatus } from "@/lib/cave-board-types";
import { visibleStatusSections } from "@/lib/board-sections";
import { scheduleLabel, scheduleUrgency } from "@/lib/board-schedule";
import { useDateTimePrefs } from "@/lib/datetime-format";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { Icon } from "@/lib/icon";
import { FamiliarAvatar } from "@/components/familiar-avatar";
import { LifecycleBadge } from "@/components/ui/lifecycle-badge";
import { Popover, PopoverBody, PopoverItem, PopoverLabel } from "@/components/ui/popover";
import { Tabs, type TabItem } from "@/components/ui/tabs";
import { useSurfaceHistory } from "@/lib/use-surface-history";
import { useResolvedFamiliars, type ResolvedFamiliar } from "@/lib/familiar-resolve";

// Order mirrors BoardKanban's COLUMNS so users get a consistent left-to-
// right reading on desktop translating to top-to-bottom on phone.
const SECTIONS: { id: CardStatus; label: string }[] = [
  { id: "backlog", label: "Backlog" },
  { id: "inbox", label: "Inbox" },
  { id: "running", label: "Running" },
  { id: "review", label: "Review" },
  { id: "blocked", label: "Blocked" },
  { id: "done", label: "Done" },
];

type FilterValue = "all" | CardStatus;

type Props = {
  cards: Card[];
  familiars: Familiar[];
  sessions: SessionRow[];
  selectedCardId: string | null;
  onSelect: (id: string) => void;
  onMoveStatus: (id: string, status: CardStatus) => void;
  onClearDone?: (cards: Card[]) => void;
  onNewCard: (status: CardStatus) => void;
  onOpenTaskChat: (id: string) => Promise<void>;
  chatLinkingId?: string | null;
  /** Statuses the toolbar Filter excludes: no section and no tab (#6561). */
  hiddenStatuses?: ReadonlySet<CardStatus>;
};

/**
 * Mobile-first card list grouped by status. Replaces both the kanban
 * grid and the table on phone-class viewports — both of those hard-set
 * 560px+ widths that overflow a 360px screen. Each card opens the
 * inspector on tap and exposes a `⋯` menu for status changes (a drag
 * UX is unreliable on touch when the drop target is off-screen). The
 * status filter chip row at the top scrolls horizontally.
 */
export function BoardCardStack({
  cards,
  familiars,
  sessions,
  selectedCardId,
  onSelect,
  onMoveStatus,
  onNewCard,
  onClearDone,
  onOpenTaskChat,
  chatLinkingId,
  hiddenStatuses,
}: Props) {
  const {
    value: selectedFilter,
    select: selectFilter,
  } = useSurfaceHistory<FilterValue>({ id: "board:stack-filter", initial: "all", coalesceMs: 700 });
  const visibleSections = useMemo(
    () => visibleStatusSections(SECTIONS, hiddenStatuses),
    [hiddenStatuses],
  );
  // A tab the toolbar Filter has since excluded shows All rather than nothing.
  const filter: FilterValue =
    selectedFilter !== "all" && hiddenStatuses?.has(selectedFilter) ? "all" : selectedFilter;
  // Resolve familiars ONCE (5 hook subscriptions) and use O(1) lookups per row —
  // replaces the per-row linear familiar/session scans + per-row resolution.
  const resolvedFamiliars = useResolvedFamiliars(familiars, { includeArchived: true });
  const familiarById = useMemo(() => new Map(resolvedFamiliars.map((f) => [f.id, f])), [resolvedFamiliars]);
  const sessionById = useMemo(() => new Map(sessions.map((sess) => [sess.id, sess])), [sessions]);
  // Resolved after mount so schedule-urgency colors stay hydration-safe.
  const [todayMs, setTodayMs] = useState<number | null>(null);
  useEffect(() => setTodayMs(Date.now()), []);
  // Re-render card dates when the date-format preference changes.
  useDateTimePrefs();

  const counts = useMemo(() => {
    const acc: Record<CardStatus, number> = {
      backlog: 0, inbox: 0, running: 0, review: 0, blocked: 0, done: 0,
    };
    for (const c of cards) acc[c.status] += 1;
    return acc;
  }, [cards]);

  const filterTabs = useMemo<TabItem<FilterValue>[]>(
    () => [
      { id: "all", label: "All", count: cards.length },
      ...visibleSections.map((s) => ({ id: s.id, label: s.label, count: counts[s.id] })),
    ],
    [cards.length, counts, visibleSections],
  );

  const sections = useMemo(() => {
    const grouped = new Map<CardStatus, Card[]>();
    for (const s of SECTIONS) grouped.set(s.id, []);
    for (const c of cards) grouped.get(c.status)?.push(c);
    return visibleSections
      .filter((s) => filter === "all" || filter === s.id)
      .map((s) => ({ ...s, cards: grouped.get(s.id) ?? [] }));
  }, [cards, filter, visibleSections]);

  return (
    <div className="board-card-stack">
      {/* Status filter tabs — Vercel-style underline tabs. Horizontally
          scrollable so 7 tabs ("All" + 6 statuses) fit on a 360px screen
          without wrapping. */}
      <Tabs<FilterValue>
        className="board-card-stack__filters"
        ariaLabel="Filter by status"
        value={filter}
        onChange={selectFilter}
        items={filterTabs}
      />

      {sections.map(({ id, label, cards: sectionCards }) => (
        <section key={id} className="board-card-stack__section">
          <header className="board-card-stack__section-header">
            <span className="board-card-stack__section-label">{label}</span>
            <span className="board-card-stack__section-count">{sectionCards.length}</span>
            {id === "done" && onClearDone && (
              <IconButton icon="ph:trash" aria-label="Clear done tasks" title="Clear done tasks"
                disabled={sectionCards.length === 0} onClick={() => onClearDone(sectionCards)} />
            )}
            <button
              type="button"
              className="board-card-stack__section-add"
              onClick={() => onNewCard(id)}
              aria-label={`New ${label} task`}
              title={`New ${label} task`}
            >
              <Icon name="ph:plus" width={12} />
            </button>
          </header>
          {sectionCards.length === 0 ? (
            <div className="board-card-stack__empty">No tasks.</div>
          ) : (
            <ul className="board-card-stack__list">
              {sectionCards.map((card) => (
                <BoardCardStackRow
                  key={card.id}
                  card={card}
                  familiarById={familiarById}
                  sessionById={sessionById}
                  isSelected={card.id === selectedCardId}
                  onSelect={() => onSelect(card.id)}
                  onMoveStatus={(status) => onMoveStatus(card.id, status)}
                  todayMs={todayMs}
                  onOpenTaskChat={onOpenTaskChat}
                  chatLinking={chatLinkingId === card.id}
                />
              ))}
            </ul>
          )}
        </section>
      ))}
    </div>
  );
}

function BoardCardStackRow({
  card,
  familiarById,
  sessionById,
  isSelected,
  onSelect,
  onMoveStatus,
  todayMs,
  onOpenTaskChat,
  chatLinking,
}: {
  card: Card;
  familiarById: Map<string, ResolvedFamiliar>;
  sessionById: Map<string, SessionRow>;
  isSelected: boolean;
  todayMs: number | null;
  onSelect: () => void;
  onMoveStatus: (status: CardStatus) => void;
  onOpenTaskChat: (id: string) => Promise<void>;
  chatLinking: boolean;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuButtonRef = useRef<HTMLButtonElement | null>(null);

  const resolvedFamiliar = card.familiarId ? familiarById.get(card.familiarId) ?? null : null;
  const session = card.sessionId ? sessionById.get(card.sessionId) ?? null : null;
  const schedule = scheduleLabel(card.startDate, card.endDate);
  const urgency = scheduleUrgency(card.endDate, card.status, todayMs);

  return (
    <li
      className={`board-card-stack__row board-card-stack__row--priority-${card.priority}${
        isSelected ? " board-card-stack__row--selected" : ""
      }`}
    >
      {/* role=button (not a real <button>) so the card body can hold flow
          content — title/notes/footer — and real, focusable action buttons as
          descendants, mirroring the accessible KanbanCard idiom. */}
      <div
        data-card-id={card.id}
        className="board-card-stack__row-main"
        role="button"
        tabIndex={0}
        onClick={onSelect}
        onKeyDown={(e) => {
          if (e.target !== e.currentTarget) return;
          if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onSelect(); }
        }}
      >
        <div className="board-card-stack__row-top">
          <span className={`board-card-stack__priority-pill board-card-stack__priority-pill--${card.priority}`}>
            {card.priority}
          </span>
          <LifecycleBadge lifecycle={card.lifecycle} needsHuman={card.needsHuman} />
          {!card.projectId && !card.cwd && (
            <span
              className="board-card-stack__row-no-project"
              title="No project set — pick one in the card's Project field so task work opens in the right place"
            >
              No project
            </span>
          )}
        </div>
        <div className="board-card-stack__row-title">{card.title}</div>
        {card.notes ? (
          <p className="board-card-stack__row-notes">{card.notes}</p>
        ) : null}
        <div className="board-card-stack__row-footer">
          <span className="board-card-stack__row-familiar">
            <span className="board-card-stack__row-familiar-avatar">
              {resolvedFamiliar ? (
                <FamiliarAvatar familiar={resolvedFamiliar} size="sm" />
              ) : (
                <Icon name="ph:user" width={10} />
              )}
            </span>
            <span className="board-card-stack__row-familiar-name">
              {resolvedFamiliar?.display_name ?? "Unassigned"}
            </span>
          </span>
          {(card.attachments?.length ?? 0) > 0 && (
            <span
              className="board-card-stack__row-attachments"
              title={`${card.attachments!.length} attachment${card.attachments!.length === 1 ? "" : "s"}`}
            >
              <Icon name="ph:paperclip" width={11} />
              {card.attachments!.length}
            </span>
          )}
          {schedule ? (
            <span
              className={`board-card-stack__row-schedule${
                urgency === "overdue"
                  ? " board-card-stack__row-schedule--overdue"
                  : urgency === "due-soon"
                  ? " board-card-stack__row-schedule--due-soon"
                  : ""
              }`}
              title={
                urgency === "overdue"
                  ? `Overdue \u2014 was due ${schedule}`
                  : urgency === "due-soon"
                  ? `Due soon \u2014 ${schedule}`
                  : `Scheduled ${schedule}`
              }
            >
              <Icon name={urgency === "overdue" ? "ph:warning-circle" : "ph:calendar-blank"} width={11} />
              {schedule}
            </span>
          ) : null}
          {session ? (
            <Button
              type="button"
              size="xs"
              variant="ghost"
              leadingIcon="ph:arrow-square-out"
              className="ms-auto"
              aria-label={`Open linked session for ${card.title}`}
              disabled={chatLinking}
              onClick={(e) => {
                e.stopPropagation();
                if (!chatLinking) void onOpenTaskChat(card.id);
              }}
            >
              {chatLinking ? "Opening…" : "Open"}
            </Button>
          ) : (
            <Button
              type="button"
              size="xs"
              variant="ghost"
              leadingIcon="ph:chat-circle-dots"
              className="ms-auto"
              disabled={chatLinking}
              title="Start work"
              aria-label={`Start work for ${card.title}`}
              onClick={(e) => {
                e.stopPropagation();
                if (!chatLinking) void onOpenTaskChat(card.id);
              }}
            >
              {chatLinking ? "Starting…" : "Start"}
            </Button>
          )}
        </div>
      </div>
      <button
        ref={menuButtonRef}
        type="button"
        className="board-card-stack__row-menu-trigger"
        onClick={() => setMenuOpen((v) => !v)}
        aria-expanded={menuOpen}
        aria-haspopup="menu"
        aria-label="Move task"
        title="Move task"
      >
        <Icon name="ph:dots-three-vertical" width={14} />
      </button>
      <Popover
        open={menuOpen}
        onOpenChange={setMenuOpen}
        anchorRef={menuButtonRef}
        placement="bottom-end"
        minWidth={180}
        ariaLabel="Move card to section"
      >
        <PopoverBody>
          <PopoverLabel>Move to</PopoverLabel>
          {SECTIONS.map((s) => (
            <PopoverItem
              key={s.id}
              active={s.id === card.status}
              disabled={s.id === card.status}
              onSelect={() => {
                setMenuOpen(false);
                if (s.id !== card.status) onMoveStatus(s.id);
              }}
            >
              {s.label}
            </PopoverItem>
          ))}
        </PopoverBody>
      </Popover>
    </li>
  );
}
