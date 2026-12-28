"use client";

import type { Dispatch, MutableRefObject, SetStateAction } from "react";
import { mergeReasoningBlock, normalizeReasoningBlock } from "@/lib/chat-reasoning-blocks";
import { normalizeToolActivity } from "@/lib/chat-activity";
import {
  mergeToolObservation,
  normalizeToolStatus,
  settleToolObservations,
  toolProgressStatus,
  toolStatusLabel,
} from "@/lib/chat-tool-state";
import {
  reconcileLiveChatGenerationSession,
  type ChatTurnLifecycle,
  type LiveChatGenerationMetadata,
  type ToolEvent,
  type Turn,
} from "@/lib/chat-turn-state";
import { toolArgSummary } from "@/lib/tool-arg-summary";
import { rebaseToolTextOffsets } from "@/lib/tool-offset-correction";
import type { StreamEvent, ToolOffsetCorrection } from "@/lib/stream-events";
import { CHAT_REPLY_COMPLETED_EVENT } from "@/lib/setup-events";
import { stampFirstReplyOnce } from "@/lib/first-run-stamps";
import {
  onCreationSessionIdentified,
  onDoneCreationRefresh,
  shouldReplacementRefreshOnDone,
  type CreationRefreshState,
} from "@/lib/chat-creation-refresh";
import { canPromoteDisplayedSession, ownsDisplayedView } from "@/lib/chat-session-ownership";
import type { ChatSessionPromotionRequest } from "@/lib/chat-router-promotion";
import type { ChatHistoryState } from "@/lib/chat/history-load";
import {
  isAccessRefusalCode,
  parseAccessBlockerFix,
  type AccessBlockerFix,
  type AccessRefusalCode,
} from "@/lib/chat-access-escape";
import { normalizeTurnRefusal, type TurnRefusal } from "@/lib/chat-refusal";
import type { CommandPermissionMode } from "@/lib/command-controls";
import type { LocalCodexRefusalCode } from "@/lib/local-codex";
import {
  liveStreamMetadata,
  settleProgressEventById,
  settleRunningProgress,
  upsertProgressEvent,
  type FailedSend,
  type LiveStreamGeneration,
} from "./chat-view-helpers";

export type ChatAccessRefusalState = {
  code: AccessRefusalCode;
  requested: CommandPermissionMode;
  refusal?: TurnRefusal | null;
  fix?: AccessBlockerFix | null;
  ruledOut: readonly CommandPermissionMode[];
};

export type ChatStreamEventControllerDeps = {
  composeInstance: number;
  startNewConversation: boolean;
  effectivePermissionMode: CommandPermissionMode;
  currentSessionRef: MutableRefObject<string | null>;
  liveSessionIdRef: MutableRefObject<string | null>;
  turnsRef: MutableRefObject<Turn[]>;
  creationRefreshStateRef: MutableRefObject<CreationRefreshState>;
  displayedCreationRunIdRef: MutableRefObject<string | null>;
  autoMissionMintedSessionRef: MutableRefObject<string | null>;
  taskArmedRef: MutableRefObject<boolean>;
  onSessionsChangedRef: MutableRefObject<(() => void) | undefined>;
  emitAttentionClear: (targetSessionId: string, operationId: string, clearWatermark?: string | null) => void;
  adoptDraftAccess: (newSessionId: string) => void;
  promoteDraft: (newSessionId: string) => void;
  onSessionStarted?: (request: ChatSessionPromotionRequest) => void;
  onOpenOnboarding?: () => void;
  setHistoryState: Dispatch<SetStateAction<ChatHistoryState>>;
  setTaskArmed: Dispatch<SetStateAction<boolean>>;
  setLastFailedSend: Dispatch<SetStateAction<FailedSend | null>>;
  setError: Dispatch<SetStateAction<string | null>>;
  setAccessRefusal: Dispatch<SetStateAction<ChatAccessRefusalState | null>>;
  raiseDebugError: (ctx: {
    turnId?: string;
    code?: string;
    harness?: string;
    model?: string | null;
    localRefusal?: LocalCodexRefusalCode;
  }) => void;
  refreshUsagePlan: (modelHint?: string | null) => Promise<unknown>;
  ruleOutMode: (code: AccessRefusalCode, root: string) => CommandPermissionMode[];
  createLinkedTaskCard: (forSessionId: string, promptText: string) => Promise<void>;
  persistLiveTurns: (
    nextTurns: Turn[],
    nextActiveLeafId: string,
    controllerArg?: AbortController | null,
    targetSessionIdArg?: string | null,
    metadata?: LiveChatGenerationMetadata,
  ) => void;
  updateLiveTurns: (
    updater: (prev: Turn[]) => Turn[],
    nextActiveLeafId: string,
    controllerArg?: AbortController | null,
    targetSessionIdArg?: string | null,
    metadata?: LiveChatGenerationMetadata,
  ) => void;
};

