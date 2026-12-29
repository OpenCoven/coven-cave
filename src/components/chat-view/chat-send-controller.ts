import type { Dispatch, MutableRefObject, SetStateAction } from "react";
import type { Familiar, SessionOrigin, SessionRow } from "@/lib/types";
import type { Card } from "@/lib/cave-board-types";
import type { ChatAttachment } from "@/lib/chat-attachments";
import { stripPreviewOnlyAttachmentFieldsKeepingImages } from "@/lib/chat-attachments";
import { MAX_FILE_MENTIONS } from "@/lib/file-mention";
import { createChatStreamAccessGuard, invalidateChatAccess } from "@/lib/chat-access-invalidation";
import {
  isAccessRefusalCode,
  parseAccessBlockerFix,
  type AccessBlockerFix,
  type AccessRefusalCode,
} from "@/lib/chat-access-escape";
import type { TurnRefusal } from "@/lib/chat-refusal";
import { sendSpeedControls } from "@/lib/chat-speed";
import { invalidateConversation } from "@/lib/conversation-cache";
import { publishBoardChanged } from "@/lib/board-cache-events";
import {
  clearLiveChatGenerationAliases,
  forgetFailedSendModel,
  publishLiveChatGenerationMetadata,
  recordLiveChatGeneration,
  stageLiveChatGenerationMetadata,
  type ChatTurnLifecycle,
  type LiveChatGenerationMetadata,
  type Turn,
} from "@/lib/chat-turn-state";
import type { ChatHistoryState } from "@/lib/chat/history-load";
import { isLocalCodexRefusalCode, type LocalCodexRefusalCode } from "@/lib/local-codex";
import {
  cancelSystemBrowserUrlWindow,
  openSystemBrowserUrl,
  reserveSystemBrowserUrlWindow,
} from "@/lib/open-external";
import type { ChatLinkedContext } from "@/lib/chat-linked-context";
import { isOmnigentHostOptionId } from "@/lib/omnigent/ids";
import { startOmnigentRunFromBrowser } from "@/lib/omnigent/browser-run";
import type { StreamEvent } from "@/lib/stream-events";
import { emitChatAttentionSettlement } from "@/lib/chat-attention-events";
import {
  createChatAttentionSettlementTracker,
  type AdoptedAttentionSettlementRegistry,
  type ExternallySettledGenerationRegistry,
} from "@/lib/chat-attention-lifecycle";
import {
  NO_PROJECT_ID,
  chatProjectById,
  projectIdForRoot,
} from "@/lib/chat-projects";
import type { CommandPermissionMode } from "@/lib/command-controls";
import type { ModelControlValues } from "@/lib/model-control-capabilities";
import { confirmFolderInPlaceMessage, refusedUnconfirmedProjectId } from "@/lib/project-folder-refusal";
import { readComposerDraft, writeComposerDraft } from "@/lib/use-composer-draft";
import type { ChatModelState } from "@/lib/chat-model-state";
import { createChunkCoalescer } from "@/lib/chunk-coalescer";
import { createCanonicalResponseBuffer } from "@/lib/canonical-response-buffer";
import {
  chatStreamHealthReducer,
  type ChatStreamClientHealth,
  type ChatStreamHealthAction,
} from "@/lib/chat-stream-health";
import {
  type CreationRefreshState,
  onSendStart,
  onCreationRunTerminated,
} from "@/lib/chat-creation-refresh";
import type { CaveProject } from "@/lib/cave-projects";
import {
  CHAT_BRIDGE_WAIT_NOTICE_MS,
  CHUNK_FLUSH_MS,
  chatBridgeFailureMessage,
  cleanRefusedModel,
  conciseStreamError,
  consumeSseCatchingNonAbort,
  fetchRecoverySseCatchingNonAbort,
  liveStreamMetadata,
  mergeDraft,
  ownWords,
  runWithCatch,
  runWithFinally,
  settleStoppedTurn,
  type ChatSendControls,
  type ChatSendOptions,
  type ComposerResponseSpeed,
  type ComposerThinkingEffort,
  type FailedSend,
  type LiveStreamGeneration,
  type QueuedChatMessage,
} from "./chat-view-helpers";

type AccessRefusalState = {
  code: AccessRefusalCode;
  requested: CommandPermissionMode;
  refusal?: TurnRefusal | null;
  fix?: AccessBlockerFix | null;
  ruledOut: readonly CommandPermissionMode[];
};

type DebugErrorContext = {
  turnId?: string;
  code?: string;
  harness?: string;
  model?: string | null;
  localRefusal?: LocalCodexRefusalCode;
};

export type ChatSendSubmissionCallbacks = {
  canSend: () => boolean;
  onPersisted: () => void;
};

