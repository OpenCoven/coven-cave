"use client";

import { CodeRailToggle } from "@/components/code-rail-toggle";

import "@/styles/cave-chat.css";
import "@/styles/cave-md.css";
import "@/styles/cave-composer.css";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject, type ReactNode } from "react";
import { Group, Panel, Separator, useDefaultLayout } from "react-resizable-panels";
import { readProjectsRetryRoute, discardProjectsRetry } from "@/components/chat-view";
import type { ProjectsRetryRoute } from "@/lib/chat-projects-retry";
import { ChatRouter, type ChatRouterHandle } from "@/components/chat-router";
import { useSurfaceHistory } from "@/lib/use-surface-history";
import {
  GroupChatView,
  WorkspaceRail,
} from "@/components/lazy-surfaces";
import { CHAT_OPEN_COVEN_EVENT, CHAT_OPEN_CONVERSATION_EVENT, consumeCovenTabPending, hasFamiliarSettingsPending } from "@/lib/chat-tab-events";
import { hasFamiliarProjectsPending, openFamiliarProjects } from "@/lib/familiar-projects-events";
import { requestDebugOpen, useChatDebugSnapshot } from "@/lib/chat-debug-store";
import { SeparatorHandle } from "@/components/ui/separator-handle";
import { Icon } from "@/lib/icon";
import { WorkspaceRailSheet } from "@/components/workspace-rail-sheet";
import { ChatThreadsSheet } from "@/components/chat-threads-sheet";
import { ChatGroupChatButton, ChatPhoneHeaderControlsContext, type ChatPhoneHeaderControlsValue } from "@/components/chat-phone-header-controls";
import { ChatThreadRail } from "@/components/chat-thread-rail";
import { useMeasuredWidth } from "@/lib/use-measured-width";
import { SidebarChatsSection } from "@/components/workspace-sidebar";
import {
  CHAT_RAIL_TOGGLE_EVENT,
  emitChatRailVisibility,
  readChatRailOpen,
  writeChatRailOpen,
} from "@/lib/chat-rail-toggle";
import "@/styles/chat-inner-rail.css";
import { CollapsedInnerRail } from "@/components/ui/collapsed-inner-rail";
import { useWorkspaceRailController } from "@/lib/use-workspace-rail-controller";
import { useResolvedFamiliars } from "@/lib/familiar-resolve";
import type { Familiar, SessionRow } from "@/lib/types";
import type { PendingChatAction } from "@/lib/pending-chat-action";
import type { AgentsNewChatRequest } from "@/lib/agents-new-chat";
import { CodeRailReopen } from "@/components/code-rail-reopen";
import { effectiveChatBrowseScope, scopeChatBrowseSessions, type ChatBrowseScope } from "@/lib/chat-browse-scope";
import { useProjects } from "@/lib/use-projects";
import { useProjectOverrides } from "@/lib/use-project-overrides";

// ── Layout persistence ─────────────────────────────────────────────────────────

// Persists the chat thread / code-rail split width across reloads. Keyed by
// the set of mounted panel ids, so the no-rail layout doesn't clobber the
// with-rail one. localStorage-backed, fails soft under strict privacy modes.
const CHAT_GROUP_ID = "cave.chat.widths.v1";
const chatStorage = {
  getItem(key: string): string | null {
    if (typeof window === "undefined") return null;
    try {
      return window.localStorage.getItem(key);
    } catch {
      return null;
    }
  },
  setItem(key: string, value: string): void {
    if (typeof window === "undefined") return;
    try {
      window.localStorage.setItem(key, value);
    } catch {
      /* ignore — strict privacy mode or storage quota */
    }
  },
};

// ── Types ─────────────────────────────────────────────────────────────────────

// Memory is deliberately absent: familiar memory lives in the Familiars
// surface and the Grimoire editor, not as a chat scope (cave-liut).
// Familiar and Projects are the Familiar page now. Their scopes stay readable
// so a restored value redirects there instead of rendering nothing.
type FamiliarsScope = "conversation" | "coven" | "familiar" | "projects";

