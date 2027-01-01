import assert from "node:assert/strict";
import { mkdir, mkdtemp, rename, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { MessageFeedbackInput } from "./message-feedback-store.ts";

// Local feedback store — isolated to a temp COVEN_HOME so it never touches the
// real ~/.coven/cave/message-feedback.json.
const tmpHome = await mkdtemp(path.join(tmpdir(), "msg-fb-"));
process.env.HOME = tmpHome;
process.env.COVEN_HOME = path.join(tmpHome, ".coven");

const fb = await import("./message-feedback-store.ts");

// SAFETY GATE — never write outside the temp home.
assert.ok(
  fb.MESSAGE_FEEDBACK_PATH.startsWith(tmpHome),
  `refusing: MESSAGE_FEEDBACK_PATH ${fb.MESSAGE_FEEDBACK_PATH} not under temp home`,
);

/** Sanitize input that must be accepted. */
const sanitized = (input: MessageFeedbackInput, at = "t") => {
  const entry = fb.sanitizeMessageFeedback(input, at);
  assert.ok(entry, `accepted: ${JSON.stringify(input)}`);
  return entry;
};

// sanitizeMessageFeedback: whitelist only; drops arbitrary keys; stamps `at`.
{
  const dirty = {
    messageId: "  turn-42  ",
    vote: "up",
    cleared: false,
    familiarId: "sage",
    model: "claude-sonnet-4",
    runtime: "claude",
    content: "the raw prompt text",
    secretToken: "abc",
  };
  const clean = sanitized(dirty, "2026-07-03T00:00:00Z");
  assert.equal(clean.messageId, "turn-42", "trims the message id");
  assert.equal(clean.vote, "up");
  assert.equal(clean.cleared, false);
  assert.equal(clean.familiarId, "sage");
  assert.equal(clean.model, "claude-sonnet-4", "model stamp survives (per-model analytics)");
  assert.equal(clean.runtime, "claude", "runtime stamp survives (per-runtime analytics)");
  assert.equal(clean.at, "2026-07-03T00:00:00Z");
  assert.ok(
    !("content" in clean) && !("secretToken" in clean),
    "drops non-whitelisted keys (no content/secret leakage)",
  );
}
// sessionId: the voted message's thread, kept only when it is a well-formed id.
{
  const kept = sanitized({ messageId: "m", vote: "down", sessionId: " 31f28910-d951-4ae7-af6b-8b4847a5489a " });
  assert.equal(kept.sessionId, "31f28910-d951-4ae7-af6b-8b4847a5489a", "thread id survives (outcome calibration)");
  assert.equal(sanitized({ messageId: "m", vote: "down", sessionId: "a".repeat(200) }).sessionId, "a".repeat(200));
  for (const bad of ["[redacted]", "../etc", "a b", "", 42, "a".repeat(201), `${"a".repeat(200)}/../etc`]) {
    // @ts-expect-error a posted JSON body can carry a number here
    const dropped = sanitized({ messageId: "m", vote: "down", sessionId: bad });
    assert.equal(dropped.sessionId, undefined, `malformed thread id dropped: ${JSON.stringify(bad)}`);
  }
}
// reason: a fixed one-tap category, kept only on an active thumbs-down.
{
  assert.equal(sanitized({ messageId: "m", vote: "down", reason: "misunderstood" }).reason, "misunderstood");
  assert.equal(sanitized({ messageId: "m", vote: "down", reason: "the model was rude" }).reason, undefined, "free text dropped");
  assert.equal(sanitized({ messageId: "m", vote: "up", reason: "incorrect" }).reason, undefined, "no reason on a thumbs-up");
  assert.equal(sanitized({ messageId: "m", vote: "down", cleared: true, reason: "incorrect" }).reason, undefined, "no reason on a cleared vote");
}
assert.equal(fb.sanitizeMessageFeedback({ messageId: "x" }, "t"), null, "no vote → rejected");
assert.equal(fb.sanitizeMessageFeedback({ vote: "up" }, "t"), null, "no messageId → rejected");
assert.equal(fb.sanitizeMessageFeedback({ messageId: "x", vote: "sideways" }, "t"), null, "bad vote → rejected");

// recordMessageFeedback persists; familiarId only when provided; cleared flag survives.
const a = await fb.recordMessageFeedback({ messageId: "m1", vote: "down", familiarId: "sage" });
assert.ok(a);
assert.equal(a.vote, "down");
assert.equal(a.familiarId, "sage");
const b = await fb.recordMessageFeedback({ messageId: "m2", vote: "up", cleared: true });
assert.ok(b);
assert.equal(b.cleared, true, "toggle-off is recorded");
assert.equal(b.familiarId, undefined, "no familiarId unless supplied");
assert.equal(b.model, undefined, "no model unless supplied");
assert.equal(b.runtime, undefined, "no runtime unless supplied");
assert.equal(b.sessionId, undefined, "no thread id unless supplied");

const all = await fb.loadMessageFeedback();
assert.equal(all.length, 2, "both entries persisted");
assert.equal(all[0].messageId, "m1");
assert.equal(all[1].messageId, "m2");

assert.equal(await fb.recordMessageFeedback({ messageId: "m3" }), null, "invalid input is not recorded");

// Concurrent votes and follow-up reasons must not overwrite each other.
const concurrent = Array.from({ length: 12 }, (_, index) => [
  { messageId: `concurrent-${index}`, vote: "down", sessionId: "thread-1" },
  { messageId: `concurrent-${index}`, vote: "down", sessionId: "thread-1", reason: "incorrect" },
]).flat();
const recorded = await Promise.all(concurrent.map((input) => fb.recordMessageFeedback(input)));
assert.deepEqual(await fb.loadMessageFeedback(), [...all, ...recorded], "all writes persist in request order");

// A failed rename rejects its caller without poisoning the write queue.
const backup = `${fb.MESSAGE_FEEDBACK_PATH}.backup`;
await rename(fb.MESSAGE_FEEDBACK_PATH, backup);
await mkdir(fb.MESSAGE_FEEDBACK_PATH);
try {
  await assert.rejects(fb.recordMessageFeedback({ messageId: "failed", vote: "up" }));
} finally {
  await rm(fb.MESSAGE_FEEDBACK_PATH, { recursive: true, force: true });
  await rename(backup, fb.MESSAGE_FEEDBACK_PATH);
}
const recovered = await fb.recordMessageFeedback({ messageId: "recovered", vote: "up" });
assert.deepEqual(await fb.loadMessageFeedback(), [...all, ...recorded, recovered], "writes recover after a failure");

await rm(tmpHome, { recursive: true, force: true });
console.log("message-feedback-store.test.ts OK");
