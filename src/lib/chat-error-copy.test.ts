import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { chatErrorCode, describeChatError, modelRefusalFix, runtimeUpdateHref, setupCanHelp } from "./chat-error-copy.ts";
import { RUNTIME_AVAILABILITY_ERROR_CODES, runtimeProcessFailure } from "./runtime-availability.ts";

const describe = (message: string, code?: string, harness?: string, canRetry = true) => describeChatError({ message, code, harness, canRetry });

test("a crashed runtime is explained without codes, exit numbers or jargon", () => {
  for (const emittedDiagnostic of [true, false]) {
    const failure = runtimeProcessFailure("codex", { exitCode: 1, emittedDiagnostic });
    const copy = describe(failure.message, failure.code, "codex");
    assert.equal(copy.title, "The reply stopped early");
    assert.match(copy.body, /^Codex closed before it finished/);
    assert.doesNotMatch(`${copy.title} ${copy.body}`, /exit code|diagnostic|withheld|configuration|runtime_process_failed/i);
    assert.equal(copy.code, "runtime_process_failed");
    assert.ok(copy.tips.length >= 2);
  }
});
test("a crash says why Cave keeps its text private in Details, not on the card (#7205)", () => {
  const withheld = describe(runtimeProcessFailure("codex", { exitCode: 1, emittedDiagnostic: true }).message, "runtime_process_failed", "codex");
  assert.equal(withheld.body, "Codex closed before it finished.");
  assert.deepEqual(withheld.facts, [{ label: "Why", text: "It reported a problem. Cave keeps that text private because it can contain file paths or keys." }]);
  const silent = describe(runtimeProcessFailure("codex", { exitCode: 1, emittedDiagnostic: false }).message, "runtime_process_failed", "codex");
  assert.equal(silent.body, "Codex closed before it finished and didn’t say why.");
  assert.deepEqual(silent.facts, []);
});
test("a crash that named its cause keeps that guidance", () => {
  const failure = runtimeProcessFailure("codex", { exitCode: 1, reason: "context_exhausted" });
  assert.equal(describe(failure.message, failure.code, "codex").body, failure.message);
});
test("older crash messages still name their runtime", () => {
  assert.match(describe(runtimeProcessFailure("claude", { exitCode: 1 }).message, "runtime_process_failed").body, /^Claude Code closed/);
});
test("a refused send drops the request prefix and keeps the server's sentence", () => {
  const copy = describe("request failed (409): flow_session_read_only: Flow executions are read-only in Chat.", "HTTP 409");
  assert.deepEqual([copy.title, copy.body, copy.code], ["This chat is read only", "Flow executions are read-only in Chat.", "flow_session_read_only"]);
});
test("a folder that overlaps Cave's private state is named as the problem (#7104)", () => {
  const body = "This chat’s folder (~/.coven) is Cave’s private state, so Cave won’t start a Full access turn. Start the chat in another project, then retry.";
  const copy = describe(body, "cave_private_state_overlap");
  assert.deepEqual([copy.title, copy.body], ["Build can’t use that folder", body]);
});
test("an unknown refusal still says the message wasn't sent", () => {
  const copy = describe("request failed (500): brand_new_problem: The thing broke", "HTTP 500");
  assert.deepEqual([copy.title, copy.body, copy.code], ["Your message wasn’t sent", "The thing broke.", "brand_new_problem"]);
});
test("markup, JSON and bare transport errors never reach the explanation", () => {
  for (const message of ["request failed (502): <!doctype html><p>x</p>", "request failed (500)", "request failed (500): {\"a\":1}"]) {
    assert.equal(describe(message, "HTTP 500").body, "Cave couldn’t finish the request and got no explanation.");
  }
  assert.match(describe("Failed to fetch").body, /lost its connection/);
});
test("a tip to retry appears only when Retry does", () => {
  assert.ok(describe("x", "runtime_process_failed").tips.some((tip) => tip.startsWith("Retry")));
  assert.ok(!describe("x", "runtime_process_failed", undefined, false).tips.some((tip) => tip.startsWith("Retry")));
});
test("local model and model problems say where to change the model", () => {
  for (const code of ["local_server_unreachable", "local_model_missing", "unsupported_model_override", "inference_route_unavailable"]) {
    assert.ok(describe("Pick a model.", code).tips.some((tip) => tip.includes("another model")), code);
  }
});
test("every code a send can return has its own title and an explanation", () => {
  const dir = new URL("../app/api/chat/send/", import.meta.url);
  const codes = new Set<string>(Object.values(RUNTIME_AVAILABILITY_ERROR_CODES));
  for (const name of readdirSync(dir)) {
    if (!name.endsWith(".ts") || name.endsWith(".test.ts")) continue;
    for (const match of readFileSync(new URL(name, dir), "utf8").matchAll(/code: "([a-z_]+)"/g)) if (match[1].includes("_")) codes.add(match[1]);
  }
  // Coven's write-scope refusals pass through the same stream (#7104).
  for (const match of readFileSync(new URL("../lib/claude-write-scope.ts", import.meta.url), "utf8").matchAll(/return \{ code: "([a-z_]+)"/g)) codes.add(match[1]);
  assert.ok(codes.has("write_scope_profile_unqualified"), "the scan covers the write-scope codes");
  assert.ok(codes.size > 25, "the scan still finds the server's codes");
  const untitled = [...codes].filter((code) => ["Something interrupted this chat", "Your message wasn’t sent"].includes(describe("A reason.", code).title));
  assert.deepEqual(untitled, []);
});

test("a refused model names both sides, and every choice is a pair that fits", () => {
  const refusal = "request failed (400): model_runtime_mismatch: This chat runs on Claude Code, which only serves Anthropic models, so it cannot run openai/gpt-6.3-astra. Pick an Anthropic model for this chat, or move the chat to a runtime that serves OpenAI models.";
  const shown = describeChatError({ message: refusal, code: "HTTP 400", harness: "claude", canRetry: true });
  assert.equal(shown.title, "This chat’s runtime can’t use that model");
  assert.equal(shown.body, "This chat runs on Claude Code, which only runs Anthropic models. It was asked to use openai/gpt-6.3-astra.");
  assert.equal(chatErrorCode(refusal, "HTTP 400"), "model_runtime_mismatch");

  const failed = { code: "model_runtime_mismatch", failedHarness: "claude", failedModel: "openai/gpt-6.3-astra" };
  // The message box fell back to Claude Code: offer the move and a model that fits.
  assert.deepEqual(modelRefusalFix({ ...failed, currentHarness: "claude", currentModel: "anthropic/claude-opus-5-5" }), {
    move: { runtime: "codex", model: "openai/gpt-6.3-astra" },
    stay: { runtime: "claude", model: "anthropic/claude-opus-5-5" },
  });
  // It still shows the refused model: staying must not send that one again.
  assert.deepEqual(modelRefusalFix({ ...failed, currentHarness: "claude", currentModel: "openai/gpt-6.3-astra" })?.stay, { runtime: "claude", model: "" });
  // It already says Codex: the chat follows it.
  assert.deepEqual(modelRefusalFix({ ...failed, currentHarness: "codex", currentModel: "openai/gpt-6.3-astra" }), {
    move: { runtime: "codex", model: "openai/gpt-6.3-astra" }, stay: null,
  });
  // A model no runtime here serves still leaves one way out.
  assert.deepEqual(modelRefusalFix({ ...failed, failedModel: "nobody/model", currentHarness: "claude", currentModel: null }), {
    move: null, stay: { runtime: "claude", model: "" },
  });
  assert.equal(modelRefusalFix({ ...failed, code: "runtime_process_failed", currentHarness: "claude" }), null);
  assert.equal(modelRefusalFix({ ...failed, failedHarness: null, currentHarness: "claude" }), null, "an older server that names no runtime keeps Retry");
});

test("a runtime's refusal of an action has a plain title when it carries no record (#7104)", () => {
  const shown = describeChatError({ message: "Antigravity CLI couldn’t run a command.", code: "action_refused", harness: "agy", canRetry: true });
  assert.equal(shown.title, "An action was refused");
});

test("an outdated runtime is titled by what it needs and points at its update (#7104)", () => {
  const copy = describe("Antigravity CLI 1.5.2 is older than 1.5.22, the oldest version Cave supports.", "runtime_outdated", "agy");
  assert.equal(copy.title, "The runtime needs an update");
  // Its own update, not Setup, which doesn't update a runtime.
  assert.match(copy.tips[0], /^Update Antigravity CLI, then retry\.$/);
  assert.ok(!copy.tips.some((tip) => /Open Setup/.test(tip)));
  assert.equal(runtimeUpdateHref("agy"), "/settings#agy");
  assert.equal(runtimeUpdateHref("claude"), null, "no runtime update screen for it in Cave yet");
  assert.equal(runtimeUpdateHref(null), null);
});

test("every runtime start failure whose tip names Setup gets Setup itself (#7104)", () => {
  for (const code of ["runtime_missing", "runtime_coven_missing", "runtime_claude_missing", "runtime_unsupported",
    "runtime_unlaunchable", "runtime_launch_failed", "runtime_probe_failed", "ENOENT"]) {
    assert.equal(setupCanHelp(code), true, code);
    assert.ok(describe("x", code).tips.some((tip) => tip.startsWith("Open Setup")), code);
  }
  for (const code of ["runtime_outdated", "runtime_process_failed", "runtime_signed_out", "HTTP 409", null]) {
    assert.equal(setupCanHelp(code), false, String(code));
    assert.ok(!describe("x", code ?? undefined).tips.some((tip) => tip.startsWith("Open Setup")), String(code));
  }
});
