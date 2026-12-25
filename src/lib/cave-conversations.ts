import type { ChatReasoningBlock } from "./chat-reasoning-blocks.ts";
import type { ToolStatus } from "./chat-tool-state.ts";
import type { ToolActivity } from "./chat-activity.ts";
import { createHash } from "node:crypto";
import { unlinkSync } from "node:fs";
import { mkdir, readFile, appendFile, readdir, stat, unlink } from "node:fs/promises";
import path from "node:path";
import { performance } from "node:perf_hooks";
import {
  chatOpeningTitle,
  MAX_SUMMARY_TITLE_LENGTH,
  MAX_SUMMARY_TITLE_WORDS,
  chatSummaryTitle,
} from "./cave-chat-titles.ts";
import { shortTitleFromText } from "./chat-short-title.ts";
import { caveHome } from "./coven-paths.ts";
import { writeFileAtomic, writeJsonAtomic } from "./server/atomic-write.ts";
import { createKeyedTransactionLock } from "./server/keyed-transaction-lock.ts";
import { invalidateSessionsListCache } from "./server/sessions-list-cache.ts";
import { externalizeInlineImages } from "./server/externalize-inline-images.ts";
import { removeChatImageAttachment } from "./server/chat-attachment-store.ts";
import { projectLegacyAssistantText } from "./server/legacy-reasoning-projection.ts";
import { BoundedLruCache } from "./server/bounded-lru-cache.ts";
import { inspectStoreFile, readCachedStore, type FileIdentity } from "./server/store-read-cache.ts";
import type { ChatResponseMetadata } from "./chat-response-metadata.ts";
import type { ModelApplicationState, ModelScope } from "./chat-model-state.ts";
import type { ModelControlValues } from "./model-control-capabilities.ts";
import type { GrokSandboxProfile } from "./grok-build.ts";
import type { SessionOrigin } from "./types.ts";
import type { PendingRuntimeHandoff } from "./chat-runtime-handoff.ts";
import { canonicalHarnessId } from "./harness-adapters.ts";
import { linearizeLegacy, resolveActivePath } from "./conversation-tree.ts";
import { CHAT_ATTENTION_REASONS } from "./chat-attention-marker.ts";
import {
  isCanonicalIsoInstant,
  normalizeChatAttentionOperationId,
  normalizeChatAttentionOperationLineage,
  type ChatAttentionEvidence,
  type ChatAttentionRequest,
} from "./chat-attention.ts";

const CONV_DIR = path.join(/* turbopackIgnore: true */ caveHome(), "conversations");
const conversationTransaction = createKeyedTransactionLock();
const VALID_ATTENTION_REASON_SET = new Set<string>(CHAT_ATTENTION_REASONS);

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
   * readable for old transcripts but new turns persist this typed map. */
  modelControls?: ModelControlValues;
  modelOverride?: string;
  /** Explicit runtime-default intent has no model id, so retain its scope for
   * transcript reload, duplication, and retry. */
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

const CONVERSATION_LIST_READ_CONCURRENCY = 8;
// The list route only needs this compact projection. Stat keys detect both
// ordinary edits (mtime/size) and atomic replacements (ctime), while keeping
// unchanged transcript bodies out of the four-second polling path.
type ConversationSummaryCacheEntry = {
  mtimeMs: number;
  ctimeMs: number;
  size: number;
  summary: ConversationSummary | null;
};
const conversationSummaryCache = new Map<string, ConversationSummaryCacheEntry>();
/**
 * The last `createdAt` a successful read saw on each transcript, kept for the
 * rows a FAILED read has to substitute (see fallbackConversationSummary).
 *
 * Separate from the summary cache above on purpose. That cache is keyed on the
 * file's stat triple and is dropped the moment the file changes — which is
 * precisely when the fallback row is needed — whereas this survives every
 * change to the file, because `createdAt` does not change with them. It is
 * dropped only when the transcript itself goes away.
 */
const conversationCreatedAtByFile = new Map<string, string>();
let conversationListScanCount = 0;
let conversationListMetrics: ConversationListMetrics = {
  scanCount: 0,
  filesSeen: 0,
  cacheHits: 0,
  cacheMisses: 0,
  cacheHitRate: 0,
  bytesRead: 0,
  durationMs: 0,
  peakReadConcurrency: 0,
  cacheEntries: 0,
};

export function getConversationListMetrics(): ConversationListMetrics {
  return { ...conversationListMetrics };
}

export function clearConversationListMetadataCache(): void {
  conversationSummaryCache.clear();
  conversationCreatedAtByFile.clear();
  searchCache.clear();
  resetConversationSearchIndex();
  // The persisted index is the same cache on disk; clearing one without the
  // other would rehydrate what the caller just discarded.
  summaryIndexGeneration += 1;
  summaryIndexHydration = null;
  summaryIndexDirty = false;
  if (summaryIndexTimer) clearTimeout(summaryIndexTimer);
  summaryIndexTimer = null;
  try {
    unlinkSync(SUMMARY_INDEX_PATH);
  } catch {
    /* absent is the goal */
  }
}

// ── Persisted summary index (#5569) ─────────────────────────────────────────
//
// The stat-keyed summary cache above made warm scans cheap, but it lived only
// in memory, so every server start re-read and parsed every transcript before
// the first chat list could render: measured on a real profile, 4,158 files,
// 444 MB and 1.1s, with single parses of 21 MB files blocking the event loop.
// The index persists the same entries (same stat triple, same summaries) so a
// restart reads only the files that changed while Cave was down.
//
// A persisted summary is only as current as the code that derived it, so the
// index is keyed by SUMMARY_INDEX_VERSION, and a release that changes how a
// summary is derived bumps it and rebuilds the index instead of serving stale
// rows. The key is a constant on purpose (#5605): it used to hash the
// derivation functions' runtime source, which differs between the dev server,
// each production bundle and the installed app. Those share this one file, so
// each rebuilt it from every transcript (6.7 s measured) and overwrote it under
// its own key. The source check lives in the unit test instead, which pins
// summaryDerivationSourceDigest() and fails until the version is bumped.

const SUMMARY_INDEX_PATH = path.join(/* turbopackIgnore: true */ caveHome(), "conversation-summary-index.json");
export const SUMMARY_INDEX_VERSION = 5;
const SUMMARY_INDEX_WRITE_DELAY_MS = 2_000;

let summaryIndexHydration: Promise<void> | null = null;
let summaryIndexDirty = false;
let summaryIndexTimer: ReturnType<typeof setTimeout> | null = null;
let summaryIndexWriting: Promise<void> | null = null;
// Bumped by clearConversationListMetadataCache so a hydration or write that
// started before a clear cannot repopulate what it discarded.
let summaryIndexGeneration = 0;

function summaryIndexKey(): string {
  return `summary-index-v${SUMMARY_INDEX_VERSION}`;
}

/**
 * Digest of every function a persisted summary depends on. Whitespace is
 * dropped so the digest does not depend on how a runtime strips types. Only
 * the unit test reads it: a change here without a SUMMARY_INDEX_VERSION bump
 * fails the pin there rather than serving summaries derived by older code.
 */
