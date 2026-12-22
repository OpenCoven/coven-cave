"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { Familiar, SessionRow } from "@/lib/types";
import type { Card, CardStatus, CardPriority } from "@/lib/cave-board-types";
import { scheduleLabel, scheduleUrgency } from "@/lib/board-schedule";
import { smoothScrollBehavior } from "@/lib/use-prefers-reduced-motion";
import { useDateTimePrefs } from "@/lib/datetime-format";
import type { CaveProject } from "@/lib/cave-projects";
import { NO_PROJECT_KEY, boardProjectKey, boardProjectLabel, compareBoardProjectSections, visibleStatusSections } from "@/lib/board-sections";
import { ProjectAvatar } from "@/components/project-avatar";
import { LifecycleBadge } from "@/components/ui/lifecycle-badge";
import { IconButton } from "@/components/ui/icon-button";
import { Icon } from "@/lib/icon";
import type { GroupBy } from "@/components/board-table";
import { FamiliarAvatar } from "@/components/familiar-avatar";
import { useResolvedFamiliars, type ResolvedFamiliar } from "@/lib/familiar-resolve";
import { useAnnouncer } from "@/components/ui/live-region";
import { Popover } from "@/components/ui/popover";
import { type WipLimits, wipState } from "@/lib/board-wip";
import { sessionStatusTone, sessionStatusWord } from "@/lib/session-status";

/** `hint` says what the column is for (its tooltip); `empty` is what an empty
 *  column says, which must never read as if something were in it. */
const COLUMNS: { id: CardStatus; label: string; hint: string; empty: string }[] = [
  { id: "backlog",  label: "Backlog",  hint: "Ideas and work not ready to dispatch.", empty: "No ideas parked here." },
  { id: "inbox",    label: "Inbox",    hint: "Ready for a familiar to pick up.", empty: "Nothing waiting to be picked up." },
  { id: "running",  label: "Running",  hint: "In use by a familiar right now.", empty: "No familiar is working on a task." },
  { id: "review",   label: "Review",   hint: "Needs human or maintainer review.", empty: "Nothing to review." },
  { id: "blocked",  label: "Blocked",  hint: "Waiting, failed, cancelled, or needs help.", empty: "Nothing is blocked." },
  { id: "done",     label: "Done",     hint: "Completed work.", empty: "No finished tasks yet." },
];

const PRIORITIES: { id: CardPriority; label: string }[] = [
  { id: "urgent", label: "Urgent" },
  { id: "high",   label: "High" },
  { id: "medium", label: "Medium" },
  { id: "low",    label: "Low" },
];

type Props = {
  cards: Card[];
  familiars: Familiar[];
  projects: CaveProject[];
  sessions: SessionRow[];
  groupBy: GroupBy;
  selectedCardId: string | null;
  onSelect: (id: string) => void;
  onMoveStatus: (id: string, status: CardStatus) => void;
  /** Bulk-select mode: cards become checkboxes instead of openers. */
  selectMode?: boolean;
  isSelected?: (id: string) => boolean;
  onToggleSelect?: (id: string) => void;
  onClearDone?: (cards: Card[]) => void;
  onNewCard: (status: CardStatus) => void;
  /** Per-status WIP limits + setter. Shown/edited in status-grouping mode,
      where a column's count is the unambiguous total for that status. */
  wipLimits?: WipLimits;
  onSetWipLimit?: (status: CardStatus, limit: number | null) => void;
  /** Inline quick-add: create a card from just a title in the given column
      (status), scoped to the swimlane it was added under (familiar/project). */
  onQuickAdd?: (
    status: CardStatus,
    title: string,
    lane: { familiarId?: string | null; projectId?: string | null },
  ) => Promise<void> | void;
  onJumpToSession?: (sessionId: string, familiarId: string | null) => void;
  onOpenTaskChat?: (id: string) => Promise<void>;
  chatLinkingId?: string | null;
  /** Card that just completed — plays the one-shot reward flare (celebrations
      on; reduced-motion collapses it in CSS). Cleared by the owner. */
  rewardCardId?: string | null;
  /** Statuses the toolbar Filter excludes: their columns are not drawn at all,
      in any swimlane, and keyboard moves skip them (#6561). */
  hiddenStatuses?: ReadonlySet<CardStatus>;
};

function getGroups(cards: Card[], by: GroupBy, familiars: Familiar[], projects: CaveProject[]): { key: string; label: string; cards: Card[] }[] {
  // Status grouping is the single full-height board (status → columns).
  if (by === "status") return [{ key: "all", label: "", cards }];
  // familiar / project grouping → one swimlane per group.
  const map = new Map<string, Card[]>();
  for (const c of cards) {
    const key = by === "familiar" ? (c.familiarId ?? "__unassigned__") : boardProjectKey(c);
    if (!map.has(key)) map.set(key, []);
    map.get(key)!.push(c);
  }
  const entries = [...map.entries()].map(([key, grpCards]) => ({
    key,
    label: by === "familiar"
      ? (key === "__unassigned__" ? "Unassigned" : (familiars.find((f) => f.id === key)?.display_name ?? key))
      : boardProjectLabel(key, projects),
    cards: grpCards,
  }));
  if (by === "project") {
    // Named projects alphabetically; the "No project" lane always last.
    entries.sort(compareBoardProjectSections);
  }
  return entries;
}

