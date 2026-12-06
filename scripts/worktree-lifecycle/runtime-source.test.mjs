import assert from "node:assert/strict";
import { test } from "node:test";

const candidate = { path: "/fixture/.worktrees/unit", branch: "feat/issue-17", head: "a".repeat(40) };
const repository = "Fixture/repo";
test("a missing scoped evidence contract never falls back to a broad session list", async () => {
  const { readScopedRuntimeEvidence } = await import("./runtime-source.mjs");
  const calls = [];
  const result = readScopedRuntimeEvidence("/fixture", repository, candidate, [candidate.head], { run(request) { calls.push(request.args); return { ok: true, stdout: "Commands:\n  status  Show owner\n", binary: "fixture-coven" }; } });
  assert.equal(result.available, false);
  assert.deepEqual(result.missingSources, ["scoped-maintenance-evidence-v1"]);
  assert.deepEqual(calls, [["maintenance", "--help"]]);
});

test("scoped maintenance evidence binds the producer response to exact repository, path, branch and tips", async () => {
  const { readScopedRuntimeEvidence } = await import("./runtime-source.mjs");
  const scope = { repository, path: candidate.path, branch: candidate.branch, heads: [candidate.head] };
  const calls = [];
  const makeRun = change => request => {
    calls.push(request.args);
    if (request.args.includes("--help")) return { ok: true, stdout: "Commands:\n  evidence  Read exact scoped evidence\n", binary: "fixture-coven" };
    return { ok: true, binary: "fixture-coven", stdout: JSON.stringify({ schemaVersion: 1, producer: { id: "fixture-producer", version: "1" }, scope: { ...scope, ...change }, runtime: {}, associations: [], headSearch: {} }) };
  };
  const result = readScopedRuntimeEvidence("/fixture", repository, candidate, [candidate.head], { run: makeRun({}) });
  assert.equal(result.available, true);
  assert.equal(result.bundle.scope.path, candidate.path);
  assert.ok(calls[1].includes("--worktree"));
  assert.equal(calls[1][calls[1].indexOf("--worktree") + 1], candidate.path);
  assert.throws(() => readScopedRuntimeEvidence("/fixture", repository, candidate, [candidate.head], { run: makeRun({ path: "/foreign" }) }), /scope|bound/i);
});
