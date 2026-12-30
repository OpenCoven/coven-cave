"use client";

import { useCallback, useEffect, useRef, type Dispatch, type MutableRefObject, type SetStateAction } from "react";
import type { Familiar, SessionRow } from "@/lib/types";
import { subscribeChatAccessInvalidation } from "@/lib/chat-access-invalidation";
import {
  emitChatAttentionClear,
  emitChatAttentionSettlement,
} from "@/lib/chat-attention-events";
import type {
  createAdoptedAttentionSettlementRegistry,
  createChatAttentionAdoptionTracker,
  createExternallySettledGenerationRegistry,
} from "@/lib/chat-attention-lifecycle";
import { chatAttentionProjectionScopeKey } from "@/lib/chat-attention-projection";
import type { ChatLinkedContext } from "@/lib/chat-linked-context";
import { EMPTY_CHAT_STREAM_CLIENT_HEALTH, type ChatStreamClientHealth, type ChatStreamHealthAction } from "@/lib/chat-stream-health";
import {
  advanceLiveChatGeneration,
  clearLiveChatGeneration,
  readLiveChatGeneration,
  recordLiveChatGeneration,
  subscribeLiveChatGeneration,
  type LiveChatGenerationMetadata,
  type LiveChatGenerationSnapshot,
  type Turn,
} from "@/lib/chat-turn-state";
import { startChatHistoryLoad, type ChatHistoryState } from "@/lib/chat/history-load";
import { chatHistorySources } from "@/lib/chat/history-sources";
import { invalidateConversation } from "@/lib/conversation-cache";
import { isLiveSnapshotActive } from "@/lib/live-chat-snapshot";
import { deleteOfflineCacheEntry } from "@/lib/offline-cache";
import { startSpan } from "@/lib/perf/marks";
import { markStartupSettled } from "@/lib/startup-gate";
import {
  isLiveGenerationPending,
  shouldKeepLiveNewChatState,
  THREAD_OPEN_SPAN,
  type FailedSend,
  type QueuedChatMessage,
} from "./chat-view-helpers";

export interface UseChatHistoryParams {
  familiar: Familiar;
  sessionId: string | null;
  session: SessionRow | null | undefined;
  sessions: SessionRow[] | undefined;
  activeFamiliarId: string | null | undefined;
  flowBackedSession: boolean;
  historyState: ChatHistoryState;
  historyRetryKey: number;
  setHistoryRetryKey: Dispatch<SetStateAction<number>>;
  setTurns: Dispatch<SetStateAction<Turn[]>>;
  setActiveLeafId: Dispatch<SetStateAction<string>>;
  setHistoryState: Dispatch<SetStateAction<ChatHistoryState>>;
  setObservedRun: Dispatch<SetStateAction<{ sessionId: string; runId: string | null } | null>>;
  setBusy: Dispatch<SetStateAction<boolean>>;
  setLinkedContext: Dispatch<SetStateAction<ChatLinkedContext | null>>;
  setFlowTranscriptFallback: Dispatch<SetStateAction<string | null>>;
  setLastFailedSend: Dispatch<SetStateAction<FailedSend | null>>;
  setError: Dispatch<SetStateAction<string | null>>;
  setQueuedMessages: Dispatch<SetStateAction<QueuedChatMessage[]>>;
  setTaskArmed: Dispatch<SetStateAction<boolean>>;
  setPlanSelected: Dispatch<SetStateAction<boolean>>;
  turnsRef: MutableRefObject<Turn[]>;
  currentSessionRef: MutableRefObject<string | null>;
  liveSessionIdRef: MutableRefObject<string | null>;
  transcriptResetRevisionRef: MutableRefObject<number>;
  earlierRunErrorVersionRef: MutableRefObject<number>;
  displayedCreationRunIdRef: MutableRefObject<string | null>;
  queuedMessagesRef: MutableRefObject<QueuedChatMessage[]>;
  abortRef: MutableRefObject<AbortController | null>;
  stopKeysRef: MutableRefObject<{ runId: string | null; sessionId: string | null }>;
  taskArmedRef: MutableRefObject<boolean>;
  streamOwnerRef: MutableRefObject<boolean>;
  currentStreamHealthRunIdRef: MutableRefObject<string | null>;
  adoptedPendingAttentionClearRef: MutableRefObject<ReturnType<typeof createChatAttentionAdoptionTracker>>;
  refetchOnSettleRef: MutableRefObject<string | null>;
  skipSettleNotifyRef: MutableRefObject<number>;
  onSessionsChangedRef: MutableRefObject<(() => void) | undefined>;
  externallySettledChatAttentionControllers: ReturnType<typeof createExternallySettledGenerationRegistry>;
  adoptedPendingAttentionSettlementOwners: ReturnType<typeof createAdoptedAttentionSettlementRegistry>;
  dropProjectsRetryCarry: () => void;
  applyStreamHealthAction: (action: ChatStreamHealthAction) => ChatStreamClientHealth;
  releaseObservedQueue: (runId: string) => void;
  onSessionsChanged?: () => void;
  announce: (message: string, politeness?: "polite" | "assertive") => void;
}