export type ChatSendControllerContext = {
  familiar: Familiar;
  sessionId: string | null;
  session: SessionRow | null | undefined;
  projectRoot: string | undefined;
  startNewConversation: boolean | undefined;
  origin: SessionOrigin | undefined;
  credentialMode: string | undefined;
  scopedDraftKey: string;
  requestProjectRoot: string;
  activeProjectRoot: string;
  resolvedProjectId: string | null;
  mentionRoot: string;
  explicitNoProject: boolean;
  selectedProject: CaveProject | null;
  projects: CaveProject[];
  projectsLoading: boolean;
  projectsError: string | null;
  projectsLoadedSuccessfully: boolean;
  projectLaunchMessage: string;
  busy: boolean;
  followingRun: boolean;
  observedRun: { sessionId: string; runId: string | null } | null;
  earlierRunSessionId: string | null;
  earlierRunId: string | null;
  thinkingEffort: ComposerThinkingEffort;
  responseSpeed: ComposerResponseSpeed;
  modelControls: ModelControlValues;
  modelHarness: string;
  effectivePermissionMode: CommandPermissionMode;
  runtimeHost: string | null;
  activeLeafId: string;
  ensureIntroduction: () => boolean;
  dropProjectsRetryCarry: () => void;
  freezeComposeContext: () => void;
  chatSpeed: { current: () => string | null };
  flowBuilder: { contextForSend: () => unknown } | null;
  externallySettledChatAttentionControllers: ExternallySettledGenerationRegistry;
  adoptedPendingAttentionSettlementOwners: AdoptedAttentionSettlementRegistry;
  // Refs
  runtimeMutationRef: MutableRefObject<Promise<boolean> | null>;
  viewMountedRef: MutableRefObject<boolean>;
  currentDraftKeyRef: MutableRefObject<string>;
  modelStateRef: MutableRefObject<ChatModelState | null>;
  pendingModelOverrideRef: MutableRefObject<string | undefined>;
  pendingModelScopeRef: MutableRefObject<"next-message" | "session" | "runtime-default" | undefined>;
  abortRef: MutableRefObject<AbortController | null>;
  sendGenerationRef: MutableRefObject<number>;
  earlierRunErrorVersionRef: MutableRefObject<number>;
  currentSessionRef: MutableRefObject<string | null>;
  liveSessionIdRef: MutableRefObject<string | null>;
  creationRefreshStateRef: MutableRefObject<CreationRefreshState>;
  displayedCreationRunIdRef: MutableRefObject<string | null>;
  currentStreamHealthRunIdRef: MutableRefObject<string | null>;
  onSessionsChangedRef: MutableRefObject<(() => void) | undefined>;
  stopKeysRef: MutableRefObject<{ runId: string | null; sessionId: string | null }>;
  streamOwnerRef: MutableRefObject<boolean>;
  refetchOnSettleRef: MutableRefObject<string | null>;
  turnsRef: MutableRefObject<Turn[]>;
  inputRef: MutableRefObject<HTMLTextAreaElement | null>;
  // State setters & callbacks
  announce: (message: string, priority?: "polite" | "assertive") => void;
  setBusy: Dispatch<SetStateAction<boolean>>;
  setError: Dispatch<SetStateAction<string | null>>;
  setDebugError: Dispatch<SetStateAction<{ seq: number; turnId?: string; code?: string; harness?: string; model?: string | null; localRefusal?: LocalCodexRefusalCode } | null>>;
  raiseDebugError: (ctx: DebugErrorContext) => void;
  setModelFixState: Dispatch<SetStateAction<"idle" | "saving" | "failed">>;
  setLastFailedSend: Dispatch<SetStateAction<FailedSend | null>>;
  setAccessRefusal: Dispatch<SetStateAction<AccessRefusalState | null>>;
  setProjectAccessRoot: Dispatch<SetStateAction<string | null>>;
  setProjectsFixNeeded: Dispatch<SetStateAction<boolean>>;
  setFolderConfirm: Dispatch<SetStateAction<{ projectId: string; message: string } | null>>;
  setPrivateStateProjectRoot: Dispatch<SetStateAction<string | null>>;
  setPrivateStateChatFolder: Dispatch<SetStateAction<string | null>>;
  setProjectRootRequired: Dispatch<SetStateAction<boolean>>;
  setEarlierRunSessionId: Dispatch<SetStateAction<string | null>>;
  setEarlierRunId: Dispatch<SetStateAction<string | null>>;
  setPendingModelOverride: (next: string | undefined) => void;
  setHistoryState: Dispatch<SetStateAction<ChatHistoryState>>;
  setHistoryRetryKey: Dispatch<SetStateAction<number>>;
  setTurns: Dispatch<SetStateAction<Turn[]>>;
  setActiveLeafId: Dispatch<SetStateAction<string>>;
  setInput: Dispatch<SetStateAction<string>>;
  setRestoreNotice: Dispatch<SetStateAction<string | null>>;
  setLinkedContext: Dispatch<SetStateAction<ChatLinkedContext | null>>;
  enqueueMessage: (item: Omit<QueuedChatMessage, "id" | "createdAt">) => void;
  drainNextQueuedMessage: () => void;
  appendSystem: (text: string) => void;
  applyStreamHealthAction: (action: ChatStreamHealthAction) => ChatStreamClientHealth;
  emitAttentionClear: (sessionId: string, operationId: string, watermark: string) => void;
  applyAssistantChunk: (text: string, assistantId: string, liveGeneration: LiveStreamGeneration) => void;
  handleEvent: (ev: StreamEvent, assistantId: string, request: FailedSend, liveGeneration: LiveStreamGeneration) => void;
  markAssistantError: (id: string, targetSessionIdArg?: string | null, metadata?: LiveChatGenerationMetadata) => void;
  setAssistantLifecycle: (id: string, lifecycle: ChatTurnLifecycle, targetSessionIdArg?: string | null, metadata?: LiveChatGenerationMetadata) => void;
  upsertTurnProgress: (id: string, event: { id: string; label: string; detail?: string; status: "running" | "done" | "notice" | "error"; durationMs?: number }, targetSessionIdArg?: string | null, metadata?: LiveChatGenerationMetadata) => void;
  updateLiveTurns: (
    updater: (prev: Turn[]) => Turn[],
    nextActiveLeafId: string,
    controllerArg?: AbortController | null,
    targetSessionIdArg?: string | null,
    metadata?: LiveChatGenerationMetadata,
  ) => void;
  refreshModelState: () => Promise<unknown>;
  reloadProjects: () => void;
  ruleOutMode: (code: AccessRefusalCode, root: string) => CommandPermissionMode[];
};