type Props = {
  familiars: Familiar[];
  sessions: SessionRow[];
  browseScope?: ChatBrowseScope;
  browseFilter?: ReactNode;
  /** The needs-you inbox, shown at the top of the docked chat list. */
  needsYou?: ReactNode;
  composeProjectRoot?: string | null;
  activeFamiliar: Familiar | null;
  activeFamiliarId: string | null;
  daemonRunning: boolean;
  routerRef: RefObject<ChatRouterHandle | null>;
  sessionsLoaded?: boolean;
  /** Last session-list load failed — chat list shows a can't-load state (cave-x6k5). */
  sessionsError?: boolean;
  /** The list is complete for its scope; gates anything that prunes by it (#5563). */
  sessionsAuthoritative?: boolean;
  familiarsLoaded?: boolean;
  /** Roster-load failure + retry, forwarded to ChatRouter's empty state (cave-atzv). */
  familiarsError?: string | null;
  onRetryFamiliars?: () => void;
  onStartCoven?: () => Promise<unknown>;
  onRequestNewChat?: (request?: AgentsNewChatRequest) => void;
  pendingProjectRoot: string | null;
  pendingChatAction?: PendingChatAction;
  onSetActiveFamiliar: (id: string | null) => void;
  onPendingChatActionHandled: () => void;
  onSessionStarted: () => void;
  onSlashFromChat: (command: string, args: string) => boolean;
  onOpenOnboarding: () => void;
  onSessionsChanged?: () => void;
  onSessionsDeleted: (sessionIds: readonly string[]) => void;
  /** Forwarded to ChatRouter → ChatView so the Task chip in the chat header
   *  routes back to the board with the linked card focused. */
  onOpenTask?: (cardId: string) => void;
  onOpenUrl?: (url: string) => void;
  onOpenPreview?: (url: string) => void;
  /** Forwarded to ChatRouter: reports the session its chat view is showing so
   *  the Workspace can keep the sidebar highlight in sync as state. */
  onActiveSessionChange?: (sessionId: string | null) => void;
  /** See ChatRouter: the familiar of a chat the person just opened. */
  onChatFamiliarOpened?: (familiarId: string) => void;
  /** Drop the in-surface project/thread rail. Set when the outer contextual
   *  Shell nav/sidebar already owns the project-grouped chat list, so the
   *  in-surface rail would duplicate it. */
  hideThreadRail?: boolean;
  initialScope?: FamiliarsScope;
  scopeHistoryId?: string;
};

// ── Main view ─────────────────────────────────────────────────────────────────


/** The scope level of the Chat page itself, as opposed to a pane beside it. */
const MAIN_SCOPE_HISTORY_ID = "chat:scope";

