// Project sources: validation, the Full-access gate and the prompt block are
// pure; the store is exercised against an isolated directory.
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { requiredAccessLevel } from "./project-access-levels.ts";
import {
  PROJECT_SOURCE_LIMITS,
  buildPromptWithProjectSources,
  canUseProjectSources,
  isValidProjectIdForSources,
  normalizeProjectSourcesFile,
  normalizeSourceUrl,
  validateProjectSourceDraft,
  type ProjectSource,
} from "./project-sources.ts";

// --- The gate: Full (write) access only --------------------------------------

assert.equal(canUseProjectSources("write"), true, "Full access unlocks project sources");
assert.equal(canUseProjectSources("read"), false, "Read access never unlocks project sources");
assert.equal(canUseProjectSources(null), false, "no grant never unlocks project sources");
assert.equal(canUseProjectSources(undefined), false);
assert.equal(requiredAccessLevel("project-sources"), "write", "the audited API surface demands write");

// --- Validation ---------------------------------------------------------------

assert.equal(normalizeSourceUrl("https://example.com/guide"), "https://example.com/guide");
assert.equal(normalizeSourceUrl("javascript:alert(1)"), null, "only http(s) links are kept");
assert.equal(normalizeSourceUrl("file:///etc/passwd"), null);
assert.equal(normalizeSourceUrl("https://user:secret@example.com"), null, "credentials in links are refused");
assert.equal(normalizeSourceUrl("not a url"), null);

assert.equal(isValidProjectIdForSources("Ab3_-x"), true);
assert.equal(isValidProjectIdForSources("../escape"), false, "project ids can't traverse paths");
assert.equal(isValidProjectIdForSources("a/b"), false);
assert.equal(isValidProjectIdForSources(""), false);

{
  const note = validateProjectSourceDraft({ kind: "note", title: "  Style  ", body: " Use tabs. " });
  assert.equal(note.ok, true);
  if (note.ok) {
    assert.deepEqual(note.draft, { kind: "note", title: "Style", body: "Use tabs.", enabled: true });
  }
  const emptyNote = validateProjectSourceDraft({ kind: "note", title: "Style", body: "" });
  assert.equal(emptyNote.ok, false, "a note needs text");
  if (!emptyNote.ok) assert.equal(emptyNote.field, "body");

  const link = validateProjectSourceDraft({ kind: "link", title: "Docs", url: "https://docs.example.com" });
  assert.equal(link.ok, true, "a link's text is optional");
  const badLink = validateProjectSourceDraft({ kind: "link", title: "Docs", url: "ftp://x" });
  assert.equal(badLink.ok, false);
  if (!badLink.ok) assert.equal(badLink.field, "url");

  const noTitle = validateProjectSourceDraft({ kind: "note", title: " ", body: "x" });
  assert.equal(noTitle.ok, false);
  if (!noTitle.ok) assert.equal(noTitle.field, "title");

  const huge = validateProjectSourceDraft({ kind: "note", title: "x", body: "y".repeat(PROJECT_SOURCE_LIMITS.body + 1) });
  assert.equal(huge.ok, false, "bodies are bounded");

  const badKind = validateProjectSourceDraft({ kind: "file", title: "x", body: "y" });
  assert.equal(badKind.ok, false);
}

