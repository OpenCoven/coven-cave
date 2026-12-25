import assert from "node:assert/strict";
import test from "node:test";
import { emptyReplyText } from "./empty-reply.ts";

test("an empty reply says what happened and what to do, without internal names (#7104)", () => {
  assert.equal(emptyReplyText("claude"), "Claude Code finished without sending a reply.\n\nRetry, or type `/doctor` to check its setup.");
  assert.equal(emptyReplyText("agy", { errored: true, diagnosticWithheld: true }),
    "Antigravity CLI stopped with an error and sent no reply.\n\nIt reported a problem, but Cave keeps that text private because it can contain file paths or keys.\n\nRetry, or type `/doctor` to check its setup.");
  for (const harness of ["claude", "codex", "grok", "hermes", "opencode", "openclaw"]) {
    assert.doesNotMatch(emptyReplyText(harness, { errored: true }), /harness|\d+ms|"/, harness);
  }
});
