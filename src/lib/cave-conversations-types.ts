import path from "node:path";
import type { ChatReasoningBlock } from "./chat-reasoning-blocks.ts";
import type { ToolStatus } from "./chat-tool-state.ts";
import type { ToolActivity } from "./chat-activity.ts";
import { caveHome } from "./coven-paths.ts";
import type { ChatResponseMetadata } from "./chat-response-metadata.ts";
import type { ModelApplicationState, ModelScope } from "./chat-model-state.ts";
import type { ModelControlValues } from "./model-control-capabilities.ts";
import type { GrokSandboxProfile } from "./grok-build.ts";
import type { SessionOrigin } from "./types.ts";
import type { PendingRuntimeHandoff } from "./chat-runtime-handoff.ts";
import type { ChatAttentionEvidence } from "./chat-attention.ts";

export const CONV_DIR = path.join(/* turbopackIgnore: true */ caveHome(), "conversations");

export type ChatTurn = {
  /** Local Coven launch recorded by the server, never a client assertion. */
  replyLaunchId?: string;
  id: string;
  /** Branching: the turn this one follows. null/undefined = conversation root.
   *  Legacy turns lack it and are linearized by createdAt on load. */
  parentId?: string | null;
  /** Branching: the harness session id that produced this turn, recorded so a
   *  branch tip can resume the right rollout. Distinct from the conversation
   *  field of the same name (which is just the latest). */
  harnessSessionId?: string;
  /** The ResearchMission this turn started or reports (chat /research, #4808).
   *  Persisted as the durable link back to the run so the Research Desk can
   *  jump into the exact conversation that started it and the inline run card
   *  can rehydrate from the canonical mission API after a reload. Deliberately
   *  a reference (the mission id) rather than a frozen copy of UI state. */
  researchRunId?: string;
  role: "user" | "assistant" | "system";
  text: string;
  attachments?: import("./chat-attachments").ChatAttachment[];
  reasoning?: string;
  reasoningBlocks?: ChatReasoningBlock[];
  tools?: Array<{
    activity?: ToolActivity;
    id: string;
    name: string;
    input?: string;
    output?: string;
    status: ToolStatus;
    durationMs?: number;
    /** CHAT-D4-01: length of the turn text when the tool's first event
     *  arrived — drives inline (chronological) tool placement in the chat
     *  view. Optional: turns persisted before the field render with the
     *  legacy trailing rollup. The conversation route passes tool arrays
     *  through whole, so the field round-trips for free. */
    textOffset?: number;
  }>;
  /** Safe, user-visible run status retained with the assistant reply. */
  progress?: Array<{
    id: string;
    label: string;
    detail?: string;
    status: "running" | "done" | "notice" | "error";
    createdAt: string;
    durationMs?: number;
  }>;
  createdAt: string;
  durationMs?: number;
  isError?: boolean;
  /** True when the user stopped this response mid-stream (Esc/Stop). */
  cancelled?: boolean;
  /** Token usage from the harness result event (CHAT-D12-02). Absent when
   *  the harness emitted none (e.g. the OpenClaw bridge). */
  usage?: import("./usage-format").TurnUsage;
  /** Total cost in USD from the harness result event (CHAT-D12-02). */
  costUsd?: number;
  /** Response controls resolved for this user turn. Persisted so clients can
   *  refresh/duplicate a transcript and still retry with the original intent. */
  reasoningEffort?: "low" | "medium" | "high";
  responseSpeed?: "fast" | "balanced" | "careful";
  /** Selected-model controls. Legacy reasoningEffort/responseSpeed remain
   *  readable for old transcripts but new turns persist this typed map. */
  modelControls?: ModelControlValues;
  modelOverride?: string;
  /** Explicit runtime-default intent has no model id, so retain its scope for
   *  transcript reload, duplication, and retry. */
  modelOverrideScope?: "runtime-default";
  responseMetadata?: ChatResponseMetadata;
  /** Client send identity used only for causal chat-attention reconciliation. */
  attentionClearOperationId?: string;
  origin?: "chat" | "voice";
  voiceCallId?: string;
};

export type ConversationModelIntent = {
  model: string;
  source: Extract<ModelScope, "session">;
  applicationState?: ModelApplicationState;
  reason?: string;
};

