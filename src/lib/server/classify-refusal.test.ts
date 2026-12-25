import assert from "node:assert/strict";
import path from "node:path";
import { test } from "node:test";
import { classifyRefusal, claudeReportedRefusals, codexReportedRefusal, openCodeReportedRefusal, turnRefusal, type RefusalContext } from "./classify-refusal.ts";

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

test("Claude's denial frame becomes reported refusals: edits name their file, shell is a command", () => {
  const frame = {
    type: "result",
    permission_denials: [
      { tool_name: "Edit", tool_input: { file_path: "/work/cave/src/a.ts", old_string: "x" } },
      { tool_name: "Bash", tool_input: { command: "rm -rf build" } },
      { tool_name: "NotebookEdit", tool_input: { notebook_path: "/work/cave/n.ipynb" } },
      { tool_name: "WebFetch", tool_input: { url: "https://example.com" } },
      { tool_name: "Read", tool_input: { file_path: "/work/ledger/q4.csv" } },
      { tool_name: "mcp__thing", tool_input: {} },
      "not a denial",
    ],
  };
  assert.deepEqual(claudeReportedRefusals(frame), [
    { operation: "change", path: "/work/cave/src/a.ts" },
    { operation: "command" },
    { operation: "change", path: "/work/cave/n.ipynb" },
    { operation: "web" },
    { operation: "read", path: "/work/ledger/q4.csv" },
    { operation: "tool" },
  ]);
  assert.deepEqual(claudeReportedRefusals({ type: "result" }), []);
  assert.deepEqual(claudeReportedRefusals(null), []);
});

test("a turn refusal keeps distinct actions, in order, up to a limit", () => {
  const reported = [
    { operation: "change" as const, path: path.join(root, "cave", "a.ts") },
    { operation: "change" as const, path: path.join(root, "cave", "b.ts") },
    { operation: "command" as const },
  ];
  assert.deepEqual(turnRefusal("Claude", reported, ctx(), { ended: false }), {
    runtime: "Claude",
    ended: false,
    actions: [
      { operation: "change", reason: "read-only", projectId: "p1", projectName: "Coven Cave" },
      { operation: "command", reason: "read-only", projectId: "p1", projectName: "Coven Cave" },
    ],
  });
  assert.equal(turnRefusal("Claude", [], ctx(), { ended: false }), null);
});

test("a project registered through a linked folder still contains the turn's real folder", async () => {
  const { mkdtemp, mkdir, symlink, realpath } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const base = await realpath(await mkdtemp(path.join(tmpdir(), "cave-refusal-")));
  await mkdir(path.join(base, "real", "proj"), { recursive: true });
  await symlink(path.join(base, "real"), path.join(base, "alias"));
  const linked = { id: "pl", name: "Linked", root: path.join(base, "alias", "proj"), access: "read" as const };
  const result = classifyRefusal(
    { operation: "change", path: "a.ts" },
    ctx({ cwd: path.join(base, "real", "proj"), projects: [linked] }),
  );
  assert.deepEqual(result, { operation: "change", reason: "read-only", projectId: "pl", projectName: "Linked" });
});

// #6824: Full access passes no sandbox to Codex, so Codex keeps its own. A
// refused write there is Codex's sandbox, which no Cave grant can widen.
test("Codex's refused file change or command is its own sandbox in Full access", () => {
  const change = { name: "Edit", input: { changes: [{ path: "/w/repo/a.ts", kind: "update" }] }, isError: true };
  assert.deepEqual(codexReportedRefusal(change, { fullAccess: true }), { operation: "change", path: "/w/repo/a.ts", bySandbox: true });
  // A declined command never ran: Codex's approval policy refused it.
  assert.deepEqual(codexReportedRefusal({ name: "Bash", input: { command: "touch x" }, isError: false, outcome: "rejected" }, { fullAccess: true }),
    { operation: "command", bySandbox: true });
  // A sandboxed command that tried to write fails with the OS's refusal.
  for (const output of ["touch: x: Operation not permitted", "cp: cannot create regular file 'x': Read-only file system"]) {
    assert.deepEqual(codexReportedRefusal({ name: "Bash", input: { command: "touch x" }, output, isError: true }, { fullAccess: true }),
      { operation: "command", bySandbox: true }, output);
  }
  // An ordinary failure is not a refusal.
  assert.equal(codexReportedRefusal({ name: "Bash", input: { command: "false" }, output: "exit 1", isError: true }, { fullAccess: true }), null);
  assert.equal(codexReportedRefusal({ ...change, isError: false }, { fullAccess: true }), null);
  assert.equal(codexReportedRefusal({ name: "WebSearch", input: { query: "q" }, isError: true }, { fullAccess: true }), null);
});

