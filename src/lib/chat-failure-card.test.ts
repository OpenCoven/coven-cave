import assert from "node:assert/strict";
import { test } from "node:test";
import { failureDescription, failureFacts, failureTone, retryNote, signInWords, usageLimitWords } from "./chat-failure-card.ts";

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

test("Cave adds a sentence only when the message has room for one (#7205)", () => {
  assert.equal(failureDescription("Codex closed before it finished.", { ready: true }), "Codex closed before it finished. Your message is ready to send again.");
  assert.equal(failureDescription("Codex closed before it finished.", { ready: false }), "Codex closed before it finished.");
  // Two sentences already say what stopped and what to do.
  const start = "Codex CLI failed to start. Check its installation and try again.";
  assert.equal(failureDescription(start, { ready: true }), start);
});

test("a longer message is never cut, since its last sentence can be the way on", () => {
  const overlap = "Nova can write to Coven home (~/.coven) through Coders. That folder contains Cave’s private state. In Projects, change every listed grant to Read, then retry.";
  assert.equal(failureDescription(overlap, { ready: true }), overlap);
});

test("version numbers, paths and commands don't count as sentences", () => {
  assert.equal(
    failureDescription("Antigravity CLI 1.5.2 is older than 1.5.22 (see ~/.agy/settings.json)", { ready: true }),
    "Antigravity CLI 1.5.2 is older than 1.5.22 (see ~/.agy/settings.json) Your message is ready to send again.",
  );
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

const nothing = { reasons: [], nothingRan: false, process: [], hiddenSteps: 0, tips: [], code: null };

test("Details is a list of labelled facts, reason first and code last", () => {
  assert.deepEqual(failureFacts({
    reasons: [{ label: "Setting", text: "sandbox_mode in ~/.codex/config.toml" }],
    nothingRan: false,
    process: ["It closed with exit code 1 and gave no reason."],
    hiddenSteps: 2,
    tips: ["Retry.", "Pick another runtime below the message box."],
    code: "runtime_process_failed",
  }), [
    { label: "Setting", text: "sandbox_mode in ~/.codex/config.toml" },
    { label: "Runtime", text: "It closed with exit code 1 and gave no reason." },
    { label: "Steps", text: "2 steps failed. Cave hides what failed steps read and wrote because it can contain project files or keys." },
    { label: "Try", text: "Retry. Pick another runtime below the message box." },
    { label: "Code", text: "runtime_process_failed", code: true },
  ]);
});

test("one failed step is counted in the singular", () => {
  assert.match(failureFacts({ ...nothing, hiddenSteps: 1 })[0].text, /^One step failed\. /);
});

test("a send refused before anything ran says that", () => {
  assert.deepEqual(failureFacts({ ...nothing, nothingRan: true }), [{ label: "What ran", text: "Nothing. The reason is above." }]);
});

test("with nothing to add there are no facts, and no line saying so (#7205)", () => {
  assert.deepEqual(failureFacts(nothing), []);
});

test("a signed-out runtime says once what to do, by where it can be done (#7205)", () => {
  const login = { harness: "codex", harnessLabel: "Codex", loginCommand: "codex login", kind: "login" as const };
  assert.equal(signInWords(login, { window: true, remote: false }), "Codex isn’t signed in. Sign in, then retry.");
  assert.equal(signInWords(login, { window: false, remote: false }), "Codex isn’t signed in. Run `codex login` in a terminal, then retry.");
  assert.equal(signInWords(login, { window: false, remote: true }), "Codex isn’t signed in on this chat’s remote computer. Run `codex login` there, then retry.");
  assert.equal(signInWords({ ...login, harnessLabel: null, loginCommand: null }, { window: false, remote: false }), "The runtime isn’t signed in. Sign in from a terminal, then retry.");
  assert.equal(signInWords({ ...login, loginCommand: null }, { window: false, remote: true }), "Codex isn’t signed in on this chat’s remote computer. Sign in there, then retry.");
  assert.equal(signInWords({ ...login, kind: "configuration" }, { window: false, remote: false }), "Codex needs its API key or credentials repaired. Fix them in this familiar’s Vault, then retry.");
});

test("a spent usage limit names the model and the two ways on", () => {
  assert.equal(usageLimitWords("Opus 5.6"), "You’ve used up the quota for Opus 5.6. Pick another model for this message, or try again after the limit resets.");
});
