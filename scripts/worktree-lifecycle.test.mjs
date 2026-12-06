import assert from "node:assert/strict";
import { test } from "node:test";
import { execFileSync, spawnSync, fork } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync, readFileSync, realpathSync, existsSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("./worktree-lifecycle.mjs", import.meta.url));
const env = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null" };
function git(root, ...args) {
  return execFileSync("git", ["-C", root, ...args], { env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}
function fixture(t) {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), "cave-lifecycle-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  git(root, "init", "-q", "-b", "main");
  git(root, "config", "user.name", "Lifecycle fixture");
  git(root, "config", "user.email", "fixture@example.invalid");
  git(root, "config", "commit.gpgsign", "false");
  writeFileSync(path.join(root, "README"), "retained source\n");
  git(root, "add", "README");
  git(root, "commit", "-qm", "seed");
  return root;
}
function cli(root, ...args) {
  return spawnSync(process.execPath, [script, ...args], { cwd: root, env, encoding: "utf8" });
}

// Break caught: treating the caller's linked checkout as the whole repository,
// or parsing quoted line-based porcelain and corrupting literal Git paths.
test("status from a linked checkout inventories exact shared paths and heads without mutations", (t) => {
  const root = fixture(t);
  const target = path.join(root, "work tree\n雪");
  git(root, "worktree", "add", "--no-track", "-b", "feat/unit", target, "main");
  git(root, "worktree", "lock", "--reason", "owner-held", target);
  const before = git(root, "status", "--porcelain=v2", "--untracked-files=all");
  const run = cli(target, "status", "--json");
  assert.equal(run.status, 0, run.stderr);
  const result = JSON.parse(run.stdout);
  assert.equal(result.schemaVersion, 1);
  assert.equal(result.registrations, 2);
  assert.equal(result.localBranches, 2);
  assert.equal(result.budget.limit, 28);
  assert.equal(result.budget.remaining, 26);
  assert.equal(result.worktrees.find(w => w.primary).path, root);
  const unit = result.worktrees.find(w => w.path === target);
  assert.equal(unit.head, git(root, "rev-parse", "HEAD"));
  assert.equal(unit.branch, "refs/heads/feat/unit");
  assert.equal(unit.locked, "owner-held");
  assert.equal(result.authorizesDeletion, false);
  assert.equal(git(root, "status", "--porcelain=v2", "--untracked-files=all"), before);
  assert.equal(readFileSync(path.join(target, "README"), "utf8"), "retained source\n");
});

test("status counts detached registrations toward the budget", (t) => {
  const root = fixture(t);
  git(root, "worktree", "add", "--detach", path.join(root, "detached"), "HEAD");
  const run = cli(root, "status", "--json");
  assert.equal(run.status, 0, run.stderr);
  const result = JSON.parse(run.stdout);
  assert.equal(result.registrations, 2);
  assert.equal(result.worktrees.filter(w => w.detached).length, 1);
  assert.equal(result.localBranches, 1);
});

test("offline doctor discloses unprobed planes and raw Git boundary without acquiring a gate", (t) => {
  const root = fixture(t);
  const before = git(root, "status", "--porcelain=v2", "--untracked-files=all");
  const run = cli(root, "doctor", "--offline", "--json");
  assert.equal(run.status, 0, run.stderr);
  const result = JSON.parse(run.stdout);
  assert.equal(result.automaticRetirement, false);
  assert.equal(result.planes.github.enforced, false);
  assert.equal(result.planes.coven.probed, false);
  assert.equal(result.boundary.rawGitIntercepted, false);
  assert.equal(result.authorizesDeletion, false);
  assert.equal(git(root, "status", "--porcelain=v2", "--untracked-files=all"), before);
});

test("unsupported actions and flags refuse before mutation with a structured next step", (t) => {
  const root = fixture(t);
  for (const args of [["sweep", "--json"], ["status", "--force", "--json"]]) {
    const run = cli(root, ...args);
    assert.equal(run.status, 2);
    const result = JSON.parse(run.stdout);
    assert.equal(result.ok, false);
    assert.ok(result.blockers.length > 0);
    assert.ok(result.nextAction.length > 0);
    assert.equal(git(root, "worktree", "list", "--porcelain").split("worktree ").length - 1, 1);
  }
});

test("plan/apply accept only bounded proposal files and expose no approval bypass flags", t => {
  const root = fixture(t);
  for (const action of ["plan", "apply"]) {
    const run = cli(root, action, "--json");
    assert.equal(JSON.parse(run.stdout).blockers[0].code, "proposal-file-required");
    const bypass = cli(root, action, "--yes", "--json");
    assert.equal(JSON.parse(bypass.stdout).blockers[0].code, "unsupported-option");
  }
});

function allocationFixture(t) {
  const root = fixture(t);
  writeFileSync(path.join(root, ".gitignore"), ".worktrees/\n");
  git(root, "add", ".gitignore"); git(root, "commit", "-qm", "ignore isolated units");
  const remote = path.join(root, "origin.git");
  git(root, "init", "--bare", "-q", remote);
  git(root, "remote", "add", "origin", remote);
  git(root, "push", "-q", "origin", "main");
  const events = [];
  const options = { issue: 17, owner: "maintainer", session: "session-17", branch: "feat/issue-17", path: "issue-17" };
  const issue = {
    number: 17, state: "open", comments: 0, html_url: "https://github.com/Fixture/repo/issues/17",
    body: "<!-- cave-work:v1:start -->\nlane: release\nstate: in-progress\nowner: Codex thread session-17\nunit: —\nblocked-by: —\nnext: Implement the approved outcome.\n<!-- cave-work:v1:end -->",
  };
  const github = {
    repository: "Fixture/repo",
    actor: () => ({ login: "maintainer", permission: "maintain" }),
    issue: () => ({ issue: structuredClone(issue), comments: structuredClone(events) }),
    comment: (_number, body) => {
      const event = { id: events.length + 1, body, user: { login: "maintainer" } };
      events.push(event); issue.comments = events.length;
      return structuredClone(event);
    },
  };
  return { root, options, github, issue, events };
}

test("start allocates from refreshed origin/main with no upstream and reuses only the exact owned unit", async (t) => {
  const f = allocationFixture(t);
  // A local-only main commit must not become the feature's starting point.
  writeFileSync(path.join(f.root, "local-only"), "not fetched\n");
  git(f.root, "add", "local-only"); git(f.root, "commit", "-qm", "local main only");
  const { start } = await import("./worktree-lifecycle/allocation.mjs");
  const result = await start(f.root, f.options, { github: f.github });
  assert.equal(result.ok, true);
  assert.equal(result.reused, false);
  assert.equal(result.head, git(f.root, "rev-parse", "origin/main"));
  assert.notEqual(result.head, git(f.root, "rev-parse", "main"));
  assert.equal(existsSync(path.join(result.path, "local-only")), false);
  assert.equal(spawnSync("git", ["-C", f.root, "config", "--get-regexp", "^branch\\."], { env }).status, 1);
  assert.ok(f.events.length > 0);
  const again = await start(f.root, f.options, { github: f.github });
  assert.equal(again.reused, true);
  assert.equal(git(f.root, "worktree", "list", "--porcelain").split("worktree ").length - 1, 2);
  await assert.rejects(start(f.root, { ...f.options, session: "intruder" }, { github: f.github }), /owner|session/i);
});

test("start preserves foreign refs, paths, owners and failures to read complete issue evidence", async (t) => {
  const { start } = await import("./worktree-lifecycle/allocation.mjs");
  const f = allocationFixture(t);
  f.issue.comments = 1; // Producer has not supplied the promised comment.
  await assert.rejects(start(f.root, f.options, { github: f.github }), /incomplete/i);
  f.issue.comments = 0;
  f.issue.body = f.issue.body.replace("session-17", "other-session");
  await assert.rejects(start(f.root, f.options, { github: f.github }), /owner|session/i);
  f.issue.body = f.issue.body.replace("other-session", "session-17");
  git(f.root, "branch", "feat/issue-17");
  await assert.rejects(start(f.root, f.options, { github: f.github }), /existing|unowned/i);
  assert.equal(git(f.root, "rev-parse", "feat/issue-17"), git(f.root, "rev-parse", "HEAD"));
});

test("start refuses the 29th registration without deleting or silently reusing another unit", async (t) => {
  const f = allocationFixture(t);
  for (let i = 0; i < 27; i++) git(f.root, "worktree", "add", "--detach", path.join(f.root, `old-${i}`), "HEAD");
  const { start } = await import("./worktree-lifecycle/allocation.mjs");
  await assert.rejects(start(f.root, f.options, { github: f.github }), /budget/i);
  assert.equal(existsSync(path.join(f.root, ".worktrees", "issue-17")), false);
  assert.equal(git(f.root, "worktree", "list", "--porcelain").split("worktree ").length - 1, 28);
});

test("finish requires an exact owned unit and a bounded retention reason, without authorizing deletion", async (t) => {
  const f = allocationFixture(t);
  const { start, finish } = await import("./worktree-lifecycle/allocation.mjs");
  const unit = await start(f.root, f.options, { github: f.github });
  await assert.rejects(finish(f.root, { ...f.options, disposition: "retained" }, { github: f.github }), /reason|review/i);
  const result = await finish(f.root, { ...f.options, disposition: "retained", reason: "Awaiting protected delivery", reviewDate: "2099-01-01" }, { github: f.github });
  assert.equal(result.ok, true);
  assert.equal(result.authorizesDeletion, false);
  assert.equal(result.disposition, "retained");
  assert.equal(existsSync(unit.path), true);
  assert.equal(git(f.root, "rev-parse", "feat/issue-17"), unit.head);
});

test("allocation accepts only a current exact-unit maintainer exception at the budget", async (t) => {
  const f = allocationFixture(t);
  for (let i = 0; i < 27; i++) git(f.root, "worktree", "add", "--detach", path.join(f.root, `old-${i}`), "HEAD");
  const { start } = await import("./worktree-lifecycle/allocation.mjs");
  const exception = { repository: "Fixture/repo", issue: 17, owner: "maintainer", session: "session-17", branch: "feat/issue-17", path: path.join(f.root, ".worktrees", "issue-17"), reason: "Bounded enforcement implementation", expiresAt: "2099-01-01T00:00:00Z" };
  f.events.push({ id: 7, user: { login: "maintainer" }, body: `<!-- cave-lifecycle-exception:v1 -->\n\n${JSON.stringify({ ...exception, session: "foreign" })}` });
  f.issue.comments = 1;
  await assert.rejects(start(f.root, { ...f.options, exception: 7 }, { github: f.github }), /exception|budget/i);
  f.events[0].body = `<!-- cave-lifecycle-exception:v1 -->\n\n${JSON.stringify({ ...exception, expiresAt: "2000-01-01T00:00:00Z" })}`;
  await assert.rejects(start(f.root, { ...f.options, exception: 7 }, { github: f.github }), /exception|budget/i);
  f.events[0].body = `<!-- cave-lifecycle-exception:v1 -->\n\n${JSON.stringify(exception)}`;
  const result = await start(f.root, { ...f.options, exception: 7 }, { github: f.github });
  assert.equal(result.ok, true);
  assert.equal(git(f.root, "worktree", "list", "--porcelain").split("worktree ").length - 1, 29);
});

test("two supported starts cannot both consume the last registered-worktree slot", async (t) => {
  const f = allocationFixture(t);
  for (let i = 0; i < 26; i++) git(f.root, "worktree", "add", "--detach", path.join(f.root, `old-${i}`), "HEAD");
  const { start } = await import("./worktree-lifecycle/allocation.mjs");
  const results = await Promise.allSettled([
    start(f.root, f.options, { github: f.github }),
    start(f.root, { ...f.options, branch: "feat/issue-17-other", path: "issue-17-other" }, { github: f.github }),
  ]);
  assert.equal(results.filter(r => r.status === "fulfilled").length, 1);
  assert.equal(results.filter(r => r.status === "rejected").length, 1);
  assert.equal(git(f.root, "worktree", "list", "--porcelain").split("worktree ").length - 1, 28);
});

test("two independent processes cannot allocate beyond the final worktree slot", async t => {
  const f = allocationFixture(t);
  for (let i = 0; i < 26; i++) git(f.root, "worktree", "add", "--detach", path.join(f.root, `old-${i}`), "HEAD");
  const worker = path.join(f.root, ".git", "allocation-fixture-worker.mjs");
  writeFileSync(worker, `import { start } from ${JSON.stringify(new URL("./worktree-lifecycle/allocation.mjs", import.meta.url).href)};
const root=process.argv[2], number=Number(process.argv[3]), comments=[];
const options={issue:number,owner:"maintainer",session:"session-"+number,branch:"feat/issue-"+number,path:"issue-"+number};
const github={repository:"Fixture/repo",actor:()=>({login:"maintainer",permission:"maintain"}),issue:()=>({issue:{number,state:"open",html_url:"https://github.com/Fixture/repo/issues/"+number,comments:comments.length,body:"<!-- cave-work:v1:start -->\\nowner: maintainer / session-"+number+"\\nstate: ready\\nblocked-by: —\\nunit: —\\n<!-- cave-work:v1:end -->"},comments}),comment:(_,body)=>{const value={id:comments.length+1,user:{login:"maintainer"},body};comments.push(value);return value;}};
process.once("message",async()=>{try{const result=await start(root,options,{github});process.send({ok:result.ok});}catch(error){process.send({ok:false,code:error.code});}finally{process.disconnect();}});
process.send({ready:true});
`);
  const children = [17, 18].map(number => fork(worker, [f.root, String(number)], { env, stdio: ["ignore", "ignore", "pipe", "ipc"] }));
  t.after(() => children.forEach(child => child.kill()));
  const results = await Promise.all(children.map(child => new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("message", message => {
      assert.equal(message.ready, true);
      child.once("message", resolve);
      // Both processes are live before either begins the fenced allocation.
      if (children.every(item => item.fixtureReady)) children.forEach(item => item.send("go"));
      else { child.fixtureReady = true; if (children.every(item => item.fixtureReady)) children.forEach(item => item.send("go")); }
    });
  })));
  assert.equal(results.filter(result => result.ok).length, 1, JSON.stringify(results));
  assert.equal(git(f.root, "worktree", "list", "--porcelain").split("worktree ").length - 1, 28);
});

