import assert from "node:assert/strict";
import { test } from "node:test";
import { writeFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import { lifecycleFixture, fixtureGit } from "./fixture-utils.mjs";
import * as local from "../local-maintenance-gate.mjs";
import { execute } from "../worktree-lifecycle.mjs";
import { plan } from "./plan.mjs";
import { apply } from "./retirement.mjs";

test("expired interrupted batches require a fresh recovery proposal and new approval", async t => {
  for (const stopped of ["removed", "branch-deleted", "complete"]) await t.test(stopped, async child => {
    child.mock.timers.enable({ apis: ["Date"], now: Date.now() });
    const f = lifecycleFixture(child);
    let approvals = 0;
    const options = { github: f.github, runtime: f.runtime, gate: { acquire: local.acquireMaintenanceGate, verify: local.verifyMaintenanceGateOwnership, heartbeat: local.heartbeatMaintenanceGate, release: local.releaseMaintenanceGate }, authorize: async manifest => { approvals++; return { digest: manifest.digest, operator: manifest.owner, expiresAt: manifest.expiresAt, source: "fixture-user-instruction" }; } };
    const proposal = (await plan(f.root, f.scope, options)).manifest;
    await assert.rejects(apply(f.root, proposal, { ...options, checkpoint: phase => { if (phase === stopped) throw Error("fixture interruption"); } }));
    child.mock.timers.tick(16 * 60_000);
    await assert.rejects(apply(f.root, proposal, options), { code: "manifest-expired" });
    const file = path.join(f.outer, "expired.json"); writeFileSync(file, JSON.stringify(proposal));
    const recovered = await execute(["recover", "--manifest", file, "--owner", "maintainer", "--session", "fresh-recovery"], f.root, options);
    assert.equal(recovered.ok, true, JSON.stringify(recovered));
    assert.notEqual(recovered.manifest.digest, proposal.digest);
    assert.equal(recovered.manifest.session, "fresh-recovery");
    assert.equal(recovered.manifest.authorizesDeletion, false);
    assert.equal(approvals, 1, "recovery planning cannot reuse or request cleanup authority");
    assert.equal((await apply(f.root, recovered.manifest, options)).ok, true);
    assert.equal(approvals, 2);
    assert.equal(fixtureGit(f.root, "for-each-ref", "--format=%(refname)", `refs/heads/${f.candidate.branch}`), "");
  });
});

test("fresh recovery proposals preserve partial paths, changed branch generations and damaged journals", async t => {
  for (const kind of ["partial-path", "changed-ref", "journal"]) await t.test(kind, async child => {
    const f = lifecycleFixture(child);
    const options = { github: f.github, runtime: f.runtime, gate: { acquire: local.acquireMaintenanceGate, verify: local.verifyMaintenanceGateOwnership, heartbeat: local.heartbeatMaintenanceGate, release: local.releaseMaintenanceGate }, authorize: async manifest => ({ digest: manifest.digest, operator: manifest.owner, expiresAt: manifest.expiresAt, source: "fixture-user-instruction" }) };
    const proposal = (await plan(f.root, f.scope, options)).manifest;
    await assert.rejects(apply(f.root, proposal, { ...options, checkpoint: phase => { if (phase === "removed") throw Error("fixture interruption"); } }));
    if (kind === "partial-path") { mkdirSync(f.candidate.path); writeFileSync(path.join(f.candidate.path, "evidence"), "preserve\n"); }
    if (kind === "changed-ref") {
      fixtureGit(f.root, "commit", "--allow-empty", "-qm", "new generation");
      fixtureGit(f.root, "update-ref", `refs/heads/${f.candidate.branch}`, fixtureGit(f.root, "rev-parse", "HEAD"));
    }
    if (kind === "journal") writeFileSync(path.join(f.root, ".git/coven-lifecycle/journals", `${proposal.digest}.jsonl`), "incomplete");
    const ref = fixtureGit(f.root, "rev-parse", f.candidate.branch);
    const file = path.join(f.outer, "previous.json"); writeFileSync(file, JSON.stringify(proposal));
    const result = await execute(["recover", "--manifest", file, "--owner", "maintainer", "--session", "new-session"], f.root, options);
    assert.equal(result.ok, false);
    assert.equal(fixtureGit(f.root, "rev-parse", f.candidate.branch), ref);
  });
});
