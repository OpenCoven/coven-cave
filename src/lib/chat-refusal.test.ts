import assert from "node:assert/strict";
import { test } from "node:test";
import {
  continueWithoutPrompt,
  normalizeTurnRefusal,
  refusalCopy,
  refusalFixes,
  refusalMessage,
  type RefusedAction,
  type TurnRefusal,
  CODEX_SANDBOX_BOUNDARY,
  CODEX_SANDBOX_SENTENCE,
  CODEX_SANDBOX_GUIDE_URL,
} from "./chat-refusal.ts";

const refusal = (...actions: RefusedAction[]): TurnRefusal => ({ runtime: "Claude", actions, ended: false });
const readOnly: RefusedAction = { operation: "change", reason: "read-only", projectId: "p1", projectName: "Coven Cave" };

test("a read-only refusal names the action, the project and the familiar", () => {
  const copy = refusalCopy(refusal(readOnly), "Nova");
  assert.equal(copy.title, "Claude couldn’t change a file in Coven Cave");
  assert.equal(copy.body, "Coven Cave is read only for Nova. Give Nova write access and retry, or continue without it.");
});

test("a read-only refusal offers write access to that project first, then ways on without it", () => {
  assert.deepEqual(refusalFixes(refusal(readOnly), { buildRunnable: true }), [
    { kind: "grant-retry", projectId: "p1", projectName: "Coven Cave", access: "write" },
    { kind: "continue-without" },
    { kind: "open-project-access" },
  ]);
});

test("no grant is offered where Build can't run, since the retry would be refused again", () => {
  assert.deepEqual(refusalFixes(refusal(readOnly), { buildRunnable: false }), [
    { kind: "continue-without" },
    { kind: "open-project-access" },
  ]);
});

test("a refused read in a project the familiar can't use offers read access, not write", () => {
  const action: RefusedAction = { operation: "read", reason: "no-access", projectId: "p3", projectName: "Ledger" };
  assert.equal(refusalCopy(refusal(action), "Nova").title, "Claude couldn’t read a file in Ledger");
  assert.equal(refusalCopy(refusal(action), "Nova").body, "Nova has no access to Ledger. Give Nova read access and retry, or continue without it.");
  assert.deepEqual(refusalFixes(refusal(action), { buildRunnable: true })[0], {
    kind: "grant-retry", projectId: "p3", projectName: "Ledger", access: "read",
  });
});

test("Cave's private folder is never offered, and the copy says why", () => {
  const copy = refusalCopy(refusal({ operation: "change", reason: "private-folder" }), "Nova");
  assert.equal(copy.title, "Claude couldn’t change a file in Cave’s private folder");
  assert.equal(copy.body, "Cave never gives familiars access to its private folder. Continue without it, or ask for something else.");
  assert.deepEqual(copy.facts, [{ label: "Why", text: "The folder holds Cave’s own settings, grants and chats." }]);
  assert.deepEqual(refusalFixes(refusal({ operation: "change", reason: "private-folder" }), { buildRunnable: true }), [
    { kind: "continue-without" },
  ]);
});

test("Explore offers Build, which is the change that lets the action run", () => {
  const action: RefusedAction = { operation: "change", reason: "explore", projectId: "p2", projectName: "Notes" };
  assert.equal(refusalCopy(refusal(action), "Nova").body, "Nova is in Explore, which only reads. Use Build and retry, or continue without it.");
  assert.deepEqual(refusalFixes(refusal(action), { buildRunnable: true }), [{ kind: "retry-build" }, { kind: "continue-without" }]);
  assert.deepEqual(refusalFixes(refusal(action), { buildRunnable: false }), [{ kind: "continue-without" }]);
});

test("when the familiar already has the access, no grant is offered because none would help", () => {
  const action: RefusedAction = { operation: "change", reason: "runtime-guard", projectId: "p2", projectName: "Notes" };
  assert.equal(
    refusalCopy(refusal(action), "Nova").body,
    "Nova already has write access to Notes, but Claude refused anyway, so changing access won’t help. Continue without it, or ask for something else.",
  );
  assert.deepEqual(refusalFixes(refusal(action), { buildRunnable: true }), [{ kind: "continue-without" }]);
});

test("a runtime that never runs commands in Cave says so and offers a way on", () => {
  const copy = refusalCopy({ runtime: "Antigravity CLI", actions: [{ operation: "command", reason: "no-commands" }], ended: true }, "Nova");
  assert.equal(copy.title, "Antigravity CLI couldn’t run a command");
  assert.equal(copy.body, "Antigravity CLI doesn’t run commands in Cave. Continue without it, or ask for something else.");
});

test("a folder outside every project points to Projects, since Chat can't grant it", () => {
  const action: RefusedAction = { operation: "change", reason: "outside-projects" };
  const copy = refusalCopy(refusal(action), "Nova");
  assert.equal(copy.title, "Claude couldn’t change a file outside Nova’s projects");
  assert.equal(copy.body, "That folder isn’t one of Nova’s projects. Add it in Projects to give access, or continue without it.");
  assert.deepEqual(refusalFixes(refusal(action), { buildRunnable: true }), [{ kind: "open-project-access" }, { kind: "continue-without" }]);
});

