import assert from "node:assert/strict";
import { test } from "node:test";
import { existsSync, writeFileSync, mkdirSync, unlinkSync } from "node:fs";
import { spawn } from "node:child_process";
import path from "node:path";
import { lifecycleFixture, fixtureGit } from "./fixture-utils.mjs";
import * as localGate from "../local-maintenance-gate.mjs";
import { plan } from "./plan.mjs";

const gate = { acquire: localGate.acquireMaintenanceGate, verify: localGate.verifyMaintenanceGateOwnership, heartbeat: localGate.heartbeatMaintenanceGate, release: localGate.releaseMaintenanceGate };
const authorize = async manifest => ({ digest: manifest.digest, operator: manifest.owner, expiresAt: manifest.expiresAt, source: "fixture-user-instruction" });
async function setup(t) {
  const f = lifecycleFixture(t);
  f.options = { github: f.github, runtime: f.runtime, gate, authorize };
  f.manifest = (await plan(f.root, f.scope, f.options)).manifest;
  return f;
}

test("actual apply uses the production strict guard, removes without force and compare-deletes only the exact local branch", async t => {
  const f = await setup(t), { apply } = await import("./retirement.mjs");
  const main = fixtureGit(f.root, "rev-parse", "main");
  const result = await apply(f.root, f.manifest, f.options);
  assert.equal(result.ok, true);
  assert.equal(result.receipts[0].guard.mode, "strict-worktree-remove");
  assert.equal(existsSync(f.candidate.path), false);
  assert.equal(fixtureGit(f.root, "for-each-ref", "--format=%(refname)", `refs/heads/${f.candidate.branch}`), "");
  assert.equal(fixtureGit(f.root, "rev-parse", "main"), main);
  assert.equal(fixtureGit(f.root, "ls-remote", "origin", "refs/heads/main").split(/\s/)[0], main);
  t.diagnostic(JSON.stringify({ evidence: "actual-disposable-retirement", ...result, retainedDefaultOid: main }));
  assert.equal((await apply(f.root, f.manifest, f.options)).ok, true);
});

test("changed proof and unavailable authorization preserve exact fixture units", async t => {
  for (const kind of ["dirty", "owner", "runtime", "approval", "lease"]) await t.test(kind, async child => {
    const f = await setup(child), { apply } = await import("./retirement.mjs");
    if (kind === "dirty") writeFileSync(path.join(f.candidate.path, "README"), "must survive\n");
    if (kind === "owner") f.source.extraComments.push({ id: 8, user: { login: "maintainer" }, body: "Keep for recovery." });
    if (kind === "runtime") f.source.sessions.push({ id: "live", status: "running", project_root: f.candidate.path });
    if (kind === "approval") f.options.authorize = undefined;
    if (kind === "lease") f.options.gate = { ...gate, verify: () => ({ ok: false, reason: "fixture lease lost" }) };
    await assert.rejects(apply(f.root, f.manifest, f.options));
    assert.equal(existsSync(f.candidate.path), true);
    assert.equal(fixtureGit(f.root, "rev-parse", f.candidate.branch), f.candidate.head);
  });
});

test("interruption after actual removal resumes from authoritative absence with new approval", async t => {
  const f = await setup(t), { apply } = await import("./retirement.mjs");
  await assert.rejects(apply(f.root, f.manifest, { ...f.options, checkpoint: phase => { if (phase === "removed") throw new Error("fixture interruption"); } }));
  assert.equal(existsSync(f.candidate.path), false);
  assert.equal(fixtureGit(f.root, "rev-parse", f.candidate.branch), f.candidate.head);
  assert.equal((await apply(f.root, f.manifest, f.options)).ok, true);
});

test("a recreated path after removal refuses recovery and preserves the remaining branch", async t => {
  const f = await setup(t), { apply } = await import("./retirement.mjs");
  await assert.rejects(apply(f.root, f.manifest, { ...f.options, checkpoint: phase => { if (phase === "removed") throw new Error("fixture interruption"); } }));
  const { mkdirSync } = await import("node:fs"); mkdirSync(f.candidate.path);
  await assert.rejects(apply(f.root, f.manifest, f.options));
  assert.equal(fixtureGit(f.root, "rev-parse", f.candidate.branch), f.candidate.head);
});

test("interruption before removal or after compare-delete recovers with fresh authorization", async t => {
  for (const stop of ["proved", "branch-deleted"]) await t.test(stop, async child => {
    const f = await setup(child), { apply } = await import("./retirement.mjs");
    await assert.rejects(apply(f.root, f.manifest, { ...f.options, checkpoint: phase => { if (phase === stop) throw new Error("fixture interruption"); } }));
    assert.equal((await apply(f.root, f.manifest, f.options)).ok, true);
  });
});