export type ConversationFile = {
  /** Cave-owned conversation identity — stable for the life of the chat. */
  sessionId: string;
  /**
   * Latest harness-internal session id. Harnesses mint a new id on every
   * resume (claude) or reset (openclaw), so this rotates per turn; the next
   * `--continue` targets it. Never used as the conversation's identity.
   */
  harnessSessionId?: string;
  /** Grok pins its OS sandbox when a native session is created. */
  grokSandboxProfile?: GrokSandboxProfile;
  /** Effective local filesystem grants used to create the latest successful
   * native harness session. A changed value requires a fresh sandbox. */
  runtimeAccessFingerprint?: string;
  familiarId: string;
  harness: string;
  /** A user-selected runtime change waiting for its first fresh native turn. */
  pendingRuntimeHandoff?: PendingRuntimeHandoff;
  /** Non-secret inference connection used by the latest successful launch. */
  inferenceRouteId?: string;
  /** Launch-authority fingerprint used to prevent cross-route native resume. */
  inferenceRouteFingerprint?: string;
  model?: string;
  modelIntent?: ConversationModelIntent;
  /** Local desktop consent for future launches in this exact chat only. */
  replyRetention?: { sessionId: string; familiarId: string };
  runtime?: string;
  title?: string;
  /** Provenance — defaults to "chat". */
  origin?: SessionOrigin;
  /** The user chose to run this conversation in the familiar workspace. */
  noProject?: true;
  /**
   * Git branch of the conversation's cwd, snapshotted when a turn is saved
   * (last successful capture wins). This is the only per-session branch
   * signal, so PR attribution (badges + the merged-PR auto-archive sweep)
   * must use it — never the project root's branch at poll time.
   */
  branch?: string;
  /**
   * PR URL the chat reported in an assistant reply, snapshotted when a turn
   * is saved (last reported PR wins; see chat-pr-link.ts). Fallback PR
   * attribution for chats whose work happens in agent worktrees — badge-only,
   * never feeds the merged-PR auto-archive sweep.
   */
  prUrl?: string;
  /**
   * When this conversation was created — and the ONLY timestamp on the record
   * that never moves. `/api/client/v1/conversations` pages on it, so a keyset
   * cursor names a position built from this field (cave-fhjlu).
   *
   * Optional because the store really does hold records without it: transcripts
   * written before the field existed. The type claimed `string` and the files
   * disagreed, which is how `buildConversation` came to stamp `now` onto one of
   * them — recording a wrong creation time, and moving the row from the tail of
   * the client-v1 ordering to its head under an open cursor, where the rest of
   * the walk skipped it (cave-wbxcu).
   *
   * So: a record that has one keeps it, and a record that has none never
   * acquires one. Absence is stable, and every writer here treats it that way —
   * `saveConversation` passes the record through untouched, and the creation
   * paths stamp `now` only when they are genuinely creating the record.
   */
  createdAt?: string;
  updatedAt: string;
  turns: ChatTurn[];
  /** Branching: id of the turn at the tip of the currently selected path. The
   *  rendered conversation is the chain from here to the root. */
  activeLeafId?: string;
  /** Branching lineage (set by fork-to-new-thread in a later PR). */
  parentSessionId?: string;
  /** An intentional discussion links to, but never resumes, a Flow execution. */
  flowDiscussion?: import("./flow-session.ts").FlowSessionReference & { sessionId: string };
  /** Written only after a direct Flow process closes; safe completion retry evidence. */
  flowOutcome?: { status: "completed" | "failed" | "cancelled"; exitCode: number | null };
  branchedFromTurnId?: string;
  /**
   * First-turn stub marker (cave-0g2x): id of the pending user turn written by
   * createConversationStub, cleared by the first end-of-stream save
   * (stripConversationStubTurn). Still set on a conversation whose run is not
   * live in the run registry = the server died mid-first-turn; the sessions
   * list uses that to report `failed` instead of a phantom `completed`.
   */
  pendingUserTurnId?: string;
};

