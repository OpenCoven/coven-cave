import assert from "node:assert/strict";
import { test } from "node:test";
import { existsSync, writeFileSync } from "node:fs";
import path from "node:path";
import { lifecycleFixture, fixtureGit } from "./fixture-utils.mjs";
import * as local from "../local-maintenance-gate.mjs";
import { execute } from "../worktree-lifecycle.mjs";

test("supported start/check/finish/plan/apply commands complete a real fixture lifecycle", async t => {
  const f = lifecycleFixture(t);
  fixtureGit(f.root, "worktree", "remove", "--", f.candidate.path);
  fixtureGit(f.root, "update-ref", "-d", `refs/heads/${f.candidate.branch}`, f.candidate.head);
  const scope = { ...f.scope, session: "fixture-owner" };
  let delivered = false;
  f.github.issue = () => {
    const result = f.github.ownership({ ...scope, repository: f.github.repository, primary: f.root }, f.candidate).issues[0];
    result.issue.state = "open";
    result.issue.body = `<!-- cave-work:v1:start -->\nowner: maintainer / fixture-owner\nstate: ready\nblocked-by: —\nunit: ${f.candidate.branch} @ .worktrees/unit${delivered ? " · PR #101" : ""}\n<!-- cave-work:v1:end -->`;
    return result;
  };
  const ownership = f.github.ownership.bind(f.github);
  f.github.ownership = (bound, candidate) => {
    const raw = ownership(bound, candidate);
    if (delivered) raw.issues[0].issue.body = `<!-- cave-work:v1:start -->\nowner: maintainer / fixture-owner\nstate: ready\nblocked-by: —\nunit: ${f.candidate.branch} @ .worktrees/unit · PR #101\n<!-- cave-work:v1:end -->`;
    return raw;
  };
  f.github.pullRequest = () => ({ number: 101, state: "closed", merged: true, draft: false, merged_at: "2026-01-01T00:00:00Z", head: { sha: f.candidate.head }, base: { ref: "main", repo: { full_name: f.github.repository } } });
  const adapters = { github: f.github, runtime: f.runtime, gate: { ...local, acquire: local.acquireMaintenanceGate, verify: local.verifyMaintenanceGateOwnership, heartbeat: local.heartbeatMaintenanceGate, release: local.releaseMaintenanceGate }, authorize: async manifest => ({ digest: manifest.digest, operator: manifest.owner, expiresAt: manifest.expiresAt, source: "fixture-user-instruction" }) };
  const flags = ["--issue", "17", "--owner", "maintainer", "--session", scope.session, "--branch", f.candidate.branch, "--path", "unit"];
  const started = await execute(["start", ...flags], f.root, adapters);
  assert.equal(started.ok, true, JSON.stringify(started));
  assert.equal(started.reused, false);
  assert.equal((await execute(["check", ...flags], f.root, adapters)).ok, false);
  delivered = true;
  const finished = await execute(["finish", ...flags, "--disposition", "ready", "--reason", "Fixture delivery checked", "--review-date", "2099-01-01"], f.root, adapters);
  assert.equal(finished.ok, true, JSON.stringify(finished));
  assert.equal((await execute(["check", ...flags], f.root, adapters)).ok, true);
  // A delivery disposition does not release ownership. A fresh exact owner
  // release follows the allocation/delivery comments before retirement planning.
  f.source.extraComments.push({ id: 101, user: { login: "maintainer" }, body: `<!-- cave-lifecycle-release:v1 -->\n\n${JSON.stringify(f.source.release)}` });
  const scopeFile = path.join(f.outer, "scope.json"), proposalFile = path.join(f.outer, "proposal.json");
  writeFileSync(scopeFile, JSON.stringify(scope));
  const planned = await execute(["plan", "--scope", scopeFile], f.root, adapters);
  assert.equal(planned.ok, true, JSON.stringify(planned));
  writeFileSync(proposalFile, JSON.stringify(planned));
  const applied = await execute(["apply", "--manifest", proposalFile], f.root, adapters);
  assert.equal(applied.ok, true, JSON.stringify(applied));
  assert.equal(applied.registrations, 1); assert.equal(applied.localBranches, 1);
  assert.equal(existsSync(f.candidate.path), false);
});

