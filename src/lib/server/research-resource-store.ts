import { unlink } from "node:fs/promises";
import path from "node:path";
import type {
  ResourceIngestJobV1,
  ResourceManifestV1,
} from "../research-resource-contracts.ts";
import { canonicalJson, sha256Digest } from "../research-protocol/digest.ts";
import { caveHome } from "../coven-paths.ts";
import { withProcessIntentLock } from "./process-intent-lock.ts";
import { syncDirectory } from "./atomic-write.ts";
import {
  assertBlobSize,
  assertResourceId,
  assertSnapshotId,
  assertStableLayout,
  assertStoreId,
  ensureLayout,
  manifestFile,
  MAX_MANIFEST_RECORD_BYTES,
  MAX_SNAPSHOT_RECORD_BYTES,
  parseManifest,
  parseSnapshot,
  publishBlob,
  publishNoReplace,
  readBlob,
  readSafeFileWithIdentity,
  ResearchResourceStoreError,
  sameIdentity,
  snapshotFile,
  type PathIdentity,
  type StoreLayout,
} from "./research-resource-fs.ts";
export {
  MAX_RESEARCH_RESOURCE_BLOB_BYTES,
  MAX_RESEARCH_RESOURCE_MANIFESTS,
  ResearchResourceStoreError,
} from "./research-resource-fs.ts";
export {
  RESOURCE_DELETION_PHASES,
  type ManifestCatalogCompatibilityOperation,
  type ManifestCatalogTransaction,
  type PublishResourceSnapshotInput,
  type ResearchResourceStore,
  type ResourceDeletionFenceV1,
  type ResourceDeletionJournalV1,
  type ResourceDeletionPhaseV1,
  type ResourceEmbeddingTaskRecordV1,
  type ResourceIngestFailureV1,
  type ResourceOperationalTransaction,
  type VerifiedResourceSnapshot,
} from "./research-resource-store-types.ts";
import {
  RESOURCE_DELETION_PHASES,
  type ManifestCatalogTransaction,
  type ResearchResourceStore,
  type ResourceDeletionFenceV1,
  type ResourceDeletionJournalV1,
  type ResourceEmbeddingTaskRecordV1,
  type ResourceOperationalTransaction,
} from "./research-resource-store-types.ts";
import {
  createManifestLocked,
  deleteCompatibilityManifestLocked,
  manifestBytes,
  parseExpectedRevision,
  preflightCompatibilityMutation,
  publishPreparedManifestUpdate,
  readManifestRecord,
  readSnapshotRecord,
  replaceCompatibilityManifestLocked,
  scanManifests,
  scanSnapshots,
  sortedDetachedManifests,
  updateManifestLocked,
  validateManifestUpdate,
} from "./research-resource-store-manifests.ts";
import {
  assertEmbeddingTaskTransition,
  assertJobTransition,
  assertUtcTimestamp,
  createOperationalRecord,
  deleteSnapshotLocked,
  NONTERMINAL_JOB_STATUSES,
  parseEmbeddingTask,
  parseFailure,
  parseFence,
  parseJob,
  parseJournal,
  parseTombstone,
  publishSnapshotLocked,
  readSnapshotLocked,
  removeOperationalRecord,
  replaceOperationalRecord,
  scanOperationalRecords,
} from "./research-resource-store-ops.ts";
export {
  purgeResearchResourceRestoreDisposableState,
  withResearchResourceMaintenanceLock,
} from "./research-resource-store-ops.ts";

