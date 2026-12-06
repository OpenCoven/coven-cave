import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdirSync, symlinkSync } from "node:fs";
import { lifecycleFixture, fixtureGit } from "./fixture-utils.mjs";
import { collectLocalEvidence } from "./local-proof.mjs";

test("branch-only reproof requires recorded removal, exact absent path and unchanged recovery log", async t => {
  const f = lifecycleFixture(t);
  const before = collectLocalEvidence(f.root, f.candidate);
  fixtureGit(f.root, "worktree", "remove", "--", f.candidate.path);
  const { collectBranchEvidence } = await import("./branch-proof.mjs");
  const after = collectBranchEvidence(f.root, f.candidate, before);
  assert.deepEqual(after.recoveryOids, before.recoveryOids);
  assert.equal(after.head, f.candidate.head);
  mkdirSync(f.candidate.path);
  assert.throws(() => collectBranchEvidence(f.root, f.candidate, before), /path/);
});

test("branch reproof preserves a dangling recreated path or a newly checked-out branch", async t => {
  for (const kind of ["symlink", "checkout"]) await t.test(kind, async child => {
    const f = lifecycleFixture(child), before = collectLocalEvidence(f.root, f.candidate);
    fixtureGit(f.root, "worktree", "remove", "--", f.candidate.path);
    if (kind === "symlink") symlinkSync("missing", f.candidate.path);
    else fixtureGit(f.root, "worktree", "add", `${f.candidate.path}-other`, f.candidate.branch);
    const { collectBranchEvidence } = await import("./branch-proof.mjs");
    assert.throws(() => collectBranchEvidence(f.root, f.candidate, before));
  });
});
