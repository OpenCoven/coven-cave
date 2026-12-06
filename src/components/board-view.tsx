"use client";

import { SurfaceFocusButton } from "@/components/ui/surface-focus";

import { Button as CovenButton } from "@opencoven/ui/components/ui/button";
import { Input as CovenInput } from "@opencoven/ui/components/ui/input";
import "@/styles/board.css";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { replaceHistoryUrl } from "@/lib/history-url";
import { useFirstUse } from "@/components/first-use-provider";
import type { Familiar, SessionRow } from "@/lib/types";
import { NewCardModal, type NewCardDraft } from "@/components/new-card-modal";
import { type WipLimits, readWipLimits, writeWipLimits, setWipLimit } from "@/lib/board-wip";
import { useRefreshOnFocus } from "@/lib/use-refresh-on-focus";
import { useCaveEventPlane } from "@/lib/use-cave-event-plane";
import { noteCaveEventPollAvoided } from "@/lib/cave-event-plane-client";
import { usePausablePoll } from "@/lib/use-pausable-poll";
import { Icon } from "@/lib/icon";
import { type Card, type CardStatus, type CardPriority, STATUSES, PRIORITIES } from "@/lib/cave-board-types";
import { boardProjectKey, boardProjectLabel, compareBoardProjectSections, defaultNewTaskStatus } from "@/lib/board-sections";
import { cardMatchesBoardSearch } from "@/lib/board-search";
import { arrayContentEqual } from "@/lib/array-content-equal";
import { applyCardOps, hasCardOps, type CardPatch } from "@/lib/board-card-ops";
import { readCelebrationsEnabled } from "@/lib/celebrations-pref";
import { useAnnouncer } from "@/components/ui/live-region";
import { useMultiSelect } from "@/lib/use-multi-select";
import { SelectionToolbar } from "@/components/ui/selection-toolbar";
import { UndoToast } from "@/components/ui/undo-toast";
import { useUndoDelete } from "@/lib/use-undo-delete";
import { familiarInScope } from "@/lib/familiar-multiselect";
import { BoardKanban } from "@/components/board-kanban";
import { BoardGantt } from "@/components/board-gantt";
import { BoardTable, type GroupBy } from "@/components/board-table";
import { EmptyState } from "@/components/ui/empty-state";
import { Button } from "@/components/ui/button";
import { SurfaceToolbar } from "@/components/ui/surface-toolbar";
import { PageTabs } from "@/components/ui/tabs";
import { StandardSelect } from "@/components/ui/select";
import { SkeletonRows } from "@/components/ui/skeleton";
import { BoardCardStack } from "@/components/board-card-stack";
import { BoardTokenSearch } from "@/components/board-token-search";
import { BoardFilterMenu } from "@/components/board-filter-menu";
import { BoardInspector } from "@/components/board-inspector";
import { TaskWorkCockpit } from "@/components/task-work-cockpit";
import { useIsMobile } from "@/lib/use-viewport";
import { chatProjectById } from "@/lib/chat-projects";
import { useProjects } from "@/lib/use-projects";
import { confirmFolderInPlaceMessage, refusedUnconfirmedProjectId } from "@/lib/project-folder-refusal";
import { HarnessFixActions } from "@/components/harness-fix-actions";
import { parseHarnessFailure } from "@/lib/harness-failure";
import { modelForRuntimeSwitch } from "@/lib/runtime-models";
import { BoardKanbanSkeleton } from "@/components/board-view-display";
import { useSurfacePreference } from "@/lib/surface-preferences";
import { surfacePreferenceSpecs } from "@/lib/surface-preference-specs";
import { useTrackedSurfaceValue } from "@/lib/use-surface-history";
import { invalidateSurfaceResources, invalidateSurfaceResourcesFor, readSurfaceResource } from "@/lib/surface-warmup-registry";
import { takeTaskWorkHandoff, taskWorkCardIdFromHash } from "@/lib/task-work-handoff";


type Props = {
  familiars: Familiar[];
  /** Work-queue merge (cave-oa1z): the queue rides the Tasks page as a tab.
   *  The slot keeps BoardView ignorant of the queue's data plumbing (the
   *  Schedules calendar-slot pattern), and `initialTab` lets the legacy
   *  familiar-work-queue mode deep-link straight onto the tab. */
  queueSlot?: ReactNode;
  requestedCardId?: string | null;
  onRequestedCardHandled?: () => void;
  initialTab?: "tasks" | "queue";
  sessions: SessionRow[];
  activeFamiliarId: string | null;
  /** Multiselect scope (empty = All). When ≥2 are selected the board filters to
   *  the union; `activeFamiliarId` stays the single-primary for chrome. */
  scopeFamiliarIds?: ReadonlySet<string>;
  onJumpToSession?: (sessionId: string, familiarId: string | null) => void;
  daemonRunning: boolean;
  onSessionsChanged: () => void;
  onSessionsDeleted: (sessionIds: readonly string[]) => void;
  onSlashFromChat?: (command: string, args: string) => boolean;
  onOpenOnboarding?: () => void;
  onOpenUrl?: (url: string) => void;
};

