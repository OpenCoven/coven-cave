"use client";

import { useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type Ref, type RefObject } from "react";
import dynamic from "next/dynamic";
import type { ChatRouterHandle } from "@/components/chat-router";
import { FamiliarAvatar } from "@/components/familiar-avatar";
import { Button } from "@/components/ui/button";
import { Button as CovenButton } from "@opencoven/ui/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { StandardSelect } from "@/components/ui/select";
import { Icon, CAVE_ICON_SIZE } from "@/lib/icon";
import { useAnnouncer } from "@/components/ui/live-region";
import { FocusTrapOwnerHiddenContext } from "@/lib/use-focus-trap";
import {
  eligibleRightChatSessions,
  isCurrentRightChatSessionsScope,
  resolveLatestRightChatSessionId,
  type RightChatSessionsScope,
} from "@/lib/right-chat-session";
import { sessionRailTitle } from "@/lib/session-rail-title";
import { useResolvedFamiliars } from "@/lib/familiar-resolve";
import { usePausablePoll } from "@/lib/use-pausable-poll";
import type { Familiar, SessionRow } from "@/lib/types";
import type { AgentsNewChatRequest } from "@/lib/agents-new-chat";
// The panel-only header rules (#6052): one row, title and overflow menu.
import "@/styles/right-chat-header.css";

const ChatRouter = dynamic(
  () => import("@/components/chat-router").then((module) => module.ChatRouter),
  {
    ssr: false,
    loading: () => <div role="status" aria-label="Loading Chat">Loading Chat…</div>,
  },
);

export type RightChatLaunchRequest = AgentsNewChatRequest & { familiarId: string; nonce: number };

/** What a pop-out carries to the detached Chat window: the familiar the panel
 *  is showing and its selected conversation (null while composing a new one). */
/** `familiarId` is null when the panel has no familiar yet: the Chat window
 *  has its own roster and opens on the one it showed last. */
/** Where a pop-out leaves off: with a familiar, its open chat or null while
 *  composing a new one; with no familiar, nothing to carry. */
export type RightChatPopOutTarget = { familiarId: string | null; sessionId: string | null };

/**
 * Thread selection for a host that renders its own conversation list beside
 * the panel (the detached Chat window). Each call is the same action as the
 * rail's own thread switcher and New chat button, so selection, the router
 * and announcements can never disagree between the two. Safe to call at any
 * time: a request made before the familiar's first resolve is held and
 * becomes that resolve's choice instead of being dropped or overridden.
 */
export type RightChatPanelController = {
  openSession: (sessionId: string) => void;
  newChat: () => void;
};

/**
 * Shared frame for every loading/error/chooser state: a named `<aside>` plus
 * a slim control rail carrying identity and Close. The panel can render inside a
 * focus-trapped mobile modal, so every one of those states — not just the
 * fully resolved chat — must expose a discoverable way out instead of
 * trapping focus with no escape affordance.
 *
 * `open` is truthful accessibility, not a mount gate (cave-rl980 Task 4
 * review): Shell keeps this panel mounted while closed (collapsed/hidden via
 * CSS) so ChatRouter's transcript/stream/scroll/draft survive a close —
 * "Keep the router mounted" per the design doc — but a persistently-mounted,
 * merely visually-collapsed root is otherwise still in the tab order and the
 * accessibility tree, so a sighted mouse user sees nothing while a keyboard
 * or screen-reader user can still Tab into (and activate) hidden Retry/Close/
 * New-chat controls or land on hidden chat content. `aria-hidden` + `inert`
 * together (the same pair `code-terminal-drawer.tsx` uses for its own
 * "hidden rather than unmounted" drawer) make every frame/root truthfully
 * absent from both when `open` is false, while an `open` state stays fully
 * accessible.
 *
 * `FocusTrapOwnerHiddenContext.Provider value={!open}` (cave-rl980 Task 5
 * finding #2) covers the gap `inert` alone leaves open: `inert` is a DOM
 * attribute, so it only reaches DESCENDANTS in the DOM tree — but a child
 * dialog rendered from deep inside `children` (e.g. ChatRouter's transcript
 * opening ChatArtifactViewer's fullscreen view, ChatSpecCard, or
 * ImageCarousel's lightbox) portals to `document.body` directly via
 * `createPortal`, landing as a DOM SIBLING of this `<aside>`, never a
 * descendant — so this element's own `inert` never reaches it. The context
 * still does, because `createPortal` only relocates the DOM node; it never
 * changes REACT ancestry. Every one of those dialogs already calls
 * `useFocusTrap`, which consumes this context automatically, so closing this
 * panel now asks any such still-open child to close too, through the SAME
 * onEscape callback it already wires up for the Escape key — no DOM
 * relocation hack, no new event bus, no changes needed to any of those
 * components themselves.
 */
function RightChatPanelFrame({
  open,
  onClose,
  onPopOut,
  title = "Chat",
  children,
}: {
  open: boolean;
  onClose: () => void;
  /** Offered where the panel is waiting on a familiar choice: the Chat window
   *  needs none, so it must not be gated behind picking one here. */
  onPopOut?: () => void;
  title?: string;
  children: ReactNode;
}) {
  return (
    <aside className="right-chat" aria-label="Chat panel" aria-hidden={!open} inert={!open}>
      <div
        className="right-chat__rail"
        role="toolbar"
        aria-label="Chat panel controls"
        aria-orientation="vertical"
      >
        <span className="right-chat__rail-mark" title={title}>
          <Icon name="ph:chats" width={CAVE_ICON_SIZE.sidePanelAction} aria-hidden />
        </span>
        {onPopOut ? (
          <CovenButton
            type="button"
            variant="ghost"
            size="icon"
            className="right-chat__icon-button"
            aria-label="Open Chat in its own window"
            title="Open in its own window"
            onClick={onPopOut}
          >
            <Icon name="ph:arrow-square-out" width={CAVE_ICON_SIZE.sidePanelAction} aria-hidden />
          </CovenButton>
        ) : null}
        <span className="right-chat__rail-spacer" aria-hidden />
        <CovenButton
          type="button"
          variant="ghost"
          size="icon"
          className="right-chat__icon-button"
          aria-label="Close Chat panel"
          onClick={onClose}
        >
          <Icon name="ph:x" width={CAVE_ICON_SIZE.sidePanelAction} aria-hidden />
        </CovenButton>
      </div>
      <div className="right-chat__body">
        <h2 className="sr-only">{title}</h2>
        <FocusTrapOwnerHiddenContext.Provider value={!open}>{children}</FocusTrapOwnerHiddenContext.Provider>
      </div>
    </aside>
  );
}