export function summaryDerivationSourceDigest(): string {
  const hash = createHash("sha256");
  for (const derivation of [
    readConversationSummary,
    fallbackConversationSummary,
    deriveConversationSignals,
    conversationOpeningLine,
    chatOpeningTitle,
    chatSummaryTitle,
    shortTitleFromText,
    activeConversationTurns,
    hasDuplicateTurnIds,
    isLegacyLinearHistory,
    normalizeStableIsoTimestamp,
    parseFiniteTimestamp,
    normalizeStableAttentionRequest,
    resolveAncestorChainFromMap,
    resolveAncestorChain,
    resolvableAncestorChainSize,
    hasResolvableAncestorChain,
    soleResolvableLeafId,
    linearizeLegacy,
    resolveActivePath,
    isCanonicalIsoInstant,
    normalizeChatAttentionOperationId,
    normalizeChatAttentionOperationLineage,
  ]) {
    hash.update("\0").update(String(derivation).replace(/\s+/g, ""));
  }
  return hash.digest("hex");
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function hydrateSummaryIndex(): Promise<void> {
  summaryIndexHydration ??= (async () => {
    const generation = summaryIndexGeneration;
    let parsed: unknown;
    try {
      parsed = JSON.parse(await readFile(SUMMARY_INDEX_PATH, "utf8"));
    } catch {
      return; // absent or torn: the scan rebuilds it
    }
    if (generation !== summaryIndexGeneration) return;
    if (!isPlainRecord(parsed) || parsed.key !== summaryIndexKey() || !isPlainRecord(parsed.entries)) {
      summaryIndexDirty = true; // stale key or shape: rewrite after this scan
      return;
    }
    for (const [name, raw] of Object.entries(parsed.entries)) {
      if (!name.endsWith(".json") || name !== path.basename(name)) continue;
      if (
        !isPlainRecord(raw)
        || typeof raw.mtimeMs !== "number"
        || typeof raw.ctimeMs !== "number"
        || typeof raw.size !== "number"
        || !isPlainRecord(raw.summary)
        || typeof raw.summary.sessionId !== "string"
        || typeof raw.summary.updatedAt !== "string"
      ) continue;
      const file = path.join(/* turbopackIgnore: true */ CONV_DIR, name);
      if (conversationSummaryCache.has(file)) continue;
      const summary = raw.summary as unknown as ConversationSummary;
      conversationSummaryCache.set(file, {
        mtimeMs: raw.mtimeMs,
        ctimeMs: raw.ctimeMs,
        size: raw.size,
        summary,
      });
      if (typeof summary.createdAt === "string" && summary.createdAt.trim() && !conversationCreatedAtByFile.has(file)) {
        conversationCreatedAtByFile.set(file, summary.createdAt);
      }
    }
  })();
  return summaryIndexHydration;
}

function scheduleSummaryIndexWrite(): void {
  summaryIndexDirty = true;
  if (summaryIndexTimer) return;
  summaryIndexTimer = setTimeout(() => {
    summaryIndexTimer = null;
    void writeSummaryIndex();
  }, SUMMARY_INDEX_WRITE_DELAY_MS);
  // Never hold a process (or a test) open for a cache write.
  summaryIndexTimer.unref?.();
}

async function writeSummaryIndex(): Promise<void> {
  if (summaryIndexWriting) await summaryIndexWriting;
  if (!summaryIndexDirty) return;
  summaryIndexDirty = false;
  const generation = summaryIndexGeneration;
  const entries: Record<string, ConversationSummaryCacheEntry> = {};
  for (const [file, entry] of conversationSummaryCache) {
    if (!entry.summary || path.dirname(file) !== CONV_DIR) continue;
    entries[path.basename(file)] = entry;
  }
  const write = (async () => {
    try {
      await writeFileAtomic(SUMMARY_INDEX_PATH, JSON.stringify({ key: summaryIndexKey(), entries }));
      if (generation !== summaryIndexGeneration) {
        try {
          unlinkSync(SUMMARY_INDEX_PATH);
        } catch {
          /* already gone */
        }
      }
    } catch {
      summaryIndexDirty = true; // retried after the next scan
    }
  })();
  summaryIndexWriting = write;
  try {
    await write;
  } finally {
    if (summaryIndexWriting === write) summaryIndexWriting = null;
  }
}

/** Test seam: drop the in-memory cache but keep the index, as a restart does. */
export function simulateConversationSummaryRestart(): void {
  conversationSummaryCache.clear();
  conversationCreatedAtByFile.clear();
  summaryIndexHydration = null;
}

export const CONVERSATION_SUMMARY_INDEX_PATH = SUMMARY_INDEX_PATH;

/** Test seam: write any pending index update now. */
export async function flushConversationSummaryIndex(): Promise<void> {
  if (summaryIndexTimer) {
    clearTimeout(summaryIndexTimer);
    summaryIndexTimer = null;
  }
  await writeSummaryIndex();
}

function hasDuplicateTurnIds(turns: Pick<ChatTurn, "id">[]): boolean {
  const seen = new Set<string>();
  for (const turn of turns) {
    if (seen.has(turn.id)) return true;
    seen.add(turn.id);
  }
  return false;
}

function isLegacyLinearHistory(turns: Pick<ChatTurn, "parentId">[]): boolean {
  return turns.length > 0 && turns.every((turn) => turn.parentId === undefined);
}

function activeConversationTurns(conv: Pick<ConversationFile, "turns" | "activeLeafId">): ChatTurn[] {
  if (conv.turns.length === 0) return [];
  if (hasDuplicateTurnIds(conv.turns)) return [];
  const structuralTurns = conv.turns.filter((turn) => !(turn.role === "system" && turn.parentId == null));

  if (structuralTurns.length === 0) return conv.turns;

  if (!conv.activeLeafId) {
    if (isLegacyLinearHistory(structuralTurns)) {
      const linearized = linearizeLegacy(structuralTurns);
      const linkedById = new Map(linearized.turns.map((turn) => [turn.id, turn]));
      const turns = conv.turns.map((turn) => linkedById.get(turn.id) ?? turn);
      return resolveActivePath(turns, linearized.activeLeafId);
    }
    const onlyLeafId = soleResolvableLeafId(structuralTurns);
    return onlyLeafId ? resolveActivePath(conv.turns, onlyLeafId) : [];
  }

  // Validate only the chain the active leaf actually selects: unique ids are
  // already guaranteed above, the leaf itself must exist, and every parent it
  // names on the way to a root must exist with no cycle back into the walk.
  // Other root-level siblings (e.g. a regenerate/rerun that starts a fresh
  // root turn) are legitimate and are simply never visited here — a single
  // shared root across the whole file is not part of the contract.
  return hasResolvableAncestorChain(structuralTurns, conv.activeLeafId)
    ? resolveActivePath(conv.turns, conv.activeLeafId)
    : [];
}

/** The longer opening line a summary carries (#7091), with the short name that
 *  message gives the chat (#7104), so a list can tell a name made from this line
 *  from any other. Empty when the first user message on the selected path
 *  already fits a summary title. */
function conversationOpeningLine(conv: ConversationFile): { opening?: string; openingTitle?: string } {
  const firstUser = activeConversationTurns(conv).find((turn) => turn.role === "user");
  const opening = chatOpeningTitle(firstUser?.text);
  if (!opening) return {};
  const fits =
    opening.length <= MAX_SUMMARY_TITLE_LENGTH &&
    opening.split(/\s+/).length <= MAX_SUMMARY_TITLE_WORDS;
  if (fits) return {};
  const openingTitle = chatSummaryTitle({ userText: firstUser?.text });
  return { opening, ...(openingTitle ? { openingTitle } : {}) };
}

/** What the selected path says about who the chat is waiting on. */
export function conversationAttentionEvidence(conv: ConversationFile): ChatAttentionEvidence | undefined {
  return deriveConversationSignals(conv).attentionEvidence;
}

function deriveConversationSignals(conv: ConversationFile): {
  terminal: { status: string; exitCode: number } | null;
  attentionEvidence?: ChatAttentionEvidence;
} {
  const turns = activeConversationTurns(conv);
  let latestAssistant: ChatTurn | null = null;
  let sawLatestCompletedTurn = false;
  let latestCompletedTurn: ChatAttentionEvidence["latestCompletedTurn"] = null;
  let sawLatestUserTurn = false;
  let latestUserTurnAt: string | null = null;
  let attentionAfterOperationId: string | null = null;
  const attentionOperationLineage = normalizeChatAttentionOperationLineage(
    turns
      .filter((turn) => turn.role === "user")
      .map((turn) => turn.attentionClearOperationId),
  );
  let request: ChatAttentionEvidence["request"] = null;
  let sawRequestEvidence = false;
  let sawUserAfterAssistant = false;

  for (let i = turns.length - 1; i >= 0; i -= 1) {
    const turn = turns[i];
    if (!latestAssistant && turn.role === "assistant") latestAssistant = turn;

    if (
      !sawLatestCompletedTurn &&
      (turn.role === "user" || turn.role === "assistant") &&
      !turn.isError &&
      !turn.cancelled
    ) {
      sawLatestCompletedTurn = true;
      const createdAt = normalizeStableIsoTimestamp(turn.createdAt);
      latestCompletedTurn = createdAt ? { role: turn.role, at: createdAt } : null;
    }

    if (!sawLatestUserTurn && turn.role === "user") {
      sawLatestUserTurn = true;
      latestUserTurnAt = normalizeStableIsoTimestamp(turn.createdAt);
      attentionAfterOperationId = normalizeChatAttentionOperationId(
        turn.attentionClearOperationId,
      );
    }

    if (turn.role === "user") sawUserAfterAssistant = true;

    if (
      !sawRequestEvidence &&
      turn.role === "assistant" &&
      !turn.isError &&
      !turn.cancelled
    ) {
      if (sawUserAfterAssistant) {
        sawRequestEvidence = true;
      } else if (
        typeof turn.responseMetadata === "object" &&
        turn.responseMetadata &&
        Object.hasOwn(turn.responseMetadata, "attentionRequest")
      ) {
        sawRequestEvidence = true;
        request =
          normalizeStableAttentionRequest(
            turn.responseMetadata.attentionRequest,
            conv.sessionId,
            turn.id,
            turn.createdAt,
          ) ?? { state: "invalid" };
      }
    }
  }

  const terminal = !latestAssistant
    ? null
    : latestAssistant.isError
      ? { status: "failed", exitCode: 1 }
      : { status: "completed", exitCode: 0 };

  return {
    terminal,
    ...(sawLatestCompletedTurn || sawLatestUserTurn || request
      ? {
          attentionEvidence: {
            latestCompletedTurn,
            latestUserTurnAt,
            ...(attentionAfterOperationId ? { attentionAfterOperationId } : {}),
            ...(attentionOperationLineage.length > 0 ? { attentionOperationLineage } : {}),
            request,
          },
        }
      : {}),
  };
}

function normalizeStableIsoTimestamp(value: unknown): string | null {
  return isCanonicalIsoInstant(value) ? value : null;
}

function parseFiniteTimestamp(value: unknown): number | null {
  if (typeof value !== "string" || !value.trim()) return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function normalizeStableAttentionRequest(
  value: unknown,
  sessionId: string,
  assistantTurnId: string,
  assistantCreatedAt: unknown,
): ChatAttentionRequest | null {
  if (!value || typeof value !== "object") return null;
  const normalizedAssistantCreatedAt = normalizeStableIsoTimestamp(assistantCreatedAt);
  const assistantCreatedAtMs = parseFiniteTimestamp(assistantCreatedAt);
  const candidate = value as Partial<ChatAttentionRequest>;
  const requestedAtMs = parseFiniteTimestamp(candidate.requestedAt);
  if (
    typeof candidate.sessionId !== "string" ||
    candidate.sessionId !== sessionId ||
    typeof candidate.turnId !== "string" ||
    candidate.turnId !== assistantTurnId ||
    !normalizedAssistantCreatedAt ||
    // requestedAt must itself be canonical UTC ISO — instant equality alone
    // (checked next) would otherwise accept a noncanonical requestedAt that
    // merely parses to the same instant as the assistant's canonical
    // createdAt, silently canonicalizing it below instead of discarding it.
    !isCanonicalIsoInstant(candidate.requestedAt) ||
    requestedAtMs === null ||
    assistantCreatedAtMs === null ||
    requestedAtMs !== assistantCreatedAtMs ||
    typeof candidate.reason !== "string" ||
    !VALID_ATTENTION_REASON_SET.has(candidate.reason)
  ) {
    return null;
  }
  return {
    sessionId: candidate.sessionId,
    turnId: candidate.turnId,
    requestedAt: normalizedAssistantCreatedAt,
    reason: candidate.reason,
  };
}

// Walks only the selected leaf's own ancestor chain — never the whole turn
// set — so cost is O(chain length) once the id map is built. `byId` is built
// once per activeConversationTurns() call (a single O(n) pass over the file),
// not per turn, so there is no quadratic re-walk here: no other turn's chain
// is ever inspected, and root-level siblings elsewhere in the file (a
// regenerate/rerun that starts a fresh root turn, for instance) are simply
// never visited. `seen` catches a cycle back into this one walk.
function resolveAncestorChainFromMap(
  byId: ReadonlyMap<string, ChatTurn>,
  leafId: string,
): { size: number } | null {
  let current = byId.get(leafId);
  if (!current) return null;
  const seen = new Set<string>();
  while (current) {
    if (seen.has(current.id)) return null;
    seen.add(current.id);
    const parentId = current.parentId ?? null;
    if (parentId === null) return { size: seen.size };
    current = byId.get(parentId);
    if (!current) return null;
  }
  return null;
}

function resolveAncestorChain(turns: ChatTurn[], leafId: string): { size: number } | null {
  return resolveAncestorChainFromMap(new Map(turns.map((turn) => [turn.id, turn])), leafId);
}

function resolvableAncestorChainSize(turns: ChatTurn[], leafId: string): number | null {
  return resolveAncestorChain(turns, leafId)?.size ?? null;
}

function hasResolvableAncestorChain(turns: ChatTurn[], leafId: string): boolean {
  return resolvableAncestorChainSize(turns, leafId) !== null;
}

function soleResolvableLeafId(turns: ChatTurn[]): string | null {
  const childCounts = new Map<string, number>();
  let rootCount = 0;
  for (const turn of turns) {
    const parentId = turn.parentId ?? null;
    if (parentId === null) {
      rootCount += 1;
      continue;
    }
    const nextCount = (childCounts.get(parentId) ?? 0) + 1;
    childCounts.set(parentId, nextCount);
    if (nextCount > 1) return null;
  }

  if (rootCount !== 1) return null;
  const leaves = turns.filter((turn) => !childCounts.has(turn.id));
  if (leaves.length !== 1) return null;
  if (resolvableAncestorChainSize(turns, leaves[0].id) !== turns.length) return null;
  return leaves[0].id;
}

async function ensureDir() {
  await mkdir(CONV_DIR, { recursive: true });
}

export function isSafeConversationSessionId(sessionId: string): boolean {
  if (!sessionId || sessionId.length > 240) return false;
  if (sessionId === "." || sessionId === "..") return false;
  if (sessionId.includes("/") || sessionId.includes("\\") || sessionId.includes("\0")) {
    return false;
  }
  return path.basename(sessionId) === sessionId;
}

function pathFor(sessionId: string): string {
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

/**
 * Whether a transcript file exists for this session, readable or not. Lets a
 * caller tell "never written" from "written but unreadable", which
 * `loadConversation` folds into one null. Errors other than absence (and an
 * unsafe id) report true, so a caller fails closed.
 */
export async function conversationFileExists(sessionId: string): Promise<boolean> {
  try {
    await stat(pathFor(sessionId));
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException)?.code !== "ENOENT";
  }
}

export async function loadConversation(sessionId: string): Promise<ConversationFile | null> {
  try {
    const raw = await readFile(pathFor(sessionId), "utf8");
    const conv = JSON.parse(raw) as ConversationFile;
    // Lazy migration: only genuinely pre-branching files (parentId absent
    // throughout) are linearized here. Explicit null roots describe authored
    // structure, so a missing activeLeafId there is ambiguous/corrupt and must
    // not be rewritten into a fake linear history.
    if (!conv.activeLeafId && conv.turns.length > 0) {
      if (isLegacyLinearHistory(conv.turns)) {
        const { turns, activeLeafId } = linearizeLegacy(conv.turns);
        conv.turns = turns;
        conv.activeLeafId = activeLeafId;
      } else {
        const structuralTurns = conv.turns.filter((turn) => !(turn.role === "system" && turn.parentId == null));
        const inferredLeafId = soleResolvableLeafId(structuralTurns);
        if (inferredLeafId) conv.activeLeafId = inferredLeafId;
      }
    }
    return conv;
  } catch {
    return null;
  }
}

/**
 * Total on-disk bytes of transcripts held by the read cache.
 *
 * Chosen against the one hard number nearby: `MAX_TURNS_PAYLOAD_BYTES` in
 * `server/conversation-write-guards.ts` caps a single client write at 8 MiB, so
 * this holds roughly the working set a reader moves between rather than a fixed
 * count that could mean 8 MiB or 800. The parsed object is larger than its JSON
 * text, so the real footprint is a multiple of this — deliberately modest for
 * that reason, and because the packaged sidecar runs on a heap pinned by
 * `scripts/heap-limits.mjs`.
 */
const CONVERSATION_READ_CACHE_MAX_BYTES = 32 * 1024 * 1024;

/**
 * How long a transcript may be served from the read cache (#5607). Every hit
 * is already verified against a SHA-256 of the file's bytes, so this is only
 * a backstop; the store cache's 1 s default meant any reopen more than a
 * second later re-parsed the file (46 ms for a 21 MB transcript). The byte
 * bound above, not this, is what limits memory.
 */
const CONVERSATION_READ_CACHE_TTL_MS = 10 * 60_000;

/**
 * {@link loadConversation} with the transcript held across requests.
 *
 * `GET /api/chat/conversation/[id]` is not a once-per-open path: `chat-list.tsx`
 * wires `hoverPrefetchConversation` to every row's `onMouseEnter` and
 * `prefetchConversation` to `onPointerDown`/`onFocus`, so running a pointer down
 * the list asks for whole transcripts in sequence. Each one was a full
 * `readFile` + `JSON.parse` plus the lazy branching migration above.
 *
 * Only the transcript is cached. The route's `context` half comes from
 * `linkedContextForSession` -> `loadBoard`, which changes independently of the
 * transcript, so caching the assembled payload on the transcript's stat would
 * let a chat show board links that no longer exist. Keeping the two apart is
 * what makes this safe; `loadBoard` is separately cheap now that `loadProjects`
 * is itself cached.
 *
 * Invalidation needs no call site: `saveConversation` writes through
 * `writeJsonAtomic`, and `writeFileAtomic` drops the cached entry for whatever
 * path it replaced.
 */
export async function loadConversationCached(sessionId: string): Promise<ConversationFile | null> {
  let filePath: string;
  try {
    filePath = pathFor(sessionId);
  } catch {
    // pathFor rejects an unsafe session id by throwing. loadConversation folds
    // that into `null` via its own catch, and this must behave identically —
    // a caching wrapper is not the place to start surfacing a new exception.
    return null;
  }
  return readCachedStore(filePath, () => loadConversation(sessionId), {
    maxBytes: CONVERSATION_READ_CACHE_MAX_BYTES,
    ttlMs: CONVERSATION_READ_CACHE_TTL_MS,
  });
}

export type ConversationFileRevision = {
  /** SHA-256 of the transcript file's bytes. */
  digest: string;
  /** Loads the transcript through the read cache without re-hashing the file. */
  load(): Promise<ConversationFile | null>;
};

/**
 * The transcript's content digest, taken before anything is parsed, so a
 * conditional GET can answer 304 without loading, cloning or serializing the
 * transcript (#5607). `load` reuses the same identity: if the file is replaced
 * between the two, the value is filed under the older identity and the next
 * read misses, and the caller's tag is the older one, so the client's next
 * revalidation gets the newer transcript rather than a false 304.
 */
export async function conversationFileRevision(
  sessionId: string,
): Promise<ConversationFileRevision | null> {
  let filePath: string;
  let identity: FileIdentity;
  try {
    filePath = pathFor(sessionId);
    identity = await inspectStoreFile(filePath);
  } catch {
    return null;
  }
  return {
    digest: identity.digest,
    load: () =>
      readCachedStore(filePath, () => loadConversation(sessionId), {
        maxBytes: CONVERSATION_READ_CACHE_MAX_BYTES,
        ttlMs: CONVERSATION_READ_CACHE_TTL_MS,
        identity,
      }),
  };
}

/** Serialize read-modify-write operations for one conversation. Atomic file
 * replacement prevents torn JSON; this lock additionally prevents two valid
 * snapshots (for example model PATCH and turn completion) losing each other. */
export async function withConversationLock<T>(
  sessionId: string,
  operation: () => Promise<T>,
): Promise<T> {
  if (!isSafeConversationSessionId(sessionId)) throw new Error("invalid session id");
  return conversationTransaction(sessionId, operation);
}

/** Whether any turn still carries a pasted image inline (#5611). */
export function hasInlineImages(conv: Pick<ConversationFile, "turns">): boolean {
  return conv.turns.some((turn) =>
    turn.attachments?.some((attachment) =>
      typeof attachment?.dataUrl === "string"
      && attachment.dataUrl.slice(0, 11).toLowerCase() === "data:image/"
      && !attachment.storedId,
    ),
  );
}

/**
 * Move a transcript's inline images to the attachment store now, rather than
 * on a next write that an old chat may never get (#5611). Unlike
 * saveConversation this keeps `updatedAt` — nothing the user did changed the
 * chat, so it must not jump in the list — and it rewrites the file exactly as
 * read apart from the moved bytes: the raw JSON is used, not loadConversation's
 * in-memory legacy migration. An image the store refuses stays inline.
 * Returns how many images moved; 0 leaves the file untouched.
 */
export async function migrateConversationInlineImages(sessionId: string): Promise<number> {
  return withConversationLock(sessionId, async () => {
    const file = pathFor(sessionId);
    let conv: ConversationFile;
    try {
      conv = JSON.parse(await readFile(file, "utf8")) as ConversationFile;
    } catch {
      return 0;
    }
    if (!Array.isArray(conv?.turns) || !hasInlineImages(conv)) return 0;
    const createdIds: string[] = [];
    try {
      const moved = await externalizeInlineImages(conv.turns, createdIds);
      if (moved === 0) return 0;
      await writeJsonAtomic(file, conv);
      conversationSummaryCache.delete(file);
      return moved;
    } catch (error) {
      // The raw file is still authoritative. Never delete pre-existing ids,
      // and do not accumulate a fresh orphan on every conditional retry.
      await Promise.allSettled(createdIds.map(removeChatImageAttachment));
      throw error;
    }
  });
}

export async function saveConversation(conv: ConversationFile): Promise<void> {
  await ensureDir();
  // Inline base64 images leave the transcript for the attachment store on the
  // conversation's next write (#5587), so reopening it no longer ships them.
  await externalizeInlineImages(conv.turns);
  conv.updatedAt = new Date().toISOString();
  // Atomic replace (cave-1v95): conversations are the highest-churn store —
  // a crash mid-write must leave the previous transcript intact, never a
  // torn half-JSON that loadConversation silently drops.
  await writeJsonAtomic(pathFor(conv.sessionId), conv);
  conversationSummaryCache.delete(pathFor(conv.sessionId));
  // Bust the sessions-list SWR cache (cave-53yx): a new or updated
  // conversation must be visible to the event-driven list refresh that fires
  // right after the save, not 1-2 polls later.
  invalidateSessionsListCache([conv.sessionId]);
}

export async function appendTurn(sessionId: string, turn: ChatTurn): Promise<void> {
  const conv = await loadConversation(sessionId);
  if (!conv) return;
  conv.turns.push(turn);
  await saveConversation(conv);
}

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

/**
 * First-turn visibility (cave-0g2x): persist a stub conversation the moment a
 * new chat's session id is announced, so /api/sessions/list can surface the
 * chat during its entire first turn — and so a mid-turn crash leaves a listed
 * chat with the user's message instead of nothing. No-op when a conversation
 * already exists (resumed turns must never be clobbered). Returns true when
 * the stub was created.
 *
 * The stub deliberately has no assistant turn, so its summary carries no
 * terminal status (see conversationTerminalStatus) — the session-list merge
 * then leaves any live daemon status untouched.
 */
export async function createConversationStub(seed: ConversationStubSeed): Promise<boolean> {
  return withConversationLock(seed.sessionId, async () => {
    if (await loadConversation(seed.sessionId)) return false;
    const now = new Date().toISOString();
    const attentionClearOperationId = normalizeChatAttentionOperationId(
      seed.userTurn.attentionClearOperationId,
    );
    await saveConversation({
      sessionId: seed.sessionId,
      familiarId: seed.familiarId,
      harness: seed.harness,
      ...(seed.inferenceRouteId ? { inferenceRouteId: seed.inferenceRouteId } : {}),
      ...(seed.model ? { model: seed.model } : {}),
      ...(seed.runtime ? { runtime: seed.runtime } : {}),
      ...(seed.title ? { title: seed.title } : {}),
      ...(seed.origin ? { origin: seed.origin } : {}),
      ...(seed.modelIntent ? { modelIntent: seed.modelIntent } : {}),
      createdAt: now,
      updatedAt: now,
      turns: [
        {
          id: seed.userTurn.id,
          role: "user",
          text: seed.userTurn.text,
          ...(seed.userTurn.attachments?.length
            ? { attachments: seed.userTurn.attachments }
            : {}),
          ...(seed.userTurn.reasoningEffort
            ? { reasoningEffort: seed.userTurn.reasoningEffort }
            : {}),
          ...(seed.userTurn.responseSpeed
            ? { responseSpeed: seed.userTurn.responseSpeed }
            : {}),
          ...(seed.userTurn.modelControls && Object.keys(seed.userTurn.modelControls).length > 0
            ? { modelControls: seed.userTurn.modelControls }
            : {}),
          ...(seed.userTurn.modelOverride
            ? { modelOverride: seed.userTurn.modelOverride }
            : {}),
          ...(seed.userTurn.modelOverrideScope === "runtime-default"
            ? { modelOverrideScope: "runtime-default" as const }
            : {}),
          ...(attentionClearOperationId ? { attentionClearOperationId } : {}),
          createdAt: now,
          parentId: null,
        },
      ],
      activeLeafId: seed.userTurn.id,
      pendingUserTurnId: seed.userTurn.id,
    });
    return true;
  });
}

export async function persistQueuedOfflineConversation(
  seed: QueuedOfflineConversationSeed,
): Promise<void> {
  await withConversationLock(seed.sessionId, async () => {
    const existing = await loadConversation(seed.sessionId);
    const attentionClearOperationId = normalizeChatAttentionOperationId(
      seed.userTurn.attentionClearOperationId,
    );
    const conv = existing ?? {
      sessionId: seed.sessionId,
      familiarId: seed.familiarId,
      harness: seed.harness,
      ...(seed.inferenceRouteId ? { inferenceRouteId: seed.inferenceRouteId } : {}),
      ...(seed.model ? { model: seed.model } : {}),
      ...(seed.runtime ? { runtime: seed.runtime } : {}),
      ...(seed.title ? { title: seed.title } : {}),
      ...(seed.origin ? { origin: seed.origin } : {}),
      ...(seed.modelIntent ? { modelIntent: seed.modelIntent } : {}),
      createdAt: seed.createdAt,
      updatedAt: seed.createdAt,
      turns: [],
    };
    conv.familiarId = seed.familiarId;
    conv.harness = seed.harness;
    if (seed.inferenceRouteId !== undefined) conv.inferenceRouteId = seed.inferenceRouteId;
    if (seed.model !== undefined) conv.model = seed.model;
    if (seed.runtime !== undefined) conv.runtime = seed.runtime;
    if (!conv.title && seed.title) conv.title = seed.title;
    if (!conv.origin && seed.origin) conv.origin = seed.origin;
    if (!conv.modelIntent && seed.modelIntent) conv.modelIntent = seed.modelIntent;
    if (seed.harnessSessionId) conv.harnessSessionId = seed.harnessSessionId;
    // A replayed turn that reached its target runtime completes the handoff.
    // Without this the marker outlives the transition it described and every
    // later send keeps starting fresh instead of resuming the new runtime.
    if (
      seed.settlesRuntimeHandoff &&
      conv.pendingRuntimeHandoff &&
      canonicalHarnessId(conv.pendingRuntimeHandoff.toHarness) === canonicalHarnessId(seed.harness)
    ) {
      delete conv.pendingRuntimeHandoff;
    }

    const existingTurn = conv.turns.find((turn) => turn.id === seed.userTurn.id);
    if (!existingTurn) {
      const parentId = seed.userTurn.parentId !== undefined
        ? seed.userTurn.parentId
        : existing?.activeLeafId ?? null;
      conv.turns.push({
        id: seed.userTurn.id,
        role: "user",
        text: seed.userTurn.text,
        ...(seed.userTurn.attachments?.length ? { attachments: seed.userTurn.attachments } : {}),
        ...(seed.userTurn.reasoningEffort ? { reasoningEffort: seed.userTurn.reasoningEffort } : {}),
        ...(seed.userTurn.responseSpeed ? { responseSpeed: seed.userTurn.responseSpeed } : {}),
        ...(seed.userTurn.modelControls && Object.keys(seed.userTurn.modelControls).length > 0
          ? { modelControls: seed.userTurn.modelControls }
          : {}),
        ...(seed.userTurn.modelOverride ? { modelOverride: seed.userTurn.modelOverride } : {}),
        ...(seed.userTurn.modelOverrideScope === "runtime-default"
          ? { modelOverrideScope: "runtime-default" as const }
          : {}),
        ...(attentionClearOperationId ? { attentionClearOperationId } : {}),
        createdAt: seed.createdAt,
        ...(parentId != null ? { parentId } : { parentId: null }),
      });
      conv.activeLeafId = seed.userTurn.id;
    }
    delete conv.pendingUserTurnId;
    if (!existing) {
      conv.updatedAt = seed.createdAt;
    }
    await saveConversation(conv);
  });
}

/**
 * Remove a pending stub turn (createConversationStub) from a loaded
 * conversation before the end-of-stream save re-appends the authoritative
 * user turn under the same id. Re-points the active leaf (and, defensively,
 * any child turns) at the stub's parent so branch-parent derivation never
 * self-parents the re-appended turn. Returns true when a stub turn was
 * removed — i.e. the conversation only exists because of this run's stub,
 * which callers use to keep first-exchange behaviors (auto-naming) firing.
 */
export function stripConversationStubTurn(
  conv: ConversationFile,
  stubTurnId: string | null | undefined,
): boolean {
  // Any end-of-stream save settles the pending state — including a resumed
  // turn saved by a NEW server process after a crash (its in-memory stub id
  // is long gone, and the crashed turn's stub deliberately stays in the tree
  // as the record of the lost prompt).
  delete conv.pendingUserTurnId;
  if (!stubTurnId) return false;
  const stub = conv.turns.find((turn) => turn.id === stubTurnId);
  if (!stub) return false;
  const parentId = stub.parentId ?? null;
  conv.turns = conv.turns.filter((turn) => turn.id !== stubTurnId);
  for (const turn of conv.turns) {
    if (turn.parentId === stubTurnId) turn.parentId = parentId;
  }
  if (conv.activeLeafId === stubTurnId) {
    conv.activeLeafId = parentId ?? undefined;
  }
  return true;
}

export async function deleteConversation(sessionId: string): Promise<boolean> {
  try {
    const file = pathFor(sessionId);
    await unlink(file);
    conversationSummaryCache.delete(file);
    conversationCreatedAtByFile.delete(file);
    // A deleted transcript's summary (title included) must not outlive it in
    // the persisted index until some later scan happens to rewrite it.
    scheduleSummaryIndexWrite();
    invalidateSessionsListCache([sessionId]);
    return true;
  } catch {
    return false;
  }
}

/**
 * The row substituted for a transcript this scan could not read or parse.
 *
 * `createdAt` is carried over from the last scan that COULD read the file,
 * because it is the one field on the record that never changes: the last value
 * read is still the true one, however unreadable the file is now. Serving it is
 * not a guess, and dropping it is not free — `/api/client/v1/conversations`
 * pages on `createdAt`, and a row that loses it falls to the tail of that
 * ordering while a client's cursor is open, so a file that flips between
 * readable and unreadable moves a row past the cursor in one direction or the
 * other every time it flips (cave-wbxcu).
 *
 * A file this process has NEVER read has no such value, and there is nothing to
 * derive one from — the contents are exactly what cannot be reached. Those rows
 * carry no `createdAt` and sort to the tail, which is the same place they have
 * always sorted; a walk that starts and ends while the file is unreadable sees
 * them in one stable position.
 */
function fallbackConversationSummary(
  sessionId: string,
  mtimeMs: number,
  lastKnownCreatedAt: string | undefined,
): ConversationSummary {
  return {
    sessionId,
    familiarId: "",
    ...(lastKnownCreatedAt ? { createdAt: lastKnownCreatedAt } : {}),
    updatedAt: new Date(mtimeMs).toISOString(),
  };
}

async function readConversationSummary(
  file: string,
  fallbackSessionId: string,
  mtimeMs: number,
  fileSize: number,
): Promise<{ summary: ConversationSummary | null; bytesRead: number; cacheable: boolean }> {
  const lastKnownCreatedAt = conversationCreatedAtByFile.get(file);
  let raw: string;
  try {
    raw = await readFile(file, "utf8");
  } catch {
    // A sharing violation or other transient read failure must be retried on
    // the next scan even when the file's stat key did not change.
    return {
      summary: fallbackConversationSummary(fallbackSessionId, mtimeMs, lastKnownCreatedAt),
      bytesRead: 0,
      cacheable: false,
    };
  }

  let conv: ConversationFile;
  try {
    conv = JSON.parse(raw) as ConversationFile;
  } catch {
    return {
      summary: fallbackConversationSummary(fallbackSessionId, mtimeMs, lastKnownCreatedAt),
      bytesRead: fileSize,
      cacheable: true,
    };
  }

  try {
    // Derive active-path signals without mutating the on-disk file: legacy
    // truly-linear transcripts still project a synthetic path, while corrupt or
    // ambiguous branch state fails quiet instead of picking a branch implicitly.
    const signals = deriveConversationSignals(conv);
    const opening = conversationOpeningLine(conv);
    // Remember it for the scans that cannot read this file. Recorded only from a
    // read that actually parsed, and only for a value the record really carries,
    // so a fallback row never serves a `createdAt` no transcript ever had.
    if (typeof conv.createdAt === "string" && conv.createdAt.trim()) {
      conversationCreatedAtByFile.set(file, conv.createdAt);
    } else {
      conversationCreatedAtByFile.delete(file);
    }
    return {
      summary: {
        sessionId: conv.sessionId,
        ...(conv.harnessSessionId ? { harnessSessionId: conv.harnessSessionId } : {}),
        familiarId: conv.familiarId,
        // Absent rather than `undefined`: a persisted summary (#5569) cannot
        // carry an undefined key, and a hydrated row must equal a fresh read.
        ...(conv.harness !== undefined ? { harness: conv.harness } : {}),
        ...(conv.inferenceRouteId ? { inferenceRouteId: conv.inferenceRouteId } : {}),
        ...(conv.model !== undefined ? { model: conv.model } : {}),
        ...(conv.runtime !== undefined ? { runtime: conv.runtime } : {}),
        ...(conv.title !== undefined ? { title: conv.title } : {}),
        ...opening,
        ...(conv.noProject ? { noProject: true as const } : {}),
        ...(conv.origin !== undefined ? { origin: conv.origin } : {}),
        ...(conv.flowOutcome ? { flowOutcome: conv.flowOutcome } : {}),
        ...(conv.branch ? { branch: conv.branch } : {}),
        ...(conv.prUrl ? { prUrl: conv.prUrl } : {}),
        ...(signals.terminal
          ? { status: signals.terminal.status, exitCode: signals.terminal.exitCode }
          : {}),
        ...(conv.pendingUserTurnId ? { pending: true } : {}),
        ...(signals.attentionEvidence ? { attentionEvidence: signals.attentionEvidence } : {}),
        ...(conv.createdAt !== undefined ? { createdAt: conv.createdAt } : {}),
        updatedAt: conv.updatedAt,
      },
      bytesRead: fileSize,
      cacheable: true,
    };
  } catch {
    // loadConversation() treats any invalid conversation shape like a parse
    // failure, so preserve listConversations()'s filename/mtime fallback row.
    return {
      summary: fallbackConversationSummary(fallbackSessionId, mtimeMs, lastKnownCreatedAt),
      bytesRead: fileSize,
      cacheable: true,
    };
  }
}

export async function listConversations(): Promise<ConversationSummary[]> {
  const startedAt = performance.now();
  const scanCount = ++conversationListScanCount;
  await ensureDir();
  let entries: string[];
  try {
    entries = await readdir(CONV_DIR);
  } catch {
    if (scanCount >= conversationListMetrics.scanCount) {
      conversationListMetrics = {
        scanCount,
        filesSeen: 0,
        cacheHits: 0,
        cacheMisses: 0,
        cacheHitRate: 0,
        bytesRead: 0,
        durationMs: performance.now() - startedAt,
        peakReadConcurrency: 0,
        cacheEntries: conversationSummaryCache.size,
      };
    }
    return [];
  }

  await hydrateSummaryIndex();
  const names = entries.filter((name) => name.endsWith(".json"));
  const files = names.map((name) => path.join(/* turbopackIgnore: true */ CONV_DIR, name));
  const liveFiles = new Set(files);
  let pruned = 0;
  for (const file of conversationSummaryCache.keys()) {
    if (!liveFiles.has(file)) {
      conversationSummaryCache.delete(file);
      pruned += 1;
    }
  }
  // The remembered createdAt outlives every change to a file, but not the file:
  // a transcript that is gone has no row to substitute, and a later transcript
  // reusing the id is a different conversation.
  for (const file of conversationCreatedAtByFile.keys()) {
    if (!liveFiles.has(file)) conversationCreatedAtByFile.delete(file);
  }

  const results: Array<ConversationSummary | null | undefined> = new Array(names.length);
  let nextIndex = 0;
  let cacheHits = 0;
  let cacheMisses = 0;
  let bytesRead = 0;
  let activeReads = 0;
  let peakReadConcurrency = 0;

  const worker = async () => {
    while (true) {
      const index = nextIndex++;
      if (index >= names.length) return;
      const name = names[index];
      const file = files[index];
      try {
        const info = await stat(file);
        const cached = conversationSummaryCache.get(file);
        if (
          cached &&
          cached.mtimeMs === info.mtimeMs &&
          cached.ctimeMs === info.ctimeMs &&
          cached.size === info.size
        ) {
          cacheHits += 1;
          results[index] = cached.summary;
          continue;
        }

        cacheMisses += 1;
        activeReads += 1;
        peakReadConcurrency = Math.max(peakReadConcurrency, activeReads);
        let loaded: Awaited<ReturnType<typeof readConversationSummary>>;
        try {
          loaded = await readConversationSummary(
            file,
            name.replace(/\.json$/, ""),
            info.mtimeMs,
            info.size,
          );
        } finally {
          activeReads -= 1;
        }
        bytesRead += loaded.bytesRead;
        if (loaded.cacheable) {
          conversationSummaryCache.set(file, {
            mtimeMs: info.mtimeMs,
            ctimeMs: info.ctimeMs,
            size: info.size,
            summary: loaded.summary,
          });
        } else {
          conversationSummaryCache.delete(file);
        }
        results[index] = loaded.summary;
      } catch {
        conversationSummaryCache.delete(file);
        results[index] = null;
      }
    }
  };

  await Promise.all(
    Array.from(
      { length: Math.min(CONVERSATION_LIST_READ_CONCURRENCY, names.length) },
      worker,
    ),
  );

  if (cacheMisses > 0 || pruned > 0 || summaryIndexDirty) scheduleSummaryIndexWrite();
  const summaries = results.filter((summary): summary is ConversationSummary => Boolean(summary));
  summaries.sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1));
  if (scanCount >= conversationListMetrics.scanCount) {
    conversationListMetrics = {
      scanCount,
      filesSeen: names.length,
      cacheHits,
      cacheMisses,
      cacheHitRate: names.length === 0 ? 0 : cacheHits / names.length,
      bytesRead,
      durationMs: performance.now() - startedAt,
      peakReadConcurrency,
      cacheEntries: conversationSummaryCache.size,
    };
  }
  return summaries;
}

