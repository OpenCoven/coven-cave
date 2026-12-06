import assert from "node:assert/strict";
import { test } from "node:test";

const scope = {
  repository: "Fixture/repo", commonDir: "/fixture/.git", issue: 17, owner: "maintainer", session: "session-17",
  candidates: [{ path: "/fixture/.worktrees/issue-17", branch: "feat/issue-17", head: "a".repeat(40) }],
};
const now = Date.parse("2026-11-16T12:00:00Z");

test("manifest binds exact repository, owner, session, candidates and evidence without granting authority", async () => {
  const { makeManifest, verifyManifest } = await import("./manifest.mjs");
  const manifest = makeManifest(scope, [{ local: { recoveryOids: ["a".repeat(40)] }, blockers: [] }], { now });
  assert.equal(manifest.authorizesDeletion, false);
  assert.equal(manifest.profile, "manual-local-only");
  assert.equal(Object.isFrozen(manifest.candidates[0]), true);
  assert.match(manifest.digest, /^[a-f0-9]{64}$/);
  assert.equal(verifyManifest(JSON.parse(JSON.stringify(manifest)), { now: now + 1000, repository: "Fixture/repo", commonDir: "/fixture/.git" }).digest, manifest.digest);
  for (const key of ["owner", "session", "repository", "commonDir"]) {
    const copy = JSON.parse(JSON.stringify(manifest)); copy[key] = "changed";
    assert.throws(() => verifyManifest(copy, { now }));
  }
  const changed = JSON.parse(JSON.stringify(manifest)); changed.candidates[0].head = "b".repeat(40);
  assert.throws(() => verifyManifest(changed, { now }));
});

test("expired, future-dated, duplicated, oversized and incomplete manifests refuse", async () => {
  const { makeManifest, verifyManifest } = await import("./manifest.mjs");
  const manifest = makeManifest(scope, [{ blockers: [] }], { now });
  assert.throws(() => verifyManifest(manifest, { now: now + 16 * 60_000 }));
  assert.throws(() => verifyManifest(manifest, { now: now - 1 }));
  assert.throws(() => makeManifest({ ...scope, candidates: [...scope.candidates, ...scope.candidates] }, [{}, {}], { now }));
  assert.throws(() => makeManifest(scope, [], { now }));
  assert.throws(() => makeManifest(scope, [{}], { now, ttlMs: 25 * 60 * 60_000 }));
  assert.throws(() => verifyManifest(manifest, { now, repository: "Foreign/repo", commonDir: "/fixture/.git" }));
  assert.throws(() => makeManifest({ ...scope, candidates: [{ ...scope.candidates[0], path: "/fixture/../foreign" }] }, [{}], { now }));
});
