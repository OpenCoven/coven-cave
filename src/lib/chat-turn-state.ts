import { invalidateChatAccess, subscribeChatAccessInvalidation } from "./chat-access-invalidation.ts";
import { stoppedReplyText } from "./chat-stopped-reply.ts";
import type { ChatReasoningBlock } from "./chat-reasoning-blocks.ts";
import { settleToolObservations, type ToolStatus } from "./chat-tool-state.ts";
import type { ToolActivity } from "./chat-activity.ts";
import type { ChatAttachment } from "@/lib/chat-attachments";
import type { ChatLinkedContext } from "@/lib/chat-linked-context";
import type { ChatResponseMetadata } from "@/lib/chat-response-metadata";
import type { ModelControlValues } from "@/lib/model-control-capabilities";
import type { ChatStreamClientHealth } from "@/lib/chat-stream-health";
import { cleanModelId } from "@/lib/chat-model-state";
import { runtimeModelProviderMismatch } from "@/lib/runtime-models";
import { createLiveGenerationRegistry, type LiveGenerationSnapshot } from "@/lib/live-chat-generations";
import type { TurnUsage } from "@/lib/usage-format";

/**
 * The shared state contract for ChatView's persisted transcript and its
 * client-owned in-flight generation. Keeping this outside the component lets
 * an SSE reader continue accumulating safely after the visible view unmounts.
 */
export type ToolEvent = {
  activity?: ToolActivity;
  id: string;
  name: string;
  input?: string;
  output?: string;
  /** Set when a transcript was loaded without this tool's output (#5581): its
   *  length, so the card can show it exists and fetch it when opened. */
  outputChars?: number;
  /** Client-only source of a lazy result, bound by the history request. */
  outputSessionId?: string;
  status: ToolStatus;
  durationMs?: number;
  /**
   * Length of the turn text when this tool's first event arrived. Turn rows
   * use it to interleave tool activity with prose; legacy transcripts omit it
   * and keep the trailing rollup.
   */
  textOffset?: number;
};

export type VerificationKind = "test" | "build" | "typecheck" | "lint";

export type VerifiedResultEvidence = {
  id: string;
  kind: VerificationKind;
  label: string;
  state: "running" | "passed" | "attention" | "failed";
  source: "verified-event";
};

export type ProgressEvent = {
  id: string;
  label: string;
  detail?: string;
  status: "running" | "done" | "notice" | "error";
  createdAt: string;
  durationMs?: number;
};

export type ChatTurnLifecycle =
  | "queued"
  | "connecting"
  | "streaming"
  | "tooling"
  | "cancelled"
  | "failed"
  | "complete";

export type Turn = {
  id: string;
  /** null until a streamed turn is saved; absent for canonical history IDs. */
  persistedTurnId?: string | null;
  parentId?: string | null;
  role: "user" | "assistant" | "system";
  text: string;
  attachments?: ChatAttachment[];
  reasoning?: string;
  reasoningBlocks?: ChatReasoningBlock[];
  tools?: ToolEvent[];
  progress?: ProgressEvent[];
  createdAt: string;
  pending?: boolean;
  error?: boolean;
  lifecycle?: ChatTurnLifecycle;
  durationMs?: number;
  /** Token usage and cost from a harness result event. */
  usage?: TurnUsage;
  costUsd?: number;
  responseMetadata?: ChatResponseMetadata;
  /** Selected-model controls requested with this user turn. */
  modelControls?: ModelControlValues;
  /** Semantic marker for a turn that deliberately used the runtime default. */
  modelOverrideScope?: "runtime-default";
  origin?: "chat" | "voice";
  voiceCallId?: string;
  /** ResearchMission id this turn started or reports (chat /research, #4808). */
  researchRunId?: string;
};

/** The failed reply a failure card is about. A transcript reload gives saved
 *  replies new ids, so a card's reply that is gone is the last one, if that one
 *  failed and answered the same message. */
