import assert from "node:assert/strict";
import test from "node:test";
import { mapConversationHistoryTurns } from "./chat-turn-state.ts";
import { canContinueStoppedReply, STOPPED_BEFORE_REPLY, STOPPED_REPLY_MARKER, stoppedReplyText } from "./chat-stopped-reply.ts";

// #7104 part 1c, item 15: the person's own Stop is not an error.
test("a reply stopped before any text says who stopped it, live and after a reload", () => {
  assert.equal(stoppedReplyText("", true), STOPPED_BEFORE_REPLY);
  assert.equal(stoppedReplyText(STOPPED_REPLY_MARKER, true), STOPPED_BEFORE_REPLY);
  assert.equal(stoppedReplyText("Half an answer", true), "Half an answer");
  assert.equal(stoppedReplyText(STOPPED_REPLY_MARKER, false), STOPPED_REPLY_MARKER, "a reply that says this is left alone");
  const saved = { id: "a", parentId: "u", role: "assistant", text: STOPPED_REPLY_MARKER, createdAt: "2026-12-01T00:00:00.000Z" } as const;
  const [stopped, finished] = mapConversationHistoryTurns([{ ...saved, cancelled: true }, { ...saved, id: "b" }]);
  assert.equal(stopped!.text, STOPPED_BEFORE_REPLY);
  assert.equal(stopped!.lifecycle, "cancelled");
  assert.equal(finished!.text, STOPPED_REPLY_MARKER);
});

test("Continue belongs to the chat's last reply, once it is stopped, saved and idle", () => {
  const user = { id: "u", role: "user" };
  const stopped = { id: "a", role: "assistant", lifecycle: "cancelled" };
  const idle = { busy: false, readOnly: false, saved: true };
  assert.equal(canContinueStoppedReply([user, stopped], stopped, idle), true);
  assert.equal(canContinueStoppedReply([user, stopped, { id: "u2", role: "user" }], stopped, idle), false);
  assert.equal(canContinueStoppedReply([user, { ...stopped, lifecycle: "complete" }], { ...stopped, lifecycle: "complete" }, idle), false);
  assert.equal(canContinueStoppedReply([user, { ...stopped, lifecycle: "failed" }], { ...stopped, lifecycle: "failed" }, idle), false);
  for (const chat of [{ busy: true }, { readOnly: true }, { saved: false }]) {
    assert.equal(canContinueStoppedReply([user, stopped], stopped, { ...idle, ...chat }), false, JSON.stringify(chat));
  }
});
