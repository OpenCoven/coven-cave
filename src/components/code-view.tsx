"use client";

/**
 * CodeView — the dedicated Code surface (cave-k0ua): a Codex-style
 * multi-session coding tab. Reverses the earlier Code-mode retirement on the
 * owner's request; default-on since phase 2 (cave-m6ys).
 *
 * Phase 3+ (this shape): top-level Review/Work/GitHub tabs, with GitHub
 * carrying a secondary Activity/PRs/Issues/Reviews filter, the session rail
 * (grouped by project, git-attribution badges, + New session) and the
 * per-session Coding Desk — a persistent terminal center beside a resizable
 * context dock (Changes | Files | Pull request | Inspector | GitHub | Browser)
 * with the follow-up composer (code-composer.tsx) under both. New sessions
 * start via code-new-session.tsx — project + familiar + optional fresh
 * worktree. CodeView hosts the whole GitHubView under the GitHub destination;
 * the dock's GitHub tab mounts a second, session-scoped copy so triage never
 * has to displace a running shell. Workspace routing lives outside this
 * component.
 *
 * TWO GITHUB SURFACES ARE INTENTIONAL (cave-xxp9f, owner decision 2026-08-15).
 * The 2026-07-26 Coding Room design said "there is no top-level GitHub page",
 * and cave-uod42 (#4319) built the dock tab without removing these top tabs.
 * That split is now the decision rather than drift:
 *   - top tabs  — full-width triage, for scanning a long list
 *   - dock tab  — a session-scoped glance that never displaces a running shell
 * Pending-GitHub navigation (pending-code-navigation.ts) therefore keeps
 * routing to the TOP tabs, and tests/code-surface.spec.ts pins that landing.
 * Do not "reconcile" either to the spec line above without a new owner call —
 * note the design doc itself is not in this repository, so this comment is the
 * record.
 */