export function failedReplyId(turns: readonly Turn[], turnId: string | undefined, sentText = ""): string | undefined {
  if (!turnId || turns.some((turn) => turn.id === turnId)) return turnId;
  const last = turns.at(-1);
  if (last?.role !== "assistant" || !last.error) return undefined;
  const asked = turns.find((turn) => turn.id === last.parentId);
  return asked?.role === "user" && asked.text.trim() === sentText.trim() ? last.id : undefined;
}

/** What a Retry replaces: where the failed attempt sat in the open chat, and the
 *  saved reply for the server to replace. An attempt that was never saved leaves
 *  the earlier saved one to replace. A reply that didn't fail stays. */
export function failedAttempt(
  turns: readonly Turn[],
  replyId: string | undefined,
  earlierSavedReplyId?: string,
): { parentId: string | null; savedReplyId?: string } | undefined {
  const reply = replyId ? turns.find((turn) => turn.id === replyId) : undefined;
  const asked = reply?.parentId ? turns.find((turn) => turn.id === reply.parentId) : undefined;
  if (!reply?.error || asked?.role !== "user") return undefined;
  const savedReplyId = reply.persistedTurnId === null ? earlierSavedReplyId : reply.persistedTurnId ?? reply.id;
  return { parentId: asked.parentId ?? null, ...(savedReplyId ? { savedReplyId } : {}) };
}

/** The parent to name when a message branches. The server saves the id it is
 *  given, and one it doesn't have would hide every earlier message after a
 *  reload. Without a name the server puts the message after its last one. */
export function savedBranchParent(turns: readonly Turn[], parentTurnId: string | null | undefined): { parentTurnId?: string | null } {
  if (parentTurnId === undefined) return {};
  if (parentTurnId === null) return { parentTurnId };
  const parent = turns.find((turn) => turn.id === parentTurnId || turn.persistedTurnId === parentTurnId);
  return parent && parent.persistedTurnId !== null ? { parentTurnId: parent.persistedTurnId ?? parent.id } : {};
}

export type ConversationHistoryTurn = {
  id: string;
  attentionClearOperationId?: string;
  parentId?: string | null;
  role: string;
  text: string;
  attachments?: ChatAttachment[];
  reasoning?: string;
  reasoningBlocks?: ChatReasoningBlock[];
  tools?: ToolEvent[];
  progress?: ProgressEvent[];
  durationMs?: number;
  isError?: boolean;
  usage?: TurnUsage;
  costUsd?: number;
  responseMetadata?: ChatResponseMetadata;
  modelControls?: ModelControlValues;
  modelOverrideScope?: "runtime-default";
  cancelled?: boolean;
  createdAt?: string;
  origin?: "chat" | "voice";
  voiceCallId?: string;
  researchRunId?: string;
};

export type ConversationHistoryPayload = {
  running?: { runId: string | null };
  ok?: boolean;
  context?: ChatLinkedContext | null;
  conversation?: {
    activeLeafId?: string;
    turns?: ConversationHistoryTurn[];
  };
};

/** Select the tool display schema explicitly, as the server's stored-tool
 * projection does. Opaque provider siblings in a history payload (signatures,
 * encrypted content) never ride along into the turn in a spread. */
function historyToolEvent(tool: ToolEvent, outputSessionId: string | undefined): ToolEvent {
  return {
    id: tool.id,
    name: tool.name,
    status: tool.status,
    ...(tool.input !== undefined ? { input: tool.input } : {}),
    ...(tool.output !== undefined ? { output: tool.output } : {}),
    ...(tool.outputChars !== undefined ? { outputChars: tool.outputChars } : {}),
    ...(tool.durationMs !== undefined ? { durationMs: tool.durationMs } : {}),
    ...(tool.textOffset !== undefined ? { textOffset: tool.textOffset } : {}),
    ...("activity" in tool ? { activity: tool.activity } : {}),
    outputSessionId,
  };
}