// ── Content search (CHAT-D9-02) ──────────────────────────────────────────────
// "Where did we discuss X" — scan stored transcripts for a case-insensitive
// substring and return one hit per conversation with a snippet around the
// first match. Pure-ish + bounded: cheap text pre-filter before JSON.parse,
// oversized files skipped, corrupt files skipped, result count capped.

export type ConversationSearchHit = {
  sessionId: string;
  title?: string;
  /** Single-line excerpt (~80 chars) around the first match. */
  snippet: string;
  /** Total occurrences across the conversation's turn texts. */
  matchCount: number;
};

const SEARCH_DEFAULT_LIMIT = 30;
const SEARCH_MAX_FILE_BYTES = 2 * 1024 * 1024;
const SEARCH_SNIPPET_RADIUS = 40;

function searchSnippet(text: string, index: number, matchLength: number): string {
  const start = Math.max(0, index - SEARCH_SNIPPET_RADIUS);
  const end = Math.min(text.length, index + matchLength + SEARCH_SNIPPET_RADIUS);
  let excerpt = text.slice(start, end).replace(/\s+/g, " ").trim();
  if (start > 0) excerpt = `…${excerpt}`;
  if (end < text.length) excerpt = `${excerpt}…`;
  return excerpt;
}

// Bounded per-file projected text cache, keyed by absolute path and invalidated
// by mtime. Stores only display-projected turn strings (never raw ConversationFile
// ASTs, attachments, or duplicated raw JSON) under strict byte + entry + TTL caps
// so repeated searches stay fast without pinning hundreds of MiB of V8 heap.
type SearchProjectedTurn = { text: string; lower: string };
type ConvSearchIndexEntry = {
  mtimeMs: number;
  sessionId: string;
  title?: string;
  updatedAt: string;
  turns: SearchProjectedTurn[];
  estimatedBytes: number;
};