export function createChatStreamEventController(deps: ChatStreamEventControllerDeps) {
  const {
    composeInstance,
    startNewConversation,
    effectivePermissionMode,
    currentSessionRef,
    liveSessionIdRef,
    turnsRef,
    creationRefreshStateRef,
    displayedCreationRunIdRef,
    autoMissionMintedSessionRef,
    taskArmedRef,
    onSessionsChangedRef,
    emitAttentionClear,
    adoptDraftAccess,
    promoteDraft,
    onSessionStarted,
    onOpenOnboarding,
    setHistoryState,
    setTaskArmed,
    setLastFailedSend,
    setError,
    setAccessRefusal,
    raiseDebugError,
    refreshUsagePlan,
    ruleOutMode,
    createLinkedTaskCard,
    persistLiveTurns,
    updateLiveTurns,
  } = deps;

  const markAssistantError = (
    id: string,
    targetSessionIdArg?: string | null,
    metadata?: LiveChatGenerationMetadata,
  ) => {
    const targetSessionId = targetSessionIdArg === undefined ? currentSessionRef.current : targetSessionIdArg;
    updateLiveTurns((prev) =>
      prev.map((t) => (
        t.id === id
          ? {
              ...t,
              pending: false,
              tools: settleToolObservations(t.tools),
              error: true,
              lifecycle: "failed",
              progress: settleRunningProgress(t.progress, "error"),
            }
          : t
      )),
      id,
      undefined,
      targetSessionId,
      metadata,
    );
  };

  function setAssistantLifecycle(
    id: string,
    lifecycle: ChatTurnLifecycle,
    targetSessionIdArg?: string | null,
    metadata?: LiveChatGenerationMetadata,
  ) {
    const targetSessionId = targetSessionIdArg === undefined ? currentSessionRef.current : targetSessionIdArg;
    updateLiveTurns((prev) =>
      prev.map((t) => (t.id === id ? { ...t, lifecycle } : t)),
      id,
      undefined,
      targetSessionId,
      metadata,
    );
  }

  function upsertTurnProgress(
    id: string,
    event: {
      id?: string;
      label: string;
      detail?: string;
      status?: "running" | "done" | "notice" | "error";
      durationMs?: number;
    },
    targetSessionIdArg?: string | null,
    metadata?: LiveChatGenerationMetadata,
  ) {
    const targetSessionId = targetSessionIdArg === undefined ? currentSessionRef.current : targetSessionIdArg;
    updateLiveTurns((prev) =>
      prev.map((t) => (t.id === id ? { ...t, progress: upsertProgressEvent(t.progress, event) } : t)),
      id,
      undefined,
      targetSessionId,
      metadata,
    );
  }

  /**
   * Apply streamed assistant text to the live turn in ONE state update.
   * Extracted from handleEvent's assistant_chunk case (cave-w50e) so the
   * stream loop's coalescer can flush a whole buffered window — dozens of
   * tokens — as a single turns map + registry advance instead of one per
   * SSE frame. The canonical response buffer's append operation is
   * chunking-invariant, so buffering never changes the final text.
   */
  const applyAssistantChunk = (
    text: string,
    assistantId: string,
    liveGeneration: LiveStreamGeneration,
  ) => {
    const canonicalText = liveGeneration.responseText.append(text);
    setAssistantLifecycle(
      assistantId,
      "streaming",
      liveGeneration.sessionId,
      liveStreamMetadata(liveGeneration),
    );
    updateLiveTurns((prev) =>
      prev.map((t) =>
        t.id === assistantId
          ? {
              ...t,
              text: canonicalText,
              pending: true,
              lifecycle: "streaming",
              // CHAT-D12-01: settle the synthetic row the moment text is
              // flowing — the streamed text IS the live signal from here
              // on. Leaving it "running" kept the activity timeline
              // pulsing for the entire stream. Same evidence settles the
              // server's "Starting <harness>" step, which the server itself
              // only closes at process exit.
              progress: upsertProgressEvent(settleProgressEventById(t.progress, "harness-start"), {
                id: "stream",
                label: "Receiving response",
                status: "done",
              }),
            }
          : t,
      ),
      assistantId,
      undefined,
      liveGeneration.sessionId,
      liveStreamMetadata(liveGeneration),
    );
  };

  const replaceAssistantText = (
    text: string,
    correction: ToolOffsetCorrection | undefined,
    assistantId: string,
    liveGeneration: LiveStreamGeneration,
  ) => {
    const canonicalText = liveGeneration.responseText.replace(text);
    setAssistantLifecycle(
      assistantId,
      "streaming",
      liveGeneration.sessionId,
      liveStreamMetadata(liveGeneration),
    );
    updateLiveTurns((prev) =>
      prev.map((t) =>
        t.id === assistantId
          ? {
              ...t,
              text: canonicalText,
              tools: rebaseToolTextOffsets(t.tools, correction),
              reasoningBlocks: rebaseToolTextOffsets(t.reasoningBlocks, correction),
              pending: true,
              lifecycle: "streaming",
            }
          : t,
      ),
      assistantId,
      undefined,
      liveGeneration.sessionId,
      liveStreamMetadata(liveGeneration),
    );
  };

  const handleEvent = (
    ev: StreamEvent,
    assistantId: string,
    request: FailedSend,
    liveGeneration: LiveStreamGeneration,
  ) => {
    switch (ev.kind) {
      case "session": {
        // A generation that started with no session id at all is a brand-new
        // chat: this event mints ev.sessionId for the first time, so no
        // canonical row can contain stale attention to clear. Resumed sessions
        // already carry their id at generation start and clear conservatively.
        const isBrandNewSession = liveGeneration.sessionId == null;
        if (!isBrandNewSession) {
          emitAttentionClear(ev.sessionId, liveGeneration.runId, liveGeneration.clearWatermark);
          liveGeneration.markAttentionCleared(ev.sessionId);
        }
        reconcileLiveChatGenerationSession(
          liveGeneration,
          ev.sessionId,
          liveGeneration.runId,
        );
        // Bind creation-refresh OUTSIDE the ownership guard. The provenance
        // gate is now encoded in the helper: only a sessionless generation
        // (originSessionId === null) may bind an unbound pending creation state;
        // an existing-session generation is rejected internally.
        creationRefreshStateRef.current = onCreationSessionIdentified(
          creationRefreshStateRef.current, liveGeneration.runId, liveGeneration.originSessionId, ev.sessionId,
        );
        if (ev.sessionId !== currentSessionRef.current) {
          // Only adopt the new session id into THIS view's refs when this run
          // still owns the displayed thread. The run slot blocks both overlapping
          // sessionless sends and resumed replacements arriving after switch/unmount.
          const owned = ownsDisplayedView({
            currentSessionId: currentSessionRef.current,
            originSessionId: liveGeneration.originSessionId,
            runId: liveGeneration.runId,
            displayedCreationRunId: displayedCreationRunIdRef.current,
          });
          const shouldPromote = canPromoteDisplayedSession({
            currentSessionId: currentSessionRef.current,
            originSessionId: liveGeneration.originSessionId,
            runId: liveGeneration.runId,
            displayedCreationRunId: displayedCreationRunIdRef.current,
          });
          if (owned) {
            liveSessionIdRef.current = ev.sessionId;
            currentSessionRef.current = ev.sessionId;
            if (liveGeneration.originSessionId == null) adoptDraftAccess(ev.sessionId);
            // This id was minted BY this view's own generation, which is the
            // only transition a sessionless /auto mission may be carried onto.
            // See reconcileAutoMissionOnSessionChange.
            autoMissionMintedSessionRef.current = ev.sessionId;
            setHistoryState("loaded");
            // Clear display ownership after adoption so no late event may
            // re-adopt via the done stable-ID fallback.
            displayedCreationRunIdRef.current = null;
          }
          // Router promotion: pass originSessionId so ChatRouter can match the
          // specific thread this generation started from (null for sessionless
          // new-chat; non-null for replacement/fork on an existing session).
          if (shouldPromote) {
            promoteDraft(ev.sessionId);
            onSessionStarted?.({
              newSessionId: ev.sessionId,
              expectedSessionId: liveGeneration.originSessionId,
              composeInstance,
            });
          }
        }
        if (taskArmedRef.current) {
          // One-shot: clear before the async create so a second session event
          // (or a retried send) can't double-create the card.
          taskArmedRef.current = false;
          setTaskArmed(false);
          void createLinkedTaskCard(ev.sessionId, request.text);
        }
        persistLiveTurns(
          turnsRef.current,
          assistantId,
          liveGeneration.controller,
          liveGeneration.sessionId,
          {
            runId: liveGeneration.runId,
            streamHealth: liveGeneration.streamHealth(),
          },
        );
        return;
      }
      case "response_metadata": {
        updateLiveTurns((prev) => prev.map((turn) => turn.id === assistantId
          ? { ...turn, responseMetadata: ev.responseMetadata }
          : turn), assistantId, undefined, liveGeneration.sessionId, liveStreamMetadata(liveGeneration));
        return;
      }
      case "assistant_chunk": {
        // Direct (non-coalesced) path — the stream loop routes chunks through
        // chunkCoalescer and never reaches this case; it stays for any other
        // handleEvent caller so a chunk is never silently dropped.
        applyAssistantChunk(ev.text, assistantId, liveGeneration);
        return;
      }
      case "assistant_replace": {
        replaceAssistantText(ev.text, ev.toolOffsetCorrection, assistantId, liveGeneration);
        return;
      }
      case "attachment": {
        // Agent-produced inline attachment: append to the live assistant turn
        // so a file chip renders immediately (persisted copy arrives on reload).
        updateLiveTurns((prev) =>
          prev.map((t) =>
            t.id === assistantId
              ? { ...t, attachments: [...(t.attachments ?? []), ev.attachment] }
              : t,
          ),
          assistantId,
          undefined,
          liveGeneration.sessionId,
          liveStreamMetadata(liveGeneration),
        );
        return;
      }
      case "progress": {
        upsertTurnProgress(
          assistantId,
          ev,
          liveGeneration.sessionId,
          liveStreamMetadata(liveGeneration),
        );
        return;
      }
      case "reasoning": {
        const block = normalizeReasoningBlock(ev.block);
        if (block) updateLiveTurns(
          (turns) => turns.map((turn) => turn.id === assistantId
            ? { ...turn, reasoningBlocks: mergeReasoningBlock(turn.reasoningBlocks, block) } : turn),
          assistantId,
          liveGeneration.controller,
          liveGeneration.sessionId,
          liveStreamMetadata(liveGeneration),
        );
        return;
      }
      case "tool_use": {
        setAssistantLifecycle(
          assistantId,
          "tooling",
          liveGeneration.sessionId,
          liveStreamMetadata(liveGeneration),
        );
        const incoming: ToolEvent = {
          id: ev.id ?? crypto.randomUUID(),
          name: ev.name,
          input: ev.input,
          output: ev.output,
          status: normalizeToolStatus(ev.status ?? "running"),
          durationMs: ev.durationMs,
        };
        incoming.activity = normalizeToolActivity(ev.activity, incoming.id, incoming.status);
        updateLiveTurns((prev) =>
          prev.map((t) => {
            if (t.id !== assistantId) return t;
            const tools = t.tools ?? [];
            const existingIdx = tools.findIndex((x) => x.id === incoming.id);
            const nextTools =
              existingIdx >= 0
                ? tools.map((x, i) =>
                    i === existingIdx
                      ? {
                          ...mergeToolObservation(x, incoming),
                          // Preserve the first chronological position.
                          textOffset: x.textOffset,
                        }
                      : x,
                  )
                : // CHAT-D4-01: first event for this call — record how much
                  // text had streamed so far, so the tool block renders at
                  // its chronological position between prose spans.
                  [...tools, { ...incoming, textOffset: t.text.length }];
            // Post-tool events carry no input, so summarize from the merged
            // record (which preserves the input captured at pre-tool time).
            const mergedTool = nextTools[existingIdx >= 0 ? existingIdx : nextTools.length - 1]!;
            const argSummary = toolArgSummary(
              incoming.name,
              existingIdx >= 0 ? nextTools[existingIdx]?.input : incoming.input,
            );
            return {
              ...t,
              tools: nextTools,
              lifecycle: t.pending ? "tooling" : t.lifecycle,
              // A tool event is proof the harness started — settle the
              // server's "Starting <harness>" step (tooling turns can run
              // long before any prose streams; see settleProgressEventById).
              progress: upsertProgressEvent(settleProgressEventById(t.progress, "harness-start"), {
                id: "tools",
                label: toolStatusLabel(mergedTool.status),
                detail: argSummary ? `${incoming.name}(${argSummary})` : incoming.name,
                status: toolProgressStatus(mergedTool.status),
                durationMs: mergedTool.durationMs,
              }),
            };
          }),
          assistantId,
          undefined,
          liveGeneration.sessionId,
          liveStreamMetadata(liveGeneration),
        );
        return;
      }
      case "done": {
        updateLiveTurns((prev) =>
          prev.map((t) =>
            t.id === assistantId
              ? {
                  ...t,
                  pending: false,
                  tools: settleToolObservations(t.tools),
                  error: ev.isError ?? false,
                  lifecycle: ev.isError ? "failed" : "complete",
                  durationMs: ev.durationMs,
                  usage: ev.usage,
                  costUsd: ev.costUsd,
                  responseMetadata: ev.responseMetadata,
                  persistedTurnId: ev.persistedTurnId ?? t.persistedTurnId,
                  progress: settleRunningProgress(t.progress, ev.isError ? "error" : "done"),
                }
              : t,
          ),
          assistantId,
          undefined,
          liveGeneration.sessionId,
          liveStreamMetadata(liveGeneration),
        );
        if (ev.isError) {
          setLastFailedSend(request);
          // A turn that finishes with isError used to leave no banner — only an
          // inline failed marker. Surface it in the debug strip too, pulling the
          // message from the turn's errored step when the stream gave none.
          setError((prev) => prev ?? "The agent run ended with an error.");
          raiseDebugError({ turnId: assistantId });
        } else {
          liveGeneration.markPersistenceConfirmed();
          // cave-fy1q phase 3: first completed reply ever — no-op unless the
          // first-open anchor exists (fresh installs only).
          stampFirstReplyOnce();
          window.dispatchEvent(new Event(CHAT_REPLY_COMPLETED_EVENT));
        }
        void refreshUsagePlan(ev.responseMetadata?.confirmedModel ?? ev.responseMetadata?.model ?? null);
        if (ev.sessionId) {
          reconcileLiveChatGenerationSession(
            liveGeneration,
            ev.sessionId,
            liveGeneration.runId,
          );
        }
        if (ev.sessionId && ev.sessionId !== currentSessionRef.current) {
          // Same run-and-thread ownership predicate as the "session" event.
          const owned = ownsDisplayedView({
            currentSessionId: currentSessionRef.current,
            originSessionId: liveGeneration.originSessionId,
            runId: liveGeneration.runId,
            displayedCreationRunId: displayedCreationRunIdRef.current,
          });
          const shouldPromote = canPromoteDisplayedSession({
            currentSessionId: currentSessionRef.current,
            originSessionId: liveGeneration.originSessionId,
            runId: liveGeneration.runId,
            displayedCreationRunId: displayedCreationRunIdRef.current,
          });
          if (owned) {
            liveSessionIdRef.current = ev.sessionId;
            currentSessionRef.current = ev.sessionId;
            if (liveGeneration.originSessionId == null) adoptDraftAccess(ev.sessionId);
            // This id was minted BY this view's own generation, which is the
            // only transition a sessionless /auto mission may be carried onto.
            // See reconcileAutoMissionOnSessionChange.
            autoMissionMintedSessionRef.current = ev.sessionId;
            setHistoryState("loaded");
            // Clear display ownership after adoption (same as session event path).
            displayedCreationRunIdRef.current = null;
          }
          // Router promotion: pass originSessionId so ChatRouter can match the
          // specific thread this generation started from (mirrors the session event path).
          if (shouldPromote) {
            promoteDraft(ev.sessionId);
            onSessionStarted?.({
              newSessionId: ev.sessionId,
              expectedSessionId: liveGeneration.originSessionId,
              composeInstance,
            });
          }
        }
        const completedSessionId = ev.sessionId ?? liveGeneration.sessionId;
        // Bind creation-refresh to this generation's session ID before the done
        // decision. Covers: (a) the race where done arrives before the "session"
        // event (no prior binding), and (b) background generations where the user
        // switched away — session event already bound the state, this is idempotent.
        // The provenance gate is encoded in the helper: only a sessionless
        // generation (originSessionId === null) may bind; a retry participates
        // only when its origin matches the already-bound creation session; an
        // unrelated existing-session generation is rejected internally.
        if (completedSessionId) {
          creationRefreshStateRef.current = onCreationSessionIdentified(
            creationRefreshStateRef.current, liveGeneration.runId, liveGeneration.originSessionId, completedSessionId,
          );
        }
        const { shouldRefresh: shouldCreationRefresh, nextState: nextCreationRefreshState } =
          onDoneCreationRefresh(creationRefreshStateRef.current, liveGeneration.runId, completedSessionId, ev.isError);
        creationRefreshStateRef.current = nextCreationRefreshState;
        // Replacement refresh: a resumed session (non-null origin) whose server-
        // assigned stable ID differs from the origin (replacement/fork, e.g.
        // OpenCode resume) needs a sidebar refresh so the new row appears.
        // Background replacements refresh the sidebar but must not adopt the
        // display — ownership is guarded upstream in the "session" and "done" event
        // handlers via ownsDisplayedView.
        const shouldReplacementRefresh = shouldReplacementRefreshOnDone(
          liveGeneration.originSessionId,
          completedSessionId,
          ev.isError,
        );
        // Consolidate creation, replacement, and board refresh sources to a single
        // call so no double-invocation is possible regardless of which path fires.
        // A Board native-chat handoff already owns the stable conversation id, so
        // its "session" event does not promote the router; refreshing here after
        // persistence restores the normal work/rail view from the one-shot bridge mode.
        const shouldRefreshSessions = shouldCreationRefresh || shouldReplacementRefresh || (startNewConversation && !!ev.sessionId && !ev.isError);
        // Use the latest callback while mounted; stale runs may not refresh a
        // replacement compose after layout cleanup revokes display ownership.
        if (shouldRefreshSessions) onSessionsChangedRef.current?.();
        persistLiveTurns(
          turnsRef.current,
          assistantId,
          liveGeneration.controller,
          liveGeneration.sessionId,
          liveStreamMetadata(liveGeneration),
        );
        return;
      }
      case "error": {
        setError(ev.message);
        setLastFailedSend(request);
        if (isAccessRefusalCode(ev.code)) {
          setAccessRefusal({
            code: ev.code,
            requested: request.controls?.permissionMode ?? effectivePermissionMode,
            ruledOut: ruleOutMode(ev.code, request.options?.projectRoot ?? ""),
            refusal: normalizeTurnRefusal(ev.refusal),
            fix: parseAccessBlockerFix(ev.fix),
          });
        }
        markAssistantError(
          assistantId,
          liveGeneration.sessionId,
          liveStreamMetadata(liveGeneration),
        );
        raiseDebugError({ turnId: assistantId, code: ev.code, harness: ev.harness, model: ev.model });
        if (ev.code === "ENOENT") onOpenOnboarding?.();
        return;
      }
    }
  };

  return {
    applyAssistantChunk,
    replaceAssistantText,
    handleEvent,
    markAssistantError,
    setAssistantLifecycle,
    upsertTurnProgress,
  };
}