test("start cannot allocate a second unit for the same issue session or trust a replaced issue scope", async (t) => {
  const f = allocationFixture(t);
  const { start } = await import("./worktree-lifecycle/allocation.mjs");
  const first = await start(f.root, f.options, { github: f.github });
  await assert.rejects(start(f.root, { ...f.options, branch: "feat/issue-17-other", path: "issue-17-other" }, { github: f.github }), /existing|reuse|scope/i);
  assert.equal(existsSync(first.path), true);
  f.issue.body = f.issue.body.replace("unit: —", "unit: fix/foreign-unit");
  await assert.rejects(start(f.root, f.options, { github: f.github }), /unit|scope/i);
});

test("failed creation retains a reservation with partial-state evidence rather than reporting success", async (t) => {
  const f = allocationFixture(t);
  const { start } = await import("./worktree-lifecycle/allocation.mjs");
  const original = f.github.comment;
  f.github.comment = (...args) => {
    const comment = original(...args);
    // External creation between intent and Git mutation: retain the foreign file.
    mkdirSync(path.join(f.root, ".worktrees", "issue-17"), { recursive: true });
    writeFileSync(path.join(f.root, ".worktrees", "issue-17", "foreign"), "preserve me");
    return comment;
  };
  await assert.rejects(start(f.root, f.options, { github: f.github }), error => {
    assert.ok(error.partialState);
    assert.equal(error.partialState.phase, "reserved");
    return true;
  });
  assert.equal(readFileSync(path.join(f.root, ".worktrees", "issue-17", "foreign"), "utf8"), "preserve me");
  await assert.rejects(start(f.root, f.options, { github: f.github }), /existing|incomplete/i);
});

