import assert from "node:assert/strict";
import { test } from "node:test";
import { claudeFastTracker, cleanClaudeFastResult } from "./claude-fast-mode.ts";

// Captured from Claude Code 2.1.358 on 2026-12-26: Opus 5.5 with
// `--settings '{"fastMode":true}'`, on an account with no usage credits left.
// IDs and unrelated fields are removed. Claude says fast mode is on, and
// replies at standard speed.
const OUT_OF_CREDITS = [
  { type: "system", subtype: "init", model: "claude-opus-5-5", fast_mode_state: "on" },
  { type: "system", subtype: "notification", key: "fast-mode-overage-rejected", text: "Fast mode disabled · Out of usage credits", priority: "immediate", color: "error" },
  { type: "assistant", message: { model: "claude-opus-5-5", content: [{ type: "text", text: "Hello." }], usage: { input_tokens: 2, output_tokens: 6, service_tier: "standard", speed: "standard" } } },
  { type: "result", subtype: "success", is_error: false, result: "Hello.", fast_mode_state: "on", usage: { input_tokens: 2, output_tokens: 6, service_tier: "standard", speed: "standard" } },
];
const read = (frames: unknown[]) => {
  const tracker = claudeFastTracker();
  for (const frame of frames) tracker.observe(frame);
  return tracker.result();
};
// Constructed: no reply at fast speed has been captured.
const reply = (speed?: string, extra = {}) => ({ type: "assistant", message: { usage: { ...(speed ? { speed } : {}) } }, ...extra });
const end = (fast_mode_state?: string, speed?: string) => ({ type: "result", fast_mode_state, usage: { ...(speed ? { speed } : {}) } });

test("a real run without credits is Standard, whatever fast_mode_state says", () => {
  assert.deepEqual(read(OUT_OF_CREDITS), { served: "standard", reason: "credits" });
});

test("the speed each reply ran at decides", () => {
  assert.deepEqual(read([reply("fast"), end("on", "fast")]), { served: "fast" });
  assert.deepEqual(read([reply("fast"), reply("standard"), end("cooldown", "standard")]), { served: "partly", reason: "cooldown" });
  assert.deepEqual(read([reply("standard"), end("off")]), { served: "standard", reason: "off" });
  assert.deepEqual(read([reply("standard"), end("on")]), { served: "standard" }, "no reason is invented");
  assert.deepEqual(read([reply(), end("on", "fast")]), { served: "fast" }, "the result's own speed counts when no reply carried one");
});

test("a helper's speed is not the reply's", () => {
  assert.deepEqual(read([reply("fast"), reply("standard", { parent_tool_use_id: "toolu_1" }), end("on", "fast")]), { served: "fast" });
});

test("nothing reported is nothing known", () => {
  assert.equal(read([reply(), end("on")]), undefined, "on alone never means fast");
  assert.equal(read([null, 3, { type: "result" }, reply("turbo")]), undefined);
});

test("only a well-formed result is kept with a chat", () => {
  assert.deepEqual(cleanClaudeFastResult({ served: "partly", reason: "cooldown", extra: 1 }), { served: "partly", reason: "cooldown" });
  assert.deepEqual(cleanClaudeFastResult({ served: "standard", reason: "bogus" }), { served: "standard" });
  for (const bad of [undefined, null, "fast", [], { served: "on" }]) assert.equal(cleanClaudeFastResult(bad), undefined);
});