type Props = {
  launchRequest?: RightChatLaunchRequest | null;
  onFollowMainChat?: () => void;
  open: boolean;
  familiars: Familiar[];
  activeFamiliar: Familiar | null;
  sessions: SessionRow[];
  sessionsLoaded: boolean;
  sessionsError: boolean;
  /**
   * Applied-session-scope contract (cave-rl980 Task 4 review): the familiar
   * id the CALLER currently guarantees `sessions` reflects. Workspace's own
   * session list is fetched scoped to a single active familiar and refetches
   * asynchronously on every familiar switch (see `loadSessions` in
   * workspace.tsx), so `sessions` can still hold the OUTGOING familiar's rows
   * for a render or more after `activeFamiliar` itself has already flipped —
   * resolving eagerly against it would risk opening a blank compose for a
   * familiar that actually has chats, or the reverse. Omit this prop (or
   * pass `undefined`) until Workspace tracks and supplies its own applied
   * scope (Task 7 wires it): `sessions` is then trusted as already current,
   * preserving this contract exactly for every caller that hasn't adopted
   * it yet. See `isCurrentRightChatSessionsScope` in right-chat-session.ts.
   */
  sessionsScopeFamiliarId?: RightChatSessionsScope;
  /** Main Chat lists every familiar; the panel needs a roster for its own familiar. */
  workspaceSessionListIsAggregate?: boolean;
  familiarsLoaded: boolean;
  familiarsError: string | null;
  daemonRunning: boolean;
  onClose: () => void;
  onSetActiveFamiliar: (id: string | null) => void;
  onRetryFamiliars: () => void;
  onRetrySessions: () => void;
  onSessionStarted: () => void;
  onSessionsChanged: () => void;
  onSessionsDeleted: (sessionIds: readonly string[]) => void;
  onSlashFromChat: (command: string, args: string) => boolean;
  onOpenOnboarding: () => void;
  onOpenTask: (cardId: string) => void;
  onOpenUrl: (url: string) => void;
  onOpenPreview?: (url: string) => void;
  /**
   * Pop the panel out into the detached Chat window. Supplied only where a
   * second window can exist (desktop); omitted, the rail shows no control.
   */
  onPopOut?: (target: RightChatPopOutTarget) => void;
  /**
   * Conversation to open on this familiar's first resolve instead of its
   * latest, when it is still eligible — how a pop-out lands on the thread the
   * panel was showing. Read once at mount; a familiar change discards it.
   */
  initialSessionId?: string | null;
  /**
   * Open a new chat on this familiar's first resolve instead of its latest:
   * a pop-out that left off composing one. Read once at mount, like
   * `initialSessionId`, and wins over it.
   */
  startWithNewChat?: boolean;
  /** Reports the selected conversation; null while composing a new chat. */
  onSelectedSessionChange?: (sessionId: string | null) => void;
  /** See {@link RightChatPanelController}. */
  controllerRef?: Ref<RightChatPanelController>;
  /**
   * Namespace for per-familiar composer drafts. The detached Chat window
   * passes its own so a draft typed there never overwrites the panel's.
   */
  composerDraftKeyPrefix?: string;
};

/** Per-familiar draft namespace of the in-app panel. The detached window
 *  reads it once, to carry a popped-out draft across. */
export const RIGHT_CHAT_DRAFT_KEY_PREFIX = "cave:right-chat-composer-draft:v1:";

/**
 * Persistent, focused wrapper around the shared ChatRouter for the global
 * right Chat panel. Owns *only* which session the auxiliary router shows —
 * transcript, streaming, composer, attachments, send, citations, and tool
 * rendering all remain ChatRouter/ChatView's responsibility. Never forks that
 * logic; never restores generic companion-rail concepts such as a variant
 * "kind" enum, multiple tab surfaces, or a bare arbitrary-content slot.
 */