test("a new owner disposition between transactions preserves the remaining local branch", async t => {
  const f = await setup(t), { apply } = await import("./retirement.mjs");
  await assert.rejects(apply(f.root, f.manifest, { ...f.options, checkpoint: phase => {
    if (phase === "removed") f.source.extraComments.push({ id: 91, user: { login: "maintainer" }, body: "Preserve the local branch for recovery." });
  } }));
  assert.equal(existsSync(f.candidate.path), false);
  assert.equal(fixtureGit(f.root, "rev-parse", f.candidate.branch), f.candidate.head);
});

test("production guard observes a real live process and permanently stops that batch", async t => {
  const f = await setup(t), { apply } = await import("./retirement.mjs");
  const child = spawn(process.execPath, ["-e", "process.stdout.write('ready\\n');setInterval(()=>{},1000)"], { cwd: f.candidate.path, stdio: ["ignore", "pipe", "ignore"] });
  t.after(() => child.kill());
  await new Promise((resolve, reject) => { child.stdout.once("data", resolve); child.once("error", reject); });
  await assert.rejects(apply(f.root, f.manifest, f.options), { code: "strict-guard-refused" });
  child.kill(); await new Promise(resolve => child.once("close", resolve));
  await assert.rejects(apply(f.root, f.manifest, f.options), { code: "strict-guard-batch-stopped" });
  assert.equal(existsSync(f.candidate.path), true);
});

test("first refusal survives even a thrown lease-release failure", async t => {
  const f = await setup(t), { apply } = await import("./retirement.mjs");
  f.options.gate = { ...gate, verify: () => ({ ok: false }), release: handle => { gate.release(handle); throw new Error("fixture release failure"); } };
  await assert.rejects(apply(f.root, f.manifest, f.options), error => error.code === "maintenance-lease-lost" && error.secondaryFailures?.[0].code === "maintenance-release-failed");
});

test("final strict guard validation is immediately followed by real removal without journal writes between", async t => {
  const f = await setup(t), { apply } = await import("./retirement.mjs");
  const { default: fs } = await import("node:fs");
  const { default: cp } = await import("node:child_process");
  const { syncBuiltinESMExports } = await import("node:module");
  const originalWrite = fs.writeSync, originalSpawn = cp.spawn, originalSync = cp.spawnSync;
  const trace = [];
  fs.writeSync = (...args) => { trace.push("write"); return originalWrite(...args); };
  cp.spawnSync = (...args) => { const result = originalSync(...args); if (args[1]?.includes("--strict-worktree-remove")) trace.push("guard-return"); return result; };
  cp.spawn = (...args) => { if (args[1]?.includes("remove")) trace.push("remove-spawn"); return originalSpawn(...args); };
  syncBuiltinESMExports();
  try { assert.equal((await apply(f.root, f.manifest, f.options)).ok, true); }
  finally { fs.writeSync = originalWrite; cp.spawn = originalSpawn; cp.spawnSync = originalSync; syncBuiltinESMExports(); }
  const between = trace.slice(trace.indexOf("guard-return") + 1, trace.indexOf("remove-spawn"));
  assert.deepEqual(between, []);
});

test("a symbolic branch introduced at the compare-delete boundary is preserved", async t => {
  const f = await setup(t), { apply } = await import("./retirement.mjs");
  await assert.rejects(apply(f.root, f.manifest, { ...f.options, checkpoint: phase => {
    if (phase === "branch-started") fixtureGit(f.root, "symbolic-ref", `refs/heads/${f.candidate.branch}`, "refs/heads/main");
  } }));
  assert.equal(fixtureGit(f.root, "symbolic-ref", `refs/heads/${f.candidate.branch}`), "refs/heads/main");
});

