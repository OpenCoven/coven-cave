import { createHash } from "node:crypto";
import { unlinkSync } from "node:fs";
import { mkdir, readFile, readdir, stat } from "node:fs/promises";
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
import { writeFileAtomic } from "./server/atomic-write.ts";
import { linearizeLegacy, resolveActivePath } from "./conversation-tree.ts";
import { CHAT_ATTENTION_REASONS } from "./chat-attention-marker.ts";
import {
  isCanonicalIsoInstant,
  normalizeChatAttentionOperationId,
  normalizeChatAttentionOperationLineage,
  type ChatAttentionEvidence,
  type ChatAttentionRequest,
} from "./chat-attention.ts";
import {
  CONV_DIR,
  type ChatTurn,
  type ConversationFile,
  type ConversationListMetrics,
  type ConversationSummary,
} from "./cave-conversations-types.ts";
import { clearConversationSearchCaches } from "./cave-conversations-search.ts";

const VALID_ATTENTION_REASON_SET = new Set<string>(CHAT_ATTENTION_REASONS);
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

export function invalidateConversationSummaryFile(file: string, forgetCreatedAt = false): void {
  conversationSummaryCache.delete(file);
  if (forgetCreatedAt) {
    conversationCreatedAtByFile.delete(file);
    // A deleted transcript's summary (title included) must not outlive it in
    // the persisted index until some later scan happens to rewrite it.
    scheduleSummaryIndexWrite();
  }
}

export function getConversationListMetrics(): ConversationListMetrics {
  return { ...conversationListMetrics };
}

export function clearConversationListMetadataCache(): void {
  conversationSummaryCache.clear();
  conversationCreatedAtByFile.clear();
  clearConversationSearchCaches();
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

export function isLegacyLinearHistory(turns: Pick<ChatTurn, "parentId">[]): boolean {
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

export function soleResolvableLeafId(turns: ChatTurn[]): string | null {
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
  await mkdir(CONV_DIR, { recursive: true });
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