test("CLI start validates typed options and never treats a JSON or force flag as authority", (t) => {
  const root = fixture(t);
  for (const [index, args] of [
    ["start", "--issue", "not-a-number", "--owner", "maintainer", "--session", "session-17", "--branch", "feat/issue-17", "--path", "issue-17", "--json"],
    ["start", "--issue", "17", "--force", "--json"],
    ["finish", "--issue", "17", "--approve", "true", "--json"],
  ].entries()) {
    const run = cli(root, ...args);
    assert.equal(run.status, 2);
    const result = JSON.parse(run.stdout);
    assert.equal(result.blockers[0].code, index === 0 ? "invalid-unit-options" : "unsupported-option");
    assert.equal(result.authorizesDeletion, false);
    assert.equal(git(root, "branch", "--format=%(refname:short)"), "main");
  }
});

test("CLI refuses Git repository redirection before reading a different checkout", (t) => {
  const intended = fixture(t);
  const foreign = fixture(t);
  const run = spawnSync(process.execPath, [script, "status", "--json"], { cwd: intended, env: { ...env, GIT_DIR: path.join(foreign, ".git") }, encoding: "utf8" });
  assert.equal(run.status, 2);
  const result = JSON.parse(run.stdout);
  assert.equal(result.blockers[0].code, "unsafe-git-environment");
  assert.equal(result.repository, undefined);
});

