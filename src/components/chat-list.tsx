"use client";

import { toggleSetMember } from "@/lib/toggle-set-member";
import "@/styles/chat-list.css";
import { ChatGroupChatButton } from "@/components/chat-phone-header-controls";

import { Fragment, Suspense, lazy, useMemo, useState, useEffect, useRef, useCallback } from "react";
import type { Familiar, SessionRow } from "@/lib/types";
import { stripLeadingTrailingEmoji, disambiguateSessionTitles } from "@/lib/cave-chat-titles";
import { Icon } from "@/lib/icon";
import { modelIcon, modelLabel } from "@/lib/model-label";
import { useKeySymbols } from "@/lib/platform-keys";
import { useIsMobile, useIsCoarsePointer, useIsPhone } from "@/lib/use-viewport";
import { useOwnPageHeading } from "@/components/page-heading";
import { OriginChip } from "@/components/ui/origin-chip";
import { SessionStatusPill } from "@/components/ui/session-status-pill";
import { truncateBranch } from "@/lib/truncate-middle";
import { sessionPrStatus } from "@/lib/session-pr-status";
import { requestDebugOpen } from "@/lib/chat-debug-store";
import { UndoToast } from "@/components/ui/undo-toast";
import { Button } from "@/components/ui/button";
import { SearchField } from "@opencoven/ui/components/search-field";
import { IconButton } from "@/components/ui/icon-button";
import { requestGlobalSearch } from "@/lib/global-search-request";
import { SkeletonRows } from "@/components/ui/skeleton";
import { EmptyState } from "@/components/ui/empty-state";
import { OverflowMenu } from "@/components/ui/overflow-menu";
import { Popover, PopoverBody, PopoverItem, PopoverSeparator } from "@/components/ui/popover";
import { useUndoDelete } from "@/lib/use-undo-delete";
import {
  cancelHoverPrefetch,
  hoverPrefetchConversation,
  prefetchConversation,
} from "@/lib/conversation-cache";
import { successfulSessionIds } from "@/lib/session-list-deletes";
import { FamiliarAvatar } from "@/components/familiar-avatar";
import { useResolvedFamiliars } from "@/lib/familiar-resolve";
import { relativeTime } from "@/lib/relative-time";
import { useMinuteTick } from "@/lib/use-minute-tick";
import { useDateTimePrefs, formatDate, type DateTimePrefs } from "@/lib/datetime-format";
import {
  createChatProjectIndex,
  type ChatProjectGroup,
} from "@/lib/chat-projects";
import {
  deriveChatListProjectGroups,
  withoutArchivedChatSessions,
} from "@/lib/chat-list-grouping";
import {
  NO_PROJECT_ORGANIZATION,
  chatProjectOrganizationGroups,
} from "@/lib/project-organizations";
import { useProjectOverrides } from "@/lib/use-project-overrides";
import { useProjects } from "@/lib/use-projects";
import { scopeChatBrowseSessions, type ChatBrowseScope } from "@/lib/chat-browse-scope";
import {
  applyProjectScope,
  normalizeSelection,
  selectionKey,
  type ProjectSelection,
} from "@/lib/chat-project-selection";
import {
  sortPinnedFirst,
  toggleStoredPinnedSession,
} from "@/lib/chat-session-prefs";
import { usePinnedSessions } from "@/lib/use-pinned-sessions";
import {
  applyManualOrder,
  mergeVisibleOrder,
  partitionPinnedFirst,
  readSessionOrder,
  writeSessionOrder,
} from "@/lib/chat-session-order";
import {
  DndContext,
  PointerSensor,
  KeyboardSensor,
  useSensor,
  useSensors,
  closestCenter,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  arrayMove,
  sortableKeyboardCoordinates,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { ChatListSection, HighlightedSnippet, SortableChatListItem } from "./chat-list-primitives";
import { ChatRowTitle } from "./chat-row-title";
import { filterChatListRows, visibleChatSessions } from "@/lib/chat-list-model";
import {
  CHAT_GROUP_BY_KEY,
  deriveChatDaySections,
  normalizeChatGroupBy,
  CHAT_COLLAPSED_PROJECTS_KEY,
  parseCollapsedProjectGroups,
  serializeCollapsedProjectGroups,
  sessionCountLine,
  type ChatSessionGroupBy,
} from "@/lib/chat-session-grouping";
import {
  CHAT_SESSION_STATUS,
  CHAT_SESSION_STATUS_ORDER,
  chatSessionStatusKey,
  chatStatusChipDisabled,
  countChatSessionStatuses,
  filterChatRowsByStatus,
  type ChatSessionStatusFilter,
} from "@/lib/chat-session-status";
import { groupChatRowsByActivity } from "@/lib/chat-session-activity";
import { failedTargets, type BroadcastResult } from "@/lib/chat-broadcast";
import { ChatBroadcastComposer } from "@/components/chat-broadcast-composer";
import {
  CHAT_SESSION_KIND,
  CHAT_SESSION_KIND_ORDER,
  countChatSessionKinds,
  filterChatRowsByKind,
  type ChatSessionKindFilter,
} from "@/lib/chat-session-kind";
import {
  CHAT_SESSION_SORT_HEADING,
  CHAT_SESSION_SORT_KEY,
  CHAT_SESSION_SORT_LABEL,
  CHAT_SESSION_SORT_ORDER,
  chatSessionDurationMs,
  formatChatSessionDuration,
  normalizeChatSessionSort,
  sortChatSessionRows,
  type ChatSessionSort,
} from "@/lib/chat-session-sort";

const FlowExecutionsDialog = lazy(() => import("./flow-executions-dialog").then((module) => ({
  default: module.FlowExecutionsDialog,
})));

type Props = {
  familiar: Familiar | null;
  familiars?: Familiar[];
  sessions: SessionRow[];
  browseScope?: ChatBrowseScope;
  /** There are chats, and the scope hides them all. */
  chatsOutsideScope?: boolean;
  selection: ProjectSelection;
  onSelectionChange: (selection: ProjectSelection) => void;
  daemonRunning?: boolean;
  onOpen: (sessionId: string, familiarId?: string | null, findQuery?: string) => void;
  onNewChat: (
    projectRoot?: string,
    familiarId?: string | null,
    runtimeHost?: string | null,
  ) => void;
  onSessionsChanged?: () => void;
  onSessionsDeleted: (sessionIds: readonly string[]) => void;
  /** Open a URL in the in-app browser (the PR-status badge's click-through).
   *  Falls back to a new tab when absent. */
  onOpenUrl?: (url: string) => void;
  /** false while the workspace's first /api/sessions/list fetch is in
   *  flight — gates the list on a skeleton instead of flashing the
   *  "no chats yet" empty state. Defaults true for callers that load
   *  sessions before mounting. */
  sessionsLoaded?: boolean;
  /** The last session-list load failed. With no rows this swaps the "Ready
   *  for a new thread" empty state for a can't-load state — a failed list is
   *  not evidence there are no chats (cave-x6k5). */
  sessionsError?: boolean;
  /** When true, drops the toolbar (All/Active, group-by, count) so the list
   *  fits in a narrow companion panel (e.g. the Browser right-rail) — a
   *  companion panel has no width for it. */
  compact?: boolean;
};

// Stable three-choice grouping config for the Sessions toolbar's segmented
// control: ids are already the canonical ChatSessionGroupBy values, so the
// control writes straight into the persisted groupBy state (none → "Flat",
// project → "Project", date → "Date").
const CHAT_GROUP_BY_OPTIONS: ReadonlyArray<{
  id: ChatSessionGroupBy;
  label: string;
  title: string;
}> = [
  { id: "none", label: "Flat", title: "No grouping" },
  { id: "project", label: "Project", title: "Group by project" },
  { id: "date", label: "Date", title: "Group by date" },
];

function chatDate(iso: string, prefs: DateTimePrefs): string {
  // Absolute session date — honors the user's date-order preference
  // (month-first "Jun 19, 2026" vs day-first "19 Jun 2026") set in Settings.
  return formatDate(iso, prefs, { year: true });
}

/** Repo name — last non-empty path segment. */
function repoName(p: string): string {
  if (!p) return "";
  const parts = p.replace(/\\/g, "/").split("/").filter(Boolean);
  return parts[parts.length - 1] ?? p;
}

// The row's status now renders as a labelled pill with a glyph
// (chat-session-status.ts), so the dot/preview style map this file used to
// carry has nothing left to style — a colour with no label was the thing the
// pill replaced.

// ── Content search (CHAT-D9-02) ───────────────────────────────────────────────
// Title filtering stays instant/local; conversation bodies are searched
// server-side (debounced) and surface as a secondary "In conversations"
// section beneath the title-filtered rows.

type ContentSearchHit = {
  sessionId: string;
  title?: string;
  snippet: string;
  matchCount: number;
};


// ── Main component ────────────────────────────────────────────────────────────

const NO_ARCHIVED_ROWS: SessionRow[] = [];

async function deleteConversationRequest(sessionId: string): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const res = await fetch(`/api/chat/conversation/${encodeURIComponent(sessionId)}`, { method: "DELETE" });
    const json = await res.json().catch(() => ({ ok: false }));
    if (!res.ok || !json.ok) {
      return { ok: false, error: json.error ?? "delete failed" };
    }
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "delete failed" };
  }
}