export function RightChatPanel(props: Props) {
  const consumedLaunchRef = useRef<number | null>(null);
  const [hasOpened, setHasOpened] = useState(props.open);
  useEffect(() => {
    if (props.open) setHasOpened(true);
  }, [props.open]);
  const launch = props.launchRequest;
  const workspaceFamiliarId = props.workspaceSessionListIsAggregate ? props.activeFamiliar?.id : null;
  const familiarId = launch?.familiarId ?? workspaceFamiliarId ?? null;
  const [roster, setRoster] = useState<{
    familiarId: string | null; sessions: SessionRow[]; loaded: boolean; error: boolean;
  }>({ familiarId: null, sessions: [], loaded: false, error: false });
  const requestGeneration = useRef(0);
  const listInFlightRef = useRef<{ familiarId: string; generation: number; promise: Promise<void> } | null>(null);
  // Last accepted payload per familiar, replayed on a 304 (#5594), the same
  // conditional read the workspace poll uses (#5579).
  const lastListRef = useRef<{ familiarId: string; etag: string; json: { ok?: boolean; sessions?: unknown } } | null>(null);
  const refresh = useCallback((options?: { fresh?: boolean }) => {
    if (!familiarId) return Promise.resolve();
    const pending = listInFlightRef.current;
    if (!options?.fresh && pending?.familiarId === familiarId && pending.generation === requestGeneration.current) return pending.promise;
    const generation = ++requestGeneration.current;
    const promise = (async () => {
      try {
        const params = new URLSearchParams({ familiarId, classifyFamiliarWorkspace: "1" });
        const cached = lastListRef.current?.familiarId === familiarId ? lastListRef.current : null;
        const response = await fetch(`/api/sessions/list?${params}`, {
          cache: "no-store",
          // Bounded, so a stalled request can't hold the serialized poll.
          signal: AbortSignal.timeout(15_000),
          ...(cached ? { headers: { "If-None-Match": cached.etag } } : {}),
        });
        let json;
        if (response.status === 304 && cached) {
          json = cached.json;
        } else {
          json = await response.json();
          const etag = response.headers?.get?.("ETag");
          if (generation === requestGeneration.current && response.ok && json?.ok && etag) lastListRef.current = { familiarId, etag, json };
        }
        if (!(response.ok || response.status === 304) || !json.ok || !Array.isArray(json.sessions)) throw new Error("Couldn't load chats");
        if (generation !== requestGeneration.current) return;
        setRoster({ familiarId, sessions: json.sessions, loaded: true, error: false });
      } catch {
        if (generation !== requestGeneration.current) return;
        setRoster((previous) => ({
          familiarId,
          sessions: previous.familiarId === familiarId ? previous.sessions : [],
          loaded: true,
          error: true,
        }));
      }
    })().finally(() => {
      if (listInFlightRef.current?.generation === generation) listInFlightRef.current = null;
    });
    listInFlightRef.current = { familiarId, generation, promise };
    return promise;
  }, [familiarId]);
  useEffect(() => {
    if (!familiarId || !props.open) return;
    void refresh();
    return () => {
      requestGeneration.current += 1;
    };
  }, [familiarId, props.open, refresh]);
  // Serialized (#5594): a slow response no longer lets polls pile up behind it.
  usePausablePoll(refresh, 4_000, { enabled: Boolean(familiarId && props.open), serialize: true });

  // A fix's actor is independent of the main surface's familiar filter. In
  // particular ChatRouter.newChat calls onSetActiveFamiliar synchronously;
  // forwarding that callback here would replace an already-open main chat.
  if (!familiarId) return <RightChatPanelContent {...props} hasOpened={hasOpened} consumedLaunchRef={consumedLaunchRef} />;
  const panelFamiliar = props.familiars.find((familiar) => familiar.id === familiarId) ?? null;
  if (props.familiarsLoaded && !props.familiarsError && !panelFamiliar) {
    return (
      <RightChatPanelFrame open={props.open} onClose={props.onClose}>
        <ErrorState compact headline="Familiar is unavailable" subtitle="Close the panel and choose an available familiar to try again." />
      </RightChatPanelFrame>
    );
  }
  const scoped = roster.familiarId === familiarId;
  return (
    <RightChatPanelContent
      {...props}
      hasOpened={hasOpened}
      consumedLaunchRef={consumedLaunchRef}
      activeFamiliar={panelFamiliar}
      sessions={scoped ? roster.sessions : []}
      sessionsLoaded={scoped && roster.loaded}
      sessionsError={scoped && roster.error}
      sessionsScopeFamiliarId={familiarId}
      onSetActiveFamiliar={launch ? () => {} : props.onSetActiveFamiliar}
      onRetrySessions={() => void refresh()}
      onSessionStarted={() => { void refresh({ fresh: true }); props.onSessionStarted(); }}
      onSessionsChanged={() => { void refresh({ fresh: true }); props.onSessionsChanged(); }}
      onSessionsDeleted={(ids) => {
        setRoster((previous) => ({ ...previous, sessions: previous.sessions.filter((row) => !ids.includes(row.id)) }));
        props.onSessionsDeleted(ids);
        lastListRef.current = null;
        void refresh({ fresh: true });
      }}
    />
  );
}