export function createChatSendController(ctx: ChatSendControllerContext) {
  const {
    abortRef,
    activeLeafId,
    activeProjectRoot,
    adoptedPendingAttentionSettlementOwners,
    announce,
    appendSystem,
    applyAssistantChunk,
    applyStreamHealthAction,
    busy,
    chatSpeed,
    creationRefreshStateRef,
    credentialMode,
    currentDraftKeyRef,
    currentSessionRef,
    currentStreamHealthRunIdRef,
    displayedCreationRunIdRef,
    drainNextQueuedMessage,
    dropProjectsRetryCarry,
    earlierRunErrorVersionRef,
    earlierRunId,
    earlierRunSessionId,
    effectivePermissionMode,
    emitAttentionClear,
    enqueueMessage,
    ensureIntroduction,
    explicitNoProject,
    externallySettledChatAttentionControllers,
    familiar,
    flowBuilder,
    followingRun,
    freezeComposeContext,
    handleEvent,
    inputRef,
    liveSessionIdRef,
    markAssistantError,
    mentionRoot,
    modelControls,
    modelHarness,
    modelStateRef,
    observedRun,
    onSessionsChangedRef,
    origin,
    pendingModelOverrideRef,
    pendingModelScopeRef,
    projectLaunchMessage,
    projectRoot,
    projects,
    projectsError,
    projectsLoadedSuccessfully,
    projectsLoading,
    raiseDebugError,
    refetchOnSettleRef,
    refreshModelState,
    reloadProjects,
    requestProjectRoot,
    resolvedProjectId,
    responseSpeed,
    ruleOutMode,
    runtimeHost,
    runtimeMutationRef,
    scopedDraftKey,
    selectedProject,
    sendGenerationRef,
    session,
    sessionId,
    setAccessRefusal,
    setActiveLeafId,
    setAssistantLifecycle,
    setBusy,
    setDebugError,
    setEarlierRunId,
    setEarlierRunSessionId,
    setError,
    setFolderConfirm,
    setHistoryRetryKey,
    setHistoryState,
    setInput,
    setLastFailedSend,
    setLinkedContext,
    setModelFixState,
    setPendingModelOverride,
    setPrivateStateChatFolder,
    setPrivateStateProjectRoot,
    setProjectAccessRoot,
    setProjectRootRequired,
    setProjectsFixNeeded,
    setRestoreNotice,
    setTurns,
    startNewConversation,
    stopKeysRef,
    streamOwnerRef,
    thinkingEffort,
    turnsRef,
    updateLiveTurns,
    upsertTurnProgress,
    viewMountedRef,
  } = ctx;

  const sendRaw = async (
    text: string,
    outgoingAttachments: ChatAttachment[] = [],
    outgoingMentions: string[] = [],
    opts?: ChatSendOptions,
    controlsOverride?: ChatSendControls,
    allowBusy = false,
    submission?: ChatSendSubmissionCallbacks,
  ) => {
    if (!ensureIntroduction()) return;
    if (text.trim() || outgoingAttachments.length > 0) dropProjectsRetryCarry();
    // A runtime picker writes the familiar binding through /api/config. Wait
    // for that read-modify-write before resolving the send body; otherwise an
    // immediate send can launch the old harness even though the chip already
    // shows the new one.
    if (text.trim() || outgoingAttachments.length > 0) freezeComposeContext();
    const runtimeMutation = runtimeMutationRef.current;
    if (runtimeMutation) {
      const runtimeSaved = await runtimeMutation;
      if (runtimeMutationRef.current === runtimeMutation && runtimeSaved) {
        runtimeMutationRef.current = null;
      }
      // New Chat can remount the same draft scope. The old instance must not
      // start a run after its cleanup has already revoked display ownership.
      if (!viewMountedRef.current || currentDraftKeyRef.current !== scopedDraftKey) {
        if (!readComposerDraft(scopedDraftKey)) writeComposerDraft(scopedDraftKey, text);
        announce("Chat changed while saving runtime settings. Your message was kept as a draft.", "assertive");
        return;
      }
      if (!runtimeSaved) {
        setError("Your runtime choice wasn’t saved, so nothing was sent. Pick the runtime again, then send.");
        raiseDebugError({ code: "runtime_switch_failed" });
        return;
      }
    }
    // A card may become stale while the runtime binding is being saved.
    if (submission && !submission.canSend()) return;
    const trimmed = text.trim();
    const submitPrompt = opts?.promptOverride?.trim() || trimmed;
    if (!trimmed && outgoingAttachments.length === 0) return;
    const requestedProjectRoot = opts?.projectRoot ?? requestProjectRoot;
    const mentionedFilesRootForRequest = opts?.mentionedFilesRoot ?? mentionRoot;
    const currentModelState = modelStateRef.current;
    const pendingFamiliarModel =
      currentModelState?.source === "familiar-default" &&
      currentModelState.applicationState === "pending";
    const pendingRuntimeDefault =
      currentModelState?.source === "runtime-default" &&
      currentModelState.applicationState === "pending";
    const pendingModelOverride = pendingModelOverrideRef.current;
    const hasPendingModelOverride = pendingModelOverride !== undefined;
    const modelOverrideForRequest =
      opts?.modelOverride !== undefined
        ? opts.modelOverride
        : hasPendingModelOverride
          ? pendingModelOverride
        : currentModelState?.source === "runtime-default" && !currentModelState.replacedModel
          ? ""
          : (currentModelState?.source === "session" || pendingFamiliarModel) &&
              currentModelState.effectiveModel &&
              currentModelState.effectiveModel !== "unknown"
            ? currentModelState.effectiveModel
          : null;
    const modelOverrideScopeForRequest =
      opts?.modelOverrideScope ??
      (opts?.modelOverride !== undefined
        ? modelOverrideForRequest ? "session" as const : undefined
        : hasPendingModelOverride
          ? pendingModelScopeRef.current
        : currentModelState?.source === "runtime-default" && !currentModelState.replacedModel
          ? pendingRuntimeDefault && sessionId
            ? "runtime-default" as const
            : "next-message" as const
          : modelOverrideForRequest
            ? pendingFamiliarModel
              ? "next-message" as const
              : "session" as const
            : undefined);
    // One place decides the speed, so a retry, an edit or a queued message
    // uses what the chat shows now (#7104).
    const outgoingModelControls = sendSpeedControls(
      controlsOverride?.modelControls ?? modelControls, chatSpeed.current(), currentModelState?.harness ?? modelHarness);
    const resolvedSendOptions: ChatSendOptions = {
      ...opts,
      projectRoot: requestedProjectRoot,
      ...(outgoingMentions.length
        ? { mentionedFilesRoot: mentionedFilesRootForRequest }
        : {}),
      modelOverride: modelOverrideForRequest,
      ...(modelOverrideScopeForRequest
        ? { modelOverrideScope: modelOverrideScopeForRequest }
        : {}),
    };
    if (hasPendingModelOverride) {
      setPendingModelOverride(undefined);
      pendingModelScopeRef.current = undefined;
    }
    const requestProject =
      requestedProjectRoot === activeProjectRoot
        ? selectedProject
        : chatProjectById(projectIdForRoot(requestedProjectRoot, projects), projects);
    const projectLaunchReadyForRequest = (explicitNoProject && !requestedProjectRoot) || (
      projectsLoadedSuccessfully &&
      !projectsLoading &&
      !projectsError &&
      requestProject?.access !== undefined &&
      Boolean(requestedProjectRoot));
    if (!projectLaunchReadyForRequest) {
      setError(projectLaunchMessage);
      setProjectRootRequired(true);
      raiseDebugError({ code: "project_root_required" });
      setLastFailedSend({
        text: trimmed,
        attachments: outgoingAttachments,
        ...(outgoingMentions.length ? { mentionedFiles: outgoingMentions } : {}),
        ...(opts?.promptOverride ? { promptOverride: opts.promptOverride } : {}),
        options: resolvedSendOptions,
        controls: {
          thinkingEffort: controlsOverride?.thinkingEffort ?? thinkingEffort,
          responseSpeed: controlsOverride?.responseSpeed ?? responseSpeed,
          modelControls: outgoingModelControls,
          permissionMode: controlsOverride?.permissionMode ?? effectivePermissionMode,
          ...(controlsOverride?.runtimeHost ?? runtimeHost ? { runtimeHost: (controlsOverride?.runtimeHost ?? runtimeHost) ?? undefined } : {}),
        },
      });
      announce(projectLaunchMessage, "assertive");
      return;
    }
    // Slash commands and other programmatic sends also arrive here. Keep the
    // queue at this boundary (rather than only in the composer click handler)
    // so every harness follows the same sequential path, including runtimes
    // whose busy state has not yet reached React but already own a controller.
    if ((busy || abortRef.current) && !allowBusy) {
      enqueueMessage({
        text,
        attachments: outgoingAttachments,
        mentionedFiles: outgoingMentions,
        options: {
          ...resolvedSendOptions,
          // Programmatic sends (for example /run and /skill) enter here
          // directly rather than through send(), so snapshot their branch at
          // queue time as well. An explicit parent (including null) still
          // wins for regenerate/edit flows.
          parentTurnId:
            opts?.parentTurnId !== undefined ? opts.parentTurnId : (activeLeafId || null),
        },
        controls: {
          thinkingEffort: controlsOverride?.thinkingEffort ?? thinkingEffort,
          responseSpeed: controlsOverride?.responseSpeed ?? responseSpeed,
          modelControls: outgoingModelControls,
          permissionMode: controlsOverride?.permissionMode ?? effectivePermissionMode,
          queuedRuntimeHost:
            controlsOverride && "queuedRuntimeHost" in controlsOverride
              ? controlsOverride.queuedRuntimeHost
              : (controlsOverride?.runtimeHost ?? runtimeHost),
        },
      });
      return;
    }

    // Omnigent fleet host chip: create a session on the control plane and open
    // it in Omnigent (does not stream into Cave chat transcript).
    // A queued message must retain even an automatic (null) host choice. The
    // regular controls override remains optional for existing direct sends.
    const fleetHost =
      controlsOverride && "queuedRuntimeHost" in controlsOverride
        ? controlsOverride.queuedRuntimeHost
        : (controlsOverride?.runtimeHost ?? runtimeHost);
    if (isOmnigentHostOptionId(fleetHost) && submitPrompt) {
      const systemBrowserReservation = reserveSystemBrowserUrlWindow();
      let systemBrowserReservationConsumed = false;
      setBusy(true);
      setError(null);
      let started = false;
      await runWithFinally(
        () => runWithCatch(async () => {
          const result = await startOmnigentRunFromBrowser({
            prompt: submitPrompt,
            runtimeHost: fleetHost,
            familiarId: familiar.id,
            title: submitPrompt.slice(0, 80),
            source: "cave-chat",
          });
          if (!result.ok) {
            setError(result.error);
            return;
          }
          setInput("");
          appendSystem(
            `Started Omnigent session ${result.sessionId}. Open: ${result.webUrl}`,
          );
          systemBrowserReservationConsumed = true;
          void openSystemBrowserUrl(result.webUrl, { reservation: systemBrowserReservation });
          announce("Omnigent session started");
          started = true;
        }, (err) => {
          setError(err instanceof Error ? err.message : "Omnigent run failed");
        }),
        () => {
          if (!systemBrowserReservationConsumed) {
            cancelSystemBrowserUrlWindow(systemBrowserReservation);
          }
          setBusy(false);
          if (started) drainNextQueuedMessage();
        },
      );
      return;
    }

    const request: FailedSend = {
      text: trimmed,
      attachments: outgoingAttachments,
      ...(outgoingMentions.length ? { mentionedFiles: outgoingMentions } : {}),
      ...(opts?.promptOverride ? { promptOverride: opts.promptOverride } : {}),
      options: resolvedSendOptions,
      controls: {
        thinkingEffort: controlsOverride?.thinkingEffort ?? thinkingEffort,
        responseSpeed: controlsOverride?.responseSpeed ?? responseSpeed,
        modelControls: outgoingModelControls,
        permissionMode: controlsOverride?.permissionMode ?? effectivePermissionMode,
        ...(controlsOverride?.runtimeHost ?? runtimeHost ? { runtimeHost: (controlsOverride?.runtimeHost ?? runtimeHost) ?? undefined } : {}),
      },
    };
    const projectlessSend = explicitNoProject && !requestedProjectRoot;
    const projectRootForRequest = requestedProjectRoot;
    sendGenerationRef.current += 1;
    setBusy(true);
    setError(null);
    setDebugError(null);
    setModelFixState("idle");
    setLastFailedSend(null);
    setAccessRefusal(null);
    setProjectAccessRoot(null);
    setProjectsFixNeeded(false);
    setFolderConfirm(null);
    setPrivateStateProjectRoot(null);
    setPrivateStateChatFolder(null);
    setProjectRootRequired(false);
    setEarlierRunSessionId(null);
    setEarlierRunId(null);
    earlierRunErrorVersionRef.current += 1;
    const initialLiveSessionId = currentSessionRef.current;
    liveSessionIdRef.current = initialLiveSessionId;
    const runId = crypto.randomUUID();
    creationRefreshStateRef.current = onSendStart(creationRefreshStateRef.current, runId, initialLiveSessionId);
    // Register this run as the displayed owner for both new and resumed chats.
    // Unmount/thread-switch cleanup clears the slot before a late replacement
    // can promote into a different compose.
    displayedCreationRunIdRef.current = runId;
    setHistoryState("loaded");

    // Explicit parentTurnId (including null = root) wins; only fall back to the
    // current leaf when the caller did not specify a branch point at all.
    const resolvedParentId =
      opts?.parentTurnId !== undefined ? opts.parentTurnId : (activeLeafId || null);
    // Retry, an edited rerun and "Edit message" each make another version of a
    // message beside the first. A version of a handoff is still that handoff,
    // so it keeps the key the server checks before delivering it (#6630).
    const handoffDigest = opts?.handoffDigest ?? turnsRef.current.find((turn) =>
      turn.role === "user" && turn.handoffDigest && (turn.parentId ?? null) === resolvedParentId)?.handoffDigest;
    const now = new Date().toISOString();
    const userTurn: Turn = {
      id: crypto.randomUUID(),
      parentId: resolvedParentId,
      role: "user",
      text: trimmed,
      ...(outgoingAttachments.length ? { attachments: outgoingAttachments } : {}),
      ...(Object.keys(outgoingModelControls).length
        ? { modelControls: outgoingModelControls }
        : {}),
      ...(modelOverrideScopeForRequest === "runtime-default" ||
      (modelOverrideScopeForRequest === "next-message" && modelOverrideForRequest === "")
        ? { modelOverrideScope: "runtime-default" as const }
        : {}),
      ...(handoffDigest ? { handoffDigest } : {}),
      createdAt: now,
    };
    const assistantId = crypto.randomUUID();
    const assistantTurn: Turn = {
      id: assistantId,
      persistedTurnId: null,
      parentId: userTurn.id,
      role: "assistant",
      text: "",
      pending: true,
      lifecycle: "queued",
      createdAt: now,
      tools: [],
      progress: [
        { id: "queued", label: "Queued request", status: "done", createdAt: now },
        { id: "connect", label: "Connecting to chat bridge", status: "running", createdAt: now },
      ],
    };
    const controller = new AbortController();
    currentStreamHealthRunIdRef.current = runId;
    let generationStreamHealth = applyStreamHealthAction({
      type: "connect",
      runId,
      at: new Date().toISOString(),
    });
    const attentionSettlement = createChatAttentionSettlementTracker({
      operationId: runId,
      operationController: controller,
      externalSettlements: externallySettledChatAttentionControllers,
      settleProjection: (sessionId, operationId, outcome) => {
        emitChatAttentionSettlement(sessionId, operationId, outcome);
      },
      reconcileCanonicalSessions: () => onSessionsChangedRef.current?.(),
    });
    adoptedPendingAttentionSettlementOwners.register(controller, attentionSettlement);
    // `sessionId` mutates to the server-assigned id as events arrive;
    // `originSessionId` stays the thread this generation started on, so a
    // background generation (user switched threads mid-stream) can tell it no
    // longer owns the displayed view and must not adopt its late session id.
    const liveGeneration: LiveStreamGeneration = {
      sessionId: initialLiveSessionId,
      originSessionId: initialLiveSessionId,
      sessionAliases: new Set(initialLiveSessionId ? [initialLiveSessionId] : []),
      controller,
      runId,
      responseText: createCanonicalResponseBuffer(),
      clearWatermark: now,
      streamHealth: () => generationStreamHealth,
      markAttentionCleared: (sessionId) => {
        attentionSettlement.markAttentionCleared(sessionId);
      },
      markPersistenceConfirmed: () => {
        attentionSettlement.markPersistenceConfirmed();
        submission?.onPersisted();
      },
      reconcileCanonicalSessions: () => {
        attentionSettlement.reconcileNow();
      },
    };
    const accessGuard = createChatStreamAccessGuard(controller, () => liveGeneration.sessionAliases);
    const publishStreamHealth = (
      action: Exclude<
        ChatStreamHealthAction,
        { type: "hydrate" } | { type: "connect" } | { type: "reset" }
      >,
    ) => {
      if (accessGuard.revoked()) return;
      generationStreamHealth = chatStreamHealthReducer(generationStreamHealth, action);
      if (liveGeneration.sessionId) {
        const metadata = {
          runId,
          streamHealth: generationStreamHealth,
        };
        if (action.type === "event") {
          stageLiveChatGenerationMetadata(liveGeneration.sessionId, metadata);
        } else {
          publishLiveChatGenerationMetadata(liveGeneration.sessionId, metadata);
        }
      }
      if (currentStreamHealthRunIdRef.current !== runId) return;
      const displayedSessionId = currentSessionRef.current;
      const generationOwnsDisplayedThread =
        displayedSessionId === liveGeneration.sessionId ||
        (liveGeneration.sessionId == null &&
          displayedSessionId === liveGeneration.originSessionId);
      if (!generationOwnsDisplayedThread) return;
      applyStreamHealthAction({
        type: "hydrate",
        health: generationStreamHealth,
      });
    };
    let pendingStreamHealthEvent: { cursor: number; at: string } | null = null;
    const flushPendingStreamHealthEvent = () => {
      const latest = pendingStreamHealthEvent;
      pendingStreamHealthEvent = null;
      if (!latest) return;
      publishStreamHealth({
        type: "event",
        cursor: latest.cursor,
        at: latest.at,
      });
    };
    // Coalesce assistant_chunk frames (~one per token → one React commit per
    // token) into one applyAssistantChunk per CHUNK_FLUSH_MS window. Declared
    // outside the try so the catch (abort/error) can flush buffered text
    // before it derives labels from t.text (cave-w50e).
    const chunkCoalescer = createChunkCoalescer({
      flushMs: CHUNK_FLUSH_MS,
      apply: (text) => {
        if (accessGuard.revoked()) return;
        flushPendingStreamHealthEvent();
        applyAssistantChunk(text, assistantId, liveGeneration);
      },
    });
    const flushStreamUpdates = () => {
      chunkCoalescer.flush();
      flushPendingStreamHealthEvent();
    };
    let sawDone = false;
    let streamFailed = false;
    let needsTranscriptResync = false;
    abortRef.current = controller;
    stopKeysRef.current = { runId, sessionId: initialLiveSessionId ?? null };
    streamOwnerRef.current = true;
    refetchOnSettleRef.current = null;
    const nextTurns = [...turnsRef.current, userTurn, assistantTurn];
    turnsRef.current = nextTurns;
    setTurns(nextTurns);
    setActiveLeafId(assistantTurn.id);
    if (liveGeneration.sessionId) {
      recordLiveChatGeneration({
        sessionId: liveGeneration.sessionId,
        controller,
        turns: nextTurns,
        activeLeafId: assistantTurn.id,
        updatedAt: Date.now(),
        runId,
        streamHealth: generationStreamHealth,
        clearWatermark: now,
      });
    }
    const bridgeWaitNotice = setTimeout(() => {
      if (abortRef.current !== controller || controller.signal.aborted || accessGuard.revoked()) return;
      upsertTurnProgress(assistantId, {
        id: "connect",
        label: "Still waiting for the chat bridge",
        status: "running",
      }, liveGeneration.sessionId, liveStreamMetadata(liveGeneration));
    }, CHAT_BRIDGE_WAIT_NOTICE_MS);
    await runWithFinally(
      () => runWithCatch(async () => {
      setAssistantLifecycle(
        assistantId,
        "connecting",
        liveGeneration.sessionId,
        { runId, streamHealth: generationStreamHealth },
      );
      // The on-disk conversation is about to change; a cached pre-send payload
      // must not be painted on a later revisit of this thread.
      if (liveGeneration.sessionId) invalidateConversation(liveGeneration.sessionId);
      if (liveGeneration.sessionId) {
        emitAttentionClear(liveGeneration.sessionId, runId, liveGeneration.clearWatermark);
        attentionSettlement.markAttentionCleared(liveGeneration.sessionId);
      }
      const res = await fetch("/api/chat/send", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          familiarId: familiar.id,
          prompt: submitPrompt,
          ...(credentialMode ? { credentialMode: credentialMode } : {}),
          runId,
          ...(outgoingAttachments.length ? { attachments: stripPreviewOnlyAttachmentFieldsKeepingImages(outgoingAttachments) } : {}),
          ...(origin ? { origin: origin } : {}),
          // The attached workflow builder's draft rides as prompt context only.
          ...(flowBuilder ? { workflowBuilder: flowBuilder.contextForSend() } : {}),
          sessionId: liveGeneration.sessionId,
          ...(startNewConversation ? { startNewConversation: true } : {}),
          // Only the message that starts the chat delivers the handoff.
          ...(handoffDigest && !liveGeneration.sessionId ? { handoffDigest } : {}),
          ...(projectlessSend ? { noProject: true } : { projectRoot: projectRootForRequest }),
          modelControls: outgoingModelControls,
          // Send the selected access level; the server refuses unsupported modes.
          permissionMode: controlsOverride?.permissionMode ?? effectivePermissionMode,
          // Composer Host chip: only an explicit pick rides; the server
          // resolves it against the registered-host registry fail-closed.
          ...(fleetHost ? { runtimeHost: fleetHost } : {}),
          // Forward the picked model explicitly so it reaches `coven run
          // --model` for THIS turn — don't rely on the PATCH to model-state
          // having persisted to the conversation file before this send (a
          // race). A no-session familiar pick uses next-message scope so the
          // first turn is deterministic without pinning the new chat; the
          // familiar PATCH supplies inheritance for later turns.
          ...(modelOverrideScopeForRequest === "runtime-default"
            ? { modelOverrideScope: "runtime-default" as const }
            : modelOverrideScopeForRequest === "next-message" && modelOverrideForRequest === ""
              ? {
                  modelOverride: "",
                  modelOverrideScope: "next-message" as const,
                }
              : modelOverrideForRequest && modelOverrideScopeForRequest
            ? {
                modelOverride: modelOverrideForRequest,
                modelOverrideScope: modelOverrideScopeForRequest,
              }
            : {}),
          // CHAT-D1-04: @-mentioned repo files ride with the root they are
          // relative to — resumed sessions don't resend projectRoot above.
          ...(outgoingMentions.length && mentionedFilesRootForRequest
            ? {
                mentionedFiles: outgoingMentions.slice(0, MAX_FILE_MENTIONS),
                mentionedFilesRoot: mentionedFilesRootForRequest,
              }
            : {}),
          // Branching: when regenerating or re-editing from a non-leaf
          // position, send the explicit parent so the server builds the new
          // turn off the right node rather than defaulting to the current
          // active leaf.
          ...(opts?.parentTurnId !== undefined ? {
            parentTurnId: turnsRef.current.find((turn) => turn.id === opts.parentTurnId)?.persistedTurnId
              ?? opts.parentTurnId,
          } : {}),
        }),
        signal: controller.signal,
      });
      clearTimeout(bridgeWaitNotice);
      // Read the refusal body once, before any branch below consumes it.
      const refusalBody = res.ok
        ? null
        : await res.clone().json().catch(() => null) as { code?: unknown; error?: unknown; fix?: unknown } | null;
      const refusalCode = refusalBody?.code;
      // A read-only project refuses a Build turn with 403, but the familiar can
      // still read this chat's project: nothing was revoked, so the transcript
      // and the retry stay (#6445).
      const accessLevelRefusal = refusalCode === "project_write_access_required";
      // A workspace grant can change after opening a draft. Let the author
      // keep that draft and retry with another authorized project.
      const firstSendRefusal = res.status === 403 && selectedProject?.workspaceFamiliarIds?.includes(familiar.id) && liveGeneration.sessionId === null
        ? refusalBody
        : null;
      const workspaceProjectRequired = firstSendRefusal?.code === "project_access_denied";
      if (accessGuard.revoked()) return;
      controller.signal.throwIfAborted();
      if ((res.status === 401 || (res.status === 403 && !workspaceProjectRequired)) && !accessLevelRefusal) {
        invalidateChatAccess({ sessionId: liveGeneration.sessionId ?? undefined, reason: "denied" });
        // A new chat says what was refused; a saved one shows its own notice.
        if (liveGeneration.sessionId === null && currentSessionRef.current === null
          && refusalCode === "project_access_denied" && typeof refusalBody?.error === "string" && refusalBody.error.trim()) {
          setError(refusalBody.error.trim());
        }
        // Give the person's own words back to this chat's message box, as a
        // draft they choose to send again. Retry and attachments stay dropped
        // with the refused request (#7104).
        const words = ownWords(request);
        const showing = currentDraftKeyRef.current === scopedDraftKey;
        if (words) {
          const draft = mergeDraft(words, (showing && inputRef.current?.value) || readComposerDraft(scopedDraftKey));
          if (showing) setInput(draft);
          writeComposerDraft(scopedDraftKey, draft);
        }
        if (showing && (outgoingAttachments.length || outgoingMentions.length)) {
          setRestoreNotice(words
            ? "Your message is back in the message box, but its files weren’t kept. Add them again before you send."
            : "The files with your message weren’t kept. Add them again before you send.");
        }
        // Keep the existing project repair action, without retaining the
        // rejected prompt as a retryable send or repainting its transcript.
        if (res.status === 403) {
          const message = await chatBridgeFailureMessage(res);
          if (/project_access_denied|project access denied|not registered/i.test(message)
            && currentSessionRef.current === liveGeneration.sessionId) {
            const failingRoot = (activeProjectRoot || session?.project_root || projectRoot || "").trim();
            setProjectAccessRoot(failingRoot || null);
          }
        }
      }
      if (accessGuard.revoked()) return;
      if (!res.ok) {
        // Read once, before the message below consumes the body.
        const refusalBody = res.status === 409 || res.status === 400
          ? await res.clone().json().catch(() => null) as Record<string, unknown> | null
          : null;
        const refusal = res.status === 409
          ? refusalBody as { blockingRunId?: unknown; code?: unknown; projectId?: unknown; error?: unknown; harness?: unknown } | null
          : null;
        const deliveredHandoff = refusal?.code === "handoff_already_delivered"
          ? refusal as { sessionId?: unknown; error?: unknown }
          : null;
        if (typeof deliveredHandoff?.sessionId === "string") {
          // Another device, or an earlier try, already delivered this handoff.
          // Nothing ran here, so show the original instead of an error (#6630).
          announce("This handoff was already sent. Opening its chat.");
          window.dispatchEvent(new CustomEvent("cave:agents-open-session", {
            detail: { sessionId: deliveredHandoff.sessionId, familiarId: familiar.id },
          }));
          return;
        }
        const message = await chatBridgeFailureMessage(res);
        let surfacedMessage = message;
        if (deliveredHandoff && typeof deliveredHandoff.error === "string") surfacedMessage = deliveredHandoff.error;
        // A runtime's own preflight refusal (#6857) is already user copy that
        // names the fix; show it without the bridge prefix and code.
        if ((refusal?.code === "runtime_signed_out" || refusal?.code === "runtime_outdated")
          && typeof refusal.error === "string" && refusal.error.trim()) {
          surfacedMessage = refusal.error.trim();
        }
        if (workspaceProjectRequired && typeof firstSendRefusal?.error === "string") {
          surfacedMessage = firstSendRefusal.error;
        }
        // Resending a model the server refused can only be refused again, so
        // Retry follows the composer and the composer catches up (#6419).
        const modelRefused = /model_runtime_mismatch|unsupported_model_override|unsupported_saved_model|invalid_saved_model|unroutable_opus5_selection/.test(message);
        const refusedModel = modelRefused
          ? refusalBody as { harness?: unknown; requestedModel?: unknown; desiredModel?: unknown } | null
          : null;
        // A delivered handoff can only be refused again, so it offers no Retry.
        setLastFailedSend(deliveredHandoff ? null : modelRefused ? forgetFailedSendModel(request) : request);
        if (modelRefused) void refreshModelState();
        // A 403 here is the project-access gate: the chat's cwd belongs to no
        // registered project the familiar can reach. Capture that cwd so the
        // error strip can offer a one-click "register + grant, then retry".
        if (
          res.status === 403 &&
          /project_access_denied|project access denied|not registered/i.test(message)
        ) {
          const failingRoot = (activeProjectRoot || session?.project_root || projectRoot || "").trim();
          setProjectAccessRoot(failingRoot || null);
        }
        // A 400 with project_root_unavailable means the folder itself is gone
        // (moved/deleted). The server's internal phrasing ("refusing to start a
        // homedir-scoped fallback session") is jargon, and Retry can never
        // succeed — swap in actionable copy + an Open-projects fix (cave-ivcc).
        if (res.status === 400 && /project_root_unavailable|projectRoot does not exist/i.test(message)) {
          const missingRoot = (activeProjectRoot || session?.project_root || projectRoot || "").trim();
          setProjectsFixNeeded(true);
          surfacedMessage =
            missingRoot
              ? `This chat's project folder is missing (${missingRoot}) — it may have been moved or deleted. Open Projects to fix its path, or pick a different project for this chat.`
              : "This chat's project folder is missing — it may have been moved or deleted. Open Projects to fix its path, or pick a different project for this chat.";
        }
        // The project's folder needs a person to confirm it (#6215): never
        // confirmed since folder pinning, or it now resolves somewhere else.
        // The server's copy names the project and the fix.
        if (
          res.status === 409 &&
          (refusal?.code === "project_root_unconfirmed" || refusal?.code === "project_root_moved")
        ) {
          const folderProjectId = refusedUnconfirmedProjectId(refusal);
          setProjectsFixNeeded(!folderProjectId);
          surfacedMessage = refusal.code === "project_root_moved"
            ? "This project’s folder now resolves somewhere else. Confirm its folder in project settings before starting chat."
            : folderProjectId
              ? confirmFolderInPlaceMessage()
              : "Confirm this project’s folder in project settings before starting chat. Projects added before folder pinning need this once.";
          setFolderConfirm(folderProjectId ? { projectId: folderProjectId, message: surfacedMessage } : null);
        }
        // Missing, unregistered, and newly revoked project contexts all need a
        // fresh choice. Retry alone cannot repair them, so route every stable
        // launch code through the same familiar-scoped picker, which gives the
        // message back for review (cave-yjnr, #7104).
        if (
          (res.status === 400 || res.status === 403) &&
          /project_root_required|project_not_registered|project_access_denied|projectRoot is required/i.test(
            message,
          )
        ) {
          setProjectRootRequired(true);
          if (!workspaceProjectRequired) {
            surfacedMessage =
              "This chat can’t run in its current project. Choose a project below that this familiar can access. Your message comes back to the message box, so you can check it and send it.";
          }
          reloadProjects();
        }
        // Access refusals get an in-place action that can clear them (#6445).
        if (isAccessRefusalCode(refusalCode)) {
          setAccessRefusal({
            code: refusalCode,
            requested: request.controls?.permissionMode ?? effectivePermissionMode,
            ruledOut: ruleOutMode(refusalCode, projectRootForRequest),
            fix: parseAccessBlockerFix(refusalBody?.fix),
          });
          if (refusalCode === "project_write_access_required") {
            const projectName = requestProject?.name;
            surfacedMessage = requestProject?.privateState
              // Write can't be given there, so it isn't offered (#7104).
              ? `${requestProject.name} holds Cave’s private state, so it stays read only for ${familiar.display_name} and this Build turn didn't run. Retry in Explore, or pick another project.`
              : projectName
              ? `${projectName} is read only for ${familiar.display_name}, so this Build turn didn't run. Give write access, or retry in Explore.`
              : `This project is read only for ${familiar.display_name}, so this Build turn didn't run. Retry in Explore, or give write access in Projects.`;
          }
        }
        // The server refused a second live turn for this chat. Nothing was
        // launched; the message is kept for Retry once the earlier run ends.
        if (res.status === 409 && /chat_run_active/.test(message) && liveGeneration.sessionId) {
          setEarlierRunSessionId(liveGeneration.sessionId);
          const blockingRunId = typeof refusal?.blockingRunId === "string" && refusal.blockingRunId.trim()
            ? refusal.blockingRunId : null;
          setEarlierRunId(blockingRunId);
          surfacedMessage = blockingRunId
            ? "This chat is still running an earlier turn, so your message was not sent. Stop the earlier turn, or wait for it to finish, then retry."
            : "This chat is still running an earlier turn, so your message was not sent. Wait for it to finish, then retry.";
        }
        // The message names the folder and the grant behind it; Projects is
        // where a project's grant changes.
        const overlapRefusal = refusal as {
          error?: unknown;
          reason?: unknown;
          overlap?: { source?: unknown; root?: unknown } | null;
        } | null;
        if (res.status === 409 && overlapRefusal?.reason === "cave_private_state_overlap") {
          if (typeof overlapRefusal.error === "string" && overlapRefusal.error.trim()) surfacedMessage = overlapRefusal.error;
          if (overlapRefusal.overlap?.source === "project" && typeof overlapRefusal.overlap.root === "string") {
            setPrivateStateProjectRoot(overlapRefusal.overlap.root);
          }
          // No grant to narrow: running the chat in another project is the way on.
          if (overlapRefusal.overlap?.source === "chat-folder" && typeof overlapRefusal.overlap.root === "string") {
            setPrivateStateChatFolder(overlapRefusal.overlap.root);
            setProjectRootRequired(true);
          }
        }
        setError(surfacedMessage);
        upsertTurnProgress(assistantId, {
          id: "connect",
          label: `Chat bridge rejected the request: ${message}`,
          status: "error",
        }, liveGeneration.sessionId, liveStreamMetadata(liveGeneration));
        markAssistantError(
          assistantId,
          liveGeneration.sessionId,
          liveStreamMetadata(liveGeneration),
        );
        if (deliveredHandoff) {
          updateLiveTurns((prev) => prev.map((turn) =>
            turn.id === assistantId ? { ...turn, handoffAlreadyDelivered: true } : turn),
          assistantId, undefined, liveGeneration.sessionId, liveStreamMetadata(liveGeneration));
        }
        // A local session refused before anything ran (#6095): the message
        // above is Cave's own copy and the whole reason.
        raiseDebugError({
          turnId: assistantId,
          // A signed-out runtime refused before any turn (#6857): keep its
          // code, so the strip offers the sign-in terminal, not only Retry.
          code: refusal?.code === "runtime_signed_out" || refusal?.code === "runtime_outdated" ? refusal.code
            // The title says which folder rule stopped it (#7104).
            : overlapRefusal?.reason === "cave_private_state_overlap" ? "cave_private_state_overlap"
            : deliveredHandoff ? "handoff_already_delivered"
            : `HTTP ${res.status}`,
          ...(isLocalCodexRefusalCode(refusal?.code) ? { localRefusal: refusal.code } : {}),
          // The runtime and model the server named, so the card can offer a
          // pair that fits instead of a Retry that is refused again (#7062).
          ...(typeof refusedModel?.harness === "string" ? { harness: refusedModel.harness } : {}),
          // A runtime's preflight refusal names it, so the card offers that
          // runtime's own update or sign-in (#7104).
          ...((refusal?.code === "runtime_outdated" || refusal?.code === "runtime_signed_out") && typeof refusal.harness === "string" ? { harness: refusal.harness } : {}),
          ...(refusedModel ? { model: cleanRefusedModel(refusedModel.requestedModel) ?? cleanRefusedModel(refusedModel.desiredModel) } : {}),
        });
        publishStreamHealth({
          type: "degrade",
          at: new Date().toISOString(),
          error: conciseStreamError(surfacedMessage, "Chat bridge request failed"),
        });
        return;
      }
      if (!res.body) {
        const message = "Chat bridge response did not include a stream";
        setError(message);
        setLastFailedSend(request);
        upsertTurnProgress(assistantId, {
          id: "connect",
          label: message,
          status: "error",
        }, liveGeneration.sessionId, liveStreamMetadata(liveGeneration));
        markAssistantError(
          assistantId,
          liveGeneration.sessionId,
          liveStreamMetadata(liveGeneration),
        );
        raiseDebugError({ turnId: assistantId, code: "NO_STREAM" });
        publishStreamHealth({
          type: "degrade",
          at: new Date().toISOString(),
          error: message,
        });
        return;
      }

      upsertTurnProgress(assistantId, {
        id: "connect",
        label: "Connected to chat bridge",
        status: "done",
      }, liveGeneration.sessionId, liveStreamMetadata(liveGeneration));
      let cursor = 0;
      const applyStreamEvent = (ev: StreamEvent, eventCursor: number | null) => {
        if (accessGuard.revoked()) return;
        if (eventCursor != null) {
          cursor = Math.max(cursor, eventCursor);
          pendingStreamHealthEvent = { cursor, at: new Date().toISOString() };
        }
        if (ev.kind === "done") {
          sawDone = true;
          streamFailed = Boolean(ev.isError);
        } else if (ev.kind === "error") {
          streamFailed = true;
        }
        if (ev.kind === "assistant_chunk") {
          // Hot path: buffer instead of committing per token.
          chunkCoalescer.push(ev.text);
        } else {
          // Ordering: buffered text must land before any progress /
          // attachment / done record derived from later frames.
          chunkCoalescer.flush();
          flushPendingStreamHealthEvent();
          // The resume route emits this marker when the bounded event ring
          // dropped output before our cursor. We can render the remaining tail,
          // but must still rehydrate after settle to restore the missing middle.
          if (ev.kind === "progress" && ev.id === "resume-gap") {
            needsTranscriptResync = true;
            publishStreamHealth({ type: "gap", at: new Date().toISOString() });
          }
          handleEvent(ev, assistantId, request, liveGeneration);
        }
      };
      const handleStreamFailure = (err: unknown) => {
        if (accessGuard.revoked()) return;
        // Apply any buffered streamed text FIRST — the handlers below read
        // t.text (e.g. the cancelled fallback label) and must see all of it.
        flushStreamUpdates();
        if ((err as Error)?.name === "AbortError" && sawDone) {
          publishStreamHealth({ type: "settle", at: new Date().toISOString() });
        } else if ((err as Error)?.name === "AbortError") {
          publishStreamHealth({ type: "stop", at: new Date().toISOString() });
          updateLiveTurns((prev) =>
            prev.map((t) =>
              t.id === assistantId
                ? settleStoppedTurn(t)
                : t,
            ),
            assistantId,
            undefined,
            liveGeneration.sessionId,
            { runId, streamHealth: generationStreamHealth },
          );
        } else {
          const message = conciseStreamError(err, "send failed");
          setError(message);
          setLastFailedSend(request);
          markAssistantError(
            assistantId,
            liveGeneration.sessionId,
            liveStreamMetadata(liveGeneration),
          );
          raiseDebugError({ turnId: assistantId });
          publishStreamHealth({
            type: "degrade",
            at: new Date().toISOString(),
            error: message,
          });
        }
      };
      let initialStreamError = "Initial stream ended before completion";
      const initialOutcome = await consumeSseCatchingNonAbort(
        res.body,
        applyStreamEvent,
        controller.signal,
        "Initial stream failed",
      );
      if (initialOutcome.ok) {
        cursor = Math.max(cursor, initialOutcome.cursor);
        sawDone = sawDone || initialOutcome.sawDone;
      } else if (initialOutcome.aborted) {
        handleStreamFailure(initialOutcome.error);
        return;
      } else {
        initialStreamError = initialOutcome.message;
      }

      let recoveryError: string | null = null;
      if (!sawDone && !controller.signal.aborted) {
        flushStreamUpdates();
        publishStreamHealth({
          type: "resume",
          at: new Date().toISOString(),
          error: initialStreamError,
        });
        const recoveryOutcome = await fetchRecoverySseCatchingNonAbort(
          runId,
          cursor,
          controller.signal,
          (status) => {
            if (status === 401 || status === 403) {
              invalidateChatAccess({ sessionId: liveGeneration.sessionId ?? undefined, reason: "denied" });
            }
            return accessGuard.revoked();
          },
          applyStreamEvent,
        );
        if (recoveryOutcome.ok) {
          if (recoveryOutcome.revoked) return;
          cursor = Math.max(cursor, recoveryOutcome.cursor);
          sawDone = sawDone || recoveryOutcome.sawDone;
          recoveryError = recoveryOutcome.recoveryError;
        } else if (recoveryOutcome.aborted) {
          handleStreamFailure(recoveryOutcome.error);
          return;
        } else {
          recoveryError = recoveryOutcome.message;
        }
      }
      flushStreamUpdates();
      if (sawDone) {
        publishStreamHealth({ type: "settle", at: new Date().toISOString() });
      } else if (!controller.signal.aborted) {
        // The buffer can have been reaped after the server persisted its reply
        // (or the server may have restarted). Re-run history loading once this
        // owner releases its live snapshot so the screen still catches up.
        needsTranscriptResync = true;
        publishStreamHealth({
          type: "degrade",
          at: new Date().toISOString(),
          error: recoveryError ?? initialStreamError,
        });
      }
    }, (err) => {
      if (accessGuard.revoked()) return;
      // Apply any buffered streamed text FIRST — the handlers below read
      // t.text (e.g. the cancelled fallback label) and must see all of it.
      flushStreamUpdates();
      if ((err as Error)?.name === "AbortError" && sawDone) {
        publishStreamHealth({ type: "settle", at: new Date().toISOString() });
      } else if ((err as Error)?.name === "AbortError") {
        publishStreamHealth({ type: "stop", at: new Date().toISOString() });
        updateLiveTurns((prev) =>
          prev.map((t) =>
            t.id === assistantId
              ? settleStoppedTurn(t)
              : t,
          ),
          assistantId,
          undefined,
          liveGeneration.sessionId,
          { runId, streamHealth: generationStreamHealth },
        );
      } else {
        const message = conciseStreamError(err, "send failed");
        setError(message);
        setLastFailedSend(request);
        markAssistantError(
          assistantId,
          liveGeneration.sessionId,
          liveStreamMetadata(liveGeneration),
        );
        raiseDebugError({ turnId: assistantId });
        publishStreamHealth({
          type: "degrade",
          at: new Date().toISOString(),
          error: message,
        });
      }
    }),
    () => {
      clearTimeout(bridgeWaitNotice);
      accessGuard.dispose();
      attentionSettlement.reconcileIfNeeded();
      // All terminal exits — HTTP rejection, missing body, exhausted recovery,
      // abort, and stream exceptions — reach here. Calling
      // onCreationRunTerminated unconditionally is safe: it removes only
      // unbound pending entries and preserves bound session retry ones.
      creationRefreshStateRef.current = onCreationRunTerminated(creationRefreshStateRef.current, liveGeneration.runId);
      // Always retire THIS generation's registry entry (keyed by session).
      clearLiveChatGenerationAliases(liveGeneration.sessionAliases, runId);
      if (!accessGuard.revoked() && needsTranscriptResync && liveGeneration.sessionId === currentSessionRef.current) {
        setHistoryRetryKey((k) => k + 1);
      }
      // But only tear down the SHARED stream wiring if we still own it. After a
      // thread switch + a second send, a settling *background* stream must not
      // null the newer stream's abort controller / stop keys or re-enable the
      // composer — otherwise the newer response's Stop button goes dead and the
      // composer falsely unlocks mid-stream. `controller` is this send's own
      // AbortController (assigned to abortRef.current when the stream started).
      if (abortRef.current === controller) {
        streamOwnerRef.current = false;
        abortRef.current = null;
        stopKeysRef.current = { runId: null, sessionId: null };
        setBusy(false);
        // Deliver exactly one follow-up only after a natural, successful
        // completion. Failed and deliberately stopped turns leave the queue
        // intact, so a correction never runs unexpectedly after a bad turn.
        if (sawDone && !streamFailed && !controller.signal.aborted) {
          drainNextQueuedMessage();
        }
      }
    });
  };

  const cancelSend = () => {
    if (followingRun) {
      // A reloaded tab owns neither the session alias nor a local controller.
      // A delayed click may only address the run shown when it was clicked.
      if (!observedRun?.runId) {
        announce("Stop is unavailable for this turn.", "polite");
        return;
      }
      void fetch("/api/chat/stop", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ runId: observedRun.runId }),
      }).then(res => {
        if (!res.ok) throw new Error();
        announce("Stop requested.", "polite");
      }).catch(() => announce("Stop could not be confirmed.", "assertive"));
      return;
    }
    const { runId, sessionId } = stopKeysRef.current;
    if (runId || sessionId) {
      // Deliberate Stop is an explicit server call (kills the harness and
      // persists the honest cancelled record); the abort below only tears
      // down this client's stream.
      void fetch("/api/chat/stop", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          ...(runId ? { runId } : {}),
          ...(sessionId ? { sessionId } : {}),
        }),
      }).catch(() => {
        /* best-effort — the server's detach cap still bounds the run */
      });
    }
    abortRef.current?.abort();
    announce("Response stopped.", "polite");
  };

  // Stop an earlier run of this chat that the server still holds but this
  // view does not track (409 chat_run_active). A stopping run no longer
  // blocks a new turn, so Retry can send the preserved message.
  const stopEarlierRun = async () => {
    const sessionId = earlierRunSessionId;
    const runId = earlierRunId;
    if (!sessionId || !runId) return;
    const errorVersion = ++earlierRunErrorVersionRef.current;
    setEarlierRunSessionId(null);
    setEarlierRunId(null);
    const reportStopUnconfirmed = () => {
      if (currentSessionRef.current !== sessionId || earlierRunErrorVersionRef.current !== errorVersion) return;
      setEarlierRunSessionId(sessionId);
      setEarlierRunId(runId);
      const outcome = "Couldn’t confirm that the earlier turn stopped. Try again in a moment.";
      setError(outcome);
      announce(outcome, "polite");
    };
    await runWithCatch(async () => {
      const res = await fetch("/api/chat/stop", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ runId }),
      });
      const json = (await res.json().catch(() => null)) as { stopped?: unknown; queued?: unknown } | null;
      if (!res.ok || typeof json?.stopped !== "boolean") {
        reportStopUnconfirmed();
        return;
      }
      if (currentSessionRef.current !== sessionId || earlierRunErrorVersionRef.current !== errorVersion) return;
      const outcome = json?.stopped === true
        ? "Stopped the earlier turn. Retry to send your message."
        : json.queued === true
          ? "Stop requested for the earlier turn. Retry to send your message."
          : "The earlier turn has already ended. Retry to send your message.";
      setError(outcome);
      announce(outcome, "polite");
    }, () => {
      reportStopUnconfirmed();
    });
  };

  // "Start a task" tail end: the first send's "session" event hands over the
  // session id, and the card follows the chat. Fire-and-forget — a failed card
  // create must never disturb the running stream.
  const createLinkedTaskCard = async (forSessionId: string, promptText: string) => {
    const firstLine = promptText.split("\n")[0]?.trim() ?? "";
    const title = (firstLine.length > 80 ? `${firstLine.slice(0, 79)}…` : firstLine) || "New task";
    await runWithCatch(async () => {
      const res = await fetch("/api/board", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          title,
          familiarId: familiar.id,
          projectId: resolvedProjectId !== NO_PROJECT_ID ? resolvedProjectId : null,
          cwd: activeProjectRoot || null,
          sessionId: forSessionId,
          status: "running",
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok || !json.card) {
        announce("Could not create the task card — the chat continues unlinked.", "assertive");
        return;
      }
      publishBoardChanged();
      const card = json.card as Card;
      const task = {
        id: card.id,
        title: card.title,
        status: card.status,
        priority: card.priority,
        lifecycle: card.lifecycle,
        labels: card.labels,
        cwd: card.cwd,
        projectId: card.projectId ?? null,
        notes: card.notes?.trim() || null,
      };
      // Optimistic: the Task chip appears now; the conversation reload keeps it.
      setLinkedContext((prev) =>
        prev?.task ? prev : { task, tasks: [task, ...(prev?.tasks ?? [])], github: prev?.github ?? [] },
      );
      announce("Task card created and linked to this chat.");
    }, () => {
      announce("Could not create the task card — the chat continues unlinked.", "assertive");
    });
  };

  return {
    sendRaw,
    cancelSend,
    stopEarlierRun,
    createLinkedTaskCard,
  };
}