import { PageTabs } from "@/components/ui/tabs";
import { useCallback, useEffect, useContext, useLayoutEffect, useId, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import dynamic from "next/dynamic";
import { createPortal } from "react-dom";
import { replaceHistoryUrl } from "@/lib/history-url";
import { useTrackedSurfaceValue } from "@/lib/use-surface-history";
import { Icon } from "@/lib/icon";
import {
  codeReviewQueue,
  resolvePendingCodeOpenSessionId,
  type CodeQueueMode,
} from "@/lib/code-review-queue";
import {
  CODE_GITHUB_TABS,
  CODE_TRACKER_DETAIL_MIN_WIDTH_PX,
  codeRoomFits,
  codeSessionWorkRoot,
  isCodeGithubTab,
  parseCodeDeepLink,
  type CodeGithubTab,
  type CodeTopTab,
  type CodeWorkbenchTab,
} from "@/lib/code-surface";
import { codeComboFromEvent, isCodeShortcutTarget } from "@/lib/code-shortcuts";
import type { Filter as GitHubFilter } from "@/components/github-view-data";
import { CodeSessionPicker } from "@/components/code-session-picker";
import { RoleSurfaceHeaderElement } from "@/components/role-surface-host";
import { CodeTracker } from "@/components/code-tracker";
import { Button } from "@/components/ui/button";
import { SurfaceFocusButton, useSurfaceExpanded } from "@/components/ui/surface-focus";
import { CodeWorkbench } from "@/components/code-workbench";
import { CodeNewSession } from "@/components/code-new-session";
import { CodeSourceContext } from "@/components/code-source-context";
import { GithubOrganizationSettings } from "@/components/settings-github";

import type { GitHubItemTarget } from "@/lib/github-item-url";
import type { PendingCodeOpen } from "@/lib/pending-code-open";
import { codeTopTabForGitHubTarget, type PendingCodeNavigation } from "@/lib/pending-code-navigation";
import type { Familiar, SessionRow } from "@/lib/types";
import { useResolvedFamiliars } from "@/lib/familiar-resolve";
import { useIsMobile } from "@/lib/use-viewport";
import { useMeasuredWidth } from "@/lib/use-measured-width";
import { useAnnouncer } from "@/components/ui/live-region";
import { stopArchivedDeskTerminals } from "@/components/code-terminal-drawer";

// GitHubView keeps its own chunk: CodeView opens far more often than its
// GitHub tabs, and github-view is a 3k-line surface (same split posture as
// lazy-surfaces.tsx, done locally to avoid a lazy-surfaces ↔ code-view cycle).
const LazyGitHubView = dynamic(
  () => import("@/components/github-view").then((m) => m.GitHubView),
  { ssr: false },
);

// The Work scheduler carries its own stylesheet and polls three endpoints, so
// it stays out of the Sessions chunk the room opens on (cave-7c329).
const LazyWorkScheduler = dynamic(
  () => import("@/components/code-work-scheduler").then((m) => m.CodeWorkScheduler),
  { ssr: false },
);

// The GitHub sub-tabs and the GitHubView filter each one drives.
const GITHUB_TAB_FILTER: Record<CodeGithubTab, GitHubFilter> = {
  activity: "all",
  prs: "pr",
  issues: "issue",
  reviews: "review_request",
};
const GITHUB_TAB_META: Record<
  CodeGithubTab,
  { label: string; icon: Parameters<typeof Icon>[0]["name"] }
> = {
  activity: { label: "Activity", icon: "ph:bell" },
  prs: { label: "PRs", icon: "ph:git-pull-request" },
  issues: { label: "Issues", icon: "ph:circle-dashed" },
  reviews: { label: "Reviews", icon: "ph:check-circle" },
};

function topTabForNavigation(request: PendingCodeNavigation): CodeTopTab {
  return request.kind === "github-item"
    ? codeTopTabForGitHubTarget(request.target)
    : request.topTab;
}

function githubTabFromTopTab(topTab: CodeTopTab | null | undefined): CodeGithubTab | null {
  return isCodeGithubTab(topTab) ? topTab : null;
}

export type CodeViewProps = {
  sessions: SessionRow[];
  familiar?: Familiar;
  sessionsLoading?: boolean;
  sessionsFailed?: boolean;
  onJumpToSession: (sessionId: string, familiarId?: string | null) => void;
  onFocusCard: (cardId: string) => void;
  navigationRequest?: PendingCodeNavigation | null;
  onNavigationHandled?: (nonce: number) => void;
  /** A file/diff open raised anywhere in the app (cave-ohcj): the workspace
   *  routes cave:open-project-file / cave:open-file-diff /
   *  cave:browse-project-files here instead of Chat's code rail. */
  pendingOpen?: PendingCodeOpen | null;
  onPendingOpenHandled?: () => void;
  onTasksRefresh: () => void;
  /** Re-poll the session list now (the inspector changed a branch or worktree). */
  onSessionsRefresh?: () => void;
};

export function CodeView({
  sessions, familiar, sessionsLoading, sessionsFailed,
  onJumpToSession,
  onFocusCard,
  navigationRequest,
  onNavigationHandled,
  pendingOpen,
  onPendingOpenHandled,
  onTasksRefresh,
  onSessionsRefresh,
}: CodeViewProps) {
  // `?mode=code&session=<id>&ctab=<sessions|activity|prs|issues|reviews>&wtab=<diff|files|terminal|pr>`
  // deep link — parsed once (initializer stays PURE: React StrictMode runs it
  // twice, so stripping here would feed the second run an already-stripped
  // URL and lose the target), then stripped in a mount effect (the
  // workspace's ?mode= idiom) so reloads stay clean. wtab is forwarded to the
  // workbench for the deep-linked session only.
  const [deepLink] = useState(() => {
    if (typeof window === "undefined") return null;
    return parseCodeDeepLink(new URLSearchParams(window.location.search));
  });
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (!params.has("session") && !params.has("ctab") && !params.has("wtab")) return;
    params.delete("session");
    params.delete("ctab");
    params.delete("wtab");
    const query = params.toString();
    replaceHistoryUrl(window.location.pathname + (query ? `?${query}` : "") + window.location.hash);
  }, []);
  const [topTab, setTopTab] = useState<CodeTopTab>(
    pendingOpen
      ? "sessions"
      : navigationRequest
        ? topTabForNavigation(navigationRequest)
        : deepLink?.topTab ?? "sessions",
  );
  const selectTopTab = useTrackedSurfaceValue({ id: "code:surface", value: topTab, onRestore: setTopTab });
  const [lastGithubTab, setLastGithubTab] = useState<CodeGithubTab>(
    githubTabFromTopTab(
      pendingOpen
        ? navigationRequest
          ? topTabForNavigation(navigationRequest)
          : deepLink?.topTab ?? null
        : navigationRequest
          ? topTabForNavigation(navigationRequest)
          : deepLink?.topTab ?? null,
    ) ?? "activity",
  );
  const lastGithubTabRef = useRef(lastGithubTab);
  const rememberGithubTab = useCallback((nextTopTab: CodeTopTab | null | undefined) => {
    const nextGithubTab = githubTabFromTopTab(nextTopTab);
    if (!nextGithubTab || lastGithubTabRef.current === nextGithubTab) return;
    lastGithubTabRef.current = nextGithubTab;
    setLastGithubTab(nextGithubTab);
  }, []);
  const [initialGithubTarget, setInitialGithubTarget] = useState<GitHubItemTarget | null>(
    pendingOpen
      ? null
      : navigationRequest?.kind === "github-item"
        ? navigationRequest.target
        : null,
  );
  const [githubNavigationKey, setGithubNavigationKey] = useState(
    navigationRequest?.nonce ?? 0,
  );
  const handledNavigationNonceRef = useRef<number | null>(null);
  useEffect(() => {
    if (!navigationRequest) return;
    if (handledNavigationNonceRef.current === navigationRequest.nonce) return;
    const nextTopTab = topTabForNavigation(navigationRequest);
    setTopTab(nextTopTab);
    rememberGithubTab(nextTopTab);
    setInitialGithubTarget(
      navigationRequest.kind === "github-item" ? navigationRequest.target : null,
    );
    setGithubNavigationKey(navigationRequest.nonce);
    handledNavigationNonceRef.current = navigationRequest.nonce;
    onNavigationHandled?.(navigationRequest.nonce);
  }, [navigationRequest, onNavigationHandled, rememberGithubTab]);
  const githubTab: CodeGithubTab | null = isCodeGithubTab(topTab) ? topTab : null;
  const githubFilterBaseId = useId().replaceAll(":", "");
  const githubFilterRefs = useRef<Record<CodeGithubTab, HTMLButtonElement | null>>({
    activity: null,
    prs: null,
    issues: null,
    reviews: null,
  });
  const githubFilterTabId = useCallback(
    (id: CodeGithubTab) => `${githubFilterBaseId}-github-filter-tab-${id}`,
    [githubFilterBaseId],
  );
  const githubFilterPanelId = useCallback(
    (id: CodeGithubTab) => `${githubFilterBaseId}-github-filter-panel-${id}`,
    [githubFilterBaseId],
  );
  const selectGithubTab = useCallback((id: CodeGithubTab, focus = false) => {
    rememberGithubTab(id);
    selectTopTab(id);
    if (focus) githubFilterRefs.current[id]?.focus();
  }, [rememberGithubTab, selectTopTab]);
  const handleGithubFilterKeyDown = useCallback(
    (event: ReactKeyboardEvent<HTMLButtonElement>, id: CodeGithubTab) => {
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      const currentIndex = CODE_GITHUB_TABS.indexOf(id);
      if (currentIndex < 0) return;
      let nextIndex: number | null = null;
      if (event.key === "ArrowRight") {
        nextIndex = (currentIndex + 1) % CODE_GITHUB_TABS.length;
      } else if (event.key === "ArrowLeft") {
        nextIndex = (currentIndex - 1 + CODE_GITHUB_TABS.length) % CODE_GITHUB_TABS.length;
      } else if (event.key === "Home") {
        nextIndex = 0;
      } else if (event.key === "End") {
        nextIndex = CODE_GITHUB_TABS.length - 1;
      }
      if (nextIndex === null) return;
      event.preventDefault();
      selectGithubTab(CODE_GITHUB_TABS[nextIndex], true);
    },
    [selectGithubTab],
  );
  // Selection is tri-state for the mobile drill-in: `undefined` = nothing
  // chosen yet (auto-pick allowed), `null` = the user explicitly went Back to
  // the session list (auto-pick must NOT re-select), string = a session.
  const [selectedId, setSelectedId] = useState<string | null | undefined>(
    deepLink?.sessionId ?? undefined,
  );
  const [workbenchOpen, setWorkbenchOpen] = useState(Boolean(deepLink?.sessionId || pendingOpen));
  const [queueMode, setQueueMode] = useState<CodeQueueMode>("reviewable");
  const panelOpenBySessionRef = useRef({
    review: new Map<string, boolean>(),
    terminal: new Map<string, boolean>(),
  });
  const [, setPanelStateVersion] = useState(0);
  const [initialWorkbenchTab, setInitialWorkbenchTab] = useState<{
    sessionId: string;
    tab: CodeWorkbenchTab;
  } | null>(deepLink?.sessionId ? { sessionId: deepLink.sessionId, tab: deepLink.workbenchTab } : null);
  const [newSessionOpen, setNewSessionOpen] = useState(false);
  // The workbench picker offers "start a new session about <query>" when the
  // filter matches nothing. There is no title field to set — a session's title
  // is the daemon's, derived from the conversation — so the typed text seeds
  // the kickoff prompt instead of being silently dropped.
  const [newSessionSeed, setNewSessionSeed] = useState("");
  // A session created HERE isn't in the polled list yet; hold its selection
  // until /api/sessions/list catches up instead of auto-picking the newest.
  const pendingNewIdRef = useRef<string | null>(null);
  // On a phone the rail IS the landing screen — auto-picking the newest
  // session would skip the list and drop the user straight into a workbench
  // with no context. Decided once, from the Room's own measured width: this
  // surface renders inside the role-surface host and can sit in a split, so a
  // viewport query answers a question nobody asked (cave-k3a9u).
  const roomRef = useRef<HTMLDivElement | null>(null);
  const headerSlot = useContext(RoleSurfaceHeaderElement);
  const expanded = useSurfaceExpanded();
  const lastFocusMode = useRef(expanded);
  const restoreFocusToggle = useRef(false);
  useLayoutEffect(() => {
    if (expanded !== lastFocusMode.current) {
      lastFocusMode.current = expanded;
      restoreFocusToggle.current = true;
    }
    if (!restoreFocusToggle.current || !headerSlot?.isConnected) return;
    const frame = requestAnimationFrame(() => {
      const toggle = headerSlot.querySelector<HTMLButtonElement>("[data-surface-focus-toggle]");
      if (toggle?.isConnected) {
        toggle.focus({ preventScroll: true });
        restoreFocusToggle.current = false;
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [expanded, headerSlot]);
  const roomWidth = useMeasuredWidth(roomRef);
  const isMobile = useIsMobile();
  const fitsRail = codeRoomFits(roomWidth, CODE_TRACKER_DETAIL_MIN_WIDTH_PX, isMobile);
  const narrowLandingRef = useRef<boolean | null>(null);
  const [narrowLanding, setNarrowLanding] = useState<boolean | null>(null);
  useEffect(() => {
    if (narrowLandingRef.current !== null) return;
    // Hold for the first real measurement when one is coming. Without
    // ResizeObserver none ever arrives, so take the viewport fallback rather
    // than never deciding — that would strand auto-pick permanently.
    if (roomWidth === null && typeof ResizeObserver !== "undefined") return;
    narrowLandingRef.current = !fitsRail;
    setNarrowLanding(narrowLandingRef.current);
  }, [roomWidth, fitsRail]);

  const pendingQueueSelectedId = useMemo(
    () => resolvePendingCodeOpenSessionId(sessions, pendingOpen),
    [pendingOpen, sessions],
  );
  const queueSelectedId = pendingQueueSelectedId ?? (typeof selectedId === "string" ? selectedId : null);
  // The session list shows each row's familiar as its avatar (#6916).
  const familiarRoster = useMemo(() => (familiar ? [familiar] : []), [familiar]);
  const resolvedFamiliars = useResolvedFamiliars(familiarRoster, { includeArchived: true });
  const queue = useMemo(
    () => codeReviewQueue(sessions, queueMode, queueSelectedId),
    [queueMode, queueSelectedId, sessions],
  );
  // An archived session's desk shells stop (#5795): on desktop they ran until
  // the app quit.
  useEffect(() => {
    stopArchivedDeskTerminals(sessions);
  }, [sessions]);
  const setSessionPanelOpen = useCallback((panel: "review" | "terminal", sessionId: string, open: boolean) => {
    const states = panelOpenBySessionRef.current[panel];
    if (states.get(sessionId) === open) return;
    states.set(sessionId, open);
    setPanelStateVersion((value) => value + 1);
  }, []);
  const queueTargetBelongsToRoom = useCallback((target: EventTarget | null) => {
    const node = target instanceof Node ? target : null;
    if (!node) return false;
    if (roomRef.current?.contains(node) || headerSlot?.contains(node)) return true;
    return Boolean(document.querySelector("[data-code-picker-panel]")?.contains(node));
  }, [headerSlot]);
  const activeQueuePickerTrigger = useCallback(() => {
    if (!roomRef.current) return null;
    return [...(headerSlot?.querySelectorAll<HTMLElement>(".code-picker__trigger") ?? []), ...roomRef.current.querySelectorAll<HTMLElement>(".code-picker__trigger")].find((trigger) => {
      const style = window.getComputedStyle(trigger);
      return style.display !== "none" && style.visibility !== "hidden" && trigger.getClientRects().length > 0;
    }) ?? null;
  }, [headerSlot]);
  const visibleQueueRows = useCallback((target: EventTarget | null) => {
    const node = target instanceof Node ? target : null;
    const pickerPanel = document.querySelector<HTMLElement>("[data-code-picker-panel]");
    const scope =
      node && pickerPanel?.contains(node)
        ? pickerPanel
        : roomRef.current;
    if (!scope) return [];
    const seenSessionIds = new Set<string>();
    return [...scope.querySelectorAll<HTMLButtonElement>("[data-code-session-id]")]
      .filter((row) => {
        const style = window.getComputedStyle(row);
        if (style.display === "none" || style.visibility === "hidden" || row.getClientRects().length === 0) {
          return false;
        }
        const sessionId = row.dataset.codeSessionId;
        if (!sessionId || seenSessionIds.has(sessionId)) return false;
        seenSessionIds.add(sessionId);
        return true;
      });
  }, []);
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      if (topTab !== "sessions") return;
      if (!queueTargetBelongsToRoom(event.target)) return;
      if (!isCodeShortcutTarget(event.target)) return;
      const combo = codeComboFromEvent(event);
      if (combo === "/") {
        event.preventDefault();
        event.stopImmediatePropagation();
        const picker = activeQueuePickerTrigger();
        if (!document.querySelector("[data-code-picker-panel]")) picker?.click();
        requestAnimationFrame(() => {
          document.querySelector<HTMLElement>("[data-code-picker-panel] [data-code-session-search]")?.focus();
        });
        return;
      }
      if (combo === "J" || combo === "K") {
        const rows = visibleQueueRows(event.target);
        if (!rows.length) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        const active = document.activeElement as HTMLElement | null;
        const currentIndex = rows.findIndex((row) => row === active || row.contains(active));
        const selectedIndex = rows.findIndex(
          (row) =>
            row.getAttribute("aria-selected") === "true" ||
            row.getAttribute("aria-current") === "true" ||
            row.dataset.selected === "true",
        );
        const nextIndex =
          currentIndex >= 0
            ? combo === "J"
              ? (currentIndex + 1) % rows.length
              : (currentIndex - 1 + rows.length) % rows.length
            : selectedIndex >= 0
              ? selectedIndex
              : combo === "J"
                ? 0
                : rows.length - 1;
        rows[nextIndex]?.focus();
        return;
      }
      if (combo === "Shift+A") {
        event.preventDefault();
        event.stopImmediatePropagation();
        setQueueMode((current) => (current === "reviewable" ? "all" : "reviewable"));
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [activeQueuePickerTrigger, queueTargetBelongsToRoom, topTab, visibleQueueRows]);

  // Consume a routed file/diff open (cave-ohcj): select the raising chat
  // session's workbench — or, for a Projects-hub root browse, the newest
  // session working in that root — and hand the target down for tab focus.
  // Held with the session it resolved to so a later manual session switch
  // doesn't replay a stale file focus into an unrelated workbench.
  const [workbenchTarget, setWorkbenchTarget] = useState<{
    open: PendingCodeOpen;
    sessionId: string | null;
  } | null>(null);
  useEffect(() => {
    if (!pendingOpen) return;
    const queueSessions = queue.sessions;
    const byId = pendingQueueSelectedId
      ? queueSessions.find((row) => row.id === pendingQueueSelectedId)
      : undefined;
    const root = pendingOpen.kind === "files" ? pendingOpen.root : undefined;
    const trim = (p: string) => p.replace(/\/+$/, "");
    const byRoot =
      !byId && root
        ? queueSessions.find((row) => trim(codeSessionWorkRoot(row)) === trim(root))
        : undefined;
    const target = byId ?? byRoot;
    setTopTab("sessions");
    setInitialGithubTarget(null);
    if (target) { setSelectedId(target.id); setWorkbenchOpen(true); }
    if (target && pendingOpen.kind === "changes") setSessionPanelOpen("review", target.id, true);
    // Root browse with no matching session: there is no workbench to focus —
    // land on the surface and leave the rail/selection as-is.
    setWorkbenchTarget(root && !target ? null : { open: pendingOpen, sessionId: target?.id ?? null });
    // A new arrival re-shows the source card even if the reader dismissed the
    // last one — dismissing is "I've read this", not "never show me these".
    setOriginDismissed(false);
    onPendingOpenHandled?.();
  }, [onPendingOpenHandled, pendingOpen, pendingQueueSelectedId, queue.sessions, setSessionPanelOpen]);

  // Only opens raised from a conversation carry an origin; a file picked from
  // the tree shows nothing, because there is no conversation to point back to.
  const [originDismissed, setOriginDismissed] = useState(false);
  const activeOrigin =
    !originDismissed &&
    workbenchTarget &&
    (workbenchTarget.sessionId ?? selectedId) === selectedId &&
    workbenchTarget.open.origin
      ? workbenchTarget.open.origin
      : null;
  const originSessionId = workbenchTarget?.open.sessionId ?? null;
  const selectSession = (sessionId: string) => {
    // A manual switch is a context change — drop any pending file focus so it
    // cannot replay into the newly picked workbench.
    setWorkbenchTarget(null);
    setSelectedId(sessionId);
  };

  const selected = useMemo(() => {
    if (!selectedId) return null;
    return queue.sessions.find((row) => row.id === selectedId) ?? null;
  }, [queue.sessions, selectedId]);

  // Land on the newest session so the surface is immediately useful; keep the
  // user's explicit pick as long as that session is still visible. Skipped
  // after an explicit Back (null) and on narrow mounts (list-first drill-in).
  // The session that was open, so its leaving can be said (#5781): removed
  // or archived elsewhere, it was swapped for another without a word.
  const { announce } = useAnnouncer();
  const lastSelectedRef = useRef<SessionRow | null>(null);
  useEffect(() => {
    if (selected) {
      lastSelectedRef.current = selected;
      if (pendingNewIdRef.current === selected.id) pendingNewIdRef.current = null;
      return;
    }
    if (selectedId === null) return;
    if (narrowLanding !== false) return;
    if (selectedId && pendingNewIdRef.current === selectedId) return;
    const first = queue.sessions[0];
    if (!first) return;
    const gone = lastSelectedRef.current;
    if (gone && gone.id === selectedId) {
      announce(`“${gone.title || gone.id}” is no longer in the list. Showing “${first.title || first.id}”.`);
    }
    setSelectedId(first.id);
  }, [announce, narrowLanding, queue.sessions, selected, selectedId]);

  const navigation = (
        <div className="code-desk-nav">
          <span className="code-desk-crumb" title={familiar?.display_name}>{familiar?.display_name}</span>
          <Icon name="ph:caret-right" width={11} aria-hidden />
          <PageTabs<"sessions" | "work" | "github">
            ariaLabel="Code surface"
            value={githubTab !== null ? "github" : topTab === "work" ? "work" : "sessions"}
            onChange={tab => selectTopTab(tab === "github" ? lastGithubTabRef.current : tab)}
            items={[
              { id: "sessions", label: "Review", icon: "ph:code" },
              { id: "work", label: "Work", icon: "ph:list-checks" },
              { id: "github", label: "GitHub", icon: "ph:github-logo" },
            ]}
          />
          <div className="code-desk-nav__actions">
            {topTab === "sessions" && !workbenchOpen && <CodeSessionPicker queue={queue} mode={queueMode} selected={null} onModeChange={setQueueMode} onSelect={selectSession} onCreate={(seed) => { setNewSessionSeed(seed); setNewSessionOpen(true); }} />}
            <GithubOrganizationSettings />
            <SurfaceFocusButton />
          </div>
        </div>
  );
  return (
    <div ref={roomRef} className="code-desk-page">
      {headerSlot ? createPortal(navigation, headerSlot) : navigation}
      <div className="code-desk-navigation">
        {githubTab ? (
          <div
            role="tablist"
            aria-label="GitHub filter"
            aria-orientation="horizontal"
            className="mt-1 flex min-w-0 items-center gap-1 overflow-x-auto"
          >
            {CODE_GITHUB_TABS.map((id) => (
              <Button variant="ghost" size="sm"
                key={id}
                ref={(node) => {
                  githubFilterRefs.current[id] = node;
                }}
                type="button"
                role="tab"
                id={githubFilterTabId(id)}
                aria-selected={githubTab === id}
                aria-controls={githubFilterPanelId(id)}
                tabIndex={githubTab === id ? 0 : -1}
                onClick={() => selectGithubTab(id)}
                onKeyDown={(event) => handleGithubFilterKeyDown(event, id)}
                className={`focus-ring-inset inline-flex items-center gap-1.5 rounded px-2 py-1 text-[length:var(--text-xs)] ${
                  githubTab === id
                    ? "bg-[var(--bg-hover)] text-[var(--text-primary)]"
                    : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                }`}
              >
                <Icon name={GITHUB_TAB_META[id].icon} width={14} height={14} />
                {GITHUB_TAB_META[id].label}
              </Button>
            ))}
          </div>
        ) : null}
      </div>
      {topTab === "work" ? (
        <div className="min-h-0 flex-1">
          <LazyWorkScheduler onJumpToSession={onJumpToSession} />
        </div>
      ) : githubTab ? (
        <div
          role="tabpanel"
          id={githubFilterPanelId(githubTab)}
          aria-labelledby={githubFilterTabId(githubTab)}
          className="min-h-0 flex-1"
        >
          <LazyGitHubView
            key={githubNavigationKey}
            onJumpToSession={onJumpToSession}
            onFocusCard={onFocusCard}
            initialTarget={initialGithubTarget}
            onInitialTargetHandled={() => setInitialGithubTarget(null)}
            initialFilter={GITHUB_TAB_FILTER[githubTab]}
            onTasksRefresh={onTasksRefresh}
          />
        </div>
      ) : (
        <>
          <div className="code-desk-stage" hidden={workbenchOpen && !!selected}>
            <CodeTracker
              queue={queue} mode={queueMode} setMode={setQueueMode} selected={selected} onSelect={(id) => { setWorkbenchTarget(null); setSelectedId(id); }}
              familiar={familiar} familiars={resolvedFamiliars} loading={sessionsLoading} failed={sessionsFailed} onRetry={onSessionsRefresh}
              onNew={() => { setNewSessionSeed(""); setNewSessionOpen(true); }} onChat={onJumpToSession}
              onOpen={(row, tab, path) => {
                setSelectedId(row.id);
                setWorkbenchTarget(path ? { open: { kind: "changes", path, sessionId: row.id, nonce: Date.now() }, sessionId: row.id } : null);
                setInitialWorkbenchTab({ sessionId: row.id, tab });
                if (tab === "diff" || tab === "pr") setSessionPanelOpen("review", row.id, true);
                setWorkbenchOpen(true);
              }}
            />
          </div>
          {workbenchOpen && selected && (
            <div className="code-desk-workbench">
                {activeOrigin ? (
                  <CodeSourceContext
                    origin={activeOrigin}
                    path={workbenchTarget?.open.path}
                    // Back lands on the chat session the block came from, not
                    // the workbench's own session — they differ whenever the
                    // reader handed off from one conversation into another
                    // session's worktree.
                    onBack={originSessionId ? () => onJumpToSession(originSessionId) : undefined}
                    onDismiss={() => setOriginDismissed(true)}
                  />
                ) : null}
                <div className="min-h-0 flex-1">
                  <CodeWorkbench
                    key={selected.id}
                    row={selected}
                    // Back to review leads the session row (#6911): a row of
                    // its own above the header cost the viewer a line.
                    onBack={() => {
                      setWorkbenchOpen(false);
                      if (!fitsRail) setSelectedId(null);
                      requestAnimationFrame(() => roomRef.current?.querySelector<HTMLButtonElement>(`[data-code-session-id="${CSS.escape(selected.id)}"]`)?.focus());
                    }}
                    // The workbench header carries the same shared queue scope
                    // as the rail, so switching lenses cannot drift.
                    queue={queue}
                    queueMode={queueMode}
                    onQueueModeChange={setQueueMode}
                    onSelectSession={(id) => {
                      setWorkbenchTarget(null);
                      setSelectedId(id);
                    }}
                    onNewSession={(seed) => {
                      setNewSessionSeed(seed);
                      setNewSessionOpen(true);
                    }}
                    reviewOpen={panelOpenBySessionRef.current.review.get(selected.id)}
                    terminalOpen={panelOpenBySessionRef.current.terminal.get(selected.id)}
                    onReviewOpenChange={(open) => setSessionPanelOpen("review", selected.id, open)}
                    onTerminalOpenChange={(open) => setSessionPanelOpen("terminal", selected.id, open)}
                    initialTab={initialWorkbenchTab?.sessionId === selected.id ? initialWorkbenchTab.tab : undefined}
                    onInitialTabHandled={() => {
                      setInitialWorkbenchTab((current) =>
                        current?.sessionId === selected.id ? null : current,
                      );
                    }}
                    openTarget={
                      workbenchTarget && (workbenchTarget.sessionId ?? selected.id) === selected.id
                        ? workbenchTarget.open
                        : undefined
                    }
                    onJumpToSession={onJumpToSession}
                    // The inspector changed the session's git state: re-poll
                    // the sessions it describes, not only the task feed (#5745).
                    onRefresh={() => {
                      onSessionsRefresh?.();
                      onTasksRefresh();
                    }}
                  />
                </div>
            </div>
          )}
        </>
      )}
      <CodeNewSession
        open={newSessionOpen}
        initialPrompt={newSessionSeed}
        onClose={() => setNewSessionOpen(false)}
        onCreated={(sessionId) => {
          pendingNewIdRef.current = sessionId;
          setWorkbenchOpen(true);
          setSelectedId(sessionId);
          setNewSessionOpen(false);
        }}
      />
    </div>
  );
}