// Stored files are re-validated on read: a malformed record is dropped, not trusted.
{
  const file = normalizeProjectSourcesFile({
    sources: [
      { id: "ok-1", kind: "note", title: "Good", body: "text", enabled: true, addedBy: { kind: "familiar", familiarId: "nova" }, createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z" },
      { id: "../bad", kind: "note", title: "Bad id", body: "text" },
      { id: "bad-url", kind: "link", title: "Bad", url: "javascript:x" },
      "junk",
    ],
  });
  assert.deepEqual(file.sources.map((source) => source.id), ["ok-1"]);
  assert.deepEqual(file.sources[0].addedBy, { kind: "familiar", familiarId: "nova" });
}

// --- Prompt block ---------------------------------------------------------------

const sample = (overrides: Partial<ProjectSource>): ProjectSource => ({
  id: "s1",
  kind: "note",
  title: "Release checklist",
  body: "Bump the version first.",
  enabled: true,
  addedBy: { kind: "human" },
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
  ...overrides,
});

{
  const sources = [
    sample({}),
    sample({ id: "s2", kind: "link", title: "API guide", url: "https://example.com/api", body: "" }),
    sample({ id: "s3", title: "Hidden", body: "secret", enabled: false }),
  ];
  const full = buildPromptWithProjectSources("Fix the bug", { projectName: "Cave", access: "write", sources });
  assert.match(full, /^<PROJECT_SOURCES>/, "the block leads the prompt");
  assert.match(full, /Release checklist[\s\S]*Bump the version first\./);
  assert.match(full, /Link: https:\/\/example\.com\/api/);
  assert.doesNotMatch(full, /secret/, "turned-off sources never reach a familiar");
  assert.match(full, /Fix the bug$/);

  assert.equal(
    buildPromptWithProjectSources("Fix the bug", { projectName: "Cave", access: "read", sources }),
    "Fix the bug",
    "a Read familiar gets the prompt untouched",
  );
  assert.equal(
    buildPromptWithProjectSources("Fix the bug", { projectName: "Cave", access: undefined, sources }),
    "Fix the bug",
    "an ungranted familiar gets the prompt untouched",
  );
  assert.equal(
    buildPromptWithProjectSources("Fix the bug", { projectName: "Cave", access: "write", sources: [] }),
    "Fix the bug",
  );

  const clipped = buildPromptWithProjectSources("go", {
    projectName: "Cave",
    access: "write",
    sources: [sample({ body: "z".repeat(5_000) })],
    budget: 1_000,
  });
  assert.match(clipped, /more characters omitted/, "long sources are clipped to the budget");
  assert.ok(clipped.length < 2_000);
}

// --- Store ------------------------------------------------------------------------

const dir = await mkdtemp(path.join(tmpdir(), "project-sources-"));
const previous = process.env.COVEN_PROJECT_SOURCES_DIR;
process.env.COVEN_PROJECT_SOURCES_DIR = dir;
try {
  const store = await import("./server/project-sources-store.ts");
  assert.deepEqual(await store.listProjectSources("proj1"), [], "a project with no file has no sources");

  const added = await store.addProjectSource("proj1", { kind: "note", title: "Glossary", body: "AFS: agent file system" }, { kind: "familiar", familiarId: "nova" });
  assert.equal(added.ok, true);
  const id = added.source!.id;
  assert.deepEqual(added.source!.addedBy, { kind: "familiar", familiarId: "nova" });

  const refused = await store.addProjectSource("proj1", { kind: "link", title: "x", url: "nope" }, { kind: "human" });
  assert.equal(refused.ok, false, "invalid drafts are not written");
  assert.equal((await store.listProjectSources("proj1")).length, 1);

  const updated = await store.updateProjectSource("proj1", id, { kind: "link", url: "https://example.com", enabled: false });
  assert.equal(updated.ok, true);
  assert.equal(updated.source!.url, "https://example.com/");
  assert.equal(updated.source!.enabled, false);
  assert.equal(updated.source!.title, "Glossary", "fields left out keep their values");

  const backToNote = await store.updateProjectSource("proj1", id, { kind: "note" });
  assert.equal(backToNote.ok, true);
  assert.equal("url" in backToNote.source!, false, "a note carries no link");

  await assert.rejects(store.updateProjectSource("proj1", "missing", { title: "x" }), /source not found/);

  const onDisk = JSON.parse(await readFile(path.join(dir, "proj1.json"), "utf8"));
  assert.equal(onDisk.version, 1);
  assert.equal(onDisk.sources.length, 1);

  assert.equal(await store.removeProjectSource("proj1", id), true);
  assert.equal(await store.removeProjectSource("proj1", id), false);

  await store.addProjectSource("proj2", { kind: "note", title: "x", body: "y" }, { kind: "human" });
  await store.removeAllProjectSources("proj2");
  assert.deepEqual(await store.listProjectSources("proj2"), [], "removing a project drops its sources");

  await assert.rejects(
    store.addProjectSource("../escape", { kind: "note", title: "x", body: "y" }, { kind: "human" }),
    /invalid project id/,
    "the store never builds a path from an unsafe project id",
  );
} finally {
  if (previous === undefined) delete process.env.COVEN_PROJECT_SOURCES_DIR;
  else process.env.COVEN_PROJECT_SOURCES_DIR = previous;
  await rm(dir, { recursive: true, force: true });
}

console.log("project-sources.test.ts: ok");