/** Normalize the API's permissive persisted turn shape for ChatView. */
export function mapConversationHistoryTurns(rawTurns: ConversationHistoryTurn[], outputSessionId?: string): Turn[] {
  return rawTurns
    .filter(
      (turn): turn is ConversationHistoryTurn & { role: "user" | "assistant" } =>
        turn.role === "user" || turn.role === "assistant",
    )
    .map((turn) => ({
      id: turn.id,
      parentId: turn.parentId,
      role: turn.role,
      text: turn.role === "assistant" ? stoppedReplyText(turn.text, turn.cancelled === true) : turn.text,
      attachments: turn.attachments,
      reasoning: turn.reasoning,
      reasoningBlocks: turn.reasoningBlocks,
      tools: settleToolObservations(turn.tools)?.map((tool) => historyToolEvent(tool, outputSessionId)),
      progress: turn.progress ? turn.progress.map((progress) => ({ ...progress })) : undefined,
      durationMs: turn.durationMs,
      usage: turn.usage,
      costUsd: turn.costUsd,
      responseMetadata: turn.responseMetadata,
      modelControls: turn.modelControls,
      modelOverrideScope: turn.modelOverrideScope,
      error: turn.isError,
      lifecycle: turn.cancelled ? ("cancelled" as const) : undefined,
      createdAt: turn.createdAt ?? new Date().toISOString(),
      origin: turn.origin,
      voiceCallId: turn.voiceCallId,
      researchRunId: turn.researchRunId,
    }));
}

export type RetryTurnModelRequest = {
  modelOverride?: string;
  modelOverrideScope?: "next-message";
};

/** Rebuild one turn's model intent without mutating the chat's durable model.
 * Runtime default uses an explicit empty one-turn sentinel; a confirmed or
 * routed concrete model remains an ordinary next-message override. */
export function retryTurnModelRequest(
  userTurn: Pick<Turn, "modelOverrideScope">,
  assistantTurn: Pick<Turn, "responseMetadata">,
  currentHarness?: string | null,
): RetryTurnModelRequest {
  const retryModel = cleanModelId(assistantTurn.responseMetadata?.retryModel);
  if (retryModel) {
    // The model belongs to the runtime this turn ran on. Once the chat has
    // moved, the new runtime resolves its own instead of refusing this one (#6419).
    const ranOn = assistantTurn.responseMetadata?.harness;
    const runtimeMoved = Boolean(currentHarness) && (
      (Boolean(ranOn) && ranOn !== currentHarness) ||
      runtimeModelProviderMismatch(currentHarness!, retryModel)
    );
    return runtimeMoved ? {} : { modelOverride: retryModel, modelOverrideScope: "next-message" };
  }
  if (userTurn.modelOverrideScope === "runtime-default") {
    return { modelOverride: "", modelOverrideScope: "next-message" };
  }
  return {};
}

/** A saved failure replays its own attempt, but a runtime or model picked since
 * then outranks it, and so does a server refusal of that model. The keys are
 * removed rather than nulled so Retry resolves the model and its controls the
 * way a new send would, including a pick still being saved (#6419). */
export function forgetFailedSendModel<T extends {
  options?: { modelOverride?: unknown; modelOverrideScope?: unknown };
  controls?: { modelControls?: unknown };
}>(failed: T): T {
  const next = { ...failed };
  if (failed.options) {
    const { modelOverride: _model, modelOverrideScope: _scope, ...options } = failed.options;
    next.options = options as T["options"];
  }
  if (failed.controls) {
    const { modelControls: _controls, ...controls } = failed.controls;
    next.controls = controls as T["controls"];
  }
  return next;
}

function cloneLiveTurn(turn: Turn): Turn {
  return {
    ...turn,
    attachments: turn.attachments ? [...turn.attachments] : undefined,
    tools: turn.tools ? turn.tools.map((tool) => ({ ...tool })) : undefined,
    progress: turn.progress ? turn.progress.map((progress) => ({ ...progress })) : undefined,
  };
}

export type LiveChatGenerationSnapshot = LiveGenerationSnapshot<Turn> & {
  runId?: string | null;
  streamHealth?: ChatStreamClientHealth;
  clearWatermark?: string | null;
};

export type LiveChatGenerationMetadata = {
  runId: string;
  streamHealth: ChatStreamClientHealth;
  clearWatermark?: string | null;
};