test("a squash-delivered exact head retires only with its separately retained remote archive", async t => {
  const f = lifecycleFixture(t);
  writeFileSync(path.join(f.candidate.path, "feature"), "squash content\n");
  fixtureGit(f.candidate.path, "add", "feature"); fixtureGit(f.candidate.path, "commit", "-qm", "original feature head");
  f.candidate.head = fixtureGit(f.candidate.path, "rev-parse", "HEAD");
  f.source.release.head = f.candidate.head;
  fixtureGit(f.root, "merge", "--squash", f.candidate.branch); fixtureGit(f.root, "commit", "-qm", "squashed delivery");
  fixtureGit(f.root, "push", "-q", "origin", "main");
  fixtureGit(f.root, "tag", "archive/fixture", f.candidate.head); fixtureGit(f.root, "push", "-q", "origin", "refs/tags/archive/fixture");
  f.source.release.archiveRefs = ["refs/tags/archive/fixture"];
  const activity = f.github.activity.bind(f.github);
  f.github.activity = (...args) => {
    const raw = activity(...args);
    const pr = { number: 101, state: "closed", draft: false, merged: true, merged_at: "2026-01-01T00:00:00Z", head: { sha: f.candidate.head, ref: f.candidate.branch, repo: { full_name: f.github.repository } }, base: { ref: "main", repo: { full_name: f.github.repository } } };
    raw.originPullRequests = [pr]; raw.details = [pr]; return raw;
  };
  const options = { github: f.github, runtime: f.runtime, gate, authorize };
  const proposed = await plan(f.root, f.scope, options);
  assert.equal(proposed.ok, true, JSON.stringify(proposed.blockers));
  assert.equal(proposed.manifest.proofs[0].remote.redundantOnDefault, false);
  const { apply } = await import("./retirement.mjs");
  assert.equal((await apply(f.root, proposed.manifest, options)).ok, true);
  assert.equal(fixtureGit(f.root, "ls-remote", "origin", "refs/tags/archive/fixture").split(/\s/)[0], f.candidate.head);
});

test("an exact two-unit owner release supports a bounded batch without touching retained refs", async t => {
  const f = lifecycleFixture(t), second = { ...f.candidate, path: `${f.candidate.path}-two`, branch: "feat/issue-17-two" };
  fixtureGit(f.root, "worktree", "add", "--no-track", "-b", second.branch, second.path, "main");
  f.scope.candidates.push(second);
  delete f.source.release.path; delete f.source.release.branch; delete f.source.release.head;
  f.source.release.candidates = f.scope.candidates;
  const options = { github: f.github, runtime: f.runtime, gate, authorize };
  const proposed = await plan(f.root, f.scope, options);
  assert.equal(proposed.ok, true, JSON.stringify(proposed.blockers));
  const { apply } = await import("./retirement.mjs");
  const result = await apply(f.root, proposed.manifest, options);
  assert.equal(result.receipts.length, 2); assert.equal(result.registrations, 1); assert.equal(result.localBranches, 1);
});

test("actual lease loss while the production guard runs refuses before removal", async t => {
  const f = await setup(t), { apply } = await import("./retirement.mjs");
  const { default: cp } = await import("node:child_process");
  const { syncBuiltinESMExports } = await import("node:module");
  let handle;
  f.options.gate = { ...gate, acquire: options => { const result = gate.acquire(options); handle = result.handle; return result; } };
  const original = cp.spawnSync;
  cp.spawnSync = (...args) => {
    const result = original(...args);
    if (args[1]?.includes("--strict-worktree-remove") && result.status === 0) assert.equal(gate.release(handle).ok, true);
    return result;
  };
  syncBuiltinESMExports();
  try { await assert.rejects(apply(f.root, f.manifest, f.options), { code: "maintenance-lease-lost" }); }
  finally { cp.spawnSync = original; syncBuiltinESMExports(); }
  assert.equal(existsSync(f.candidate.path), true);
  assert.equal(fixtureGit(f.root, "rev-parse", f.candidate.branch), f.candidate.head);
});

test("first named source refusal survives before/after removal, in journal and result, despite release failure", async t => {
  for (const stage of ["before", "after"]) await t.test(stage, async child => {
    const f = await setup(child), { apply } = await import("./retirement.mjs");
    const { LifecycleRefusal } = await import("./git.mjs");
    const { openJournal } = await import("./journal.mjs");
    const ownership = f.github.ownership.bind(f.github);
    let failed = stage === "before";
    f.github.ownership = (...args) => { if (failed) throw new LifecycleRefusal("review-network-unavailable", "Scoped network source unavailable", "Restore exact GitHub access."); return ownership(...args); };
    f.options.gate = { ...gate, release: handle => { gate.release(handle); throw Error("secondary fixture failure"); } };
    await assert.rejects(apply(f.root, f.manifest, { ...f.options, checkpoint: phase => { if (phase === "removed") failed = true; } }), error => error.code === "review-network-unavailable" && error.nextAction === "Restore exact GitHub access." && error.blockers[0].stage === "ownership" && error.secondaryFailures[0].code === "maintenance-release-failed");
    const recorded = openJournal(f.manifest).events.find(event => event.phase === "proof-refused");
    assert.equal(recorded.blockers[0].code, "review-network-unavailable");
    assert.equal(existsSync(f.candidate.path), stage === "before");
    assert.equal(fixtureGit(f.root, "rev-parse", f.candidate.branch), f.candidate.head);
  });
});