function RightChatPanelContent(props: Props & { hasOpened: boolean; consumedLaunchRef: RefObject<number | null> }) {
  const {
    open,
    familiars,
    activeFamiliar,
    sessions,
    sessionsLoaded,
    sessionsError,
    sessionsScopeFamiliarId,
    familiarsLoaded,
    familiarsError,
    daemonRunning,
  } = props;
  const routerRef = useRef<ChatRouterHandle | null>(null);
  const [routerReady, setRouterReady] = useState(false);
  const handleRouterRef = useCallback((handle: ChatRouterHandle | null) => {
    routerRef.current = handle;
    setRouterReady(handle !== null);
  }, []);
  const { consumedLaunchRef } = props;
  // Tracks which familiar's latest session has actually been RESOLVED (an
  // imperative openSession/newChat call issued and selectedSessionId set to
  // match), so a same-familiar close/reopen never clobbers a manual thread
  // selection — only an actual familiar change re-resolves. Only ever set to
  // a familiar id by an actual resolve, which only happens while `open`
  // (cave-rl980 Task 4 spec review: first-open semantics require resolving
  // against whichever session is newest at the moment the panel actually
  // becomes visible, never one resolved earlier while hidden). Invalidated
  // back to null — regardless of `open` — the instant trackedFamiliarIdRef
  // below detects a transition, so a closed familiar change still forces a
  // fresh resolve once the panel actually reopens.
  const resolvedFamiliarRef = useRef<string | null>(null);
  // The familiar id this panel is currently tracking, updated on EVERY
  // activeFamiliar change regardless of `open` or whether a resolve actually
  // happened — its only job is detecting that a transition occurred at all,
  // even a closed A -> B -> A round trip that lands back on a familiar id
  // resolvedFamiliarRef would otherwise still (wrongly) appear to agree
  // with, since resolvedFamiliarRef itself is never touched while closed.
  // Whenever this disagrees with the incoming activeFamiliar.id, the
  // resolution effect below invalidates resolvedFamiliarRef and the current
  // selection — regardless of `open` — so the closed round trip is still
  // detected the instant the panel reopens (cave-rl980 Task 4 spec review).
  const trackedFamiliarIdRef = useRef<string | null>(null);
  // Session ids we've actually observed appear in the eligible roster at
  // least once. A freshly promoted session (null → id, reported the instant
  // ChatRouter starts a chat from a blank compose) can arrive here before the
  // `sessions` roster prop has been refetched to include it. Without this,
  // the reconcile branch below would immediately mistake "not yet in the
  // roster" for "removed from the roster" and stomp the brand-new session
  // with a replacement. Gating reconciliation on prior observation fixes
  // that promotion race with no timing/delay hack — it also lets the *same*
  // branch correctly reconcile a genuine later removal (archive/delete) of a
  // session it did previously observe. Committed from an effect below, never
  // inline during render (cave-rl980 Task 4 review): a render React abandons
  // before commit must never leave a mark here.
  const observedSessionIdsRef = useRef<Set<string>>(new Set());
  // Armed the instant handleSessionRemoved below runs, consumed (read, then
  // reset) by the very next handleActiveSessionChange report of any kind.
  // handleSessionRemoved is ChatView's own narrow, purpose-built removal
  // signal (see its `onSessionRemoved` doc in chat-view.tsx) — fired only for
  // a confirmed archive/delete/discard of the exact session this panel is
  // showing, and always immediately followed, synchronously in the same
  // tick, by the null that navigates away (onBack, or onVoiceSessionDiscarded
  // for a discarded pre-session). Deliberately NOT armed by the generic
  // onSessionsChanged/onSessionsDeleted refresh callbacks: those also fire
  // for refreshes that have nothing to do with THIS session's removal (a
  // canonical-session reconcile after a stream settles, a *different*
  // thread auto-archiving on reflection, a Board handoff refresh, …), so
  // treating their firing as a removal signal would misclassify an ordinary
  // "Back to sessions" that merely happens to land after one of those
  // unrelated refreshes (cave-rl980 Task 4 review).
  const pendingRemovalRef = useRef(false);
  // Synchronously mirrors the current selection — this panel's active
  // familiar id and selected session id — the instant either commits (see
  // the layout effect below, deliberately unguarded by familiarsError/
  // sessionsError/open so it never lags behind the actual render). Read by
  // handleSessionRemoved below INSTEAD OF the selectedSessionId/activeFamiliar
  // closed over at that particular function instance's own creation render.
  // archiveChat/deleteChat/setChatArchived/discardVoiceSessionIfEmpty are all
  // async: the specific onSessionRemoved callback ChatView's in-flight
  // request actually invokes is whichever one was current when THAT request
  // began, frozen at whatever selectedSessionId/activeFamiliar existed then —
  // and stays frozen even after the user switches to a different thread or
  // familiar while the request is still in flight. Comparing against this
  // ref instead means the check always sees the LATEST truth, regardless of
  // how stale the invoked closure is (cave-rl980 Task 4 final review).
  const currentSelectionRef = useRef<{ familiarId: string | null; sessionId: string | null }>({
    familiarId: null,
    sessionId: null,
  });
  const [selectedSessionId, setSelectedSessionId] = useState<string | null>(null);
  const resolvedFamiliars = useResolvedFamiliars(familiars);
  const resolvedActiveFamiliar =
    resolvedFamiliars.find((familiar) => familiar.id === activeFamiliar?.id) ?? null;
  const eligibleSessions = useMemo(
    () => eligibleRightChatSessions(sessions, activeFamiliar?.id ?? null),
    [activeFamiliar?.id, sessions],
  );
  // True once this exact familiar's router has actually resolved/mounted —
  // independent of any *current* familiarsError/sessionsError. Lets a
  // transient roster refresh failure surface loading/error UI without
  // unmounting the already-live ChatRouter (transcript/stream/scroll), and
  // (via the gate on the first-resolution effect below) keeps a null,
  // not-yet-mounted router from ever being marked resolved.
  const hasResolvedRouter = activeFamiliar !== null && resolvedFamiliarRef.current === activeFamiliar.id;
  // True once `sessions` is confirmed to correspond to the active familiar
  // (cave-rl980 Task 4 review — see isCurrentRightChatSessionsScope's doc in
  // right-chat-session.ts). Always true while the caller hasn't adopted the
  // applied-scope contract yet (sessionsScopeFamiliarId left undefined),
  // preserving today's behavior exactly until Workspace wires it (Task 7).
  const sessionsScopeCurrent =
    activeFamiliar === null ||
    isCurrentRightChatSessionsScope(sessionsScopeFamiliarId, activeFamiliar.id);
  const { announce } = useAnnouncer();
  // A thread asked for before this familiar has resolved: a pop-out's target
  // (seeded from `initialSessionId`) or an early controller call. The first
  // resolve below consumes it in place of "latest", so an early request is
  // neither dropped nor overwritten a moment later.
  const pendingThreadRef = useRef<{ kind: "session"; id: string } | { kind: "new" } | null>(
    props.startWithNewChat
      ? { kind: "new" }
      : props.initialSessionId
        ? { kind: "session", id: props.initialSessionId }
        : null,
  );

  // The rail's thread switcher, its New chat button and the controller a
  // host list drives all go through these two, so they cannot drift apart.
  const startNewChat = () => {
    if (!activeFamiliar) return;
    if (resolvedFamiliarRef.current !== activeFamiliar.id) {
      pendingThreadRef.current = { kind: "new" };
      return;
    }
    routerRef.current?.newChat(undefined, undefined, activeFamiliar.id);
    setSelectedSessionId(null);
    announce(`New chat with ${activeFamiliar.display_name}`);
  };
  const selectSession = (nextId: string) => {
    if (!activeFamiliar) return;
    if (resolvedFamiliarRef.current !== activeFamiliar.id) {
      pendingThreadRef.current = { kind: "session", id: nextId };
      return;
    }
    routerRef.current?.openSession(nextId);
    setSelectedSessionId(nextId);
    const nextSession = eligibleSessions.find((session) => session.id === nextId);
    announce(`${nextSession ? sessionRailTitle(nextSession) : "Chat"} opened`);
  };
  useImperativeHandle(props.controllerRef, () => ({ openSession: selectSession, newChat: startNewChat }));

  const { onSelectedSessionChange } = props;
  useEffect(() => {
    onSelectedSessionChange?.(selectedSessionId);
  }, [onSelectedSessionChange, selectedSessionId]);

  // Commits currentSelectionRef the instant either half changes — a plain
  // useLayoutEffect with no early-return guard, unlike the big resolution
  // effect below, so it can never lag behind the actual rendered selection
  // during a familiarsError/sessionsError/closed state.
  useLayoutEffect(() => {
    currentSelectionRef.current = { familiarId: activeFamiliar?.id ?? null, sessionId: selectedSessionId };
  }, [activeFamiliar, selectedSessionId]);

  // Fold the current eligible roster into the observed-ids record after
  // commit, not inline during render (cave-rl980 Task 4 review): an id only
  // ever needs to be *in* this set once its owning render has actually
  // landed, since the reconcile effects below only ever consult it for an id
  // that is absent from the *current* eligibleSessions — which, if it was
  // ever eligible, was necessarily recorded by an earlier, already-committed
  // render's copy of this same effect.
  useEffect(() => {
    for (const session of eligibleSessions) observedSessionIdsRef.current.add(session.id);
  }, [eligibleSessions]);

  // ChatRouter reports a null active session in two shapes that read
  // identically from here (both simply become `activeSessionId: null`): an
  // ordinary "list" transition (the ChatHistoryNotice "Back to sessions"
  // affordance after a transcript load failure — the session itself is still
  // fully eligible; only its transcript failed to fetch) and a genuine
  // removal (archive/delete's onBack, or a discarded empty voice
  // pre-session's onVoiceSessionDiscarded). The first must clear the stale
  // selection immediately. The second must retain it long enough for the
  // roster itself to confirm the removal (the same-familiar reconcile branch
  // below replaces it once `sessions` actually drops it) instead of flashing
  // "New chat" the instant this fires, ahead of the roster actually catching
  // up — UNLESS the removed session was never observed in the eligible
  // roster at all (a promoted/voice session discarded before the roster ever
  // caught up to it), in which case there is no future "roster confirms
  // removal" transition to wait for, so a replacement is resolved
  // immediately instead (cave-rl980 Task 4 spec review).
  //
  // pendingRemovalRef — armed only by handleSessionRemoved, below, for the
  // exact session it names — distinguishes the two. Explicit New chat
  // actions (the button, the thread switcher, and both resolution branches
  // below) bypass this handler entirely — they already call
  // setSelectedSessionId(null) directly at the moment they act.
  const handleActiveSessionChange = (sessionId: string | null) => {
    const removalConfirmed = pendingRemovalRef.current;
    pendingRemovalRef.current = false;
    if (sessionId !== null) {
      setSelectedSessionId(sessionId);
      return;
    }
    const removedId = currentSelectionRef.current.sessionId;
    if (removalConfirmed && removedId !== null) {
      if (observedSessionIdsRef.current.has(removedId)) {
        // Previously observed eligible: retain the stale selection until the
        // roster itself confirms the removal — there IS a real future
        // transition to wait for here.
        return;
      }
      // Confirmed removed by ChatView's own onSessionRemoved signal, but
      // NEVER observed in the eligible roster: there is no future "roster
      // confirms removal" transition to wait for (it was never eligible to
      // begin with), so resolve a replacement immediately instead of leaving
      // the panel stuck on a ghost session forever. Excludes the removed id
      // explicitly in case a stale `sessions` snapshot still lists it.
      if (activeFamiliar) {
        const replacement = resolveLatestRightChatSessionId(
          sessions.filter((session) => session.id !== removedId),
          activeFamiliar.id,
        );
        if (replacement) routerRef.current?.openSession(replacement);
        else routerRef.current?.newChat(undefined, undefined, activeFamiliar.id);
        setSelectedSessionId(replacement);
        return;
      }
    }
    setSelectedSessionId(null);
  };

  // Arms pendingRemovalRef whenever the removed session is STILL the one
  // this panel currently has selected, for the same familiar. Sourced from
  // ChatView's own onSessionRemoved (see its doc), fired only at the exact
  // archive/delete/discard call sites, never inferred from
  // onSessionsChanged/onSessionsDeleted — those are forwarded to ChatRouter
  // entirely unwrapped below, preserving their existing behavior for every
  // other consumer instead of intercepting every call to guess at removal.
  //
  // Deliberately NOT gated on observedSessionIdsRef (cave-rl980 Task 4 spec
  // review): onSessionRemoved is authoritative on its own — ChatView only
  // ever fires it for a CONFIRMED archive/delete/discard of the exact
  // session named, so a session promoted and removed before the `sessions`
  // roster prop ever caught up to include it is just as real a removal as
  // one the roster had already shown. handleActiveSessionChange above is
  // what decides HOW to react to that confirmation (retain-and-wait vs.
  // resolve-immediately) based on whether the id was ever observed; the
  // observed gate still protects the DIFFERENT, unsignaled case there — an
  // ordinary roster refresh where an id merely hasn't appeared yet (a
  // promotion race with no removal signal at all).
  //
  // Deliberately reads currentSelectionRef, NOT the selectedSessionId/
  // activeFamiliar closed over by this exact function instance: this
  // specific handleSessionRemoved is whichever one ChatView's async
  // archive/delete/discard request captured when IT began, and by the time
  // that request settles the user may have already switched to a different
  // thread or familiar. Comparing the removed id against a frozen selection
  // from before the switch would incorrectly arm retention for a session
  // nobody is looking at anymore; the ref always reflects the CURRENT truth
  // instead (cave-rl980 Task 4 final review). A single sessionId comparison
  // against the ref already covers "for the same familiar" too — a session
  // id is only ever the panel's selectedSessionId while its owning familiar
  // is active (see the activeFamiliar-cleared effect above and the
  // resolution effect below, which never carries a selection across a
  // familiar change), so currentSelectionRef.sessionId can equal
  // removedSessionId only when currentSelectionRef.familiarId is the
  // familiar that removal actually happened under.
  const handleSessionRemoved = (removedSessionId: string) => {
    const current = currentSelectionRef.current;
    if (current.sessionId !== removedSessionId) return;
    pendingRemovalRef.current = true;
  };

  useEffect(() => {
    if (activeFamiliar) return;
    resolvedFamiliarRef.current = null;
    pendingRemovalRef.current = false;
    setSelectedSessionId(null);
  }, [activeFamiliar]);

  // Resolves the active familiar's latest eligible session (or starts a
  // familiar-bound blank compose) on first open and on every subsequent
  // familiar change, and reconciles the selection when it stops being
  // eligible for the SAME familiar (archived/deleted). One `useLayoutEffect`
  // handling both, not two separate effects (cave-rl980 Task 4 review — see
  // the reasons below):
  //
  // 1. Familiar-identity tracking/invalidation happens FIRST, unconditional
  //    on familiars/sessions readiness or errors (cave-rl980 Task 4 review):
  //    a closed A -> B -> A round trip must still be detected as a real
  //    transition even while a roster error is active throughout, or
  //    trackedFamiliarIdRef would never advance past the ORIGINAL A, and the
  //    later return to A would be mistaken for "nothing changed" — silently
  //    retaining A's stale resolution once the error clears and the panel
  //    reopens, instead of forcing the fresh resolve a real transition
  //    requires. Every familiar-identity TRANSITION is tracked via
  //    trackedFamiliarIdRef regardless of `open` too — ChatRouter/ChatView
  //    stay mounted underneath as a persistent controller, per the design
  //    doc, so a familiar change must be noticed even while hidden. But the
  //    actual RESOLVE — the imperative openSession/newChat call, and setting
  //    selectedSessionId — remains a separate, readiness/scope/`open`-gated
  //    step below: first-open semantics require resolving against whichever
  //    session is newest at the moment the panel actually becomes visible,
  //    never one resolved earlier while hidden or against stale data. So a
  //    closed, erroring, or not-yet-scoped transition invalidates ownership
  //    here but issues no router call at all; this same effect performs the
  //    real resolve once every gate clears, since each gate is itself a
  //    dependency below. A same-familiar close/reopen (no transition at all)
  //    never invalidates anything, so it preserves a manual thread selection
  //    exactly as before.
  // 2. The resolve/reconcile itself additionally requires `sessions` to be
  //    CONFIRMED to reflect this exact familiar (cave-rl980 Task 4 review):
  //    Workspace's own session list is fetched scoped to a single active
  //    familiar and refetches asynchronously on every switch, so `sessions`
  //    can still hold the OUTGOING familiar's rows for a render or more
  //    after `activeFamiliar` itself has already changed. Resolving against
  //    it regardless would risk opening a blank compose for a familiar that
  //    actually has chats, or the reverse. See sessionsScopeCurrent (derived
  //    above via isCurrentRightChatSessionsScope in right-chat-session.ts) —
  //    omitting sessionsScopeFamiliarId (Task 7 has not wired Workspace's own
  //    scope yet) always reports current, so this gate is a no-op until then.
  // 3. A familiar change must issue EXACTLY ONE imperative openSession/
  //    newChat call while open. Splitting this into two effects (one keyed
  //    on the familiar changing, a second reconciling an ineligible
  //    selection) races them: on the very render the familiar changes, a
  //    second, separate effect would still see the OUTGOING familiar's stale
  //    `selectedSessionId` — never eligible for the new familiar's
  //    `eligibleSessions`, and (having been observed under the old familiar)
  //    passing the observed-gate too — so it would ALSO reconcile, firing a
  //    second, redundant action. Handling "familiar changed" first and
  //    returning keeps that stale selection from ever reaching the
  //    eligibility check below; only a same-familiar removal reaches it.
  //    `useLayoutEffect`, not `useEffect`, so this also wins the ordering
  //    race against ChatRouter's own internal familiar-switch effect (a
  //    passive effect): every layout effect across the tree commits before
  //    any passive effect runs, so by the time ChatRouter's own effect sees
  //    the new familiar, the view it reads back is already the one this
  //    effect just set — its own transition becomes a same-value no-op
  //    instead of a second, independently guessed one.
  useLayoutEffect(() => {
    if (!activeFamiliar) return;

    if (trackedFamiliarIdRef.current !== activeFamiliar.id) {
      // A request held for the outgoing familiar must not pick the incoming
      // one's thread. The very first occupancy keeps its seeded request.
      if (trackedFamiliarIdRef.current !== null) pendingThreadRef.current = null;
      // A transition just occurred — possibly back to a familiar visited
      // earlier in the same closed stretch (closed A -> B -> A), or one that
      // happened entirely while familiars/sessions were erroring — so
      // whatever resolution/selection ownership was previously recorded
      // belongs to a different occupancy and must never be trusted for this
      // one, regardless of `open`, readiness, errors, or scope.
      trackedFamiliarIdRef.current = activeFamiliar.id;
      resolvedFamiliarRef.current = null;
      pendingRemovalRef.current = false;
      setSelectedSessionId(null);
    }

    if (!familiarsLoaded || familiarsError || !sessionsLoaded || sessionsError || !routerReady) return;
    if (!sessionsScopeCurrent) return;

    const launch = props.launchRequest;
    if (launch && consumedLaunchRef.current !== launch.nonce) {
      if (!open || !routerRef.current || launch.familiarId !== activeFamiliar.id) return;
      consumedLaunchRef.current = launch.nonce;
      resolvedFamiliarRef.current = activeFamiliar.id;
      pendingRemovalRef.current = false;
      routerRef.current.newChat(
        launch.projectRoot ?? undefined,
        launch.initialPrompt ?? undefined,
        launch.familiarId,
        launch.origin,
        launch.initialControls ?? undefined,
      );
      setSelectedSessionId(null);
      announce(`New chat with ${activeFamiliar.display_name} opened in the Chat panel`);
      return;
    }

    if (resolvedFamiliarRef.current !== activeFamiliar.id) {
      // First open, or a genuine familiar change: needs a fresh resolve.
      // Never touch the router or the selection while the panel is closed
      // (cave-rl980 Task 4 spec review) — leave ownership unresolved and let
      // this same effect resolve it, against live sessions data, the moment
      // `open` flips true.
      if (!open) return;
      resolvedFamiliarRef.current = activeFamiliar.id;
      // Honor a held request once: a named thread only while it is still one
      // of this familiar's visible chats, otherwise the latest as usual.
      const pending = pendingThreadRef.current;
      pendingThreadRef.current = null;
      const requestedId =
        pending?.kind === "session" && eligibleSessions.some((session) => session.id === pending.id)
          ? pending.id
          : null;
      const latestId =
        pending?.kind === "new"
          ? null
          : requestedId ?? resolveLatestRightChatSessionId(sessions, activeFamiliar.id);
      if (latestId) routerRef.current?.openSession(latestId);
      else routerRef.current?.newChat(undefined, undefined, activeFamiliar.id);
      setSelectedSessionId(latestId);
      announce(
        latestId
          ? `${activeFamiliar.display_name} chat opened`
          : `New chat with ${activeFamiliar.display_name}`,
      );
      return;
    }
    // Same, already-resolved familiar: only reconcile if the selected
    // session stopped being eligible (deleted, archived, or otherwise
    // dropped from the visible list) — and only an id previously observed in
    // the eligible roster (see observedSessionIdsRef above), so a
    // just-promoted session the roster hasn't caught up to yet is never
    // mistaken for one that was removed. Never falls back to another
    // familiar.
    if (!selectedSessionId) return;
    if (eligibleSessions.some((session) => session.id === selectedSessionId)) return;
    if (!observedSessionIdsRef.current.has(selectedSessionId)) return;
    const replacement = resolveLatestRightChatSessionId(sessions, activeFamiliar.id);
    if (replacement) routerRef.current?.openSession(replacement);
    else routerRef.current?.newChat(undefined, undefined, activeFamiliar.id);
    setSelectedSessionId(replacement);
  }, [activeFamiliar, announce, consumedLaunchRef, eligibleSessions, familiarsError, familiarsLoaded, open, routerReady, selectedSessionId, sessions, sessionsError, sessionsLoaded, sessionsScopeCurrent, props.launchRequest]);

  // Blocks rendering — including ChatRouter's own mount — while the active
  // familiar's sessions scope hasn't been confirmed yet, for a familiar that
  // has never resolved before (cave-rl980 Task 4 review). Merely skipping
  // RightChatPanel's own resolve effect above is not enough on its own:
  // ChatRouter/ChatView already flip to a fresh, familiar-bound blank
  // compose the instant their own `familiar` prop changes (their own
  // internal familiar-switch effect), independent of whether this component
  // ever calls openSession/newChat. Keeping ChatRouter unmounted until scope
  // is confirmed — the same treatment as the plain loading gate below —
  // means it never even sees the new familiar until the effect above is
  // ready to resolve it in the very same commit, so no early blank or
  // stale-familiar flash is ever rendered. hasResolvedRouter still protects
  // a LATER, transient scope hiccup for an already-showing familiar exactly
  // like familiarsError/sessionsError below.
  //
  // An unconfirmed scope stops blocking the instant `sessionsError` is true
  // (cave-rl980 Task 4 review, final finding): the caller's fetch for the
  // scope this exact familiar needs has already failed outright — there is
  // no future "scope applies" transition left to wait quietly for, only a
  // real failure to report — so falling through here lets the sessionsError
  // branch below render the explicit "Couldn't load chats" ErrorState with
  // Retry instead of an indefinite spinner nothing will ever clear. A scope
  // that is merely still pending (no error yet) is untouched by this and
  // keeps rendering Loading exactly as before — first-resolution safety
  // never resolves against a roster that hasn't actually confirmed it
  // belongs to this familiar.
  if (
    !familiarsLoaded ||
    !sessionsLoaded ||
    (activeFamiliar !== null && !sessionsScopeCurrent && !hasResolvedRouter && !sessionsError)
  ) {
    return (
      <RightChatPanelFrame onClose={props.onClose} open={open}>
        <div className="right-chat__loading" role="status">
          Loading Chat…
        </div>
      </RightChatPanelFrame>
    );
  }

  // Only blocks on a familiars-roster failure the first time this familiar's
  // router hasn't resolved yet — once resolved, hasResolvedRouter keeps the
  // mounted ChatRouter (and its transcript/stream/scroll) on screen through a
  // later transient failure instead of unmounting it into this ErrorState.
  if (familiarsError && !hasResolvedRouter) {
    return (
      <RightChatPanelFrame onClose={props.onClose} open={open}>
        <ErrorState
          compact
          headline="Couldn't load familiars"
          subtitle={familiarsError}
          actions={<Button onClick={props.onRetryFamiliars}>Retry</Button>}
        />
      </RightChatPanelFrame>
    );
  }

  if (!activeFamiliar) {
    const popOut = props.onPopOut;
    return (
      <RightChatPanelFrame
        onClose={props.onClose}
        open={open}
        onPopOut={popOut ? () => popOut({ familiarId: null, sessionId: null }) : undefined}
      >
        <EmptyState
          compact
          icon="ph:users-three"
          headline="Choose a familiar"
          subtitle="The Chat panel won't choose one for you."
          actions={
            <div className="right-chat__familiar-grid">
              {resolvedFamiliars.map((familiar) => (
                <Button
                  key={familiar.id}
                  variant="secondary"
                  onClick={() => props.onSetActiveFamiliar(familiar.id)}
                >
                  {familiar.display_name}
                </Button>
              ))}
            </div>
          }
        />
      </RightChatPanelFrame>
    );
  }

  // Same transient-vs-mounted distinction as familiarsError above. Also the
  // fallback for the stale-scope-plus-fetch-failure case carved out of the
  // loading gate above: it reaches here unconditional on sessionsScopeCurrent.
  if (sessionsError && !hasResolvedRouter) {
    return (
      <RightChatPanelFrame onClose={props.onClose} open={open}>
        <ErrorState
          compact
          headline="Couldn't load chats"
          subtitle="Your conversations are still safe."
          actions={<Button onClick={props.onRetrySessions}>Retry</Button>}
        />
      </RightChatPanelFrame>
    );
  }

  const title =
    eligibleSessions.find((session) => session.id === selectedSessionId)?.title ?? "New chat";
  // A background session refresh must not interrupt an already mounted chat.
  // First-load failures retain the recovery state above.
  const transientErrorHeadline = familiarsError ? "Couldn't refresh familiars" : null;

  return (
    <aside
      className="right-chat"
      aria-label="Chat panel"
      // Truthful accessibility for the persistently-mounted root, same
      // rationale as RightChatPanelFrame's own doc above: closed means out of
      // both the tab order and the accessibility tree, never merely
      // invisible; open stays fully accessible.
      aria-hidden={!open}
      inert={!open}
      data-session-id={selectedSessionId ?? "new"}
    >
      <div
        className="right-chat__rail"
        role="toolbar"
        aria-label="Chat panel controls"
        aria-orientation="vertical"
      >
        <span
          className="right-chat__rail-mark"
          title={`${activeFamiliar.display_name} · ${title}`}
        >
          {resolvedActiveFamiliar ? <FamiliarAvatar familiar={resolvedActiveFamiliar} size="sm" /> : null}
        </span>
        <StandardSelect
          className="right-chat__thread-switcher"
          label={`Switch Chat panel thread, current: ${title}`}
          title={title}
          value={selectedSessionId ?? "__new__"}
          showCaret={false}
          renderValue={() => (
            <Icon name="ph:chat-circle-dots" width={CAVE_ICON_SIZE.sidePanelAction} aria-hidden />
          )}
          disabled={!routerReady}
          onChange={(nextId) => {
            if (nextId === "__new__") startNewChat();
            else selectSession(nextId);
          }}
          options={[
            { value: "__new__", label: "New chat" },
            ...eligibleSessions.map((session) => ({
              value: session.id,
              label: sessionRailTitle(session),
            })),
          ]}
        />
        <CovenButton
          type="button"
          variant="ghost"
          size="icon"
          className="right-chat__icon-button"
          aria-label="New Chat panel chat"
          disabled={!routerReady}
          onClick={startNewChat}
        >
          <Icon name="ph:plus" width={CAVE_ICON_SIZE.sidePanelAction} aria-hidden />
        </CovenButton>
        {props.onPopOut ? (
          <CovenButton
            type="button"
            variant="ghost"
            size="icon"
            className="right-chat__icon-button"
            aria-label="Open Chat in its own window"
            title="Open in its own window"
            onClick={() => props.onPopOut?.({ familiarId: activeFamiliar.id, sessionId: selectedSessionId })}
          >
            <Icon name="ph:arrow-square-out" width={CAVE_ICON_SIZE.sidePanelAction} aria-hidden />
          </CovenButton>
        ) : null}
        {props.launchRequest && props.onFollowMainChat ? (
          <CovenButton
            type="button"
            variant="ghost"
            size="icon"
            className="right-chat__icon-button"
            aria-label="Follow main chat"
            title="Follow main chat"
            onClick={() => { props.onFollowMainChat?.(); announce("Chat panel follows the main familiar"); }}
          >
            <Icon name="ph:arrow-left" width={CAVE_ICON_SIZE.sidePanelAction} aria-hidden />
          </CovenButton>
        ) : null}
        <span className="right-chat__rail-spacer" aria-hidden />
        <CovenButton
          type="button"
          variant="ghost"
          size="icon"
          className="right-chat__icon-button"
          aria-label="Close Chat panel"
          onClick={props.onClose}
        >
          <Icon name="ph:x" width={CAVE_ICON_SIZE.sidePanelAction} aria-hidden />
        </CovenButton>
      </div>
      {/*
        FocusTrapOwnerHiddenContext.Provider value={!open} (cave-rl980 Task 5
        finding #2) — see RightChatPanelFrame's doc comment above for the
        full rationale. This is the branch that actually mounts ChatRouter,
        so it's the one that matters most: a still-open ChatArtifactViewer
        fullscreen view, ChatSpecCard, or ImageCarousel lightbox opened from
        the transcript below is asked to close the instant this panel
        becomes hidden/inert, through its own existing onEscape callback.
      */}
      <div className="right-chat__body">
        <FocusTrapOwnerHiddenContext.Provider value={!open}>
          {transientErrorHeadline ? (
            <ErrorState
              compact
              headline={transientErrorHeadline}
              subtitle={familiarsError ?? "Your conversations are still safe."}
              actions={
                <Button onClick={familiarsError ? props.onRetryFamiliars : props.onRetrySessions}>
                  Retry
                </Button>
              }
            />
          ) : null}
          <div className="right-chat__content">
            {props.hasOpened ? <ChatRouter
            handleRef={handleRouterRef}
            familiar={activeFamiliar}
            familiars={familiars}
            sessions={sessions}
            daemonRunning={daemonRunning}
            sessionsLoaded={sessionsLoaded}
            sessionsError={sessionsError}
            familiarsLoaded={familiarsLoaded}
            familiarsError={familiarsError}
            onRetryFamiliars={props.onRetryFamiliars}
            onSetActiveFamiliar={props.onSetActiveFamiliar}
            onSessionStarted={props.onSessionStarted}
            onSessionsChanged={props.onSessionsChanged}
            onSessionsDeleted={props.onSessionsDeleted}
            onSessionRemoved={handleSessionRemoved}
            onSlashFromChat={props.onSlashFromChat}
            onOpenOnboarding={props.onOpenOnboarding}
            onOpenTask={props.onOpenTask}
            onOpenUrl={props.onOpenUrl}
            onOpenPreview={props.onOpenPreview}
            onActiveSessionChange={handleActiveSessionChange}
            composerDraftKey={`${props.composerDraftKeyPrefix ?? RIGHT_CHAT_DRAFT_KEY_PREFIX}${activeFamiliar.id}`}
            compact
            syncUrlHash={false}
            enableSplitPanes={false}
            activeFamiliarId={activeFamiliar.id}
            /> : null}
          </div>
        </FocusTrapOwnerHiddenContext.Provider>
      </div>
    </aside>
  );
}