test("verified retirement permits a fresh generation on the same or a different issue-owned path", async t => {
  for (const kind of ["same", "different", "same-branch-new-path", "recovered-same-branch-new-path"]) await t.test(kind, async child => {
    if (kind.startsWith("recovered")) child.mock.timers.enable({ apis: ["Date"], now: Date.now() });
    const f = lifecycleFixture(child);
    let work = `${f.candidate.branch} @ .worktrees/unit`;
    f.github.issue = () => {
      const raw = f.github.ownership({ repository: f.github.repository, ...f.scope }, f.candidate).issues[0];
      raw.issue.state = "open";
      raw.issue.body = `<!-- cave-work:v1:start -->\nowner: maintainer / fixture-owner\nstate: ready\nblocked-by: —\nunit: ${work}\n<!-- cave-work:v1:end -->`;
      return raw;
    };
    const adapters = { github: f.github, runtime: f.runtime, gate: { ...local, acquire: local.acquireMaintenanceGate, verify: local.verifyMaintenanceGateOwnership, heartbeat: local.heartbeatMaintenanceGate, release: local.releaseMaintenanceGate }, authorize: async manifest => ({ digest: manifest.digest, operator: manifest.owner, expiresAt: manifest.expiresAt, source: "fixture-user-instruction" }) };
    const args = ["--issue", "17", "--owner", "maintainer", "--session", "fixture-owner"];
    assert.equal((await execute(["start", ...args, "--branch", f.candidate.branch, "--path", "unit"], f.root, adapters)).ok, true);
    f.github.comment(17, `<!-- cave-lifecycle-release:v1 -->\n\n${JSON.stringify(f.source.release)}`);
    const scopeFile = path.join(f.outer, "scope.json"), proposalFile = path.join(f.outer, "proposal.json");
    writeFileSync(scopeFile, JSON.stringify(f.scope));
    const planned = await execute(["plan", "--scope", scopeFile], f.root, adapters);
    assert.equal(planned.ok, true, JSON.stringify(planned));
    writeFileSync(proposalFile, JSON.stringify(planned));
    if (kind.startsWith("recovered")) {
      adapters.checkpoint = phase => { if (phase === "complete") throw Error("fixture interruption before receipt update"); };
      assert.equal((await execute(["apply", "--manifest", proposalFile], f.root, adapters)).ok, false);
      delete adapters.checkpoint;
      child.mock.timers.tick(16 * 60_000);
      const recovery = await execute(["recover", "--manifest", proposalFile, "--owner", "maintainer", "--session", "fresh-recovery"], f.root, adapters);
      assert.equal(recovery.ok, true, JSON.stringify(recovery));
      writeFileSync(proposalFile, JSON.stringify(recovery));
    }
    assert.equal((await execute(["apply", "--manifest", proposalFile], f.root, adapters)).ok, true);
    const slug = kind === "same" ? "unit" : "reopened", branch = kind === "different" ? "feat/issue-17-reopened" : f.candidate.branch;
    work = `${branch} @ .worktrees/${slug}`;
    const restarted = await execute(["start", ...args, "--branch", branch, "--path", slug], f.root, adapters);
    assert.equal(restarted.ok, true, JSON.stringify(restarted));
    assert.equal(restarted.reused, false);
    const reused = await execute(["start", ...args, "--branch", branch, "--path", slug], f.root, adapters);
    assert.equal(reused.ok, true, JSON.stringify(reused));
    assert.equal(reused.reused, true);
    assert.equal((await execute(["apply", "--manifest", proposalFile], f.root, adapters)).ok, false, "old generations cannot retire a new allocation");
    assert.equal(existsSync(restarted.path), true);
    assert.equal(fixtureGit(f.root, "rev-parse", branch), restarted.head);
  });
});
