import assert from "node:assert/strict";
import path from "node:path";
import { test } from "node:test";
import { classifyRefusal, type RefusalContext } from "./classify-refusal.ts";

const root = path.resolve("/work");
const covenRoot = path.resolve("/home/val/.coven");
const ctx = (overrides: Partial<RefusalContext> = {}): RefusalContext => ({
  permissionMode: "full",
  runsCommands: true,
  cwd: path.join(root, "cave"),
  covenRoot,
  projects: [
    { id: "p1", name: "Coven Cave", root: path.join(root, "cave"), access: "read" },
    { id: "p2", name: "Notes", root: path.join(root, "notes"), access: "write" },
    { id: "p3", name: "Ledger", root: path.join(root, "ledger"), access: null },
    { id: "p4", name: "Notes drafts", root: path.join(root, "notes", "drafts"), access: "read" },
    { id: "ws", name: "Nova’s workspace", root: path.join(covenRoot, "workspaces", "nova"), access: "write" },
  ],
  ...overrides,
});

test("a change in a read-only project is a read-only refusal for that project", () => {
  assert.deepEqual(classifyRefusal({ operation: "change", path: path.join(root, "cave", "src", "a.ts") }, ctx()), {
    operation: "change", reason: "read-only", projectId: "p1", projectName: "Coven Cave",
  });
});

test("a change where the familiar can write is the runtime's own guard", () => {
  assert.deepEqual(classifyRefusal({ operation: "change", path: path.join(root, "notes", "today.md") }, ctx()), {
    operation: "change", reason: "runtime-guard", projectId: "p2", projectName: "Notes",
  });
});

test("a project the familiar has no access to is a no-access refusal", () => {
  assert.equal(classifyRefusal({ operation: "read", path: path.join(root, "ledger", "q4.csv") }, ctx()).reason, "no-access");
});

test("the deepest registered project wins", () => {
  assert.deepEqual(classifyRefusal({ operation: "change", path: path.join(root, "notes", "drafts", "x.md") }, ctx()), {
    operation: "change", reason: "read-only", projectId: "p4", projectName: "Notes drafts",
  });
});

test("a path outside every project is outside-projects, with no project named", () => {
  assert.deepEqual(classifyRefusal({ operation: "change", path: path.resolve("/etc/hosts") }, ctx()), {
    operation: "change", reason: "outside-projects",
  });
});

test("Cave's private folder is never treated as a project to grant", () => {
  assert.deepEqual(classifyRefusal({ operation: "change", path: path.join(covenRoot, "familiars.toml") }, ctx()), {
    operation: "change", reason: "private-folder",
  });
});

test("a registered folder inside Cave's home is still that project", () => {
  assert.equal(classifyRefusal({ operation: "change", path: path.join(covenRoot, "workspaces", "nova", "a.md") }, ctx()).projectId, "ws");
});

test("a relative path resolves against the turn's folder", () => {
  assert.equal(classifyRefusal({ operation: "change", path: "src/a.ts" }, ctx()).projectId, "p1");
});

test("without a path, the turn's own project is the one refused", () => {
  assert.deepEqual(classifyRefusal({ operation: "command" }, ctx()), {
    operation: "command", reason: "read-only", projectId: "p1", projectName: "Coven Cave",
  });
});

test("Explore turns are explore refusals, whatever the folder", () => {
  assert.equal(classifyRefusal({ operation: "change", path: path.join(root, "notes", "a.md") }, ctx({ permissionMode: "read" })).reason, "explore");
  assert.equal(classifyRefusal({ operation: "read", path: path.join(root, "ledger", "a.md") }, ctx({ permissionMode: "read" })).reason, "no-access");
});

test("a runtime that never runs commands refuses commands for that reason", () => {
  assert.deepEqual(classifyRefusal({ operation: "command" }, ctx({ runsCommands: false })), { operation: "command", reason: "no-commands" });
});

test("a refusal the runtime's sandbox reported is labelled as the sandbox", () => {
  assert.deepEqual(classifyRefusal({ operation: "change", path: path.join(root, "notes", "a.md"), bySandbox: true }, ctx()), {
    operation: "change", reason: "runtime-sandbox", projectId: "p2", projectName: "Notes",
  });
});

test("the record never carries the refused path or any tool input", () => {
  const secret = path.join(root, "cave", "PRIVATE_DENIAL_SENTINEL");
  for (const reported of [
    { operation: "change" as const, path: secret },
    { operation: "change" as const, path: "PRIVATE_DENIAL_SENTINEL" },
    { operation: "change" as const, path: path.join(covenRoot, "PRIVATE_DENIAL_SENTINEL") },
  ]) {
    assert.doesNotMatch(JSON.stringify(classifyRefusal(reported, ctx())), /PRIVATE_DENIAL_SENTINEL/);
  }
});