test("allocation preserves the first refusal when lease release also fails", async (t) => {
  const f = allocationFixture(t);
  const { start } = await import("./worktree-lifecycle/allocation.mjs");
  const local = await import("./local-maintenance-gate.mjs");
  const gate = { ...local, releaseMaintenanceGate(handle) { local.releaseMaintenanceGate(handle); return { ok: false, reason: "second failure" }; } };
  git(f.root, "branch", f.options.branch);
  await assert.rejects(start(f.root, f.options, { github: f.github, gate }), error => {
    assert.equal(error.code, "existing-unit-unowned");
    assert.equal(error.secondaryFailures[0].code, "allocation-lease-release-failed");
    return true;
  });
  assert.equal(git(f.root, "rev-parse", f.options.branch), git(f.root, "rev-parse", "HEAD"));
});

test("finish can retain its exact owned unit after review, blocking or issue closure", async (t) => {
  const { start, finish } = await import("./worktree-lifecycle/allocation.mjs");
  for (const dispositionState of ["in-review", "blocked", "closed"]) {
    await t.test(dispositionState, async child => {
      const f = allocationFixture(child);
      const unit = await start(f.root, f.options, { github: f.github });
      f.issue.body = f.issue.body.replace("unit: —", "unit: feat/issue-17 @ .worktrees/issue-17 · PR #123");
      if (dispositionState === "closed") f.issue.state = "closed";
      else f.issue.body = f.issue.body.replace("state: in-progress", `state: ${dispositionState}`);
      if (dispositionState === "blocked") f.issue.body = f.issue.body.replace("blocked-by: —", "blocked-by: #18");
      const result = await finish(f.root, { ...f.options, disposition: "retained", reason: "Current delivery disposition retained", reviewDate: "2099-01-01" }, { github: f.github });
      assert.equal(result.disposition, "retained");
      assert.equal(result.authorizesDeletion, false);
      assert.equal(existsSync(unit.path), true);
      await assert.rejects(start(f.root, f.options, { github: f.github }));
    });
  }
});