const SEARCH_CACHE_MAX_ENTRIES = 500;
const SEARCH_CACHE_MAX_BYTES = 16 * 1024 * 1024;
const SEARCH_CACHE_MAX_ENTRY_BYTES = 512 * 1024;
const SEARCH_CACHE_TTL_MS = 10 * 60 * 1000;
const SEARCH_READ_CONCURRENCY = 16;
const CONV_SEARCH_INDEX_PATH = path.join(
  /* turbopackIgnore: true */ caveHome(),
  "conversation-search-index.sqlite",
);
const CONV_SEARCH_TURN_SEP = "\u001E";
const CONV_SEARCH_SCHEMA_VERSION = 1;

const searchCache = new BoundedLruCache<string, ConvSearchIndexEntry>({
  maxEntries: SEARCH_CACHE_MAX_ENTRIES,
  maxBytes: SEARCH_CACHE_MAX_BYTES,
  maxEntryBytes: SEARCH_CACHE_MAX_ENTRY_BYTES,
  ttlMs: SEARCH_CACHE_TTL_MS,
  sizeOf: (entry) => entry.estimatedBytes,
});

type ConvSearchDbHandle = {
  exec(sql: string): void;
  prepare(sql: string): {
    all(...params: unknown[]): Record<string, unknown>[];
    get(...params: unknown[]): Record<string, unknown> | undefined;
    run(...params: unknown[]): unknown;
  };
  close(): void;
};