test("Codex's own sandbox is named as the cause, and the setting itself waits in the facts (#7205)", () => {
  const sandbox = (operation: RefusedAction["operation"]): TurnRefusal => ({ runtime: "Codex", actions: [{ operation, reason: "runtime-sandbox", projectId: "p2", projectName: "Notes" }], ended: false });
  const copy = refusalCopy(sandbox("command"), "Nova");
  assert.equal(copy.title, "Codex’s own sandbox refused a command in Notes");
  assert.equal(copy.body, "Codex is set to read only. Change its sandbox setting and retry, or continue without this command.");
  assert.equal(refusalCopy(sandbox("change"), "Nova").body, "Codex is set to read only. Change its sandbox setting and retry, or continue without this change.");
  assert.deepEqual(copy.facts, [
    { label: "Setting", text: "sandbox_mode in ~/.codex/config.toml" },
    { label: "Why", text: CODEX_SANDBOX_SENTENCE },
  ]);
  assert.deepEqual(refusalFixes({ runtime: "Codex", actions: [{ operation: "change", reason: "runtime-sandbox" }], ended: false }, { buildRunnable: true }), [
    { kind: "sandbox-guide" },
    { kind: "continue-without" },
  ]);
});

test("several refused actions: the first one leads and the rest are counted", () => {
  const copy = refusalCopy(refusal(readOnly, { operation: "command", reason: "runtime-guard", projectId: "p1", projectName: "Coven Cave" }), "Nova");
  assert.equal(copy.title, "Claude couldn’t change a file in Coven Cave, and 1 more action");
});

test("the grant comes from the first action that a grant can clear", () => {
  const fixes = refusalFixes(refusal({ operation: "change", reason: "private-folder" }, readOnly), { buildRunnable: true });
  assert.deepEqual(fixes[0], { kind: "grant-retry", projectId: "p1", projectName: "Coven Cave", access: "write" });
});

test("continuing without it asks the familiar to carry on and say what it couldn't do", () => {
  assert.equal(
    continueWithoutPrompt(refusal(readOnly)),
    "Continue without changing files in Coven Cave. Don’t try that again; tell me what you couldn’t do.",
  );
  assert.equal(
    continueWithoutPrompt({ runtime: "Antigravity CLI", actions: [{ operation: "command", reason: "no-commands" }], ended: true }),
    "Continue without running commands. Don’t try that again; tell me what you couldn’t do.",
  );
});

test("normalize keeps well-formed records and drops anything it doesn't know", () => {
  assert.deepEqual(normalizeTurnRefusal(refusal(readOnly)), refusal(readOnly));
  assert.equal(normalizeTurnRefusal(null), null);
  assert.equal(normalizeTurnRefusal({ runtime: "Claude", actions: [], ended: false }), null);
  assert.equal(normalizeTurnRefusal({ runtime: "Claude", actions: [{ operation: "change", reason: "made-up" }], ended: false }), null);
  const extra = normalizeTurnRefusal({ runtime: "Claude", ended: true, actions: [{ ...readOnly, path: "/secret/file", projectName: 7 }] });
  assert.deepEqual(extra, { runtime: "Claude", ended: true, actions: [{ operation: "change", reason: "read-only", projectId: "p1" }] });
});

test("the Codex boundary line and the sandbox card say the same thing (#6824)", () => {
  const card = refusalCopy({ runtime: "Codex", ended: false, actions: [{ operation: "change", reason: "runtime-sandbox" }] }, "Nova");
  assert.ok(card.facts.some((fact) => fact.text === CODEX_SANDBOX_SENTENCE), JSON.stringify(card.facts));
  assert.ok(CODEX_SANDBOX_BOUNDARY.startsWith(CODEX_SANDBOX_SENTENCE));
  // The familiar stops after one refusal and says what to change.
  assert.match(CODEX_SANDBOX_BOUNDARY, /don’t retry it another way: stop and tell the user/);
  assert.ok(CODEX_SANDBOX_BOUNDARY.includes(CODEX_SANDBOX_GUIDE_URL));
});

test("a project that reaches Cave's private folder says why it can't be given (#7104)", () => {
  const copy = refusalCopy({ runtime: "Claude Code", ended: false, actions: [{ operation: "change", reason: "private-folder", projectId: "pv", projectName: "Dotfiles" }] }, "Nova");
  assert.equal(copy.title, "Claude Code couldn’t change a file in Dotfiles");
  assert.equal(copy.body, "Cave never gives familiars write access to Dotfiles. Continue without it, or ask for something else.");
  assert.deepEqual(copy.facts, [{ label: "Why", text: "Dotfiles reaches Cave’s private folder, which holds Cave’s own settings, grants and chats." }]);
  assert.deepEqual(refusalFixes({ runtime: "Claude Code", ended: false, actions: [{ operation: "change", reason: "private-folder", projectId: "pv", projectName: "Dotfiles" }] }, { buildRunnable: true }), [{ kind: "continue-without" }]);
});

test("a client with no Details gets the reason in the message itself (#7205)", () => {
  const sandbox: TurnRefusal = { runtime: "Codex", ended: false, actions: [{ operation: "command", reason: "runtime-sandbox", projectId: "p2", projectName: "Notes" }] };
  assert.equal(
    refusalMessage(sandbox, "Nova"),
    `Codex’s own sandbox refused a command in Notes. ${CODEX_SANDBOX_SENTENCE} Change its sandbox setting and retry, or continue without this command.`,
  );
  assert.equal(
    refusalMessage(refusal({ operation: "change", reason: "private-folder" }), "Nova"),
    "Claude couldn’t change a file in Cave’s private folder. Cave never gives familiars access to its private folder. The folder holds Cave’s own settings, grants and chats. Continue without it, or ask for something else.",
  );
  // A refusal with nothing held back for Details reads exactly as the card does.
  const copy = refusalCopy(refusal(readOnly), "Nova");
  assert.equal(refusalMessage(refusal(readOnly), "Nova"), `${copy.title}. ${copy.body}`);
});