test("finish readiness after closed in-review delivery requires the exact merged head and grants no cleanup authority", async (t) => {
  const { start, finish } = await import("./worktree-lifecycle/allocation.mjs");
  const f = allocationFixture(t);
  const unit = await start(f.root, f.options, { github: f.github });
  f.issue.state = "closed";
  f.issue.body = "Historical note:\nunit: feat/issue-17 @ .worktrees/issue-17 · PR #999\n\n" + f.issue.body.replace("state: in-progress", "state: in-review").replace("unit: —", "unit: feat/issue-17 @ .worktrees/issue-17 · PR #123");
  const pr = { number: 123, state: "closed", merged: false, draft: false, merged_at: "2026-01-01T00:00:00Z", head: { sha: unit.head }, base: { ref: "main", repo: { full_name: "Fixture/repo" } } };
  f.github.pullRequest = number => { assert.equal(number, 123); return structuredClone(pr); };
  const options = { ...f.options, disposition: "ready", reason: "Protected merge verified; plan local retirement", reviewDate: "2099-01-01" };
  await assert.rejects(finish(f.root, options, { github: f.github }), /delivery|merged/i);
  pr.merged = true; pr.head.sha = "f".repeat(40);
  await assert.rejects(finish(f.root, options, { github: f.github }), /delivery|head/i);
  pr.head.sha = unit.head;
  const result = await finish(f.root, options, { github: f.github });
  assert.equal(result.disposition, "ready");
  assert.equal(result.authorizesDeletion, false);
  assert.equal(result.delivery.pullRequest, 123);
  assert.equal(existsSync(unit.path), true);
});

