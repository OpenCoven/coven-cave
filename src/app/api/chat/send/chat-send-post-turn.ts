import { homedir } from "node:os";
import { agyRefusalEndedTurnText } from "@/lib/agy-chat";
import { defaultChatTitleForSession } from "@/lib/cave-chat-titles";
import { recordSessionFamiliar, type loadConfig } from "@/lib/cave-config";
import {
  type ChatTurn,
  loadConversation,
  saveConversation,
  stripConversationStubTurn,
  withConversationLock,
} from "@/lib/cave-conversations";
import { extractAgentAttachmentMarkers, type ChatAttachment } from "@/lib/chat-attachments";
import {
  boundaryNotice,
  recordBoundaryViolations,
  type createBoundarySentinel,
} from "@/lib/chat-boundary-sentinel";
import {
  cleanModelId,
  modelApplicationForHarness,
  modelApplicationFromRun,
  modelRejectionInError,
  USAGE_LIMIT_APPLICATION_REASON,
} from "@/lib/chat-model-state";
import { latestPrUrlFromText } from "@/lib/chat-pr-link";
import type { ChatResponseMetadata } from "@/lib/chat-response-metadata";
import type { resolveRuntimeHandoff } from "@/lib/chat-runtime-handoff";
import { toPersistedTools, type ToolCallTracker } from "@/lib/chat-tool-events";
import type { claudeFastTracker } from "@/lib/claude-fast-mode";
import { covenHome } from "@/lib/coven-paths";
import { emptyReplyText } from "@/lib/empty-reply";
import type { SshFamiliarRuntime } from "@/lib/familiar-runtime";
import type { grokSandboxProfileForPermission } from "@/lib/grok-build";
import type { resolveGrokCompatibility } from "@/lib/grok-compatibility";
import type { hermesApiConfig } from "@/lib/hermes-responses-stream";
import type { appliedModelControls } from "@/lib/model-control-capabilities";
import type { resolveOpenCodeCompatibility } from "@/lib/opencode-compatibility";
import { projectTextOffsets } from "@/lib/project-text-offsets";
import { parseAgentAttachments } from "@/lib/server/agent-attachments";
import type { ReasoningBlockTracker } from "@/lib/server/chat-reasoning-projection";
import {
  markChatRunProjectionSettled,
  unregisterChatRun,
  type ChatRunHandle,
} from "@/lib/server/chat-stop-registry";
import type { RunBufferHandle } from "@/lib/server/chat-stream-buffer";
import { captureWorkBranch, cwdFromConversationRuntime } from "@/lib/server/chat-work-branch";
import type { InferenceLaunchPlan } from "@/lib/server/inference-launch-plan";
import {
  type LegacyReasoningStreamProjection,
  projectLegacyAssistantText,
  projectLegacyToolOffsets,
} from "@/lib/server/legacy-reasoning-projection";
import { sweepStuckCreatedSessions } from "@/lib/server/stuck-created-sweep";
import { emitSessionFinishedItem } from "@/lib/session-finished-inbox-emit";
import type { StreamEvent } from "@/lib/stream-events";
import { cleanupStagedAttachmentFiles } from "./chat-send-attachments";
import {
  attentionClearOperationForTurn,
  autoNameSessionFromFirstExchange,
  finalizeRuntimeHandoff,
  maybeAutoRenameFromContext,
  prepareAttentionRequest,
  setDefaultStubTitleAuto,
  sleep,
  type LocalRuntimePlan,
  type SendBody,
} from "./chat-send-helpers";
import type { ChatSendLaunchFailure, ChatSendTurnResult } from "./chat-send-line-parsers";
import {
  persistedTurnControls,
  persistSendModelIntent,
  type resolveSendModelMetadata,
  turnRetryModel,
} from "./chat-send-models";
import type { prepareCopilotChatRouting } from "./copilot-routing";