export function BoardView({
  familiars,
  sessions,
  activeFamiliarId,
  scopeFamiliarIds,
  onJumpToSession,
  daemonRunning,
  onSessionsChanged,
  onSessionsDeleted,
  onSlashFromChat,
  onOpenOnboarding,
  onOpenUrl,
  queueSlot,
  requestedCardId,
  onRequestedCardHandled,
  initialTab,
}: Props) {
  const isMobile = useIsMobile();
  const [storedActiveTab, setStoredActiveTab] = useSurfacePreference(surfacePreferenceSpecs.board.activeTab);
  // Alias navigation is an explicit, one-visit destination. It wins over the
  // saved tab without overwriting it; a subsequent user click resumes saving.
  const [deepLinkTab, setDeepLinkTab] = useState<"tasks" | "queue" | null>(
    initialTab === "queue" && queueSlot ? "queue" : null,
  );
  const activeTab = deepLinkTab ?? storedActiveTab;
  const setActiveTab = useCallback((tab: "tasks" | "queue") => {
    setDeepLinkTab(null);
    setStoredActiveTab(tab);
  }, [setStoredActiveTab]);
  // Tasks/Queue is a destination — an alias deep link can land straight on
  // Queue, and Back should return to Tasks rather than leaving the surface.
  const selectActiveTab = useTrackedSurfaceValue<"tasks" | "queue">({
    id: "board:tab",
    value: activeTab,
    onRestore: setActiveTab,
  });
  const [cards, setCards] = useState<Card[]>([]);
  // Deferred + undoable task deletion: cards hide immediately, the DELETEs fire
  // only after the undo window, and Undo restores them (mirrors chat/projects).
  const { pending: deletePending, scheduleDelete: scheduleCardDelete, undo: undoCardDelete, commit: commitCardDelete } = useUndoDelete<Card[]>();
  const [error, setError] = useState<string | null>(null);
  // Quiet-poll degradation: ≥2 consecutive background refresh failures while
  // last-good cards stay rendered (cave-x6k5). Non-blocking strip, not `error`.
  const [stale, setStale] = useState(false);
  const quietFailStreakRef = useRef(0);
  // Distinguish "still loading" from "loaded and empty" so the empty-state
  // CTA doesn't flash on every open before the first GET resolves.
  const [hasLoaded, setHasLoaded] = useState(false);
  // Transient feedback when an optimistic mutation fails and is reverted.
  const [actionError, setActionError] = useState<string | null>(null);
  const [viewMode, setViewMode] = useSurfacePreference(surfacePreferenceSpecs.board.viewMode);
  const [groupBy, setGroupBy] = useSurfacePreference(surfacePreferenceSpecs.board.groupBy);
  // Per-status WIP limits (loaded after mount to avoid SSR localStorage access).
  const [wipLimits, setWipLimits] = useState<WipLimits>({});
  useEffect(() => { setWipLimits(readWipLimits()); }, []);
  const setWipLimitFor = useCallback((status: CardStatus, limit: number | null) => {
    setWipLimits((prev) => {
      const next = setWipLimit(prev, status, limit);
      writeWipLimits(next);
      return next;
    });
  }, []);
  // Gantt has its own grouping: by project (one bar per task) or by task (one
  // bar per checklist step). Separate from the kanban/table groupBy above.
  const [ganttGroup, setGanttGroup] = useSurfacePreference(surfacePreferenceSpecs.board.ganttGroup);
  const [tableSortKey, setTableSortKey] = useSurfacePreference(surfacePreferenceSpecs.board.tableSortKey);
  const [tableSortDir, setTableSortDir] = useSurfacePreference(surfacePreferenceSpecs.board.tableSortDir);
  const [searchQuery, setSearchQuery] = useState("");
  const searchRef = useRef<HTMLInputElement>(null);
  // Toolbar filter dropdown (redesign): status/project narrowing on top of the
  // search + grouping. Modelled as EXCLUDED sets so newly-appearing statuses or
  // projects default to visible; "Select all" clears the exclusions.
  const [excludedStatus, setExcludedStatus] = useState<ReadonlySet<CardStatus>>(new Set());
  const [excludedProject, setExcludedProject] = useState<ReadonlySet<string>>(new Set());
  // Inline confirm for the toolbar's Delete-selected button (redesign).
  const [toolbarDeleteConfirm, setToolbarDeleteConfirm] = useState(false);
  const [selectedCardId, setSelectedCardId] = useState<string | null>(null);
  const [workCardId, setWorkCardId] = useState<string | null>(null);
  const [pendingBridgeStart, setPendingBridgeStart] = useState<{
    cardId: string;
    sessionId: string;
    initialPrompt: string;
    initialModelOverride?: string;
  } | null>(null);
  const pendingWorkFocusIdRef = useRef<string | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [modalDefaultStatus, setModalDefaultStatus] = useState<CardStatus>("backlog");
  const [chatLinkingId, setChatLinkingId] = useState<string | null>(null);
  const [chatLinkError, setChatLinkError] = useState<string | null>(null);
  // The card whose chat start failed — the harness fix row needs it to know
  // which familiar to rebind and which task chat to re-run.
  const [chatLinkErrorCardId, setChatLinkErrorCardId] = useState<string | null>(null);
  // A task chat refused because its project's folder is unconfirmed, with the
  // project the server named. It belongs to that exact error message, so a
  // later, different error never inherits the Confirm folder action (#6560).
  const [chatLinkFolderConfirm, setChatLinkFolderConfirm] = useState<{ message: string; projectId: string } | null>(null);
  const [confirmingTaskFolder, setConfirmingTaskFolder] = useState(false);
  // Bumped by every task-chat start; see confirmTaskFolderAndRetry.
  const taskChatAttemptRef = useRef(0);
  const { projects, confirmRoot } = useProjects();
  const firstUse = useFirstUse();

  // The OpenClaw bridge reserves its conversation id before the first streamed
  // turn. Once the normal chat path persists that local conversation, stop
  // treating this as a first-launch handoff so reopening the task never sends
  // the task prompt twice.
  //
  // That same moment is when the task's work has actually started, so a
  // ready task moves to dispatched (Running) now, not when its chat was only
  // reserved (#6562). The server re-checks readiness under the board lock and
  // returns a waiting or untriaged task unchanged.
  useEffect(() => {
    if (!pendingBridgeStart || !sessions.some((session) => session.id === pendingBridgeStart.sessionId)) return;
    const { cardId, sessionId } = pendingBridgeStart;
    setPendingBridgeStart(null);
    void (async () => {
      try {
        const res = await fetch(`/api/board/${encodeURIComponent(cardId)}/lifecycle`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ to: "dispatched", onlyIfReady: true, reason: `Task chat started (session ${sessionId})` }),
        });
        const json = await res.json().catch(() => null) as { ok?: boolean; card?: Card } | null;
        const card = json?.ok ? json.card : undefined;
        if (card) setCards((prev) => prev.map((candidate) => candidate.id === card.id ? card : candidate));
      } catch {
        /* the chat is running either way; the next board load shows the card */
      }
    })();
  }, [pendingBridgeStart, sessions]);

  // "Clear done" flow: an inline confirm gate, and a transient undo banner that
  // snapshots the cleared cards so they can be re-created via POST.
  const [clearConfirm, setClearConfirm] = useState(false);
  const [clearedBanner, setClearedBanner] = useState<{ snapshot: Card[] } | null>(null);
  // Transient undo for a gantt drag/drop reschedule — snapshots the prior dates
  // so an accidental drag is one click to revert.
  // Async CRUD results are announced for AT: the visual toasts/banners are
  // aria-silent, and only kanban's drag flow had an announcer before.
  const { announce } = useAnnouncer();
  const [rescheduleUndo, setRescheduleUndo] = useState<{ id: string; title: string; prev: Partial<Card> } | null>(null);
  // Card that just moved to Done — drives the kanban's one-shot reward flare,
  // then clears so a re-render can't replay it.
  const [rewardCardId, setRewardCardId] = useState<string | null>(null);
  const rewardClearRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (rewardClearRef.current) clearTimeout(rewardClearRef.current);
  }, []);

  // `quiet` is for background polls: a transient poll failure must not blank
  // the board (setCards([])) or flash an error — leave the last-good cards in
  // place. Explicit loads (mount, focus, reload event) stay loud. Callers that
  // pass an event (e.g. useRefreshOnFocus) read as not-quiet, which is correct.
  //
  // Sequence guard: load() fires from five overlapping sources (mount, focus
  // refresh, the reload event, the 15s poll, and the failure-revert paths in
  // patchCard/deleteCards/handleClearDone). Without this, whichever GET
  // *resolves* last wins — which may be an *older* request, so a slow poll can
  // land after an optimistic move (drag/table edit, neither of which pauses the
  // poll) and clobber it back to the pre-move state until the next tick. Abort
  // the prior in-flight load before each new one and drop a superseded (aborted)
  // response, so only the latest load ever touches state (mirrors
  // capabilities-view / marketplace-configure).
  const loadCtlRef = useRef<AbortController | null>(null);
  const load = useCallback(async (opts?: { quiet?: boolean; force?: boolean }) => {
    const quiet = opts?.quiet === true;
    loadCtlRef.current?.abort();
    const ctl = new AbortController();
    loadCtlRef.current = ctl;
    try {
      const { data: json } = await readSurfaceResource<{ ok?: boolean; cards?: Card[]; error?: string }>("board:cards", opts?.force === true);
      if (ctl.signal.aborted) return; // superseded by a newer load — ignore
      if (json.ok) {
        const loaded = json.cards as Card[];
        // Poll ticks rebuild an identical array most of the time; keep the
        // previous reference when content is unchanged so an idle board
        // doesn't re-render every card/row/bar for nothing (same convention
        // as workspace.tsx's poll over this endpoint).
        setCards((prev) => (arrayContentEqual(prev, loaded) ? prev : loaded));
        setError(null);
        quietFailStreakRef.current = 0;
        setStale(false);
      } else if (!quiet) {
        setCards([]);
        setError(json.error ?? "load failed");
      } else {
        // Quiet polls used to swallow failures entirely — last-good cards
        // stayed up with no freshness cue (cave-x6k5). Two consecutive
        // failures flip a non-blocking "showing earlier data" strip.
        quietFailStreakRef.current += 1;
        if (quietFailStreakRef.current >= 2) setStale(true);
      }
    } catch (err) {
      if (ctl.signal.aborted) return; // aborted mid-flight — leave state to the newer load
      if (!quiet) {
        setCards([]);
        setError(err instanceof Error ? err.message : "load failed");
      } else {
        quietFailStreakRef.current += 1;
        if (quietFailStreakRef.current >= 2) setStale(true);
      }
    } finally {
      if (!ctl.signal.aborted) setHasLoaded(true);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);
  // Abort any in-flight load when the board unmounts.
  useEffect(() => () => loadCtlRef.current?.abort(), []);

  // "/" jumps to the task search (GitHub-style) while the board is shown,
  // unless the user is already typing in a field or holding a modifier.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key !== "/" || e.metaKey || e.ctrlKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      const el = searchRef.current;
      if (!el) return;
      e.preventDefault();
      el.focus();
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);
  // The command palette can switch the board view directly (e.g. "Tasks: Gantt
  // timeline"); honor it live when the board is already mounted.
  useEffect(() => {
    const onSetView = (e: Event) => {
      const v = (e as CustomEvent<{ view?: string }>).detail?.view;
      if (v === "kanban" || v === "table" || v === "gantt") setViewMode(v);
    };
    window.addEventListener("cave:board:set-view", onSetView);
    return () => window.removeEventListener("cave:board:set-view", onSetView);
  }, []);

  // External create paths dispatch `cave:board:reload` after POST so the board
  // picks up the new card without a full surface remount.
  useEffect(() => {
  const onReload = () => { invalidateSurfaceResources("board:cards"); void load(); };
    window.addEventListener("cave:board:reload", onReload);
    return () => window.removeEventListener("cave:board:reload", onReload);
  }, [load]);

  // Re-sync when the app regains focus, so a familiar finishing a task (or any
  // change made while the window was in the background) doesn't sit stale until
  // a manual reload — most visibly in the installed desktop app, where the OS
  // window manager doesn't fire the web visibility events that browser tabs do.

  // Light background poll so a card that flips status (e.g. a familiar moving a
  // task running -> done) reflects without a manual reload while the board is
  // open. Quiet (never blanks on a transient failure), suspended on hidden tabs
  // and while typing, and paused whenever the user is mid-interaction — an open
  // modal/inspector, a pending undo, or a confirm gate — so a reload can't
  // clobber an optimistic edit or yank cards out from under a drag.
  const interacting =
    modalOpen ||
    selectedCardId !== null ||
    clearConfirm ||
    clearedBanner !== null ||
    rescheduleUndo !== null ||
    (deletePending?.item?.length ?? 0) > 0;
  // Event plane (#5854). A board invalidation drops the warm card cache and
  // reloads quietly. If the user is mid-interaction, the board is marked dirty
  // instead and reloads exactly once when the interaction ends, so an
  // invalidation never clobbers an optimistic edit or a drag.
  const interactingRef = useRef(interacting);
  interactingRef.current = interacting;
  const boardEventDirtyRef = useRef(false);
  const boardEvents = useCaveEventPlane("board", (event) => {
    // Once per event: the workspace's Tasks badge shares this resource (#5869).
    invalidateSurfaceResourcesFor(event, "board:cards");
    if (interactingRef.current) {
      boardEventDirtyRef.current = true;
      return;
    }
    void load({ quiet: true, force: true });
  });
  useEffect(() => {
    if (interacting || !boardEventDirtyRef.current) return;
    boardEventDirtyRef.current = false;
    void load({ quiet: true, force: true });
  }, [interacting, load]);

  // While the event plane covers the board in `primary` mode, invalidations
  // replace the poll and the manager flushes dirty topics on return, so the
  // interval and the focus refresh pause (#5858). Off, shadow, connecting or
  // unhealthy: both run exactly as before.
  const boardEventPrimary = boardEvents.rolloutMode === "primary" && boardEvents.ready;
  useRefreshOnFocus(() => load({ force: true }), { enabled: !boardEventPrimary });
  usePausablePoll(
    () => { void load({ quiet: true, force: true }); },
    15_000,
    {
      enabled: !interacting,
      pauseWhileInputActive: true,
      intervalEnabled: !boardEventPrimary,
      // Each skipped tick is a poll the plane saved, for the debug pane (#5862).
      onIntervalPaused: noteCaveEventPollAvoided,
    },
  );

  useEffect(() => {
    if (!requestedCardId || !cards.some(card => card.id === requestedCardId)) return;
    setDeepLinkTab("tasks");
    setSelectedCardId(requestedCardId);
    onRequestedCardHandled?.();
  }, [cards, requestedCardId, onRequestedCardHandled]);

  // Honour `#card-<id>` in the URL: workspace's `focus-card` palette intent
  // (e.g. the Task chip in chat-view) routes to /?…#card-<id>; we pick that
  // up here and open the inspector for the matching card. We wait until the
  // target card has loaded into `cards` before consuming the hash — otherwise
  // the cleanup effect just below would null `selectedCardId` on the next
  // render because the card isn't in the (empty) cards array yet.
  useEffect(() => {
    if (typeof window === "undefined") return;
    const apply = () => {
      const match = /^#card-(.+)$/.exec(window.location.hash);
      if (!match) return;
      const id = decodeURIComponent(match[1]);
      if (!cards.some((c) => c.id === id)) return;
      setSelectedCardId(id);
      replaceHistoryUrl(window.location.pathname + window.location.search);
    };
    apply();
    window.addEventListener("hashchange", apply);
    return () => window.removeEventListener("hashchange", apply);
  }, [cards]);

  const familiarsById = useMemo(() => new Map(familiars.map((f) => [f.id, f])), [familiars]);
  const filtered = useMemo(() => {
    // Hide cards whose delete is pending in the undo window (restored on Undo).
    const hidden = new Set((deletePending?.item ?? []).map((c) => c.id));
    return cards.filter(
      (c) =>
        !hidden.has(c.id) &&
        (scopeFamiliarIds
          ? familiarInScope(scopeFamiliarIds, c.familiarId)
          : activeFamiliarId === null || c.familiarId === activeFamiliarId) &&
        !excludedStatus.has(c.status) &&
        // The same key the project lanes and table groups use, so an
        // unchecked project section disappears entirely (#6561).
        !excludedProject.has(boardProjectKey(c)) &&
        cardMatchesBoardSearch(c, searchQuery, familiarsById),
    );
  }, [cards, familiarsById, searchQuery, activeFamiliarId, scopeFamiliarIds, deletePending, excludedStatus, excludedProject]);

  // Done cards in the CURRENT scope (the filtered set the user is viewing) —
  // the exact set "Clear done" operates on.
  const doneCards = useMemo(() => filtered.filter((c) => c.status === "done"), [filtered]);

  // ── Toolbar filter dropdown options ─────────────────────────────────────────
  // The menu narrows by the dimension the board is grouped by (status by
  // default, project when grouping by project). Project options are the distinct
  // labels present in the current (familiar-scoped, pre-filter) card set.
  const STATUS_TOOLBAR_LABELS: Record<CardStatus, string> = {
    backlog: "Backlog", inbox: "Inbox", running: "Running",
    review: "Review", blocked: "Blocked", done: "Done",
  };
  const scopedCards = useMemo(
    () => cards.filter((c) =>
      scopeFamiliarIds
        ? familiarInScope(scopeFamiliarIds, c.familiarId)
        : activeFamiliarId === null || c.familiarId === activeFamiliarId),
    [cards, scopeFamiliarIds, activeFamiliarId],
  );
  const projectFilterSections = useMemo(
    () => [...new Set(scopedCards.map(boardProjectKey))]
      .map((key) => ({ key, label: boardProjectLabel(key, projects) }))
      .sort(compareBoardProjectSections),
    [scopedCards, projects],
  );
  const filterCount = excludedStatus.size + excludedProject.size;
  const clearFilters = useCallback(() => {
    setExcludedStatus(new Set());
    setExcludedProject(new Set());
  }, []);
  const newTaskStatus = defaultNewTaskStatus(STATUSES, excludedStatus);
  const newTaskAction = {
    id: "new-task", label: "New task", placement: "primary", icon: "ph:plus",
    onSelect: () => { setModalDefaultStatus(newTaskStatus); setModalOpen(true); },
  } as const;
  const toggleStatusFilter = useCallback((id: CardStatus) => {
    setExcludedStatus((prev) => {
      const next = new Set(prev);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });
  }, []);
  const toggleProjectFilter = useCallback((id: string) => {
    setExcludedProject((prev) => {
      const next = new Set(prev);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });
  }, []);

  // The undo banner is transient — auto-dismiss ~5s after a clear.
  useEffect(() => {
    if (!clearedBanner) return;
    const t = window.setTimeout(() => setClearedBanner(null), 5000);
    return () => window.clearTimeout(t);
  }, [clearedBanner]);

  // The reschedule-undo banner is transient too.
  useEffect(() => {
    if (!rescheduleUndo) return;
    const t = window.setTimeout(() => setRescheduleUndo(null), 5000);
    return () => window.clearTimeout(t);
  }, [rescheduleUndo]);

  // The shell already owns familiar scope. Re-expose Familiar grouping only
  // when the selected set contains multiple familiars and grouping that union
  // adds information; hide it for All and single-familiar scopes.
  const showFamiliarGrouping = (scopeFamiliarIds?.size ?? 0) > 1;
  const effectiveGroupBy: GroupBy = !showFamiliarGrouping && groupBy === "familiar" ? "status" : groupBy;
  const effectiveGanttGroup = ganttGroup === "familiar" && !showFamiliarGrouping ? "project" : ganttGroup;
  // Grouping applies to both the kanban (swimlanes) and table views; hidden on
  // phones, where BoardCardStack replaces both surfaces.
  const showGroupToggle = !isMobile;

  const selectedCard = useMemo(() => cards.find((c) => c.id === selectedCardId) ?? null, [cards, selectedCardId]);
  const workCard = useMemo(() => cards.find((c) => c.id === workCardId) ?? null, [cards, workCardId]);
  const viewAreaRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (workCardId !== null) return;
    const cardId = pendingWorkFocusIdRef.current;
    if (!cardId) return;
    pendingWorkFocusIdRef.current = null;
    let attempts = 0;
    let frame = requestAnimationFrame(function restore() {
      const element = viewAreaRef.current?.querySelector<HTMLElement>(
        `[data-card-id="${CSS.escape(cardId)}"]`,
      );
      if (element) {
        element.focus();
        return;
      }
      if (attempts++ === 0) frame = requestAnimationFrame(restore);
    });
    return () => cancelAnimationFrame(frame);
  }, [workCardId]);

  useEffect(() => {
    if (selectedCardId && !cards.some((c) => c.id === selectedCardId)) setSelectedCardId(null);
  }, [cards, selectedCardId]);

  // Selection survives a view-mode switch (state lives here, not in the
  // views), but the freshly mounted view renders from scroll 0 — the
  // still-selected card the open inspector describes can sit far off-screen.
  // After the new view commits, bring it back into view. Scroll only, no
  // focus steal — the user's focus belongs on the toggle they just clicked.
  const prevViewModeRef = useRef(viewMode);
  useEffect(() => {
    const switched = prevViewModeRef.current !== viewMode;
    prevViewModeRef.current = viewMode;
    if (!switched || !selectedCardId) return;
    // Two-frame retry: the mounted view may still be revealing the
    // default-collapsed table group that holds the selection
    // (cave-iote), so a missing node gets exactly one more frame to appear.
    let attempts = 0;
    let frame = requestAnimationFrame(function locate() {
      const el = viewAreaRef.current?.querySelector<HTMLElement>(`[data-card-id="${selectedCardId}"]`);
      if (el) {
        el.scrollIntoView({ block: "nearest", inline: "nearest" });
        return;
      }
      if (attempts++ === 0) frame = requestAnimationFrame(locate);
    });
    return () => cancelAnimationFrame(frame);
  }, [viewMode, selectedCardId]);

  const lifecycleForStatus = (status: CardStatus) => {
    if (status === "running") return "running" as const;
    if (status === "review") return "review" as const;
    if (status === "blocked") return "failed" as const;
    if (status === "done") return "completed" as const;
    return "queued" as const;
  };

  // (cave-381s) In-flight PATCH counter + deferred-reconcile flag: a failed
  // patch inside a parallel bulk batch must not reload the board out from
  // under its still-in-flight siblings. See patchCard's finally block.
  const inFlightPatchesRef = useRef(0);
  const reloadWhenPatchesSettleRef = useRef(false);

  const patchCard = async (id: string, patch: CardPatch, armUndo = true) => {
    let saved = false;
    if ("cwd" in patch || "projectId" in patch) setChatLinkError(null);
    // A date-only patch is a gantt reschedule — snapshot the prior dates so it
    // can be undone in one click (skipped when the patch IS an undo).
    const keys = Object.keys(patch).filter((k) => k !== "ops");
    const isReschedule = armUndo && keys.length > 0 && keys.every((k) => k === "startDate" || k === "endDate");
    if (isReschedule) {
      const before = cards.find((c) => c.id === id);
      if (before) {
        // A second reschedule of the same card inside the 5s banner window must
        // NOT overwrite the snapshot — Undo should restore the ORIGINAL dates,
        // not the intermediate position.
        setRescheduleUndo((pending) =>
          pending && pending.id === id
            ? pending
            : {
                id,
                title: before.title,
                prev: { startDate: before.startDate ?? null, endDate: before.endDate ?? null },
              });
        const range = [patch.startDate, patch.endDate].filter(Boolean).join(" to ");
        announce(`Rescheduled '${before.title}'${range ? ` — ${range}` : ""}. Undo available.`);
      }
    }
    setCards((prev) => prev.map((c) => {
      if (c.id !== id) return c;
      const { ops, ...plain } = patch;
      // Same resolution the server runs under its lock — optimistic view and
      // persisted result can't drift.
      return hasCardOps(ops)
        ? { ...c, ...plain, ...applyCardOps(c, ops, new Date().toISOString()) }
        : { ...c, ...plain };
    }));
    inFlightPatchesRef.current += 1;
    try {
      const res = await fetch(`/api/board/${id}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(patch) });
      const json = await res.json();
      if (!json.ok) {
        // Revert to the server copy and tell the user — an optimistic change
        // that silently snaps back reads as a glitch.
        setActionError(json.error ? `Couldn't save changes — ${json.error}` : "Couldn't save changes — reverted to the server copy.");
        reloadWhenPatchesSettleRef.current = true;
      } else {
        invalidateSurfaceResources("board:cards");
        saved = true;
        setActionError(null);
        if (json.card) setCards((prev) => prev.map((c) => (c.id === id ? (json.card as Card) : c)));
      }
    } catch {
      setActionError("Couldn't reach the server — your change was reverted.");
      reloadWhenPatchesSettleRef.current = true;
    } finally {
      // (cave-381s) Bulk ops fire patchCard per id in parallel; a failure used
      // to `await load()` IMMEDIATELY, which reverted the optimistic state of
      // sibling patches still in flight (transient flicker as each settled and
      // re-applied). The reconciling reload now waits for the whole batch:
      // only the LAST settling patch runs it, once. A solo patch (count 1→0)
      // still reloads right away — single-op behavior is unchanged.
      inFlightPatchesRef.current -= 1;
      if (inFlightPatchesRef.current === 0 && reloadWhenPatchesSettleRef.current) {
        reloadWhenPatchesSettleRef.current = false;
        await load({ force: true });
      }
    }
    return saved;
  };

  const moveCardToStatus = (id: string, status: CardStatus) => {
    const patch: Partial<Card> = { status, lifecycle: lifecycleForStatus(status), needsHuman: status === "blocked" };
    if (status === "running") (patch as Record<string, unknown>).runningSince = new Date().toISOString();
    const title = cards.find((c) => c.id === id)?.title;
    if (title) announce(`Moved '${title}' to ${status.charAt(0).toUpperCase()}${status.slice(1)}.`);
    // One-shot completion flare on the card as it lands in Done (the announce
    // above is the AT channel; this is purely visual). Gated on the
    // celebrations pref; reduced-motion collapses the animation in CSS.
    if (status === "done" && readCelebrationsEnabled()) {
      setRewardCardId(id);
      if (rewardClearRef.current) clearTimeout(rewardClearRef.current);
      rewardClearRef.current = setTimeout(() => setRewardCardId(null), 900);
    }
    // Return the patch promise so bulkMove's Promise.all actually waits for
    // the batch — bulkBusy used to clear while the PATCHes were still in
    // flight (cave-381s). Fire-and-forget callers are unaffected.
    return patchCard(id, patch);
  };

  const create = async (draft: NewCardDraft) => {
    try {
      const res = await fetch("/api/board", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(draft) });
      // Guard the parse: a 500/HTML error page is not JSON and would otherwise
      // throw an opaque parse error into the caller (which quick-add `void`s,
      // silently dropping the failure).
      const json = await res.json().catch(() => ({ ok: false, error: "the server returned an unreadable response" }));
      if (!json.ok) throw new Error(json.error ?? "create failed");
      invalidateSurfaceResources("board:cards");
      setActionError(null);
      announce(`Created task '${draft.title.trim()}'.`);
      await load();
    } catch (err) {
      // Surface to the board's inline error banner so a failed quick-add is
      // never silent; rethrow so the New-card modal path can react too.
      setActionError(
        err instanceof Error ? `Couldn't create the task — ${err.message}` : "Couldn't create the task.",
      );
      throw err;
    }
  };

  // Inline quick-add from a kanban column: title-only card in that column's
  // status, scoped to the swimlane it was dropped under (familiar/project) or
  // the active familiar when ungrouped. Project lanes deliberately begin
  // unassigned: the active familiar may use a different harness/runtime and
  // lack that project's session-launch grant, so the dependent picker must
  // choose an authorized familiar first.
  const quickAdd = async (
    status: CardStatus,
    title: string,
    lane: { familiarId?: string | null; projectId?: string | null },
  ) => {
    await create({
      title: title.trim(),
      notes: "",
      status,
      priority: "medium",
      familiarId: lane.projectId ? null : (lane.familiarId !== undefined ? lane.familiarId : (activeFamiliarId ?? null)),
      sessionId: null,
      projectId: lane.projectId !== undefined ? lane.projectId : null,
      cwd: null,
      links: [],
      labels: [],
      startDate: null,
      endDate: null,
      template: null,
    });
  };

  // Schedule a deferred, undoable delete of one or more cards. The cards hide at
  // once (via the `filtered` exclusion), and the actual DELETEs fire only when
  // the undo window lapses; Undo just drops the timer and the cards reappear.
  const deleteCards = useCallback((requested: Card[]) => {
    const toRemove = requested;
    if (toRemove.length === 0) return;
    const idSet = new Set(toRemove.map((c) => c.id));
    if (selectedCardId && idSet.has(selectedCardId)) setSelectedCardId(null);
    setClearedBanner(null); // one bottom undo affordance at a time
    announce(`Deleted ${toRemove.length} task${toRemove.length === 1 ? "" : "s"}. Undo available.`);
    scheduleCardDelete(
      toRemove,
      `${toRemove.length} task${toRemove.length === 1 ? "" : "s"}`,
      async () => {
        // Commit: drop from local state, then fire the DELETEs. Both the unhide
        // (pending → null) and this removal batch, so the cards never flash back.
        invalidateSurfaceResources("board:cards");
        setCards((prev) => prev.filter((c) => !idSet.has(c.id)));
        const results = await Promise.all(
          toRemove.map(async (c) => {
            try {
              const res = await fetch(`/api/board/${c.id}`, { method: "DELETE" });
              return (await res.json()).ok as boolean;
            } catch { return false; }
          }),
        );
        const failed = results.filter((ok) => !ok).length;
        if (failed > 0) {
          setActionError(`Couldn't delete ${failed} of ${toRemove.length} task${toRemove.length === 1 ? "" : "s"} — reverted those.`);
          await load({ force: true });
        } else {
          setActionError(null);
        }
      },
    );
  }, [selectedCardId, scheduleCardDelete, load]);

  const removeCard = async (id: string) => {
    const card = cards.find((c) => c.id === id);
    if (card) deleteCards([card]);
  };

  // ── Bulk select (kanban + table) ────────────────────────────────────────────
  const cardSelect = useMultiSelect(filtered, (c) => c.id);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [labelDraft, setLabelDraft] = useState("");
  const selectedCards = () => cardSelect.selectedFrom(filtered);
  // Live selection count for the toolbar Select/Delete buttons (redesign).
  const selectionCount = selectedCards().length;
  const hasSelection = selectionCount > 0;
  // Drop the delete-confirm popover whenever the selection empties or select
  // mode exits, so it can't linger with nothing to act on.
  useEffect(() => {
    if (!hasSelection || !cardSelect.selectMode) setToolbarDeleteConfirm(false);
  }, [hasSelection, cardSelect.selectMode]);
  // Existing labels across the board → datalist autocomplete for the bulk
  // add-label control (NOT a filter row — label filtering is search syntax).
  const bulkLabelOptions = useMemo(
    () => [...new Set(cards.flatMap((c) => c.labels))].sort(),
    [cards],
  );

  const bulkMove = async (status: CardStatus) => {
    const ids = selectedCards().map((c) => c.id);
    if (ids.length === 0) { cardSelect.exit(); return; }
    setBulkBusy(true);
    await Promise.all(ids.map((id) => moveCardToStatus(id, status)));
    setBulkBusy(false);
    cardSelect.exit();
  };

  const bulkAssign = async (familiarId: string) => {
    const ids = selectedCards().map((c) => c.id);
    if (ids.length === 0) { cardSelect.exit(); return; }
    setBulkBusy(true);
    await Promise.all(ids.map((id) => patchCard(id, { familiarId })));
    setBulkBusy(false);
    cardSelect.exit();
  };

  const bulkSetPriority = async (priority: CardPriority) => {
    const ids = selectedCards().map((c) => c.id);
    if (ids.length === 0) { cardSelect.exit(); return; }
    setBulkBusy(true);
    await Promise.all(ids.map((id) => patchCard(id, { priority })));
    setBulkBusy(false);
    cardSelect.exit();
  };

  // Add one label to every selected card (skip cards that already have it).
  const bulkAddLabel = async (raw: string) => {
    const label = raw.trim();
    const sel = selectedCards();
    if (!label || sel.length === 0) { if (sel.length === 0) cardSelect.exit(); return; }
    setBulkBusy(true);
    await Promise.all(
      sel
        .filter((c) => !c.labels.includes(label))
        .map((c) => patchCard(c.id, { labels: [...c.labels, label] })),
    );
    setBulkBusy(false);
    setLabelDraft("");
    cardSelect.exit();
  };

  const bulkDelete = () => {
    const sel = selectedCards();
    if (sel.length === 0) { cardSelect.exit(); return; }
    cardSelect.exit();
    // Deferred + undoable — no native confirm; the undo toast is the safety net.
    deleteCards(sel);
  };

  const STATUS_LABELS: Record<CardStatus, string> = {
    backlog: "Backlog", inbox: "Inbox", running: "Running",
    review: "Review", blocked: "Blocked", done: "Done",
  };
  const PRIORITY_LABELS: Record<CardPriority, string> = {
    urgent: "Urgent", high: "High", medium: "Medium", low: "Low",
  };

  const handleClearDone = async () => {
    const snapshot = doneCards;
    setClearConfirm(false);
    if (snapshot.length === 0) return;
    const ids = new Set(snapshot.map((c) => c.id));
    invalidateSurfaceResources("board:cards");
    // Optimistic remove + drop selection if it pointed at a cleared card.
    setCards((prev) => prev.filter((c) => !ids.has(c.id)));
    if (selectedCardId && ids.has(selectedCardId)) setSelectedCardId(null);
    // Fire deletes in parallel; collect the cards whose delete failed. Each
    // DELETE returns the stored card in full: the list card is lean (#5690),
    // and undo must restore its Enhance history too.
    const results = await Promise.all(
      snapshot.map(async (c): Promise<{ failed: Card } | { removed: Card }> => {
        try {
          const res = await fetch(`/api/board/${c.id}`, { method: "DELETE" });
          const json = await res.json();
          if (!json.ok) return { failed: c };
          return { removed: json.card?.id === c.id ? (json.card as Card) : c };
        } catch {
          return { failed: c };
        }
      }),
    );
    const failed = results.flatMap((r) => ("failed" in r ? [r.failed] : []));
    const cleared = results.flatMap((r) => ("removed" in r ? [r.removed] : []));
    if (failed.length > 0) {
      // Resync from the server (failed cards reappear, cleared stay gone), then
      // surface the banner — mirrors the patchCard failure path.
      setActionError(
        `Couldn't clear ${failed.length} of ${snapshot.length} done task${snapshot.length === 1 ? "" : "s"} — reverted those.`,
      );
      await load({ force: true });
    } else {
      setActionError(null);
    }
    if (cleared.length > 0) {
      setClearedBanner({ snapshot: cleared });
      announce(`Cleared ${cleared.length} done task${cleared.length === 1 ? "" : "s"}. Undo available.`);
    }
  };

  const handleUndoClear = async () => {
    const banner = clearedBanner;
    if (!banner) return;
    setClearedBanner(null);
    announce(`Restored ${banner.snapshot.length} cleared task${banner.snapshot.length === 1 ? "" : "s"}.`);
    try {
      // Restore the STORED cards, not a re-creation of them. Undo used to POST
      // /api/board per card, which minted a new id and carried ~16 of the ~30
      // fields — breaking every GitHub reference to the old id and losing
      // step state, Asana links, dependencies and lifecycle history (cave-xddxs).
      const res = await fetch("/api/board/restore", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ cards: banner.snapshot }),
      });
      const json = await res.json().catch(() => null) as
        | { ok?: boolean; restored?: string[]; skipped?: string[] }
        | null;
      if (!res.ok || !json?.ok) throw new Error("restore failed");
      // A skipped id means that card came back by another route while the undo
      // banner was up; restore never overwrites, so say nothing was lost.
      if ((json.skipped?.length ?? 0) > 0) {
        setActionError(
          `${json.skipped!.length} task${json.skipped!.length === 1 ? " was" : "s were"} already back — left as they are.`,
        );
      } else {
        setActionError(null);
      }
    } catch {
      setActionError("Couldn't restore all cleared tasks — reload to check.");
    }
    invalidateSurfaceResources("board:cards");
    await load({ force: true });
  };

  // Revert a gantt reschedule to its snapshotted dates (without re-arming undo).
  const handleUndoReschedule = () => {
    const u = rescheduleUndo;
    if (!u) return;
    setRescheduleUndo(null);
    announce(`Restored '${u.title}' to its previous dates.`);
    void patchCard(u.id, u.prev, false);
  };

  const startTaskChat = async (
    id: string,
    projectRoot?: string,
  ): Promise<{
    sessionId: string;
    familiarId: string | null;
    initialPrompt?: string;
    initialModelOverride?: string;
    bridge?: string;
  } | null> => {
    if (!firstUse.ensureIntroduction()) return null;
    taskChatAttemptRef.current += 1;
    const card = cards.find((candidate) => candidate.id === id);
    // Project-backed tasks must retain an explicit familiar chosen from the
    // project's authorized roster. Falling back to the active/default
    // familiar here would bypass the Project → Familiar picker and produce a
    // late `project access denied` for installations whose active runtime is
    // not granted this project.
    if (card?.projectId && !card.familiarId) {
      setChatLinkError("Choose an authorized familiar before starting work in this project.");
      setChatLinkErrorCardId(id);
      return null;
    }
    const fallbackFamiliarId = card?.familiarId ?? activeFamiliarId
      ?? (firstUse.payload?.resolution.kind === "ready" ? firstUse.payload.state.defaults?.actingFamiliarId : null)
      ?? null;
    if (!fallbackFamiliarId) {
      firstUse.openGuide();
      setChatLinkError("Choose an acting familiar before starting work.");
      setChatLinkErrorCardId(id);
      return null;
    }
    setChatLinkingId(id);
    setChatLinkError(null);
    setChatLinkErrorCardId(null);
    try {
      if (!card?.projectId && !card?.cwd && !projectRoot) {
        const defaults = await firstUse.refresh();
        if (defaults?.resolution.kind !== "ready" || !defaults.project) {
          firstUse.openGuide();
          setChatLinkError("Review the default project before starting work.");
          setChatLinkErrorCardId(id);
          return null;
        }
        projectRoot = defaults.project.root;
      }
      const res = await fetch(`/api/board/${id}/chat`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          familiarId: fallbackFamiliarId,
          ...(projectRoot ? { projectRoot } : {}),
        }),
      });
      const json = await res.json() as {
        ok?: boolean;
        error?: string;
        code?: string;
        projectId?: string;
        card?: Card;
        sessionId?: string;
        familiarId?: string | null;
        initialPrompt?: string;
        initialModelOverride?: string;
        bridge?: string;
      };
      if (!res.ok || !json.ok || !json.sessionId) {
        const folderProjectId = refusedUnconfirmedProjectId(json);
        // Beside the in-place button, say what it does rather than echoing
        // the server's "in project settings" copy.
        const message = folderProjectId
          ? confirmFolderInPlaceMessage(chatProjectById(folderProjectId, projects)?.name)
          : json.error ?? "failed to open task work";
        setChatLinkFolderConfirm(folderProjectId ? { message, projectId: folderProjectId } : null);
        // A refusal can record what the task now waits on (#6562); show it
        // without waiting for a board reload, which the open drawer defers.
        const refusedCard = json.card;
        if (refusedCard) setCards((prev) => prev.map((candidate) => candidate.id === id ? refusedCard : candidate));
        throw new Error(message);
      }
      const updatedCard = json.card;
      if (updatedCard) {
        setCards((prev) => prev.map((candidate) => candidate.id === id ? updatedCard : candidate));
      }
      onSessionsChanged();
      return {
        sessionId: json.sessionId,
        familiarId: json.familiarId ?? null,
        initialPrompt: json.initialPrompt,
        initialModelOverride: json.initialModelOverride,
        bridge: json.bridge,
      };
    } catch (err) {
      setChatLinkError(err instanceof Error ? err.message : "failed to open task work");
      setChatLinkErrorCardId(id);
      return null;
    } finally {
      setChatLinkingId(null);
    }
  };

  const openTaskWork = async (id: string) => {
    const card = cards.find((candidate) => candidate.id === id);
    if (!card) return;
    // Project-backed sessions must still traverse the board-chat endpoint so
    // a grant revoked after the session was created cannot be reopened from
    // the Board without a fresh authorization check. Unscoped legacy cards
    // have no project boundary to revalidate and can keep the direct path.
    const openLinkedSessionDirectly = (sessionId: string) => {
      if (isMobile) {
        const linkedSession = sessions.find((session) => session.id === sessionId);
        onJumpToSession?.(sessionId, linkedSession?.familiarId ?? card.familiarId ?? null);
        return;
      }
      setSelectedCardId(null);
      pendingWorkFocusIdRef.current = id;
      setWorkCardId(id);
    };
    const unscopedSession = card.sessionId && !card.projectId ? card.sessionId : null;
    // A session the endpoint reserved itself (`nativeSessionId`) goes back
    // through it, because only the endpoint can hand back a first prompt that
    // never landed (#6562). If the endpoint refuses (a runtime that changed
    // since, a busy start), the task opens directly, as it did before.
    const reservedUnscoped = unscopedSession !== null && card.nativeSessionId === unscopedSession;
    if (unscopedSession && !reservedUnscoped) {
      openLinkedSessionDirectly(unscopedSession);
      return;
    }
    if (unscopedSession && !card.cwd) {
      openLinkedSessionDirectly(unscopedSession);
      return;
    }

    const project = card?.projectId ? chatProjectById(card.projectId, projects) : null;
    const started = await startTaskChat(id, project?.root);
    if (!started && unscopedSession) {
      setChatLinkError(null);
      setChatLinkErrorCardId(null);
      setChatLinkFolderConfirm(null);
      openLinkedSessionDirectly(unscopedSession);
      return;
    }
    if (!started) return;
    if (started.bridge === "native-chat" && started.initialPrompt) {
      setPendingBridgeStart({ cardId: id, sessionId: started.sessionId, initialPrompt: started.initialPrompt, initialModelOverride: started.initialModelOverride });
    }
    // Native Chat needs TaskWorkCockpit to hand the first prompt to ChatView.
    // Jumping straight to the mobile session view would discard that one-shot
    // handoff before a local conversation exists.
    if (isMobile && started.bridge !== "native-chat") {
      onJumpToSession?.(started.sessionId, started.familiarId);
      return;
    }
    setSelectedCardId(null);
    pendingWorkFocusIdRef.current = id;
    setWorkCardId(id);
  };

  // Honour `#work-<id>`: Chat's start page and the GitHub view send a native
  // task chat that still owes its first prompt here, because this work view
  // is what sends it once and dispatches the task (#6562). A parked prompt for
  // the card's current session opens directly; otherwise the normal start
  // runs, and the server hands the prompt back if it is still unsent.
  // The link waits for the first-use state: a start before it loads reads as
  // an unfinished introduction and falls back without asking the server.
  const openTaskWorkRef = useRef(openTaskWork);
  openTaskWorkRef.current = openTaskWork;
  const firstUseLoaded = firstUse.loaded;
  useEffect(() => {
    if (typeof window === "undefined" || !firstUseLoaded) return;
    const apply = () => {
      const id = taskWorkCardIdFromHash(window.location.hash);
      if (!id) return;
      const snapshot = cards.find((candidate) => candidate.id === id);
      if (!snapshot) return;
      replaceHistoryUrl(window.location.pathname + window.location.search);
      const handoff = takeTaskWorkHandoff(id);
      // A board snapshot from before the start doesn't show the reserved
      // session yet; the card the start returned does.
      const card = handoff?.card && snapshot.sessionId !== handoff.sessionId
        ? { ...snapshot, ...(handoff.card as Partial<Card>) }
        : snapshot;
      if (card !== snapshot) {
        setCards((prev) => prev.map((candidate) => candidate.id === id ? card : candidate));
      }
      if (handoff && card.sessionId === handoff.sessionId) {
        setPendingBridgeStart({
          cardId: id,
          sessionId: handoff.sessionId,
          initialPrompt: handoff.initialPrompt,
          initialModelOverride: handoff.initialModelOverride,
        });
        setSelectedCardId(null);
        pendingWorkFocusIdRef.current = id;
        setWorkCardId(id);
        return;
      }
      void openTaskWorkRef.current(id);
    };
    apply();
    window.addEventListener("hashchange", apply);
    return () => window.removeEventListener("hashchange", apply);
  }, [cards, firstUseLoaded]);

  // Recovery for a harness/runtime failure while starting a task chat: rebind
  // the card's familiar to the chosen adapter via /api/config, then re-run the
  // same task-chat start.
  const useHarnessForTaskChat = async (runtime: string) => {
    const id = chatLinkErrorCardId;
    if (!id || chatLinkingId !== null) return;
    const card = cards.find((candidate) => candidate.id === id);
    const familiarId = card?.familiarId ?? activeFamiliarId ?? familiars[0]?.id ?? null;
    if (!familiarId) return;
    try {
      const res = await fetch("/api/config", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          familiars: {
            [familiarId]: {
              harness: runtime,
              model: modelForRuntimeSwitch(runtime),
            },
          },
        }),
      });
      if (!res.ok) {
        setChatLinkError(`Could not switch harness (${res.status}).`);
        return;
      }
      // A task override names a model for the familiar's previous runtime.
      // Keep recovery portable across Codex, OpenClaw, Hermes, and registry
      // adapters by falling back to the newly selected harness's configured
      // default instead of forwarding a potentially incompatible model id.
      if (!(await patchCard(id, { modelOverride: null, modelOverrideHarness: null }))) {
        setChatLinkError("Could not clear the prior task model after switching harness.");
        return;
      }
      window.dispatchEvent(new Event("cave:familiars-refresh"));
      await openTaskWork(id);
    } catch {
      setChatLinkError("Could not switch harness.");
    }
  };
  // Confirm the refused project's folder in place (#6560): the same settings
  // route and Touch ID prompt. Only a confirmed folder re-runs the task chat.
  const confirmTaskFolderAndRetry = async () => {
    const id = chatLinkErrorCardId;
    const target = chatLinkFolderConfirm;
    if (!id || !target || target.message !== chatLinkError || chatLinkingId !== null || confirmingTaskFolder) return;
    // A newer task owns its error, actions and retry while this prompt is open.
    const attempt = taskChatAttemptRef.current;
    setConfirmingTaskFolder(true);
    try {
      const result = await confirmRoot(target.projectId);
      if (taskChatAttemptRef.current !== attempt) {
        return;
      }
      if (!result.ok) {
        // The banner is an alert region, so setting the error announces it.
        setChatLinkFolderConfirm({ message: result.error, projectId: target.projectId });
        setChatLinkError(result.error);
        return;
      }
      setChatLinkFolderConfirm(null);
      announce("Folder confirmed. Starting the task chat.", "polite");
      await openTaskWork(id);
    } finally {
      setConfirmingTaskFolder(false);
    }
  };
  const chatLinkFailure = chatLinkError ? parseHarnessFailure(chatLinkError) : null;
  const chatLinkConfirmsFolder = Boolean(
    chatLinkError && chatLinkErrorCardId && chatLinkFolderConfirm?.message === chatLinkError,
  );
  const workSession = workCard?.sessionId
    ? sessions.find((session) => session.id === workCard.sessionId) ?? null
    : null;
  const workFamiliar = workCard
    ? familiars.find((familiar) => familiar.id === (workSession?.familiarId ?? workCard.familiarId)) ?? null
    : null;

  if (workCard) {
    return (
      <TaskWorkCockpit
        card={workCard}
        familiar={workFamiliar}
        sessions={sessions}
        daemonRunning={daemonRunning}
        onClose={() => setWorkCardId(null)}
        onOpenDetails={() => {
          pendingWorkFocusIdRef.current = null;
          setWorkCardId(null);
          setSelectedCardId(workCard.id);
        }}
        onRefreshSessions={onSessionsChanged}
        onSessionsDeleted={onSessionsDeleted}
        onSessionDeleted={() => {
          setCards((previous) => previous.map((card) =>
            card.id === workCard.id ? { ...card, sessionId: null } : card));
          setWorkCardId(null);
        }}
        onUnlinkSession={() => patchCard(workCard.id, { sessionId: null })}
        initialPrompt={
          pendingBridgeStart?.cardId === workCard.id && pendingBridgeStart.sessionId === workCard.sessionId
            ? pendingBridgeStart.initialPrompt
            : null
        }
        initialModelOverride={
          pendingBridgeStart?.cardId === workCard.id && pendingBridgeStart.sessionId === workCard.sessionId
            ? pendingBridgeStart.initialModelOverride
            : undefined
        }
        onSlashCommand={onSlashFromChat}
        onOpenOnboarding={onOpenOnboarding}
        onOpenUrl={onOpenUrl}
      />
    );
  }

  return (
    <section className="board-shell">
      <SurfaceToolbar
        title="Tasks"
        className="board-header"
        search={activeTab === "tasks" ? (
          <BoardTokenSearch
            value={searchQuery}
            onChange={setSearchQuery}
            familiars={familiars}
            cards={cards}
            inputRef={searchRef}
          />
        ) : undefined}
        filters={(
          <>
            {queueSlot ? (
              <PageTabs
                className="board-header-tabs"

                ariaLabel="Tasks tabs"
                idPrefix="tasks"
                value={activeTab}
                onChange={selectActiveTab}
                items={[
                  { id: "tasks" as const, label: "Tasks" },
                  { id: "queue" as const, label: "Queue" },
                ]}
              />
            ) : null}
            {activeTab === "tasks" ? (
              <>
          {/* Grouping drives status columns (kanban) / status rows (table) when
              "Status", and swimlanes / grouped rows when "Familiar" or
              "Project". The Familiar option is dropped while the board is
              already scoped to one familiar, where it would be redundant. */}
          {showGroupToggle ? (
            <div className="board-group-toggle" role="group" aria-label={viewMode === "gantt" ? "Group Gantt by" : "Group tasks by"}>
            {viewMode === "gantt" ? (
              <>
                <button
                  type="button"
                  className={`board-group-toggle-btn${effectiveGanttGroup === "project" ? " board-group-toggle-btn--active" : ""}`}
                  onClick={() => setGanttGroup("project")}
                  aria-pressed={effectiveGanttGroup === "project"}
                >
                  Project
                </button>
                <button
                  type="button"
                  className={`board-group-toggle-btn${effectiveGanttGroup === "task" ? " board-group-toggle-btn--active" : ""}`}
                  onClick={() => setGanttGroup("task")}
                  aria-pressed={effectiveGanttGroup === "task"}
                >
                  Task
                </button>
                {showFamiliarGrouping ? (
                  <button
                    type="button"
                    className={`board-group-toggle-btn${effectiveGanttGroup === "familiar" ? " board-group-toggle-btn--active" : ""}`}
                    onClick={() => setGanttGroup("familiar")}
                    aria-pressed={effectiveGanttGroup === "familiar"}
                  >
                    Familiar
                  </button>
                ) : null}
              </>
            ) : (
              <>
            <button
              type="button"
              className={`board-group-toggle-btn${effectiveGroupBy === "status" ? " board-group-toggle-btn--active" : ""}`}
              onClick={() => setGroupBy("status")}
              aria-pressed={effectiveGroupBy === "status"}
            >
              Status
            </button>
            {showFamiliarGrouping ? (
              <button
                type="button"
                className={`board-group-toggle-btn${effectiveGroupBy === "familiar" ? " board-group-toggle-btn--active" : ""}`}
                onClick={() => setGroupBy("familiar")}
                aria-pressed={effectiveGroupBy === "familiar"}
              >
                Familiar
              </button>
            ) : null}
            <button
              type="button"
              className={`board-group-toggle-btn${effectiveGroupBy === "project" ? " board-group-toggle-btn--active" : ""}`}
              onClick={() => setGroupBy("project")}
              aria-pressed={effectiveGroupBy === "project"}
            >
              Project
            </button>
              </>
            )}
            </div>
          ) : null}

          {/* Kanban/Table toggle — hidden on phones; BoardCardStack
              replaces both at <768px (see render branch below). */}
          <div className="board-view-toggle hidden md:flex" role="group" aria-label="Tasks view mode">
            <button type="button" aria-label="Kanban view"
              className={`board-view-toggle-btn${viewMode === "kanban" ? " board-view-toggle-btn--active" : ""}`}
              onClick={() => setViewMode("kanban")}>
              <Icon name="ph:columns" width={14} />
            </button>
            <button type="button" aria-label="Table view"
              className={`board-view-toggle-btn${viewMode === "table" ? " board-view-toggle-btn--active" : ""}`}
              onClick={() => setViewMode("table")}>
              <Icon name="ph:rows" width={14} />
            </button>
            <button type="button" aria-label="Timeline view"
              className={`board-view-toggle-btn${viewMode === "gantt" ? " board-view-toggle-btn--active" : ""}`}
              onClick={() => setViewMode("gantt")}>
              <Icon name="ph:chart-bar-bold" width={14} />
            </button>
          </div>

          {/* Filter dropdown. Status sections are always listed, since every
              Kanban and phone layout draws status columns. Project sections
              are listed while grouped by project, or while one is hidden, so
              a hidden section can always be brought back (#6561). */}
          <BoardFilterMenu
            showProjects={(!isMobile && effectiveGroupBy === "project") || excludedProject.size > 0}
            statusOptions={STATUSES.map((st) => ({ id: st, label: STATUS_TOOLBAR_LABELS[st], checked: !excludedStatus.has(st) }))}
            projectOptions={projectFilterSections.map((p) => ({ id: p.key, label: p.label, checked: !excludedProject.has(p.key) }))}
            onToggleStatus={toggleStatusFilter}
            onToggleProject={toggleProjectFilter}
            onSelectAll={clearFilters}
            hiddenCount={filterCount}
          />
          {clearConfirm ? (
            <div className="board-clear-confirm" role="group" aria-label="Confirm clear done tasks">
              <CovenButton
                variant="destructive"
                density="compact"
                type="button"
                onClick={() => void handleClearDone()}
              >
                <Icon name="ph:trash" width={13} />
                Clear {doneCards.length} done
              </CovenButton>
              <CovenButton
                variant="outline"
                density="compact"
                type="button"
                onClick={() => setClearConfirm(false)}
              >
                Cancel
              </CovenButton>
            </div>
          ) : null}
          {toolbarDeleteConfirm && hasSelection ? (
            <div className="board-icon-wrap">
              <div className="board-confirm-scrim" onClick={() => setToolbarDeleteConfirm(false)} />
              <div className="board-confirm-pop" role="dialog" aria-label="Confirm delete tasks">
                <div className="board-confirm-title">Delete {selectionCount} {selectionCount === 1 ? "task" : "tasks"}?</div>
                <div className="board-confirm-desc">This removes them from the queue. Undo is available briefly.</div>
                <div className="board-confirm-actions">
                  <CovenButton variant="outline" density="compact" type="button" onClick={() => setToolbarDeleteConfirm(false)}>Cancel</CovenButton>
                  <CovenButton variant="destructive" density="compact" type="button" onClick={() => { bulkDelete(); setToolbarDeleteConfirm(false); }}>Delete</CovenButton>
                </div>
              </div>
            </div>
          ) : null}
              </>
            ) : null}
          </>
        )}
        trailingControl={<SurfaceFocusButton />}
        actions={activeTab === "tasks" ? [
          newTaskAction,
          ...(!isMobile && (viewMode === "kanban" || viewMode === "table") ? [{
            id: "select-tasks",
            label: cardSelect.selectMode ? "Stop selecting" : "Select tasks",
            placement: "visible" as const,
            icon: "ph:check-square" as const,
            active: cardSelect.selectMode,
            onSelect: () => cardSelect.setSelectMode(!cardSelect.selectMode),
          }] : []),
          {
            id: "clear-or-delete-tasks",
            label: cardSelect.selectMode ? "Delete selected" : "Clear done",
            placement: "overflow",
            icon: "ph:trash",
            disabled: cardSelect.selectMode ? !hasSelection : doneCards.length === 0,
            onSelect: () => {
              if (cardSelect.selectMode) {
                if (hasSelection) setToolbarDeleteConfirm(true);
              } else if (doneCards.length > 0) {
                setClearConfirm(true);
              }
            },
          },
        ] : [newTaskAction]}
        overflowAriaLabel="More task actions"
      />

      {activeTab === "queue" && queueSlot ? (
        <div
          role="tabpanel"
          id="tasks-panel-queue"
          aria-labelledby="tasks-tab-queue"
          className="min-h-0 flex-1 overflow-hidden"
        >
          {queueSlot}
        </div>
      ) : null}

      {/* The board body stays mounted while the queue tab shows (polls keep
          state warm for the switch back); display:contents preserves the
          shell's flex layout when visible. */}
      <div style={{ display: activeTab === "queue" ? "none" : "contents" }}>
      {error && (
        <div
          role="alert"
          className="flex items-center justify-between gap-3 border-b border-[color-mix(in_oklch,var(--color-danger)_35%,transparent)] bg-[color-mix(in_oklch,var(--color-danger)_10%,var(--bg-base))] px-5 py-1.5 text-xs text-[var(--color-danger)]"
        >
          <span className="flex min-w-0 items-center gap-1.5">
            <Icon name="ph:warning-circle" width={13} className="shrink-0" aria-hidden />
            <span className="min-w-0 truncate">{error}</span>
          </span>
          <Button variant="secondary" size="xs" leadingIcon="ph:arrow-clockwise" onClick={() => void load({ force: true })}>
            Retry
          </Button>
        </div>
      )}
      {!error && stale && (
        <div
          role="status"
          className="flex items-center justify-between gap-3 border-b border-[color-mix(in_oklch,var(--color-warning)_35%,transparent)] bg-[color-mix(in_oklch,var(--color-warning)_12%,var(--bg-base))] px-5 py-1.5 text-xs text-[var(--color-warning)]"
        >
          <span className="flex min-w-0 items-center gap-1.5">
            <Icon name="ph:clock-countdown" width={13} className="shrink-0" aria-hidden />
            <span className="min-w-0 truncate">Refresh is failing — showing earlier data.</span>
          </span>
          <Button variant="secondary" size="xs" leadingIcon="ph:arrow-clockwise" onClick={() => void load({ force: true })}>
            Retry
          </Button>
        </div>
      )}
      {chatLinkError && (
        <div
          role="alert"
          className="flex flex-wrap items-center gap-1.5 border-b border-[color-mix(in_oklch,var(--color-warning)_35%,transparent)] bg-[color-mix(in_oklch,var(--color-warning)_12%,var(--bg-base))] px-5 py-1.5 text-xs text-[var(--color-warning)]"
        >
          <Icon name="ph:warning-circle" width={13} className="shrink-0" aria-hidden />
          <span className="min-w-0 flex-1 truncate">{chatLinkError}</span>
          {chatLinkConfirmsFolder ? (
            <Button
              variant="secondary"
              size="xs"
              leadingIcon="ph:seal-check"
              loading={confirmingTaskFolder}
              disabled={chatLinkingId !== null}
              onClick={() => void confirmTaskFolderAndRetry()}
            >
              Confirm folder
            </Button>
          ) : null}
          {chatLinkFailure && chatLinkErrorCardId ? (
            <HarnessFixActions
              failure={chatLinkFailure}
              busy={chatLinkingId !== null}
              onUseHarness={useHarnessForTaskChat}
            />
          ) : null}
        </div>
      )}
      {clearedBanner && (
        <div
          role="status"
          className="flex items-center justify-between gap-3 border-b border-[color-mix(in_oklch,var(--color-success)_30%,transparent)] bg-[color-mix(in_oklch,var(--color-success)_10%,var(--bg-base))] px-5 py-1.5 text-xs text-[var(--text-secondary)]"
        >
          <span className="flex min-w-0 items-center gap-1.5">
            <Icon name="ph:check-circle" width={13} className="shrink-0" aria-hidden />
            <span className="min-w-0 truncate">
              Cleared {clearedBanner.snapshot.length} done task{clearedBanner.snapshot.length === 1 ? "" : "s"}
            </span>
          </span>
          <Button variant="secondary" size="xs" leadingIcon="ph:arrow-counter-clockwise" onClick={() => void handleUndoClear()}>
            Undo
          </Button>
        </div>
      )}
      {rescheduleUndo && (
        <div
          role="status"
          className="flex items-center justify-between gap-3 border-b border-[color-mix(in_oklch,var(--accent-presence)_30%,transparent)] bg-[color-mix(in_oklch,var(--accent-presence)_10%,var(--bg-base))] px-5 py-1.5 text-xs text-[var(--text-secondary)]"
        >
          <span className="flex min-w-0 items-center gap-1.5">
            <Icon name="ph:calendar-blank" width={13} className="shrink-0" aria-hidden />
            <span className="min-w-0 truncate">
              Rescheduled “{rescheduleUndo.title}”
            </span>
          </span>
          <Button variant="secondary" size="xs" leadingIcon="ph:arrow-counter-clockwise" onClick={handleUndoReschedule}>
            Undo
          </Button>
        </div>
      )}
      {actionError && (
        <div
          role="alert"
          className="flex items-center justify-between gap-3 border-b border-[color-mix(in_oklch,var(--color-warning)_35%,transparent)] bg-[color-mix(in_oklch,var(--color-warning)_12%,var(--bg-base))] px-5 py-1.5 text-xs text-[var(--color-warning)]"
        >
          <span className="flex min-w-0 items-center gap-1.5">
            <Icon name="ph:warning-circle" width={13} className="shrink-0" aria-hidden />
            <span className="min-w-0 truncate">{actionError}</span>
          </span>
          <button
            type="button"
            onClick={() => setActionError(null)}
            aria-label="Dismiss"
            className="focus-ring shrink-0 rounded p-0.5 text-[var(--color-warning)] transition-opacity hover:opacity-70"
          >
            <Icon name="ph:x-bold" width={11} aria-hidden />
          </button>
        </div>
      )}

      {/* Content */}
      <div ref={viewAreaRef} className="[flex:1]! [min-height:0]! [overflow:hidden]! [display:flex]! [flex-direction:column]!">
        {cardSelect.selectMode && (
          <div className="px-5 pt-3">
            <SelectionToolbar
              allSelected={cardSelect.allSelected(filtered)}
              count={cardSelect.selectedCount}
              onToggleSelectAll={() => cardSelect.toggleSelectAll(filtered)}
              onCancel={cardSelect.exit}
            >
              <label className="sr-only" htmlFor="board-bulk-move">Move selected tasks to status</label>
              <StandardSelect<CardStatus | "">
                id="board-bulk-move"
                label="Move selected tasks to status"
                disabled={bulkBusy || cardSelect.selectedCount === 0}
                value=""
                onChange={(next) => { if (next) void bulkMove(next); }}
                className="h-6 box-border rounded border border-[var(--border-hairline)] bg-[var(--bg-base)] px-1.5 text-[length:var(--text-xs)] text-[var(--text-secondary)] disabled:opacity-50"
                options={[
                  { value: "", label: "Move to…", disabled: true },
                  ...STATUSES.map((s) => ({ value: s, label: STATUS_LABELS[s] })),
                ]}
                placeholder="Move to…"
              />
              <label className="sr-only" htmlFor="board-bulk-assign">Assign selected tasks to a familiar</label>
              <StandardSelect
                id="board-bulk-assign"
                label="Assign selected tasks to a familiar"
                disabled={bulkBusy || cardSelect.selectedCount === 0}
                value=""
                onChange={(next) => { if (next) void bulkAssign(next); }}
                className="h-6 box-border rounded border border-[var(--border-hairline)] bg-[var(--bg-base)] px-1.5 text-[length:var(--text-xs)] text-[var(--text-secondary)] disabled:opacity-50"
                options={[
                  { value: "", label: "Assign to…", disabled: true },
                  ...familiars.map((f) => ({ value: f.id, label: f.display_name })),
                ]}
                placeholder="Assign to…"
              />
              <label className="sr-only" htmlFor="board-bulk-priority">Set priority of selected tasks</label>
              <StandardSelect<CardPriority | "">
                id="board-bulk-priority"
                label="Set priority of selected tasks"
                disabled={bulkBusy || cardSelect.selectedCount === 0}
                value=""
                onChange={(next) => { if (next) void bulkSetPriority(next); }}
                className="h-6 box-border rounded border border-[var(--border-hairline)] bg-[var(--bg-base)] px-1.5 text-[length:var(--text-xs)] text-[var(--text-secondary)] disabled:opacity-50"
                options={[
                  { value: "", label: "Priority…", disabled: true },
                  ...PRIORITIES.map((p) => ({ value: p, label: PRIORITY_LABELS[p] })),
                ]}
                placeholder="Priority…"
              />
              <form
                className="inline-flex items-center gap-1"
                onSubmit={(e) => { e.preventDefault(); void bulkAddLabel(labelDraft); }}
              >
                <CovenInput
                  density="compact"
                  list="board-bulk-label-options"
                  value={labelDraft}
                  onChange={(e) => setLabelDraft(e.target.value)}
                  placeholder="Add label…"
                  aria-label="Add a label to selected tasks"
                  disabled={bulkBusy || cardSelect.selectedCount === 0} className="w-24"
                />
                <datalist id="board-bulk-label-options">
                  {bulkLabelOptions.map((l) => <option key={l} value={l} />)}
                </datalist>
                <button
                  type="submit"
                  disabled={bulkBusy || cardSelect.selectedCount === 0 || !labelDraft.trim()}
                  title="Add this label to the selected tasks"
                  className="focus-ring h-6 box-border inline-flex items-center gap-1 rounded border border-[var(--border-hairline)] bg-[var(--bg-base)] px-1.5 text-[length:var(--text-xs)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] disabled:opacity-50"
                >
                  <Icon name="ph:tag-bold" width={11} aria-hidden />
                  Label
                </button>
              </form>
              <button
                type="button"
                disabled={bulkBusy || cardSelect.selectedCount === 0}
                onClick={() => void bulkDelete()}
                className="focus-ring h-6 box-border inline-flex items-center gap-1 rounded border border-[var(--color-danger)]/50 bg-[var(--color-danger)]/10 px-1.5 text-[length:var(--text-xs)] text-[var(--color-danger)] hover:bg-[var(--color-danger)]/15 disabled:opacity-50"
              >
                <Icon name="ph:trash-bold" width={11} aria-hidden />
                {bulkBusy ? "Working…" : `Delete${cardSelect.selectedCount ? ` ${cardSelect.selectedCount}` : ""}`}
              </button>
            </SelectionToolbar>
          </div>
        )}
        {!hasLoaded && !error ? (
          <div className="h-full min-h-0" role="status" aria-label="Loading tasks">
            {viewMode === "kanban" ? (
              <BoardKanbanSkeleton />
            ) : (
              <div className="p-4">
                <SkeletonRows count={8} />
              </div>
            )}
          </div>
        ) : cards.length === 0 && !error ? (
          <div className="flex h-full items-center justify-center p-6">
            <div className="max-w-md rounded-xl border border-dashed border-[var(--border-hairline)] bg-[var(--bg-raised)]/35 p-6 text-center">
              <span className="mx-auto mb-3 grid h-10 w-10 place-items-center rounded-md border border-[var(--border-hairline)] bg-[var(--bg-base)] text-[var(--text-muted)]">
                <Icon name="ph:kanban" width={18} aria-hidden />
              </span>
              <h2 className="text-[length:var(--text-md)] font-semibold text-[var(--text-primary)]">Queue your first task</h2>
              <p className="mt-2 text-[length:var(--text-sm)] leading-5 text-[var(--text-muted)]">
                The task board collects work in flight across your familiars. Add a task and assign it to whoever should pick it up &mdash; chat threads can link back to it later.
              </p>
              <button
                type="button"
                onClick={() => { setModalDefaultStatus("backlog"); setModalOpen(true); }}
                className="mt-4 inline-flex h-8 items-center gap-1.5 rounded-md bg-[var(--accent-presence)] px-3 text-[length:var(--text-sm)] font-medium text-[var(--accent-presence-foreground)] transition-opacity hover:opacity-85"
              >
                <Icon name="ph:plus-bold" width={12} />
                New task
              </button>
            </div>
          </div>
        ) : filtered.length === 0 && !error ? (
          // The board has cards, but the active search/scope hides them all.
          // Every view mode lands here so the kanban no longer silently shows
          // empty columns when nothing matches.
          <div className="flex h-full items-center justify-center p-6">
            {filterCount > 0 ? (
              <EmptyState
                icon="ph:funnel"
                headline="No tasks match your filters"
                subtitle={searchQuery.trim()
                  ? `Nothing in the sections you’re showing matches “${searchQuery.trim()}”.`
                  : "The Filter menu is hiding every section that has tasks in it."}
                actions={
                  <>
                    <Button leadingIcon="ph:funnel" onClick={clearFilters}>
                      Show all sections
                    </Button>
                    {searchQuery.trim() ? (
                      <Button variant="ghost" leadingIcon="ph:x" onClick={() => setSearchQuery("")}>
                        Clear search
                      </Button>
                    ) : null}
                  </>
                }
              />
            ) : searchQuery.trim() ? (
              <EmptyState
                icon="ph:magnifying-glass"
                headline="No tasks match your search"
                subtitle={`Nothing matches “${searchQuery.trim()}”. Try a different term or clear the search.`}
                actions={
                  <Button leadingIcon="ph:x" onClick={() => setSearchQuery("")}>
                    Clear search
                  </Button>
                }
              />
            ) : (
              <EmptyState
                icon="ph:kanban"
                headline="No tasks for this familiar yet"
                subtitle="Switch scope from the familiar menu, or add a task for this one."
                actions={
                  <Button
                    leadingIcon="ph:plus"
                    onClick={() => { setModalDefaultStatus("backlog"); setModalOpen(true); }}
                  >
                    New task
                  </Button>
                }
              />
            )}
          </div>
        ) : isMobile ? (
          <BoardCardStack cards={filtered} familiars={familiars} sessions={sessions}
            hiddenStatuses={excludedStatus}
            selectedCardId={selectedCardId}
            onSelect={setSelectedCardId}
            onMoveStatus={moveCardToStatus}
            onNewCard={(status) => { setModalDefaultStatus(status); setModalOpen(true); }}
            onOpenTaskChat={openTaskWork}
            chatLinkingId={chatLinkingId} />
        ) : viewMode === "kanban" ? (
          <BoardKanban cards={filtered} familiars={familiars} projects={projects} sessions={sessions}
            hiddenStatuses={excludedStatus}
            groupBy={effectiveGroupBy} selectedCardId={selectedCardId}
            onSelect={setSelectedCardId} onMoveStatus={moveCardToStatus}
            selectMode={cardSelect.selectMode} isSelected={cardSelect.isSelected} onToggleSelect={cardSelect.toggle}
            onNewCard={(status) => { setModalDefaultStatus(status); setModalOpen(true); }}
            rewardCardId={rewardCardId}
            wipLimits={wipLimits} onSetWipLimit={setWipLimitFor}
            onQuickAdd={quickAdd}
            onJumpToSession={(sessionId, familiarId) => {
              const task = cards.find((card) => card.sessionId === sessionId);
              if (task) {
                void openTaskWork(task.id);
                return;
              }
              onJumpToSession?.(sessionId, familiarId);
            }}
            onOpenTaskChat={openTaskWork}
            chatLinkingId={chatLinkingId} />
        ) : viewMode === "gantt" ? (
          <BoardGantt cards={filtered} familiars={familiars} projects={projects}
            selectedCardId={selectedCardId}
            onSelect={setSelectedCardId}
            onPatch={patchCard}
            groupMode={effectiveGanttGroup} />
        ) : (
          <BoardTable cards={filtered} familiars={familiars} projects={projects}
            groupBy={effectiveGroupBy} selectedCardId={selectedCardId}
            sortKey={tableSortKey} sortDir={tableSortDir}
            onSortChange={(key, direction) => { setTableSortKey(key); setTableSortDir(direction); }}
            onSelect={setSelectedCardId}
            selectMode={cardSelect.selectMode} isSelected={cardSelect.isSelected} onToggleSelect={cardSelect.toggle}
            onPatch={patchCard} />
        )}
      </div>

      {/* Inspector drawer */}
      {selectedCard && (
        <BoardInspector
          // Remount per card: the drawer's title/notes are uncontrolled
          // (defaultValue + save-on-blur), so switching cards while open must
          // reset them — otherwise a blur writes card A's text onto card B.
          key={selectedCard.id}
          card={selectedCard} familiars={familiars} sessions={sessions} projects={projects}
          onClose={() => setSelectedCardId(null)}
          onPatch={patchCard}
          onMoveStatus={moveCardToStatus}
          onDelete={removeCard}
          onCardReplaced={(next) => setCards((prev) => prev.map((c) => (c.id === next.id ? next : c)))}
          onOpenTaskWork={openTaskWork}
          onOpenUrl={onOpenUrl}
          chatLinking={chatLinkingId === selectedCard.id}
          chatLinkError={chatLinkingId === null && !selectedCard.sessionId ? chatLinkError : null}
          onConfirmFolder={
            chatLinkConfirmsFolder && chatLinkErrorCardId === selectedCard.id
              ? confirmTaskFolderAndRetry
              : undefined
          }
          confirmingFolder={confirmingTaskFolder}
          onUseHarnessFix={
            chatLinkErrorCardId === selectedCard.id ? useHarnessForTaskChat : undefined
          }
        />
      )}

      {deletePending ? (
        <UndoToast
          key={deletePending.id}
          message={`Deleted ${deletePending.label}`}
          undoAriaLabel="Undo delete"
          onUndo={() => { announce(`Restored ${deletePending.label}.`); undoCardDelete(); }}
          onDismiss={commitCardDelete}
        />
      ) : null}
      </div>
      <NewCardModal open={modalOpen} onClose={() => setModalOpen(false)}
        familiars={familiars} sessions={sessions}
        defaultStatus={modalDefaultStatus} defaultFamiliarId={activeFamiliarId}
        onCreate={async (draft) => {
          await create(draft);
          if (activeTab === "queue") selectActiveTab("tasks");
        }} />
    </section>
  );
}
