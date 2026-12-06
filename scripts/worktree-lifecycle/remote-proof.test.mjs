import assert from "node:assert/strict";
import { test } from "node:test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, realpathSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

function git(root, ...args) {
  return execFileSync("git", ["-C", root, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null" } }).trim();
}
function fixture(t) {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), "lifecycle-remote-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  git(root, "init", "-q", "-b", "main");
  git(root, "config", "user.name", "Retention Fixture"); git(root, "config", "user.email", "fixture@example.invalid"); git(root, "config", "commit.gpgsign", "false");
  writeFileSync(path.join(root, "source"), "retained\n"); git(root, "add", "source"); git(root, "commit", "-qm", "seed");
  const remote = path.join(root, "origin.git");
  git(root, "init", "--bare", "-q", remote); git(remote, "symbolic-ref", "HEAD", "refs/heads/main");
  git(root, "remote", "add", "origin", remote); git(root, "push", "-q", "origin", "main");
  return { root, remote, head: git(root, "rev-parse", "HEAD"), branch: "feat/issue-17" };
}

test("remote proof refreshes the advertised default and proves every recovery root", async (t) => {
  const f = fixture(t);
  git(f.root, "branch", f.branch);
  const { collectRemoteEvidence } = await import("./remote-proof.mjs");
  const proof = collectRemoteEvidence(f.root, { ...f, recoveryOids: [f.head] });
  assert.equal(proof.defaultRef, "refs/heads/main");
  assert.equal(proof.baseOid, f.head);
  assert.equal(proof.remoteCandidateOid, null);
  assert.deepEqual(proof.recoveryOids, [f.head]);
  assert.equal(proof.authorizesDeletion, false);
});

test("a locally present unadvertised archive never proves remote retention", async (t) => {
  const f = fixture(t);
  writeFileSync(path.join(f.root, "unique"), "recover\n"); git(f.root, "add", "unique"); git(f.root, "commit", "-qm", "unique");
  const unique = git(f.root, "rev-parse", "HEAD"); git(f.root, "branch", f.branch);
  git(f.root, "tag", "archive/local", unique);
  const { collectRemoteEvidence } = await import("./remote-proof.mjs");
  assert.throws(() => collectRemoteEvidence(f.root, { ...f, head: unique, recoveryOids: [f.head, unique] }));
  assert.throws(() => collectRemoteEvidence(f.root, { ...f, head: unique, recoveryOids: [f.head, unique] }, { archiveRefs: ["refs/tags/archive/local"] }));
  git(f.root, "push", "-q", "origin", "refs/tags/archive/local");
  const proof = collectRemoteEvidence(f.root, { ...f, head: unique, recoveryOids: [f.head, unique] }, { archiveRefs: ["refs/tags/archive/local"] });
  assert.deepEqual(proof.recoveryOids, [f.head, unique].sort());
  assert.equal(proof.sources.find(s => s.ref === "refs/tags/archive/local").commit, unique);
});

test("remote proof rejects a protected remote default, differing push URL and unique remote candidate tip", async (t) => {
  const { collectRemoteEvidence } = await import("./remote-proof.mjs");
  const f = fixture(t);
  git(f.root, "branch", f.branch);
  git(f.root, "push", "-q", "origin", `${f.branch}:refs/heads/other-default`);
  git(f.remote, "symbolic-ref", "HEAD", "refs/heads/other-default");
  assert.throws(() => collectRemoteEvidence(f.root, { ...f, branch: "other-default", recoveryOids: [f.head] }));
  git(f.remote, "symbolic-ref", "HEAD", "refs/heads/main");
  git(f.root, "config", "remote.origin.pushurl", "https://github.com/foreign/repo.git");
  assert.throws(() => collectRemoteEvidence(f.root, { ...f, recoveryOids: [f.head] }));
  git(f.root, "config", "--unset", "remote.origin.pushurl");
  writeFileSync(path.join(f.root, "unique"), "remote unique\n"); git(f.root, "add", "unique"); git(f.root, "commit", "-qm", "remote-only tip");
  git(f.root, "push", "-q", "origin", `HEAD:refs/heads/${f.branch}`);
  assert.throws(() => collectRemoteEvidence(f.root, { ...f, recoveryOids: [f.head] }));
});