let convSearchDb: ConvSearchDbHandle | null = null;
let convSearchDbOpening: Promise<ConvSearchDbHandle | null> | null = null;
let convSearchMeta = new Map<string, { mtimeMs: number; size: number }>();

const CONV_SEARCH_SCHEMA = `
CREATE TABLE IF NOT EXISTS conv_search_meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS conv_search_docs (
  file_name TEXT PRIMARY KEY,
  mtime_ms REAL NOT NULL,
  file_size INTEGER NOT NULL,
  session_id TEXT NOT NULL,
  title TEXT,
  updated_at TEXT NOT NULL,
  projected_text TEXT NOT NULL
);
CREATE VIRTUAL TABLE IF NOT EXISTS conv_search_fts USING fts5(
  projected_text,
  content='conv_search_docs',
  content_rowid='rowid',
  tokenize='trigram'
);
CREATE TRIGGER IF NOT EXISTS conv_search_ai AFTER INSERT ON conv_search_docs BEGIN
  INSERT INTO conv_search_fts(rowid, projected_text) VALUES (new.rowid, new.projected_text);
END;
CREATE TRIGGER IF NOT EXISTS conv_search_ad AFTER DELETE ON conv_search_docs BEGIN
  INSERT INTO conv_search_fts(conv_search_fts, rowid, projected_text) VALUES ('delete', old.rowid, old.projected_text);
END;
CREATE TRIGGER IF NOT EXISTS conv_search_au AFTER UPDATE OF projected_text ON conv_search_docs BEGIN
  INSERT INTO conv_search_fts(conv_search_fts, rowid, projected_text) VALUES ('delete', old.rowid, old.projected_text);
  INSERT INTO conv_search_fts(rowid, projected_text) VALUES (new.rowid, new.projected_text);
END;
`;

