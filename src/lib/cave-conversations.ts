import { mkdir, readFile, appendFile, stat, unlink } from "node:fs/promises";
import { writeJsonAtomic } from "./server/atomic-write.ts";
import { createKeyedTransactionLock } from "./server/keyed-transaction-lock.ts";
import { invalidateSessionsListCache } from "./server/sessions-list-cache.ts";
import { externalizeInlineImages } from "./server/externalize-inline-images.ts";
import { removeChatImageAttachment } from "./server/chat-attachment-store.ts";
import { inspectStoreFile, readCachedStore, type FileIdentity } from "./server/store-read-cache.ts";
import { canonicalHarnessId } from "./harness-adapters.ts";
import { linearizeLegacy } from "./conversation-tree.ts";
import { normalizeChatAttentionOperationId } from "./chat-attention.ts";
import {
  CONV_DIR,
  isSafeConversationSessionId,
  pathFor,
  type ChatTurn,
  type ConversationFile,
  type ConversationFileRevision,
  type ConversationListMetrics,
  type ConversationModelIntent,
  type ConversationSearchHit,
  type ConversationStubSeed,
  type ConversationSummary,
  type QueuedOfflineConversationSeed,
} from "./cave-conversations-types.ts";
import {
  CONVERSATION_SUMMARY_INDEX_PATH,
  SUMMARY_INDEX_VERSION,
  clearConversationListMetadataCache,
  conversationAttentionEvidence,
  flushConversationSummaryIndex,
  getConversationListMetrics,
  invalidateConversationSummaryFile,
  isLegacyLinearHistory,
  listConversations,
  simulateConversationSummaryRestart,
  soleResolvableLeafId,
  summaryDerivationSourceDigest,
} from "./cave-conversations-index.ts";
import {
  getConversationSearchCacheStats,
  searchConversations,
} from "./cave-conversations-search.ts";

const conversationTransaction = createKeyedTransactionLock();

async function ensureDir() {
  await mkdir(CONV_DIR, { recursive: true });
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
      invalidateConversationSummaryFile(file);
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
  invalidateConversationSummaryFile(pathFor(conv.sessionId));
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

/** The message a new one follows. A person's own branch names it. A Retry takes
 *  a failed reply's place, but only while that reply is still the last thing in
 *  the chat: anything sent since stays in view, and the Retry goes after it. */
export function sendParentTurnId(
  send: { parentTurnId?: string | null; retryOfTurnId?: string },
  conv: Pick<ConversationFile, "turns" | "activeLeafId"> | null,
): string | null {
  if (send.parentTurnId !== undefined) return send.parentTurnId;
  const last = conv?.activeLeafId ?? null;
  if (!conv || !last || send.retryOfTurnId !== last) return last;
  const failed = conv.turns.find((turn) => turn.id === last);
  const asked = conv.turns.find((turn) => turn.id === failed?.parentId);
  return failed?.role === "assistant" && failed.isError && asked?.role === "user" ? asked.parentId ?? null : last;
}

export async function deleteConversation(sessionId: string): Promise<boolean> {
  try {
    const file = pathFor(sessionId);
    await unlink(file);
    invalidateConversationSummaryFile(file, true);
    invalidateSessionsListCache([sessionId]);
    return true;
  } catch {
    return false;
  }
}

export type {
  ChatTurn,
  ConversationFile,
  ConversationFileRevision,
  ConversationListMetrics,
  ConversationModelIntent,
  ConversationSearchHit,
  ConversationStubSeed,
  ConversationSummary,
  QueuedOfflineConversationSeed,
};

export {
  CONV_DIR,
  CONVERSATION_SUMMARY_INDEX_PATH,
  SUMMARY_INDEX_VERSION,
  appendFile,
  clearConversationListMetadataCache,
  conversationAttentionEvidence,
  flushConversationSummaryIndex,
  getConversationListMetrics,
  getConversationSearchCacheStats,
  isSafeConversationSessionId,
  listConversations,
  searchConversations,
  simulateConversationSummaryRestart,
  summaryDerivationSourceDigest,
};