// `codex exec` calls the same step `file_change`; the warm server's is `Edit`.
test("a refused file change counts under either name Codex gives it (#7104)", () => {
  const input = { changes: [{ path: "/w/repo/a.ts", kind: "update" }] };
  for (const name of ["Edit", "file_change"]) {
    assert.deepEqual(codexReportedRefusal({ name, input, isError: true }, { fullAccess: true }),
      { operation: "change", path: "/w/repo/a.ts", bySandbox: true }, name);
    assert.deepEqual(codexReportedRefusal({ name, input, isError: true }, { fullAccess: false }),
      { operation: "change", path: "/w/repo/a.ts" }, name);
    assert.equal(codexReportedRefusal({ name, input, isError: false }, { fullAccess: true }), null, `${name} that worked`);
  }
});

test("in Explore a refused Codex write is Explore, not the sandbox", () => {
  const change = { name: "Edit", input: { changes: [{ path: "/w/repo/a.ts", kind: "add" }] }, isError: true };
  assert.deepEqual(codexReportedRefusal(change, { fullAccess: false }), { operation: "change", path: "/w/repo/a.ts" });
});

// OpenCode's `run` answers its own permission prompts with a reject and
// prints one line per refusal. Cave keeps the kind, never the pattern.
test("OpenCode's auto-reject line gives the kind of action it refused", () => {
  assert.deepEqual(openCodeReportedRefusal("permission requested: edit (src/a.ts); auto-rejecting"), { operation: "change" });
  assert.deepEqual(openCodeReportedRefusal("permission requested: bash (rm -rf build); auto-rejecting"), { operation: "command" });
  assert.deepEqual(openCodeReportedRefusal("permission requested: webfetch (https://x.test); auto-rejecting"), { operation: "web" });
  assert.deepEqual(openCodeReportedRefusal("permission requested: read (notes.md); auto-rejecting"), { operation: "read" });
  // A folder outside the project: Cave places it, and shows only a project name.
  assert.deepEqual(openCodeReportedRefusal("permission requested: external_directory (/w/other/*); auto-rejecting"),
    { operation: "tool", path: "/w/other" });
  // An unrecognised wording still counts, as a tool.
  assert.deepEqual(openCodeReportedRefusal("permission requested ... auto-rejecting"), { operation: "tool" });
  assert.equal(openCodeReportedRefusal("Here is a permission requested note"), null);
});

// Cave never offers access to its private folder (#7104 brief): not through a
// project that holds it, and never Write to a project grants refuse it for.
test("a project that holds Cave's private folder never offers it", () => {
  const home = { id: "home", name: "Home", root: path.resolve("/home/val"), access: "read" as const };
  assert.deepEqual(
    classifyRefusal({ operation: "change", path: path.join(covenRoot, "cave", "grants.json") }, ctx({ projects: [home] })),
    { operation: "change", reason: "private-folder" },
  );
  const holds = { id: "pv", name: "Dotfiles", root: path.resolve("/home/val/dotfiles"), access: "read" as const, privateState: true };
  assert.deepEqual(
    classifyRefusal({ operation: "change", path: "/home/val/dotfiles/a" }, ctx({ projects: [holds] })),
    { operation: "change", reason: "private-folder", projectId: "pv", projectName: "Dotfiles" },
  );
  // Reading it stays a normal grant: Read is allowed there.
  assert.equal(
    classifyRefusal({ operation: "read", path: "/home/val/dotfiles/a" }, ctx({ projects: [{ ...holds, access: null }] }))?.reason,
    "no-access",
  );
});