test("start reuses an explicitly issue-owned legacy unit without manufacturing old lifecycle metadata", async (t) => {
  const f = allocationFixture(t);
  const target = path.join(f.root, ".worktrees", f.options.path);
  git(f.root, "worktree", "add", "--no-track", "-b", f.options.branch, target, "origin/main");
  f.issue.body = f.issue.body.replace("unit: —", `unit: ${f.options.branch} @ .worktrees/${f.options.path}`);
  writeFileSync(path.join(target, "in-progress"), "owned edit\n");
  const { start } = await import("./worktree-lifecycle/allocation.mjs");
  const result = await start(f.root, f.options, { github: f.github });
  assert.equal(result.reused, true);
  assert.equal(result.adopted, true);
  assert.equal(readFileSync(path.join(target, "in-progress"), "utf8"), "owned edit\n");
  assert.equal(spawnSync("git", ["-C", f.root, "config", "--get-regexp", "^metadata\\.coven\\.worktree"], { env }).status, 1);
  assert.equal(git(f.root, "worktree", "list", "--porcelain").split("worktree ").length - 1, 2);
});

test("historical unit lines outside the canonical block cannot authorize legacy adoption", async (t) => {
  const f = allocationFixture(t);
  const target = path.join(f.root, ".worktrees", f.options.path);
  git(f.root, "worktree", "add", "--no-track", "-b", f.options.branch, target, "origin/main");
  f.issue.body = `Historical unit: retained before this run\nunit: ${f.options.branch} @ .worktrees/${f.options.path}\n\n${f.issue.body}`;
  const { start } = await import("./worktree-lifecycle/allocation.mjs");
  await assert.rejects(start(f.root, f.options, { github: f.github }), /existing|unowned/i);
  assert.equal(f.events.length, 0);
  assert.equal(existsSync(target), true);
});

test("ambiguous canonical blocks or duplicate owner/unit fields refuse before allocation", async (t) => {
  const { start } = await import("./worktree-lifecycle/allocation.mjs");
  for (const mutation of [body => `${body}\n\n${body}`, body => body.replace("unit: —", "unit: —\nunit: foreign"), body => body.replace("owner: Codex thread session-17", "owner: Codex thread session-17\nowner: other-session")]) {
    const f = allocationFixture(t);
    f.issue.body = mutation(f.issue.body);
    await assert.rejects(start(f.root, f.options, { github: f.github }), /ambiguous|duplicate/i);
    assert.equal(f.events.length, 0);
  }
});