export function createResearchResourceStore(
  options: { root?: string } = {},
): ResearchResourceStore {
  if (options.root !== undefined && !path.isAbsolute(options.root)) {
    throw new ResearchResourceStoreError("unsafe-path", "Research Resource store root must be absolute");
  }
  const root = path.resolve(
    /* turbopackIgnore: true */ options.root ?? path.join(/* turbopackIgnore: true */ caveHome(), "research-resources"),
  );

  const withMutationLock = async <T>(operation: (layout: StoreLayout) => Promise<T>): Promise<T> => {
    const layout = await ensureLayout(root);
    return withProcessIntentLock({
      intentsDirectory: layout.intents.path,
      label: "Research Resource store",
    }, async () => {
      await assertStableLayout(layout);
      return await operation(layout);
    });
  };

  const createCatalogTransaction = (
    layout: StoreLayout,
    records: Map<string, ResourceManifestV1>,
    identities: Map<string, PathIdentity>,
  ): ManifestCatalogTransaction => ({
      listManifests: () => sortedDetachedManifests(records),
      preflightCompatibilityMutation: (operations) =>
        preflightCompatibilityMutation(layout, records, operations),
      createManifest: (manifest) => createManifestLocked(layout, records, identities, manifest),
      updateManifest: (input) => updateManifestLocked(layout, records, identities, input),
      replaceCompatibilityManifest: (input) =>
        replaceCompatibilityManifestLocked(layout, records, identities, input),
      deleteCompatibilityManifest: (expectedManifest) =>
        deleteCompatibilityManifestLocked(layout, records, identities, expectedManifest),
    });

  const withManifestCatalogTransaction = async <T>(
    operation: (transaction: ManifestCatalogTransaction) => Promise<T>,
  ): Promise<T> => withMutationLock(async (layout) => {
    const { records, identities } = await scanManifests(layout);
    return operation(createCatalogTransaction(layout, records, identities));
  });

  const withOperationalTransaction = async <T>(
    operation: (transaction: ResourceOperationalTransaction) => Promise<T>,
  ): Promise<T> => withMutationLock(async (layout) => {
    const manifests = await scanManifests(layout);
    const snapshots = await scanSnapshots(layout);
    const jobs = await scanOperationalRecords({
      layout, directory: layout.jobs, label: "job", parse: parseJob, idOf: (job) => job.id,
    });
    const embeddingTasks = await scanOperationalRecords({
      layout,
      directory: layout.embeddingTasks,
      label: "embedding task",
      parse: parseEmbeddingTask,
      idOf: (task) => task.resourceId,
    });
    const failures = await scanOperationalRecords({
      layout, directory: layout.failures, label: "failure", parse: parseFailure,
      idOf: (failure) => failure.jobId,
    });
    const fences = await scanOperationalRecords({
      layout, directory: layout.fences, label: "deletion fence", parse: parseFence,
      idOf: (fence) => fence.resourceId,
    });
    const deletions = await scanOperationalRecords({
      layout, directory: layout.deletions, label: "deletion journal", parse: parseJournal,
      idOf: (journal) => journal.resourceId,
    });
    const tombstones = await scanOperationalRecords({
      layout, directory: layout.tombstones, label: "tombstone", parse: parseTombstone,
      idOf: (tombstone) => tombstone.resourceId,
    });
    // The journal is durably published before its fence while the process lock
    // is held. If the process dies between those two writes, the next locked
    // transaction repairs the monotonic fence before exposing any API.
    for (const journal of deletions.records.values()) {
      const fence = fences.records.get(journal.resourceId);
      if (fence?.deletionRevision === journal.deletionRevision) continue;
      if ((fence?.deletionRevision ?? 0) !== journal.deletionRevision - 1) {
        throw new ResearchResourceStoreError("corrupt", "deletion journal and fence revisions diverge");
      }
      const repaired: ResourceDeletionFenceV1 = {
        version: 1,
        resourceId: journal.resourceId,
        deletionRevision: journal.deletionRevision,
        updatedAt: journal.deletedAt,
      };
      if (fence) {
        await replaceOperationalRecord({
          layout, directory: layout.fences, collection: fences, id: journal.resourceId,
          expected: fence, value: repaired, label: "deletion fence",
        });
      } else {
        await createOperationalRecord({
          layout, directory: layout.fences, collection: fences, id: journal.resourceId,
          value: repaired, label: "deletion fence",
        });
      }
    }
    const catalog = createCatalogTransaction(layout, manifests.records, manifests.identities);
    const sorted = <V>(records: Map<string, V>): V[] =>
      [...records.entries()].sort(([left], [right]) => left.localeCompare(right))
        .map(([, value]) => structuredClone(value));
    const currentDeletionRevision = (resourceId: string): number =>
      fences.records.get(resourceId)?.deletionRevision ?? 0;
    const assertCurrentJob = (job: ResourceIngestJobV1): ResourceIngestJobV1 => {
      const current = jobs.records.get(job.id);
      if (!current || canonicalJson(current) !== canonicalJson(job)) {
        throw new ResearchResourceStoreError("revision-conflict", `job ${job.id} changed`);
      }
      return current;
    };
    const assertCurrentResource = (job: ResourceIngestJobV1): ResourceManifestV1 => {
      const manifest = manifests.records.get(job.resourceId);
      if (!manifest || manifest.revision !== job.resourceRevision || manifest.ingest.state === "deleting") {
        throw new ResearchResourceStoreError("revision-conflict", "job manifest revision is stale");
      }
      if (currentDeletionRevision(job.resourceId) !== job.deletionRevision) {
        throw new ResearchResourceStoreError("revision-conflict", "job deletion fence is stale");
      }
      return manifest;
    };
    const assertCurrentEmbeddingAuthority = (task: ResourceEmbeddingTaskRecordV1): void => {
      const manifest = manifests.records.get(task.resourceId);
      const snapshot = snapshots.get(task.snapshotId);
      if (
        !manifest
        || manifest.ingest.state !== "ready"
        || manifest.currentSnapshotId !== task.snapshotId
        || manifest.revision !== task.lexicalRevision
        || !snapshot
        || snapshot.resourceId !== task.resourceId
        || snapshot.resourceRevision !== task.lexicalRevision
        || deletions.records.has(task.resourceId)
        || (tombstones.records.get(task.resourceId)?.deletionRevision ?? 0)
          > currentDeletionRevision(task.resourceId)
      ) {
        throw new ResearchResourceStoreError(
          "revision-conflict",
          "embedding task snapshot or resource revision is stale",
        );
      }
    };
    const assertPublicationFenceLocked = (input: {
      expectedJob: ResourceIngestJobV1;
      leaseToken: string;
      resourceId: string;
      resourceRevision: number;
      deletionRevision: number;
      now: string;
    }): ResourceIngestJobV1 => {
      assertResourceId(input.resourceId);
      assertUtcTimestamp(input.now, "publication fence now");
      if (input.expectedJob.resourceId !== input.resourceId ||
          input.expectedJob.resourceRevision !== input.resourceRevision ||
          input.expectedJob.deletionRevision !== input.deletionRevision) {
        throw new ResearchResourceStoreError("revision-conflict", "publication expectation does not match the job");
      }
      const job = assertCurrentJob(parseJob(input.expectedJob));
      if (job.status !== "claimed" || job.lease?.token !== input.leaseToken) {
        throw new ResearchResourceStoreError("revision-conflict", "publication lease is stale");
      }
      if (Date.parse(job.lease.expiresAt) <= Date.parse(input.now)) {
        throw new ResearchResourceStoreError("revision-conflict", "publication lease expired");
      }
      assertCurrentResource(job);
      return job;
    };
    const transaction: ResourceOperationalTransaction = {
      ...catalog,
      listSnapshots(resourceId) {
        if (resourceId !== undefined) assertResourceId(resourceId);
        return [...snapshots.values()]
          .filter((snapshot) => resourceId === undefined || snapshot.resourceId === resourceId)
          .sort((left, right) => left.id.localeCompare(right.id))
          .map((snapshot) => structuredClone(snapshot));
      },
      readSnapshot: (snapshotId) => readSnapshotLocked(layout, snapshotId),
      publishSnapshot: (input) => publishSnapshotLocked(layout, snapshots, input),
      deleteSnapshot: (snapshotId) =>
        deleteSnapshotLocked(layout, manifests.records, snapshots, snapshotId),
      listJobs: () => sorted(jobs.records),
      readJob(jobId) {
        assertStoreId(jobId, "job");
        const job = jobs.records.get(jobId);
        return job ? structuredClone(job) : null;
      },
      async createJob(inputJob) {
        const job = parseJob(inputJob);
        if (job.status !== "queued" || job.attempt !== 0 || job.lease !== undefined) {
          throw new ResearchResourceStoreError("invalid-operational-record", "new jobs must be unleased queued jobs at attempt zero");
        }
        assertCurrentResource(job);
        const duplicate = [...jobs.records.values()].find((candidate) =>
          NONTERMINAL_JOB_STATUSES.has(candidate.status) &&
          candidate.resourceId === job.resourceId &&
          candidate.resourceRevision === job.resourceRevision &&
          candidate.deletionRevision === job.deletionRevision);
        if (duplicate && duplicate.id !== job.id) {
          throw new ResearchResourceStoreError("immutable-conflict", "a nonterminal job already owns this resource revision");
        }
        const result = await createOperationalRecord({
          layout, directory: layout.jobs, collection: jobs, id: job.id, value: job, label: "job",
        });
        return { created: result === "created", job: structuredClone(job) };
      },
      async replaceJob(inputExpected, inputJob) {
        const expected = parseJob(inputExpected);
        const job = parseJob(inputJob);
        assertCurrentJob(expected);
        assertJobTransition(expected, job);
        if (job.status !== "cancelled" && job.status !== "completed" && job.status !== "failed") {
          assertCurrentResource(job);
        } else if (job.status === "completed") {
          const manifest = manifests.records.get(job.resourceId);
          const currentSnapshot = manifest?.currentSnapshotId
            ? snapshots.get(manifest.currentSnapshotId)
            : undefined;
          if (!manifest || manifest.revision !== job.resourceRevision + 1 ||
              manifest.ingest.state !== "ready" || !currentSnapshot ||
              currentSnapshot.resourceId !== job.resourceId ||
              currentSnapshot.resourceRevision !== manifest.revision ||
              currentDeletionRevision(job.resourceId) !== job.deletionRevision) {
            throw new ResearchResourceStoreError("revision-conflict", "completed job does not match the ready publication");
          }
        } else if (job.status === "failed") {
          const manifest = manifests.records.get(job.resourceId);
          const failure = failures.records.get(job.id);
          if (!manifest || manifest.revision !== job.resourceRevision + 1 ||
              manifest.ingest.state !== "failed" || manifest.ingest.retryable !== false ||
              !failure || failure.code !== manifest.ingest.lastFailureCode || failure.retryable ||
              failure.resourceRevision !== job.resourceRevision ||
              failure.deletionRevision !== job.deletionRevision ||
              currentDeletionRevision(job.resourceId) !== job.deletionRevision) {
            throw new ResearchResourceStoreError("revision-conflict", "failed job does not match its durable failure publication");
          }
        }
        await replaceOperationalRecord({
          layout, directory: layout.jobs, collection: jobs, id: job.id,
          expected, value: job, label: "job",
        });
        return structuredClone(job);
      },
      listEmbeddingTasks: () => sorted(embeddingTasks.records),
      readEmbeddingTask(resourceId) {
        assertResourceId(resourceId);
        const task = embeddingTasks.records.get(resourceId);
        return task ? structuredClone(task) : null;
      },
      async createEmbeddingTask(inputTask) {
        const task = parseEmbeddingTask(inputTask);
        if (task.status !== "queued") {
          throw new ResearchResourceStoreError(
            "invalid-operational-record",
            "new embedding tasks must be queued",
          );
        }
        assertCurrentEmbeddingAuthority(task);
        const result = await createOperationalRecord({
          layout,
          directory: layout.embeddingTasks,
          collection: embeddingTasks,
          id: task.resourceId,
          value: task,
          label: "embedding task",
        });
        return { created: result === "created", task: structuredClone(task) };
      },
      async replaceEmbeddingTask(inputExpected, inputTask) {
        const expected = parseEmbeddingTask(inputExpected);
        const task = parseEmbeddingTask(inputTask);
        const current = embeddingTasks.records.get(expected.resourceId);
        if (!current || canonicalJson(current) !== canonicalJson(expected)) {
          throw new ResearchResourceStoreError("revision-conflict", "embedding task changed");
        }
        assertEmbeddingTaskTransition(expected, task);
        if (task.status !== "failed" && task.status !== "unavailable") {
          assertCurrentEmbeddingAuthority(task);
        }
        await replaceOperationalRecord({
          layout,
          directory: layout.embeddingTasks,
          collection: embeddingTasks,
          id: task.resourceId,
          expected,
          value: task,
          label: "embedding task",
        });
        return structuredClone(task);
      },
      removeEmbeddingTask(resourceId, expected) {
        assertResourceId(resourceId);
        return removeOperationalRecord({
          layout,
          directory: layout.embeddingTasks,
          collection: embeddingTasks,
          id: resourceId,
          ...(expected === undefined ? {} : { expected: parseEmbeddingTask(expected) }),
          label: "embedding task",
        });
      },
      listFailures: () => sorted(failures.records),
      readFailure(jobId) {
        assertStoreId(jobId, "job");
        const failure = failures.records.get(jobId);
        return failure ? structuredClone(failure) : null;
      },
      async writeFailure(inputFailure) {
        const failure = parseFailure(inputFailure);
        const job = jobs.records.get(failure.jobId);
        if (!job || job.resourceId !== failure.resourceId ||
            job.resourceRevision !== failure.resourceRevision ||
            job.deletionRevision !== failure.deletionRevision || job.stage !== failure.stage) {
          throw new ResearchResourceStoreError("revision-conflict", "failure does not identify its exact job stage");
        }
        const existing = failures.records.get(failure.jobId);
        if (existing) {
          await replaceOperationalRecord({
            layout, directory: layout.failures, collection: failures, id: failure.jobId,
            expected: existing, value: failure, label: "failure",
          });
        } else {
          await createOperationalRecord({
            layout, directory: layout.failures, collection: failures, id: failure.jobId,
            value: failure, label: "failure",
          });
        }
        return structuredClone(failure);
      },
      deleteFailure: (jobId) => {
        assertStoreId(jobId, "job");
        return removeOperationalRecord({
          layout, directory: layout.failures, collection: failures, id: jobId, label: "failure",
        });
      },
      listDeletionFences: () => sorted(fences.records),
      readDeletionFence(resourceId) {
        assertResourceId(resourceId);
        const fence = fences.records.get(resourceId);
        return fence ? structuredClone(fence) : null;
      },
      async repairDeletionFenceFromTombstone(resourceId) {
        assertResourceId(resourceId);
        const tombstone = tombstones.records.get(resourceId);
        if (!tombstone) return false;
        const existing = fences.records.get(resourceId);
        if (existing && existing.deletionRevision >= tombstone.deletionRevision) return false;
        const priorTime = existing ? Date.parse(existing.updatedAt) : Number.NEGATIVE_INFINITY;
        const tombstoneTime = Date.parse(tombstone.deletedAt);
        const repaired: ResourceDeletionFenceV1 = parseFence({
          version: 1,
          resourceId,
          deletionRevision: tombstone.deletionRevision,
          updatedAt: new Date(Math.max(tombstoneTime, priorTime + 1)).toISOString(),
        });
        if (existing) {
          await replaceOperationalRecord({
            layout, directory: layout.fences, collection: fences, id: resourceId,
            expected: existing, value: repaired, label: "deletion fence",
          });
        } else {
          await createOperationalRecord({
            layout, directory: layout.fences, collection: fences, id: resourceId,
            value: repaired, label: "deletion fence",
          });
        }
        return true;
      },
      async resetRestoreOperationalState() {
        const removed = { jobs: 0, failures: 0, deletions: 0 };
        for (const [id, value] of [...jobs.records.entries()].sort(([left], [right]) => left.localeCompare(right))) {
          if (await removeOperationalRecord({
            layout, directory: layout.jobs, collection: jobs, id,
            expected: value, label: "job",
          })) removed.jobs += 1;
        }
        for (const [id, value] of [...failures.records.entries()].sort(([left], [right]) => left.localeCompare(right))) {
          if (await removeOperationalRecord({
            layout, directory: layout.failures, collection: failures, id,
            expected: value, label: "failure",
          })) removed.failures += 1;
        }
        for (const [id, value] of [...deletions.records.entries()].sort(([left], [right]) => left.localeCompare(right))) {
          if (await removeOperationalRecord({
            layout, directory: layout.deletions, collection: deletions, id,
            expected: value, label: "deletion journal",
          })) removed.deletions += 1;
        }
        return removed;
      },
      async repairTombstonedDeletionJournal(inputManifest) {
        const manifest = parseManifest(inputManifest);
        if (manifest.ingest.state !== "deleting" || manifest.currentSnapshotId !== undefined) {
          throw new ResearchResourceStoreError(
            "revision-conflict",
            "tombstoned deletion repair requires a deleting manifest without a current snapshot",
          );
        }
        const current = manifests.records.get(manifest.id);
        if (!current || canonicalJson(current) !== canonicalJson(manifest)) {
          throw new ResearchResourceStoreError("revision-conflict", "deleting manifest changed before repair");
        }
        if (deletions.records.has(manifest.id)) return false;
        const tombstone = tombstones.records.get(manifest.id);
        const fence = fences.records.get(manifest.id);
        if (!tombstone || !fence || fence.deletionRevision !== tombstone.deletionRevision) {
          throw new ResearchResourceStoreError("revision-conflict", "tombstoned deletion authority is incomplete");
        }
        const journal: ResourceDeletionJournalV1 = parseJournal({
          version: 1,
          resourceId: manifest.id,
          deletionRevision: tombstone.deletionRevision,
          expectedManifestRevision: Math.max(1, manifest.revision - 1),
          phase: "tombstoned",
          deletedAt: tombstone.deletedAt,
          snapshotIds: [...snapshots.values()]
            .filter((snapshot) => snapshot.resourceId === manifest.id)
            .map((snapshot) => snapshot.id).sort(),
          updatedAt: tombstone.deletedAt,
        });
        await createOperationalRecord({
          layout, directory: layout.deletions, collection: deletions, id: manifest.id,
          value: journal, label: "deletion journal",
        });
        return true;
      },
      async beginDeletion(input) {
        const expected = parseManifest(input.expectedManifest);
        assertUtcTimestamp(input.deletedAt, "deletion deletedAt");
        const current = manifests.records.get(expected.id);
        if (!current || canonicalJson(current) !== canonicalJson(expected)) {
          throw new ResearchResourceStoreError("revision-conflict", "manifest changed before deletion fencing");
        }
        if (deletions.records.has(expected.id)) {
          throw new ResearchResourceStoreError("revision-conflict", "a deletion journal already exists");
        }
        const actualSnapshotIds = [...snapshots.values()]
          .filter((snapshot) => snapshot.resourceId === expected.id)
          .map((snapshot) => snapshot.id).sort();
        const snapshotIds = [...input.snapshotIds];
        for (const id of snapshotIds) assertSnapshotId(id);
        if (canonicalJson(snapshotIds) !== canonicalJson(actualSnapshotIds)) {
          throw new ResearchResourceStoreError("snapshot-conflict", "deletion must capture every resource snapshot in sorted order");
        }
        const existingFence = fences.records.get(expected.id);
        const nextFence: ResourceDeletionFenceV1 = {
          version: 1,
          resourceId: expected.id,
          deletionRevision: (existingFence?.deletionRevision ?? 0) + 1,
          updatedAt: input.deletedAt,
        };
        if (existingFence && Date.parse(nextFence.updatedAt) <= Date.parse(existingFence.updatedAt)) {
          throw new ResearchResourceStoreError("revision-conflict", "deletion fence updatedAt must advance");
        }
        const journal: ResourceDeletionJournalV1 = {
          version: 1,
          resourceId: expected.id,
          deletionRevision: nextFence.deletionRevision,
          expectedManifestRevision: expected.revision,
          phase: "fenced",
          deletedAt: input.deletedAt,
          snapshotIds,
          updatedAt: input.deletedAt,
        };
        parseJournal(journal);
        await createOperationalRecord({
          layout, directory: layout.deletions, collection: deletions, id: expected.id,
          value: journal, label: "deletion journal",
        });
        if (existingFence) {
          await replaceOperationalRecord({
            layout, directory: layout.fences, collection: fences, id: expected.id,
            expected: existingFence, value: nextFence, label: "deletion fence",
          });
        } else {
          await createOperationalRecord({
            layout, directory: layout.fences, collection: fences, id: expected.id,
            value: nextFence, label: "deletion fence",
          });
        }
        return structuredClone(journal);
      },
      listDeletionJournals: () => sorted(deletions.records),
      readDeletionJournal(resourceId) {
        assertResourceId(resourceId);
        const journal = deletions.records.get(resourceId);
        return journal ? structuredClone(journal) : null;
      },
      async advanceDeletionJournal(inputExpected, inputJournal) {
        const expected = parseJournal(inputExpected);
        const journal = parseJournal(inputJournal);
        const expectedPhase = RESOURCE_DELETION_PHASES.indexOf(expected.phase);
        if (
          expected.resourceId !== journal.resourceId ||
          expected.deletionRevision !== journal.deletionRevision ||
          expected.expectedManifestRevision !== journal.expectedManifestRevision ||
          expected.deletedAt !== journal.deletedAt ||
          canonicalJson(expected.snapshotIds) !== canonicalJson(journal.snapshotIds) ||
          RESOURCE_DELETION_PHASES.indexOf(journal.phase) !== expectedPhase + 1 ||
          Date.parse(journal.updatedAt) <= Date.parse(expected.updatedAt)
        ) {
          throw new ResearchResourceStoreError("revision-conflict", "deletion journal must advance exactly one phase");
        }
        const fence = fences.records.get(journal.resourceId);
        if (!fence || fence.deletionRevision !== journal.deletionRevision) {
          throw new ResearchResourceStoreError("revision-conflict", "deletion journal fence is stale");
        }
        await replaceOperationalRecord({
          layout, directory: layout.deletions, collection: deletions, id: journal.resourceId,
          expected, value: journal, label: "deletion journal",
        });
        return structuredClone(journal);
      },
      async removeDeletionJournal(inputExpected) {
        const expected = parseJournal(inputExpected);
        if (expected.phase !== "projection_verified") {
          throw new ResearchResourceStoreError("revision-conflict", "only a projection-verified journal may be removed");
        }
        await removeOperationalRecord({
          layout, directory: layout.deletions, collection: deletions, id: expected.resourceId,
          expected, label: "deletion journal",
        });
      },
      listTombstones: () => sorted(tombstones.records),
      readTombstone(resourceId) {
        assertResourceId(resourceId);
        const tombstone = tombstones.records.get(resourceId);
        return tombstone ? structuredClone(tombstone) : null;
      },
      async publishTombstone(inputTombstone) {
        const tombstone = parseTombstone(inputTombstone);
        const fence = fences.records.get(tombstone.resourceId);
        const journal = deletions.records.get(tombstone.resourceId);
        if (!fence || fence.deletionRevision !== tombstone.deletionRevision ||
            !journal || journal.deletionRevision !== tombstone.deletionRevision) {
          throw new ResearchResourceStoreError("revision-conflict", "tombstone deletion fence is stale");
        }
        const existing = tombstones.records.get(tombstone.resourceId);
        if (existing && canonicalJson(existing) !== canonicalJson(tombstone)) {
          if (tombstone.deletionRevision <= existing.deletionRevision ||
              Date.parse(tombstone.deletedAt) <= Date.parse(existing.deletedAt)) {
            throw new ResearchResourceStoreError("revision-conflict", "tombstone revisions only advance");
          }
          await replaceOperationalRecord({
            layout, directory: layout.tombstones, collection: tombstones,
            id: tombstone.resourceId, expected: existing, value: tombstone, label: "tombstone",
          });
          return { created: false, tombstone: structuredClone(tombstone) };
        }
        const result = await createOperationalRecord({
          layout, directory: layout.tombstones, collection: tombstones,
          id: tombstone.resourceId, value: tombstone, label: "tombstone",
        });
        return { created: result === "created", tombstone: structuredClone(tombstone) };
      },
      assertPublicationFence(input) {
        assertPublicationFenceLocked(input);
      },
      async commitReadyManifest(input) {
        const expectedJob = parseJob(input.expectedJob);
        if (expectedJob.stage !== "publish_lexical" || input.id !== expectedJob.resourceId ||
            input.expectedRevision !== expectedJob.resourceRevision) {
          throw new ResearchResourceStoreError("revision-conflict", "ready commit does not match the lexical job stage");
        }
        const prepared = await validateManifestUpdate(layout, manifests.records, {
          id: input.id,
          expectedRevision: input.expectedRevision,
          manifest: input.manifest,
        });
        if (prepared.manifest.ingest.state !== "ready" ||
            !prepared.manifest.currentSnapshotId) {
          throw new ResearchResourceStoreError("invalid-manifest", "ready commit requires a current snapshot");
        }
        assertPublicationFenceLocked({
          expectedJob,
          leaseToken: input.leaseToken,
          resourceId: expectedJob.resourceId,
          resourceRevision: expectedJob.resourceRevision,
          deletionRevision: expectedJob.deletionRevision,
          now: input.now,
        });
        return publishPreparedManifestUpdate(
          layout,
          manifests.records,
          manifests.identities,
          prepared,
        );
      },
      async deleteDeletingManifest(inputExpected) {
        const expected = parseManifest(inputExpected);
        const current = manifests.records.get(expected.id);
        const identity = manifests.identities.get(expected.id);
        if (!current || !identity || canonicalJson(current) !== canonicalJson(expected)) {
          throw new ResearchResourceStoreError("revision-conflict", "deleting manifest changed");
        }
        if (current.ingest.state !== "deleting" || current.currentSnapshotId) {
          throw new ResearchResourceStoreError("immutable-conflict", "exact manifest deletion requires deleting state without a current snapshot");
        }
        if ([...snapshots.values()].some((snapshot) => snapshot.resourceId === current.id)) {
          throw new ResearchResourceStoreError("snapshot-conflict", "resource snapshots remain");
        }
        const disk = await readSafeFileWithIdentity({
          target: manifestFile(layout, current.id), rootRealPath: layout.rootRealPath,
          label: `manifest ${current.id}`, maxBytes: MAX_MANIFEST_RECORD_BYTES,
        });
        if (!sameIdentity(identity, disk.identity) ||
            !Buffer.from(disk.bytes).equals(Buffer.from(manifestBytes(current)))) {
          throw new ResearchResourceStoreError("revision-conflict", "deleting manifest changed before removal");
        }
        await unlink(manifestFile(layout, current.id));
        await syncDirectory(layout.manifests.path);
        manifests.records.delete(current.id);
        manifests.identities.delete(current.id);
        return structuredClone(current);
      },
    };
    return operation(transaction);
  });

  return {
    withManifestCatalogTransaction,
    withOperationalTransaction,

    async createManifest(inputManifest) {
      const manifest = parseManifest(inputManifest);
      if (manifest.revision !== 1) {
        throw new ResearchResourceStoreError(
          "revision-conflict",
          "new manifests must start at revision 1",
        );
      }
      manifestBytes(manifest);
      return withManifestCatalogTransaction((transaction) =>
        transaction.createManifest(manifest));
    },

    async readManifest(resourceId) {
      assertResourceId(resourceId);
      return withMutationLock((layout) => readManifestRecord(layout, resourceId, true));
    },

    async listManifests() {
      return withManifestCatalogTransaction(async (transaction) => transaction.listManifests());
    },

    async updateManifest(input) {
      assertResourceId(input.id);
      parseExpectedRevision(input.expectedRevision);
      const manifest = parseManifest(input.manifest);
      if (manifest.id !== input.id) {
        throw new ResearchResourceStoreError("immutable-conflict", "manifest id cannot change");
      }
      if (manifest.revision !== input.expectedRevision + 1) {
        throw new ResearchResourceStoreError(
          "revision-conflict",
          "next manifest revision must increment expectedRevision exactly once",
        );
      }
      manifestBytes(manifest);
      return withManifestCatalogTransaction((transaction) =>
        transaction.updateManifest({ ...input, manifest }));
    },

    async publishSnapshot(input) {
      const normalizedBlob = new Uint8Array(input.normalizedBlob);
      const rawBlob = input.rawBlob === undefined ? undefined : new Uint8Array(input.rawBlob);
      assertBlobSize(normalizedBlob, "normalized blob");
      if (rawBlob !== undefined) assertBlobSize(rawBlob, "raw blob");
      const snapshot = parseSnapshot(input.snapshot);
      if (normalizedBlob.byteLength !== snapshot.normalizedBytes) {
        throw new ResearchResourceStoreError(
          "digest-mismatch",
          "normalized byte length does not match the snapshot",
        );
      }
      if (sha256Digest(normalizedBlob) !== snapshot.normalizedBlobDigest) {
        throw new ResearchResourceStoreError(
          "digest-mismatch",
          "normalized bytes do not match the snapshot digest",
        );
      }
      if ((snapshot.rawBlobDigest === undefined) !== (rawBlob === undefined)) {
        throw new ResearchResourceStoreError(
          "invalid-snapshot",
          "raw blob must be present exactly when rawBlobDigest is present",
        );
      }
      if (
        snapshot.rawBlobDigest !== undefined &&
        rawBlob !== undefined &&
        sha256Digest(rawBlob) !== snapshot.rawBlobDigest
      ) {
        throw new ResearchResourceStoreError(
          "digest-mismatch",
          "raw bytes do not match the snapshot digest",
        );
      }
      const recordBytes = new TextEncoder().encode(`${canonicalJson(snapshot)}\n`);
      if (recordBytes.byteLength > MAX_SNAPSHOT_RECORD_BYTES) {
        throw new ResearchResourceStoreError("too-large", "snapshot record exceeds 1 MiB");
      }

      return withMutationLock(async (layout) => {
        const existing = await readSnapshotRecord(layout, snapshot.id, true);
        if (existing && canonicalJson(existing) !== canonicalJson(snapshot)) {
          throw new ResearchResourceStoreError(
            "immutable-conflict",
            `snapshot ${snapshot.id} already exists with different content`,
          );
        }
        await publishBlob(layout, snapshot.normalizedBlobDigest, normalizedBlob);
        if (snapshot.rawBlobDigest !== undefined && rawBlob !== undefined) {
          await publishBlob(layout, snapshot.rawBlobDigest, rawBlob);
        }
        const result = await publishNoReplace({
          layout,
          directory: layout.snapshots,
          target: snapshotFile(layout, snapshot.id),
          bytes: recordBytes,
          label: `snapshot ${snapshot.id}`,
          maxBytes: MAX_SNAPSHOT_RECORD_BYTES,
          existingMismatchCode: "immutable-conflict",
        });
        return { created: result === "created", snapshot };
      });
    },

    async readSnapshot(snapshotId) {
      assertSnapshotId(snapshotId);
      const layout = await ensureLayout(root);
      await assertStableLayout(layout);
      const snapshot = await readSnapshotRecord(layout, snapshotId, false);
      if (!snapshot) throw new ResearchResourceStoreError("missing", `snapshot ${snapshotId} is missing`);
      const normalizedBlob = await readBlob(layout, snapshot.normalizedBlobDigest);
      if (normalizedBlob.byteLength !== snapshot.normalizedBytes) {
        throw new ResearchResourceStoreError(
          "digest-mismatch",
          `snapshot ${snapshotId} normalized byte length is corrupt`,
        );
      }
      const rawBlob = snapshot.rawBlobDigest
        ? await readBlob(layout, snapshot.rawBlobDigest)
        : undefined;
      return {
        snapshot,
        normalizedBlob,
        ...(rawBlob === undefined ? {} : { rawBlob }),
      };
    },

    async deleteSnapshot(snapshotId) {
      assertSnapshotId(snapshotId);
      return withMutationLock(async (layout) => {
        const { records: manifests } = await scanManifests(layout);
        const snapshots = await scanSnapshots(layout);
        return deleteSnapshotLocked(layout, manifests, snapshots, snapshotId);
      });
    },
  };
}