export interface ChatSendPostTurnContext {
  body: SendBody;
  config: Awaited<ReturnType<typeof loadConfig>>;
  binding: { harness: string };
  existingConversation: Awaited<ReturnType<typeof loadConversation>>;
  runHandle: ChatRunHandle;
  runBuffer: RunBufferHandle | null;
  displayProjection: LegacyReasoningStreamProjection;
  assistantText: string;
  result: ChatSendTurnResult;
  launchFailure: ChatSendLaunchFailure | null;
  startedThenStopped: ReadonlySet<string>;
  agyRefusalTitle: string | null;
  stderrTail: string[];
  stdoutErrTail: string[];
  relayedErrTail: string[];
  sessionId: string | null;
  sshRuntime: SshFamiliarRuntime | null;
  cwd: string;
  harnessPrompt: string;
  promptText: string;
  turnSpawnStartMs: number;
  boundarySentinel: ReturnType<typeof createBoundarySentinel> | null;
  openCodeDirect: boolean;
  openCodeCompatibility: Awaited<ReturnType<typeof resolveOpenCodeCompatibility>> | null;
  openCodeLaunchModel: string | null;
  openCodeModelRejected: boolean;
  openCodeNativeResumeUsed: boolean;
  openCodeUnrecordedResume: boolean;
  openCodeSessionId: string | null;
  grokDirect: boolean;
  grokCompatibility: Awaited<ReturnType<typeof resolveGrokCompatibility>> | null;
  grokLaunchModel: string | null;
  grokForwardModel: string | null;
  grokSessionId: string | null;
  grokSandboxProfile: ReturnType<typeof grokSandboxProfileForPermission>;
  agyDirect: boolean;
  agyConversationId: string | null;
  codexDirect: boolean;
  codexSessionId: string | null;
  hermesDirect: boolean;
  hermesApi: ReturnType<typeof hermesApiConfig>;
  hermesLaunchModel: string | null;
  hermesResponseId: string | null;
  copilotStream: Awaited<ReturnType<typeof prepareCopilotChatRouting>>["spec"];
  localRuntimePlan: LocalRuntimePlan | null;
  forwardModel: string | null;
  desiredModel: string | null;
  forwardFastMode: boolean;
  confirmedModel: string | null;
  runtimeUsageLimit: "quota" | "rate" | null;
  fastTracker: ReturnType<typeof claudeFastTracker> | null;
  appliedModelControlValues: ReturnType<typeof appliedModelControls>;
  responseMetadata: ChatResponseMetadata;
  modelState: ReturnType<typeof resolveSendModelMetadata>["modelState"];
  grantedProjectRoots: string[];
  resolvedFamiliarWorkspace: string | null | undefined;
  covenBackedProcessFailed: boolean;
  claudeSignInNotice: boolean;
  runtimeProcessReason: string;
  stubWrite: Promise<unknown> | null;
  pendingUserTurnId: string;
  ownsFirstExchangeTitle: boolean;
  persistedAttachments: ChatAttachment[];
  priorAttemptTools: ReturnType<ToolCallTracker["snapshot"]>;
  toolTracker: ToolCallTracker;
  priorAttemptReasoning: ReturnType<ReasoningBlockTracker["snapshot"]>;
  reasoningTracker: ReasoningBlockTracker;
  replyLaunchId: string | null | undefined;
  persistedCompatibilityDiagnostics: NonNullable<ChatTurn["progress"]>;
  untaggedChat: boolean;
  runtimeHandoff: ReturnType<typeof resolveRuntimeHandoff> | null;
  inferencePlan: InferenceLaunchPlan;
  runtimeAccessFingerprint: string;
  detachKillTimer: ReturnType<typeof setTimeout> | null;
  attachmentFilePaths: ReadonlyMap<number, string>;
  push: (incoming: StreamEvent) => void;
  pushProgress: (
    id: string,
    label: string,
    status: "running" | "done" | "notice" | "error",
    detail?: string,
    durationMs?: number,
  ) => void;
  settleUnfinishedTools: () => void;
  close: () => void;
}