function resetConversationSearchIndex(): void {
  if (convSearchDb) {
    try {
      convSearchDb.close();
    } catch {
      /* ignore close errors */
    }
    convSearchDb = null;
  }
  convSearchDbOpening = null;
  convSearchMeta.clear();
  for (const suffix of ["", "-wal", "-shm"]) {
    try {
      unlinkSync(`${CONV_SEARCH_INDEX_PATH}${suffix}`);
    } catch {
      /* absent is the goal */
    }
  }
}

async function openConversationSearchDb(): Promise<ConvSearchDbHandle | null> {
  if (convSearchDb) return convSearchDb;
  if (convSearchDbOpening) return convSearchDbOpening;
  convSearchDbOpening = (async () => {
    try {
      const { DatabaseSync } = (await import("node:sqlite")) as unknown as {
        DatabaseSync: new (file: string) => ConvSearchDbHandle;
      };
      await mkdir(path.dirname(CONV_SEARCH_INDEX_PATH), { recursive: true });
      const openFresh = () => {
        const db = new DatabaseSync(CONV_SEARCH_INDEX_PATH);
        db.exec("PRAGMA journal_mode = WAL");
        db.exec("PRAGMA cache_size = -4000");
        db.exec(CONV_SEARCH_SCHEMA);
        const ver = db
          .prepare("SELECT value FROM conv_search_meta WHERE key = 'version'")
          .get() as { value?: string } | undefined;
        if (Number(ver?.value ?? 0) !== CONV_SEARCH_SCHEMA_VERSION) {
          db.exec("DELETE FROM conv_search_docs");
          db.prepare("INSERT OR REPLACE INTO conv_search_meta (key, value) VALUES ('version', ?)").run(
            String(CONV_SEARCH_SCHEMA_VERSION),
          );
        }
        return db;
      };
      let db: ConvSearchDbHandle;
      try {
        db = openFresh();
      } catch {
        for (const suffix of ["", "-wal", "-shm"]) {
          try {
            unlinkSync(`${CONV_SEARCH_INDEX_PATH}${suffix}`);
          } catch {
            /* ignore */
          }
        }
        db = openFresh();
      }
      const nextMeta = new Map<string, { mtimeMs: number; size: number }>();
      for (const row of db
        .prepare("SELECT file_name, mtime_ms, file_size FROM conv_search_docs")
        .all() as { file_name: string; mtime_ms: number; file_size: number }[]) {
        nextMeta.set(row.file_name, { mtimeMs: Number(row.mtime_ms), size: Number(row.file_size) });
      }
      convSearchMeta = nextMeta;
      convSearchDb = db;
      return db;
    } catch {
      return null;
    } finally {
      convSearchDbOpening = null;
    }
  })();
  return convSearchDbOpening;
}