async function patchSessionArchiveRequest(
  sessionId: string,
  patch: Record<string, unknown>,
  fallbackError: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const res = await fetch(`/api/sessions/${encodeURIComponent(sessionId)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    });
    const json = await res.json().catch(() => ({ ok: false }));
    if (!res.ok || !json.ok) {
      return { ok: false, error: json.error ?? fallbackError };
    }
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : fallbackError };
  }
}

export function ChatList({ familiar, familiars = [], sessions, browseScope, chatsOutsideScope = false, selection, onSelectionChange, onOpen, onNewChat, onSessionsChanged, onSessionsDeleted, onOpenUrl, sessionsLoaded = true, sessionsError = false, compact = false }: Props) {
  // Keeps the "Xm ago" labels current without a data refresh — and, since the
  // activity bands are computed from the same clock, keeps a session that ages
  // out of "Today" from sitting under the wrong header until the list reloads.
  const minuteTick = useMinuteTick();
  // The list draws its own "Chats" h1 outside the compact layout; while it
  // does, the workspace shell drops its hidden "Chat" h1 (#6781).
  useOwnPageHeading(!compact);
  // Scope the project rail to what the active familiar is granted; with no
  // active familiar (all-familiars view) this loads every project as before.
  const { projects } = useProjects({ familiarId: familiar?.id ?? null });
  const projectOverrides = useProjectOverrides();
  const dtPrefs = useDateTimePrefs();
  const [error, setError] = useState<string | null>(null);
  const [flowRunsOpen, setFlowRunsOpen] = useState(false);
  // Two-step delete: first trash click arms the row (inline Cancel/Delete
  // confirm replaces the row actions); only the explicit Delete commits.
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [collapsedSections, setCollapsedSections] = useState<Set<string>>(() => new Set());
  const toggleSection = useCallback((key: string) => {
    setCollapsedSections((prev) => toggleSetMember(prev, key));
  }, []);
  // Project groups collapsed in "Group by project", keyed like the group's
  // selection key and kept across reloads.
  const [collapsedProjects, setCollapsedProjects] = useState<Set<string>>(() => new Set());
  const toggleProjectGroup = useCallback((key: string) => {
    setCollapsedProjects((prev) => toggleSetMember(prev, key));
  }, []);
  // Status filter — the counted chip row above the list (cave-n3jg2). Replaces
  // the old All/Active segmented control: "Active" was one of five states the
  // daemon actually reports, so it could never answer "what failed?".
  const [statusFilter, setStatusFilter] = useState<ChatSessionStatusFilter>("all");
  // Work-kind filter — exclusive options in the toolbar overflow menu: narrow
  // the list to Board-task chats or to chats whose work reached GitHub.
  const [kindFilter, setKindFilter] = useState<ChatSessionKindFilter>("all");
  // Reading order for the list. "recent" additionally groups into activity
  // bands (Active now / Today / …); the other three are flat named orders.
  const [sessionSort, setSessionSort] = useState<ChatSessionSort>("recent");
  const [sortOpen, setSortOpen] = useState(false);
  // Pins are Cave-local UI state (localStorage) shared across every chat
  // surface through one subscribable store — the daemon never learns about
  // them, and no surface holds a private copy that could clobber another's.
  const pinnedIds = usePinnedSessions();
  const pinnedIdSet = useMemo(() => new Set(pinnedIds), [pinnedIds]);
  const [sessionOrder, setSessionOrder] = useState<string[]>([]);
  // Archived rows are excluded server-side by /api/sessions/list; the toggle
  // opts into them with its own includeArchived fetch (the workspace's list
  // poll stays archive-free).
  const [showArchived, setShowArchived] = useState(false);
  // Tagged with the familiar they were fetched for (#5594), so a switch never
  // shows the previous familiar's archive while the new one loads.
  const [archived, setArchived] = useState<{ familiarId: string | null; rows: SessionRow[] }>({ familiarId: null, rows: [] });
  const archivedRows = archived.familiarId === (familiar?.id ?? null) ? archived.rows : NO_ARCHIVED_ROWS;
  const [archivedState, setArchivedState] = useState<"loading" | "ready" | "error">("loading");
  const [archivingId, setArchivingId] = useState<string | null>(null);
  const [archiveNonce, setArchiveNonce] = useState(0);
  // Bulk-select: pick several chats and delete/archive them in one pass. Resets
  // when the active familiar changes so stale ids never linger.
  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [bulkBusy, setBulkBusy] = useState(false);
  // Broadcast (cave-g7yg6) — one message into every selected chat. The fan-out,
  // its concurrency ceiling and the per-target result all live on
  // /api/chat/broadcast; this surface only picks the targets and renders the
  // outcome.
  const [broadcastOpen, setBroadcastOpen] = useState(false);
  const [broadcastState, setBroadcastState] = useState<Record<string, "sent" | "failed">>({});
  // Bulk delete is deferred + undoable: rows hide immediately, the DELETEs fire
  // only after the undo window, and Undo restores the batch.
  const { pending: deletePending, scheduleDelete: scheduleBulkDelete, undo: undoBulkDelete, commit: commitBulkDelete } = useUndoDelete<SessionRow[]>();
  // Content search (CHAT-D9-02) — hits from /api/chat/search for the current
  // query; cleared the moment the query drops below the 2-char threshold.
  const [contentHits, setContentHits] = useState<ContentSearchHit[]>([]);
  const [contentLoading, setContentLoading] = useState(false);
  const [activeId, setActiveId] = useState<string | null>(null);
  // Toolbar group-by (none / project / date), persisted as a plain string.
  const [groupBy, setGroupBy] = useState<ChatSessionGroupBy>("none");
  const clearSessionFilters = useCallback(() => {
    setSearch("");
    setStatusFilter("all");
    setKindFilter("all");
    onSelectionChange("all");
    setShowArchived(false);
  }, [onSelectionChange]);
  useEffect(() => {
    clearSessionFilters();
    setSelectMode(false);
    setSelectedIds(new Set());
  }, [clearSessionFilters, familiar?.id]);
  const [listPrefsHydrated, setListPrefsHydrated] = useState(false);
  const listPrefsLoadedRef = useRef(false);
  const searchRef = useRef<HTMLInputElement>(null);
  const sortAnchorRef = useRef<HTMLButtonElement>(null);
  const keys = useKeySymbols();
  const isMobile = useIsMobile();
  const isPhone = useIsPhone();
  // Touch devices can't hover-reveal the per-row controls, and rendering all
  // five permanently (the old .touch-always-visible behaviour) ate most of
  // each row — one ⋯ menu carries them instead.
  const coarsePointer = useIsCoarsePointer();
  const allFamiliars = familiar ? [familiar] : familiars;
  const resolvedFamiliars = useResolvedFamiliars(allFamiliars, { includeArchived: true });
  // Rows lead with the familiar's avatar, which needs the RESOLVED record —
  // Cave-local icon/avatar overrides live there, not on the daemon row.
  const resolvedById = useMemo(
    () => new Map(resolvedFamiliars.map((entry) => [entry.id, entry])),
    [resolvedFamiliars],
  );
  // Scoped to one familiar? That is the user's own choice and it carries into a
  // new chat. UNSCOPED there is no correct default: handing familiars[0]
  // downstream starts the chat with whichever familiar happens to sort first
  // AND makes it the active one, skipping the NewChatLaunch picker that exists
  // precisely to ask (same defect as #4203/#4208).
  const scopedFamiliarId = familiar?.id ?? null;

  // The control stays live whenever a chat can start at all — the familiar is
  // chosen downstream, not defaulted here.
  const canStartChat = familiars.length > 0;
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  // ── Data: filter ──────────────────────────────────────────────────────────

  const available = useMemo(() => {
    // Hide chats whose bulk delete is pending in the undo window (still on the
    // server; restored if the user hits Undo).
    const hidden = new Set((deletePending?.item ?? []).map((s) => s.id));
    // Shared with the workspace sidebar (cave-dkdev) — see visibleChatSessions.
    const visible = visibleChatSessions(sessions, familiar?.id ?? null, {
      archivedRows,
      showArchived,
      pendingDeleteIds: hidden,
    });
    return scopeChatBrowseSessions(visible, projects, projectOverrides, browseScope);
  }, [sessions, showArchived, archivedRows, familiar?.id, deletePending, projects, projectOverrides, browseScope]);
  // The archive is its own view: mixed into the live list, a chat filed away
  // months ago sat below everything newer and was no easier to find (#7104).
  const mine = useMemo(
    () => showArchived ? available.filter((session) => session.archived_at) : available,
    [available, showArchived],
  );

  // The siderail never shows archived chats: even while the list's "Show
  // archived" toggle is on, rail groups build from an archive-free view.
  const railSessions = useMemo(() => withoutArchivedChatSessions(mine), [mine]);

  // Search first, then status. The chip counts describe the SEARCHED set, so
  // pressing one chip never renumbers the others — the number under "Failed"
  // means "failed among what you searched for", not "failed among what is
  // already filtered to failed".
  const searched = useMemo(
    () => search.trim() ? filterChatListRows(mine, search, false) : mine,
    [mine, search],
  );
  const statusCounts = useMemo(() => countChatSessionStatuses(searched), [searched]);
  const kindCounts = useMemo(() => countChatSessionKinds(searched), [searched]);
  const filtered = useMemo(() => {
    if (statusFilter === "all" && kindFilter === "all") return searched;
    return filterChatRowsByKind(filterChatRowsByStatus(searched, statusFilter), kindFilter);
  }, [searched, statusFilter, kindFilter]);

  const hasAny = mine.length > 0;

  // ── Grouped by project_root ──────────────────────────────────────────────

  const projectIndex = useMemo(() => createChatProjectIndex(projects), [projects]);
  // Sidebar tree builds from familiar-scoped sessions BEFORE search/unreads,
  // so it stays stable while typing. The view-local selection is normalized
  // every render: stale projects degrade to "all" silently. Below lg the
  // sidebar is hidden, so a project selection must not scope the list there —
  // no affordance would exist to unscope it.
  const { grouped, sidebarGroups } = useMemo(
    () => deriveChatListProjectGroups(
      filtered,
      railSessions,
      projects,
      projectIndex,
      projectOverrides,
    ),
    [filtered, railSessions, projects, projectIndex, projectOverrides],
  );
  const effectiveSelection = useMemo(
    () => browseScope ? "all" : normalizeSelection(isMobile ? "all" : selection, sidebarGroups),
    [browseScope, isMobile, selection, sidebarGroups],
  );
  const hasAppliedFilters =
    search.trim().length > 0 ||
    statusFilter !== "all" ||
    kindFilter !== "all" ||
    effectiveSelection !== "all" ||
    showArchived;
  const scopedGroups = useMemo(
    () => applyProjectScope(grouped, effectiveSelection),
    [grouped, effectiveSelection],
  );

  // Focus search on Cmd+F / Ctrl+F, or "/" (GitHub-style) when the user isn't
  // already typing in a field or holding a modifier.
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "f") {
        e.preventDefault();
        searchRef.current?.focus();
        return;
      }
      if (e.key === "/" && !e.metaKey && !e.ctrlKey && !e.altKey) {
        const t = e.target as HTMLElement | null;
        if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
        e.preventDefault();
        searchRef.current?.focus();
        return;
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, []);

  // List preferences load after mount so SSR markup and the first client
  // render agree; persistence is gated until that load lands.
  useEffect(() => {
    if (listPrefsLoadedRef.current) return;
    if (sessionsLoaded === false) return;
    listPrefsLoadedRef.current = true;
    try {
      setGroupBy(normalizeChatGroupBy(window.localStorage.getItem(CHAT_GROUP_BY_KEY)));
      setSessionSort(normalizeChatSessionSort(window.localStorage.getItem(CHAT_SESSION_SORT_KEY)));
      setCollapsedProjects(parseCollapsedProjectGroups(window.localStorage.getItem(CHAT_COLLAPSED_PROJECTS_KEY)));
    } catch {
      // storage unavailable — default grouping and sort stand
    }
    setSessionOrder(readSessionOrder());
    setListPrefsHydrated(true);
  }, [sessionsLoaded]);
  useEffect(() => {
    if (!listPrefsHydrated) return;
    try {
      window.localStorage.setItem(CHAT_GROUP_BY_KEY, groupBy);
      window.localStorage.setItem(CHAT_SESSION_SORT_KEY, sessionSort);
      window.localStorage.setItem(CHAT_COLLAPSED_PROJECTS_KEY, serializeCollapsedProjectGroups(collapsedProjects));
    } catch {
      // persistence is best-effort
    }
  }, [listPrefsHydrated, groupBy, sessionSort, collapsedProjects]);

  // Archived sessions only load while the toggle is on; archive/unarchive
  // bumps archiveNonce so the opt-in list refetches after each change.
  useEffect(() => {
    if (!showArchived) {
      setArchived({ familiarId: null, rows: [] });
      setArchivedState("loading");
      return;
    }
    let cancelled = false;
    setArchivedState((state) => (state === "ready" ? state : "loading"));
    const familiarId = familiar?.id ?? null;
    const scope = familiarId ? `&familiarId=${encodeURIComponent(familiarId)}` : "";
    (async () => {
      try {
        // Scope archived rows to the active familiar's projects, same as the
        // live list — keeps forbidden-project sessions out of the archive view.
        const res = await fetch(`/api/sessions/list?includeArchived=1${scope}`, { cache: "no-store", signal: AbortSignal.timeout(15_000) });
        const json = await res.json().catch(() => ({ ok: false }));
        if (cancelled) return;
        setArchivedState("error");
        if (!json.ok) return;
        if (!Array.isArray(json.sessions)) return;
        setArchivedState("ready");
        setArchived({ familiarId, rows: (json.sessions as SessionRow[]).filter((s) => s.archived_at) });
      } catch {
        // Keep whatever archived rows we already have; with none, say so.
        if (!cancelled) setArchivedState("error");
      }
    })();
    return () => { cancelled = true; };
  }, [showArchived, archiveNonce, familiar?.id]);

  // Content search fires only for queries of length ≥2, debounced ~300ms so
  // each keystroke doesn't hit disk; a retype aborts the in-flight fetch.
  useEffect(() => {
    const q = search.trim();
    if (q.length < 2) {
      setContentHits([]);
      setContentLoading(false);
      return;
    }
    const controller = new AbortController();
    setContentHits([]);
    setContentLoading(true);
    const timer = window.setTimeout(async () => {
      let nextHits: ContentSearchHit[] = [];
      try {
        const res = await fetch(`/api/chat/search?q=${encodeURIComponent(q)}`, {
          cache: "no-store",
          signal: controller.signal,
        });
        const json = await res.json().catch(() => ({ ok: false }));
        if (controller.signal.aborted) return;
        if (json.ok) {
          if (Array.isArray(json.hits)) nextHits = json.hits;
        }
        setContentHits(nextHits);
        setContentLoading(false);
      } catch {
        // aborted retype or network hiccup — a newer effect owns the state
        if (!controller.signal.aborted) {
          setContentHits([]);
          setContentLoading(false);
        }
      }
    }, 300);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [search]);

  const displayGroups = useMemo(() => {
    // "Group by project" reuses the per-project grouped path even in the flat
    // "All" scope; "none" and "date" keep the flat single-group view (date
    // headers are painted over the flat rows without re-sorting them).
    if (effectiveSelection === "all" && groupBy !== "project") {
      let rows = scopedGroups.flatMap((group) => group.sessions);
      rows = sessionOrder.length === 0
        ? partitionPinnedFirst(sortChatSessionRows(rows, sessionSort), pinnedIds)
        : applyManualOrder(rows, sessionOrder);
      const latest = rows[0] ?? null;
      return [{
        projectId: null,
        projectRoot: null,
        runtimeHost: null,
        projectName: null,
        organization: NO_PROJECT_ORGANIZATION,
        projectColor: null,
        sessions: rows,
        defaultFamiliarId: latest?.familiarId ?? scopedFamiliarId,
        updatedAt: latest ? (latest.updated_at || latest.created_at) : null,
      }];
    }
    let ordered: ChatProjectGroup[] = sessionOrder.length === 0
      ? sortPinnedFirst(scopedGroups, pinnedIds)
      : scopedGroups;
    if (sessionOrder.length > 0) {
      let changed = false;
      const next = scopedGroups.map((group) => {
        const manuallyOrdered = applyManualOrder(group.sessions, sessionOrder);
        if (manuallyOrdered === group.sessions) return group;
        changed = true;
        return { ...group, sessions: manuallyOrdered };
      });
      ordered = changed ? next : scopedGroups;
    }
    // "Group by project" nests the project folders under their derived
    // organization (cave-1vpy): org-major order with the "(no project)"
    // bucket last. The flat "none"/"date" views keep their own headers.
    if (groupBy === "project") {
      ordered = chatProjectOrganizationGroups(ordered).flatMap((orgGroup) => orgGroup.items);
    }
    return ordered;
  }, [effectiveSelection, groupBy, scopedGroups, sessionOrder, sessionSort, pinnedIds, scopedFamiliarId]);
  // Project count per organization for the "Group by project" org headers.
  const organizationProjectCounts = useMemo(() => {
    if (groupBy !== "project") return null;
    const counts = new Map<string, number>();
    for (const group of displayGroups) {
      counts.set(group.organization.key, (counts.get(group.organization.key) ?? 0) + 1);
    }
    return counts;
  }, [groupBy, displayGroups]);
  // Calendar-day sections for the "Group by date" mode: header metadata keyed
  // by the first row index of each local day (Today / Yesterday / formatted).
  const daySectionsByIndex = useMemo(() => {
    if (groupBy !== "date" || effectiveSelection !== "all") return null;
    const rows = displayGroups[0]?.sessions ?? [];
    const sections = deriveChatDaySections(rows, Date.now(), (iso) => formatDate(iso, dtPrefs));
    return new Map(sections.map((section) => [section.startIndex, section]));
  }, [groupBy, effectiveSelection, displayGroups, dtPrefs]);
  // Activity bands (cave-n3jg2) — the handoff's grouping for the default
  // "Recent activity" order: running work floats into "Active now" and the
  // rest fall into Today / Yesterday / This week / Older by last activity.
  // Only for the flat, ungrouped, all-projects view; "Group by project" and
  // "Group by date" own their own headers, and a manual drag order has no
  // meaningful bands at all.
  const activityBanded =
    groupBy === "none" && effectiveSelection === "all" && sessionSort === "recent" && sessionOrder.length === 0;
  const bandsByIndex = useMemo(() => {
    if (groupBy !== "none" || effectiveSelection !== "all") return null;
    const rows = displayGroups[0]?.sessions ?? [];
    // Pinned rows are partitioned to the top and keep their own collapsible
    // section — bands describe everything below that run.
    const pinnedRun = rows.findIndex((row) => !pinnedIdSet.has(row.id));
    const offset = pinnedRun < 0 ? rows.length : pinnedRun;
    const rest = rows.slice(offset);
    if (rest.length === 0) return null;
    const map = new Map<number, { bucket: string; label: string; count: number }>();
    if (!activityBanded) {
      // A named flat order still gets one header, so the list never presents
      // rows in an order it has not named.
      map.set(offset, { bucket: "flat", label: CHAT_SESSION_SORT_HEADING[sessionSort], count: rest.length });
      return map;
    }
    let index = offset;
    for (const band of groupChatRowsByActivity(rest, Date.now())) {
      map.set(index, { bucket: band.bucket, label: band.label, count: band.rows.length });
      index += band.rows.length;
    }
    return map;
    // minuteTick keeps a session that ages past midnight from staying under
    // yesterday's header until the next data refresh.
  }, [activityBanded, groupBy, effectiveSelection, displayGroups, pinnedIdSet, sessionSort, minuteTick]);
  const displayIds = useMemo(
    () => displayGroups.flatMap((group) => group.sessions.map((session) => session.id)),
    [displayGroups],
  );
  // `displayIds` keeps rows in collapsed sections (they stay in DOM order for
  // drag/sort). Bulk select/delete must act only on rows the user can actually
  // SEE, or "Select all" + Delete would silently remove chats hidden inside a
  // collapsed section (data loss). The collapsible Pinned/Sessions sections only
  // exist in the flat "All" view; there a row is hidden when its section is
  // collapsed. Mirrors the per-row `rowCollapsed` computed during render.
  const visibleIds = useMemo(() => {
    // A collapsed project group (its header shows only in the "All" scope)
    // hides its rows, so they leave the visible set too.
    if (effectiveSelection === "all" && groupBy === "project") {
      if (collapsedProjects.size === 0) return displayIds;
      return displayGroups.flatMap((group) =>
        collapsedProjects.has(selectionKey(null, group.projectRoot, group.runtimeHost))
          ? []
          : group.sessions.map((session) => session.id),
      );
    }
    // The collapsible Pinned/Sessions sections only exist in the flat
    // ungrouped view — date grouping renders every row, so nothing is hidden
    // and displayIds is already the visible set.
    if (effectiveSelection !== "all" || groupBy !== "none" || collapsedSections.size === 0) return displayIds;
    return displayIds.filter((id) => {
      const key = pinnedIdSet.has(id) ? "pinned" : "sessions";
      // Mirrors the per-row `rowCollapsed`: banded lists have no "Chats"
      // header, so its collapsed flag can never hide anything.
      if (key === "sessions" && bandsByIndex) return true;
      return !collapsedSections.has(key);
    });
  }, [displayIds, displayGroups, effectiveSelection, groupBy, collapsedSections, collapsedProjects, pinnedIdSet, bandsByIndex]);
  const visibleRows = useMemo(
    () => scopedGroups.reduce((n, g) => n + g.sessions.length, 0),
    [scopedGroups],
  );
  // Content hits resolve against the familiar-scoped rows and drop any
  // session the title filter already shows — title matches stay primary.
  const contentMatches = useMemo(() => {
    if (search.trim().length < 2 || contentHits.length === 0) return [];
    const shown = new Set<string>();
    for (const group of scopedGroups) for (const s of group.sessions) shown.add(s.id);
    const byId = new Map(mine.map((s) => [s.id, s]));
    const out: Array<{ hit: ContentSearchHit; row: SessionRow }> = [];
    for (const hit of contentHits) {
      if (shown.has(hit.sessionId)) continue;
      const row = byId.get(hit.sessionId);
      if (!row) continue;
      out.push({ hit, row });
    }
    return out;
  }, [contentHits, scopedGroups, mine, search]);
  // With no chats yet there is nothing to search, group or sort, so the page
  // rests on its title and one action. A companion panel keeps its New button.
  const nothingToSort = !compact && sessionsLoaded && !sessionsError && !hasAny && !showArchived && !hasAppliedFilters;
  // Chosen familiars hide everyone else's chats, so this isn't a first run.
  const filteredByFamiliar = chatsOutsideScope || (familiar ? sessions.some((session) => session.familiarId !== familiar.id && !session.archived_at) : false);
  const viewOptions = (
    <OverflowMenu
      ariaLabel="Chat view options"
      icon="ph:sliders-horizontal"
      size="sm"
      minWidth={216}
      className="chat-view-options-trigger"
      popoverClassName="chat-view-options"
    >
      {/* A phone has no room to keep these beside the chats, so the
          one menu holds them (#7312). */}
      {isPhone ? (
        <>
          <PopoverItem icon="ph:list-checks-bold" onSelect={() => { setSelectMode(!selectMode); setSelectedIds(new Set()); }}>
            {selectMode ? "Stop selecting" : "Select chats"}
          </PopoverItem>
          <PopoverSeparator />
          {CHAT_GROUP_BY_OPTIONS.map((option) => (
            <PopoverItem key={option.id} checked={groupBy === option.id} onSelect={() => setGroupBy(option.id)}>
              {option.title}
            </PopoverItem>
          ))}
          <PopoverSeparator />
          {CHAT_SESSION_SORT_ORDER.map((key) => (
            <PopoverItem key={key} checked={sessionSort === key} onSelect={() => setSessionSort(key)}>
              {CHAT_SESSION_SORT_LABEL[key]}
            </PopoverItem>
          ))}
          <PopoverSeparator />
        </>
      ) : null}
      <PopoverItem onSelect={() => setFlowRunsOpen(true)}>
        Flow runs
      </PopoverItem>
      <PopoverSeparator />
      {CHAT_SESSION_KIND_ORDER.map((key) => {
        const presentation = CHAT_SESSION_KIND[key];
        return (
          <PopoverItem
            key={key}
            icon={presentation.icon}
            checked={kindFilter === key}
            disabled={chatStatusChipDisabled(kindCounts[key], kindFilter === key)}
            onSelect={() => setKindFilter(kindFilter === key ? "all" : key)}
          >
            {presentation.label} ({kindCounts[key]})
          </PopoverItem>
        );
      })}
      <PopoverSeparator />
      <PopoverItem
        icon="ph:archive"
        checked={showArchived}
        checkedRole="checkbox"
        onSelect={() => setShowArchived((value) => !value)}
      >
        Show archived chats
      </PopoverItem>
    </OverflowMenu>
  );
  const showContentSection =
    search.trim().length >= 2 && (contentLoading || contentMatches.length > 0);

  const fallbackOrderIds = useMemo(() => available.map((s) => s.id), [available]);
  const liveSessionIds = useMemo(() => new Set(available.map((s) => s.id)), [available]);
  const displayTitles = useMemo(() => {
    const titles = new Map<string, string>();
    for (const group of displayGroups) {
      for (const [sessionId, title] of disambiguateSessionTitles(group.sessions)) {
        titles.set(sessionId, title);
      }
    }
    return titles;
    // Duplicate-title labels include relative time, so refresh them with the
    // same minute clock that updates the row timestamps.
  }, [displayGroups, minuteTick]);

  function handleDragEnd(event: DragEndEvent, displayIds: string[]) {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const oldIndex = displayIds.indexOf(String(active.id));
    const newIndex = displayIds.indexOf(String(over.id));
    if (oldIndex < 0 || newIndex < 0) return;
    const nextVisible = arrayMove(displayIds, oldIndex, newIndex);
    setSessionOrder((prev) => {
      const merged = mergeVisibleOrder(prev.length > 0 ? prev : fallbackOrderIds, nextVisible);
      const pruned = merged.filter((id) => liveSessionIds.has(id));
      writeSessionOrder(pruned);
      return pruned;
    });
  }
  // ── Row actions ──────────────────────────────────────────────────────────

  const debugSession = (e: React.MouseEvent | null, session: SessionRow) => {
    e?.stopPropagation();
    setActiveId(session.id);
    onOpen(session.id, session.familiarId);
    // Latched request: notifies a mounted ChatView via the window event and
    // survives until one mounts — a bare rAF dispatch was lost whenever the
    // open above had not rendered ChatView (and its listener) yet.
    window.requestAnimationFrame(() => {
      requestDebugOpen();
    });
  };

  // ── Delete (two-step confirm) ────────────────────────────────────────────

  const deleteSession = async (e: React.MouseEvent, sessionId: string) => {
    e.stopPropagation();
    setDeletingId(sessionId);
    setError(null);
    const result = await deleteConversationRequest(sessionId);
    if (!result.ok) {
      setError(result.error);
    } else {
      setConfirmDeleteId(null);
      setActiveId((current) => (current === sessionId ? null : current));
      onSessionsDeleted([sessionId]);
    }
    setDeletingId(null);
  };

  // ── Pin (Cave-local) + archive (sessions PATCH) ──────────────────────────

  const togglePin = (e: React.MouseEvent | null, sessionId: string) => {
    e?.stopPropagation();
    toggleStoredPinnedSession(sessionId);
  };

  const patchSessionArchivePrefs = useCallback(
    async (
      sessionId: string,
      patch: Record<string, unknown>,
      fallbackError: string,
    ): Promise<boolean> => {
      setArchivingId(sessionId);
      setError(null);
      const result = await patchSessionArchiveRequest(sessionId, patch, fallbackError);
      if (!result.ok) {
        setError(result.error);
        setArchivingId(null);
        return false;
      }
      setArchiveNonce((n) => n + 1);
      onSessionsChanged?.();
      setArchivingId(null);
      return true;
    },
    [onSessionsChanged],
  );

  const setSessionArchived = async (e: React.MouseEvent | null, sessionId: string, archived: boolean) => {
    e?.stopPropagation();
    await patchSessionArchivePrefs(
      sessionId,
      { archived },
      archived ? "archive failed" : "unarchive failed",
    );
  };

  const setSessionKeep = async (sessionId: string, keep: boolean) => {
    await patchSessionArchivePrefs(
      sessionId,
      { keep },
      keep ? "keep failed" : "clear keep failed",
    );
  };

  const extendSessionAutoArchive = async (sessionId: string, days: number) => {
    await patchSessionArchivePrefs(
      sessionId,
      { extendDays: days },
      "extend archive deadline failed",
    );
  };

  // ── Bulk-select actions (reuse the per-row delete/archive endpoints) ───────
  const toggleSelect = (id: string) =>
    setSelectedIds((prev) => toggleSetMember(prev, id));
  const exitSelect = () => { setSelectMode(false); setSelectedIds(new Set()); };
  // Visible-aware select-all: acts on the rows currently shown (visibleIds,
  // which excludes rows in a collapsed section).
  const allVisibleSelected = visibleIds.length > 0 && visibleIds.every((id) => selectedIds.has(id));
  const toggleSelectAllVisible = () =>
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allVisibleSelected) visibleIds.forEach((id) => next.delete(id));
      else visibleIds.forEach((id) => next.add(id));
      return next;
    });
  const selectedVisibleCount = visibleIds.filter((id) => selectedIds.has(id)).length;

  // Deferred + undoable: hide the selected chats now, fire the DELETEs only
  // after the undo window, then report confirmed ids. Undo restores the batch.
  const bulkDelete = () => {
    // Only delete rows that are both selected AND currently visible — a section
    // collapsed after selecting must protect its now-hidden chats from deletion.
    const idSet = new Set(visibleIds.filter((id) => selectedIds.has(id)));
    const removed = mine.filter((s) => idSet.has(s.id));
    if (removed.length === 0) return;
    setError(null);
    setActiveId((cur) => (cur && idSet.has(cur) ? null : cur));
    exitSelect();
    scheduleBulkDelete(
      removed,
      `${removed.length} chat${removed.length === 1 ? "" : "s"}`,
      async () => {
        const results = await Promise.all(
          removed.map((s) =>
            fetch(`/api/chat/conversation/${encodeURIComponent(s.id)}`, { method: "DELETE" })
              .then(async (response) => {
                const json = await response.json().catch(() => ({ ok: false }));
                return response.ok && Boolean(json.ok);
              })
              .catch(() => false),
          ),
        );
        const deletedIds = successfulSessionIds(removed.map((session) => session.id), results);
        if (deletedIds.length > 0) onSessionsDeleted(deletedIds);
        if (results.some((ok) => !ok)) setError("Some chats couldn't be deleted.");
      },
    );
  };

  const bulkArchive = async (archived: boolean) => {
    const ids = visibleIds.filter((id) => selectedIds.has(id));
    if (ids.length === 0) return;
    setBulkBusy(true);
    setError(null);
    const results = await Promise.all(
      ids.map((id) =>
        fetch(`/api/sessions/${encodeURIComponent(id)}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ archived }),
        })
          .then((r) => r.json().catch(() => ({ ok: false })))
          .then((j) => !!j.ok)
          .catch(() => false),
      ),
    );
    setBulkBusy(false);
    if (results.some(Boolean)) {
      setArchiveNonce((n) => n + 1);
      onSessionsChanged?.();
    }
    if (results.some((ok) => !ok)) setError(`Some chats couldn't be ${archived ? "archived" : "unarchived"}.`);
    exitSelect();
  };

  // ── Render ────────────────────────────────────────────────────────────────

  return (
    <div className="chat-list-layout flex h-full min-w-0">
      <section className="chat-list-surface flex h-full min-w-0 flex-1 flex-col bg-[var(--bg-base)] text-[var(--text-primary)]">

      <header className="familiar-panel-dossier chat-list-dossier border-b border-[var(--border-hairline)] bg-[var(--bg-base)]">
        {!compact && (
        <div className="chat-list-heading flex items-center gap-3 px-4 pb-0 pt-3">
          <h1 className="chat-sessions-title min-w-0 truncate">Chats</h1>
          {hasAny ? (
            <span className="chat-sessions-count shrink-0">
              {mine.length} {mine.length === 1 ? "chat" : "chats"}
            </span>
          ) : null}
          <span className="flex-1" />
          {/* Direct three-choice grouping (cave-zdbij): Flat / Project / Date
              segmented buttons replacing the old dropdown, so the grouping
              mode is visible without opening the view menu. The ids ARE the
              groupBy values, so grouping/sorting/filtering behavior is
              unchanged. Sits on the surface title row — the toolbar's one-line
              search/status/sort contract has no room for it. */}
          {nothingToSort || isPhone ? null : <div
            role="group"
            aria-label="Group chats by"
            className="chat-list-group-tabs shrink-0 flex items-center gap-1 rounded-lg border border-[var(--border-hairline)] p-1"
          >
            {CHAT_GROUP_BY_OPTIONS.map((option) => {
              const selected = groupBy === option.id;
              return (
                <button
                  key={option.id}
                  type="button"
                  aria-pressed={groupBy === option.id}
                  title={option.title}
                  onClick={() => setGroupBy(option.id)}
                  className={[
                    "focus-ring relative inline-flex flex-none items-center justify-center gap-1.5 rounded-md border border-transparent px-2.5 py-1 text-[length:var(--text-xs)] font-medium transition-colors",
                    selected
                      ? "bg-[var(--bg-raised)] text-[var(--text-primary)] border-[var(--border-strong)]"
                      : "text-[var(--text-muted)] hover:text-[var(--text-secondary)]",
                  ].join(" ")}
                >
                  <span className="truncate">{option.label}</span>
                </button>
              );
            })}
          </div>}
          {/* Without the toolbar, archived chats and Flow runs keep their way in. */}
          {nothingToSort ? viewOptions : null}
          <ChatGroupChatButton />
          <Button
            variant="primary"
            size="sm"
            leadingIcon="ph:plus-bold"
            onClick={() => onNewChat(undefined, scopedFamiliarId)}
            disabled={!canStartChat}
            className="chat-list-new-button shrink-0"
          >
            New chat
          </Button>
        </div>
        )}

        {/* Compact chat toolbar — search, counted status filters, and sort
            stay on one line. Work-kind and view controls live in the overflow
            menu so adding a filter cannot wrap the primary reading path. */}
        {nothingToSort ? <div className="pb-3" /> : <div className={`chat-sessions-toolbar mt-3 flex items-center gap-2 px-4 pb-3 ${compact ? "flex-wrap" : "flex-nowrap"}`}>
          <div
            role="search"
            aria-label="Chats"
            className={`chat-list-search-control relative min-w-0 flex-1 ${compact ? "max-w-[520px]" : "min-w-[160px] max-w-[250px]"}`}
          >
            <SearchField
              ref={searchRef}
              value={search}
              shortcut={search ? undefined : "/"}
              onChange={(event) => setSearch(event.target.value)}
              onKeyDown={(e) => {
                if (e.key !== "Escape") return;
                if (search) {
                  e.preventDefault();
                  setSearch("");
                }
              }}
              placeholder="Filter chats…"
              aria-label="Filter chats"
            />
            {search && (
              <div className="absolute inset-y-0 end-0 flex items-center">
                <IconButton
                  icon="ph:x"
                  size="xs"
                  onClick={() => {
                    setSearch("");
                    searchRef.current?.focus();
                  }}
                  aria-label="Clear chat search"
                  className="ui-search-action"
                />
              </div>
            )}
          </div>
          <IconButton
            icon="ph:globe"
            size="sm"
            onClick={() => requestGlobalSearch("type:chat")}
            aria-label="Search all chats globally"
            title="Search all chats globally (type:chat)"
            className="shrink-0"
          />
          {/* On a phone it sits beside search, in the order it is read and focused. */}
          {!compact && isPhone ? viewOptions : null}

          {!compact && (
            <>
              <span role="group" aria-label="Filter chats by status" className="chat-sessions-status flex min-w-0 items-center gap-0.5 overflow-x-auto">
                <Button
                  variant="ghost"
                  size="sm"
                  aria-pressed={statusFilter === "all"}
                  onClick={() => setStatusFilter("all")}
                  className="chat-status-chip"
                >
                  All
                  <span className="chat-status-chip__count">{statusCounts.all}</span>
                </Button>
                {CHAT_SESSION_STATUS_ORDER.map((key) => {
                  const presentation = CHAT_SESSION_STATUS[key];
                  const active = statusFilter === key;
                  return (
                    <Button
                      key={key}
                      variant="ghost"
                      size="sm"
                      aria-pressed={active}
                      disabled={chatStatusChipDisabled(statusCounts[key], active)}
                      onClick={() => setStatusFilter(key)}
                      className="chat-status-chip"
                      data-state={key}
                    >
                      <span aria-hidden className="chat-status-chip__dot" />
                      {presentation.label}
                      <span className="chat-status-chip__count">{statusCounts[key]}</span>
                    </Button>
                  );
                })}
              </span>
              {hasAppliedFilters && !(hasAny && visibleRows === 0 && !showContentSection) && (
                <Button
                  variant="ghost"
                  size="xs"
                  leadingIcon="ph:funnel"
                  onClick={clearSessionFilters}
                >
                  Clear filters
                </Button>
              )}
              {visibleRows !== mine.length ? (
                <span className="chat-list-count-line hidden shrink-0 text-[length:var(--text-xs)] text-[var(--text-muted)] min-[1100px]:inline">
                  {sessionCountLine(visibleRows, mine.length)}
                </span>
              ) : null}
              {isPhone ? null : <>
              <span className="flex-1" />
              {viewOptions}
              <Button variant="ghost" size="sm" leadingIcon="ph:list-checks-bold" aria-pressed={selectMode} aria-label={selectMode ? "Exit select mode" : "Select multiple chats"} onClick={() => { setSelectMode(!selectMode); setSelectedIds(new Set()); }}>
                {selectMode ? "Cancel" : "Select"}
              </Button>
              <Button
                ref={sortAnchorRef}
                variant="secondary"
                size="sm"
                trailingIcon="ph:caret-up-down"
                aria-haspopup="menu"
                aria-expanded={sortOpen}
                onClick={() => setSortOpen((v) => !v)}
                className="chat-sessions-sort"
              >
                <span className="chat-sessions-sort__label">sort</span>
                {CHAT_SESSION_SORT_LABEL[sessionSort]}
              </Button>
              <Popover
                open={sortOpen}
                onOpenChange={setSortOpen}
                anchorRef={sortAnchorRef}
                placement="bottom-end"
                minWidth={186}
                ariaLabel="Sort chats"
              >
                <PopoverBody role="menu" ariaLabel="Sort chats">
                  {CHAT_SESSION_SORT_ORDER.map((key) => (
                    <PopoverItem
                      key={key}
                      checked={sessionSort === key}
                      onSelect={() => {
                        setSessionSort(key);
                        setSortOpen(false);
                      }}
                    >
                      {CHAT_SESSION_SORT_LABEL[key]}
                    </PopoverItem>
                  ))}
                </PopoverBody>
              </Popover>
              </>}
            </>
          )}

          {compact && (
            <>
              <IconButton
                icon="ph:archive"
                size="sm"
                onClick={() => setShowArchived((v) => !v)}
                active={showArchived}
                aria-pressed={showArchived}
                aria-label={showArchived ? "Hide archived chats" : "Show archived chats"}
                title={showArchived ? "Hide archived chats" : "Show archived chats"}
                className="chat-list-filter-button"
              />

              <IconButton
                icon="ph:list-checks-bold"
                size="sm"
                onClick={() => { setSelectMode((v) => !v); setSelectedIds(new Set()); }}
                active={selectMode}
                aria-pressed={selectMode}
                aria-label={selectMode ? "Exit select mode" : "Select multiple chats"}
                title={selectMode ? "Exit select" : "Select multiple"}
                className="chat-list-filter-button"
              />
            </>
          )}

          {compact && hasAppliedFilters && (
            <IconButton
              icon="ph:funnel"
              size="sm"
              onClick={clearSessionFilters}
              aria-label="Clear filters"
              title="Clear filters"
              className="chat-list-filter-button"
            />
          )}

          {/* Compact companion panels drop the surface title row (no width for
              a serif heading), so the one primary action rides here instead —
              the panel must never be the one place you cannot start a chat. */}
          {compact && (
            <IconButton
              icon="ph:plus-bold"
              variant="primary"
              size="sm"
              onClick={() => onNewChat(undefined, scopedFamiliarId)}
              disabled={!canStartChat}
              aria-label="New chat"
              title="New chat"
              className="chat-list-new-button"
            />
          )}
        </div>}

      </header>

      {/* ── Error banner (launch failures — transient, dismissable) ── */}
      {error && (
        <div
          role="alert"
          className="flex items-center justify-between gap-2 border-b border-[color-mix(in_oklch,var(--color-warning)_40%,transparent)] bg-[color-mix(in_oklch,var(--color-warning)_20%,transparent)] px-4 py-1.5 text-xs text-[var(--color-warning)]"
        >
          <span className="flex min-w-0 items-center gap-1.5">
            <Icon name="ph:warning-circle" width={13} className="shrink-0" aria-hidden />
            <span className="min-w-0 truncate">{error}</span>
          </span>
          <IconButton
            icon="ph:x-bold"
            size="xs"
            onClick={() => setError(null)}
            aria-label="Dismiss error"
          />
        </div>
      )}

      {showArchived && hasAny ? (
        <div className="flex items-center justify-between gap-2 border-b border-[var(--border-hairline)] px-4 py-1.5 text-[length:var(--text-xs)] text-[var(--text-secondary)]">
          <span>{`Archived chats (${mine.length})`}</span>
          <Button variant="ghost" size="xs" leadingIcon="ph:arrow-left" onClick={() => setShowArchived(false)}>
            Back to chats
          </Button>
        </div>
      ) : null}

      {/* ── List ── */}
      <div className="chat-list-scroll min-h-0 flex-1 overflow-y-auto">
        {(!sessionsLoaded || (browseScope && !browseScope.ready && browseScope.loading)) && !hasAny ? (
          <div aria-hidden className="space-y-px px-4 py-3">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="flex gap-3 px-0 py-3.5">
                <span className="ui-skeleton ui-skeleton--avatar mt-1 [height:var(--space-2)]! [width:var(--space-2)]!" />
                <span className="flex min-w-0 flex-1 flex-col gap-1.5">
                  <span className="ui-skeleton h-2.5 w-1/4" />
                  <span className="ui-skeleton h-3 w-1/2" />
                  <span className="ui-skeleton h-2.5 w-1/3 opacity-60" />
                </span>
              </div>
            ))}
          </div>
        ) : showArchived && !hasAny ? (
          <div className="px-4 py-4">
            {archivedState === "loading" ? (
              <div role="status" aria-label="Loading archived chats"><SkeletonRows count={4} /></div>
            ) : (
            <EmptyState
              compact
              icon={archivedState === "error" ? "ph:warning-circle" : "ph:archive"}
              headline={archivedState === "error" ? "Couldn't load archived chats" : browseScope && browseScope.selection !== "all" ? "No archived chats in this project" : "No archived chats"}
              subtitle={archivedState === "error"
                ? "Nothing was lost. Try again."
                : "Chats you archive, and finished ones Cave files away, are kept here."}
              actions={
                <>
                  {archivedState === "error" ? (
                    <Button variant="primary" size="sm" leadingIcon="ph:arrow-clockwise" onClick={() => { setArchivedState("loading"); setArchiveNonce((n) => n + 1); }}>
                      Retry
                    </Button>
                  ) : null}
                  <Button variant="secondary" size="sm" leadingIcon="ph:arrow-left" onClick={() => setShowArchived(false)}>
                    Back to chats
                  </Button>
                </>
              }
            />
            )}
          </div>
        ) : sessionsError && !hasAny ? (
          /* The session list FAILED to load — existing chats may be intact but
             unreadable. An empty list here read as "your chats are
             gone" (cave-x6k5). The 4s poll retries automatically. */
          <div className="flex h-full flex-col justify-between px-4 py-4">
            <EmptyState
              compact
              className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-raised)]/35"
              icon="ph:plugs"
              headline="Can't load chats right now"
              subtitle="Your chats are safe — the list didn't load. Retrying automatically; check the daemon banner if this persists."
            />
          </div>
        ) : !hasAny && browseScope && (!browseScope.ready || browseScope.selection !== "all") ? (
          /* Project-scoped and empty (#5585): an unavailable scope or an empty
             project is not a first run, so it never reads "No chats yet". Loading is handled by the skeleton above. */
          <div className="flex h-full flex-col justify-between px-4 py-4">
            <EmptyState
              compact
              className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-raised)]/35"
              icon={browseScope.ready ? "ph:folder-open" : "ph:warning-circle"}
              headline={browseScope.ready ? "No chats in this project" : "Project context is unavailable"}
              subtitle={browseScope.ready ? "Start a chat here, or choose another project." : "Choose another project or retry."}
            />
          </div>
        ) : !hasAny ? (
          /* Empty state */
          <div className="flex h-full flex-col justify-between px-4 py-4">
            <EmptyState
              compact
              className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-raised)]/35"
              icon="ph:sparkle"
              headline={filteredByFamiliar ? "No chats match these filters" : "No chats yet"}
              subtitle={filteredByFamiliar ? "Clear the filters to see all chats." : compact ? "Chats you start are kept here." : `Start one with New chat. ${familiar ? `${familiar.display_name} answers` : "The familiar you choose answers"}, and it’s kept here.`}
              actions={
                <Button variant="ghost" size="sm" className="chat-list-empty-archived" leadingIcon="ph:archive" onClick={() => setShowArchived(true)}>
                  Archived chats
                </Button>
              }
            />
          </div>
        ) : visibleRows === 0 && !showContentSection ? (
          <div className="flex flex-col items-center justify-center gap-2 py-16 text-center">
            <Icon name="ph:magnifying-glass" width={20} className="text-[var(--text-muted)]" />
            <p className="text-sm text-[var(--text-muted)]">
              {search.trim() ? `No chats match “${search}”` : "No chats match these filters"}
            </p>
            {search.trim() && !showArchived ? (
              <Button variant="secondary" size="xs" leadingIcon="ph:archive" onClick={() => setShowArchived(true)}>
                Search archived chats
              </Button>
            ) : null}
            <Button variant="ghost" size="xs" onClick={clearSessionFilters}>
              Clear filters
            </Button>
          </div>
        ) : (
          <>
          {selectMode && (
            <div className="flex items-center justify-between gap-2 border-b border-[var(--border-hairline)] bg-[var(--bg-raised)]/40 px-4 py-2">
              <div className="flex items-center gap-2">
                <Button
                  variant="ghost"
                  size="xs"
                  onClick={toggleSelectAllVisible}
                >
                  {allVisibleSelected ? "Clear" : "Select all"}
                </Button>
                <span className="text-[length:var(--text-xs)] text-[var(--text-muted)]">{selectedVisibleCount} selected</span>
              </div>
              <div className="flex items-center gap-1">
                {/* Broadcast (cave-g7yg6) leads the cluster: it is the only
                    action here that writes into the selected chats rather
                    than filing them, so it does not belong beside Archive and
                    Delete as if it were another disposition. */}
                <Button
                  variant="secondary"
                  size="xs"
                  leadingIcon="ph:broadcast"
                  disabled={bulkBusy || selectedVisibleCount === 0}
                  onClick={() => setBroadcastOpen(true)}
                >
                  Broadcast
                </Button>
                <Button
                  variant="secondary"
                  size="xs"
                  leadingIcon={showArchived ? "ph:tray" : "ph:archive"}
                  disabled={bulkBusy || selectedVisibleCount === 0}
                  onClick={() => void bulkArchive(!showArchived)}
                >
                  {showArchived ? "Unarchive" : "Archive"}
                </Button>
                <Button
                  variant="danger-ghost"
                  size="xs"
                  leadingIcon="ph:trash"
                  disabled={bulkBusy || selectedVisibleCount === 0}
                  onClick={() => void bulkDelete()}
                >
                  {bulkBusy ? "…" : `Delete${selectedVisibleCount ? ` ${selectedVisibleCount}` : ""}`}
                </Button>
                <Button
                  variant="ghost"
                  size="xs"
                  onClick={exitSelect}
                >
                  Cancel
                </Button>
              </div>
            </div>
          )}
          {visibleRows > 0 && (
          <DndContext
            id="chat-list"
            sensors={sensors}
            collisionDetection={closestCenter}
            onDragEnd={(event) => handleDragEnd(event, displayIds)}
          >
            <SortableContext items={displayIds} strategy={verticalListSortingStrategy}>
          <ul className="divide-y divide-[var(--border-hairline)]">
            {displayGroups.map(({ projectRoot, runtimeHost, projectName, sessions: rows, organization }, groupIndex) => {
              // Organization disclosure header — the second grouping level above
              // project folders in "Group by project" mode (cave-1vpy). The
              // list is org-major there, so the header renders once per org
              // (and the "(no project)" bucket stays last, see the org sort).
              const showOrganizationHeader =
                groupBy === "project"
                && (groupIndex === 0 || organization.key !== displayGroups[groupIndex - 1].organization.key);
              // Flat "All sessions" view (the phone surface): split the list into a
              // counted PINNED section and a counted SESSIONS section, mirroring
              // the desktop rail. firstPinnedIdx/firstRestIdx place each header
              // before its first member, so it reads right regardless of order.
              const pinnedFlags = rows.map((r) => pinnedIdSet.has(r.id));
              const pinnedCount = pinnedFlags.filter(Boolean).length;
              const restCount = rows.length - pinnedCount;
              const firstPinnedIdx = pinnedFlags.indexOf(true);
              const firstRestIdx = pinnedFlags.indexOf(false);
              const groupKey = selectionKey(null, projectRoot, runtimeHost);
              // The project header renders for every group in "Group by
              // project", the no-project bucket included. Such a group is one
              // card holding its sessions, and it collapses from its header.
              const projectHeader = effectiveSelection === "all" && (projectRoot !== null || groupBy === "project");
              const groupCollapsed = projectHeader && collapsedProjects.has(groupKey);
              const groupLabel = projectName ?? (projectRoot ? repoName(projectRoot) : "No project");
              return (
              <Fragment key={groupKey}>
                {showOrganizationHeader ? (
                  <li className="chat-list-org-header" aria-label={organization.label}>
                    <span className="truncate text-[length:var(--text-2xs)] font-bold uppercase tracking-[0.08em] text-[var(--text-secondary)]">
                      {organization.label}
                    </span>
                    <span className="shrink-0 text-[length:var(--text-xs)] text-[var(--text-muted)]">
                      {organizationProjectCounts?.get(organization.key) ?? 0}
                    </span>
                    <span aria-hidden className="h-px min-w-0 flex-1 bg-gradient-to-r from-[var(--border-hairline)] to-transparent" />
                  </li>
                ) : null}
              <li
                className={projectHeader ? "chat-list-project-group" : undefined}
                data-collapsed={groupCollapsed ? "true" : undefined}
              >
                {/* Project group header: a disclosure button with the
                    project's name and chat count. */}
                {projectHeader && (
                  <button
                    type="button"
                    className="chat-list-group-header chat-list-group-toggle focus-ring group relative flex w-full items-center gap-2 text-left"
                    aria-expanded={!groupCollapsed}
                    onClick={() => toggleProjectGroup(groupKey)}
                  >
                    <Icon
                      name="ph:caret-down"
                      width={11}
                      className="chat-list-group-toggle__caret shrink-0 text-[var(--text-muted)]"
                      aria-hidden
                    />
                    <span className="truncate text-[length:var(--text-2xs)] font-medium uppercase tracking-[0.08em] text-[var(--text-secondary)]">
                      {groupLabel}
                    </span>
                    <span className="chat-list-group-toggle__count shrink-0 font-mono text-[length:var(--text-xs)] text-[var(--text-muted)]">
                      {rows.length}
                    </span>
                    <span className="sr-only">{rows.length === 1 ? "chat" : "chats"}</span>
                    <span aria-hidden className="h-px min-w-0 flex-1 bg-gradient-to-r from-[var(--border-hairline)] to-transparent" />
                  </button>
                )}
                {groupCollapsed ? null : (
                <ul className="chat-session-list divide-y divide-[var(--border-hairline)]">
                  {rows.map((s, idx) => {
                    const prStatus = sessionPrStatus(s.pullRequest);
                    const rel = relativeTime(s.updated_at);
                    const project = repoName(s.project_root ?? "");
                    const isActive = activeId === s.id;
                    const rowFamiliar = s.familiarId ? resolvedById.get(s.familiarId) : null;
                    const rowFamiliarName = rowFamiliar?.display_name ?? familiar?.display_name ?? "Familiar";
                    const pinned = pinnedIdSet.has(s.id);
                    // Pinned/Sessions sections only split the flat ungrouped
                    // list; project/date grouping owns its own headers.
                    const sectioned = projectRoot === null && groupBy === "none";
                    // With activity bands there is no "Chats" header left to
                    // toggle, so a stale collapsed flag must not hide rows.
                    const rowCollapsed =
                      sectioned
                      && (pinned
                        ? collapsedSections.has("pinned")
                        : !bandsByIndex && collapsedSections.has("sessions"));
                    const rowName = s.title || s.id;
                    const daySection = daySectionsByIndex?.get(idx) ?? null;
                    // ── Handoff row facts (cave-n3jg2) ──────────────────
                    const band = bandsByIndex?.get(idx) ?? null;
                    const statusKey = chatSessionStatusKey(s.status);
                    // The session's OWN branch, never the checkout's current
                    // one — a shared checkout churns branches under every row.
                    const workBranch = s.workBranch ?? s.git?.branch ?? null;
                    const elapsed = formatChatSessionDuration(chatSessionDurationMs(s));
                    const adds = s.diff?.additions ?? 0;
                    const dels = s.diff?.deletions ?? 0;
                    // Retention is the one thing the status pill cannot say.
                    const retentionMark = Boolean(s.keep || s.archive_extended_until || s.archived_at);

                    return (
                      <Fragment key={s.id}>
                      {daySection ? (
                        <li className="chat-list-date-header flex items-center gap-2 px-4 pb-1 pt-3">
                          <span className="truncate text-[length:var(--text-2xs)] font-medium uppercase tracking-[0.08em] text-[var(--text-muted)]">
                            {daySection.label}
                          </span>
                          <span className="shrink-0 text-[length:var(--text-xs)] text-[var(--text-muted)]">{daySection.count}</span>
                          <span aria-hidden className="h-px min-w-0 flex-1 bg-gradient-to-r from-[var(--border-hairline)] to-transparent" />
                        </li>
                      ) : null}
                      {sectioned && idx === firstPinnedIdx ? (
                        <ChatListSection
                          label="Pinned"
                          count={pinnedCount}
                          collapsed={collapsedSections.has("pinned")}
                          onToggle={() => toggleSection("pinned")}
                        />
                      ) : null}
                      {/* Activity band (cave-n3jg2) — replaces the flat
                          "Chats" section header, which said the same thing
                          about every row below it. Bands say WHEN. */}
                      {band ? (
                        <li className="chat-activity-header" data-bucket={band.bucket}>
                          <span aria-hidden className="chat-activity-header__tick" />
                          <span className="chat-activity-header__label">{band.label}</span>
                          <span className="chat-activity-header__count">{band.count}</span>
                          <span aria-hidden className="chat-activity-header__rule" />
                        </li>
                      ) : null}
                      {sectioned && !bandsByIndex && idx === firstRestIdx ? (
                        <ChatListSection
                          label="Chats"
                          count={restCount}
                          collapsed={collapsedSections.has("sessions")}
                          onToggle={() => toggleSection("sessions")}
                        />
                      ) : null}
                      {!rowCollapsed && (
                      <SortableChatListItem id={s.id}>
                        {({ attributes, listeners }) => (
                        <>
                        <div
                          role={selectMode ? "checkbox" : "button"}
                          aria-checked={selectMode ? selectedIds.has(s.id) : undefined}
                          aria-current={!selectMode && isActive ? "true" : undefined}
                          tabIndex={0}
                          onClick={() => { if (selectMode) { toggleSelect(s.id); return; } setActiveId(s.id); onOpen(s.id, s.familiarId); }}
                          onMouseEnter={() => { if (!selectMode) hoverPrefetchConversation(s.id); }}
                          onMouseLeave={cancelHoverPrefetch}
                          onPointerDown={() => {
                            if (selectMode) return;
                            cancelHoverPrefetch();
                            void prefetchConversation(s.id);
                          }}
                          onFocus={(event) => {
                            if (event.target !== event.currentTarget || selectMode) return;
                            cancelHoverPrefetch();
                            void prefetchConversation(s.id);
                          }}
                          onBlur={cancelHoverPrefetch}
                          onKeyDown={(e) => {
                            // Nested controls (drag handle, quick actions) own
                            // their keys — dnd-kit's Space/Enter lift prevents
                            // default but does not stop propagation.
                            if (e.target !== e.currentTarget) return;
                            if (e.key === "Enter" || e.key === " ") {
                              e.preventDefault();
                              if (selectMode) { toggleSelect(s.id); return; }
                              setActiveId(s.id); onOpen(s.id, s.familiarId);
                            }
                          }}
                          data-selected={selectMode && selectedIds.has(s.id) ? "true" : undefined}
                          data-status={statusKey}
                          data-active={isActive ? "true" : undefined}
                          className={[
                            "chat-list-row chat-session-card focus-ring-inset group relative flex cursor-pointer gap-3 px-4 py-3.5 transition-colors",
                            isActive
                              ? "bg-[var(--bg-raised)]"
                              : "hover:bg-[var(--bg-raised)]/50",
                            selectMode && selectedIds.has(s.id) ? "bg-[color-mix(in_oklch,var(--accent-presence)_12%,transparent)]" : "",
                          ].join(" ")}
                        >
                          {/* Active indicator */}
                          {isActive && (
                            <span className="absolute left-0 top-1/2 -translate-y-1/2 w-[2px] h-8 rounded-r-full bg-[var(--accent-presence)]" />
                          )}

                          {selectMode ? (
                            <span
                              aria-hidden
                              className={`mt-[3px] grid h-4 w-4 shrink-0 place-items-center rounded border ${
                                selectedIds.has(s.id)
                                  ? "border-[var(--accent-presence)] bg-[var(--accent-presence)] text-[var(--accent-presence-foreground)]"
                                  : "border-[var(--border-strong)] text-transparent"
                              }`}
                            >
                              <Icon name="ph:check-bold" width={10} aria-hidden />
                            </span>
                          ) : (
                            <button
                              type="button"
                              {...attributes}
                              {...listeners}
                              onClick={(e) => e.stopPropagation()}
                              title="Drag to reorder"
                              aria-label={`Reorder chat ${rowName}`}
                              className="chat-list-drag-handle touch-always-visible absolute left-0 top-1/2 grid h-6 w-4 -translate-y-1/2 cursor-grab touch-none place-items-center rounded text-[var(--text-muted)] opacity-0 transition-all hover:bg-[var(--bg-raised)] hover:text-[var(--text-secondary)] focus-visible:opacity-100 group-hover:opacity-100"
                            >
                              <Icon name="ph:dots-six-vertical" width={12} aria-hidden />
                            </button>
                          )}

                          {/* Status signal (top-aligned): the GitHub PR-status
                              icon when the thread's work reached a pull
                              request, else the plain session-status dot.
                              Clicking the PR badge opens the PR (in-app
                              browser when wired) without opening the chat. */}
                          {/* Who is on this thread. The handoff leads every row
                              with the familiar rather than a status dot: the
                              status has a labelled pill further in, so the dot
                              was spending the row's most valuable column on the
                              one fact it repeats. A running session wears a
                              breathing ring. The PR badge keeps its click-through
                              to the pull request without opening the chat. */}
                          {prStatus ? (
                            <span className="chat-list-status-dot mt-[3px] shrink-0">
                              <button
                                type="button"
                                className="chat-list-pr-badge focus-ring"
                                data-pr-state={prStatus.key}
                                title={`Open ${prStatus.label}`}
                                aria-label={`Open pull request (${prStatus.label})`}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  if (onOpenUrl) onOpenUrl(prStatus.url);
                                  else window.open(prStatus.url, "_blank", "noopener,noreferrer");
                                }}
                              >
                                <Icon name={prStatus.icon} width={12} aria-hidden />
                              </button>
                            </span>
                          ) : (
                            <span className="chat-list-status-dot shrink-0">
                              <span
                                className="chat-session-avatar"
                                title={rowFamiliarName}
                                style={{ "--row-tint": rowFamiliar?.color ?? "var(--accent-presence)" } as React.CSSProperties}
                              >
                                {rowFamiliar ? (
                                  <FamiliarAvatar familiar={rowFamiliar} size="sm" />
                                ) : (
                                  <Icon name="ph:sparkle" width={13} aria-hidden />
                                )}
                                {statusKey === "running" ? (
                                  <span aria-hidden className="chat-session-avatar__ring" />
                                ) : null}
                              </span>
                            </span>
                          )}

                          {/* Content */}
                          <span className="chat-list-row-content flex min-w-0 flex-1 flex-col gap-0.5">
                            {/* Row 1: session title (bold subject line) + a
                                neutral project tag + the relative-age column. */}
                            <span className="chat-list-row-meta flex items-center justify-between gap-2">
                              <span className="chat-list-row-title flex min-w-0 flex-1 items-center gap-1.5">
                                {pinned && (
                                  <Icon
                                    name="ph:bookmark-simple-fill"
                                    width={11}
                                    className="shrink-0 text-[var(--accent-presence)]"
                                    aria-hidden
                                  />
                                )}
                                <ChatRowTitle
                                  className="text-[length:var(--text-md)] font-semibold text-[var(--text-primary)]"
                                  title={stripLeadingTrailingEmoji((displayTitles.get(s.id) ?? s.title) || "(untitled chat)")}
                                />
                              </span>
                              {workBranch ? (
                                <span className="chat-session-branch hidden sm:inline-flex" title={`Branch ${workBranch}`}>
                                  <Icon name="ph:git-branch" width={9} aria-hidden />
                                  {truncateBranch(workBranch)}
                                </span>
                              ) : null}
                              {project ? (
                                <span className="chat-list-row-project-tag hidden shrink-0 items-center rounded-[var(--radius-pill)] border border-[var(--border-hairline)] px-1.5 py-px text-[length:var(--text-2xs)] text-[var(--text-muted)] sm:inline-flex">
                                  {project}
                                </span>
                              ) : null}
                              <span className="chat-list-row-time w-[88px] shrink-0 text-right text-[length:var(--text-xs)] text-[var(--text-muted)]">
                                {rel}
                              </span>
                            </span>

                            {/* Row 2: familiar · project · date, plus the
                                origin/initiator/model chips */}
                            <span className="chat-list-row-tags flex min-w-0 items-center gap-1.5">
                              {/* How the run is GOING: a labelled state, how
                                  long it has been open, and the working-tree
                                  delta it produced. The pill carries a glyph as
                                  well as a tint so state is never colour-only,
                                  and it is the SAME component the detail header
                                  renders — one status vocabulary across both
                                  session surfaces. */}
                              {statusKey === "completed"
                                ? <span className="sr-only">Completed</span>
                                : <SessionStatusPill status={statusKey} />}
                              {/* "open", not a bare duration. This value is
                                  `updated_at − created_at` — the wall-clock
                                  span the session has been alive, which is not
                                  the time it spent working. Unlabelled beside
                                  COMPLETED it read as run time, so a chat left
                                  open overnight reported "12h 55m" and looked
                                  like a bug. The header states real active time
                                  ("ran"), because only it has the per-turn
                                  durations to add up; the list says what it
                                  actually knows. */}
                              {statusKey === "running" ? <span
                                className="chat-session-stat"
                                data-live="true"
                                title={`Open ${elapsed} — time since this chat was created, not time spent working`}
                              >
                                open {elapsed}
                              </span> : null}
                              {adds > 0 ? (
                                <span className="chat-session-stat" data-kind="adds" title={`${adds} lines added`}>
                                  +{adds}
                                </span>
                              ) : null}
                              {dels > 0 ? (
                                <span className="chat-session-stat" data-kind="dels" title={`${dels} lines removed`}>
                                  −{dels}
                                </span>
                              ) : null}
                              {/* One time reference per row (cave-dkdev). This
                                  span used to end in an absolute date, giving
                                  the row a third timestamp beside the relative
                                  tail and the duration — three numbers about
                                  when, none of which agreed on what they were
                                  measuring. The date is exact but never the
                                  thing being scanned, so it moves to the hover
                                  tooltip and the relative tail keeps the row. */}
                              <span
                                className="min-w-0 truncate text-[length:var(--text-xs)] text-[var(--text-muted)]"
                                title={`Last active ${chatDate(s.updated_at, dtPrefs)}`}
                              >
                                {rowFamiliarName}
                                {project ? ` · ${project}` : ""}
                              </span>
                              {/* Origin only. The initiator chip that sat here
                                  was constant down the whole column, so it cost
                                  row width to say nothing; see
                                  chat-list-delete.test.ts for the why. */}
                              {s.origin ? <OriginChip origin={s.origin} /> : null}
                              {s.model ? (
                                <span
                                  className="chat-list-row-model inline-flex shrink-0 items-center gap-0.5 rounded-[var(--radius-control)] bg-[var(--bg-raised)]/70 px-1 py-px text-[length:var(--text-2xs)] font-medium text-[var(--text-muted)]"
                                  title={`Model: ${s.model}`}
                                >
                                  <Icon name={modelIcon(s.model)} width={10} aria-hidden />
                                  <span className="truncate">{modelLabel(s.model)}</span>
                                </span>
                              ) : null}
                            </span>

                            {/* Row 3: retention marks only (cave-n3jg2). This
                                line used to restate the status — "Active now…"
                                under a row whose pill now reads RUNNING,
                                "Waiting to start" under QUEUED. The pill says
                                it with a label, so the sentence was a second
                                boundary on the same fact costing every row a
                                full line. What survives is what the pill does
                                NOT say: whether the chat is kept, deferred or
                                archived. */}
                            {/* Broadcast outcome (cave-g7yg6). Transient, and
                                per row: a failed target has to be visible on
                                the row it failed for, because a broadcast that
                                half-worked and said nothing is worse than one
                                that failed outright. */}
                            {broadcastState[s.id] ? (
                              <span
                                className="chat-list-row-broadcast"
                                data-state={broadcastState[s.id]}
                              >
                                {broadcastState[s.id] === "sent" ? "Sent" : "Failed"}
                              </span>
                            ) : null}
                            {retentionMark ? (
                              <span className="chat-list-row-preview truncate text-[length:var(--text-sm)] text-[var(--text-muted)]">
                                {s.keep ? (
                                  <span className="text-[var(--accent-presence)]">Keep</span>
                                ) : s.archive_extended_until ? (
                                  <span title={`Auto-archive deferred until ${chatDate(s.archive_extended_until, dtPrefs)}`}>
                                    Extended
                                  </span>
                                ) : (
                                  <span>Archived</span>
                                )}
                              </span>
                            ) : null}
                          </span>

                          {!selectMode && (confirmDeleteId === s.id ? (
                            /* Inline delete confirmation — replaces row actions until resolved */
                            <span
                              className="chat-list-row-confirm flex shrink-0 items-center gap-1.5 self-center"
                              onClick={(e) => e.stopPropagation()}
                              onKeyDown={(e) => e.stopPropagation()}
                              role="group"
                              aria-label="Confirm chat deletion"
                            >
                              <span className="text-[length:var(--text-xs)] font-medium text-[var(--color-danger)]">Delete chat?</span>
                              <button
                                type="button"
                                onClick={(e) => { e.stopPropagation(); setConfirmDeleteId(null); }}
                                className="focus-ring rounded border border-[var(--border-hairline)] px-2 py-0.5 text-[length:var(--text-2xs)] text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-raised)]"
                              >
                                Cancel
                              </button>
                              <button
                                type="button"
                                onClick={(e) => void deleteSession(e, s.id)}
                                disabled={deletingId === s.id}
                                aria-label="Confirm delete chat"
                                className="focus-ring inline-flex items-center gap-1 rounded border border-[color-mix(in_oklch,var(--color-danger)_45%,transparent)] bg-[color-mix(in_oklch,var(--color-danger)_18%,transparent)] px-2 py-0.5 text-[length:var(--text-2xs)] font-medium text-[var(--color-danger)] transition-colors hover:bg-[color-mix(in_oklch,var(--color-danger)_30%,transparent)] disabled:opacity-40"
                              >
                                <Icon name="ph:trash" width={10} aria-hidden />
                                {deletingId === s.id ? "…" : "Delete"}
                              </button>
                            </span>
                          ) : coarsePointer ? (
                            /* Touch: one ⋯ menu carries every row action —
                               five permanent buttons per row ate the list. */
                            <span
                              className="chat-list-row-actions chat-list-row-actions--compact flex shrink-0 items-center self-center"
                              onClick={(e) => e.stopPropagation()}
                              onKeyDown={(e) => e.stopPropagation()}
                            >
                              {s.archived_at ? (
                                <IconButton
                                  icon="ph:arrow-counter-clockwise"
                                  aria-label={`Unarchive chat ${rowName}`}
                                  title="Unarchive chat"
                                  disabled={archivingId !== null}
                                  onClick={(e) => void setSessionArchived(e, s.id, false)}
                                  className="border border-[var(--border-hairline)]"
                                />
                              ) : null}
                              <OverflowMenu
                                ariaLabel={`Actions for chat ${rowName}`}
                                disabled={archivingId !== null}
                                className="h-9 w-9 shrink-0 rounded-md border border-[var(--border-hairline)] text-[var(--text-muted)]"
                                minWidth={224}
                              >
                                <PopoverItem
                                  icon={pinned ? "ph:bookmark-simple-fill" : "ph:bookmark-simple"}
                                  onSelect={() => togglePin(null, s.id)}
                                >
                                  {pinned ? "Unpin chat" : "Pin chat"}
                                </PopoverItem>
                                <PopoverItem
                                  icon={s.archived_at ? "ph:arrow-counter-clockwise" : "ph:archive"}
                                  onSelect={() => void setSessionArchived(null, s.id, !s.archived_at)}
                                >
                                  {s.archived_at ? "Unarchive chat" : "Archive chat"}
                                </PopoverItem>
                                <PopoverSeparator />
                                <PopoverItem
                                  checked={Boolean(s.keep)}
                                  checkedRole="checkbox"
                                  onSelect={() => void setSessionKeep(s.id, !s.keep)}
                                >
                                  {s.keep ? "Remove keep mark" : "Keep chat"}
                                </PopoverItem>
                                <PopoverItem icon="ph:calendar-bold" onSelect={() => void extendSessionAutoArchive(s.id, 7)}>
                                  Extend auto-archive +7 days
                                </PopoverItem>
                                <PopoverItem icon="ph:calendar-bold" onSelect={() => void extendSessionAutoArchive(s.id, 30)}>
                                  Extend auto-archive +30 days
                                </PopoverItem>
                                <PopoverSeparator />
                                <PopoverItem icon="ph:bug-bold" onSelect={() => debugSession(null, s)}>
                                  Debug chat
                                </PopoverItem>
                                <PopoverItem icon="ph:trash" danger onSelect={() => setConfirmDeleteId(s.id)}>
                                  Delete chat…
                                </PopoverItem>
                              </OverflowMenu>
                            </span>
                          ) : (
                            /* Row actions — pin (Cave-local), archive (PATCH), debug, delete.
                               Keyboard Enter on a button must not bubble into the
                               row's open handler. */
                            <span
                              className="chat-list-row-actions flex shrink-0 items-center gap-1 self-center"
                              onKeyDown={(e) => e.stopPropagation()}
                            >
                              <button
                                type="button"
                                onClick={(e) => togglePin(e, s.id)}
                                title={pinned ? "Unpin chat" : "Pin chat"}
                                aria-label={`${pinned ? "Unpin" : "Pin"} chat ${rowName}`}
                                aria-pressed={pinned}
                                className={[
                                  "focus-ring touch-always-visible inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-[var(--border-hairline)] transition-all hover:border-[color-mix(in_oklch,var(--accent-presence)_45%,transparent)] hover:bg-[color-mix(in_oklch,var(--accent-presence)_14%,transparent)] hover:text-[var(--accent-presence)] focus-visible:opacity-100 group-hover:opacity-100",
                                  pinned
                                    ? "text-[var(--accent-presence)] opacity-100"
                                    : "text-[var(--text-muted)] opacity-0",
                                ].join(" ")}
                              >
                                <Icon name={pinned ? "ph:bookmark-simple-fill" : "ph:bookmark-simple"} width={12} aria-hidden />
                              </button>
                              <button
                                type="button"
                                onClick={(e) => void setSessionArchived(e, s.id, !s.archived_at)}
                                disabled={archivingId !== null}
                                title={s.archived_at ? "Unarchive chat" : "Archive chat"}
                                aria-label={`${s.archived_at ? "Unarchive" : "Archive"} chat ${rowName}`}
                                className={[
                                  "focus-ring touch-always-visible inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-[var(--border-hairline)] transition-all hover:border-[var(--border-strong)] hover:bg-[var(--bg-raised)] hover:text-[var(--text-secondary)] focus-visible:opacity-100 group-hover:opacity-100 disabled:opacity-40",
                                  // On an archived chat the way back is always in view.
                                  s.archived_at ? "text-[var(--text-secondary)] opacity-100" : "text-[var(--text-muted)] opacity-0",
                                ].join(" ")}
                              >
                                <Icon name={s.archived_at ? "ph:arrow-counter-clockwise" : "ph:archive"} width={12} aria-hidden />
                              </button>
                              <span
                                onClick={(e) => e.stopPropagation()}
                                onKeyDown={(e) => e.stopPropagation()}
                              >
                                <OverflowMenu
                                  ariaLabel={`Archive controls for chat ${rowName}`}
                                  icon="ph:clock-counter-clockwise"
                                  size="lg"
                                  disabled={archivingId !== null}
                                  className="touch-always-visible shrink-0 rounded-md border border-[var(--border-hairline)] text-[var(--text-muted)] opacity-0 transition-all hover:border-[var(--border-strong)] hover:bg-[var(--bg-raised)] hover:text-[var(--text-secondary)] focus-visible:opacity-100 group-hover:opacity-100"
                                  minWidth={208}
                                >
                                  <PopoverItem
                                    checked={Boolean(s.keep)}
                                    checkedRole="checkbox"
                                    onSelect={() => void setSessionKeep(s.id, !s.keep)}
                                  >
                                    {s.keep ? "Remove keep mark" : "Keep chat"}
                                  </PopoverItem>
                                  <PopoverSeparator />
                                  <PopoverItem icon="ph:calendar-bold" onSelect={() => void extendSessionAutoArchive(s.id, 7)}>
                                    Extend auto-archive +7 days
                                  </PopoverItem>
                                  <PopoverItem icon="ph:calendar-bold" onSelect={() => void extendSessionAutoArchive(s.id, 30)}>
                                    Extend auto-archive +30 days
                                  </PopoverItem>
                                </OverflowMenu>
                              </span>
                              <button
                                type="button"
                                onClick={(e) => debugSession(e, s)}
                                title="Debug chat"
                                aria-label={`Debug chat ${rowName}`}
                                className="focus-ring touch-always-visible inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-[var(--border-hairline)] text-[var(--text-muted)] opacity-0 transition-all hover:border-[var(--border-strong)] hover:bg-[var(--bg-raised)] hover:text-[var(--text-secondary)] focus-visible:opacity-100 group-hover:opacity-100"
                              >
                                <Icon name="ph:bug-bold" width={12} aria-hidden />
                              </button>
                              <button
                                type="button"
                                onClick={(e) => { e.stopPropagation(); setConfirmDeleteId(s.id); }}
                                title="Delete chat"
                                aria-label={`Delete chat ${s.title || s.id}`}
                                className="focus-ring touch-always-visible inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-[var(--border-hairline)] text-[var(--text-muted)] opacity-0 transition-all hover:border-[color-mix(in_oklch,var(--color-danger)_45%,transparent)] hover:bg-[color-mix(in_oklch,var(--color-danger)_14%,transparent)] hover:text-[var(--color-danger)] focus-visible:opacity-100 group-hover:opacity-100"
                              >
                                <Icon name="ph:trash" width={12} aria-hidden />
                              </button>
                            </span>
                          ))}
                        </div>
                        </>
                        )}
                      </SortableChatListItem>
                      )}
                      </Fragment>
                    );
                  })}
                </ul>
                )}
              </li>
              </Fragment>
              );
            })}
          </ul>
            </SortableContext>
          </DndContext>
          )}

          {/* ── In conversations (CHAT-D9-02) — body matches for the query.
                 Title-filtered rows above stay primary; sessions already
                 visible there are deduped out of this section. ── */}
          {showContentSection && (
            <section aria-label="Matches in conversation content">
              <div className="flex items-center gap-1.5 border-y border-[var(--border-hairline)] bg-[color-mix(in_oklch,var(--bg-base)_86%,var(--foreground)_14%)] px-4 py-2">
                <Icon name="ph:chats" width={12} className="shrink-0 text-[var(--text-secondary)]" />
                <span className="truncate text-[length:var(--text-sm)] font-bold uppercase tracking-wide text-[var(--text-primary)]">
                  In conversations
                </span>
              </div>
              {contentLoading && contentMatches.length === 0 ? (
                <div aria-hidden className="space-y-px px-4 py-2">
                  {[0, 1].map((i) => (
                    <div key={i} className="flex flex-col gap-1.5 py-2.5">
                      <span className="ui-skeleton h-3 w-1/2" />
                      <span className="ui-skeleton h-2.5 w-3/4 opacity-60" />
                    </div>
                  ))}
                </div>
              ) : (
                <ul className="divide-y divide-[var(--border-hairline)]">
                  {contentMatches.map(({ hit, row }) => (
                    <li key={hit.sessionId}>
                      <div
                        role="button"
                        tabIndex={0}
                        onClick={() => { setActiveId(hit.sessionId); onOpen(hit.sessionId, row.familiarId, search.trim()); }}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") { setActiveId(hit.sessionId); onOpen(hit.sessionId, row.familiarId, search.trim()); }
                        }}
                        className="focus-ring-inset group flex cursor-pointer flex-col gap-0.5 px-4 py-2.5 transition-colors hover:bg-[var(--bg-raised)]/50"
                      >
                        <span className="flex items-baseline justify-between gap-2">
                          <ChatRowTitle
                            className="text-[length:var(--text-base)] font-semibold text-[var(--text-primary)]"
                            title={stripLeadingTrailingEmoji(row.title || hit.title || "(untitled chat)")}
                          />
                          <span className="shrink-0 text-[length:var(--text-xs)] text-[var(--text-muted)]">
                            {hit.matchCount === 1 ? "1 match" : `${hit.matchCount} matches`}
                          </span>
                        </span>
                        <span className="truncate text-[length:var(--text-sm)] text-[var(--text-muted)]">
                          <HighlightedSnippet snippet={hit.snippet} query={search.trim()} />
                        </span>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}
          </>
        )}
      </div>

      {/* ── Footer ── */}
      <footer className="chat-list-footer flex flex-none items-center gap-1.5 border-t border-[var(--border-hairline)] px-4 py-2 text-[length:var(--text-2xs)] text-[var(--text-muted)]">
        <kbd className="chat-list-kbd">{keys.enter}</kbd> open
        <span aria-hidden>·</span>
        <kbd className="chat-list-kbd">/</kbd> search
        <span aria-hidden>·</span>
        <kbd className="chat-list-kbd">{keys.mod}K</kbd> palette
      </footer>
      </section>
      {flowRunsOpen ? (
        <Suspense fallback={<p role="status">Loading Flow runs…</p>}>
          <FlowExecutionsDialog
            open
            sessions={sessions}
            onClose={() => setFlowRunsOpen(false)}
            onOpenSession={(sessionId, familiarId) => {
              onSessionsChanged?.();
              onOpen(sessionId, familiarId);
            }}
          />
        </Suspense>
      ) : null}
      {deletePending ? (
        <UndoToast
          key={deletePending.id}
          message={`Deleted ${deletePending.label}`}
          undoAriaLabel="Undo delete"
          onUndo={undoBulkDelete}
          onDismiss={commitBulkDelete}
        />
      ) : null}
      {broadcastOpen ? (
        <ChatBroadcastComposer
          count={selectedVisibleCount}
          // The VISIBLE selection, matching every other bulk action here: a row
          // hidden behind a collapsed section must not receive a broadcast it
          // was never shown to be selected for (chat-list-collapse.test.ts).
          targets={visibleIds.filter((id) => selectedIds.has(id))}
          onClose={() => setBroadcastOpen(false)}
          onSent={(results: BroadcastResult[]) => {
            const next: Record<string, "sent" | "failed"> = {};
            for (const r of results) next[r.sessionId] = r.ok ? "sent" : "failed";
            setBroadcastState(next);
            // Keep only the failures selected — a retry re-sends to those and
            // nothing else, since a send is not idempotent.
            const failures = new Set(failedTargets(results).map((t) => t.sessionId));
            setSelectedIds(failures);
            if (failures.size === 0) exitSelect();
          }}
        />
      ) : null}
    </div>
  );
}
