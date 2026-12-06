import assert from "node:assert/strict";
import { test } from "node:test";
import { appendFileSync, readFileSync, writeFileSync, mkdirSync, statSync, renameSync } from "node:fs";
import path from "node:path";
import { lifecycleFixture } from "./fixture-utils.mjs";

test("journal durably chains exact proposal events outside candidate paths and rejects drift", async t => {
  const f = lifecycleFixture(t);
  const { openJournal } = await import("./journal.mjs");
  const { plan } = await import("./plan.mjs");
  const proposal = (await plan(f.root, f.scope, { github: f.github, runtime: f.runtime })).manifest;
  const j = openJournal(proposal);
  j.append({ phase: "planned", digest: proposal.digest });
  j.append({ phase: "proved", index: 0, local: proposal.proofs[0].local });
  assert.equal(openJournal(proposal).events.length, 2);
  const saved = readFileSync(j.path, "utf8");
  writeFileSync(j.path, saved.replace('"index":0', '"index":1'));
  assert.throws(() => openJournal(proposal), /journal/i);
});

test("journal refuses partial records rather than assuming a completed mutation", async t => {
  const f = lifecycleFixture(t);
  const { openJournal } = await import("./journal.mjs");
  const { plan } = await import("./plan.mjs");
  const proposal = (await plan(f.root, f.scope, { github: f.github, runtime: f.runtime })).manifest;
  const j = openJournal(proposal); j.append({ phase: "planned" });
  appendFileSync(j.path, '{"event":');
  assert.throws(() => openJournal(proposal), /journal/i);
});

test("journal supports existing allocation storage without broadening its private records", async t => {
  const f = lifecycleFixture(t);
  mkdirSync(path.join(f.root, ".git/coven-lifecycle"), { mode: 0o755 });
  const { openJournal } = await import("./journal.mjs");
  const { plan } = await import("./plan.mjs");
  const proposal = (await plan(f.root, f.scope, { github: f.github, runtime: f.runtime })).manifest;
  const journal = openJournal(proposal); journal.append({ phase: "planned" });
  assert.equal(statSync(path.dirname(journal.path)).mode & 0o077, 0);
});

test("journal append refuses replaced or rewritten history before recording a mutation", async t => {
  for (const kind of ["replacement", "rewrite"]) await t.test(kind, async child => {
    const f = lifecycleFixture(child);
    const { openJournal } = await import("./journal.mjs");
    const { plan } = await import("./plan.mjs");
    const proposal = (await plan(f.root, f.scope, { github: f.github, runtime: f.runtime })).manifest;
    const journal = openJournal(proposal); journal.append({ phase: "planned" });
    if (kind === "replacement") renameSync(journal.path, `${journal.path}.previous`);
    writeFileSync(journal.path, "", { mode: 0o600 });
    assert.throws(() => journal.append({ phase: "removal-started" }), /Journal/);
  });
});