export function getConversationSearchCacheStats(): { entries: number; bytes: number; maxBytes: number; maxEntries: number } {
  return {
    entries: searchCache.size,
    bytes: searchCache.bytes,
    maxBytes: SEARCH_CACHE_MAX_BYTES,
    maxEntries: SEARCH_CACHE_MAX_ENTRIES,
  };
}

function projectConversationForSearch(
  name: string,
  raw: string,
): { sessionId: string; title?: string; updatedAt: string; turnTexts: string[] } | null {
  let conv: ConversationFile | null = null;
  try {
    conv = JSON.parse(raw) as ConversationFile;
  } catch {
    return null;
  }
  if (!conv || !Array.isArray(conv.turns)) return null;
  const turnTexts: string[] = [];
  for (const turn of conv.turns) {
    const stored = typeof turn?.text === "string" ? turn.text : "";
    // Search what the transcript shows. Legacy reasoning tags are removed
    // from assistant turns on display, so their content is neither matched
    // nor quoted here.
    const text = turn?.role === "assistant"
      ? projectLegacyAssistantText(stored, Boolean(turn.cancelled || turn.isError))
      : stored;
    if (!text) continue;
    turnTexts.push(text);
  }
  return {
    sessionId:
      typeof conv.sessionId === "string" && conv.sessionId
        ? conv.sessionId
        : name.replace(/\.json$/, ""),
    ...(typeof conv.title === "string" && conv.title ? { title: conv.title } : {}),
    updatedAt: typeof conv.updatedAt === "string" ? conv.updatedAt : "",
    turnTexts,
  };
}

function buildSearchIndexEntry(name: string, mtimeMs: number, raw: string): ConvSearchIndexEntry | null {
  const projected = projectConversationForSearch(name, raw);
  if (!projected) return null;
  const turns: SearchProjectedTurn[] = [];
  let estimatedBytes = 256;
  for (const text of projected.turnTexts) {
    const lower = text.toLowerCase();
    turns.push({ text, lower });
    // UTF-16 JS string estimate for both text and lower (~4 bytes per code unit).
    estimatedBytes += text.length * 4 + 32;
  }
  return {
    mtimeMs,
    sessionId: projected.sessionId,
    ...(projected.title ? { title: projected.title } : {}),
    updatedAt: projected.updatedAt,
    turns,
    estimatedBytes,
  };
}

function matchTurnsForQuery(
  turnTexts: string[],
  q: string,
  qLower: string,
): { matchCount: number; snippet: string } {
  let matchCount = 0;
  let snippet = "";
  for (const text of turnTexts) {
    const lower = text.toLowerCase();
    let idx = lower.indexOf(qLower);
    if (idx < 0) continue;
    if (!snippet) snippet = searchSnippet(text, idx, q.length);
    while (idx >= 0) {
      matchCount += 1;
      idx = lower.indexOf(qLower, idx + qLower.length);
    }
  }
  return { matchCount, snippet };
}

