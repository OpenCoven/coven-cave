import type {
  ResourceEmbeddingTaskV1,
  ResourceIngestJobV1,
  ResourceManifestV1,
  ResourceSnapshotV1,
  ResourceTombstoneV1,
} from "../research-resource-contracts.ts";

export type PublishResourceSnapshotInput = {
  snapshot: ResourceSnapshotV1;
  normalizedBlob: Uint8Array;
  rawBlob?: Uint8Array;
};

export type VerifiedResourceSnapshot = {
  snapshot: ResourceSnapshotV1;
  normalizedBlob: Uint8Array;
  rawBlob?: Uint8Array;
};

export type ManifestCatalogCompatibilityOperation =
  | { kind: "create"; manifest: ResourceManifestV1 }
  | {
      kind: "update";
      id: string;
      expectedRevision: number;
      manifest: ResourceManifestV1;
    }
  | {
      kind: "replace";
      expectedManifest: ResourceManifestV1;
      manifest: ResourceManifestV1;
    }
  | { kind: "delete"; expectedManifest: ResourceManifestV1 };

export type ManifestCatalogTransaction = {
  listManifests(): ResourceManifestV1[];
  preflightCompatibilityMutation(
    operations: readonly ManifestCatalogCompatibilityOperation[],
  ): Promise<void>;
  createManifest(
    manifest: ResourceManifestV1,
  ): Promise<{ created: boolean; manifest: ResourceManifestV1 }>;
  updateManifest(input: {
    id: string;
    expectedRevision: number;
    manifest: ResourceManifestV1;
  }): Promise<ResourceManifestV1>;
  replaceCompatibilityManifest(input: {
    expectedManifest: ResourceManifestV1;
    manifest: ResourceManifestV1;
  }): Promise<ResourceManifestV1>;
  deleteCompatibilityManifest(
    expectedManifest: ResourceManifestV1,
  ): Promise<{ deleted: true; manifest: ResourceManifestV1 }>;
};

export type ResourceIngestFailureV1 = {
  version: 1;
  jobId: string;
  resourceId: string;
  resourceRevision: number;
  deletionRevision: number;
  stage: ResourceIngestJobV1["stage"];
  code: string;
  retryable: boolean;
  occurredAt: string;
};

export const RESOURCE_DELETION_PHASES = [
  "fenced",
  "manifest_deleting",
  "jobs_cancelled",
  "tombstoned",
  "derivatives_removed",
  "snapshots_removed",
  "manifest_removed",
  "projection_verified",
] as const;

export type ResourceDeletionPhaseV1 = (typeof RESOURCE_DELETION_PHASES)[number];

export type ResourceDeletionFenceV1 = {
  version: 1;
  resourceId: string;
  deletionRevision: number;
  updatedAt: string;
};

export type ResourceDeletionJournalV1 = {
  version: 1;
  resourceId: string;
  deletionRevision: number;
  expectedManifestRevision: number;
  phase: ResourceDeletionPhaseV1;
  deletedAt: string;
  snapshotIds: string[];
  updatedAt: string;
};

/** A6's Cave-private additive identity field. A1 parsers preserve it without
 * widening the portable or public task contract. */
export type ResourceEmbeddingTaskRecordV1 = ResourceEmbeddingTaskV1 & {
  modelRevision: string;
};

