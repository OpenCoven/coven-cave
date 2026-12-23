import type {
  ConversationFile,
  ConversationSummary,
} from "../cave-conversations.ts";
import type { ExecutionAttemptSnapshotV1 } from "../familiar-execution-analytics.ts";
import { projectConversationExecutionAttempts } from "./familiar-execution-analytics-projection.ts";

export type ExecutionAnalyticsBackfillDependencies = {
  listConversations: () => Promise<ConversationSummary[]>;
  loadConversation: (sessionId: string) => Promise<ConversationFile | null>;
};

export type ExecutionAnalyticsBackfillResult = {
  attempts: ExecutionAttemptSnapshotV1[];
  toAppend: ExecutionAttemptSnapshotV1[];
  conversationsScanned: number;
  conversationsLoaded: number;
};

const BACKFILL_CONCURRENCY = 12;
const BACKFILL_WATERMARK_MAX_ENTRIES = 4_096;

type SessionBackfillWatermark = {
  updatedAt: string;
  projected: ExecutionAttemptSnapshotV1[];
};

// Scoped per `loadConversation` function identity via WeakMap so production
// requests skip unchanged transcripts in O(1) while unit tests injecting fresh
// mock loaders never observe cross-test state.
const watermarkByLoader = new WeakMap<
  ExecutionAnalyticsBackfillDependencies["loadConversation"],
  Map<string, SessionBackfillWatermark>
>();

function getLoaderWatermarks(
  loader: ExecutionAnalyticsBackfillDependencies["loadConversation"],
): Map<string, SessionBackfillWatermark> {
  let map = watermarkByLoader.get(loader);
  if (!map) {
    map = new Map();
    watermarkByLoader.set(loader, map);
  }
  return map;
}

function setBoundedWatermark(
  map: Map<string, SessionBackfillWatermark>,
  key: string,
  entry: SessionBackfillWatermark,
): void {
  if (map.has(key)) map.delete(key);
  map.set(key, entry);
  while (map.size > BACKFILL_WATERMARK_MAX_ENTRIES) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) break;
    map.delete(oldest);
  }
}

function sameSnapshot(
  left: ExecutionAttemptSnapshotV1,
  right: ExecutionAttemptSnapshotV1,
): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

/**
 * Merge best-effort conversation projections with the local ledger. Live
 * snapshots remain authoritative; a newer deterministic backfill projection
 * may replace only an older backfill row for the same attempt identity.
 */
export async function backfillFamiliarExecutionAttempts(args: {
  familiarId: string;
  existing: ExecutionAttemptSnapshotV1[];
  dependencies: ExecutionAnalyticsBackfillDependencies;
}): Promise<ExecutionAnalyticsBackfillResult> {
  const summaries = (await args.dependencies.listConversations())
    .filter((summary) => summary.familiarId === args.familiarId);
  const byId = new Map(
    args.existing
      .filter((attempt) => attempt.familiarId === args.familiarId)
      .map((attempt) => [attempt.attemptId, attempt]),
  );
  const toAppend: ExecutionAttemptSnapshotV1[] = [];
  let conversationsLoaded = 0;

  const watermarks = getLoaderWatermarks(args.dependencies.loadConversation);
  const toFetch: Array<{ summary: ConversationSummary; watermarkKey: string }> = [];
  const projectedBySession: Array<ExecutionAttemptSnapshotV1[]> = [];

  for (const summary of summaries) {
    const watermarkKey = `${args.familiarId}\0${summary.sessionId}`;
    const cached = summary.updatedAt ? watermarks.get(watermarkKey) : undefined;
    if (cached && cached.updatedAt === summary.updatedAt) {
      conversationsLoaded += 1;
      projectedBySession.push(cached.projected);
    } else {
      toFetch.push({ summary, watermarkKey });
    }
  }

  if (toFetch.length > 0) {
    const fetchedResults: Array<ExecutionAttemptSnapshotV1[] | null> = new Array(toFetch.length).fill(null);
    let cursor = 0;
    const workerCount = Math.min(BACKFILL_CONCURRENCY, toFetch.length);
    await Promise.all(
      Array.from({ length: workerCount }, async () => {
        while (cursor < toFetch.length) {
          const index = cursor++;
          const { summary, watermarkKey } = toFetch[index];
          let conversation: ConversationFile | null = null;
          try {
            conversation = await args.dependencies.loadConversation(summary.sessionId);
          } catch {
            continue;
          }
          if (!conversation || conversation.familiarId !== args.familiarId) continue;
          const projected = projectConversationExecutionAttempts(conversation);
          fetchedResults[index] = projected;
          if (summary.updatedAt) {
            setBoundedWatermark(watermarks, watermarkKey, {
              updatedAt: summary.updatedAt,
              projected,
            });
          }
        }
      }),
    );
    for (const projected of fetchedResults) {
      if (!projected) continue;
      conversationsLoaded += 1;
      projectedBySession.push(projected);
    }
  }

  for (const projectedList of projectedBySession) {
    for (const projected of projectedList) {
      const current = byId.get(projected.attemptId);
      if (current?.provenance.source === "live") continue;
      if (current && sameSnapshot(current, projected)) continue;
      byId.set(projected.attemptId, projected);
      toAppend.push(projected);
    }
  }

  return {
    attempts: [...byId.values()].sort((a, b) => (
      Date.parse(b.timing.completedAt) - Date.parse(a.timing.completedAt) ||
      a.attemptId.localeCompare(b.attemptId)
    )),
    toAppend,
    conversationsScanned: summaries.length,
    conversationsLoaded,
  };
}
