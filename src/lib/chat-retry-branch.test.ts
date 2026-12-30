import assert from "node:assert/strict";
import test from "node:test";
import { sendParentTurnId } from "./cave-conversations.ts";
import { retryCanHelp } from "./chat-error-copy.ts";
import { failedAttempt, failedReplyId, savedBranchParent, type Turn } from "./chat-turn-state.ts";

const turn = (id: string, extra: Partial<Turn> = {}): Turn => ({ id, role: "assistant", text: "", createdAt: "2026-12-29T00:00:00Z", ...extra });

test("a branch names a parent only when the server has it (#7312)", () => {
  const turns = [turn("history"), turn("live", { persistedTurnId: "saved" }), turn("stopped", { persistedTurnId: null })];
  assert.deepEqual(savedBranchParent(turns, "history"), { parentTurnId: "history" });
  assert.deepEqual(savedBranchParent(turns, "live"), { parentTurnId: "saved" });
  assert.deepEqual(savedBranchParent(turns, "saved"), { parentTurnId: "saved" });
  assert.deepEqual(savedBranchParent(turns, null), { parentTurnId: null }, "a new first message");
  assert.deepEqual(savedBranchParent(turns, "stopped"), {}, "an unknown parent would hide the chat after a reload");
  assert.deepEqual(savedBranchParent(turns, "renamed-since"), {}, "so would an id from before a reload");
  assert.deepEqual(savedBranchParent(turns, undefined), {});
});

test("a card still knows its reply after a reload renames it (#7312)", () => {
  const asked = turn("asked", { role: "user", text: "Go on" });
  const failed = turn("renamed", { error: true, parentId: "asked" });
  assert.equal(failedReplyId([turn("live", { error: true })], "live"), "live");
  assert.equal(failedReplyId([asked, failed], "gone", " Go on "), "renamed");
  assert.equal(failedReplyId([asked, failed], "gone", "Something newer"), undefined, "an older failure isn't this one");
  assert.equal(failedReplyId([asked, failed, turn("later")], "gone", "Go on"), undefined, "a later reply worked");
  assert.equal(failedReplyId([asked, failed], undefined, "Go on"), undefined, "the card is about something else");
});

test("a Retry stands in for an attempt that failed, and for nothing else (#7312)", () => {
  const asked = turn("asked", { role: "user", parentId: "before" });
  const reply = (extra: Partial<Turn>) => [asked, turn("reply", { parentId: "asked", error: true, ...extra })];
  assert.deepEqual(failedAttempt(reply({}), "reply"), { parentId: "before", savedReplyId: "reply" });
  assert.deepEqual(failedAttempt(reply({ persistedTurnId: "saved" }), "reply"), { parentId: "before", savedReplyId: "saved" });
  assert.deepEqual(failedAttempt(reply({ persistedTurnId: null }), "reply"), { parentId: "before" });
  assert.deepEqual(failedAttempt(reply({ persistedTurnId: null }), "reply", "first-failure"), { parentId: "before", savedReplyId: "first-failure" },
    "a refused second attempt leaves the first failure to replace");
  assert.equal(failedAttempt(reply({ error: undefined }), "reply"), undefined, "a reply that finished with one refused action keeps its words");
  assert.equal(failedAttempt(reply({}), undefined), undefined);
});

test("a Retry replaces a failed reply only while it is the last thing in the chat (#7312)", () => {
  const saved = (id: string, parentId: string | null, role: "user" | "assistant", isError = false) => ({ id, parentId, role, text: id, createdAt: "", isError });
  const turns = [saved("u1", null, "user"), saved("a1", "u1", "assistant"), saved("u2", "a1", "user"), saved("a2", "u2", "assistant", true)];
  const conv = { turns, activeLeafId: "a2" };
  assert.equal(sendParentTurnId({ retryOfTurnId: "a2" }, conv), "a1", "beside the failed message");
  assert.equal(sendParentTurnId({}, conv), "a2", "an ordinary message follows the last one");
  assert.equal(sendParentTurnId({ retryOfTurnId: "unknown" }, conv), "a2");
  assert.equal(sendParentTurnId({ retryOfTurnId: "a2", parentTurnId: null }, conv), null, "a named branch wins");
  // Another window went on after the failure: nothing it sent drops out of view.
  const later = { turns: [...turns, saved("u3", "a2", "user"), saved("a3", "u3", "assistant")], activeLeafId: "a3" };
  assert.equal(sendParentTurnId({ retryOfTurnId: "a2" }, later), "a3");
  assert.equal(sendParentTurnId({ retryOfTurnId: "a3" }, later), "a3", "a reply that worked is never replaced");
  assert.equal(sendParentTurnId({ retryOfTurnId: "a1" }, { turns: [turns[0]!, saved("a1", "u1", "assistant", true)], activeLeafId: "a1" }), null, "the first message");
  assert.equal(sendParentTurnId({ retryOfTurnId: "a2" }, null), null);
});

test("a chat that wasn't archived, restored or deleted offers no message Retry (#7312)", () => {
  for (const code of ["chat_archive_failed", "chat_restore_failed", "chat_delete_failed"]) assert.equal(retryCanHelp(code), false, code);
  assert.equal(retryCanHelp(null), true);
  assert.equal(retryCanHelp("runtime_process_failed"), true);
});
