import assert from "node:assert/strict";
import { test } from "node:test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync, writeFileSync, readFileSync, utimesSync, mkdirSync } from "node:fs";
import { setTimeout } from "node:timers/promises";
import { tmpdir } from "node:os";
import path from "node:path";

const env = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null" };
function git(root, ...args) {
  return execFileSync("git", ["-C", root, ...args], { env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}
function fixture(t) {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), "lifecycle-proof-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  git(root, "init", "-q", "-b", "main");
  git(root, "config", "user.name", "Recovery Fixture");
  git(root, "config", "user.email", "fixture@example.invalid");
  git(root, "config", "commit.gpgsign", "false");
  writeFileSync(path.join(root, "source"), "keep\n");
  writeFileSync(path.join(root, ".gitignore"), ".worktrees/\nignored\n");
  git(root, "add", "."); git(root, "commit", "-qm", "seed");
  const target = path.join(root, ".worktrees", "unit");
  git(root, "worktree", "add", "--no-track", "-b", "feat/issue-17", target, "main");
  return { root, target, branch: "feat/issue-17", head: git(root, "rev-parse", "HEAD") };
}

test("local proof collects both sides of every recovery update, including abandoned oldest history", async (t) => {
  const f = fixture(t);
  writeFileSync(path.join(f.target, "forgotten"), "unique recovery\n");
  git(f.target, "add", "forgotten"); git(f.target, "commit", "-qm", "recover me");
  const forgotten = git(f.target, "rev-parse", "HEAD");
  git(f.target, "reset", "--hard", f.head);
  const { collectLocalEvidence } = await import("./local-proof.mjs");
  const proof = collectLocalEvidence(f.root, f);
  assert.ok(proof.recoveryOids.includes(forgotten));
  assert.ok(proof.recoveryOids.includes(f.head));
  assert.equal(proof.head, f.head);
  assert.equal(proof.path, f.target);
  assert.equal(proof.authorizesDeletion, false);
  assert.equal(readFileSync(path.join(f.target, "source"), "utf8"), "keep\n");
});

test("local proof refuses hidden work, ignored evidence, operation state, locks and head drift", async (t) => {
  const { collectLocalEvidence } = await import("./local-proof.mjs");
  for (const state of ["tracked", "untracked", "ignored", "skip", "assume", "operation", "unknown-admin", "lock", "head"]) {
    await t.test(state, child => {
      const f = fixture(child);
      if (state === "tracked") writeFileSync(path.join(f.target, "source"), "changed\n");
      if (state === "untracked") writeFileSync(path.join(f.target, "evidence"), "keep\n");
      if (state === "ignored") writeFileSync(path.join(f.target, "ignored"), "keep ignored evidence\n");
      if (state === "skip") git(f.target, "update-index", "--skip-worktree", "source");
      if (state === "assume") git(f.target, "update-index", "--assume-unchanged", "source");
      const admin = git(f.target, "rev-parse", "--absolute-git-dir");
      if (state === "operation") writeFileSync(path.join(admin, "MERGE_HEAD"), `${f.head}\n`);
      if (state === "unknown-admin") writeFileSync(path.join(admin, "unrecognized-recovery"), `${f.head}\n`);
      if (state === "lock") git(f.root, "worktree", "lock", f.target);
      const candidate = state === "head" ? { ...f, head: "f".repeat(40) } : f;
      assert.throws(() => collectLocalEvidence(f.root, candidate));
      assert.equal(git(f.root, "rev-parse", "feat/issue-17"), f.head);
    });
  }
});

test("raw reflog validation returns no partial proof for malformed metadata and retains old/new SHA-256 OIDs", async () => {
  const { parseReflog } = await import("./local-proof.mjs");
  const a = "a".repeat(64), b = "b".repeat(64);
  const valid = `${a} ${b} Fixture User <fixture@example.invalid> 1700000000 +0000\treset\n`;
  assert.deepEqual(parseReflog(valid, 64), [a, b]);
  for (const bad of ["", valid + "malformed\n", valid.replace(" +0000", " badzone"), valid.replace("\treset", ""), valid.slice(0, -1)]) {
    assert.throws(() => parseReflog(bad, 64));
  }
  assert.deepEqual(parseReflog(`${"0".repeat(64)} ${b} Fixture User <fixture@example.invalid> 1700000000 +0000\n`, 64), [b]);
});

test("protected default and symbolic candidate refs never pass local proof", async (t) => {
  const f = fixture(t);
  const { collectLocalEvidence } = await import("./local-proof.mjs");
  assert.throws(() => collectLocalEvidence(f.root, { ...f, target: f.root, branch: "main" }));
  git(f.root, "symbolic-ref", "refs/heads/feat/symbolic", "refs/heads/feat/issue-17");
  assert.throws(() => collectLocalEvidence(f.root, { ...f, branch: "feat/symbolic" }));
});

test("stat-trust configuration cannot hide equal-size tracked edits with restored mtime", async (t) => {
  const f = fixture(t);
  git(f.target, "config", "core.trustctime", "false");
  git(f.target, "config", "core.checkStat", "minimal");
  const file = path.join(f.target, "source");
  const old = new Date(Date.now() - 60 * 60_000);
  utimesSync(file, old, old);
  git(f.target, "update-index", "--refresh");
  await setTimeout(1200);
  writeFileSync(file, "lost\n");
  utimesSync(file, old, old);
  assert.equal(git(f.target, "status", "--porcelain"), "", "fixture must reproduce the hidden-edit configuration");
  const { collectLocalEvidence } = await import("./local-proof.mjs");
  assert.throws(() => collectLocalEvidence(f.root, f), /state|tracked/i);
  assert.equal(readFileSync(file, "utf8"), "lost\n");
});

test("real submodule evidence preserves dirty and uninitialized nested work", async t => {
  const f = fixture(t), source = path.join(f.root, ".git", "fixture-submodule");
  mkdirSync(source);
  git(source, "init", "-q", "-b", "main"); git(source, "config", "user.name", "Submodule Fixture"); git(source, "config", "user.email", "fixture@example.invalid"); git(source, "config", "commit.gpgsign", "false");
  writeFileSync(path.join(source, "nested"), "keep nested\n"); git(source, "add", "."); git(source, "commit", "-qm", "nested seed");
  git(f.target, "-c", "protocol.file.allow=always", "submodule", "add", "-q", source, "nested"); git(f.target, "commit", "-qm", "tracked submodule");
  f.head = git(f.target, "rev-parse", "HEAD");
  const { collectLocalEvidence } = await import("./local-proof.mjs");
  // Git itself requires force to remove a worktree containing submodules.
  // Conservatively retain its modules admin store even when currently clean.
  assert.throws(() => collectLocalEvidence(f.root, f), { code: "admin-state-protected" });
  writeFileSync(path.join(f.target, "nested", "nested"), "must survive\n");
  assert.throws(() => collectLocalEvidence(f.root, f));
  assert.equal(readFileSync(path.join(f.target, "nested", "nested"), "utf8"), "must survive\n");
  git(path.join(f.target, "nested"), "restore", "nested");
  git(f.target, "submodule", "deinit", "-q", "nested");
  assert.throws(() => collectLocalEvidence(f.root, f));
});
