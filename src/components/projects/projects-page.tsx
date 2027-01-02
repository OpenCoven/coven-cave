"use client";

import { Button as CovenButton } from "@opencoven/ui/components/ui/button";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { useAnnouncer } from "@/components/ui/live-region";
import { SearchInput } from "@/components/ui/search-input";
import { StandardSelect, type StandardSelectGroup } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs } from "@/components/ui/tabs";
import { UndoToast } from "@/components/ui/undo-toast";
import { publishBoardChanged } from "@/lib/board-cache-events";
import type { Card } from "@/lib/cave-board-types";
import { normalizeProjectRoot } from "@/lib/cave-projects-types";
import type { ResolvedFamiliar } from "@/lib/familiar-resolve";
import { Icon } from "@/lib/icon";
import { readStoredValue, writeStoredValue } from "@/lib/local-json-storage";
import { PRIVATE_STATE_READ_ONLY_NOTE } from "@/lib/private-state-access";
import { publishProjectAccessChanged } from "@/lib/project-access-events";
import type { AccessState } from "@/lib/projects/access-page";
import { AccessOpRefusal, StaleAccessError, runAccessOp } from "@/lib/projects/access-requests";
import {
  accessCell,
  accessCellOp,
  draftAccessOps,
  nextDirectState,
  setAllFamiliarOps,
  stateAfterClick,
  withDirect,
  type AccessCell,
  type FamiliarAccessOp,
} from "@/lib/projects/project-access-matrix";
import type { ProjectAccessLevel } from "@/lib/project-access-levels";
import { isVisibleProjectChat, projectStatsById, taskProjectId } from "@/lib/projects/project-stats";
import {
  EMPTY_FILTER_REASONS,
  INDEX_FILTER_LABELS,
  buildIndexRows,
  filterTabDisabled,
  indexEmptyState,
  indexFilterCounts,
  indexSections,
  indexSummaryParts,
  moveRowFocus,
  nextIndexSort,
  visibleIndexFilters,
  visibleIndexRows,
  type IndexFilter,
  type IndexSort,
  type IndexSortKey,
  type IndexLayout,
  type IndexView,
} from "@/lib/projects/projects-index";
import {
  COLLAPSED_STORAGE_KEY,
  INDEX_ROUTE,
  INDEX_SORT_STORAGE_KEY,
  INDEX_VIEW_STORAGE_KEY,
  PINS_STORAGE_KEY,
  ROUTE_STORAGE_KEY,
  parseIdList,
  parseIndexSort,
  parseIndexView,
  parseProjectsRoute,
  resolveProjectsRoute,
  toggleId,
  type ProjectTab,
  type ProjectsRoute,
} from "@/lib/projects/projects-page-state";
import type { SessionRow } from "@/lib/types";
import { useMinuteTick } from "@/lib/use-minute-tick";
import { useProjects } from "@/lib/use-projects";
import { useSurfaceHistory } from "@/lib/use-surface-history";

import { NewProjectDialog, type NewProjectInput } from "./new-project-dialog";
import type { FamiliarAccess } from "./project-bits";
import { ProjectDetail } from "./project-detail";
import type { TaskTransition } from "./project-tabs";
import { ProjectsAccessView, ProjectsGridView, ProjectsRowsView } from "./projects-index-views";
import { useBoardCards, useProjectGrants } from "./use-projects-page-data";

import "@/styles/projects-page.css";

export type ProjectsPageProps = {
  familiars: readonly ResolvedFamiliar[];
  sessions: readonly SessionRow[];
  activeFamiliarId: string | null;
  onStartChat: (request: { familiarId: string; projectRoot: string }) => void;
  onOpenSession: (sessionId: string, familiarId?: string | null) => void;
  onOpenTask: (cardId: string) => void;
  onOpenTasksPage: () => void;
  /** Familiar → Projects: one familiar's access across every project. */
  onOpenFamiliarAccess: () => void;
  /** Re-reads the workspace's chats after one is archived here. */
  onSessionsChanged?: () => void;
};

type Toast = { id: number; message: string; undo: () => void };

const EMPTY_GRANTS = { grants: [], groups: [], privateStateProjectIds: new Set<string>() };
const SKELETON_ROWS = [0, 1, 2, 3, 4, 5, 6];

/** One View menu (issue 7164). Rows and Grid are layouts of one list; the
 *  Access matrix stays a tool of its own under its own label (#6843). */