export async function finalizeChatSendTurn(ctx: ChatSendPostTurnContext): Promise<void> {
  const {
    body,
    config,
    binding,
    existingConversation,
    runHandle,
    runBuffer,
    displayProjection,
    result,
    launchFailure,
    startedThenStopped,
    agyRefusalTitle,
    stderrTail,
    stdoutErrTail,
    relayedErrTail,
    sessionId,
    sshRuntime,
    cwd,
    harnessPrompt,
    promptText,
    turnSpawnStartMs,
    boundarySentinel,
    openCodeDirect,
    openCodeCompatibility,
    openCodeLaunchModel,
    openCodeModelRejected,
    openCodeNativeResumeUsed,
    openCodeUnrecordedResume,
    openCodeSessionId,
    grokDirect,
    grokCompatibility,
    grokLaunchModel,
    grokForwardModel,
    grokSessionId,
    grokSandboxProfile,
    agyDirect,
    agyConversationId,
    codexDirect,
    codexSessionId,
    hermesDirect,
    hermesApi,
    hermesLaunchModel,
    hermesResponseId,
    copilotStream,
    localRuntimePlan,
    forwardModel,
    desiredModel,
    forwardFastMode,
    confirmedModel,
    runtimeUsageLimit,
    fastTracker,
    appliedModelControlValues,
    responseMetadata,
    modelState,
    grantedProjectRoots,
    resolvedFamiliarWorkspace,
    covenBackedProcessFailed,
    claudeSignInNotice,
    runtimeProcessReason,
    stubWrite,
    pendingUserTurnId,
    ownsFirstExchangeTitle,
    persistedAttachments,
    priorAttemptTools,
    toolTracker,
    priorAttemptReasoning,
    reasoningTracker,
    replyLaunchId,
    persistedCompatibilityDiagnostics,
    untaggedChat,
    runtimeHandoff,
    inferencePlan,
    runtimeAccessFingerprint,
    detachKillTimer,
    attachmentFilePaths,
    push,
    pushProgress,
    settleUnfinishedTools,
    close,
  } = ctx;

  let { assistantText } = ctx;

  // User-initiated cancellation via /api/chat/stop. Transport abort (reload,
  // closed tab) is NOT a cancel: the turn ran to completion and persists
  // as a normal reply the client recovers on resync.
  const cancelledByUser = runHandle.stopRequested;
  if (cancelledByUser) displayProjection.interrupt();
  if (cancelledByUser) {
    if (!assistantText.trim()) assistantText = "(cancelled)";
    result.is_error = false;
  } else if (!assistantText.trim() && !launchFailure) {
    if (agyRefusalTitle) {
      // A refusal, not a setup problem: no setup recovery or /doctor
      // hint. The reply names the refusal itself, so it still reads
      // right in a reloaded transcript without the live card (#7104).
      pushProgress("assistant-output", "Ended after a refused action", "notice", binding.harness, result.duration_ms);
      assistantText = agyRefusalEndedTurnText(agyRefusalTitle);
      push({ kind: "assistant_chunk", text: assistantText });
    } else {
      // Empty-response diagnostic: when the harness reports done but never
      // produced assistant text, the user otherwise sees a silent empty
      // bubble. Synthesize a short explanation so they know what to do.
      const harness = binding.harness;
      const durMs = result.duration_ms;
      const tailSource = stderrTail.length ? stderrTail : stdoutErrTail;
      // No adapter designates raw process diagnostics as display content.
      // They remain private inputs to existing recovery classification.
      const diagnostic = emptyReplyText(harness, { errored: result.is_error === true, diagnosticWithheld: tailSource.length > 0 });
      pushProgress("assistant-output", "No assistant text returned", "error", harness, durMs);
      assistantText = diagnostic;
      result.is_error = true;
      push({ kind: "assistant_chunk", text: diagnostic });
      push({ kind: "error", code: "harness_empty_response", message: "The runtime returned no reply. Check its setup, then retry.", harness });
    }
  }

  // Created-row leak sweep (bd cave-p08l): `coven run` registers the
  // daemon session row before launching the harness, and the row's id
  // only reaches this route via the stream handshake. A spawn that dies
  // pre-handshake (fork exhaustion, missing adapter) strands the row in
  // "created" forever — the daemon has no reaper. When a NEW chat's turn
  // ends without ever learning a session id, reap the rows this turn
  // provably registered: same spawn cwd, created inside the turn window,
  // title == this turn's prompt head. Best-effort; never fails the turn.
  if (!cancelledByUser && !body.sessionId && !sessionId && !sshRuntime) {
    const swept = await sweepStuckCreatedSessions({
      cwd,
      prompt: harnessPrompt,
      sinceMs: turnSpawnStartMs - 5000,
    });
    if (swept.length > 0) {
      pushProgress(
        "created-sweep",
        `Cleaned up ${swept.length} orphaned session ${swept.length === 1 ? "row" : "rows"}`,
        "done",
        swept.join(", "),
      );
    }
  }

  // Boundary sentinel readout: one non-blocking notice per turn listing
  // the out-of-boundary paths the harness touched, plus a recorded
  // reminder that steers the conversation's next turn. Nothing here
  // interrupts or fails the turn — enforcement is observe → surface →
  // steer, not kill.
  const boundaryViolations = boundarySentinel?.violations() ?? [];
  if (boundaryViolations.length > 0) {
    const boundarySessionId = body.sessionId ?? sessionId;
    if (boundarySessionId) {
      recordBoundaryViolations(boundarySessionId, boundaryViolations);
    }
    const notice = boundaryNotice(boundaryViolations, { home: homedir(), privateRoot: covenHome() });
    pushProgress(notice.id, notice.label, "error", notice.detail);
  }

  // Agent-produced inline attachments: pull `coven:attachment` marker
  // blocks out of the reply, resolve+read the referenced files (allowlist
  // -guarded, size-capped), and strip the markers from the text. Stream the
  // attachments so the live turn renders file chips, and reuse them on the
  // persisted assistant turn so they survive reload. `cleanedAssistantText`
  // is the marker-free text that gets persisted (the client also strips
  // markers from the live-streamed text for parity — see chat-view).
  // Plain compatibility fallback has no structured boundary that permits
  // us to normalize provider text. Preserve its leading indentation and
  // trailing blank lines in the durable transcript as well as the live
  // stream; other harnesses retain their established trim behavior.
  const displayAssistantText = projectLegacyAssistantText(assistantText, cancelledByUser || result.is_error);
  const assistantTextForPersistence = (openCodeDirect && openCodeCompatibility?.mode === "plain") || (grokDirect && grokCompatibility?.mode === "plain")
    ? displayAssistantText
    : displayAssistantText.trim();
  const { text: cleanedAssistantText, attachments: agentAttachments } =
    (openCodeDirect && openCodeCompatibility?.mode === "plain") || (grokDirect && grokCompatibility?.mode === "plain")
      ? { text: assistantTextForPersistence, attachments: [] }
      : parseAgentAttachments(assistantTextForPersistence, {
          allowedRoots: sshRuntime
            ? []
            : [
                cwd,
                ...grantedProjectRoots,
                ...(resolvedFamiliarWorkspace ? [resolvedFamiliarWorkspace] : []),
              ],
        });
  for (const attachment of agentAttachments) {
    push({ kind: "attachment", attachment });
  }

  // Persist under the STABLE conversation id. The harness's per-turn id
  // is tracked on the file for the next resume but never becomes the
  // conversation's identity — keying off it created a new conversation
  // file (and sidebar entry) for every resumed turn.
  // A Grok resume can fail before producing a native event. In that case
  // `sessionId` is Cave's stable conversation id, not a CLI resume id;
  // do not overwrite the previous native id (or record a changed sandbox
  // profile) and accidentally let a later read turn resume the old full
  // access session.
  const harnessSessionId = agyDirect
    // A turn that failed before AGY's init (an unknown model, a sign-in
    // failure) leaves the previous conversation id untouched.
    ? agyConversationId ?? existingConversation?.harnessSessionId ?? null
    : grokDirect
    ? grokSessionId
    : openCodeDirect
      // Plain output has no new native id to announce, but a token is
      // reusable only when this attempt actually forwarded it. A fresh
      // compatibility fallback must invalidate an older native session.
      ? openCodeSessionId ?? (openCodeNativeResumeUsed
        ? existingConversation?.harnessSessionId ?? (!existingConversation ? body.sessionId : undefined)
        : undefined)
      : codexDirect
        // Direct Codex resumes keep the same thread id; a turn that never
        // reached thread.started retains the prior native id untouched.
        ? codexSessionId ?? existingConversation?.harnessSessionId ?? null
      : hermesDirect && hermesApi
        ? !result.is_error && hermesResponseId
          ? hermesResponseId
          : existingConversation?.harnessSessionId ?? null
      : sessionId;
  // OpenCode reports success without a resolved model. Keep the launch
  // setting distinct from runtime identity, including after a successful exit.
  if (openCodeDirect && openCodeLaunchModel && forwardModel) {
    const application = modelApplicationForHarness(openCodeModelRejected
      ? { failed: true } : { supported: true });
    responseMetadata.modelApplicationState = application.state;
    responseMetadata.modelApplicationReason = openCodeModelRejected
      ? application.reason
      : runtimeUsageLimit === "quota"
        ? USAGE_LIMIT_APPLICATION_REASON
        : "OpenCode received the selected model; the resolved model was not reported.";
    modelState.applicationState = application.state;
    modelState.reason = responseMetadata.modelApplicationReason;
  }
  // `coven run` can echo the forwarded model in system.init before it has
  // started the downstream harness. That establishes argv forwarding, not
  // downstream acceptance, so keep the model pending unless the error
  // itself safely identifies a rejected model. The validated native
  // assistant model report, when available, establishes downstream identity.
  else if (localRuntimePlan?.runner === "coven" && forwardModel) {
    // A usage limit is checked first: its prose can read "model
    // unavailable", but the id was accepted, so the model stays pending.
    const rejected = result.is_error === true && !runtimeUsageLimit && modelRejectionInError(
      [...stderrTail, ...stdoutErrTail, ...relayedErrTail].join("\n"),
    );
    const confirmed = !result.is_error && confirmedModel != null && responseMetadata.runtimeIdentity?.model != null;
    const application = modelApplicationForHarness(
      rejected
        ? { failed: true }
        : confirmed
          ? { supported: true, confirmed: true }
          : { supported: true },
    );
    if (confirmed) responseMetadata.confirmedModel = confirmedModel ?? undefined;
    responseMetadata.modelApplicationState = application.state;
    responseMetadata.modelApplicationReason = rejected
      ? application.reason
      : confirmed
        ? application.reason
        : runtimeUsageLimit === "quota"
          ? USAGE_LIMIT_APPLICATION_REASON
          : "Coven forwarded the selected model; downstream acceptance was not confirmed.";
    modelState.applicationState = application.state;
    modelState.reason = responseMetadata.modelApplicationReason;
  }
  // Direct/native runtime echoes can identify the resolved model. A
  // successful run confirms it; a model rejection becomes failed rather
  // than incorrectly reporting the selected model as applied.
  else if (confirmedModel) {
    const run = modelApplicationFromRun({
      confirmedModel,
      isError: result.is_error === true,
      errorText: [...stderrTail, ...stdoutErrTail, ...relayedErrTail].join("\n"),
    });
    const application = modelApplicationForHarness(run);
    // The recorded verdict covers text the tails withhold (Claude's
    // synthetic notice never enters a tail), so it also sets the reason.
    const reason = run?.reason
      ?? (result.is_error && runtimeUsageLimit === "quota" && application.state === "pending"
        ? USAGE_LIMIT_APPLICATION_REASON
        : application.reason);
    if (!result.is_error) responseMetadata.confirmedModel = confirmedModel;
    responseMetadata.modelApplicationState = application.state;
    responseMetadata.modelApplicationReason = reason;
    modelState.applicationState = application.state;
    modelState.reason = reason;
  }
  const claudeFast = fastTracker?.result();
  if (claudeFast) responseMetadata.claudeFast = claudeFast;
  // Claude can take the request and still reply at the usual speed, so Fast
  // counts as applied only when Claude says the reply ran fast.
  const { performance: _appliedSpeed, ...otherAppliedControls } = appliedModelControlValues;
  void _appliedSpeed;
  const confirmedControls = forwardFastMode && claudeFast?.served !== "fast"
    ? otherAppliedControls
    : appliedModelControlValues;
  if (!result.is_error && Object.keys(confirmedControls).length > 0) {
    responseMetadata.appliedControls = confirmedControls;
  }
  const routedTurnModel = copilotStream
    ? cleanModelId(desiredModel)
    : grokDirect
      ? grokLaunchModel
        ? grokForwardModel
        : null
      : openCodeDirect
        ? openCodeLaunchModel
          ? forwardModel
          : null
        : hermesDirect
          ? hermesLaunchModel
            ? forwardModel
            : null
          : forwardModel && forwardModel !== desiredModel
            ? desiredModel
            : forwardModel;
  responseMetadata.retryModel = turnRetryModel({
    requestedModel: body.modelOverride,
    confirmedModel: responseMetadata.confirmedModel,
    routedModel: routedTurnModel,
  });
  const finalSessionId = body.sessionId && !openCodeUnrecordedResume
    ? body.sessionId
    : sessionId;
  // Always settle the live chip before `done`, even if a malformed or
  // early-exiting harness never supplied a session id and therefore has
  // no conversation file to persist.
  settleUnfinishedTools();
  // Preflight/spawn failures never produced a real assistant response, so
  // preserve the established no-transcript behavior for them. A Coven
  // child that did start and then failed is different: persist a
  // clearly marked failure when the conversation already has an id, so a
  // reload retains the safe exit diagnostics instead of looking complete.
  // So is any runtime that started and then stopped: what it wrote is
  // kept, or the reason is, so a reload shows neither a lost reply nor a
  // message nothing answered (#7104).
  const persistCovenProcessFailure = Boolean(
    finalSessionId && launchFailure && (
      covenBackedProcessFailed || claudeSignInNotice || (result.is_error && runtimeProcessReason !== "unknown")
      || (result.is_error && (assistantText.trim() || startedThenStopped.has(launchFailure.code)))
    ),
  );
  let persistedTurnId: string | undefined;
  if (finalSessionId && (!launchFailure || persistCovenProcessFailure)) {
    try {
      pushProgress("save-transcript", "Saving transcript", "running");
      await recordSessionFamiliar(finalSessionId, body.familiarId);
      // Settle any in-flight stub write first so it can never race (and
      // clobber) the authoritative transcript saved below.
      if (stubWrite) await stubWrite;

      const isFirstExchange = await withConversationLock(finalSessionId, async () => {
        const existing = await loadConversation(finalSessionId);
        // First-turn visibility (cave-0g2x): drop the announce-time stub turn
        // so the authoritative user turn below re-lands under the same id.
        // True only when this run's stub created the conversation, which keeps
        // first-exchange behaviors (auto-naming) firing for new chats.
        const hadFirstTurnStub = existing
          ? stripConversationStubTurn(existing, pendingUserTurnId)
          : false;
        const firstExchange =
          ownsFirstExchangeTitle && (!existing || hadFirstTurnStub);
        const now = new Date().toISOString();
        const userTurnId = pendingUserTurnId;
        const assistantTurnId = crypto.randomUUID();
        const chatTitle = existing?.title ?? defaultChatTitleForSession(finalSessionId);
        if (!existing && ownsFirstExchangeTitle) {
          await setDefaultStubTitleAuto(finalSessionId, chatTitle);
        }
        // Branching: when the client passes parentTurnId, the new user turn is
        // parented there (its prior sibling stays in the tree). For a normal
        // (non-branch) send, fall back to the prior activeLeafId so the
        // conversation stays a linear chain identical to the pre-branching
        // behaviour. First turn of a new chat gets null (no parent).
        const branchParentId =
          body.parentTurnId !== undefined ? body.parentTurnId : existing?.activeLeafId ?? null;
        const userTurn: ChatTurn = {
          id: userTurnId,
          role: "user",
          text: promptText,
          ...(persistedAttachments.length ? { attachments: persistedAttachments } : {}),
          ...attentionClearOperationForTurn(body.runId),
          ...persistedTurnControls(body, responseMetadata.retryModel),
          createdAt: now,
          ...(branchParentId != null ? { parentId: branchParentId } : {}),
        };
        // Persist the turn's tool rows: the live chips exist only in client
        // state fed by SSE; without this, refresh/chat-switch loses them.
        // Map stream offsets through every persistence text transformation,
        // including attachment/attention removal and whitespace cleanup.
        const persistedAssistantText = persistCovenProcessFailure && !cleanedAssistantText
          ? launchFailure!.message
          : cleanedAssistantText;
        const assistantCreatedAt = new Date().toISOString();
        const covenAttention = prepareAttentionRequest({
          text: persistedAssistantText,
          sessionId: finalSessionId,
          turnId: assistantTurnId,
          requestedAt: assistantCreatedAt,
          incomplete: cancelledByUser || result.is_error,
        });
        const projectPersistedText = (text: string) => prepareAttentionRequest({
          text: (openCodeDirect && openCodeCompatibility?.mode === "plain") || (grokDirect && grokCompatibility?.mode === "plain")
            ? text : extractAgentAttachmentMarkers(text.trim()).text,
          sessionId: finalSessionId, turnId: assistantTurnId, requestedAt: assistantCreatedAt,
          incomplete: cancelledByUser || result.is_error,
        }).text;
        const persistedTools = toPersistedTools(projectTextOffsets(
          projectLegacyToolOffsets([...priorAttemptTools, ...toolTracker.snapshot()], assistantText),
          displayAssistantText, covenAttention.text, projectPersistedText,
        ), 0);
        const persistedReasoning = projectTextOffsets(
          projectLegacyToolOffsets([...priorAttemptReasoning, ...reasoningTracker.snapshot()], assistantText),
          displayAssistantText, covenAttention.text, projectPersistedText,
        ).slice(0, 64);
        const assistantTurn: ChatTurn = {
          id: assistantTurnId,
          ...(replyLaunchId && !result.is_error && !cancelledByUser ? { replyLaunchId } : {}),
          role: "assistant",
          text: covenAttention.text,
          ...(agentAttachments.length ? { attachments: agentAttachments } : {}),
          createdAt: assistantCreatedAt,
          durationMs: result.duration_ms,
          isError: result.is_error,
          ...(cancelledByUser ? { cancelled: true } : {}),
          ...(result.usage ? { usage: result.usage } : {}),
          ...(result.costUsd !== undefined ? { costUsd: result.costUsd } : {}),
          ...(persistedTools ? { tools: persistedTools } : {}),
          reasoningBlocks: persistedReasoning,
          ...(persistedCompatibilityDiagnostics.length
            ? { progress: persistedCompatibilityDiagnostics }
            : {}),
          parentId: userTurnId,
          responseMetadata: covenAttention.request
            ? { ...responseMetadata, attentionRequest: covenAttention.request }
            : responseMetadata,
        };
        const conv = existing ?? {
          sessionId: finalSessionId,
          familiarId: body.familiarId,
          harness: binding.harness,
          model: responseMetadata.model,
          runtime: responseMetadata.runtime,
          title: chatTitle,
          ...(body.origin ? { origin: body.origin } : {}),
          createdAt: now,
          updatedAt: now,
          turns: [],
        };
        conv.model = responseMetadata.model;
        conv.runtime = responseMetadata.runtime;
        if (untaggedChat) conv.noProject = true;
        finalizeRuntimeHandoff(conv, !result.is_error && !cancelledByUser, runtimeHandoff?.handoffEpoch ?? null);
        persistSendModelIntent(
          conv,
          body,
          modelState,
          existingConversation?.modelIntent?.model ?? null,
        );
        // Work-branch snapshot from the chat's own cwd — per-session PR
        // attribution (badges + merged-PR auto-archive). Best-effort; a
        // failed capture keeps the previous snapshot.
        const workBranch = await captureWorkBranch(cwdFromConversationRuntime(conv.runtime));
        if (workBranch) conv.branch = workBranch;
        // Transcript PR snapshot: the reply's last reported PR URL (fallback
        // attribution for chats whose work happens in agent worktrees).
        const reportedPrUrl = latestPrUrlFromText(persistedAssistantText);
        if (reportedPrUrl) conv.prUrl = reportedPrUrl;
        if (harnessSessionId) conv.harnessSessionId = harnessSessionId;
        else if (openCodeDirect && existingConversation && !openCodeNativeResumeUsed) {
          // A fresh compatibility fallback intentionally did not use the
          // prior native session. Persist that invalidation so a later client
          // upgrade cannot silently resume context that excludes this turn.
          delete conv.harnessSessionId;
        }
        if (grokDirect && grokSessionId) conv.grokSandboxProfile = grokSandboxProfile;
        if (!result.is_error && !cancelledByUser) {
          conv.inferenceRouteId = inferencePlan.route.id;
          conv.inferenceRouteFingerprint = inferencePlan.fingerprint;
          conv.runtimeAccessFingerprint = runtimeAccessFingerprint;
        }
        conv.turns.push(userTurn, assistantTurn);
        conv.activeLeafId = assistantTurnId;
        await saveConversation(conv);
        persistedTurnId = assistantTurnId;
        return firstExchange;
      });
      if (isFirstExchange && !result.is_error && !cancelledByUser) {
        await autoNameSessionFromFirstExchange(finalSessionId, promptText);
      }
      // Periodic context-aware rename on every completed turn (cadence gated inside).
      if (!result.is_error && !cancelledByUser) {
        await maybeAutoRenameFromContext(finalSessionId, promptText);
      }
      pushProgress("save-transcript", "Transcript saved", "done");
    } catch {
      result.is_error = true;
      pushProgress("save-transcript", "Transcript save failed", "error");
      push({ kind: "error", code: "transcript_save_failed", message: "Cave could not save the transcript." });
    }
  }

  markChatRunProjectionSettled(runHandle);
  push({
    kind: "done",
    durationMs: result.duration_ms,
    isError: result.is_error,
    sessionId: finalSessionId ?? undefined,
    ...(result.usage ? { usage: result.usage } : {}),
    ...(result.costUsd !== undefined ? { costUsd: result.costUsd } : {}),
    responseMetadata,
    ...(persistedTurnId ? { persistedTurnId } : {}),
  });
  // Session-finished inbox item (cave-fgey): when the turn completed while
  // the user wasn't watching this chat, surface one 'agent' inbox item
  // ("<familiar> finished: <session title>") so finished long-running work
  // is not silent outside Recent Activity. "Watching" is the same signal
  // the detach cap already uses: the initiating request is still attached
  // (fetch open) and no detached-run re-attach is pending — a transport
  // drop arms detachKillTimer, a re-attach clears it, and a deliberate
  // Stop never arms it. Long turns notify even when watched. Best-effort:
  // never fails the turn; deduped per session.
  if (finalSessionId) {
    await emitSessionFinishedItem({
      familiarId: body.familiarId,
      familiarName:
        config.familiars[body.familiarId]?.display_name?.trim() || body.familiarId,
      sessionId: finalSessionId,
      watchedByUser: detachKillTimer == null,
      durationMs: result.duration_ms,
    });
  }
  // Best-effort temp cleanup: the harness child process has already
  // exited (including any resume retry), so nothing can still be reading
  // the saved images. Failures just leave files in tmpdir.
  cleanupStagedAttachmentFiles(attachmentFilePaths);
  if (detachKillTimer != null) clearTimeout(detachKillTimer);
  unregisterChatRun(runHandle);
  runBuffer?.finish();
  await sleep(20);
  close();
}