export type ResourceOperationalTransaction = ManifestCatalogTransaction & {
  listSnapshots(resourceId?: string): ResourceSnapshotV1[];
  readSnapshot(snapshotId: string): Promise<VerifiedResourceSnapshot>;
  publishSnapshot(input: PublishResourceSnapshotInput): Promise<{ created: boolean; snapshot: ResourceSnapshotV1 }>;
  deleteSnapshot(snapshotId: string): Promise<{ deleted: boolean; removedBlobDigests: string[] }>;
  listJobs(): ResourceIngestJobV1[];
  readJob(jobId: string): ResourceIngestJobV1 | null;
  createJob(job: ResourceIngestJobV1): Promise<{ created: boolean; job: ResourceIngestJobV1 }>;
  replaceJob(expected: ResourceIngestJobV1, job: ResourceIngestJobV1): Promise<ResourceIngestJobV1>;
  listEmbeddingTasks(): ResourceEmbeddingTaskRecordV1[];
  readEmbeddingTask(resourceId: string): ResourceEmbeddingTaskRecordV1 | null;
  createEmbeddingTask(task: ResourceEmbeddingTaskRecordV1): Promise<{
    created: boolean;
    task: ResourceEmbeddingTaskRecordV1;
  }>;
  replaceEmbeddingTask(
    expected: ResourceEmbeddingTaskRecordV1,
    task: ResourceEmbeddingTaskRecordV1,
  ): Promise<ResourceEmbeddingTaskRecordV1>;
  removeEmbeddingTask(resourceId: string, expected?: ResourceEmbeddingTaskRecordV1): Promise<boolean>;
  listFailures(): ResourceIngestFailureV1[];
  readFailure(jobId: string): ResourceIngestFailureV1 | null;
  writeFailure(failure: ResourceIngestFailureV1): Promise<ResourceIngestFailureV1>;
  deleteFailure(jobId: string): Promise<boolean>;
  listDeletionFences(): ResourceDeletionFenceV1[];
  readDeletionFence(resourceId: string): ResourceDeletionFenceV1 | null;
  repairDeletionFenceFromTombstone(resourceId: string): Promise<boolean>;
  resetRestoreOperationalState(): Promise<{ jobs: number; failures: number; deletions: number }>;
  repairTombstonedDeletionJournal(expectedManifest: ResourceManifestV1): Promise<boolean>;
  beginDeletion(input: {
    expectedManifest: ResourceManifestV1;
    deletedAt: string;
    snapshotIds: string[];
  }): Promise<ResourceDeletionJournalV1>;
  listDeletionJournals(): ResourceDeletionJournalV1[];
  readDeletionJournal(resourceId: string): ResourceDeletionJournalV1 | null;
  advanceDeletionJournal(
    expected: ResourceDeletionJournalV1,
    journal: ResourceDeletionJournalV1,
  ): Promise<ResourceDeletionJournalV1>;
  removeDeletionJournal(expected: ResourceDeletionJournalV1): Promise<void>;
  listTombstones(): ResourceTombstoneV1[];
  readTombstone(resourceId: string): ResourceTombstoneV1 | null;
  publishTombstone(tombstone: ResourceTombstoneV1): Promise<{ created: boolean; tombstone: ResourceTombstoneV1 }>;
  assertPublicationFence(input: {
    expectedJob: ResourceIngestJobV1;
    leaseToken: string;
    resourceId: string;
    resourceRevision: number;
    deletionRevision: number;
    now: string;
  }): void;
  commitReadyManifest(input: {
    expectedJob: ResourceIngestJobV1;
    leaseToken: string;
    now: string;
    id: string;
    expectedRevision: number;
    manifest: ResourceManifestV1;
  }): Promise<ResourceManifestV1>;
  deleteDeletingManifest(expectedManifest: ResourceManifestV1): Promise<ResourceManifestV1>;
};

export type ResearchResourceStore = {
  withManifestCatalogTransaction<T>(
    operation: (transaction: ManifestCatalogTransaction) => Promise<T>,
  ): Promise<T>;
  withOperationalTransaction<T>(
    operation: (transaction: ResourceOperationalTransaction) => Promise<T>,
  ): Promise<T>;
  createManifest(
    manifest: ResourceManifestV1,
  ): Promise<{ created: boolean; manifest: ResourceManifestV1 }>;
  readManifest(resourceId: string): Promise<ResourceManifestV1 | null>;
  listManifests(): Promise<ResourceManifestV1[]>;
  updateManifest(input: {
    id: string;
    expectedRevision: number;
    manifest: ResourceManifestV1;
  }): Promise<ResourceManifestV1>;
  publishSnapshot(
    input: PublishResourceSnapshotInput,
  ): Promise<{ created: boolean; snapshot: ResourceSnapshotV1 }>;
  readSnapshot(snapshotId: string): Promise<VerifiedResourceSnapshot>;
  deleteSnapshot(
    snapshotId: string,
  ): Promise<{ deleted: boolean; removedBlobDigests: string[] }>;
};
