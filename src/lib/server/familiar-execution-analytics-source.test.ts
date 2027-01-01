import assert from "node:assert/strict";
import test from "node:test";

import type { ConversationFile } from "../cave-conversations.ts";
import type { ExecutionAttemptSnapshotV1 } from "../familiar-execution-analytics.ts";
import { readFamiliarExecutionAnalytics } from "./familiar-execution-analytics-source.ts";

const now = new Date("2026-03-10T12:00:00.000Z");

const chat = (sessionId: string, familiarId = "nova"): ConversationFile => ({
  sessionId,
  familiarId,
  harness: "claude",
  createdAt: "2026-03-10T10:00:00.000Z",
  updatedAt: "2026-03-10T10:01:00.000Z",
  turns: [
    { id: `${sessionId}-ask`, role: "user", text: "Hello", createdAt: "2026-03-10T10:00:00.000Z" },
    { id: `${sessionId}-reply`, role: "assistant", text: "Hi", createdAt: "2026-03-10T10:01:00.000Z", durationMs: 1_000 },
  ],
});

function ledger(chats: ConversationFile[], unreadable: string[] = []) {
  const saved: ExecutionAttemptSnapshotV1[] = [];
  return {
    saved,
    dependencies: {
      listConversations: async () => chats.map(({ sessionId, familiarId, updatedAt }) => ({
        sessionId, familiarId, updatedAt, title: sessionId, turnCount: 2,
      })),
      loadConversation: async (sessionId: string) => {
        if (unreadable.includes(sessionId)) throw new Error("damaged file");
        return chats.find((entry) => entry.sessionId === sessionId) ?? null;
      },
      listStoredAttempts: async () => [...saved],
      appendAttempts: async (_familiarId: string, attempts: ExecutionAttemptSnapshotV1[]) => {
        saved.push(...attempts);
        return attempts.length;
      },
    },
  };
}

test("older chats are counted and saved once, not again on the next read", async () => {
  const { saved, dependencies } = ledger([chat("one"), chat("two"), chat("theirs", "echo")]);
  const first = await readFamiliarExecutionAnalytics({ familiarId: "nova", now, dependencies });
  assert.deepEqual(first.recentAttempts.map((attempt) => attempt.sessionId).sort(), ["one", "two"]);
  assert.deepEqual(first.backfill, { state: "complete", imported: 2 });

  const second = await readFamiliarExecutionAnalytics({ familiarId: "nova", now, dependencies });
  assert.equal(second.recentAttempts.length, 2);
  assert.deepEqual(second.backfill, { state: "complete", imported: 0 });
  assert.equal(saved.length, 2);
});

test("a chat that cannot be read is reported as missing from the numbers", async () => {
  const { dependencies } = ledger([chat("one"), chat("damaged")], ["damaged"]);
  const analytics = await readFamiliarExecutionAnalytics({ familiarId: "nova", now, dependencies });
  assert.deepEqual(analytics.recentAttempts.map((attempt) => attempt.sessionId), ["one"]);
  assert.deepEqual(analytics.backfill, { state: "partial", imported: 1, remaining: 1 });
});

test("numbers still show when they cannot be saved", async () => {
  const { dependencies } = ledger([chat("one")]);
  const analytics = await readFamiliarExecutionAnalytics({
    familiarId: "nova",
    now,
    dependencies: { ...dependencies, appendAttempts: async () => { throw new Error("disk full"); } },
  });
  assert.equal(analytics.recentAttempts.length, 1);
});
