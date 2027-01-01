import assert from "node:assert/strict";
import test from "node:test";

import type { ResourceManifestV1, ResourceSnapshotV1 } from "../research-resource-contracts.ts";
import { jobId, laterTimestamp, nextManifest, stableId } from "./research-resource-state.ts";

const manifest: ResourceManifestV1 = {
  version: 1,
  id: "paper",
  revision: 3,
  kind: "saved-resource",
  canonicalIdentity: "https://example.com/paper",
  title: "Paper",
  sourceUri: "https://example.com/paper",
  sourceType: "saved-link",
  category: "article",
  subject: {},
  sensitivity: "private",
  ingest: { desired: true, state: "ready" },
  currentSnapshotId: "snapshot-old",
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-02T00:00:00.000Z",
};
const snapshot: ResourceSnapshotV1 = {
  version: 1,
  id: "snapshot-new",
  resourceId: "paper",
  resourceRevision: 4,
  normalizedBlobDigest: "a".repeat(64),
  normalizedMediaType: "text/plain; charset=utf-8",
  normalizedBytes: 1,
  normalizationReceipt: { extractorId: "plain-text", extractorVersion: "1.0.0" },
  sourceSelector: { type: "whole-resource" },
  createdAt: "2026-01-02T00:00:00.000Z",
};

test("a change is always dated after the last one, even when the clock was set back", () => {
  const last = "2026-01-02T00:00:00.000Z";
  assert.equal(laterTimestamp(new Date("2026-01-03T00:00:00Z"), last), "2026-01-03T00:00:00.000Z");
  assert.equal(laterTimestamp(new Date(last), last), "2026-01-02T00:00:00.001Z");
  assert.equal(laterTimestamp(new Date("2025-01-01T00:00:00Z"), last), "2026-01-02T00:00:00.001Z");
});

test("the next revision drops the old text until new text is given", () => {
  const now = new Date("2026-01-03T00:00:00Z");
  const queued = nextManifest(manifest, now, { desired: true, state: "queued" });
  assert.equal(queued.revision, 4);
  assert.equal(queued.updatedAt, "2026-01-03T00:00:00.000Z");
  assert.deepEqual(queued.ingest, { desired: true, state: "queued" });
  assert.equal("currentSnapshotId" in queued, false);
  assert.equal(nextManifest(manifest, now, manifest.ingest, snapshot).currentSnapshotId, "snapshot-new");
  assert.equal(manifest.currentSnapshotId, "snapshot-old");
});

test("the same work always gets the same job id, and different work never shares one", () => {
  assert.equal(jobId("paper", 4, 0), jobId("paper", 4, 0));
  const ids = [jobId("paper", 4, 0), jobId("paper", 5, 0), jobId("paper", 4, 1), jobId("paper-4", 4, 0), jobId("paper", 40, 0)];
  assert.equal(new Set(ids).size, ids.length);
  assert.notEqual(stableId(["ab", "c"]), stableId(["a", "bc"]));
});