export function ChatSurface({
  familiars,
  sessions,
  browseScope,
  browseFilter,
  needsYou,
  composeProjectRoot,
  activeFamiliar,
  activeFamiliarId,
  daemonRunning,
  routerRef,
  sessionsLoaded,
  sessionsError,
  sessionsAuthoritative,
  familiarsLoaded,
  familiarsError,
  onRetryFamiliars,
  onStartCoven,
  onRequestNewChat,
  pendingProjectRoot,
  pendingChatAction,
  onSetActiveFamiliar,
  onPendingChatActionHandled,
  onSessionStarted,
  onSlashFromChat,
  onOpenOnboarding,
  onSessionsChanged,
  onSessionsDeleted,
  onOpenTask,
  onOpenUrl,
  onOpenPreview,
  onActiveSessionChange,
  onChatFamiliarOpened,
  hideThreadRail = false,
  initialScope = "conversation",
  scopeHistoryId = MAIN_SCOPE_HISTORY_ID,
}: Props) {
  // The rail highlights the open thread. ChatRouter reports it upward already;
  // mirror it locally so the rail can render the active row without ChatSurface
  // reaching into the router for state it is handed anyway.
  const [railActiveSessionId, setRailActiveSessionId] = useState<string | null>(null);
  const { projects, loading: projectsLoading, loadedSuccessfully: projectsLoaded, error: projectsError } =
    useProjects({ familiarId: browseScope?.familiarIds !== undefined ? null : activeFamiliarId });
  const projectOverrides = useProjectOverrides();
  const onlyFamiliarId = browseScope?.familiarIds?.length === 1 ? browseScope.familiarIds[0] : null;
  const selectedFamiliarName = familiars.find((item) => item.id === onlyFamiliarId)?.display_name ?? null;
  const effectiveBrowseScope = useMemo(
    () => effectiveChatBrowseScope(browseScope, { loaded: projectsLoaded, loading: projectsLoading, error: projectsError }),
    [browseScope, projectsLoaded, projectsLoading, projectsError],
  );
  const browseSessions = useMemo(
    () => scopeChatBrowseSessions(sessions, projects, projectOverrides, effectiveBrowseScope),
    [sessions, projects, projectOverrides, effectiveBrowseScope],
  );
  // The open chat, when the project filter hides it from the rail (#5585).
  const outOfScopeActiveSession = useMemo(() => {
    if (!railActiveSessionId || !effectiveBrowseScope?.ready) return null;
    if (browseSessions.some((session) => session.id === railActiveSessionId)) return null;
    return sessions.find((session) => session.id === railActiveSessionId) ?? null;
  }, [railActiveSessionId, effectiveBrowseScope, browseSessions, sessions]);

  // Rail collapse. Open is the SSR/first-paint default and the stored
  // preference is applied after mount, so server and client markup match —
  // reading storage during render would mismatch for anyone who collapsed it.
  const [railOpen, setRailOpen] = useState(true);
  const railButton = useRef<HTMLButtonElement>(null);
  const restoreRailFocus = useRef(false);
  function toggleDockedRail() {
    restoreRailFocus.current = true;
    setRailOpen(open => !open);
  }
  useLayoutEffect(() => {
    if (!restoreRailFocus.current) return;
    restoreRailFocus.current = false;
    railButton.current?.focus({ preventScroll: true });
  }, [railOpen]);
  // Hydration gate. Without it the persist effect below fires on the first
  // render with the `true` default and overwrites a stored `false` before the
  // read ever happens.
  //
  // ⚠️ It has to be STATE, not a ref. A ref is set during the hydrate effect,
  // and the persist effect runs LATER IN THE SAME COMMIT — where `railOpen` is
  // still the `true` default, because the queued state update has not been
  // applied yet. So the gate reads "hydrated" and immediately writes `true`
  // over the stored `false`. Under StrictMode's mount → unmount → mount that
  // clobber is not merely corrected a render later: the second mount re-reads
  // storage and finds the `true` the first mount just wrote, so the rail comes
  // back OPEN and the collapse is lost. Caught by the reload leg of
  // chat-sidebar-nav.spec.ts.
  //
  // As state, both updates land in one commit and the persist effect first
  // runs on a render where `hydrated` is true AND `railOpen` already holds the
  // stored value — so its first write is a no-op instead of a clobber.
  const [railHydrated, setRailHydrated] = useState(false);
  useEffect(() => {
    setRailOpen(readChatRailOpen());
    setRailHydrated(true);
  }, []);
  // Persist from an EFFECT, not from inside the setState updater. React
  // double-invokes updaters in StrictMode, so a localStorage write in there is
  // an impure side effect that runs twice and can persist the wrong value —
  // measured: collapse, expand, reload came back collapsed.
  useEffect(() => {
    if (!railHydrated) return;
    writeChatRailOpen(railOpen);
  }, [railHydrated, railOpen]);
  useEffect(() => {
    const onToggle = () => setRailOpen((prev) => !prev);
    window.addEventListener(CHAT_RAIL_TOGGLE_EVENT, onToggle);
    return () => window.removeEventListener(CHAT_RAIL_TOGGLE_EVENT, onToggle);
  }, []);
  // The mobile route to the same list. Deliberately NOT `railOpen`: the rail is
  // a persisted layout preference and this is a transient overlay, so sharing
  // one flag would make dismissing the sheet on a phone collapse the desktop
  // rail on next launch.
  const [threadsSheetOpen, setThreadsSheetOpen] = useState(false);
  const handleActiveSessionChange = useCallback(
    (sessionId: string | null) => {
      setRailActiveSessionId(sessionId);
      onActiveSessionChange?.(sessionId);
    },
    [onActiveSessionChange],
  );

  // The rail deletes one thread and awaits it; ChatSurface's contract upward is
  // the bulk `onSessionsDeleted(ids)` notification. Bridge the two here against
  // the same endpoint the workspace uses rather than widening the rail's props.
  const deleteThreadFromRail = useCallback(
    async (session: SessionRow) => {
      const res = await fetch(`/api/chat/conversation/${encodeURIComponent(session.id)}`, {
        method: "DELETE",
      });
      const json = await res.json().catch(() => ({ ok: false, error: "delete failed" }));
      if (!res.ok || !json.ok) throw new Error(json.error ?? "delete failed");
      onSessionsDeleted([session.id]);
    },
    [onSessionsDeleted],
  );
  // The scope is a navigation level, not view state. Chats is the only
  // section, so there is no tab strip (#6731). `show` lands without a step,
  // which is what every handoff below wants: those already moved to a page the
  // Workspace records, so a second one here would cost two Back presses.
  const {
    value: scope,
    select: selectScope,
    show: showScope,
  } = useSurfaceHistory<FamiliarsScope>({
    id: scopeHistoryId,
    initial: initialScope,
  });

  // The rail only exists on the conversation tab; Group is a full-width
  // surface of its own.
  const railAvailable = !hideThreadRail && scope === "conversation";
  // Tell the title-bar button what to render. `available` is what keeps the
  // toggle off surfaces that have no rail, so it must be re-emitted whenever
  // the tab changes — not only when open flips.
  useEffect(() => {
    emitChatRailVisibility({ available: railAvailable, open: railOpen });
  }, [railAvailable, railOpen]);
  // A surface that unmounts (navigating to Home, Tasks, …) must retract the
  // toggle, or it would linger in the title bar controlling nothing.
  useEffect(() => () => emitChatRailVisibility({ available: false, open: false }), []);
  const setScope = showScope;
  // A refused send is fixed on Familiar → Projects, which unmounts this
  // surface. The retry carry is in memory and survives that, so coming back
  // (the sidebar, Back, or a link) reopens the same chat with Retry intact.
  // Read once per mount: a later carry belongs to the next visit.
  const [projectsRetryRoute, setProjectsRetryRoute] = useState<ProjectsRetryRoute | null>(() => readProjectsRetryRoute());
  const previousRetryFamiliarRef = useRef(activeFamiliarId);
  useEffect(() => {
    if (previousRetryFamiliarRef.current !== activeFamiliarId) {
      setProjectsRetryRoute(null);
      discardProjectsRetry();
    }
    previousRetryFamiliarRef.current = activeFamiliarId;
  }, [activeFamiliarId]);
  const scopeRef = useRef(scope);
  scopeRef.current = scope;
  const surfaceRef = useRef<HTMLElement | null>(null);
  const surfaceWidth = useMeasuredWidth(surfaceRef);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const consumedPendingActionNonce = useRef<number | null>(null);
  const snapshot = useChatDebugSnapshot();
  const activeSession = snapshot.session;
  const railProjectRoot = activeSession?.project_root ?? null;
  const sessionRunning = activeSession?.status === "running";
  const activateConversation = useCallback(() => setScope("conversation"), []);
  // Leaving Group mounts the chat router, which can take longer than a timer.
  // The request then waits for the commit that brings it; the latest one wins.
  const routerRequestRef = useRef<((router: ChatRouterHandle) => void) | null>(null);
  const withRouter = useCallback((run: (router: ChatRouterHandle) => void) => {
    window.setTimeout(() => {
      routerRequestRef.current = routerRef.current ? null : run;
      if (routerRef.current) run(routerRef.current);
    }, 0);
  }, [routerRef]);
  useEffect(() => {
    const run = routerRequestRef.current;
    if (!run || !routerRef.current) return;
    routerRequestRef.current = null;
    run(routerRef.current);
  });
  // Group is a toggle. Opening it goes through the Workspace, which records
  // the entry; pressed again it returns to the chat list, the job the Chats
  // tab had while there was a strip.
  const toggleGroupChat = useCallback((trigger?: HTMLElement | null) => {
    if (scopeRef.current === "coven") {
      // In the main pane this is a change of page, recorded there. A pane
      // beside it has no page of its own, so its scope records the step.
      if (scopeHistoryId === MAIN_SCOPE_HISTORY_ID) {
        setScope("conversation");
        window.dispatchEvent(new CustomEvent("cave:navigate-mode", { detail: { mode: "chat" } }));
      } else selectScope("conversation");
      withRouter((router) => {
        router.goToList();
        // The router remounts on its launcher, whose composer takes focus, and
        // the list then unmounts that composer: focus would end on the page
        // body. Hand it back to the button that was pressed, if it is still
        // there and nothing else has claimed focus. On desktop the strip that
        // held it folds away here, and Group chat moves to the list's header
        // (chat-list.css): focus follows to whichever copy is showing.
        const frame = window.requestAnimationFrame;
        if (!trigger || typeof frame !== "function") return;
        frame(() => frame(() => {
          const active = document.activeElement;
          if (active && active !== document.body) return;
          // Something that cannot report its boxes counts as showing.
          const showing = (el: Element) => typeof el.getClientRects !== "function" || el.getClientRects().length > 0;
          const target = trigger.isConnected && showing(trigger)
            ? trigger
            : Array.from(surfaceRef.current?.querySelectorAll<HTMLElement>(".chat-scope-group-btn") ?? []).find(showing);
          target?.focus({ preventScroll: true });
        }));
      });
      return;
    }
    window.dispatchEvent(new CustomEvent("cave:navigate-mode", { detail: { mode: "groupchat" } }));
  }, [scopeHistoryId, selectScope, setScope, withRouter]);
  // Coven "Debug thread": a participant's pinned session is a regular resumable
  // daemon session, so debugging it = opening it as a conversation with the
  // debug modal latched (same S1 latch the rail's Debug action uses). The
  // latch survives until the ChatView mounts, so ordering is forgiving.
  const debugGroupSession = useCallback(
    (sessionId: string, familiarId: string) => {
      setScope("conversation");
      withRouter((router) => {
        router.openSession(sessionId, undefined, undefined, familiarId);
        requestDebugOpen();
      });
    },
    [setScope, withRouter],
  );
  const railController = useWorkspaceRailController({
    // Measure the room left AFTER the resizable threads rail.
    containerRef: contentRef,
    projectRoot: railProjectRoot,
    sessionId: snapshot.sessionId ?? null,
    sessionRunning,
    active: scope === "conversation",
    onActivate: activateConversation,
  });
  const {
    rail,
    changeCount,
    effectiveProjectRoot,
    focus: codeRailFocus,
    isMobile,
    paneNarrow,
    showInline: showCodeRail,
    mobileAvailable: mobileRail,
    mobileOpen: mobileRailOpen,
    setMobileOpen: setMobileRailOpen,
    collapse: collapseCodeRail,
  } = railController;

  // Persist the chat / right-area split. panelIds tracks which panels are
  // actually mounted so the with-rail and bare layouts persist separately.
  const { defaultLayout, onLayoutChanged } = useDefaultLayout({
    id: CHAT_GROUP_ID,
    panelIds: [
      "chat-main",
      ...(showCodeRail ? ["code-rail"] : []),
    ],
    storage: chatStorage,
  });

  const resolvedFamiliars = useResolvedFamiliars(familiars, { includeArchived: true });

  // Window events
  useEffect(() => {
    const onNewChat = (e: Event) => {
      const d = (e as CustomEvent<AgentsNewChatRequest>).detail;
      if (d?.familiarId) onSetActiveFamiliar(d.familiarId);
      setScope("conversation");
      withRouter(
        (router) => router.newChat(
          d?.projectRoot ?? undefined,
          d?.initialPrompt ?? undefined,
          d?.familiarId,
          d?.origin,
          d?.initialControls ?? undefined,
        ),
      );
    };
    const onOpenSession = (e: Event) => {
      const d = (e as CustomEvent<{ sessionId?: string; familiarId?: string | null }>).detail;
      if (!d?.sessionId) return;
      setScope("conversation");
      withRouter((router) => router.openSession(d.sessionId!, undefined, undefined, d.familiarId ?? null));
    };
    const onFamiliarSelect = (e: Event) => {
      const d = (e as CustomEvent<{ familiarId?: string | null }>).detail;
      if (!d?.familiarId) return;
      // The same gated path as "New chat" (#5584): the workspace checks the
      // familiar is eligible for the current project before starting.
      if (onRequestNewChat) {
        setScope("conversation");
        onRequestNewChat({ familiarId: d.familiarId });
        return;
      }
      onSetActiveFamiliar(d.familiarId);
      setScope("conversation");
      withRouter((router) => router.newChat(undefined, undefined, d.familiarId));
    };
    // (cave-nwi8) "cave:agents-list" had zero dispatchers repo-wide — its
    // listener is gone so no future emitter half-works against it.
    if (!onRequestNewChat) window.addEventListener("cave:agents-new-chat", onNewChat);
    window.addEventListener("cave:agents-open-session", onOpenSession);
    window.addEventListener("cave:familiar-select", onFamiliarSelect);
    return () => {
      window.removeEventListener("cave:agents-new-chat", onNewChat);
      window.removeEventListener("cave:agents-open-session", onOpenSession);
      window.removeEventListener("cave:familiar-select", onFamiliarSelect);
    };
  }, [onRequestNewChat, onSetActiveFamiliar, withRouter]);

  // The thread rail's advanced-operations launchers reach this surface through
  // window-event bridges (same shape as the cave:agents-* events above).
  // The retired inspector sidepanel's destinations map onto the surviving
  // surfaces: Inspect opens the Familiar chat tab; Git/Changes opens the code
  // rail's Changes tab. (cave:debug-open is owned by ChatView's debug modal.)
  useEffect(() => {
    // Inspect only moves this level, so it records an entry of its own —
    // unlike the handoffs below, which ride a mode or session change.
    const onInspectorOpen = () => window.dispatchEvent(new CustomEvent("cave:navigate-mode", { detail: { mode: "familiar" } }));
    window.addEventListener("cave:inspector-open", onInspectorOpen);
    return () => {
      window.removeEventListener("cave:inspector-open", onInspectorOpen);
    };
  }, []);

  useEffect(() => {
    const open = () => setScope("conversation");
    window.addEventListener(CHAT_OPEN_CONVERSATION_EVENT, open);
    return () => window.removeEventListener(CHAT_OPEN_CONVERSATION_EVENT, open);
  }, []);

  // Studio actions navigate through the same Chat document, but retain their
  // Familiar Settings target in localStorage so it survives the reload. The
  // target must select the Familiar scope before its nested consumer can open
  // Settings; otherwise the first Chat mount stays on generic Sessions.
  useEffect(() => {
    if (scope === "projects") {
      setScope("conversation");
      openFamiliarProjects();
      return;
    }
    // A pending Projects latch is left for the Familiar page to consume.
    if (hasFamiliarSettingsPending() || hasFamiliarProjectsPending() || scope === "familiar") {
      setScope("conversation");
      window.dispatchEvent(new CustomEvent("cave:navigate-mode", { detail: { mode: "familiar" } }));
    }
  }, [scope, setScope]);

  useEffect(() => {
    if (!pendingChatAction) return;
    if (consumedPendingActionNonce.current === pendingChatAction.nonce) return;
    consumedPendingActionNonce.current = pendingChatAction.nonce;
    if (pendingChatAction.kind === "new") {
      setScope("conversation");
      withRouter(
        (router) => router.newChat(
          pendingChatAction.projectRoot ?? undefined,
          pendingChatAction.initialPrompt ?? undefined,
          pendingChatAction.familiarId,
          pendingChatAction.origin,
          pendingChatAction.initialControls ?? undefined,
          pendingChatAction.initialAttachments ?? undefined,
          pendingChatAction.initialDraft ?? undefined,
        ),
      );
      onPendingChatActionHandled();
      return;
    }
    if (pendingChatAction.kind === "open") {
      setScope("conversation");
      const findQuery = pendingChatAction.findQuery;
      const autoVoice = pendingChatAction.autoVoice;
      const familiarHint = pendingChatAction.familiarId ?? null;
      withRouter((router) => router.openSession(pendingChatAction.sessionId, findQuery, autoVoice, familiarHint));
      onPendingChatActionHandled();
      return;
    }
    if (pendingChatAction.kind === "open-split") {
      setScope("conversation");
      withRouter((router) => router.openSessionInSplit(pendingChatAction.sessionId));
      onPendingChatActionHandled();
      return;
    }
    setScope("conversation");
    withRouter((router) => router.goToList());
    onPendingChatActionHandled();
  }, [onPendingChatActionHandled, onSetActiveFamiliar, pendingChatAction, withRouter]);

  // The retired standalone `groupchat` mode now lands here as a tab: the
  // Workspace redirects it to chat and fires this event so the Group tab opens.
  // On a fresh mount (redirect from another surface) the event can beat this
  // listener, so we also consume a retained latch the Workspace sets first.
  useEffect(() => {
    if (consumeCovenTabPending()) setScope("coven");
    const open = () => setScope("coven");
    window.addEventListener(CHAT_OPEN_COVEN_EVENT, open);
    return () => window.removeEventListener(CHAT_OPEN_COVEN_EVENT, open);
  }, []);

  // ── Render ──────────────────────────────────────────────────────────────────

  // #5529: on a phone an open thread folds the header row away; its
  // chat-list and code-rail toggles move into the chat header through this.
  const phoneHeaderControls: ChatPhoneHeaderControlsValue = {
    threads: railAvailable ? { open: threadsSheetOpen, onOpen: () => setThreadsSheetOpen(true) } : null,
    codeRail: mobileRail && scope === "conversation"
      ? { open: mobileRailOpen, changeCount: changeCount ?? 0, onToggle: () => setMobileRailOpen((v) => !v) }
      : null,
    group: { active: scope === "coven", onToggle: toggleGroupChat },
  };

  // On desktop the strip folds away when Group chat is all it would show
  // (Group then lives in the chat list's or the Chats rail's header,
  // chat-list.css). It stays while it carries the code rail's sheet toggle.
  const foldSectionHeader = scope !== "coven" && !(mobileRail && scope === "conversation");
  const sectionHeader = (
    <div className={`chat-scope-tabs chat-scope-tabs--minimal${foldSectionHeader ? " chat-scope-tabs--fold-desktop" : ""} flex shrink-0 items-center justify-between gap-3 border-b border-[var(--border-hairline)] px-4`}>
      {/* Mobile route to the thread list. Rendered on every viewport and
          hidden by CSS above 1024px, where the docked rail and its spine
          take over — one breakpoint, declared in the same stylesheet as
          the rail it stands in for, rather than a second JS media query
          that could drift from it. */}
      {railAvailable && (
        <button
          type="button"
          className="mobile-threads-toggle focus-ring"
          aria-label="Show chat list"
          aria-haspopup="dialog"
          aria-expanded={threadsSheetOpen}
          onClick={() => setThreadsSheetOpen(true)}
        >
          <Icon name="ph:sidebar-simple" width={16} aria-hidden />
        </button>
      )}
      <div className="ml-auto flex shrink-0 items-center gap-1.5">
        {/* At 1024px and up the title bar carries these selectors, as on
            every other page; this copy is for narrower windows (#6478). */}
        <div className="chat-browse-filter__inline">{browseFilter}</div>
        {/* Group demoted from a co-equal tab (cave-xsq.5): the default chat
            surface reads as a conversation, and Group
            — broadcast one prompt to a coven — is a quiet icon here instead.
            Still one click, still activated by CHAT_OPEN_COVEN_EVENT; pressed
            again it returns to the chat list. */}
        <button
          type="button"
          className={`chat-scope-group-btn focus-ring${scope === "coven" ? " is-active" : ""}`}
          aria-label="Group chat — broadcast one prompt to a coven of familiars"
          aria-pressed={scope === "coven"}
          title="Group chat — broadcast one prompt to a coven of familiars"
          onClick={(event) => toggleGroupChat(event.currentTarget)}
        >
          <Icon name="ph:users-three" width={16} aria-hidden />
        </button>
        {/* Mobile / narrow-pane code-rail toggle. On desktop the rail is a
            third column; below the breakpoint there's no room, so it opens
            as a right-edge slide-over sheet (below). Scoped to the
            conversation tab so it doesn't hover over Group chat. */}
        {mobileRail && scope === "conversation" && (
          <CodeRailToggle
            open={mobileRailOpen}
            changeCount={changeCount ?? 0}
            onToggle={() => setMobileRailOpen((v) => !v)}
          />
        )}
      </div>
    </div>
  );
  return (
    <ChatPhoneHeaderControlsContext.Provider value={phoneHeaderControls}>
    <section ref={surfaceRef} className="chat-surface relative flex h-full min-w-0 bg-[var(--bg-base)]">
      {/* Inner threads rail (cave-fh9so).
          Mounted HERE, at the surface, rather than inside ChatList — ChatList
          only renders for `view.kind === "list"`, so a rail placed there is
          invisible the moment you open a conversation, which is exactly when
          you want to switch threads. At this level it persists beside both the
          list and an open chat, the way the Coding Desk's rail persists beside
          the source.

          It mounts the same rich list the app sidebar used, so nesting costs
          almost nothing: Pinned, Awaiting you, recency buckets, PR badges,
          attention and pin/archive/delete all come along. Search, "Show
          archived" and the Organize menu did not — they were a toolbar on a
          header that is now a single title row, and the list is already
          grouped by attention and recency. */}
      {/* Collapsed: a slim spine that keeps the toggle reachable. The control
          lives INSIDE the rail now, so collapsing it away entirely would leave
          no way to bring it back — the same reason the Coding Desk's review
          rail keeps a spine when closed. */}
      {railAvailable && !railOpen ? (
        <div className="chat-inner-rail__spine-stack">
          <CollapsedInnerRail ref={railButton} action="Expand chat list" onOpen={toggleDockedRail} />
          <ChatGroupChatButton />
          {needsYou}
        </div>
      ) : null}
      {railAvailable && railOpen ? (
        <ChatThreadRail availableWidth={surfaceWidth}>
          <SidebarChatsSection
            headerRef={railButton}
            headerAction={<>{needsYou}<ChatGroupChatButton /></>}
            onCollapse={toggleDockedRail}
            sessions={browseSessions}
            reflectionSourceSessions={sessions}
            sessionsError={sessionsError}
            sessionsLoaded={sessionsLoaded}
            selectedFamiliarName={selectedFamiliarName}
            browseScope={effectiveBrowseScope}
            outOfScopeActiveSession={outOfScopeActiveSession}
            activeFamiliarId={browseScope?.familiarIds !== undefined ? null : activeFamiliarId}
            activeSessionId={railActiveSessionId}
            onOpenSession={(session: SessionRow) => routerRef.current?.openSession(session.id)}
            onOpenSessionInSplit={(session: SessionRow) => routerRef.current?.openSessionInSplit(session.id)}
            onDeleteSession={deleteThreadFromRail}
            onSessionsChanged={onSessionsChanged}
            onOpenUrl={onOpenUrl}
          />
        </ChatThreadRail>
      ) : null}
      {/* Main content */}
      <div ref={contentRef} className="chat-surface__content flex min-h-0 min-w-0 flex-1">
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        {/* ── Header ──────────────────────────────────────────────────────
            Projects lives on the Familiar page. The optional browse filter
            lives here; acting-familiar and project choices for a new chat
            remain in the launch/composer flow. */}
        {sectionHeader}

        {scope === "coven" ? (
          // Group Chat ("coven") lives here as a first-class chat tab instead of
          // a standalone surface. It broadcasts one prompt to several familiars,
          // each answering in its own resumable session (see GroupChatView).
          <div className="flex min-h-0 min-w-0 flex-1">
            <GroupChatView
              familiars={resolvedFamiliars}
              selectedFamiliarId={activeFamiliarId}
              onSessionStarted={onSessionStarted}
              onOpenUrl={onOpenUrl}
              onDebugSession={debugGroupSession}
            />
          </div>
        ) : (
          <Group
            className="flex min-h-0 min-w-0 flex-1"
            orientation="horizontal"
            defaultLayout={defaultLayout}
            onLayoutChanged={onLayoutChanged}
          >
            <Panel id="chat-main" className="flex min-h-0 min-w-0" minSize={showCodeRail ? "400px" : "45%"}>
              <div className="min-h-0 min-w-0 flex-1">
                <ChatRouter
                  ref={routerRef}
                  familiar={activeFamiliar}
                  familiars={familiars}
                  sessions={sessions}
                  browseScope={effectiveBrowseScope}
                  composeProjectRoot={composeProjectRoot}
                  daemonRunning={daemonRunning}
                  activeFamiliarId={activeFamiliarId}
                  sessionsLoaded={sessionsLoaded}
                  sessionsError={sessionsError}
                  sessionsAuthoritative={sessionsAuthoritative}
                  familiarsLoaded={familiarsLoaded}
                  familiarsError={familiarsError}
                  onRetryFamiliars={onRetryFamiliars}
                  onStartCoven={onStartCoven}
                  onRequestNewChat={onRequestNewChat}
                  initialProjectsRetryRoute={readProjectsRetryRoute() === projectsRetryRoute ? projectsRetryRoute : null}
                  onSetActiveFamiliar={onSetActiveFamiliar}
                  onSessionsChanged={onSessionsChanged}
                  onSessionsDeleted={onSessionsDeleted}
                  onSlashFromChat={onSlashFromChat}
                  onOpenOnboarding={onOpenOnboarding}
                  pendingProjectRoot={pendingProjectRoot}
                  onOpenTask={onOpenTask}
                  onOpenUrl={onOpenUrl}
                  onOpenPreview={onOpenPreview}
                  onActiveSessionChange={handleActiveSessionChange}
                  onChatFamiliarOpened={onChatFamiliarOpened}
                  syncUrlHash
                  enableSplitPanes
                />
              </div>
            </Panel>
            {showCodeRail && (
              <>
                <Separator className="shell-separator hidden lg:flex">
                  <SeparatorHandle orientation="col" />
                </Separator>
                <Panel
                  id="code-rail"
                  className="hidden min-h-0 min-w-0 lg:flex"
                  defaultSize="280px"
                  minSize="220px"
                  maxSize="480px"
                >
                  <WorkspaceRail
                    terminalInFooter
                    changeCount={changeCount ?? 0}
                    activeTab={rail.activeTab}
                    pinned={rail.pinned}
                    projectRoot={effectiveProjectRoot}
                    familiarId={snapshot.familiar?.id ?? null}
                    sessionId={snapshot.sessionId ?? null}
                    focus={codeRailFocus}
                    onSelectTab={rail.setActiveTab}
                    onTogglePin={rail.togglePin}
                    onCollapse={collapseCodeRail}
                  />
                </Panel>
              </>
            )}
          </Group>
        )}
      </div>
      {scope === "conversation" && rail.available && !rail.open && !isMobile && !paneNarrow && (
        <CodeRailReopen
          key={`${railController.effectiveProjectRoot}:${snapshot.sessionId}`}
          changeCount={changeCount}
          changeNonce={railController.changeNonce}
          onOpen={railController.openChanges}
        />
      )}
      </div>
      {/* Mobile / narrow code rail: same WorkspaceRail as desktop, but hosted in
          a full-height right-edge slide-over sheet over the full-screen chat
          instead of a third-column Panel. Opened by the toggle button in the
          scope-tabs header; dismissed by backdrop tap, Escape (via useFocusTrap),
          or the rail's own collapse control (which here means "close the
          overlay"). The pin control is hidden — pinning a transient sheet open
          is meaningless. */}
      <WorkspaceRailSheet
        terminalInFooter
        controller={railController}
        familiar={snapshot.familiar}
        sessionId={snapshot.sessionId ?? null}
      />
      {/* Left-edge twin of the sheet above: the thread list, for viewports the
          docked rail does not fit on. */}
      <ChatThreadsSheet
        open={threadsSheetOpen}
        onClose={() => setThreadsSheetOpen(false)}
        sessions={browseSessions}
        reflectionSourceSessions={sessions}
        sessionsError={sessionsError}
        sessionsLoaded={sessionsLoaded}
        selectedFamiliarName={selectedFamiliarName}
        browseScope={effectiveBrowseScope}
        outOfScopeActiveSession={outOfScopeActiveSession}
        activeFamiliarId={browseScope?.familiarIds !== undefined ? null : activeFamiliarId}
        activeSessionId={railActiveSessionId}
        onOpenSession={(session: SessionRow) => routerRef.current?.openSession(session.id)}
        onDeleteSession={deleteThreadFromRail}
        onSessionsChanged={onSessionsChanged}
        onOpenUrl={onOpenUrl}
        sections={
          <div className="chat-browse-filter__sheet">
            {browseFilter}
            {/* Phones fold the header row away while a conversation is open,
                so the sheet carries its Group button (hidden from 768px). */}
            <span className="chat-threads-sheet__group">
              <button
                type="button"
                className={`chat-scope-group-btn focus-ring${scope === "coven" ? " is-active" : ""}`}
                aria-label="Group chat — broadcast one prompt to a coven of familiars"
                aria-pressed={scope === "coven"}
                title="Group chat — broadcast one prompt to a coven of familiars"
                onClick={() => {
                  setThreadsSheetOpen(false);
                  toggleGroupChat();
                }}
              >
                <Icon name="ph:users-three" width={16} aria-hidden />
              </button>
            </span>
          </div>
        }
      />
    </section>
    </ChatPhoneHeaderControlsContext.Provider>
  );
}