// The column-count badge. In status mode it doubles as a WIP-limit control:
// click to set/clear a limit; the badge shows "count/limit" and turns danger
// when the column is over its limit.
function WipBadge({
  status,
  count,
  limit,
  onSet,
}: {
  status: CardStatus;
  count: number;
  limit: number | undefined;
  onSet: (status: CardStatus, limit: number | null) => void;
}) {
  const anchorRef = useRef<HTMLButtonElement | null>(null);
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(limit != null ? String(limit) : "");
  useEffect(() => { setDraft(limit != null ? String(limit) : ""); }, [limit, open]);
  const state = wipState(count, limit);
  const commit = () => {
    const n = parseInt(draft, 10);
    onSet(status, Number.isFinite(n) && n > 0 ? n : null);
    setOpen(false);
  };
  return (
    <>
      <button
        ref={anchorRef}
        type="button"
        onClick={() => setOpen((o) => !o)}
        className={`board-kanban-column-count board-kanban-column-count--btn${
          state === "over" ? " board-kanban-column-count--over" : state === "ok" ? " board-kanban-column-count--wip" : ""
        }`}
        title={limit != null ? `${count} of ${limit} — WIP limit (click to change)` : `${count} — set a WIP limit`}
        aria-label={limit != null ? `${count} of ${limit}, WIP limit. Edit limit.` : `${count} cards. Set a WIP limit.`}
      >
        {limit != null ? `${count}/${limit}` : count}
      </button>
      <Popover open={open} onOpenChange={setOpen} anchorRef={anchorRef} placement="bottom-end" minWidth={150} ariaLabel={`WIP limit for ${status}`}>
        <form
          className="board-wip-form"
          onSubmit={(e) => { e.preventDefault(); commit(); }}
        >
          <label className="board-wip-label">WIP limit</label>
          <input
            type="number"
            min={1}
            autoFocus
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); setOpen(false); } }}
            placeholder="None"
            className="board-wip-input"
            aria-label="Maximum cards"
          />
          <div className="board-wip-actions">
            <button type="submit" className="board-wip-set">Set</button>
            {limit != null && (
              <button type="button" className="board-wip-clear" onClick={() => { onSet(status, null); setOpen(false); }}>
                Clear
              </button>
            )}
          </div>
        </form>
      </Popover>
    </>
  );
}

