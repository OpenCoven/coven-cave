import assert from "node:assert/strict";
import { test } from "node:test";
import { writeFileSync, readFileSync } from "node:fs";
import path from "node:path";
import { lifecycleFixture, fixtureGit } from "./fixture-utils.mjs";

test("plan binds live local, remote, owner and scoped service proofs without deletion", async t => {
  const f = lifecycleFixture(t);
  const { plan } = await import("./plan.mjs");
  const result = await plan(f.root, f.scope, { github: f.github, runtime: f.runtime });
  assert.equal(result.ok, true);
  assert.equal(result.manifest.authorizesDeletion, false);
  assert.equal(result.manifest.proofs[0].local.head, f.candidate.head);
  assert.equal(result.manifest.proofs[0].remote.baseOid, f.candidate.head);
  assert.equal(result.manifest.proofs[0].ownership.issues[0].releaseComment, 7);
  assert.equal(readFileSync(path.join(f.candidate.path, "README"), "utf8"), "owned source\n");
  assert.equal(fixtureGit(f.root, "rev-parse", f.candidate.branch), f.candidate.head);
});

test("unavailable runtime or PR sources yield a blocked reviewable proposal, never empty clearance", async t => {
  const f = lifecycleFixture(t);
  f.source.missing = true;
  const { plan } = await import("./plan.mjs");
  const result = await plan(f.root, f.scope, { github: f.github, runtime: f.runtime });
  assert.equal(result.ok, false);
  assert.equal(result.manifest.authorizesDeletion, false);
  assert.ok(result.blockers.some(b => b.code === "scoped-evidence-unavailable"));
  assert.ok(result.blockers.some(b => b.code === "pr-coverage-unavailable"));
  assert.ok(result.manifest.proofs[0].local);
});

test("dirty, active and owner-held fixtures are preserved and their exact blockers remain visible", async t => {
  const { plan } = await import("./plan.mjs");
  for (const kind of ["dirty", "active", "owner-held"]) {
    await t.test(kind, async child => {
      const f = lifecycleFixture(child);
      if (kind === "dirty") writeFileSync(path.join(f.candidate.path, "README"), "preserved edit\n");
      if (kind === "active") f.source.sessions.push({ id: "active", project_root: f.candidate.path, status: "running" });
      if (kind === "owner-held") f.source.extraComments.push({ id: 8, user: { login: "maintainer" }, body: "Keep this worktree for recovery." });
      const result = await plan(f.root, f.scope, { github: f.github, runtime: f.runtime });
      assert.equal(result.ok, false);
      assert.ok(result.blockers.length);
      assert.equal(fixtureGit(f.root, "rev-parse", f.candidate.branch), f.candidate.head);
    });
  }
});

test("unexpected transport diagnostics never enter a proposal as private source text", async t => {
  const f = lifecycleFixture(t), { plan } = await import("./plan.mjs");
  f.github.ownership = () => { throw Object.assign(Error("credential SECRET must not enter artifact"), { code: "ETIMEDOUT" }); };
  const result = await plan(f.root, f.scope, { github: f.github, runtime: f.runtime });
  assert.equal(result.ok, false);
  assert.doesNotMatch(JSON.stringify(result), /SECRET/);
});
