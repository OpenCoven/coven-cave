import assert from "node:assert/strict";
import { test } from "node:test";
import { failureDescription, failureTone, retryNote } from "./chat-failure-card.ts";

test("a card that waits on you is amber, and a reply that failed is red (#7205)", () => {
  for (const code of ["harness_auth_required", "runtime_signed_out", "harness_usage_limit", "project_root_required", "project_root_unconfirmed",
    "action_refused", "write_permission_denied", "model_runtime_mismatch", "runtime_missing", "runtime_outdated", "chat_run_active", "local_server_unreachable"]) {
    assert.equal(failureTone(code), "attention", code);
  }
  for (const code of ["runtime_process_failed", "runtime_timed_out", "harness_empty_response", "transcript_save_failed", "chat_delete_failed", "HTTP 500", null]) {
    assert.equal(failureTone(code), "failure", String(code));
  }
});

test("a code Cave has no words for reads as a failure, since no fix is known", () => {
  assert.equal(failureTone("brand_new_problem"), "failure");
});

test("the card says at most two sentences, and the rest waits in Details (#7205)", () => {
  assert.deepEqual(failureDescription("Codex closed before it finished.", { retry: true }), {
    text: "Codex closed before it finished. Your message is ready to send again.", more: null,
  });
  assert.deepEqual(failureDescription("Codex closed before it finished.", { retry: false }), { text: "Codex closed before it finished.", more: null });
  // Two sentences already say what stopped and what to do.
  assert.deepEqual(failureDescription("Codex CLI failed to start. Check its installation and try again.", { retry: true }), {
    text: "Codex CLI failed to start. Check its installation and try again.", more: null,
  });
  assert.deepEqual(failureDescription("Coven isn’t here. Install it. Restart Cave (~/.coven stays). Then retry.", { retry: true }), {
    text: "Coven isn’t here. Install it.", more: "Restart Cave (~/.coven stays). Then retry.",
  });
});

test("version numbers, paths and commands don't end a sentence", () => {
  const outdated = "Antigravity CLI 1.5.2 is older than 1.5.22, the oldest version Cave supports. Update it the way it was installed (for Homebrew: `brew upgrade --cask antigravity-cli`), then retry.";
  assert.deepEqual(failureDescription(outdated, { retry: true }), { text: outdated, more: null });
});

test("Retry's note appears only when it will do something you might not expect", () => {
  assert.equal(retryNote({ draftWaiting: false, runtime: null }), null);
  assert.equal(retryNote({ draftWaiting: true, runtime: null }), "Retry sends your last message. What you’re typing now stays here.");
  assert.equal(retryNote({ draftWaiting: false, runtime: "Claude Code" }), "This chat now uses Claude Code, so Retry will use that.");
  assert.equal(
    retryNote({ draftWaiting: true, runtime: "Claude Code" }),
    "This chat now uses Claude Code, so Retry will use that. What you’re typing now stays here.",
  );
});