export function useChatHistory({
  familiar,
  sessionId,
  session,
  sessions,
  activeFamiliarId,
  flowBackedSession,
  historyState,
  historyRetryKey,
  setHistoryRetryKey,
  setTurns,
  setActiveLeafId,
  setHistoryState,
  setObservedRun,
  setBusy,
  setLinkedContext,
  setFlowTranscriptFallback,
  setLastFailedSend,
  setError,
  setQueuedMessages,
  setTaskArmed,
  setPlanSelected,
  turnsRef,
  currentSessionRef,
  liveSessionIdRef,
  transcriptResetRevisionRef,
  earlierRunErrorVersionRef,
  displayedCreationRunIdRef,
  queuedMessagesRef,
  abortRef,
  stopKeysRef,
  taskArmedRef,
  streamOwnerRef,
  currentStreamHealthRunIdRef,
  adoptedPendingAttentionClearRef,
  refetchOnSettleRef,
  skipSettleNotifyRef,
  onSessionsChangedRef,
  externallySettledChatAttentionControllers,
  adoptedPendingAttentionSettlementOwners,
  dropProjectsRetryCarry,
  applyStreamHealthAction,
  releaseObservedQueue,
  onSessionsChanged,
  announce,
}: UseChatHistoryParams) {
  function adoptLiveGenerationMetadata(
    live: LiveChatGenerationSnapshot,
    targetSessionId: string,
  ) {
    currentStreamHealthRunIdRef.current = live.runId ?? live.streamHealth?.runId ?? null;
    const restoredHealth = live.streamHealth ?? EMPTY_CHAT_STREAM_CLIENT_HEALTH;
    applyStreamHealthAction({ type: "hydrate", health: restoredHealth });
    stopKeysRef.current = {
      runId: currentStreamHealthRunIdRef.current,
      sessionId: targetSessionId,
    };
  }

  function emitAttentionClear(
    targetSessionId: string,
    operationId: string,
    clearWatermark?: string | null,
  ) {
    const knownSession = session?.id === targetSessionId
      ? session
      : sessions?.find((entry) => entry.id === targetSessionId) ?? null;
    // The scope that can prove absence is Workspace's own current sidebar
    // filter (the scope its session list is actually loaded under), not this
    // chat's owning familiar — a split pane, or any session whose familiar
    // differs from the active filter, would otherwise carry a scope that can
    // never prove anything relative to the list actually being polled. Fall
    // back to the session's own familiar only when the caller never learned
    // the active scope at all (activeFamiliarId is undefined, not null).
    const scopeFamiliarId = activeFamiliarId !== undefined
      ? activeFamiliarId
      : knownSession?.familiarId ?? familiar.id;
    emitChatAttentionClear(targetSessionId, operationId, {
      clearWatermark,
      scopeKey: chatAttentionProjectionScopeKey(scopeFamiliarId),
      baselineAttention: knownSession?.attention ?? null,
    });
  }

  function attentionClearWatermarkForLiveGeneration(live: LiveChatGenerationSnapshot): string | null {
    return live.clearWatermark ?? live.turns.find((turn) => turn.id === live.activeLeafId)?.createdAt ?? null;
  }

  function maybeEmitAdoptedPendingAttentionClear(
    targetSessionId: string,
    live: LiveChatGenerationSnapshot,
  ) {
    if (!isLiveGenerationPending(live) || !live.runId) return;
    if (!adoptedPendingAttentionClearRef.current.shouldEmit(targetSessionId, live.runId)) return;
    emitAttentionClear(targetSessionId, live.runId, attentionClearWatermarkForLiveGeneration(live));
    adoptedPendingAttentionSettlementOwners.markAttentionCleared(live.controller, targetSessionId);
  }

  const persistLiveTurns = useCallback((
    nextTurns: Turn[],
    nextActiveLeafId: string,
    controllerArg?: AbortController | null,
    targetSessionIdArg?: string | null,
    metadata?: LiveChatGenerationMetadata,
  ) => {
    const controller = controllerArg === undefined ? abortRef.current : controllerArg;
    const liveSessionId = targetSessionIdArg === undefined ? currentSessionRef.current : targetSessionIdArg;
    if (!liveSessionId || !controller) return;
    const current = readLiveChatGeneration(liveSessionId);
    if (metadata && current?.runId != null && current.runId !== metadata.runId) return;
    recordLiveChatGeneration({
      sessionId: liveSessionId,
      controller,
      turns: nextTurns,
      activeLeafId: nextActiveLeafId,
      updatedAt: Date.now(),
      ...metadata,
    });
  }, [abortRef, currentSessionRef]);

  const updateLiveTurns = useCallback((
    updater: (prev: Turn[]) => Turn[],
    nextActiveLeafId: string,
    controllerArg?: AbortController | null,
    targetSessionIdArg?: string | null,
    metadata?: LiveChatGenerationMetadata,
  ) => {
    const controller = controllerArg === undefined ? abortRef.current : controllerArg;
    const targetSessionId = targetSessionIdArg === undefined ? currentSessionRef.current : targetSessionIdArg;
    // Registry-first (cave-0er): while a generation has a registry snapshot,
    // the registry is the accumulating source of truth — it lives at module
    // scope, so chunks keep landing even after this component instance
    // unmounts (navigating to another surface). Routing accumulation through
    // setTurns instead silently dropped every post-unmount update (React
    // ignores setState on unmounted instances), freezing the snapshot and
    // losing the response.
    if (targetSessionId) {
      const current = readLiveChatGeneration(targetSessionId);
      if (metadata && current?.runId != null && current.runId !== metadata.runId) return;
      const stored = advanceLiveChatGeneration(
        targetSessionId,
        updater,
        nextActiveLeafId,
        metadata,
      );
      if (stored) {
        // Mirror synchronously into THIS view's state when it is showing the
        // streaming session. Reusing the stored array means the microtask
        // notification delivers the same reference — setTurns bails, no
        // double render. A view on a different thread ignores the update; an
        // unmounted view's setTurns is a harmless no-op (the registry
        // already has the data and a remount adopts it).
        if (targetSessionId === currentSessionRef.current) {
          turnsRef.current = stored.turns;
          setTurns(stored.turns);
        }
        return;
      }
      // Stream already settled / snapshot evicted: drop background updates
      // aimed at a thread that is not on screen.
      if (targetSessionId !== currentSessionRef.current) return;
    }
    // No registry snapshot (e.g. a brand-new chat before its "session" event
    // assigns an id): plain component state, exactly as before.
    setTurns((prev) => {
      const next = updater(prev);
      turnsRef.current = next;
      persistLiveTurns(next, nextActiveLeafId, controller, targetSessionId, metadata);
      return next;
    });
  }, [abortRef, currentSessionRef, persistLiveTurns, setTurns, turnsRef]);

  useEffect(() => subscribeChatAccessInvalidation((change) => {
    if (change.sessionId !== undefined && change.sessionId !== currentSessionRef.current) return;
    transcriptResetRevisionRef.current += 1;
    refetchOnSettleRef.current = null;
    // Nothing live is left to keep, so Retry must load the saved chat (#7104).
    liveSessionIdRef.current = null;
    turnsRef.current = [];
    setTurns([]);
    setActiveLeafId("");
    setLinkedContext(null);
    setFlowTranscriptFallback(null);
    setLastFailedSend(null);
    dropProjectsRetryCarry();
    abortRef.current?.abort();
    abortRef.current = null;
    streamOwnerRef.current = false;
    currentStreamHealthRunIdRef.current = null;
    setBusy(false);
    setLastFailedSend(null);
    if (currentSessionRef.current === null) {
      setHistoryState("idle");
      setError("Chat access changed. Check your project and sign-in before sending again.");
    } else {
      setHistoryState(change.reason === "policy" ? "error" : change.reason);
      setError(change.reason === "denied" ? null : "Chat access changed. Reload history to check current access.");
      announce("Chat access changed. History was cleared.");
    }
  }), [abortRef, announce, currentSessionRef, currentStreamHealthRunIdRef, dropProjectsRetryCarry, liveSessionIdRef, refetchOnSettleRef, setActiveLeafId, setBusy, setError, setFlowTranscriptFallback, setHistoryState, setLastFailedSend, setLinkedContext, setTurns, streamOwnerRef, transcriptResetRevisionRef, turnsRef]);

  const adoptLatestRef = useRef({
    adoptLiveGenerationMetadata,
    maybeEmitAdoptedPendingAttentionClear,
    releaseObservedQueue,
  });
  useEffect(() => {
    adoptLatestRef.current = {
      adoptLiveGenerationMetadata,
      maybeEmitAdoptedPendingAttentionClear,
      releaseObservedQueue,
    };
  });

  useEffect(() => {
    if (!sessionId) return;
    return subscribeLiveChatGeneration(sessionId, (live) => {
      const latest = readLiveChatGeneration(sessionId);
      if (!live && latest) return;
      if (live && latest && latest !== live) return;
      const notificationRunId = live?.runId ?? live?.streamHealth?.runId ?? null;
      if (
        live &&
        !latest &&
        currentStreamHealthRunIdRef.current != null &&
        notificationRunId != null &&
        currentStreamHealthRunIdRef.current !== notificationRunId
      ) {
        return;
      }
      if (live && isLiveSnapshotActive(live, Date.now())) {
        adoptLatestRef.current.adoptLiveGenerationMetadata(live, sessionId);
        adoptLatestRef.current.maybeEmitAdoptedPendingAttentionClear(sessionId, live);
        setTurns(live.turns);
        turnsRef.current = live.turns;
        setActiveLeafId(live.activeLeafId);
        abortRef.current = live.controller;
        setHistoryState("loaded");
        setBusy(true);
        // Adopted someone else's stream (this instance mounted mid-
        // generation): reconcile from disk when it settles, because this
        // view never sees the stream's "done" event and the optimistic
        // snapshot lacks the persisted turn ids/usage.
        if (!streamOwnerRef.current) refetchOnSettleRef.current = sessionId;
        return;
      }
      abortRef.current = null;
      setBusy(false);
      if (!live && skipSettleNotifyRef.current > 0) {
        skipSettleNotifyRef.current -= 1;
        return;
      }
      // Settle (registry cleared) for a generation this view adopted but
      // does not own: the server has now persisted the full exchange (or a
      // cancel marker) — reload the conversation from disk so the completed
      // response actually appears (cave-0er). The owner skips this: its own
      // handleEvent already applied the final state.
      if (!live && refetchOnSettleRef.current === sessionId && !streamOwnerRef.current) {
        refetchOnSettleRef.current = null;
        setHistoryRetryKey((k) => k + 1);
      }
    });
  }, [abortRef, currentStreamHealthRunIdRef, refetchOnSettleRef, sessionId, setActiveLeafId, setBusy, setHistoryRetryKey, setHistoryState, setTurns, skipSettleNotifyRef, streamOwnerRef, turnsRef]);

  // Load history on attach; new chats open with a clean empty state
  useEffect(() => {
    const keepLiveSession = () =>
      shouldKeepLiveNewChatState({
        sessionId,
        currentSessionId: currentSessionRef.current,
        liveSessionId: liveSessionIdRef.current,
        turnCount: turnsRef.current.length,
      });

    if (shouldKeepLiveNewChatState({
      sessionId,
      currentSessionId: currentSessionRef.current,
      liveSessionId: liveSessionIdRef.current,
      turnCount: turnsRef.current.length,
    })) {
      setHistoryState("loaded");
      return;
    }
    setObservedRun(null);
    const isThreadSwitch = currentSessionRef.current !== sessionId;
    currentSessionRef.current = sessionId;
    liveSessionIdRef.current = null;
    // A queued follow-up belongs to the conversation that was visible when it
    // was composed. Never let a thread switch dispatch it into another chat.
    if (isThreadSwitch) {
      earlierRunErrorVersionRef.current += 1;
      // Clearing display ownership on any thread switch means an in-flight
      // generation from the previous view can no longer adopt.
      displayedCreationRunIdRef.current = null;
      queuedMessagesRef.current = [];
      setQueuedMessages([]);
    }
    // Reset the settle-refetch marker on every (re)load; the live-snapshot
    // branches below re-arm it when there is actually an adopted or possibly-
    // orphaned stream to reconcile. A marker left armed after a normal disk
    // load would fire a spurious reload after the NEXT send settles.
    refetchOnSettleRef.current = null;
    // Thread switch: release streaming state owned by the PREVIOUS thread so its
    // busy lock / Esc-cancel don't bleed onto this one. A background stream
    // keeps running via its registry snapshot + controller; the live-snapshot
    // branch below re-arms busy/abortRef if THIS thread is the one streaming.
    setBusy(false);
    abortRef.current = null;
    stopKeysRef.current = { runId: null, sessionId: null };
    setLinkedContext(null);
    // An armed "Start a task" belongs to the thread it was armed on.
    taskArmedRef.current = false;
    setTaskArmed(false);
    setPlanSelected(false);
    setFlowTranscriptFallback(null);
    if (!sessionId) {
      setTurns([]);
      setActiveLeafId("");
      setHistoryState("idle");
      return;
    }
    const live = readLiveChatGeneration(sessionId);
    if (live && isLiveSnapshotActive(live, Date.now())) {
      adoptLatestRef.current.adoptLiveGenerationMetadata(live, sessionId);
      adoptLatestRef.current.maybeEmitAdoptedPendingAttentionClear(sessionId, live);
      setTurns(live.turns);
      turnsRef.current = live.turns;
      setActiveLeafId(live.activeLeafId);
      setFlowTranscriptFallback(null);
      abortRef.current = live.controller;
      setHistoryState("loaded");
      setBusy(true);
      // Adopting a stream this instance did not start (remount mid-
      // generation): reconcile from disk when it settles — this view never
      // sees the stream's "done" event (cave-0er).
      if (!streamOwnerRef.current) refetchOnSettleRef.current = sessionId;
      return;
    }
    if (live) {
      // Stale/aborted snapshot whose cleanup never ran — evict it so neither
      // this view nor the subscription re-adopts a dead "Streaming…" state,
      // then fall through to loading the conversation from disk.
      skipSettleNotifyRef.current += 1;
      clearLiveChatGeneration(sessionId);
      if (!live.controller.signal.aborted) refetchOnSettleRef.current = sessionId;
      if (isLiveGenerationPending(live) && live.runId) {
        externallySettledChatAttentionControllers.mark(live.controller, sessionId, live.runId);
        emitChatAttentionSettlement(sessionId, live.runId, "failed");
        onSessionsChangedRef.current?.();
      }
    }
    const endThreadSpan = startSpan(THREAD_OPEN_SPAN);
    return startChatHistoryLoad({
      sessionId,
      isThreadSwitch,
      flowBackedSession,
      sources: {
        ...chatHistorySources,
        subscribeInvalidation: (targetSessionId, invalidate) => subscribeChatAccessInvalidation((change) => {
          if (change.sessionId === undefined || change.sessionId === targetSessionId) {
            invalidate(change.reason);
          }
        }),
      },
      view: {
        readTurns: () => turnsRef.current,
        syncTurns: (next) => { turnsRef.current = next; },
        readResetRevision: () => transcriptResetRevisionRef.current,
        hasLiveGeneration: () => {
          const currentLive = readLiveChatGeneration(sessionId);
          return Boolean(currentLive && isLiveSnapshotActive(currentLive, Date.now()));
        },
        keepLiveSession,
        setTurns,
        setActiveLeafId,
        setState: setHistoryState,
        setFollowingRun: (run) => setObservedRun(run ? { sessionId, runId: run.runId } : null),
        hasQueuedReplyForRun: (id) => queuedMessagesRef.current.some(message => message.observedRunId === id),
        onFollowedReply: releaseObservedQueue,
        setContext: setLinkedContext,
        setFallback: setFlowTranscriptFallback,
        onPaint: () => {
          endThreadSpan();
          markStartupSettled();
        },
      },
    });
  }, [abortRef, currentSessionRef, displayedCreationRunIdRef, earlierRunErrorVersionRef, externallySettledChatAttentionControllers, flowBackedSession, historyRetryKey, liveSessionIdRef, onSessionsChangedRef, queuedMessagesRef, refetchOnSettleRef, releaseObservedQueue, sessionId, setActiveLeafId, setBusy, setFlowTranscriptFallback, setHistoryState, setLinkedContext, setObservedRun, setPlanSelected, setQueuedMessages, setTaskArmed, setTurns, skipSettleNotifyRef, stopKeysRef, streamOwnerRef, taskArmedRef, transcriptResetRevisionRef, turnsRef]);

  // A 404 for a chat that is no longer in the list is a deleted (or moved)
  // chat, not a transcript still to be written (#5583): say so, refresh the
  // list so its row goes, and drop the transcript's encrypted offline copy.
  const chatListed = Boolean(sessionId) && (sessions ?? []).some((entry) => entry.id === sessionId);
  const chatGone = historyState === "missing" && Boolean(sessionId) && !chatListed && !flowBackedSession;
  const goneChatHandledRef = useRef<string | null>(null);
  useEffect(() => {
    // Once per chat: onSessionsChanged need not be a stable identity, and a
    // list refresh must not re-trigger this cleanup.
    if (!chatGone || !sessionId || goneChatHandledRef.current === sessionId) return;
    goneChatHandledRef.current = sessionId;
    invalidateConversation(sessionId);
    void deleteOfflineCacheEntry("conversation", sessionId);
    onSessionsChanged?.();
  }, [chatGone, sessionId, onSessionsChanged]);

  return {
    emitAttentionClear,
    persistLiveTurns,
    updateLiveTurns,
    chatGone,
  };
}