// A generation must outlive the ChatView instance that started it: thread
// switches and surface unmounts otherwise cause React to drop later state
// updates, freezing the visible snapshot mid-stream.
const liveChatRegistry = createLiveGenerationRegistry<Turn, LiveChatGenerationSnapshot>(cloneLiveTurn);

subscribeChatAccessInvalidation((change) => {
  const aliases = liveChatRegistry.revoke(change.sessionId);
  if (change.sessionId !== undefined) {
    for (const sessionId of aliases) {
      if (sessionId !== change.sessionId) invalidateChatAccess({ ...change, sessionId });
    }
  }
});

export function readLiveChatGeneration(sessionId: string): LiveChatGenerationSnapshot | null {
  return liveChatRegistry.read(sessionId);
}

export function recordLiveChatGeneration(snapshot: LiveChatGenerationSnapshot): LiveChatGenerationSnapshot | null {
  return liveChatRegistry.record(snapshot);
}

export function migrateLiveChatGeneration(
  fromSessionId: string | null | undefined,
  toSessionId: string,
  expectedRunId: string,
): LiveChatGenerationSnapshot | null {
  if (!fromSessionId) return null;
  return liveChatRegistry.move(
    fromSessionId,
    toSessionId,
    (source, target) =>
      source.runId === expectedRunId &&
      (target?.runId == null || target.runId === expectedRunId),
  );
}

export type LiveChatGenerationSessionIdentity = {
  sessionId: string | null;
  sessionAliases: Set<string>;
};

export function reconcileLiveChatGenerationSession(
  generation: LiveChatGenerationSessionIdentity,
  stableSessionId: string,
  expectedRunId: string,
): void {
  const previousSessionId = generation.sessionId;
  if (previousSessionId && previousSessionId !== stableSessionId) {
    migrateLiveChatGeneration(previousSessionId, stableSessionId, expectedRunId);
  }
  generation.sessionId = stableSessionId;
  generation.sessionAliases.add(stableSessionId);
}

export function clearLiveChatGenerationAliases(
  sessionAliases: Iterable<string>,
  expectedRunId: string,
): void {
  for (const sessionId of sessionAliases) {
    clearLiveChatGeneration(sessionId, expectedRunId);
  }
}

export function stageLiveChatGenerationMetadata(
  sessionId: string,
  metadata: LiveChatGenerationMetadata,
): LiveChatGenerationSnapshot | null {
  const current = liveChatRegistry.read(sessionId);
  if (!current || (current.runId != null && current.runId !== metadata.runId)) return null;
  return liveChatRegistry.stage(sessionId, (snapshot) => ({
    ...snapshot,
    ...metadata,
  }));
}

export function publishLiveChatGenerationMetadata(
  sessionId: string,
  metadata: LiveChatGenerationMetadata,
): LiveChatGenerationSnapshot | null {
  const staged = stageLiveChatGenerationMetadata(sessionId, metadata);
  return staged ? recordLiveChatGeneration(staged) : null;
}

export function advanceLiveChatGeneration(
  sessionId: string,
  updater: (turns: Turn[]) => Turn[],
  activeLeafId: string,
  metadata?: LiveChatGenerationMetadata,
): LiveChatGenerationSnapshot | null {
  if (metadata && !stageLiveChatGenerationMetadata(sessionId, metadata)) return null;
  return liveChatRegistry.advance(sessionId, updater, activeLeafId);
}

export function clearLiveChatGeneration(
  sessionId: string | null | undefined,
  expectedRunId?: string,
) {
  if (sessionId && expectedRunId) {
    const current = liveChatRegistry.read(sessionId);
    if (current) {
      liveChatRegistry.clearIf(
        sessionId,
        (snapshot) => snapshot.runId == null || snapshot.runId === expectedRunId,
      );
      return;
    }
  }
  liveChatRegistry.clear(sessionId);
}

export function revokeLiveChatGenerations(sessionId?: string): void {
  liveChatRegistry.revoke(sessionId);
}

export function subscribeLiveChatGeneration(
  sessionId: string,
  listener: (snapshot: LiveChatGenerationSnapshot | null) => void,
) {
  return liveChatRegistry.subscribe(sessionId, listener);
}
