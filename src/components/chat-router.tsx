"use client";

import type { AgentsNewChatRequest } from "@/lib/agents-new-chat";
import "@/styles/cave-chat.css";
import "@/styles/cave-md.css";
import "@/styles/cave-composer.css";

import { RosterRecoveryButton } from "@/components/roster-recovery-button";
import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState, type Ref } from "react";
import type { ProjectsRetryRoute } from "@/lib/chat-projects-retry";
import { ChatList } from "@/components/chat-list";
import { ChatView, DEFAULT_CHAT_COMPOSER_DRAFT_KEY } from "@/components/chat-view";
import { ChatSplitHost, CHAT_SPLIT_PANE_ATTR, type ChatSplitTile } from "@/components/chat-split-host";
import { NewChatLaunch } from "@/components/new-chat-launch";
import { FamiliarChatoutCodexSurface } from "@/components/familiar-chatout-codex";
import { pushHistoryUrl, replaceHistoryUrl } from "@/lib/history-url";
import { navigationHistory } from "@/lib/surface-history";
import { caveChatoutCodex } from "@/lib/feature-flags";
import { useIsMobile } from "@/lib/use-viewport";
import {
  createChatProjectIndex,
  deriveChatProjectGroups,
  filterVisibleChatSessions,
  normalizeChatProjectRoot,
} from "@/lib/chat-projects";
import { applyProjectOverrides } from "@/lib/chat-project-overrides";
import type { ChatAttachment } from "@/lib/chat-attachments";
import {
  CHAT_SPLIT_PRIMARY,
  CHAT_SPLIT_STORAGE_KEY,
  chatDropZoneLabel,
  chatSplitFocusAfterClose,
  chatSplitFocusTarget,
  chatSplitKeyboardZone,
  dropSessionIntoChatSplit,
  emptyChatSplitLayout,
  hasChatSplit,
  moveChatSplitPane,
  parsePersistedChatSplit,
  pruneChatSplitPanes,
  removeChatSplitPane,
  resolveChatSplitFocus,
  serializeChatSplit,
  type ChatDropZone,
  type ChatSplitSizes,
} from "@/lib/chat-split";
import { sessionRailTitle } from "@/lib/session-rail-title";
import { useAnnouncer } from "@/components/ui/live-region";
import { useProjectOverrides } from "@/lib/use-project-overrides";
import { useArchivedFamiliars } from "@/lib/cave-familiar-archive";
import { useProjects } from "@/lib/use-projects";
import { requestSummonFamiliar } from "@/lib/summon-events";
import {
  readPersisted,
  PROJECT_SIDEBAR_KEYS,
  selectionKey,
  type ProjectSelection,
} from "@/lib/chat-project-selection";
import { shouldRouterPromoteSession } from "@/lib/chat-router-promotion";
import type { InitialCommandControls } from "@/lib/command-controls";
import type { Familiar, SessionOrigin, SessionRow } from "@/lib/types";
import type { SessionRemovalReason } from "@/lib/chat-session-removal";
import { useUnlistedChatRow } from "@/lib/use-unlisted-chat-row";
import { blankChatProjectRoot, retainOpenChatSession, scopeChatBrowseSessions, type ChatBrowseScope } from "@/lib/chat-browse-scope";

type View =
  | { kind: "list" }
  | { kind: "chat"; sessionId: string | null; started?: boolean; retryComposeId?: string; retryRuntimeHost?: string | null; retryComposerDraftKey?: string; projectRoot?: string; projectScopeAtOpen?: ProjectSelection; initialPrompt?: string; initialDraft?: string; initialAttachments?: ChatAttachment[]; initialControls?: InitialCommandControls; familiarId?: string | null; /** The thread's own familiar, named by whoever opened it. `familiarId` may be a stand-in. */ ownerFamiliarId?: string | null; origin?: SessionOrigin; /** Content key when the prompt delivers a handoff (#6630). */ handoffDigest?: string };

type Props = {
  /** Only the explicit refused-send round trip may restore an unmounted route. */
  initialProjectsRetryRoute?: ProjectsRetryRoute | null;
  /** Imperative-handle bridge for a next/dynamic consumer. `next/dynamic`
   * does not forward element refs, but normal props pass through unchanged. */
  handleRef?: Ref<ChatRouterHandle>;
  familiar: Familiar | null;
  familiars?: Familiar[];
  sessions: SessionRow[];
  browseScope?: ChatBrowseScope;
  /** Live workspace project, used only while no session owns the composer. */
  composeProjectRoot?: string | null;
  daemonRunning?: boolean;
  onSetActiveFamiliar?: (id: string) => void;
  onSessionStarted?: () => void;
  onSessionsChanged?: () => void;
  onSessionsDeleted: (sessionIds: readonly string[]) => void;
  /** Fires exactly when the primary chat's own session is confirmed removed
   *  (archived, deleted, or a discarded empty voice/pre-session) — forwarded
   *  unchanged from ChatView. See ChatView's `onSessionRemoved` doc. */
  onSessionRemoved?: (sessionId: string, reason: SessionRemovalReason) => void;
  sessionsLoaded?: boolean;
  /** Last session-list load failed — forwarded to ChatList (cave-x6k5). */
  sessionsError?: boolean;
  /** The list is complete for its scope. Omitted = treat a settled list as
   *  complete (callers that don't track authority keep the old behavior). */
  sessionsAuthoritative?: boolean;
  familiarsLoaded?: boolean;
  /** Last roster-load failure. With an empty roster this swaps the "summon
   *  your first familiar" empty state for a can't-reach + Retry state — the
   *  familiars may exist but be unreadable right now (cave-atzv). */
  familiarsError?: string | null;
  /** Retry a failed roster load. */
  onRetryFamiliars?: () => void;
  onStartCoven?: () => Promise<unknown>;
  /** Delegate user-initiated blank-chat launches to the shell's actor gate. */
  onRequestNewChat?: (request?: AgentsNewChatRequest) => void;
  onSlashFromChat?: (command: string, args: string) => boolean;
  onOpenOnboarding?: () => void;
  pendingProjectRoot?: string | null;
  /** Route back to the linked board task from the chat header. */
  onOpenTask?: (cardId: string) => void;
  onOpenUrl?: (url: string) => void;
  onOpenPreview?: (url: string) => void;
  /** Mirror the open chat into the URL hash (`#chat-<sessionId>`) so chats are
   *  deep-linkable and browser Back/Forward navigates list ↔ chat. Only the
   *  main chat surface opts in — the companion-rail ChatRouter must not fight
   *  it for the hash. Workspace owns mount-time restore + popstate handling. */
  syncUrlHash?: boolean;
  /** Compact mode for the narrow companion sidepanel (FamiliarPanel). Drops
   *  the list toolbar in both list and chat views to reclaim the limited
   *  width. */
  compact?: boolean;
  /** Reports the session the router's chat view is showing (null on the list
   *  or a not-yet-minted new chat). Lets the Workspace mirror the active
   *  session as state instead of reading the imperative handle during render,
   *  which always lagged one update behind (the n-1 highlight bug). */
  onActiveSessionChange?: (sessionId: string | null) => void;
  /** Names the familiar of a chat the person just opened, once per opening, so
   *  the shell's familiar selection can follow it (#7057). Leave it unset until
   *  that selection has loaded; the opening is reported once it is set. */
  onChatFamiliarOpened?: (familiarId: string) => void;
  /** Allow split panes (drag/keyboard multi-pane) on this mount. Only the
   *  full-width main chat surface opts in — the compact companion rail has no
   *  room, and two mounts must not fight over the persisted layout. */
  enableSplitPanes?: boolean;
  composerDraftKey?: string;
  /** Workspace's current sidebar familiar filter, forwarded to every ChatView
   *  mount (primary and split panes) so attention-clear provenance uses the
   *  list scope that can actually prove absence, not each pane's own
   *  familiar. See ChatView's `activeFamiliarId` prop. */
  activeFamiliarId?: string | null;
};