export type ConversationSummary = {
  sessionId: string;
  harnessSessionId?: string;
  familiarId: string;
  harness?: string;
  inferenceRouteId?: string;
  model?: string;
  runtime?: string;
  title?: string;
  /** A longer line from the first user message on the selected path, present
   *  only when that message is too long for a summary title (#7091). Lists use
   *  it in place of a title that was cut short from the same message. */
  opening?: string;
  /** The short automatic name that message gives the chat; set with `opening`. */
  openingTitle?: string;
  origin?: SessionOrigin;
  /** The user chose to run this conversation in the familiar workspace. */
  noProject?: true;
  branch?: string;
  prUrl?: string;
  flowOutcome?: ConversationFile["flowOutcome"];
  status?: string;
  exitCode?: number | null;
  /** True while the first-turn stub marker is set (see
   *  ConversationFile.pendingUserTurnId): the first reply is still streaming,
   *  or its server died mid-turn. The sessions list disambiguates via the
   *  in-process run registry. */
  pending?: boolean;
  createdAt?: string;
  updatedAt: string;
  attentionEvidence?: ChatAttentionEvidence;
};

export type ConversationListMetrics = {
  scanCount: number;
  filesSeen: number;
  cacheHits: number;
  cacheMisses: number;
  cacheHitRate: number;
  bytesRead: number;
  durationMs: number;
  peakReadConcurrency: number;
  cacheEntries: number;
};

export type ConversationFileRevision = {
  /** SHA-256 of the transcript file's bytes. */
  digest: string;
  /** Loads the transcript through the read cache without re-hashing the file. */
  load(): Promise<ConversationFile | null>;
};

export type ConversationStubSeed = {
  sessionId: string;
  familiarId: string;
  harness: string;
  inferenceRouteId?: string;
  model?: string;
  runtime?: string;
  title?: string;
  origin?: SessionOrigin;
  modelIntent?: ConversationModelIntent;
  /** The in-flight user turn. Its id must be reused by the end-of-stream save
   *  (after stripConversationStubTurn) so the turn identity is stable across
   *  the stub → authoritative transition. */
  userTurn: {
    id: string;
    text: string;
    attachments?: import("./chat-attachments").ChatAttachment[];
    reasoningEffort?: ChatTurn["reasoningEffort"];
    responseSpeed?: ChatTurn["responseSpeed"];
    modelControls?: ChatTurn["modelControls"];
    modelOverride?: string;
    modelOverrideScope?: ChatTurn["modelOverrideScope"];
    attentionClearOperationId?: string;
  };
};

export type QueuedOfflineConversationSeed = {
  sessionId: string;
  familiarId: string;
  harness: string;
  inferenceRouteId?: string;
  model?: string;
  runtime?: string;
  title?: string;
  origin?: SessionOrigin;
  modelIntent?: ConversationModelIntent;
  createdAt: string;
  harnessSessionId?: string;
  /**
   * Set only once the queued turn has actually run on `harness`. Queue
   * acceptance persists the same seed before anything runs, and a marker
   * cleared there would let the next send resume the runtime the user handed
   * the conversation away from.
   */
  settlesRuntimeHandoff?: boolean;
  userTurn: {
    id: string;
    text: string;
    attachments?: import("./chat-attachments").ChatAttachment[];
    reasoningEffort?: ChatTurn["reasoningEffort"];
    responseSpeed?: ChatTurn["responseSpeed"];
    modelControls?: ChatTurn["modelControls"];
    modelOverride?: string;
    modelOverrideScope?: ChatTurn["modelOverrideScope"];
    attentionClearOperationId?: string;
    parentId?: string | null;
  };
};

export type ConversationSearchHit = {
  sessionId: string;
  title?: string;
  /** Single-line excerpt (~80 chars) around the first match. */
  snippet: string;
  /** Total occurrences across the conversation's turn texts. */
  matchCount: number;
};

export function isSafeConversationSessionId(sessionId: string): boolean {
  if (!sessionId || sessionId.length > 240) return false;
  if (sessionId === "." || sessionId === "..") return false;
  if (sessionId.includes("/") || sessionId.includes("\\") || sessionId.includes("\0")) {
    return false;
  }
  return path.basename(sessionId) === sessionId;
}

export function pathFor(sessionId: string): string {
  if (!isSafeConversationSessionId(sessionId)) {
    throw new Error("invalid session id");
  }
  const root = path.resolve(/* turbopackIgnore: true */ CONV_DIR);
  const resolved = path.resolve(/* turbopackIgnore: true */ root, `${sessionId}.json`);
  if (!resolved.startsWith(root + path.sep)) {
    throw new Error("invalid session id");
  }
  return resolved;
}
