import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import type { ResourceManifestV1 } from "../research-resource-contracts.ts";
import { createResearchResourceStore, ResearchResourceStoreError, type ResearchResourceStore } from "./research-resource-store.ts";

const manifest = (id: string, patch: Partial<ResourceManifestV1> = {}): ResourceManifestV1 => ({
  version: 1,
  id,
  revision: 1,
  kind: "saved-resource",
  canonicalIdentity: `https://example.com/${id}`,
  title: id,
  sourceUri: `https://example.com/${id}`,
  sourceType: "saved-link",
  category: "article",
  subject: {},
  sensitivity: "private",
  ingest: { desired: false, state: "metadata_only" },
  createdAt: "2026-01-01T00:00:00Z",
  updatedAt: "2026-01-01T00:00:00Z",
  ...patch,
});
const code = (expected: ResearchResourceStoreError["code"]) => (error: unknown) =>
  error instanceof ResearchResourceStoreError && error.code === expected;

async function withStore(run: (store: ResearchResourceStore, file: (name: string) => string) => Promise<void>) {
  const home = await mkdtemp(path.join(tmpdir(), "resource-manifests-"));
  const root = path.join(home, "store");
  try {
    await run(createResearchResourceStore({ root }), (name) => path.join(root, "manifests", name));
  } finally {
    await rm(home, { recursive: true, force: true });
  }
}

test("saving the same new resource twice is harmless, but a different one cannot take its place", async () => {
  await withStore(async (store) => {
    const paper = manifest("paper");
    assert.equal((await store.createManifest(paper)).created, true);
    assert.equal((await store.createManifest(paper)).created, false);
    await assert.rejects(store.createManifest({ ...paper, title: "Other" }), code("immutable-conflict"));
    await assert.rejects(store.createManifest(manifest("copy", { canonicalIdentity: paper.canonicalIdentity })), code("identity-conflict"));
    await assert.rejects(store.createManifest(manifest("late", { revision: 2 })), code("revision-conflict"));
    assert.deepEqual(await store.listManifests(), [paper]);
  });
});

test("an update made from an old copy is refused and changes nothing", async () => {
  await withStore(async (store) => {
    const first = manifest("paper");
    const second = { ...first, revision: 2, title: "Second", updatedAt: "2026-01-02T00:00:00Z" };
    const update = (expectedRevision: number, next: ResourceManifestV1) =>
      store.withManifestCatalogTransaction((catalog) =>
        catalog.updateManifest({ id: "paper", expectedRevision, manifest: next }));
    await store.createManifest(first);
    assert.deepEqual(await update(1, second), second);

    const third = { ...second, revision: 3, updatedAt: "2026-01-03T00:00:00Z" };
    await assert.rejects(update(1, { ...third, revision: 2 }), code("revision-conflict"));
    await assert.rejects(update(2, { ...third, revision: 4 }), code("revision-conflict"));
    await assert.rejects(update(2, { ...third, updatedAt: second.updatedAt }), code("revision-conflict"));
    await assert.rejects(update(2, { ...third, createdAt: "2025-01-01T00:00:00Z" }), code("immutable-conflict"));
    assert.deepEqual(await store.readManifest("paper"), second);
  });
});

test("a resource cannot point at text that belongs to another one", async () => {
  await withStore(async (store) => {
    const text = Buffer.from("other text");
    await store.publishSnapshot({
      normalizedBlob: text,
      snapshot: {
        version: 1,
        id: "other-text",
        resourceId: "other",
        resourceRevision: 1,
        normalizedBlobDigest: createHash("sha256").update(text).digest("hex"),
        normalizedMediaType: "text/plain; charset=utf-8",
        normalizedBytes: text.byteLength,
        normalizationReceipt: { extractorId: "plain-text", extractorVersion: "1.0.0" },
        sourceSelector: { type: "whole-resource" },
        createdAt: "2026-01-01T00:00:00Z",
      },
    });
    await assert.rejects(store.createManifest(manifest("paper", { currentSnapshotId: "other-text" })), code("snapshot-conflict"));
    await assert.rejects(store.createManifest(manifest("paper", { currentSnapshotId: "missing" })), code("snapshot-conflict"));
    assert.equal((await store.createManifest(manifest("other", { currentSnapshotId: "other-text" }))).created, true);
  });
});

test("resources are listed newest first, then by id", async () => {
  await withStore(async (store) => {
    for (const [id, day] of [["b", "01"], ["a", "01"], ["c", "02"]] as const) {
      await store.createManifest(manifest(id, { updatedAt: `2026-01-${day}T00:00:00Z` }));
    }
    assert.deepEqual((await store.listManifests()).map((item) => item.id), ["c", "a", "b"]);
  });
});

test("records changed by hand stop the catalog, but an interrupted save does not", async () => {
  await withStore(async (store, file) => {
    await store.createManifest(manifest("paper"));
    const saved = await readFile(file("paper.json"), "utf8");
    await writeFile(file(`.tmp-1-${"a".repeat(24)}`), "half", { mode: 0o600 });
    assert.equal((await store.listManifests()).length, 1);

    await writeFile(file("paper.json"), JSON.stringify(JSON.parse(saved), null, 2));
    await assert.rejects(store.listManifests(), code("corrupt"));
    await writeFile(file("paper.json"), saved);

    await writeFile(file("notes.txt"), "stray", { mode: 0o600 });
    await assert.rejects(store.listManifests(), code("corrupt"));
    await rm(file("notes.txt"));

    await rename(file("paper.json"), file("renamed.json"));
    await assert.rejects(store.listManifests(), code("corrupt"));
  });
});
