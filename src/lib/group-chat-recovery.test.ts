import assert from "node:assert/strict";
import test from "node:test";
import type { ConversationFile } from "./cave-conversations.ts";
import { reconcileGroupReply } from "./group-chat-recovery.ts";
import type { GroupReply } from "./group-chat.ts";

const now = "2026-12-06T06:00:00.000Z";
const reply: GroupReply = {
  id: "reply", role: "assistant", familiarId: "amber", replyTo: "group-turn",
  sessionId: "session", runId: "dispatch", status: "streaming", text: "partial", createdAt: now,
};
const conversation: ConversationFile = {
  sessionId: "session", familiarId: "amber", title: "Fixture", harness: "codex",
  createdAt: now, updatedAt: now,
  turns: [
    { id: "old-user", role: "user", text: "old", createdAt: now, attentionClearOperationId: "old-dispatch" },
    { id: "old-assistant", role: "assistant", parentId: "old-user", text: "old reply", createdAt: now },
    { id: "user", role: "user", text: "new", createdAt: now, attentionClearOperationId: "dispatch" },
    { id: "assistant", role: "assistant", parentId: "user", text: "saved reply", createdAt: now },
  ],
};

test("recovers the saved reply by operation within the exact conversation", () => {
  const recovered = reconcileGroupReply(reply, conversation, false);
  assert.equal(recovered.savedTurnId, "assistant");
  assert.equal(recovered.reply.text, "saved reply");
  assert.equal(recovered.reply.status, "done");
  assert.deepEqual(reconcileGroupReply(recovered.reply, conversation, false), recovered);
});

test("an active attempt remains running, while an unconfirmed attempt becomes unknown", () => {
  const pending = { ...conversation, turns: conversation.turns.slice(0, -1) };
  assert.equal(reconcileGroupReply(reply, pending, true).reply.status, "streaming");
  const interrupted = reconcileGroupReply(reply, pending, false).reply;
  assert.equal(interrupted.outcome, "unknown");
  assert.equal(interrupted.status, "error");
  assert.equal(reconcileGroupReply(interrupted, conversation, false).reply.status, "done");
});

test("another familiar or session cannot supply the recovered reply", () => {
  for (const wrong of [{ familiarId: "birch" }, { sessionId: "other" }]) {
    const result = reconcileGroupReply(reply, { ...conversation, ...wrong }, false);
    assert.equal(result.reply.outcome, "unknown");
    assert.equal(result.reply.text, "partial");
    assert.equal(result.savedTurnId, undefined);
  }
});

test("the saved cancellation stays stopped even if no live stream remains", () => {
  const turns = conversation.turns.map(turn =>
    turn.id === "assistant" ? { ...turn, cancelled: true } : turn,
  );
  assert.equal(reconcileGroupReply(reply, { ...conversation, turns }, false).reply.outcome, "stopped");
});
