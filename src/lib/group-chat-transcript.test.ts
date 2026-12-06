import assert from "node:assert/strict";
import test from "node:test";
import { groupChatTranscriptThreads } from "./group-chat-transcript.ts";

test("group-chat transcript preserves user and reply arrival order", () => {
  const threads = groupChatTranscriptThreads([
    { role: "assistant", id: "orphan", replyTo: "missing", familiarId: "f1", sessionId: null, text: "late", status: "done", createdAt: "1" },
    { role: "user", id: "u1", text: "first", createdAt: "2", targetFamiliarIds: ["f1"] },
    { role: "assistant", id: "r1", replyTo: "u1", familiarId: "f1", sessionId: null, text: "one", status: "done", createdAt: "3" },
    { role: "assistant", id: "r2", replyTo: "u1", familiarId: "f2", sessionId: null, text: "two", status: "done", createdAt: "4" },
    { role: "user", id: "u2", text: "second", createdAt: "5", targetFamiliarIds: ["f2"] },
  ]);
  assert.deepEqual(threads.map((thread) => [thread.user.id, thread.replies.map((reply) => reply.id)]), [["u1", ["r1", "r2"]], ["u2", []]]);
});

test("reloading a saved dispatch preserves its attempt and partial output without rescheduling", async (t) => {
  const { loadTranscript, saveTranscript } = await import("./group-chat.ts");
  const values = new Map<string, string>();
  const previous = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
  } });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, "localStorage", previous);
    else Reflect.deleteProperty(globalThis, "localStorage");
  });
  saveTranscript("room", [
    { role: "user", id: "question", text: "review", createdAt: "1" },
    { role: "assistant", id: "iris", familiarId: "iris", replyTo: "question", runId: "a",
      sessionId: "s1", status: "done", text: "finished", createdAt: "2" },
    { role: "assistant", id: "rowan", familiarId: "rowan", replyTo: "question", runId: "b",
      sessionId: "s2", status: "streaming", text: "partial", createdAt: "2" },
  ]);
  const replies = loadTranscript("room").filter(turn => turn.role === "assistant");
  assert.deepEqual(replies.map(r => [r.runId, r.status, r.outcome, r.text]), [
    ["a", "done", undefined, "finished"], ["b", "error", "unknown", "partial"],
  ]);
});