export type ChatRouterHandle = {
  goToList: () => void;
  newChat: (projectRoot?: string, initialPrompt?: string, familiarId?: string | null, origin?: SessionOrigin, initialControls?: InitialCommandControls, initialAttachments?: ChatAttachment[], initialDraft?: string, handoffDigest?: string) => void;
  /** `familiarHint` is the thread's own familiar when the caller knows it: the
   *  session list is scoped to the active familiar, so another familiar's
   *  thread would otherwise open under the current one (#5584). */
  openSession: (sessionId: string, findQuery?: string, autoVoice?: boolean, familiarHint?: string | null) => void;
  /** Open a conversation in a split pane beside the current chat; falls back
   *  to a plain open when splits are unavailable (mobile, companion rail). */
  openSessionInSplit: (sessionId: string) => void;
  currentSessionId: () => string | null;
  currentFamiliarId: () => string | null;
  clearTranscript: () => void;
  runSlash: (command: string) => void;
};


type ChatViewHandle = {
  clearTranscript: () => void;
  runSlash: (command: string) => void;
};

function selectionForProjectRoot(
  projectRoot: string | null | undefined,
  runtimeHost: string | null | undefined,
  groups: ReturnType<typeof deriveChatProjectGroups>,
): ProjectSelection {
  if (!projectRoot?.trim()) return "all";
  const normalized = normalizeChatProjectRoot(projectRoot);
  const normalizedHost = runtimeHost === "local" ? null : runtimeHost ?? null;
  const group = groups.find(
    (entry) =>
      entry.projectRoot &&
      normalizeChatProjectRoot(entry.projectRoot) === normalized &&
      entry.runtimeHost === normalizedHost,
  );
  return group
    ? selectionKey(group.projectId, group.projectRoot, group.runtimeHost)
    : "all";
}