async function searchConversationsWithSqlite(
  db: ConvSearchDbHandle,
  jsonNames: string[],
  q: string,
  qLower: string,
  limit: number,
  maxFileBytes: number,
): Promise<ConversationSearchHit[]> {
  const liveNames = new Set(jsonNames);
  const removedNames: string[] = [];
  for (const name of convSearchMeta.keys()) {
    if (!liveNames.has(name)) removedNames.push(name);
  }

  type PendingUpsert = {
    fileName: string;
    mtimeMs: number;
    fileSize: number;
    sessionId: string;
    title: string | null;
    updatedAt: string;
    projectedText: string;
  };
  const pendingUpserts: PendingUpsert[] = [];
  const invalidNames: string[] = [];

  let cursor = 0;
  const workerCount = Math.min(SEARCH_READ_CONCURRENCY, jsonNames.length);
  async function syncWorker(): Promise<void> {
    while (cursor < jsonNames.length) {
      const name = jsonNames[cursor++];
      try {
        const file = path.join(/* turbopackIgnore: true */ CONV_DIR, name);
        const info = await stat(file);
        const cached = convSearchMeta.get(name);
        if (cached && cached.mtimeMs === info.mtimeMs && cached.size === info.size) {
          continue;
        }
        if (info.size > SEARCH_MAX_FILE_BYTES) {
          // Record oversized file metadata with empty projected text so future
          // searches skip re-reading it unless modified.
          pendingUpserts.push({
            fileName: name,
            mtimeMs: info.mtimeMs,
            fileSize: info.size,
            sessionId: name.replace(/\.json$/, ""),
            title: null,
            updatedAt: "",
            projectedText: "",
          });
          continue;
        }
        const raw = await readFile(file, "utf8");
        const projected = projectConversationForSearch(name, raw);
        if (!projected) {
          invalidNames.push(name);
          continue;
        }
        pendingUpserts.push({
          fileName: name,
          mtimeMs: info.mtimeMs,
          fileSize: info.size,
          sessionId: projected.sessionId,
          title: projected.title ?? null,
          updatedAt: projected.updatedAt,
          projectedText: projected.turnTexts.join(CONV_SEARCH_TURN_SEP),
        });
      } catch {
        invalidNames.push(name);
      }
    }
  }

  if (workerCount > 0) {
    await Promise.all(Array.from({ length: workerCount }, () => syncWorker()));
  }

  if (removedNames.length > 0 || invalidNames.length > 0 || pendingUpserts.length > 0) {
    db.exec("BEGIN IMMEDIATE");
    try {
      const del = db.prepare("DELETE FROM conv_search_docs WHERE file_name = ?");
      for (const name of removedNames) {
        del.run(name);
        convSearchMeta.delete(name);
      }
      for (const name of invalidNames) {
        del.run(name);
        convSearchMeta.delete(name);
      }
      const upsert = db.prepare(
        `INSERT INTO conv_search_docs (
           file_name, mtime_ms, file_size, session_id, title, updated_at, projected_text
         ) VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(file_name) DO UPDATE SET
           mtime_ms = excluded.mtime_ms,
           file_size = excluded.file_size,
           session_id = excluded.session_id,
           title = excluded.title,
           updated_at = excluded.updated_at,
           projected_text = excluded.projected_text`,
      );
      for (const row of pendingUpserts) {
        upsert.run(
          row.fileName,
          row.mtimeMs,
          row.fileSize,
          row.sessionId,
          row.title,
          row.updatedAt,
          row.projectedText,
        );
        convSearchMeta.set(row.fileName, { mtimeMs: row.mtimeMs, size: row.fileSize });
      }
      db.exec("COMMIT");
      if (pendingUpserts.length + removedNames.length + invalidNames.length >= 100) {
        db.exec("PRAGMA shrink_memory");
      }
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }

  let candidateRows: Record<string, unknown>[];
  if (q.length >= 3) {
    const escaped = `"${q.replaceAll('"', '""')}"`;
    candidateRows = db
      .prepare(
        `SELECT d.session_id, d.title, d.updated_at, d.projected_text
         FROM conv_search_fts f
         JOIN conv_search_docs d ON d.rowid = f.rowid
         WHERE conv_search_fts MATCH ? AND d.file_size <= ?`,
      )
      .all(escaped, maxFileBytes);
  } else {
    candidateRows = db
      .prepare(
        `SELECT session_id, title, updated_at, projected_text
         FROM conv_search_docs
         WHERE file_size <= ? AND instr(lower(projected_text), ?) > 0`,
      )
      .all(maxFileBytes, qLower);
  }

  const hits: Array<ConversationSearchHit & { updatedAt: string }> = [];
  for (const row of candidateRows) {
    const projectedText = typeof row.projected_text === "string" ? row.projected_text : "";
    if (!projectedText) continue;
    const { matchCount, snippet } = matchTurnsForQuery(
      projectedText.split(CONV_SEARCH_TURN_SEP),
      q,
      qLower,
    );
    if (matchCount === 0) continue;
    hits.push({
      sessionId: String(row.session_id ?? ""),
      ...(typeof row.title === "string" && row.title ? { title: row.title } : {}),
      snippet,
      matchCount,
      updatedAt: String(row.updated_at ?? ""),
    });
  }

  hits.sort((a, b) => {
    if (a.updatedAt < b.updatedAt) return 1;
    if (a.updatedAt > b.updatedAt) return -1;
    return a.sessionId.localeCompare(b.sessionId);
  });
  return hits.slice(0, limit).map(({ updatedAt: _updatedAt, ...hit }) => hit);
}

export async function searchConversations(
  query: string,
  opts: { limit?: number; maxFileBytes?: number } = {},
): Promise<ConversationSearchHit[]> {
  const q = query.trim();
  if (q.length < 2) return [];
  const qLower = q.toLowerCase();
  const limit = Math.max(1, opts.limit ?? SEARCH_DEFAULT_LIMIT);
  const maxFileBytes = opts.maxFileBytes ?? SEARCH_MAX_FILE_BYTES;

  let entries: string[];
  try {
    entries = await readdir(CONV_DIR);
  } catch {
    return [];
  }

  const jsonNames = entries.filter((n) => n.endsWith(".json"));
  const db = await openConversationSearchDb();
  if (db) {
    try {
      return await searchConversationsWithSqlite(db, jsonNames, q, qLower, limit, maxFileBytes);
    } catch {
      resetConversationSearchIndex();
    }
  }

  // Fallback path if SQLite is unavailable: bounded in-memory LRU scan.
  if (searchCache.size > 0) {
    const live = new Set(
      jsonNames.map((n) => path.join(/* turbopackIgnore: true */ CONV_DIR, n)),
    );
    for (const key of [...searchCache.keys()]) if (!live.has(key)) searchCache.delete(key);
  }

  const hits: Array<ConversationSearchHit & { updatedAt: string }> = [];
  let cursor = 0;
  const workerCount = Math.min(SEARCH_READ_CONCURRENCY, jsonNames.length);

  async function scanWorker(): Promise<void> {
    while (cursor < jsonNames.length) {
      const name = jsonNames[cursor++];
      try {
        const file = path.join(/* turbopackIgnore: true */ CONV_DIR, name);
        const info = await stat(file);
        if (info.size > maxFileBytes) {
          searchCache.delete(file); // too big now — don't keep a stale entry
          continue;
        }
        const now = Date.now();
        let entry = searchCache.getCached(file, now);
        if (!entry || entry.mtimeMs !== info.mtimeMs) {
          const raw = await readFile(file, "utf8");
          if (!raw.toLowerCase().includes(qLower)) continue;
          const built = buildSearchIndexEntry(name, info.mtimeMs, raw);
          if (!built) {
            searchCache.delete(file);
            continue;
          }
          entry = built;
          searchCache.setCached(file, entry, now);
        }
        let matchCount = 0;
        let snippet = "";
        for (const turn of entry.turns) {
          let idx = turn.lower.indexOf(qLower);
          if (idx < 0) continue;
          if (!snippet) snippet = searchSnippet(turn.text, idx, q.length);
          while (idx >= 0) {
            matchCount += 1;
            idx = turn.lower.indexOf(qLower, idx + qLower.length);
          }
        }
        if (matchCount === 0) continue;
        hits.push({
          sessionId: entry.sessionId,
          ...(entry.title ? { title: entry.title } : {}),
          snippet,
          matchCount,
          updatedAt: entry.updatedAt,
        });
      } catch {
        /* corrupt or unreadable file — skip */
      }
    }
  }

  if (workerCount > 0) {
    await Promise.all(Array.from({ length: workerCount }, () => scanWorker()));
  }

  hits.sort((a, b) => {
    if (a.updatedAt < b.updatedAt) return 1;
    if (a.updatedAt > b.updatedAt) return -1;
    return a.sessionId.localeCompare(b.sessionId);
  });
  return hits.slice(0, limit).map(({ updatedAt: _updatedAt, ...hit }) => hit);
}

export { CONV_DIR, appendFile };
