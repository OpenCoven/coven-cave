import assert from "node:assert/strict";
import test from "node:test";
import type { ConversationFile } from "./cave-conversations.ts";
import { slimConversationToolOutputs } from "./conversation-tool-output.ts";
import { findDisplayToolOutput, projectConversationDisplay } from "./server/conversation-display-projection.ts";

const large = `PRIVATE_SENTINEL ${"x".repeat(256 * 1024)}`;
const note = "[tool payload omitted: disclosure limit exceeded]";
const chat = (tools: unknown[]) => ({ id: "s", turns: [{ id: "a", role: "assistant", text: "Done.", createdAt: "2026-12-29T12:00:00Z", tools }] }) as unknown as ConversationFile;

test("a saved chat says when a tool's request or result was held back (#6064)", () => {
  const saved = chat([
    { id: "both", name: "Read", status: "ok", input: large, output: large },
    { id: "none", name: "Read", status: "ok" },
    { id: "empty", name: "Read", status: "ok", output: "" },
  ]);
  const shown = slimConversationToolOutputs(projectConversationDisplay(saved));
  const [both, none, empty] = shown.turns[0]!.tools!;
  assert.deepEqual([both!.input, both!.output], [note, note]);
  assert.ok(!("input" in none!) && !("output" in none!), "a call that reported nothing isn't called held back");
  assert.equal(empty!.output, "");
  assert.doesNotMatch(JSON.stringify(shown), /PRIVATE_SENTINEL/);
  assert.deepEqual(findDisplayToolOutput(saved, "both"), { kind: "found", output: note });
});

test("a result without a known outcome still shows nothing", () => {
  const [tool] = projectConversationDisplay(chat([{ id: "t", name: "Read", status: "unknown", output: "PARTIAL_SENTINEL" }])).turns[0]!.tools!;
  assert.ok(!("output" in tool!));
});