test("an active workflow on a search-only foreign base preserves the actual unit", async t => {
  const f = await setup(t), { apply } = await import("./retirement.mjs");
  const activity = f.github.activity.bind(f.github);
  f.github.activity = (...args) => {
    const raw = activity(...args);
    raw.headSearch = { total_count: 1, incomplete_results: false, pullRequests: [{ number: 5, state: "closed", draft: false, head: { sha: f.candidate.head, ref: f.candidate.branch, repo: { full_name: f.github.repository } }, base: { ref: "main", repo: { full_name: "Other/base" } } }] };
    raw.workflows.push(...raw.workflows.map(query => ({ ...query, repository: "Other/base" })));
    raw.workflows.at(-1).total_count = 1;
    return raw;
  };
  await assert.rejects(apply(f.root, f.manifest, f.options), { code: "workflow-active" });
  assert.equal(existsSync(f.candidate.path), true);
  assert.equal(fixtureGit(f.root, "rev-parse", f.candidate.branch), f.candidate.head);
});

test("lease loss in final branch reproof preserves the exact remaining branch", async t => {
  const f = await setup(t), { apply } = await import("./retirement.mjs");
  const { default: cp } = await import("node:child_process"), { syncBuiltinESMExports } = await import("node:module");
  const original = cp.spawnSync;
  let handle, lose = false;
  f.options.gate = { ...gate, acquire: options => { const result = gate.acquire(options); handle = result.handle; return result; } };
  cp.spawnSync = (...args) => {
    const result = original(...args);
    if (lose && args[1]?.includes("cat-file")) { lose = false; assert.equal(gate.release(handle).ok, true); }
    return result;
  };
  syncBuiltinESMExports();
  try { await assert.rejects(apply(f.root, f.manifest, { ...f.options, checkpoint: phase => { if (phase === "branch-started") lose = true; } }), { code: "maintenance-lease-lost" }); }
  finally { cp.spawnSync = original; syncBuiltinESMExports(); }
  assert.equal(fixtureGit(f.root, "rev-parse", f.candidate.branch), f.candidate.head);
});

test("a live non-forced Git removal interrupted with partial files preserves all later transactions", async t => {
  const f = lifecycleFixture(t), { apply } = await import("./retirement.mjs");
  // Enough tracked files to keep the actual child alive until the parent sees
  // its spawn event. No ignored/untracked payload or guard bypass is used.
  mkdirSync(path.join(f.candidate.path, "tracked"));
  for (let i = 0; i < 5000; i++) writeFileSync(path.join(f.candidate.path, "tracked", String(i)), "retained\n");
  fixtureGit(f.candidate.path, "add", "tracked"); fixtureGit(f.candidate.path, "commit", "-qm", "retained removal fixture");
  f.candidate.head = fixtureGit(f.candidate.path, "rev-parse", "HEAD"); f.source.release.head = f.candidate.head;
  fixtureGit(f.root, "merge", "--ff-only", f.candidate.branch); fixtureGit(f.root, "push", "-q", "origin", "main");
  const options = { github: f.github, runtime: f.runtime, gate, authorize };
  const proposal = (await plan(f.root, f.scope, options)).manifest;
  const { default: cp } = await import("node:child_process"), { syncBuiltinESMExports } = await import("node:module");
  const original = cp.spawn;
  let interrupted = false, interventionError;
  cp.spawn = (...args) => {
    const child = original(...args);
    if (args[1]?.includes("remove")) child.once("spawn", () => {
      try {
        assert.equal(child.kill("SIGSTOP"), true);
        // Observe an actual stopped process before injecting a partial unlink.
        let stopped = false;
        for (let i = 0; i < 20; i++) {
          const state = cp.spawnSync("ps", ["-o", "stat=", "-p", String(child.pid)], { encoding: "utf8" });
          if (state.status === 0 && /T/.test(state.stdout)) { stopped = true; break; }
        }
        assert.equal(stopped, true);
        unlinkSync(path.join(f.candidate.path, "tracked", "0"));
        interrupted = true;
        child.kill("SIGTERM"); child.kill("SIGCONT");
      } catch (error) { interventionError = error; child.kill("SIGKILL"); }
    });
    return child;
  };
  syncBuiltinESMExports();
  try { await assert.rejects(apply(f.root, proposal, options), { code: "worktree-removal-failed" }); }
  finally { cp.spawn = original; syncBuiltinESMExports(); }
  if (interventionError) throw interventionError;
  assert.equal(interrupted, true);
  assert.equal(existsSync(path.join(f.candidate.path, "tracked", "0")), false);
  assert.equal(existsSync(path.join(f.candidate.path, "tracked", "4999")), true);
  assert.equal(fixtureGit(f.root, "rev-parse", f.candidate.branch), f.candidate.head);
  await assert.rejects(apply(f.root, proposal, options));
  assert.equal(fixtureGit(f.root, "rev-parse", f.candidate.branch), f.candidate.head);
});