const VIEW_MENU: StandardSelectGroup<IndexView>[] = [
  {
    label: "Layout",
    options: [
      { value: "rows", label: "Rows", icon: "ph:rows" },
      { value: "grid", label: "Grid", icon: "ph:squares-four" },
    ],
  },
  {
    label: "Access",
    options: [{ value: "access", label: "Access matrix", icon: "ph:users-three", detail: "Which familiars can open each project" }],
  },
];

function encodeRoute(route: ProjectsRoute): string {
  return route.projectId === null ? "" : JSON.stringify(route);
}

function isTypingTarget(target: EventTarget | null): boolean {
  const element = target as HTMLElement | null;
  if (!element || typeof element.tagName !== "string") return false;
  return element.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(element.tagName);
}

/**
 * The Projects page: every registered folder with who can work in it and what
 * is happening there, and one page per project. Chats, tasks and grants keep
 * their own homes; this page reads them by project and links back.
 */
export function ProjectsPage({
  familiars,
  sessions,
  activeFamiliarId,
  onStartChat,
  onOpenSession,
  onOpenTask,
  onOpenTasksPage,
  onOpenFamiliarAccess,
  onSessionsChanged,
}: ProjectsPageProps) {
  const { announce } = useAnnouncer();
  const projectsState = useProjects();
  const { projects } = projectsState;
  const grantsState = useProjectGrants();
  const board = useBoardCards();

  // The route is one history level: Back from a project returns to the index,
  // and Back between tabs returns to the previous tab. It is a string so the
  // history's identity check sees two equal routes as equal.
  const history = useSurfaceHistory<string>({
    id: "projects-page",
    initial: "",
    // A removed project is passed over, once the list can tell.
    exists: (stored) => {
      const { projectId } = parseProjectsRoute(stored);
      return !projectId || projectsState.loading || projects.some((project) => project.id === projectId);
    },
  });
  const restoredRef = useRef(false);
  useEffect(() => {
    if (restoredRef.current) return;
    restoredRef.current = true;
    const remembered = readStoredValue(ROUTE_STORAGE_KEY);
    if (remembered && !history.restored()) history.show(encodeRoute(parseProjectsRoute(remembered)));
  }, [history]);
  useEffect(() => {
    if (restoredRef.current) writeStoredValue(ROUTE_STORAGE_KEY, history.value);
  }, [history.value]);

  const knownIds = useMemo(() => new Set(projects.map((project) => project.id)), [projects]);
  const requestedRoute = useMemo(() => parseProjectsRoute(history.value), [history.value]);
  // Until the registry has loaded, a remembered project can't be told from a removed one.
  const route = projectsState.loading && projects.length === 0
    ? INDEX_ROUTE
    : resolveProjectsRoute(requestedRoute, knownIds);
  // Undo of a just-added project leaves its page only if you are still on it.
  const routeProjectRef = useRef<string | null>(null);
  useEffect(() => {
    routeProjectRef.current = route.projectId ?? null;
  }, [route.projectId]);

  const [view, setView] = useState<IndexView>("rows");
  // The layout Access returns to; Access itself is a separate mode (#6843).
  const [layout, setLayout] = useState<IndexLayout>("rows");
  const accessMode = view === "access";
  const [sort, setSort] = useState<IndexSort>(() => parseIndexSort(null));
  const [pins, setPins] = useState<string[]>([]);
  const [collapsed, setCollapsed] = useState<string[]>([]);
  const [filter, setFilter] = useState<IndexFilter>("all");
  const [query, setQuery] = useState("");
  const [dialogOpen, setDialogOpen] = useState(false);
  const [toast, setToast] = useState<Toast | null>(null);
  const [flashId, setFlashId] = useState<string | null>(null);
  const [flashTaskId, setFlashTaskId] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());

  // Stored preferences are read after mount so the first render matches the server's.
  useEffect(() => {
    const storedView = parseIndexView(readStoredValue(INDEX_VIEW_STORAGE_KEY));
    setView(storedView);
    if (storedView !== "access") setLayout(storedView);
    setSort(parseIndexSort(readStoredValue(INDEX_SORT_STORAGE_KEY)));
    setPins(parseIdList(readStoredValue(PINS_STORAGE_KEY)));
    setCollapsed(parseIdList(readStoredValue(COLLAPSED_STORAGE_KEY)));
  }, []);

  // Relative times and the idle/quiet split follow the clock, a minute at a time.
  const minute = useMinuteTick();
  useEffect(() => {
    setNow(Date.now());
  }, [minute]);

  useEffect(() => {
    if (!flashId && !flashTaskId) return;
    const timer = window.setTimeout(() => {
      setFlashId(null);
      setFlashTaskId(null);
    }, 1600);
    return () => window.clearTimeout(timer);
  }, [flashId, flashTaskId]);

  const chooseView = (next: IndexView) => {
    if (next !== "access") setLayout(next);
    setView(next);
    writeStoredValue(INDEX_VIEW_STORAGE_KEY, next);
  };
  const toggleAccessMode = () => chooseView(accessMode ? layout : "access");
  const chooseSort = (key: IndexSortKey) => {
    const next = nextIndexSort(sort, key);
    setSort(next);
    writeStoredValue(INDEX_SORT_STORAGE_KEY, JSON.stringify(next));
  };
  const togglePin = (projectId: string) => {
    const next = toggleId(pins, projectId);
    setPins(next);
    writeStoredValue(PINS_STORAGE_KEY, JSON.stringify(next));
    const name = projects.find((project) => project.id === projectId)?.name ?? "Project";
    announce(next.includes(projectId) ? `${name} pinned.` : `${name} unpinned.`);
  };
  const toggleSection = (key: string) => {
    const next = toggleId(collapsed, key);
    setCollapsed(next);
    writeStoredValue(COLLAPSED_STORAGE_KEY, JSON.stringify(next));
  };

  const openProject = useCallback(
    (projectId: string, tab: ProjectTab = "overview") => history.select(encodeRoute({ projectId, tab })),
    [history],
  );
  const openIndex = useCallback(() => history.select(""), [history]);

  // ── Derived data ──────────────────────────────────────────────────────────
  const visibleChats = useMemo(() => sessions.filter(isVisibleProjectChat), [sessions]);
  const stats = useMemo(
    () => projectStatsById({ projects, tasks: board.cards, chats: visibleChats, now }),
    [projects, board.cards, visibleChats, now],
  );
  const pinSet = useMemo(() => new Set(pins), [pins]);
  const rows = useMemo(() => buildIndexRows({ projects, stats, pins: pinSet, now }), [projects, stats, pinSet, now]);
  const visibleRows = useMemo(() => visibleIndexRows(rows, { filter, query, sort }), [rows, filter, query, sort]);
  const counts = useMemo(() => indexFilterCounts(rows, query), [rows, query]);
  // Which tabs show is judged over the whole registry, so the bar keeps its
  // shape while you type; a tab a search empties is disabled instead (#6842).
  const registryCounts = useMemo(() => indexFilterCounts(rows, ""), [rows]);
  const shownFilters = visibleIndexFilters(registryCounts, filter);
  const searching = query.trim().length > 0;
  const sections = useMemo(
    () => indexSections(visibleRows, { searching, collapsed: new Set(collapsed) }),
    [visibleRows, searching, collapsed],
  );

  // ── Access ────────────────────────────────────────────────────────────────
  const snapshot = grantsState.data ?? EMPTY_GRANTS;
  // Optimistic direct grants, keyed `familiarId:projectId`, shown until the
  // server's own snapshot replaces them.
  const [optimistic, setOptimistic] = useState<ReadonlyMap<string, AccessState>>(new Map());
  const [pendingKeys, setPendingKeys] = useState<ReadonlySet<string>>(new Set());
  // The matrix is read first; "Edit access" opens a draft that Save sends as
  // one batch (#6844). Keyed `familiarId:projectId`, valued the own grant.
  const [editingAccess, setEditingAccess] = useState(false);
  const [accessDraft, setAccessDraft] = useState<ReadonlyMap<string, ProjectAccessLevel | null>>(new Map());
  const [differsOnly, setDiffersOnly] = useState(false);

  const effectiveGrants = useMemo(() => {
    if (optimistic.size === 0) return snapshot.grants;
    const kept = snapshot.grants.filter((grant) => !optimistic.has(`${grant.familiarId}:${grant.projectId}`));
    const added = [...optimistic].flatMap(([key, state]) => {
      if (state === "none") return [];
      const split = key.indexOf(":");
      return [{ familiarId: key.slice(0, split), projectId: key.slice(split + 1), access: state }];
    });
    return [...kept, ...added] as typeof snapshot.grants;
  }, [snapshot, optimistic]);

  const cellFor = useCallback(
    (projectId: string, familiarId: string): AccessCell =>
      accessCell({
        grants: effectiveGrants,
        groups: snapshot.groups,
        familiarId,
        projectId,
        writeBlocked: snapshot.privateStateProjectIds.has(projectId),
      }),
    [effectiveGrants, snapshot],
  );

  const draftCellFor = useCallback(
    (projectId: string, familiarId: string): AccessCell => {
      const cell = cellFor(projectId, familiarId);
      const key = `${familiarId}:${projectId}`;
      return accessDraft.has(key) ? withDirect(cell, accessDraft.get(key) ?? null) : cell;
    },
    [cellFor, accessDraft],
  );
  const draftKeys = useMemo(() => new Set(accessDraft.keys()), [accessDraft]);

  const accessByProject = useMemo(() => {
    const map = new Map<string, FamiliarAccess[]>();
    for (const project of projects) {
      const entries: FamiliarAccess[] = [];
      for (const familiar of familiars) {
        const cell = cellFor(project.id, familiar.id);
        if (cell.state !== "none") entries.push({ familiar, cell });
      }
      map.set(project.id, entries);
    }
    return map;
  }, [projects, familiars, cellFor]);

  const applyAccessOps = useCallback(
    async (ops: readonly FamiliarAccessOp[], done: string) => {
      if (ops.length === 0) return;
      const observed = grantsState.data;
      if (!observed) {
        announce("Project access couldn’t be read, so nothing was changed.", "assertive");
        return;
      }
      // Each edit carries the familiar's own grant as last read. The server
      // refuses the edit if it changed since, rather than overwriting it.
      const expectedFor = (entry: FamiliarAccessOp) =>
        accessCell({
          grants: observed.grants,
          groups: observed.groups,
          familiarId: entry.familiarId,
          projectId: entry.op.projectId,
          writeBlocked: false,
        }).direct;
      const keys = ops.map((entry) => `${entry.familiarId}:${entry.op.projectId}`);
      setPendingKeys((current) => new Set([...current, ...keys]));
      setOptimistic((current) => {
        const next = new Map(current);
        for (const entry of ops) {
          next.set(`${entry.familiarId}:${entry.op.projectId}`, entry.op.op === "grant" ? entry.op.access : "none");
        }
        return next;
      });
      const results = await Promise.allSettled(ops.map((entry) => runAccessOp(entry.familiarId, entry.op, expectedFor(entry))));
      await grantsState.reload();
      setOptimistic((current) => {
        const next = new Map(current);
        for (const key of keys) next.delete(key);
        return next;
      });
      setPendingKeys((current) => {
        const next = new Set(current);
        for (const key of keys) next.delete(key);
        return next;
      });
      for (const projectId of new Set(ops.map((entry) => entry.op.projectId))) publishProjectAccessChanged(projectId);
      const failed = results.filter((result) => result.status === "rejected") as PromiseRejectedResult[];
      if (failed.length === 0) {
        announce(done);
        return;
      }
      const refusal = failed.find((result) => result.reason instanceof AccessOpRefusal);
      const stale = failed.some((result) => result.reason instanceof StaleAccessError);
      announce(
        refusal
          ? (refusal.reason as Error).message
          : stale
            ? "Access changed somewhere else, so that change wasn’t saved. The page now shows the current access."
            : failed.length === ops.length
            ? "Couldn’t change access. Is the desktop reachable?"
            : `${failed.length} of ${ops.length} access changes didn’t save.`,
        "assertive",
      );
    },
    [announce, grantsState],
  );

  const cycleAccess = useCallback(
    (cell: AccessCell) => {
      const key = `${cell.familiarId}:${cell.projectId}`;
      if (pendingKeys.has(key)) return;
      const familiar = familiars.find((entry) => entry.id === cell.familiarId)?.display_name ?? "Familiar";
      const project = projects.find((entry) => entry.id === cell.projectId)?.name ?? "this project";
      const after = stateAfterClick(cell);
      const word = after === "write" ? "Full access" : after === "read" ? "Read access" : "No access";
      void applyAccessOps(
        [{ familiarId: cell.familiarId, op: accessCellOp(cell) }],
        `${familiar} · ${project}: ${word}.`,
      );
    },
    [applyAccessOps, familiars, pendingKeys, projects],
  );

  // Cycles the draft, not the server. Landing back on the saved grant drops
  // the edit, so the pending count only counts real changes.
  const cycleDraft = useCallback(
    (shown: AccessCell) => {
      const key = `${shown.familiarId}:${shown.projectId}`;
      const saved = cellFor(shown.projectId, shown.familiarId);
      const next = nextDirectState(shown);
      const direct = next === "none" ? null : next;
      setAccessDraft((current) => {
        const draft = new Map(current);
        if (direct === saved.direct) draft.delete(key);
        else draft.set(key, direct);
        return draft;
      });
      const familiar = familiars.find((entry) => entry.id === shown.familiarId)?.display_name ?? "Familiar";
      const after = withDirect(saved, direct).state;
      announce(`${familiar}: ${after === "write" ? "Full access" : after === "read" ? "Read access" : "No access"}, not saved yet.`);
    },
    [announce, cellFor, familiars],
  );
  const saveAccessDraft = () => {
    const ops = draftAccessOps(accessDraft);
    setAccessDraft(new Map());
    setEditingAccess(false);
    void applyAccessOps(ops, `${ops.length} access change${ops.length === 1 ? "" : "s"} saved.`);
  };
  const discardAccessDraft = () => {
    const had = accessDraft.size;
    setAccessDraft(new Map());
    setEditingAccess(false);
    if (had > 0) announce(`${had} unsaved change${had === 1 ? "" : "s"} discarded.`);
  };

  // ── Keyboard ──────────────────────────────────────────────────────────────
  const searchRef = useRef<HTMLInputElement>(null);
  const rowRefs = useRef<Array<HTMLButtonElement | null>>([]);
  rowRefs.current.length = visibleRows.length;
  const onIndex = route.projectId === null;

  useEffect(() => {
    if (!onIndex || dialogOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
      // A page shortcut must not fire from inside a dialog or popover above it.
      const target = event.target as HTMLElement | null;
      if (target?.closest?.('[role="dialog"], [role="menu"], [role="listbox"]')) return;
      if (isTypingTarget(event.target)) return;
      // With no projects there is nothing to filter or map; N still works.
      const empty = rows.length === 0;
      if (event.key === "/") {
        if (empty) return;
        event.preventDefault();
        searchRef.current?.focus();
        return;
      }
      if (event.key === "n" || event.key === "N") {
        event.preventDefault();
        setDialogOpen(true);
        return;
      }
      if (event.key === "a" || event.key === "A") {
        if (empty) return;
        event.preventDefault();
        toggleAccessMode();
        return;
      }
      if (view !== "rows") return;
      const delta = event.key === "ArrowDown" || event.key === "j" ? 1 : event.key === "ArrowUp" || event.key === "k" ? -1 : 0;
      if (delta === 0) return;
      const buttons = rowRefs.current;
      const current = buttons.findIndex((button) => button === document.activeElement);
      const next = moveRowFocus(current === -1 ? null : current, delta as 1 | -1, visibleRows.length);
      if (next === null) return;
      event.preventDefault();
      buttons[next]?.focus();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
    // toggleAccessMode reads only view and layout, both listed here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [onIndex, dialogOpen, view, layout, visibleRows.length, rows.length]);

  // ── Mutations ─────────────────────────────────────────────────────────────
  const addProject = async (input: NewProjectInput): Promise<string | null> => {
    let created;
    try {
      created = await projectsState.createProjectOrThrow(input.name, input.root, {
        ...(input.repoUrl ? { repoUrl: input.repoUrl } : {}),
      });
    } catch (error) {
      return error instanceof Error && error.message ? error.message : "Couldn’t add the project. Is the desktop reachable?";
    }
    let note = "";
    if (activeFamiliarId && input.access !== "none") {
      try {
        // A project registered a moment ago has no grants yet.
        await runAccessOp(activeFamiliarId, { projectId: created.id, op: "grant", access: input.access }, null);
      } catch (error) {
        if (error instanceof AccessOpRefusal) {
          // The folder holds Cave's private state: Read is the most it takes.
          try {
            await runAccessOp(activeFamiliarId, { projectId: created.id, op: "grant", access: "read" }, null);
            note = ` ${PRIVATE_STATE_READ_ONLY_NOTE}`;
          } catch {
            note = " Access wasn’t granted; set it from the Access tab.";
          }
        } else {
          note = " Access wasn’t granted; set it from the Access tab.";
        }
      }
      publishProjectAccessChanged(created.id);
      // Land with the new grant already read, so the page never asks for the
      // access just chosen (issue 7164).
      await grantsState.reload();
    }
    setDialogOpen(false);
    setQuery("");
    setFilter("all");
    setFlashId(created.id);
    // A new project opens on its own page (issue 7164).
    openProject(created.id);
    announce(`Project added.${note}`);
    setToast({
      id: Date.now(),
      message: `Added ${created.name}.${note}`,
      undo: () => {
        void (async () => {
          const ok = await projectsState.deleteProject(created.id);
          void grantsState.reload();
          if (ok && routeProjectRef.current === created.id) history.show("");
          announce(ok ? `${created.name} removed from the registry.` : "Couldn’t undo. Remove the project from its Settings tab.", ok ? "polite" : "assertive");
        })();
      },
    });
    return null;
  };

  const createTask = async (projectId: string, title: string, familiarId: string | null): Promise<string | null> => {
    try {
      const res = await fetch("/api/board", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ title, projectId, familiarId }),
      });
      const body = (await res.json().catch(() => null)) as { ok?: boolean; card?: { id?: string }; error?: string } | null;
      if (!res.ok || !body?.ok) return body?.error ? `Couldn’t add the task: ${body.error}` : "Couldn’t add the task. Is the desktop reachable?";
      publishBoardChanged();
      await board.reload({ force: true });
      if (body.card?.id) setFlashTaskId(body.card.id);
      announce("Task added.");
      return null;
    } catch {
      return "Couldn’t add the task. Is the desktop reachable?";
    }
  };

  const transitionTask = async (card: Card, transition: TaskTransition): Promise<boolean> => {
    const failure = transition === "approve" ? "Couldn’t approve the task." : "Couldn’t retry the task.";
    try {
      const res = await fetch(`/api/board/${encodeURIComponent(card.id)}/lifecycle`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(transition === "approve" ? { to: "completed" } : { to: "queued", retry: true }),
      });
      const body = (await res.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
      if (!res.ok || !body?.ok) {
        announce(body?.error ? `${failure} ${body.error}` : failure, "assertive");
        return false;
      }
      publishBoardChanged();
      await board.reload({ force: true });
      announce(transition === "approve" ? `“${card.title}” approved and completed.` : `“${card.title}” queued again.`);
      return true;
    } catch {
      announce(failure, "assertive");
      return false;
    }
  };

  // ── Render ────────────────────────────────────────────────────────────────
  const activeFamiliar = familiars.find((familiar) => familiar.id === activeFamiliarId) ?? null;
  const dialog = (
    <NewProjectDialog
      open={dialogOpen}
      registered={projects}
      familiarName={activeFamiliar ? activeFamiliar.display_name || activeFamiliar.name || activeFamiliar.id : null}
      onClose={() => setDialogOpen(false)}
      onSubmit={addProject}
    />
  );
  const toastNode = toast ? (
    <UndoToast
      key={toast.id}
      icon="ph:check-circle"
      message={toast.message}
      onUndo={() => {
        toast.undo();
        setToast(null);
      }}
      onDismiss={() => setToast(null)}
      durationMs={6000}
      autoDismiss
    />
  ) : null;

  const detailRow = route.projectId ? rows.find((row) => row.project.id === route.projectId) ?? null : null;
  if (detailRow) {
    const { project } = detailRow;
    const root = normalizeProjectRoot(project.root);
    const projectIds = knownIds;
    const idByRoot = new Map(projects.map((entry) => [normalizeProjectRoot(entry.root), entry.id]));
    const projectChats = visibleChats
      .filter((chat) => normalizeProjectRoot(chat.project_root) === root)
      .sort((a, b) => Date.parse(b.updated_at) - Date.parse(a.updated_at));
    const projectTasks = board.cards.filter((card) => taskProjectId(card, projectIds, idByRoot) === project.id);
    const cells = familiars.map((familiar) => cellFor(project.id, familiar.id));
    return (
      <div className="cave-projects" data-projects-route="project">
        <ProjectDetail
          key={project.id}
          row={detailRow}
          tab={route.tab}
          now={now}
          familiars={familiars}
          cells={cells}
          groups={snapshot.groups}
          pendingKeys={pendingKeys}
          accessBusy={pendingKeys.size > 0}
          accessUnavailable={grantsState.data === null && grantsState.failed}
          accessLoading={grantsState.data === null && !grantsState.failed}
          writeBlocked={snapshot.privateStateProjectIds.has(project.id)}
          chats={projectChats}
          tasks={projectTasks}
          tasksUnavailable={board.failed}
          activeFamiliarId={activeFamiliarId}
          flashTaskId={flashTaskId}
          onTab={(tab) => openProject(project.id, tab)}
          onBack={openIndex}
          onTogglePin={() => togglePin(project.id)}
          onCycleAccess={cycleAccess}
          onSetAllAccess={(target) =>
            void applyAccessOps(
              setAllFamiliarOps(cells, target),
              target === "none"
                ? `Every familiar’s own grant to ${project.name} removed.`
                : `Every familiar set to ${target === "write" ? "Full" : "Read"} in ${project.name}.`,
            )
          }
          onStartChat={(familiarId) => onStartChat({ familiarId, projectRoot: project.root })}
          onOpenSession={onOpenSession}
          onArchiveSession={async (session) => {
            const title = session.title || "Untitled chat";
            try {
              // The same undo-safe sessions PATCH the chat list uses.
              const res = await fetch(`/api/sessions/${encodeURIComponent(session.id)}`, {
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ archived: true }),
              });
              const json = (await res.json().catch(() => ({ ok: false }))) as { ok?: boolean };
              if (!res.ok || !json.ok) throw new Error("refused");
              announce(`“${title}” archived.`);
              onSessionsChanged?.();
              return true;
            } catch {
              announce(`Couldn’t archive “${title}”.`, "assertive");
              return false;
            }
          }}
          onOpenTask={onOpenTask}
          onOpenTasksPage={onOpenTasksPage}
          onOpenFamiliarAccess={onOpenFamiliarAccess}
          onRetryTasks={() => void board.reload({ force: true })}
          onRetryAccess={() => void grantsState.reload()}
          onCreateTask={(title, familiarId) => createTask(project.id, title, familiarId)}
          onTransitionTask={transitionTask}
          onRename={async (name) => {
            const ok = await projectsState.renameProject(project.id, name);
            if (ok) announce("Project renamed.");
            return ok;
          }}
          onSaveRepoUrl={async (repoUrl) => {
            const ok = await projectsState.updateRepoUrl(project.id, repoUrl);
            if (ok) announce(repoUrl ? "GitHub repository linked." : "GitHub repository unlinked.");
            return ok;
          }}
          onConfirmRoot={async () => {
            const result = await projectsState.confirmRoot(project.id);
            if (result.ok) announce("Folder confirmed.");
            return result;
          }}
          onRemove={async () => {
            const ok = await projectsState.deleteProject(project.id);
            if (!ok) return false;
            history.show("");
            void grantsState.reload();
            publishProjectAccessChanged(project.id);
            // No undo here: removal revokes the project's grants on the server,
            // and re-adding the folder would not bring them back.
            announce("Project removed from the registry.");
            return true;
          }}
        />
        {dialog}
        {toastNode}
      </div>
    );
  }

  const loading = projectsState.loading && projects.length === 0;
  const loadFailed = Boolean(projectsState.error) && projects.length === 0;
  const hasProjects = rows.length > 0;
  const welcome = !hasProjects && !loading && !loadFailed;
  const summary = indexSummaryParts(rows);
  const empty = indexEmptyState(filter, query);
  const onEmptyAction = () => {
    if (empty.action.kind === "clear-search") setQuery("");
    else if (empty.action.kind === "start-task") onOpenTasksPage();
    else setFilter("all");
  };

  return (
    <div className="cave-projects" data-projects-route="index">
      <header className="cave-projects__head" data-bare={hasProjects ? undefined : true}>
        <div className="cave-projects__head-row">
          <div className="cave-projects__head-text">
            <h2 className="cave-projects__title">Projects</h2>
            {/* A registry with nothing in it shows only its welcome (issue 7164). */}
            {welcome ? null : (
              <p className="cave-projects__summary">
                {loading ? (
                  "Loading projects…"
                ) : loadFailed ? (
                  "Projects unavailable"
                ) : (
                  <>
                    {summary.lead}
                    {summary.needs > 0 ? (
                      <>
                        {" · "}
                        <CovenButton variant="link" density="compact"
                          type="button"
                          className="cave-projects__inline-action focus-ring"
                          aria-pressed={filter === "needs"}
                          onClick={() => setFilter("needs")}
                        >
                          {summary.needs} {summary.needs === 1 ? "needs" : "need"} you
                        </CovenButton>
                      </>
                    ) : null}
                  </>
                )}
              </p>
            )}
          </div>
          {hasProjects ? (
            <Button variant="primary" size="sm" leadingIcon="ph:plus-bold" aria-keyshortcuts="N" onClick={() => setDialogOpen(true)}>
              New project
            </Button>
          ) : null}
        </div>
        {hasProjects ? (
          <div className="cave-projects__toolbar">
            {/* Only the states that separate projects show (issue 7164). A tab a
                search empties is disabled with its reason, so the bar keeps its
                shape while you type (#6842). */}
            {shownFilters.length > 1 ? (
              <Tabs
                size="sm"
                bordered={false}
                ariaLabel="Filter projects by status"
                value={filter}
                onChange={setFilter}
                indicator="slide"
                items={shownFilters.map((id) => {
                  const disabled = filterTabDisabled(id, counts[id], filter);
                  return {
                    id,
                    label: INDEX_FILTER_LABELS[id],
                    count: counts[id],
                    disabled,
                    title: disabled && id !== "all" ? EMPTY_FILTER_REASONS[id] : undefined,
                  };
                })}
              />
            ) : null}
            <div className="cave-projects__toolbar-end">
              <SearchInput
                ref={searchRef}
                value={query}
                onValueChange={setQuery}
                clearable
                placeholder="Filter projects…"
                aria-label="Filter projects"
                aria-keyshortcuts="/"
                containerClassName="cave-projects__search"
              />
              <span className="cave-projects__view">
                <StandardSelect
                  label="View"
                  value={view}
                  onChange={chooseView}
                  options={VIEW_MENU}
                  renderValue={(selected) => (
                    <span className="cave-projects__view-value">
                      {selected?.icon ? <Icon name={selected.icon} width={14} aria-hidden /> : null}
                      <span>{selected?.label}</span>
                    </span>
                  )}
                />
              </span>
            </div>
          </div>
        ) : null}
      </header>

      <div className="cave-projects__body">
        {loading ? (
          <div className="cave-projects__loading" role="status" aria-label="Loading projects">
            {SKELETON_ROWS.map((row) => (
              <div key={row} className="cave-projects__skeleton-row">
                <Skeleton variant="avatar" />
                <div className="cave-projects__skeleton-text">
                  <Skeleton variant="text" />
                  <Skeleton variant="text-sm" />
                </div>
              </div>
            ))}
          </div>
        ) : loadFailed ? (
          <ErrorState
            headline="Couldn’t load projects"
            subtitle="The desktop didn’t answer. Your folders and grants are untouched."
            actions={
              <Button variant="secondary" size="sm" leadingIcon="ph:arrows-clockwise" onClick={() => void projectsState.reload()}>
                Retry
              </Button>
            }
          />
        ) : rows.length === 0 ? (
          <EmptyState
            className="cave-projects__empty"
            icon="ph:folder-open"
            headline="No projects yet"
            subtitle="A project is a folder your familiars can work in. Its chats and tasks gather here."
            actions={
              <Button variant="primary" size="sm" leadingIcon="ph:plus-bold" onClick={() => setDialogOpen(true)}>
                New project
              </Button>
            }
          />
        ) : visibleRows.length === 0 ? (
          <EmptyState
            className="cave-projects__empty"
            icon={empty.icon}
            headline={empty.headline}
            actions={<Button variant="secondary" size="sm" onClick={onEmptyAction}>{empty.action.label}</Button>}
          />
        ) : view === "rows" ? (
          <ProjectsRowsView
            rows={visibleRows}
            sort={sort}
            now={now}
            onSort={chooseSort}
            rowRefs={rowRefs}
            accessByProject={accessByProject}
            tasksUnavailable={board.failed}
            flashId={flashId}
            onOpen={openProject}
            onTogglePin={togglePin}
          />
        ) : view === "grid" ? (
          <ProjectsGridView
            sections={sections}
            searching={searching}
            onToggleSection={toggleSection}
            accessByProject={accessByProject}
            tasksUnavailable={board.failed}
            flashId={flashId}
            onOpen={openProject}
            onTogglePin={togglePin}
          />
        ) : grantsState.data === null && grantsState.failed ? (
          <ErrorState
            headline="Couldn’t load access"
            subtitle="The desktop didn’t answer. Your grants are untouched."
            actions={
              <Button variant="secondary" size="sm" leadingIcon="ph:arrows-clockwise" onClick={() => void grantsState.reload()}>
                Retry
              </Button>
            }
          />
        ) : familiars.length === 0 ? (
          <EmptyState
            compact
            icon="ph:users-three"
            headline="No familiars yet"
            subtitle="Summon a familiar, then grant it access to a project here."
          />
        ) : (
          <ProjectsAccessView
            rows={visibleRows}
            familiars={familiars}
            cellFor={draftCellFor}
            changedKeys={draftKeys}
            pendingKeys={pendingKeys}
            privateStateIds={snapshot.privateStateProjectIds}
            editing={editingAccess}
            differsOnly={differsOnly}
            onToggleDiffers={() => setDiffersOnly((value) => !value)}
            onEdit={() => setEditingAccess(true)}
            onDiscard={discardAccessDraft}
            onSave={saveAccessDraft}
            onOpen={(projectId) => openProject(projectId, "access")}
            onCycle={cycleDraft}
          />
        )}
      </div>
      {dialog}
      {toastNode}
    </div>
  );
}
