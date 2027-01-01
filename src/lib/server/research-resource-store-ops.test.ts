import assert from "node:assert/strict";
import { mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { ResourceIngestJobV1 } from "../research-resource-contracts.ts";
import { ensureLayout } from "./research-resource-fs.ts";
import {
  assertEmbeddingTaskTransition,
  assertJobTransition,
  operationalBytes,
  parseJob,
  scanOperationalRecords,
} from "./research-resource-store-ops.ts";
import type { ResourceEmbeddingTaskRecordV1 } from "./research-resource-store-types.ts";

const at = (minute: number) => `2026-08-27T12:${String(minute).padStart(2, "0")}:00Z`;
const conflict = { code: "revision-conflict" };

const queued: ResourceIngestJobV1 = {
  version: 1, id: "job-1", resourceId: "resource_1", resourceRevision: 1, deletionRevision: 0,
  status: "queued", stage: "fetch", attempt: 0, availableAt: at(0), createdAt: at(0), updatedAt: at(0),
};
const claimed: ResourceIngestJobV1 = {
  ...queued, status: "claimed", updatedAt: at(1), lease: { owner: "worker", token: "first", expiresAt: at(10) },
};
const publishing: ResourceIngestJobV1 = { ...claimed, stage: "publish_lexical" };
const without = ({ lease: _lease, ...job }: ResourceIngestJobV1): ResourceIngestJobV1 => job;

test("a claimed job moves one stage at a time and never back", () => {
  const snapshot: ResourceIngestJobV1 = { ...claimed, stage: "snapshot", updatedAt: at(2) };
  assertJobTransition(claimed, snapshot);
  assert.throws(() => assertJobTransition(claimed, { ...snapshot, stage: "extract" }), conflict);
  assert.throws(() => assertJobTransition(snapshot, { ...claimed, updatedAt: at(3) }), conflict);
});

test("a job is complete only after its text is published", () => {
  const done = (job: ResourceIngestJobV1): ResourceIngestJobV1 => ({ ...without(job), status: "completed", updatedAt: at(2) });
  assertJobTransition(publishing, done(publishing));
  assert.throws(() => assertJobTransition(claimed, done(claimed)), conflict);
  assert.throws(() => assertJobTransition(done(publishing), { ...publishing, updatedAt: at(3) }), conflict);
});

test("work goes back in the queue only when the worker's time has run out", () => {
  const requeued = (minute: number): ResourceIngestJobV1 => ({ ...queued, updatedAt: at(minute) });
  assert.throws(() => assertJobTransition(claimed, requeued(9)), conflict);
  assertJobTransition(claimed, requeued(10));
});

test("a finished search index entry is never rebuilt in place", () => {
  const task = (status: ResourceEmbeddingTaskRecordV1["status"], minute: number): ResourceEmbeddingTaskRecordV1 => ({
    version: 1, resourceId: "resource_1", snapshotId: "snapshot_1", lexicalRevision: 1, providerId: "local",
    modelId: "small", modelRevision: "a".repeat(64), dimensions: 8, status, updatedAt: at(minute),
  });
  assertEmbeddingTaskTransition(task("building", 1), task("ready", 2));
  assert.throws(() => assertEmbeddingTaskTransition(task("ready", 2), task("queued", 3)), conflict);
  assert.throws(() => assertEmbeddingTaskTransition(task("failed", 2), task("queued", 3)), conflict);
  assertEmbeddingTaskTransition(task("unavailable", 2), task("queued", 3));
});

test("a saved job under another job's file name is refused", async () => {
  const parent = await realpath(await mkdtemp(path.join(os.tmpdir(), "resource-store-ops-")));
  try {
    const layout = await ensureLayout(path.join(parent, "store"));
    const scan = () => scanOperationalRecords({
      layout, directory: layout.jobs, label: "jobs", parse: parseJob, idOf: (job) => job.id,
    });
    await writeFile(path.join(layout.jobs.path, "job-1.json"), operationalBytes(queued, "job"), { mode: 0o600 });
    assert.deepEqual([...(await scan()).records.keys()], ["job-1"]);
    await writeFile(path.join(layout.jobs.path, "job-2.json"), operationalBytes(queued, "job"), { mode: 0o600 });
    await assert.rejects(scan(), { code: "corrupt" });
  } finally {
    await rm(parent, { recursive: true, force: true });
  }
});