export function BoardKanban({ cards, familiars, projects, sessions, groupBy, selectedCardId, onSelect, onMoveStatus, selectMode = false, isSelected, onToggleSelect, onNewCard, onClearDone, wipLimits, onSetWipLimit, onQuickAdd, onJumpToSession, onOpenTaskChat, chatLinkingId, rewardCardId, hiddenStatuses }: Props) {
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<CardStatus | null>(null);
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(new Set());
  const [grabbedCardId, setGrabbedCardId] = useState<string | null>(null);
  // Inline quick-add: which column's composer is open (`${laneKey}:${colId}`)
  // and its draft text.
  const [composerKey, setComposerKey] = useState<string | null>(null);
  const [composerText, setComposerText] = useState("");
  // Resolved after mount so schedule-urgency colors never trip a hydration
  // mismatch (the server has no "now").
  const [todayMs, setTodayMs] = useState<number | null>(null);
  useEffect(() => setTodayMs(Date.now()), []);
  // Re-render card dates when the date-format preference changes.
  useDateTimePrefs();
  const { announce } = useAnnouncer();
  const draggingIdRef = useRef<string | null>(null);
  const railRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  // Scopes the grab-and-move keydown handling to this board (the listener is
  // on window; without containment a grab session captured Space/Escape/Arrows
  // app-wide, even with focus in the sidebar or another surface).
  const rootRef = useRef<HTMLDivElement | null>(null);

  const visibleColumns = useMemo(
    () => visibleStatusSections(COLUMNS, hiddenStatuses),
    [hiddenStatuses],
  );
  const columnIndex = useCallback(
    (id: string) => visibleColumns.findIndex((c) => c.id === id),
    [visibleColumns],
  );

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const target = document.activeElement as HTMLElement | null;
      const inBoard = Boolean(target && rootRef.current?.contains(target));
      // A grab is a focus-coupled mode: if focus leaves the board (Tab to the
      // sidebar, a dialog opens), release it and let the key act normally
      // instead of consuming Space/Escape/Arrows app-wide.
      if (grabbedCardId && !inBoard) {
        const card = cards.find((c) => c.id === grabbedCardId);
        setGrabbedCardId(null);
        announce(card ? `Cancelled moving '${card.title}'.` : "Cancelled.");
        return;
      }
      if (!inBoard) return;
      const focusedCardId = target?.dataset?.cardId ?? null;

      // Toggle grab on Space.
      if (e.key === " ") {
        if (grabbedCardId) {
          // DROP. Find target column from the focused element.
          const dropTargetStatus =
            (target?.closest("[data-kanban-column]") as HTMLElement | null)
              ?.dataset?.kanbanColumn as CardStatus | undefined;
          const card = cards.find((c) => c.id === grabbedCardId);
          if (card && dropTargetStatus && card.status !== dropTargetStatus) {
            // The final "Moved …" announcement comes from BoardView's
            // moveCardToStatus so every view (kanban/table/stack/inspector)
            // announces identically and drops never announce twice.
            onMoveStatus(grabbedCardId, dropTargetStatus);
            // The card re-renders under its new column; without this, focus
            // falls to <body> and the keyboard user is lost.
            const movedId = grabbedCardId;
            window.setTimeout(() => {
              document.querySelector<HTMLElement>(`[data-card-id="${movedId}"]`)?.focus();
            }, 0);
          } else if (card) {
            announce("Drop cancelled — same column.");
          }
          setGrabbedCardId(null);
          e.preventDefault();
          return;
        }
        // GRAB.
        if (focusedCardId) {
          const card = cards.find((c) => c.id === focusedCardId);
          if (!card) return;
          setGrabbedCardId(focusedCardId);
          announce(
            `Picked up '${card.title}'. Use arrow keys to move; Space to drop; Escape to cancel.`,
          );
          e.preventDefault();
        }
        return;
      }

      // Escape cancels.
      if (e.key === "Escape" && grabbedCardId) {
        const card = cards.find((c) => c.id === grabbedCardId);
        setGrabbedCardId(null);
        announce(card ? `Cancelled moving '${card.title}'.` : "Cancelled.");
        e.preventDefault();
        return;
      }

      // Column nav while grabbed.
      if (
        (e.key === "ArrowLeft" || e.key === "ArrowRight") &&
        grabbedCardId
      ) {
        const card = cards.find((c) => c.id === grabbedCardId);
        if (!card) return;
        // Read tentative current column from focus, NOT card.status, because
        // card.status does not mutate during the grab session — we walk
        // columns by where focus currently is.
        const currentColEl =
          (target?.closest("[data-kanban-column]") as HTMLElement | null) ??
          null;
        const currentStatus =
          (currentColEl?.dataset?.kanbanColumn as CardStatus | undefined) ??
          card.status;
        const currentIdx = columnIndex(currentStatus);
        if (currentIdx < 0) return;
        const delta = e.key === "ArrowRight" ? 1 : -1;
        const nextIdx = Math.max(
          0,
          Math.min(visibleColumns.length - 1, currentIdx + delta),
        );
        if (nextIdx === currentIdx) {
          e.preventDefault();
          return;
        }
        const nextCol = visibleColumns[nextIdx];
        const colEl = document.querySelector<HTMLElement>(
          `[data-kanban-column="${nextCol.id}"]`,
        );
        const firstCard = colEl?.querySelector<HTMLElement>("[data-card-id]");
        (firstCard ?? colEl)?.focus();
        announce(`Moving '${card.title}' over ${nextCol.label}.`);
        e.preventDefault();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [grabbedCardId, cards, columnIndex, visibleColumns, onMoveStatus, announce]);

  const groups = useMemo(() => getGroups(cards, groupBy, familiars, projects), [cards, groupBy, familiars, projects]);
  // O(1) per-card lookups — replaces familiars.find()/sessions.find() inside every KanbanCard.
  // Resolution (overrides/images/glyphs — 5 hook subscriptions) runs ONCE here,
  // not once per card: same pattern as board-table's resolvedByIdMap.
  const resolvedFamiliars = useResolvedFamiliars(familiars, { includeArchived: true });
  const familiarById = useMemo(() => new Map(resolvedFamiliars.map((f) => [f.id, f])), [resolvedFamiliars]);
  const sessionById = useMemo(() => new Map(sessions.map((s) => [s.id, s])), [sessions]);

  const grouped = (gc: Card[]) => {
    const m = new Map<CardStatus, Card[]>();
    for (const col of COLUMNS) m.set(col.id, []);
    for (const c of gc) m.get(c.status)?.push(c);
    return m;
  };

  const handleDragStart = (e: React.DragEvent, id: string) => {
    draggingIdRef.current = id; setDraggingId(id);
    try { e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", id); } catch {}
  };
  const handleDragEnd = () => { draggingIdRef.current = null; setDraggingId(null); setDropTarget(null); };
  const handleDragEnter = (e: React.DragEvent, s: CardStatus) => { e.preventDefault(); if (dropTarget !== s) setDropTarget(s); };
  const handleDragOver = (e: React.DragEvent, s: CardStatus) => { e.preventDefault(); e.dataTransfer.dropEffect = "move"; if (dropTarget !== s) setDropTarget(s); };
  const handleDragLeave = (e: React.DragEvent, s: CardStatus) => {
    const rel = e.relatedTarget as Node | null;
    if (rel && (e.currentTarget as Node).contains(rel)) return;
    if (dropTarget === s) setDropTarget(null);
  };
  const handleDrop = (e: React.DragEvent, s: CardStatus) => {
    e.preventDefault(); e.stopPropagation();
    const id = e.dataTransfer.getData("text/plain") || draggingIdRef.current || draggingId;
    draggingIdRef.current = null; setDraggingId(null); setDropTarget(null);
    if (!id) return;
    const card = cards.find((c) => c.id === id);
    if (!card || card.status === s) return;
    onMoveStatus(id, s);
  };

  const scroll = (key: string, dir: -1 | 1) => {
    const rail = railRefs.current.get(key);
    if (!rail) return;
    rail.scrollBy({ left: Math.max(rail.clientWidth * 0.72, 280) * dir, behavior: smoothScrollBehavior() });
  };

  // Click-and-drag horizontal scroll ("grabber") for the rail.
  // Activates only when the pointer goes down on empty rail space — never on a
  // card, a button, the column list, or any interactive control. Cards keep
  // their HTML5 drag behavior; the column scroll containers keep wheel/scroll.
  const handleRailPointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (e.button !== 0 || e.pointerType === "touch") return;
      const target = e.target as HTMLElement | null;
      if (!target) return;
      if (
        target.closest(
          '[data-card-id], button, a, input, textarea, select, [contenteditable="true"], [role="button"], .board-kanban-list',
        )
      ) {
        return;
      }
      const rail = e.currentTarget;
      const startX = e.clientX;
      const startLeft = rail.scrollLeft;
      let moved = false;
      rail.classList.add("board-kanban-rail-wrap--grabbing");
      try {
        rail.setPointerCapture(e.pointerId);
      } catch {
        /* setPointerCapture can throw in jsdom; harmless. */
      }
      const onMove = (ev: PointerEvent) => {
        const dx = ev.clientX - startX;
        if (!moved && Math.abs(dx) > 3) moved = true;
        rail.scrollLeft = startLeft - dx;
      };
      const onUp = (ev: PointerEvent) => {
        rail.classList.remove("board-kanban-rail-wrap--grabbing");
        rail.removeEventListener("pointermove", onMove);
        rail.removeEventListener("pointerup", onUp);
        rail.removeEventListener("pointercancel", onUp);
        try {
          rail.releasePointerCapture(ev.pointerId);
        } catch {
          /* harmless */
        }
        // Swallow the upcoming click if we actually scrolled, so columns
        // don't toggle behind us.
        if (moved) {
          const swallow = (cev: MouseEvent) => {
            cev.stopPropagation();
            cev.preventDefault();
          };
          rail.addEventListener("click", swallow, { capture: true, once: true });
        }
      };
      rail.addEventListener("pointermove", onMove);
      rail.addEventListener("pointerup", onUp);
      rail.addEventListener("pointercancel", onUp);
    },
    [],
  );

  // ── Touch / pen finger-drag (Pointer Events) ───────────────────────────────
  // HTML5 drag is mouse-only, so touch/pen get a long-press → drag → drop path.
  // A 350ms long-press disambiguates a drag from a list scroll; we don't capture
  // the pointer or preventDefault until it fires, so normal scrolling is intact.
  const [touchDragId, setTouchDragId] = useState<string | null>(null);
  const [ghost, setGhost] = useState<{ x: number; y: number; title: string } | null>(null);
  const dropTargetRef = useRef<CardStatus | null>(null);
  const setDrop = useCallback((s: CardStatus | null) => { dropTargetRef.current = s; setDropTarget(s); }, []);

  const handleCardPointerDown = useCallback((e: React.PointerEvent, card: Card) => {
    if (e.pointerType === "mouse") return;                       // mouse keeps native HTML5 DnD
    if ((e.target as HTMLElement).closest("button")) return;     // never on the card's action buttons
    const pointerId = e.pointerId;
    const node = e.currentTarget as HTMLElement;
    const startX = e.clientX;
    const startY = e.clientY;
    let active = false;
    let raf = 0;

    const cleanup = () => {
      clearTimeout(longPress);
      if (raf) cancelAnimationFrame(raf);
      try { node.releasePointerCapture(pointerId); } catch { /* harmless */ }
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
    };

    const onMove = (ev: PointerEvent) => {
      if (!active) {
        // Movement before the long-press fires means the user is scrolling/tapping.
        if (Math.hypot(ev.clientX - startX, ev.clientY - startY) > 8) cleanup();
        return;
      }
      ev.preventDefault();
      const x = ev.clientX, y = ev.clientY;
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        setGhost((g) => (g ? { ...g, x, y } : g));
        const el = document.elementFromPoint(x, y) as HTMLElement | null;
        const col = (el?.closest("[data-kanban-column]") as HTMLElement | null)?.dataset?.kanbanColumn as CardStatus | undefined;
        setDrop(col ?? null);
        const rail = node.closest(".board-kanban-rail-wrap, .board-swimlane-rail") as HTMLElement | null;
        if (rail) {
          const r = rail.getBoundingClientRect();
          if (x > r.right - 48) rail.scrollLeft += 14;
          else if (x < r.left + 48) rail.scrollLeft -= 14;
        }
      });
    };

    const onUp = () => {
      const wasActive = active;
      const target = dropTargetRef.current;
      cleanup();
      if (!wasActive) return;
      setTouchDragId(null);
      setGhost(null);
      if (target && card.status !== target) {
        onMoveStatus(card.id, target); // BoardView announces the move
      } else {
        announce("Drop cancelled.");
      }
      setDrop(null);
    };

    const longPress = window.setTimeout(() => {
      active = true;
      try { node.setPointerCapture(pointerId); } catch { /* harmless */ }
      setTouchDragId(card.id);
      setGhost({ x: startX, y: startY, title: card.title });
      announce(`Picked up '${card.title}'. Drag over a column and release to drop.`);
    }, 350);

    window.addEventListener("pointermove", onMove, { passive: false });
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  }, [announce, onMoveStatus, setDrop]);

  const toggleGroup = (key: string) =>
    setCollapsedGroups((prev) => { const n = new Set(prev); if (n.has(key)) n.delete(key); else n.add(key); return n; });

  return (
    <div ref={rootRef} className="flex min-h-0 flex-1 flex-col overflow-y-auto">
      {groups.map(({ key, label, cards: gc }) => {
        const isCollapsed = collapsedGroups.has(key);
        const grpGrouped = grouped(gc);
        // Project lanes lead with the project's identity tile (image/monogram);
        // the "No project" lane and familiar/status grouping stay text-only.
        const laneProject =
          groupBy === "project" && key !== NO_PROJECT_KEY
            ? projects.find((p) => p.id === key)
            : undefined;
        const isStatusGroup = groupBy === "status"; // single-group, full-height
        const isMultiSwimlane = !isStatusGroup;
        return (
          <div key={key} className={isMultiSwimlane ? "board-swimlane" : ""} style={isMultiSwimlane ? {} : { display: "flex", flexDirection: "column", flex: 1, minHeight: 0 }}>
            {/* Status grouping is the whole board, so it has nothing to fold. */}
            {isMultiSwimlane && (
              <div className="board-swimlane-header">
                <button data-disclosure-trigger="verb"
                  type="button"
                  className="board-swimlane-toggle focus-ring"
                  onClick={() => toggleGroup(key)}
                  aria-expanded={!isCollapsed}
                >

                  {laneProject ? (
                    <ProjectAvatar
                      name={laneProject.name}
                      root={laneProject.root}
                      color={laneProject.color}
                      size="sm"
                    />
                  ) : null}
                  {label}
                  <span className="board-swimlane-badge">{gc.length}</span>
                </button>
                <div className="board-swimlane-scroll-group">
                  <button
                    type="button"
                    className="board-swimlane-scroll-btn"
                    aria-label="Scroll lane left"
                    onClick={(e) => { e.stopPropagation(); scroll(key, -1); }}
                  >
                    <Icon name="ph:arrow-left-bold" width={10} />
                  </button>
                  <button
                    type="button"
                    className="board-swimlane-scroll-btn"
                    aria-label="Scroll lane right"
                    onClick={(e) => { e.stopPropagation(); scroll(key, 1); }}
                  >
                    <Icon name="ph:arrow-right-bold" width={10} />
                  </button>
                </div>
              </div>
            )}
            {!isCollapsed && (
              <div
                className={isMultiSwimlane ? "board-swimlane-rail" : "board-kanban-rail-wrap"}
                style={isMultiSwimlane ? {} : { flex: 1, minHeight: 0 }}
                ref={(el) => { if (el) railRefs.current.set(key, el); }}
                onPointerDown={handleRailPointerDown}>
                <div className="board-kanban-rail" style={isMultiSwimlane ? { height: 320 } : { height: "100%" }}>
                  {visibleColumns.map((col) => {
                    const rows = grpGrouped.get(col.id) ?? [];
                    const isDrop = dropTarget === col.id;
                    // WIP limits only apply in status mode, where rows.length is
                    // the total for that status (not a per-swimlane slice).
                    const wipEnabled = groupBy === "status" && !!onSetWipLimit;
                    const wipLimit = wipEnabled ? wipLimits?.[col.id] : undefined;
                    const wipOver = wipLimit != null && rows.length > wipLimit;
                    return (
                      <div key={col.id}
                        data-kanban-column={col.id}
                        tabIndex={-1}
                        onDragEnter={(e) => handleDragEnter(e, col.id)}
                        onDragOver={(e) => handleDragOver(e, col.id)}
                        onDragLeave={(e) => handleDragLeave(e, col.id)}
                        onDrop={(e) => handleDrop(e, col.id)}
                        className={`board-kanban-column${isDrop ? " board-kanban-column--drop" : ""}${wipOver ? " board-kanban-column--wip-over" : ""}`}>
                        <div className="board-kanban-column-header">
                          <span className={`board-kanban-column-dot board-kanban-column-dot--${col.id}`} aria-hidden />
                          <span className="board-kanban-column-label" title={col.hint}>{col.label}</span>
                          {wipEnabled ? (
                            <WipBadge status={col.id} count={rows.length} limit={wipLimit} onSet={onSetWipLimit!} />
                          ) : (
                            <span className="board-kanban-column-count">{rows.length}</span>
                          )}
                          {col.id === "done" && onClearDone && (
                            <IconButton icon="ph:trash" aria-label="Clear done tasks" title="Clear done tasks"
                              disabled={rows.length === 0} onClick={() => onClearDone(rows)} />
                          )}
                          <button
                            type="button"
                            onClick={() => onNewCard(col.id)}
                            title={`Add to ${col.label}`}
                            className="board-kanban-column-add"
                            aria-label={`Add to ${col.label}`}
                          >
                            <Icon name="ph:plus-bold" width={10} />
                          </button>
                        </div>
                        <ul className="board-kanban-list">
                          {rows.length === 0 && (
                            <li className={`board-kanban-empty${isDrop ? " board-kanban-empty--drop" : ""}`}>
                              {isDrop ? (
                                <>
                                  <Icon name="ph:arrow-down-bold" width={14} />
                                  <span>Drop here</span>
                                </>
                              ) : (
                                <span>{col.empty}</span>
                              )}
                            </li>
                          )}
                          {rows.map((card) => (
                            <KanbanCard key={card.id} card={card} familiarById={familiarById} sessionById={sessionById} todayMs={todayMs}
                              isDragging={draggingId === card.id || touchDragId === card.id}
                              isSelected={selectMode ? !!isSelected?.(card.id) : selectedCardId === card.id}
                              isGrabbed={grabbedCardId === card.id || touchDragId === card.id}
                              selectMode={selectMode}
                              onSelect={() => (selectMode ? onToggleSelect?.(card.id) : onSelect(card.id))}
                              onDragStart={(e) => handleDragStart(e, card.id)}
                              onDragEnd={handleDragEnd}
                              onPointerDownTouch={(e) => handleCardPointerDown(e, card)}
                              onJumpToSession={onJumpToSession}
                              onOpenTaskChat={onOpenTaskChat}
                              chatLinking={chatLinkingId === card.id}
                              hasReward={rewardCardId === card.id}
                              inStatusColumn={groupBy === "status"} />
                          ))}
                          {onQuickAdd && !selectMode && (
                            <li className="board-kanban-quickadd">
                              {composerKey === `${key}:${col.id}` ? (
                                <form
                                  className="board-kanban-quickadd-form"
                                  onSubmit={(e) => {
                                    e.preventDefault();
                                    const title = composerText.trim();
                                    if (!title) return;
                                    const lane =
                                      groupBy === "familiar"
                                        ? { familiarId: key === "__unassigned__" ? null : key }
                                        : groupBy === "project"
                                        ? { projectId: key === NO_PROJECT_KEY ? null : key }
                                        : {};
                                    void onQuickAdd(col.id, title, lane);
                                    setComposerText("");
                                  }}
                                >
                                  <textarea
                                    autoFocus
                                    rows={2}
                                    value={composerText}
                                    onChange={(e) => setComposerText(e.target.value)}
                                    onKeyDown={(e) => {
                                      if (e.key === "Enter" && !e.shiftKey) {
                                        e.preventDefault();
                                        e.currentTarget.form?.requestSubmit();
                                      } else if (e.key === "Escape") {
                                        e.preventDefault();
                                        setComposerKey(null);
                                        setComposerText("");
                                      }
                                    }}
                                    onBlur={() => { if (!composerText.trim()) setComposerKey(null); }}
                                    placeholder={`Add to ${col.label}…`}
                                    aria-label={`New task in ${col.label}`}
                                    className="board-kanban-quickadd-input"
                                  />
                                  <div className="board-kanban-quickadd-actions">
                                    <button type="submit" className="board-kanban-quickadd-add" disabled={!composerText.trim()}>
                                      Add
                                    </button>
                                    <button
                                      type="button"
                                      className="board-kanban-quickadd-cancel"
                                      onMouseDown={(e) => e.preventDefault()}
                                      onClick={() => { setComposerKey(null); setComposerText(""); }}
                                    >
                                      Cancel
                                    </button>
                                  </div>
                                </form>
                              ) : (
                                <button
                                  type="button"
                                  className="board-kanban-quickadd-trigger focus-ring"
                                  onClick={() => { setComposerKey(`${key}:${col.id}`); setComposerText(""); }}
                                >
                                  <Icon name="ph:plus" width={11} />
                                  Add task
                                </button>
                              )}
                            </li>
                          )}
                        </ul>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        );
      })}
      {/* Portaled like the task drawer (#537): .board-shell is a size query
          container, whose layout containment would otherwise trap this
          fixed-position clone inside the pane (wrong origin + clipped by the
          shell's overflow:hidden). Ghost coords are viewport-based. */}
      {ghost &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            className="board-kanban-touch-ghost"
            style={{ left: ghost.x, top: ghost.y }}
            aria-hidden
          >
            {ghost.title}
          </div>,
          document.body,
        )}
    </div>
  );
}

function KanbanCard({ card, familiarById, sessionById, todayMs, isDragging, isSelected, isGrabbed, selectMode = false, onSelect, onDragStart, onDragEnd, onPointerDownTouch, onJumpToSession, onOpenTaskChat, chatLinking = false, hasReward = false, inStatusColumn = false }: {
  card: Card; familiarById: Map<string, ResolvedFamiliar>; sessionById: Map<string, SessionRow>; todayMs: number | null;
  isDragging: boolean; isSelected: boolean; isGrabbed: boolean; selectMode?: boolean;
  onSelect: () => void; onDragStart: (e: React.DragEvent) => void; onDragEnd: () => void;
  onPointerDownTouch?: (e: React.PointerEvent) => void;
  onJumpToSession?: (sessionId: string, familiarId: string | null) => void;
  onOpenTaskChat?: (id: string) => Promise<void>;
  chatLinking?: boolean;
  /** One-shot completion flare (see BoardKanban.rewardCardId). */
  hasReward?: boolean;
  /** True when the card sits in a column named after its status (groupBy
   *  "status") — a lifecycle badge that merely restates the column is noise. */
  inStatusColumn?: boolean;
}) {
  const draggedRef = useRef(false);
  const resolvedFamiliar = card.familiarId ? familiarById.get(card.familiarId) ?? null : null;
  const session = card.sessionId ? sessionById.get(card.sessionId) ?? null : null;
  // Fallback rather than a non-null assertion: an unexpected priority value
  // must not crash the whole board render.
  const pri = PRIORITIES.find((p) => p.id === card.priority) ?? { id: card.priority, label: card.priority };
  const statusLabel = COLUMNS.find((c) => c.id === card.status)?.label ?? card.status;
  const schedule = scheduleLabel(card.startDate, card.endDate);
  const urgency = scheduleUrgency(card.endDate, card.status, todayMs);
  const attachmentCount = card.attachments?.length ?? 0;
  const hasChips = !!schedule || !!card.cwd || card.links.length > 0 || card.labels.length > 0 || attachmentCount > 0 || !!session;
  // A lifecycle badge that just restates the column it sits in ("queued" in
  // Backlog, "running" in Running…) is chip noise; only divergent states —
  // dispatched, failed-vs-cancelled in Blocked, needs-human — earn the badge.
  const lifecycleRedundant =
    inStatusColumn &&
    !card.needsHuman &&
    (((card.status === "backlog" || card.status === "inbox") && card.lifecycle === "queued") ||
      (card.status === "running" && card.lifecycle === "running") ||
      (card.status === "review" && card.lifecycle === "review") ||
      (card.status === "done" && card.lifecycle === "completed"));
  // A card with neither a project nor a cwd can't root its task work — new
  // sessions are refused and linked sessions can't inherit a project. Nudge.
  const missingProject = !card.projectId && !card.cwd;
  // The metadata chips below are visual-only (title-attribute spans); fold the
  // same state into the card's accessible name so AT users hear it.
  const ariaMeta = [
    schedule
      ? urgency === "overdue"
        ? `overdue, was due ${schedule}`
        : urgency === "due-soon"
        ? `due soon, ${schedule}`
        : `scheduled ${schedule}`
      : null,
    session ? "linked work session" : null,
    missingProject ? "no project set" : null,
    attachmentCount > 0 ? `${attachmentCount} attachment${attachmentCount === 1 ? "" : "s"}` : null,
    card.labels.length > 0 ? `labels ${card.labels.join(", ")}` : null,
  ].filter(Boolean).join(", ");

  return (
    <li draggable={!selectMode}
      data-card-id={card.id}
      role={selectMode ? "checkbox" : "button"}
      aria-checked={selectMode ? isSelected : undefined}
      aria-label={`${card.title} — ${pri.label} priority, ${statusLabel}${ariaMeta ? `, ${ariaMeta}` : ""}${isSelected ? ", selected" : ""}${isGrabbed ? ", grabbed" : ""}.${selectMode ? " Space to toggle selection." : " Enter to open; Space to move."}`}
      aria-keyshortcuts={selectMode ? undefined : "Enter Space"}
      onDragStart={(e) => { if (selectMode) { e.preventDefault(); return; } draggedRef.current = true; onDragStart(e); }}
      onDragEnd={() => { setTimeout(() => { draggedRef.current = false; }, 0); onDragEnd(); }}
      onPointerDown={selectMode ? undefined : onPointerDownTouch}
      onClick={() => { if (draggedRef.current) return; onSelect(); }}
      onKeyDown={(e) => {
        if (selectMode) { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onSelect(); } return; }
        if (e.key !== "Enter") return; e.preventDefault(); onSelect();
      }}
      tabIndex={0}
      className={`board-kanban-card board-kanban-card--priority-${card.priority}${
        urgency === "overdue" ? " board-kanban-card--overdue" : urgency === "due-soon" ? " board-kanban-card--due-soon" : ""
      }${
        isSelected ? " board-kanban-card--selected" : ""
      }${isDragging ? " board-kanban-card--dragging" : ""}${
        isGrabbed ? " board-kanban-card--grabbed" : ""
      }${hasReward ? " board-kanban-card--reward" : ""}`}
    >
      {selectMode && (
        <span
          aria-hidden
          className="board-kanban-card-check"
          style={{
            position: "absolute", top: 8, right: 8,
            display: "flex", alignItems: "center", justifyContent: "center",
            height: 18, width: 18, borderRadius: 5,
            border: `1px solid ${isSelected ? "var(--accent-presence)" : "var(--border-strong)"}`,
            background: isSelected ? "var(--accent-presence)" : "transparent",
          }}
        >
          {isSelected && <Icon name="ph:check-bold" width={12} className="text-[var(--accent-presence-foreground)]" />}
        </span>
      )}
      <div className="board-kanban-card-top">
        {/* Priority reads from the card's left color bar; the marker is a
            tiny matching glyph, not a shouting all-caps pill. The card's
            aria-label already carries "<priority> priority". */}
        <span
          className={`board-kanban-priority-pill board-kanban-priority-pill--glyph board-kanban-priority-pill--${card.priority}`}
          title={`${pri.label} priority`}
          aria-hidden
        >
          <Icon name={card.priority === "urgent" ? "ph:flag-fill" : "ph:flag"} width={10} />
        </span>
        {!lifecycleRedundant && <LifecycleBadge lifecycle={card.lifecycle} needsHuman={card.needsHuman} />}
        {missingProject && (
          <span
            className="board-kanban-card-chip board-kanban-card-chip--no-project"
            title="No project set — pick one in the card's Project field so task work opens in the right place"
          >
            <Icon name="ph:folder" width={9} aria-hidden /> No project
          </span>
        )}
      </div>
      <div className="board-kanban-card-title">{card.title}</div>
      {card.notes && <p className="board-kanban-card-notes">{card.notes}</p>}
      {hasChips && (
        <div className="board-kanban-card-chips">
          {session && (
            // cave-32ks: the chip carries the linked session's LIVE state
            // (status-dot + word) so "is my familiar on it?" reads from the
            // board without opening the chat.
            <span
              className={`board-kanban-card-chip board-kanban-card-chip--chat board-kanban-card-chip--chat-${sessionStatusTone(session.status)}`}
              title={`Linked work (${sessionStatusWord(session.status)}): ${session.title || "(untitled)"}`}
            >
              <span className="board-kanban-card-chip-dot" aria-hidden />
              Work · {sessionStatusWord(session.status)}
            </span>
          )}
          {schedule && (
            <span
              className={`board-kanban-card-chip ${
                urgency === "overdue"
                  ? "board-kanban-card-chip--overdue"
                  : urgency === "due-soon"
                  ? "board-kanban-card-chip--due-soon"
                  : "board-kanban-card-chip--schedule"
              }`}
              title={
                urgency === "overdue"
                  ? `Overdue — was due ${schedule}`
                  : urgency === "due-soon"
                  ? `Due soon — ${schedule}`
                  : `Scheduled ${schedule}`
              }
            >
              <Icon name={urgency === "overdue" ? "ph:warning-circle" : "ph:calendar-blank"} width={9} />
              {schedule}
            </span>
          )}
          {card.cwd && (
            <span className="board-kanban-card-chip board-kanban-card-chip--path" title={card.cwd}>
              <Icon name="ph:folder" width={9} />
              {shortPath(card.cwd)}
            </span>
          )}
          {card.links.length > 0 && (
            <span className="board-kanban-card-chip">
              <Icon name="ph:link-simple" width={9} />
              {card.links.length}
            </span>
          )}
          {attachmentCount > 0 && (
            <span className="board-kanban-card-chip" title={`${attachmentCount} attachment${attachmentCount === 1 ? "" : "s"}`}>
              <Icon name="ph:paperclip" width={9} />
              {attachmentCount}
            </span>
          )}
          {card.labels.slice(0, 2).map((l) => (
            <span key={l} className="board-kanban-card-chip">{l}</span>
          ))}
          {card.labels.length > 2 && (
            <span className="board-kanban-card-chip board-kanban-card-chip--more">+{card.labels.length - 2}</span>
          )}
        </div>
      )}
      <div className="board-kanban-card-footer">
        <span className="board-kanban-card-familiar">
          <span className={`board-kanban-card-familiar-avatar${resolvedFamiliar ? "" : " board-kanban-card-familiar-avatar--empty"}`}>
            {resolvedFamiliar ? <FamiliarAvatar familiar={resolvedFamiliar} size="sm" /> : <Icon name="ph:user" width={9} />}
          </span>
          <span className="board-kanban-card-familiar-name">{resolvedFamiliar?.display_name ?? "Unassigned"}</span>
        </span>
        {session ? (
          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); onJumpToSession?.(session.id, session.familiarId ?? null); }}
            className="board-kanban-card-action"
          >
            <Icon name="ph:arrow-square-out" width={10} />
            Open
          </button>
        ) : (
          <button
            type="button"
            disabled={chatLinking}
            title="Start work"
            onClick={(e) => { e.stopPropagation(); void onOpenTaskChat?.(card.id); }}
            className="board-kanban-card-action board-kanban-card-action--chat"
          >
            <Icon name="ph:chat-circle-dots" width={10} />
            {chatLinking ? "Starting…" : "Start"}
          </button>
        )}
      </div>
    </li>
  );
}

function shortPath(value: string): string {
  const parts = value.split("/").filter(Boolean);
  return parts.length >= 2 ? parts.slice(-2).join("/") : value;
}