export const ChatRouter = forwardRef<ChatRouterHandle, Props>(function ChatRouter(
  {
    handleRef,
    familiar,
    familiars = [],
    sessions,
    browseScope,
    composeProjectRoot,
    initialProjectsRetryRoute,
    daemonRunning,
    onSetActiveFamiliar,
    onSessionStarted,
    onSessionsChanged,
    onSessionsDeleted,
    onSessionRemoved,
    sessionsLoaded,
    sessionsError,
    sessionsAuthoritative,
    familiarsLoaded,
    familiarsError,
    onRetryFamiliars,
    onStartCoven,
    onRequestNewChat,
    onSlashFromChat,
    onOpenOnboarding,
    pendingProjectRoot,
    onOpenTask,
    onOpenUrl,
    onOpenPreview,
    syncUrlHash,
    compact = false,
    onActiveSessionChange,
    onChatFamiliarOpened,
    enableSplitPanes = false,
    composerDraftKey = DEFAULT_CHAT_COMPOSER_DRAFT_KEY,
    activeFamiliarId,
  },
  ref,
) {
  const [view, setView] = useState<View>(() => initialProjectsRetryRoute
    ? { kind: "chat", sessionId: initialProjectsRetryRoute.sessionId, started: true,
        familiarId: initialProjectsRetryRoute.familiarId, projectRoot: initialProjectsRetryRoute.projectRoot,
        retryComposeId: initialProjectsRetryRoute.composeId, retryRuntimeHost: initialProjectsRetryRoute.runtimeHost, retryComposerDraftKey: initialProjectsRetryRoute.composerDraftKey }
    : { kind: "list" });
  // Always-current ref so effects that use functional setView can still read
  // the latest view without a stale closure (e.g. familiar-switch nonce guard).
  const viewRef = useRef<View>(view);
  viewRef.current = view;
  // Monotonically increasing nonce passed to ChatView. Incremented on every
  // explicit "open a new blank compose" transition so ChatView can revoke the
  // previous compose's display-run ownership even when both are sessionId=null.
  // NOT incremented on session promotion (null→sessionId) — that would remount
  // and lose the live stream.
  const [composeInstance, setComposeInstance] = useState(0);
  const composeInstanceRef = useRef(composeInstance);
  const advanceComposeInstance = useCallback(() => {
    const next = composeInstanceRef.current + 1;
    composeInstanceRef.current = next;
    setComposeInstance(next);
  }, []);
  // Mirror the active session upward when it *changes*. Seeding the ref with
  // the mount value (always null — view starts as the list) means mount never
  // notifies, so a fresh router can't clobber the Workspace's optimistic
  // click-time highlight while a pending open is still in its deferred
  // openSession() hop; every real session (or back-to-list) lands as a later
  // change and reports normally. Change-detection (not a first-run boolean)
  // keeps this correct under StrictMode's dev double-mount.
  const onActiveSessionChangeRef = useRef(onActiveSessionChange);
  useEffect(() => {
    onActiveSessionChangeRef.current = onActiveSessionChange;
  }, [onActiveSessionChange]);
  const activeSessionId = view.kind === "chat" ? view.sessionId : null;
  const viewProjectRoot = view.kind === "chat"
    ? view.sessionId === null && !view.started
      ? browseScope?.familiarIds !== undefined
        ? view.projectRoot ?? composeProjectRoot ?? undefined
        : blankChatProjectRoot(view.projectRoot, view.projectScopeAtOpen, browseScope?.selection, composeProjectRoot)
      : view.projectRoot
    : undefined;
  const viewProjectRootRef = useRef(viewProjectRoot);
  viewProjectRootRef.current = viewProjectRoot;
  const lastReportedSessionRef = useRef<string | null>(activeSessionId);
  // A null activeSessionId is ambiguous on its own: the list view and every
  // distinct blank-compose attempt (list -> new chat, a familiar switch's
  // fresh compose, a discarded session's fresh compose, ...) all report the
  // SAME null, so a consumer that retains a prior selection while awaiting a
  // removal's roster confirmation (RightChatPanel's pendingRemovalRef, see its
  // doc) would never learn a brand-new compose has already superseded it —
  // the plain session id value never changes. composeInstance is the
  // existing, purpose-built nonce for exactly "a new blank-compose attempt"
  // (see its declaration above) and is already bumped at every real
  // compose-entry call site, so folding it into the reported identity — only
  // while activeSessionId stays null; a promotion is deliberately excluded,
  // mirroring advanceComposeInstance's own contract — reports a fresh
  // transition even though the plain session id value never changes
  // (cave-rl980 Task 4 review).
  const lastReportedComposeInstanceRef = useRef<number>(composeInstance);
  useEffect(() => {
    const changed =
      lastReportedSessionRef.current !== activeSessionId ||
      (activeSessionId === null && lastReportedComposeInstanceRef.current !== composeInstance);
    if (!changed) return;
    lastReportedSessionRef.current = activeSessionId;
    lastReportedComposeInstanceRef.current = composeInstance;
    onActiveSessionChangeRef.current?.(activeSessionId);
  }, [activeSessionId, composeInstance]);
  // ── Multi-pane split (drag a convo from the thread rail onto the chat) ────
  // The primary chat is one pane; dropped conversations open beside/above/
  // below it. Pure layout rules live in @/lib/chat-split; panes for deleted
  // sessions are filtered at render (the id simply stops resolving).
  const [split, setSplit] = useState(() => emptyChatSplitLayout());
  // Persisted pane sizes (RRP flex weights by pane id). Restored alongside
  // the layout; {} means "even split".
  const [splitSizes, setSplitSizes] = useState<ChatSplitSizes>({});
  // The pane holding logical focus — keyboard target + visible affordance.
  // Reconciled through resolveChatSplitFocus so a closed/promoted pane's
  // focus falls back to the always-present primary.
  const [focusedPane, setFocusedPane] = useState<string | null>(null);
  const splitHydratedRef = useRef(false);
  const { announce } = useAnnouncer();
  // Set when a conversation-search hit asks the opened chat to jump to a query;
  // handed to ChatView (nonce-keyed) so it opens in-thread find on the match.
  const [pendingFind, setPendingFind] = useState<{ query: string; nonce: number } | null>(null);
  // Voice new-chat: nonce armed when a session should open straight into the
  // voice call overlay (same fire-once shape as pendingFind above). Scoped to
  // the session it was armed for — see the clearing effect below.
  const [pendingVoice, setPendingVoice] = useState<{ nonce: number; sessionId: string } | null>(null);
  // Auto-voice intent is scoped to one session; drop it when the active
  // view moves anywhere else so a stale nonce can never re-open the call
  // overlay (and its discard path) on an unrelated session.
  useEffect(() => {
    if (!pendingVoice) return;
    const active = view.kind === "chat" ? view.sessionId : null;
    if (active !== pendingVoice.sessionId) setPendingVoice(null);
  }, [view, pendingVoice]);
  const viewHandle = useRef<ChatViewHandle | null>(null);
  const previousFamiliarIdRef = useRef<string | null | undefined>(undefined);
  const sidebarPrefsLoadedRef = useRef(false);
  const [selection, setSelection] = useState<ProjectSelection>("all");
  const [sidebarHydrated, setSidebarHydrated] = useState(false);
  const isMobile = useIsMobile();
  // Splits belong to the full-width desktop chat: the opted-in main surface
  // only (enableSplitPanes), never mobile, never the Codex surface.
  const enableSplit = enableSplitPanes && !isMobile && !caveChatoutCodex();
  const retainedSessionRef = useRef<SessionRow | null>(null);
  /** The chat this router itself just started: the next list read has it. */
  const startedHereRef = useRef<string | null>(null);
  // An archived chat is never in `sessions`; its own row supplies its project.
  const unlistedSession = useUnlistedChatRow(
    sessionsLoaded === false
      || activeSessionId === startedHereRef.current
      || retainOpenChatSession(retainedSessionRef.current, sessions, activeSessionId)
      ? null
      : activeSessionId,
  );
  if (unlistedSession && unlistedSession.id === activeSessionId && retainedSessionRef.current?.id !== activeSessionId) {
    retainedSessionRef.current = unlistedSession;
  }
  const activeSession = retainOpenChatSession(retainedSessionRef.current, sessions, activeSessionId);
  retainedSessionRef.current = activeSession;
  // Archived familiars stay reachable from Familiar Studio Lifecycle so users
  // can unarchive, but they must NOT be the fallback default when the user is
  // starting a new session — silently dropping them into an archived agent is
  // a footgun. The active familiar ("familiar" prop) is left alone here —
  // it's the user's explicit current selection.
  const archivedFamiliars = useArchivedFamiliars();
  const visibleFamiliars = useMemo(
    () => familiars.filter((entry) => !(entry.id in archivedFamiliars)),
    [familiars, archivedFamiliars],
  );
  const fallbackFamiliar = visibleFamiliars[0] ?? null;
  const retainedFamiliarRef = useRef<Familiar | null>(null);
  const boundFamiliarId = activeSession?.familiarId
    ?? (view.kind === "chat" ? view.familiarId : null);
  const chatFamiliar = boundFamiliarId
    ? familiars.find((entry) => entry.id === boundFamiliarId)
      ?? (retainedFamiliarRef.current?.id === boundFamiliarId ? retainedFamiliarRef.current : null)
    : familiar ?? null;
  retainedFamiliarRef.current = chatFamiliar;
  // A filter change while a chat is open is deliberate, so this reports the
  // opening, not the mismatch. It waits until the thread's own familiar is
  // known rather than reporting the stand-in a chat opens under.
  const openedChatKey = view.kind === "chat" ? view.sessionId ?? `compose:${composeInstance}` : null;
  const openedFamiliarId = view.kind !== "chat"
    ? null
    : activeSession?.familiarId ?? view.ownerFamiliarId ?? (view.sessionId === null ? chatFamiliar?.id ?? null : null);
  const reportedChatKeyRef = useRef<string | null>(null);
  useEffect(() => {
    if (openedChatKey === null) {
      reportedChatKeyRef.current = null;
      return;
    }
    if (reportedChatKeyRef.current === openedChatKey) return;
    if (!onChatFamiliarOpened || !openedFamiliarId || !visibleFamiliars.some((entry) => entry.id === openedFamiliarId)) return;
    reportedChatKeyRef.current = openedChatKey;
    onChatFamiliarOpened(openedFamiliarId);
    // `view` re-runs this when the chat already on screen is opened again.
  }, [view, openedChatKey, openedFamiliarId, visibleFamiliars, onChatFamiliarOpened]);
  // A new chat getting its session id is the same chat, not another opening.
  const carryReportedChat = (newSessionId: string) => {
    startedHereRef.current = newSessionId;
    if (reportedChatKeyRef.current?.startsWith("compose:")) reportedChatKeyRef.current = newSessionId;
  };
  const {
    projects,
  } = useProjects({ familiarId: browseScope?.familiarIds !== undefined ? null : familiar?.id ?? null });
  const projectOverrides = useProjectOverrides();
  const browseSessions = useMemo(
    () => scopeChatBrowseSessions(sessions, projects, projectOverrides, browseScope),
    [sessions, projects, projectOverrides, browseScope],
  );

  const sidebarSessions = useMemo(
    () => filterVisibleChatSessions(sessions, familiar?.id ?? null),
    [familiar?.id, sessions],
  );
  const projectIndex = useMemo(() => createChatProjectIndex(projects), [projects]);
  const sidebarGroups = useMemo(
    () => deriveChatProjectGroups(
      applyProjectOverrides(sidebarSessions, projectOverrides),
      projects,
      projectIndex,
      { sessionsNewestFirst: true },
    ),
    [sidebarSessions, projects, projectOverrides, projectIndex],
  );
  const syncSidebarProjectRoot = useCallback((
    nextProjectRoot: string | null,
    nextRuntimeHost: string | null,
  ) => {
    if (browseScope !== undefined) return;
    setSelection(selectionForProjectRoot(
      nextProjectRoot,
      nextRuntimeHost,
      sidebarGroups,
    ));
  }, [sidebarGroups, browseScope]);
  const updateListSelection = useCallback((next: ProjectSelection) => {
    if (browseScope !== undefined) return;
    setSelection(next);
  }, [browseScope]);

  useEffect(() => {
    if (sidebarPrefsLoadedRef.current) return;
    if (browseScope !== undefined) return;
    if (sessionsLoaded === false) return;
    sidebarPrefsLoadedRef.current = true;
    const storedSelection = readPersisted<unknown>(PROJECT_SIDEBAR_KEYS.selected, "all");
    setSelection(typeof storedSelection === "string" ? storedSelection : "all");
    setSidebarHydrated(true);
  }, [sessionsLoaded, browseScope]);
  useEffect(() => {
    if (sidebarHydrated) window.localStorage.setItem(PROJECT_SIDEBAR_KEYS.selected, JSON.stringify(selection));
  }, [sidebarHydrated, selection]);

  // ── URL hash sync (CHAT-D9-01) ────────────────────────────────────────────
  // Follows the existing in-app hash idiom (`#card-<id>`):
  // an open chat is reflected as `#chat-<sessionId>`, so reloads and shared
  // links can re-enter the thread (workspace.tsx owns mount-time restore and
  // the popstate listener). History semantics: opening a chat *pushes* an
  // entry — browser Back returns to the list; switching chats and session
  // promotion are view changes through this same effect. Returning to the
  // list *replaces* the address, so a direct deep-link entry isn't trapped
  // behind a synthetic one. It is still a move: the arrows return to the chat.
  const hashSyncedOnceRef = useRef(false);
  useEffect(() => {
    if (!syncUrlHash || typeof window === "undefined") return;
    const isFirstRun = !hashSyncedOnceRef.current;
    hashSyncedOnceRef.current = true;
    const hash = window.location.hash;
    if (view.kind === "chat" && view.sessionId) {
      const next = `#chat-${encodeURIComponent(view.sessionId)}`;
      if (hash !== next) {
        pushHistoryUrl(next);
        navigationHistory().visit("chat", view.sessionId, { pushed: true });
      }
      return;
    }
    // Mount always lands on the list view; never clear a deep-link hash here
    // before workspace's restore effect has had a chance to open the session.
    if (isFirstRun) return;
    if (hash.startsWith("#chat-")) {
      replaceHistoryUrl(window.location.pathname + window.location.search);
      navigationHistory().visit("chat");
    }
  }, [syncUrlHash, view]);

  function selectFamiliarForChat(familiarId?: string | null): Familiar | null {
    const next = familiarId
      ? familiars.find((entry) => entry.id === familiarId) ?? null
      : familiar ?? fallbackFamiliar;
    return next;
  }

  // A conversation opened as the primary chat leaves the split — the same
  // thread twice would stream twice. (Also how "open as main" collapses the
  // promoted pane: promotion just opens it as primary.)
  const primarySessionId = view.kind === "chat" ? view.sessionId : null;
  useEffect(() => {
    if (!primarySessionId) return;
    setSplit((prev) => removeChatSplitPane(prev, primarySessionId));
  }, [primarySessionId]);

  // ── Split persistence (cave-e3dj) ──────────────────────────────────────────
  // The split survives reloads: layout + pane sizes hydrate from localStorage
  // once, then every change writes back. Only the opted-in main chat surface
  // participates — other mounts (companion rail) must not fight it over the
  // same key.
  useEffect(() => {
    if (!enableSplitPanes || splitHydratedRef.current || typeof window === "undefined") return;
    splitHydratedRef.current = true;
    const restored = parsePersistedChatSplit(window.localStorage.getItem(CHAT_SPLIT_STORAGE_KEY));
    if (!restored || !hasChatSplit(restored.layout)) return;
    setSplit(primarySessionId ? removeChatSplitPane(restored.layout, primarySessionId) : restored.layout);
    setSplitSizes(restored.sizes);
  }, [enableSplitPanes, primarySessionId]);
  useEffect(() => {
    if (!enableSplitPanes || !splitHydratedRef.current || typeof window === "undefined") return;
    try {
      window.localStorage.setItem(CHAT_SPLIT_STORAGE_KEY, serializeChatSplit(split, splitSizes));
    } catch {
      /* storage full/blocked — the split just won't survive this reload */
    }
  }, [enableSplitPanes, split, splitSizes]);
  // Once the session list is authoritative, drop restored panes whose session
  // was deleted while we were away (render already hides them; this stops the
  // dead ids from persisting forever). A failed or degraded load also settles
  // `sessionsLoaded`, and pruning against it wiped the saved layout (#5563).
  const sessionsListComplete = sessionsAuthoritative ?? sessionsLoaded === true;
  useEffect(() => {
    if (!sessionsListComplete) return;
    setSplit((prev) => pruneChatSplitPanes(prev, (id) => sessions.some((entry) => entry.id === id)));
  }, [sessionsListComplete, sessions]);

  // The pane that actually holds focus, after closes/promotions/deletes.
  const effectiveFocusedPane = resolveChatSplitFocus(split, focusedPane);

  const paneTitle = useCallback(
    (paneId: string): string => {
      if (paneId === CHAT_SPLIT_PRIMARY) return "current chat";
      const session = sessions.find((entry) => entry.id === paneId);
      return session ? sessionRailTitle(session) : "chat";
    },
    [sessions],
  );

  // Land real DOM focus on a pane container (double rAF: pane-set changes
  // remount the RRP group, so the node may not exist until after re-render).
  const focusPaneElement = useCallback((paneId: string) => {
    if (typeof document === "undefined") return;
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        document
          .querySelector<HTMLElement>(`[${CHAT_SPLIT_PANE_ATTR}="${CSS.escape(paneId)}"]`)
          ?.focus({ preventScroll: true });
      }),
    );
  }, []);

  function handleDropSession(sessionId: string, zone: ChatDropZone) {
    if (sessionId === primarySessionId) return; // already the open chat
    if (!sessions.some((entry) => entry.id === sessionId)) return;
    // A session already open in a pane is MOVED to the drop edge (the pure
    // layout dedupes) — header drags land here, so announce them honestly.
    // Dropping a pane back onto its current edge changes nothing: bail before
    // any state churn or a misleading "moved" announcement.
    const repositioning = split.panes.includes(sessionId);
    const next = dropSessionIntoChatSplit(split, sessionId, zone);
    const unchanged =
      next.axis === split.axis &&
      next.panes.length === split.panes.length &&
      next.panes.every((id, index) => id === split.panes[index]);
    if (unchanged) return;
    setSplit(next);
    setFocusedPane(sessionId);
    announce(`${paneTitle(sessionId)} ${repositioning ? `pane moved ${chatDropZoneLabel(zone)}` : "opened in a split pane"}`);
  }

  // Open a thread-rail conversation in a split pane from the keyboard (⌥↵ on
  // the row) — the keyboard twin of drag-to-split. Lands at the end of the
  // strip on the current axis and moves focus into the new pane.
  function handleOpenSessionInSplit(session: SessionRow) {
    if (!enableSplit) return;
    handleDropSession(session.id, chatSplitKeyboardZone(split));
    focusPaneElement(session.id);
  }

  function handleClosePane(paneId: string) {
    const next = removeChatSplitPane(split, paneId);
    if (next === split) return;
    setFocusedPane(chatSplitFocusAfterClose(split, paneId));
    setSplit(next);
    announce(`${paneTitle(paneId)} split pane closed`);
  }

  function handlePromotePane(sessionId: string) {
    const session = sessions.find((entry) => entry.id === sessionId);
    const next = selectFamiliarForChat(session?.familiarId ?? null);
    setView({ kind: "chat", sessionId, familiarId: next?.id ?? session?.familiarId ?? null });
    setFocusedPane(CHAT_SPLIT_PRIMARY);
    announce(`${paneTitle(sessionId)} opened as main chat`);
  }

  // ── Split keyboard control (cave-e3dj) ─────────────────────────────────────
  // ⌥⌘←/↑ and ⌥⌘→/↓ move pane focus along the strip (wrapping), ⌥⌘W closes
  // the focused secondary pane. Composer-safe: ⌥⌘ combos never type text, so
  // the handler runs regardless of where focus sits — but not under a modal,
  // which owns the keyboard while open. Letters match on e.code ("KeyW"):
  // on macOS ⌥ composes e.key into symbols (⌥W → "∑").
  useEffect(() => {
    if (!enableSplit || !hasChatSplit(split)) return;
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || !e.altKey) return;
      const active = document.activeElement as HTMLElement | null;
      if (active?.closest?.('[aria-modal="true"]')) return;
      const delta =
        e.key === "ArrowLeft" || e.key === "ArrowUp"
          ? (-1 as const)
          : e.key === "ArrowRight" || e.key === "ArrowDown"
            ? (1 as const)
            : null;
      if (delta !== null && e.shiftKey) {
        // ⌥⌘⇧←/→ (or ↑/↓): move the focused pane one step along the strip —
        // keyboard parity for dragging a pane by its header.
        const moving = resolveChatSplitFocus(split, focusedPane);
        const next = moveChatSplitPane(split, moving, delta);
        if (next === split) return; // edge — clamped, nothing to announce
        e.preventDefault();
        setSplit(next);
        setFocusedPane(moving);
        focusPaneElement(moving);
        announce(`${paneTitle(moving)} pane moved ${delta === -1 ? "back" : "forward"}`);
        return;
      }
      if (delta !== null) {
        const target = chatSplitFocusTarget(split, focusedPane, delta);
        if (!target) return;
        e.preventDefault();
        setFocusedPane(target);
        focusPaneElement(target);
        announce(`${paneTitle(target)} pane focused`);
        return;
      }
      if (e.code === "KeyW") {
        const closing = resolveChatSplitFocus(split, focusedPane);
        if (closing === CHAT_SPLIT_PRIMARY) return; // primary can't close
        e.preventDefault();
        const nextFocus = chatSplitFocusAfterClose(split, closing);
        handleClosePane(closing);
        focusPaneElement(nextFocus);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  useEffect(() => {
    if (browseScope !== undefined) return;
    const nextFamiliarId = familiar?.id ?? null;
    if (previousFamiliarIdRef.current === undefined) {
      previousFamiliarIdRef.current = nextFamiliarId;
      return;
    }
    if (previousFamiliarIdRef.current === nextFamiliarId) return;
    previousFamiliarIdRef.current = nextFamiliarId;
    // A familiar switch in chat mode opens a new blank compose (sessionId:null)
    // unless the view was already bound to this familiar (router-initiated open).
    // Increment composeInstance to revoke any in-flight send from the previous
    // compose — mirrors the condition inside the setView updater below.
    const currentView = viewRef.current;
    if (
      nextFamiliarId !== null &&
      currentView.kind === "chat" &&
      currentView.familiarId !== nextFamiliarId
    ) {
      advanceComposeInstance();
    }
    setView((prev) =>
      nextFamiliarId === null
        ? { kind: "list" }
        : prev.kind === "chat"
          ? prev.familiarId === nextFamiliarId
            // The router itself activated this familiar while opening a
            // session (openSession/onOpen/newChat) — keep the view, or the
            // reset below would wipe the just-opened sessionId and land the
            // user in an empty new chat instead of the transcript.
            ? prev
            : {
                kind: "chat",
                sessionId: null,
                projectRoot: prev.projectRoot,
                initialPrompt: prev.initialPrompt,
                initialAttachments: prev.initialAttachments,
                initialControls: prev.initialControls,
                familiarId: nextFamiliarId,
                origin: prev.origin,
                handoffDigest: prev.handoffDigest,
              }
        : { kind: "list" },
    );
  }, [advanceComposeInstance, familiar?.id, browseScope]);

  // ── Chat-first IA (cave-hsa6): boot into a fresh compose view ──────────────
  // Booting into chat mode should read like ChatGPT — an empty conversation with
  // the composer ready and the thread list in the left sidebar — not the session
  // list/hub. Fire once, from the initial list view, and only when there's no
  // `#chat-<id>` deep link (workspace.tsx restores that session itself). No server
  // session is created: the compose view holds sessionId=null until the first
  // send. Returning to the list later sticks — the ref guards against re-entry.
  // Deliberately independent of the sessions fetch (cave-qvwu): a zero-session
  // compose view needs only a familiar, and /api/sessions/list can take many
  // seconds cold — waiting on it left users staring at the list skeletons. The
  // `#chat-` latch below is synchronous, so deep links are unaffected.
  const bootComposeRef = useRef(false);
  useEffect(() => {
    if (bootComposeRef.current) return;
    if (typeof window !== "undefined") {
      if (window.location.hash.startsWith("#chat-")) {
        bootComposeRef.current = true; // a deep link owns the boot view
        return;
      }
      // Compose-first boot is a desktop affordance. On mobile the thread list is
      // the natural chat home (a messages-app pattern, and the full pane the
      // narrow shell expects) — a new chat stays one tap away. Read matchMedia
      // synchronously so this doesn't race useIsMobile's post-mount flip.
      if (window.matchMedia("(max-width: 1023px)").matches) {
        bootComposeRef.current = true;
        return;
      }
    }
    // Boot into chat rather than the list — but do not choose WHO for the user.
    // An active familiar carries. Absent one this used to adopt
    // visibleFamiliars[0], so a first run (or a cleared/deleted active familiar)
    // landed on a composer silently bound to whichever familiar sorted first,
    // and the user's FIRST message went to it. Open the compose view unbound
    // instead: chatFamiliar stays null and NewChatLaunch asks, which keeps the
    // chat-first landing without making the choice.
    if (visibleFamiliars.length === 0) return; // wait until the roster has loaded
    bootComposeRef.current = true;
    setView((prev) =>
      prev.kind === "list"
        ? { kind: "chat", sessionId: null, familiarId: familiar?.id ?? null }
        : prev,
    );
  }, [familiar?.id, visibleFamiliars.length]);

  const imperativeHandle = useMemo<ChatRouterHandle>(
    () => ({
      goToList: () => setView({ kind: "list" }),
      newChat: (projectRoot?: string, initialPrompt?: string, familiarId?: string | null, origin?: SessionOrigin, initialControls?: InitialCommandControls, initialAttachments?: ChatAttachment[], initialDraft?: string, handoffDigest?: string) => {
        const next = selectFamiliarForChat(familiarId);
        advanceComposeInstance();
        setView({
          kind: "chat",
          sessionId: null,
          projectRoot,
          projectScopeAtOpen: browseScope?.selection,
          initialPrompt,
          initialDraft,
          initialAttachments,
          initialControls,
          familiarId: next?.id ?? familiarId ?? null,
          origin,
          handoffDigest,
        });
      },
      openSession: (sessionId: string, findQuery?: string, autoVoice?: boolean, familiarHint?: string | null) => {
        const session = sessions.find((entry) => entry.id === sessionId);
        const threadFamiliarId = session?.familiarId ?? familiarHint ?? null;
        const next = selectFamiliarForChat(threadFamiliarId);
        reportedChatKeyRef.current = null;
        setView({ kind: "chat", sessionId, familiarId: next?.id ?? threadFamiliarId, ownerFamiliarId: threadFamiliarId });
        const fq = findQuery?.trim();
        if (fq) setPendingFind({ query: fq, nonce: Date.now() });
        setPendingVoice(autoVoice ? { nonce: Date.now(), sessionId } : null);
      },
      openSessionInSplit: (sessionId: string) => {
        const session = sessions.find((entry) => entry.id === sessionId);
        if (!session) return;
        // Splitting needs an open chat to sit beside; from the list view (or
        // when splits are unavailable) fall back to a plain open.
        if (!enableSplit || view.kind !== "chat") {
          const next = selectFamiliarForChat(session.familiarId ?? null);
          setView({ kind: "chat", sessionId, familiarId: next?.id ?? session.familiarId ?? null });
          return;
        }
        handleOpenSessionInSplit(session);
      },
      currentSessionId: () => (view.kind === "chat" ? view.sessionId : null),
      currentFamiliarId: () => (view.kind === "chat" ? chatFamiliar?.id ?? null : null),
      clearTranscript: () => viewHandle.current?.clearTranscript(),
      runSlash: (command: string) => viewHandle.current?.runSlash(command),
    }),
    [advanceComposeInstance, chatFamiliar, fallbackFamiliar, familiar, familiars, onSetActiveFamiliar, sessions, view, enableSplit, split, browseScope?.selection],
  );
  useImperativeHandle(ref, () => imperativeHandle, [imperativeHandle]);
  useImperativeHandle(handleRef, () => imperativeHandle, [imperativeHandle]);

  if (familiars.length === 0 && !familiar && !chatFamiliar) {
    // While the roster fetch is still in flight, hold a quiet frame — the
    // "choose a familiar" copy below is wrong for a loading beat, and
    // skeletons would just be another wall. Loaded-and-empty falls through.
    if (familiarsLoaded === false) {
      return (
        <section
          className="h-full bg-[var(--bg-base)]"
          role="status"
          aria-label="Loading familiars"
        />
      );
    }
    // Roster failed to load: the familiars may exist but be unreadable right
    // now (daemon flap, auth). First-run "summon" copy here would read as
    // "your familiars were deleted" — offer Retry instead (cave-atzv).
    if (familiarsError) {
      return (
        <section className="flex h-full flex-col items-center justify-center gap-4 bg-[var(--bg-base)] px-6 text-center text-sm text-[var(--text-muted)]">
          <div>
            <p className="text-[length:var(--text-md)] font-medium text-[var(--text-secondary)]">
              Can&apos;t reach your familiars
            </p>
            <p className="mt-1 text-[length:var(--text-sm)]">
              {onStartCoven
                ? "Coven isn’t running on this computer. Your familiars are safe. Start it to load them."
                : "The roster didn't load. Your familiars are safe — retrying automatically."}
            </p>
          </div>
          <RosterRecoveryButton onStartCoven={onStartCoven} onRetry={onRetryFamiliars} />
        </section>
      );
    }
    // Loaded-and-empty: there is nothing to "choose" yet — the first familiar
    // has to be summoned. Lead with the Summoning Circle (the wizard stops at
    // infrastructure and cannot create familiars, cave-3em5); keep setup as
    // the quieter escape hatch for genuinely unconfigured machines.
    const subline = pendingProjectRoot
      ? "Summoning one will let this chat start in the pending project."
      : "A familiar is an AI agent with its own identity and memory. Summon your first to start chatting.";
    return (
      <section className="flex h-full flex-col items-center justify-center gap-4 bg-[var(--bg-base)] px-6 text-center text-sm text-[var(--text-muted)]">
        <div>
          <p className="text-[length:var(--text-md)] font-medium text-[var(--text-secondary)]">
            Summon your first familiar
          </p>
          <p className="mt-1 text-[length:var(--text-sm)]">
            {subline}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => requestSummonFamiliar()}
            className="cave-action-primary rounded-md px-3 py-1.5 text-[length:var(--text-sm)] font-medium"
          >
            Summon a familiar
          </button>
          {onOpenOnboarding ? (
            <button
              onClick={onOpenOnboarding}
              className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-3 py-1.5 text-[length:var(--text-sm)] text-[var(--text-primary)] hover:bg-[var(--bg-raised)]"
            >
              Open setup
            </button>
          ) : null}
        </div>
      </section>
    );
  }

  if (view.kind === "list") {
    return (
      <ChatList
        familiar={browseScope?.familiarIds !== undefined ? null : familiar}
        familiars={familiars}
        sessions={browseSessions}
        browseScope={browseScope}
        selection={browseScope?.selection ?? selection}
        onSelectionChange={updateListSelection}
        daemonRunning={daemonRunning}
        sessionsLoaded={sessionsLoaded}
        sessionsError={sessionsError}
        compact={compact}
        onSessionsChanged={onSessionsChanged}
        onSessionsDeleted={onSessionsDeleted}
        onOpenUrl={onOpenUrl}
        onOpen={(sessionId, familiarId, findQuery) => {
          const next = selectFamiliarForChat(familiarId);
          reportedChatKeyRef.current = null;
          setView({ kind: "chat", sessionId, familiarId: next?.id ?? familiarId ?? null, ownerFamiliarId: familiarId ?? null });
          const fq = findQuery?.trim();
          if (fq) setPendingFind({ query: fq, nonce: Date.now() });
        }}
        onNewChat={(projectRoot, familiarId, runtimeHost) => {
          if (onRequestNewChat) {
            onRequestNewChat();
            return;
          }
          // No familiar supplied means the user has not chosen one. Leave it
          // null so NewChatLaunch renders and asks, rather than adopting
          // visibleFamiliars[0] and silently making it the active familiar.
          const next = familiarId ? selectFamiliarForChat(familiarId) : null;
          advanceComposeInstance();
          setView({
            kind: "chat",
            sessionId: null,
            projectRoot,
            projectScopeAtOpen: browseScope?.selection,
            ...(runtimeHost ? { initialControls: { runtimeHost } } : {}),
            familiarId: next?.id ?? familiarId ?? null,
          });
        }}
      />
    );
  }

  if (!chatFamiliar) {
    return (
      <NewChatLaunch
        familiars={familiars}
        sessions={browseSessions}
        pendingProjectRoot={pendingProjectRoot}
        onRequestActor={onRequestNewChat}
        onSeeAll={() => setView({ kind: "list" })}
        onPick={(familiarId) => {
          const next = selectFamiliarForChat(familiarId);
          setView({
            kind: "chat",
            sessionId: null,
            projectRoot: view.kind === "chat" ? view.projectRoot : undefined,
            projectScopeAtOpen: view.kind === "chat" ? view.projectScopeAtOpen : browseScope?.selection,
            initialPrompt: view.kind === "chat" ? view.initialPrompt : undefined,
            initialAttachments: view.kind === "chat" ? view.initialAttachments : undefined,
            initialControls: view.kind === "chat" ? view.initialControls : undefined,
            origin: view.kind === "chat" ? view.origin : undefined,
            handoffDigest: view.kind === "chat" ? view.handoffDigest : undefined,
            familiarId: next?.id ?? familiarId,
          });
        }}
        onResume={(sessionId) => {
          const session = sessions.find((entry) => entry.id === sessionId);
          const next = selectFamiliarForChat(session?.familiarId ?? null);
          setView({ kind: "chat", sessionId, familiarId: next?.id ?? session?.familiarId ?? null });
        }}
        onArchive={async (session) => {
          const title = session.title || "New chat";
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
      />
    );
  }

  const viewComposerDraftKey = view.kind === "chat" ? view.retryComposerDraftKey ?? composerDraftKey : composerDraftKey;
  const primaryChat = caveChatoutCodex() ? (
    <FamiliarChatoutCodexSurface />
  ) : (
    <ChatView
      composerDraftKey={viewComposerDraftKey}
      retryComposeId={view.kind === "chat" ? view.retryComposeId : undefined}
      initialRetryRuntimeHost={view.kind === "chat" ? view.retryRuntimeHost : undefined}
      key={`chat-compose-${viewComposerDraftKey}-${composeInstance}`}
      ref={viewHandle}
      familiar={chatFamiliar}
      familiars={familiars}
      sessionId={view.sessionId}
      session={activeSession}
      activeFamiliarId={activeFamiliarId}
      projectRoot={viewProjectRoot}
      initialPrompt={view.kind === "chat" ? view.initialPrompt : undefined}
      initialDraft={view.kind === "chat" ? view.initialDraft : undefined}
      initialAttachments={view.kind === "chat" ? view.initialAttachments : undefined}
      initialControls={view.kind === "chat" ? view.initialControls : undefined}
      origin={view.kind === "chat" ? view.origin : undefined}
      handoffDigest={view.kind === "chat" ? view.handoffDigest : undefined}
      openFindQuery={pendingFind?.query}
      openFindNonce={pendingFind?.nonce}
      openVoiceNonce={pendingVoice?.nonce}
      openVoiceSessionId={pendingVoice?.sessionId}
      daemonRunning={daemonRunning}
      sessions={sessions}
      composeInstance={composeInstance}
      onComposeStarted={() => {
        setView((previous) => previous === view && previous.kind === "chat" && previous.sessionId === null
          ? { ...previous, started: true, projectRoot: viewProjectRoot }
          : previous);
      }}
      onSessionsChanged={onSessionsChanged}
      onSessionsDeleted={onSessionsDeleted}
      onSessionRemoved={onSessionRemoved}
      // archiveChat/deleteChat/setChatArchived are async; ChatView passes
      // back the exact session it just removed. Only actually navigate to
      // the list when the router is STILL showing that session — the
      // equality check runs INSIDE the functional setView updater, not
      // against viewRef.current beforehand, because a ref assigned during
      // render only advances once per commit: a same-tick switch (e.g.
      // RightChatPanel's own openSession(T) call) and this stale completion
      // can both fire within the same batch with no render in between, so a
      // pre-check would still read the PRE-batch session and wrongly permit
      // the transition, clobbering T back to the list once React folds both
      // queued updates together. Threading the check through the updater's
      // own `prev` instead means it always compares against whatever the
      // OTHER queued update in this exact batch actually leaves behind,
      // regardless of call order (cave-rl980 Task 4 final review).
      onBack={(removedSessionId) => {
        setView((prev) => (prev.kind === "chat" && prev.sessionId === removedSessionId ? { kind: "list" } : prev));
      }}
      onSessionStarted={(request) => {
        // Match both the originating session and compose lineage. The functional
        // update makes A→B atomic with navigation, while the synchronously advanced
        // nonce prevents an old null-origin compose from claiming a newer one.
        carryReportedChat(request.newSessionId);
        setView((prev) => {
          if (
            prev.kind !== "chat"
            || (prev.sessionId === null && viewProjectRootRef.current !== viewProjectRoot)
            || !shouldRouterPromoteSession(
              { sessionId: prev.sessionId, composeInstance: composeInstanceRef.current },
              request,
            )
          ) {
            return prev;
          }
          return {
            kind: "chat",
            sessionId: request.newSessionId,
            projectRoot: viewProjectRoot,
            familiarId: prev.familiarId,
            retryComposerDraftKey: prev.retryComposerDraftKey,
            retryComposeId: prev.retryComposeId,
            retryRuntimeHost: prev.retryRuntimeHost,
          };
        });
        onSessionStarted?.();
      }}
      onVoiceSessionCreated={(sid) => {
        // Pre-session voice call: ChatView created the conversation; promote
        // it into the view (null-only: a voice pre-session is always sessionless)
        // and arm the auto-open nonce so the overlay opens once the session mounts.
        carryReportedChat(sid);
        setView((prev) =>
          prev.kind === "chat" && prev.sessionId === null && viewProjectRootRef.current === viewProjectRoot
            ? { kind: "chat", sessionId: sid, projectRoot: viewProjectRoot, familiarId: prev.familiarId,
                retryComposerDraftKey: prev.retryComposerDraftKey, retryComposeId: prev.retryComposeId, retryRuntimeHost: prev.retryRuntimeHost }
            : prev,
        );
        setPendingVoice({ nonce: Date.now(), sessionId: sid });
      }}
      onVoiceSessionDiscarded={(removedSessionId) => {
        // The auto-created session was empty and got discarded — return to a
        // fresh compose state for the same familiar/project (same reset shape
        // as the promotion above, but back to sessionId: null) instead of
        // leaving the user typing into a session that no longer exists. Same
        // atomic-equality-inside-the-updater guard as onBack above (a same-
        // tick switch and this stale completion must never both land): the
        // check runs against the updater's own `prev`, never a viewRef
        // snapshot from before the batch, so it always yields to whatever the
        // OTHER queued update in this exact batch actually leaves behind
        // (cave-rl980 Task 4 final review).
        //
        // The compose-instance bump below is a narrower, best-effort signal,
        // not the source of truth for whether the discard itself applies: it
        // only needs to revoke display-run ownership for a blank compose
        // ChatView is ACTUALLY showing right now (see composeInstance's own
        // doc above), so gating it on a viewRef read here — rather than
        // threading it through the same functional updater — stays
        // deliberately conservative without risking a spurious remount of
        // whatever the user has already switched to.
        if (viewRef.current.kind === "chat" && viewRef.current.sessionId === removedSessionId) {
          advanceComposeInstance();
        }
        setView((prev) =>
          prev.kind === "chat" && prev.sessionId === removedSessionId
            ? { kind: "chat", sessionId: null, projectRoot: prev.projectRoot, familiarId: prev.familiarId, projectScopeAtOpen: browseScope?.selection }
            : prev,
        );
      }}
      onSlashCommand={onSlashFromChat}
      onOpenOnboarding={onOpenOnboarding}
      onOpenTask={onOpenTask}
      onOpenUrl={onOpenUrl}
      onOpenPreview={onOpenPreview}
      onProjectRootChange={syncSidebarProjectRoot}
    />
  );

  // Split panes only render on the full-width desktop chat (enableSplit,
  // declared with the split state above). Panes whose session vanished
  // (deleted) resolve to nothing here — the layout state simply stops
  // matching and the strip collapses.
  const splitPaneTiles: ChatSplitTile[] = (enableSplit ? split.panes : [CHAT_SPLIT_PRIMARY]).flatMap(
    (paneId): ChatSplitTile[] => {
      if (paneId === CHAT_SPLIT_PRIMARY) {
        return [{ id: paneId, title: "Current chat", content: primaryChat }];
      }
      const paneSession = sessions.find((entry) => entry.id === paneId);
      if (!paneSession) return [];
      const paneFamiliar = paneSession.familiarId
        ? familiars.find((entry) => entry.id === paneSession.familiarId)
          ?? (chatFamiliar.id === paneSession.familiarId ? chatFamiliar : null)
        : chatFamiliar;
      if (!paneFamiliar) return [];
      return [
        {
          id: paneId,
          title: sessionRailTitle(paneSession),
          content: (
            <ChatView
              projectsRetryPassive
              composerDraftKey={`${composerDraftKey}:split:${paneId}`}
              key={`${composerDraftKey}:split:${paneId}`}
              familiar={paneFamiliar}
              sessionId={paneId}
              session={paneSession}
              activeFamiliarId={activeFamiliarId}
              daemonRunning={daemonRunning}
              sessions={sessions}
              onSessionsChanged={onSessionsChanged}
              onSessionsDeleted={onSessionsDeleted}
              onOpenTask={onOpenTask}
              onOpenUrl={onOpenUrl}
              onOpenPreview={onOpenPreview}
            />
          ),
        },
      ];
    },
  );

  return (
    // data-chat-view: whether a conversation (or a new chat) is showing, or
    // the list. Phone CSS folds Chat's header row away for a conversation (#5529).
    <div className="flex h-full min-w-0" data-chat-view={view.kind}>
      {/* The project-grouped rail that used to sit here is gone (cave-fh9so).
          The chat surface now docks ONE threads rail beside the conversation
          (chat-surface.tsx); keeping this one meant the chat page rendered
          three chat lists at once — the sidebar rollup, the surface rail, and
          this. ChatProjectSidebar itself was retired, along with its
          dedicated specs, in cave-4er6q. */}
      <div className="relative min-h-0 min-w-0 flex-1">
        <ChatSplitHost
          panes={splitPaneTiles}
          axis={split.axis}
          enableDrop={enableSplit}
          onDropSession={handleDropSession}
          onClosePane={handleClosePane}
          onPromotePane={handlePromotePane}
          focusedPaneId={effectiveFocusedPane}
          onFocusPane={setFocusedPane}
          sizes={splitSizes}
          onSizesChange={setSplitSizes}
        />
      </div>
    </div>
  );
});
