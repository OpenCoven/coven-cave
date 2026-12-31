import {
  open,
  opendir,
  realpath,
  unlink,
  type FileHandle,
} from "node:fs/promises";
import path from "node:path";
import {
  parseResourceEmbeddingTaskV1,
  parseResourceIngestJobV1,
  parseResourceTombstoneV1,
  type ResourceIngestJobV1,
  type ResourceManifestV1,
  type ResourceSnapshotV1,
  type ResourceTombstoneV1,
} from "../research-resource-contracts.ts";
import { canonicalJson, sha256Digest } from "../research-protocol/digest.ts";
import { withProcessIntentLock } from "./process-intent-lock.ts";
import { syncDirectory } from "./atomic-write.ts";
import {
  assertBlobSize,
  assertResourceId,
  assertSafeOwnership,
  assertSnapshotId,
  assertStableDirectory,
  assertStableLayout,
  assertStoreId,
  ensureLayout,
  ensureRealDirectory,
  isContained,
  MAX_OPERATIONAL_RECORD_BYTES,
  MAX_OPERATIONAL_RECORDS,
  MAX_RESEARCH_RESOURCE_BLOB_BYTES,
  MAX_SNAPSHOT_RECORD_BYTES,
  parseJson,
  parseSnapshot,
  pathMetadata,
  publishBlob,
  publishNoReplace,
  publishReplace,
  readBlob,
  readFlags,
  readSafeFileWithIdentity,
  requireStoreRecord,
  ResearchResourceStoreError,
  SAFE_STORE_ID,
  sameIdentity,
  snapshotFile,
  WINDOWS_DEVICE_IDS,
  type PathIdentity,
  type StoreLayout,
} from "./research-resource-fs.ts";
import {
  RESOURCE_DELETION_PHASES,
  type PublishResourceSnapshotInput,
  type ResourceDeletionFenceV1,
  type ResourceDeletionJournalV1,
  type ResourceDeletionPhaseV1,
  type ResourceEmbeddingTaskRecordV1,
  type ResourceIngestFailureV1,
  type VerifiedResourceSnapshot,
} from "./research-resource-store-types.ts";
import { readSnapshotRecord } from "./research-resource-store-manifests.ts";

export type OperationalCollection<T> = {
  records: Map<string, T>;
  identities: Map<string, PathIdentity>;
};

export function operationalBytes(value: unknown, label: string): Uint8Array {
  const bytes = new TextEncoder().encode(`${canonicalJson(value)}\n`);
  if (bytes.byteLength > MAX_OPERATIONAL_RECORD_BYTES) {
    throw new ResearchResourceStoreError("too-large", `${label} exceeds 1 MiB`);
  }
  return bytes;
}

export function assertUtcTimestamp(value: unknown, label: string): asserts value is string {
  if (
    typeof value !== "string" ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(value) ||
    !Number.isFinite(Date.parse(value))
  ) {
    throw new ResearchResourceStoreError("invalid-operational-record", `${label} must be a UTC timestamp`);
  }
}

export function parseJob(value: unknown): ResourceIngestJobV1 {
  const record = requireStoreRecord(parseResourceIngestJobV1(value), "invalid-operational-record");
  assertStoreId(record.id, "job");
  assertResourceId(record.resourceId);
  if (record.attempt > 5) {
    throw new ResearchResourceStoreError("invalid-operational-record", "job attempt exceeds five");
  }
  return record;
}

export function parseEmbeddingTask(value: unknown): ResourceEmbeddingTaskRecordV1 {
  const record = requireStoreRecord(parseResourceEmbeddingTaskV1(value), "invalid-operational-record");
  assertResourceId(record.resourceId);
  assertSnapshotId(record.snapshotId);
  if (typeof record.modelRevision !== "string" || !/^[a-f0-9]{64}$/.test(record.modelRevision)) {
    throw new ResearchResourceStoreError(
      "invalid-operational-record",
      "embedding task modelRevision must be a lowercase SHA-256 digest",
    );
  }
  return record as ResourceEmbeddingTaskRecordV1;
}

export function parseFailure(value: unknown): ResourceIngestFailureV1 {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new ResearchResourceStoreError("invalid-operational-record", "failure must be an object");
  }
  const record = value as Record<string, unknown>;
  const allowed = new Set([
    "version", "jobId", "resourceId", "resourceRevision", "deletionRevision", "stage",
    "code", "retryable", "occurredAt",
  ]);
  if (Object.keys(record).some((key) => !allowed.has(key))) {
    throw new ResearchResourceStoreError("invalid-operational-record", "failure contains unexpected fields");
  }
  if (
    record.version !== 1 || typeof record.retryable !== "boolean" ||
    !Number.isSafeInteger(record.resourceRevision) || (record.resourceRevision as number) < 1 ||
    !Number.isSafeInteger(record.deletionRevision) || (record.deletionRevision as number) < 0 ||
    typeof record.stage !== "string" ||
    !["fetch", "snapshot", "extract", "publish_lexical"].includes(record.stage)
  ) {
    throw new ResearchResourceStoreError("invalid-operational-record", "failure version or retryable is invalid");
  }
  if (typeof record.jobId !== "string" || typeof record.resourceId !== "string") {
    throw new ResearchResourceStoreError("invalid-operational-record", "failure identifiers are invalid");
  }
  assertStoreId(record.jobId, "job");
  assertResourceId(record.resourceId);
  if (typeof record.code !== "string" || !/^[a-z][a-z0-9_-]{0,63}$/.test(record.code)) {
    throw new ResearchResourceStoreError("invalid-operational-record", "failure code is outside the bounded vocabulary shape");
  }
  assertUtcTimestamp(record.occurredAt, "failure occurredAt");
  return record as ResourceIngestFailureV1;
}

export function parseFence(value: unknown): ResourceDeletionFenceV1 {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new ResearchResourceStoreError("invalid-operational-record", "deletion fence must be an object");
  }
  const record = value as Record<string, unknown>;
  const allowed = new Set(["version", "resourceId", "deletionRevision", "updatedAt"]);
  if (Object.keys(record).some((key) => !allowed.has(key))) {
    throw new ResearchResourceStoreError("invalid-operational-record", "deletion fence contains unexpected fields");
  }
  if (
    record.version !== 1 ||
    typeof record.resourceId !== "string" ||
    !Number.isSafeInteger(record.deletionRevision) ||
    (record.deletionRevision as number) < 1
  ) {
    throw new ResearchResourceStoreError("invalid-operational-record", "deletion fence is invalid");
  }
  assertResourceId(record.resourceId);
  assertUtcTimestamp(record.updatedAt, "deletion fence updatedAt");
  return record as ResourceDeletionFenceV1;
}

export function parseJournal(value: unknown): ResourceDeletionJournalV1 {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new ResearchResourceStoreError("invalid-operational-record", "deletion journal must be an object");
  }
  const record = value as Record<string, unknown>;
  const allowed = new Set([
    "version", "resourceId", "deletionRevision", "expectedManifestRevision",
    "phase", "deletedAt", "snapshotIds", "updatedAt",
  ]);
  if (Object.keys(record).some((key) => !allowed.has(key))) {
    throw new ResearchResourceStoreError("invalid-operational-record", "deletion journal contains unexpected fields");
  }
  if (
    record.version !== 1 || typeof record.resourceId !== "string" ||
    !Number.isSafeInteger(record.deletionRevision) || (record.deletionRevision as number) < 1 ||
    !Number.isSafeInteger(record.expectedManifestRevision) || (record.expectedManifestRevision as number) < 1 ||
    typeof record.phase !== "string" ||
    !RESOURCE_DELETION_PHASES.includes(record.phase as ResourceDeletionPhaseV1) ||
    !Array.isArray(record.snapshotIds) || record.snapshotIds.length > MAX_OPERATIONAL_RECORDS
  ) {
    throw new ResearchResourceStoreError("invalid-operational-record", "deletion journal is invalid");
  }
  assertResourceId(record.resourceId);
  const snapshotIds = record.snapshotIds;
  for (const id of snapshotIds) {
    if (typeof id !== "string") throw new ResearchResourceStoreError("invalid-operational-record", "snapshot id is invalid");
    assertSnapshotId(id);
  }
  if (new Set(snapshotIds).size !== snapshotIds.length ||
      snapshotIds.some((id, index) => index > 0 && snapshotIds[index - 1]! >= id)) {
    throw new ResearchResourceStoreError("invalid-operational-record", "journal snapshot ids must be unique and sorted");
  }
  assertUtcTimestamp(record.deletedAt, "deletion journal deletedAt");
  assertUtcTimestamp(record.updatedAt, "deletion journal updatedAt");
  return record as unknown as ResourceDeletionJournalV1;
}

export function parseTombstone(value: unknown): ResourceTombstoneV1 {
  const record = requireStoreRecord(parseResourceTombstoneV1(value), "invalid-operational-record");
  assertResourceId(record.resourceId);
  return record;
}

export async function scanOperationalRecords<T>(input: {
  layout: StoreLayout;
  directory: PathIdentity;
  label: string;
  parse: (value: unknown) => T;
  idOf: (value: T) => string;
}): Promise<OperationalCollection<T>> {
  await assertStableLayout(input.layout);
  const names: string[] = [];
  for await (const entry of await opendir(input.directory.path)) {
    if (names.length >= MAX_OPERATIONAL_RECORDS) {
      throw new ResearchResourceStoreError("too-large", `${input.label} exceeds the record scan limit`);
    }
    names.push(entry.name);
  }
  const records = new Map<string, T>();
  const identities = new Map<string, PathIdentity>();
  for (const name of names.sort()) {
    if (/^\.tmp-[0-9]+-[a-f0-9]{24}$/.test(name)) continue;
    if (!name.endsWith(".json")) {
      throw new ResearchResourceStoreError("corrupt", `unexpected ${input.label} entry ${name}`);
    }
    const id = name.slice(0, -5);
    if (!SAFE_STORE_ID.test(id) || WINDOWS_DEVICE_IDS.test(id)) {
      throw new ResearchResourceStoreError("corrupt", `unsafe ${input.label} entry ${name}`);
    }
    const record = await readSafeFileWithIdentity({
      target: path.join(/* turbopackIgnore: true */ input.directory.path, name),
      rootRealPath: input.layout.rootRealPath,
      label: `${input.label} ${id}`,
      maxBytes: MAX_OPERATIONAL_RECORD_BYTES,
    });
    const parsed = input.parse(parseJson(record.bytes, `${input.label} ${id}`));
    if (input.idOf(parsed) !== id) {
      throw new ResearchResourceStoreError("corrupt", `${input.label} filename and id do not match`);
    }
    if (!Buffer.from(record.bytes).equals(Buffer.from(operationalBytes(parsed, `${input.label} ${id}`)))) {
      throw new ResearchResourceStoreError("corrupt", `${input.label} ${id} is not canonical JSON`);
    }
    records.set(id, parsed);
    identities.set(id, record.identity);
  }
  await assertStableDirectory(input.directory, input.label);
  return { records, identities };
}

export async function createOperationalRecord<T>(input: {
  layout: StoreLayout;
  directory: PathIdentity;
  collection: OperationalCollection<T>;
  id: string;
  value: T;
  label: string;
}): Promise<"created" | "existing"> {
  const bytes = operationalBytes(input.value, `${input.label} ${input.id}`);
  const existing = input.collection.records.get(input.id);
  if (existing !== undefined) {
    if (canonicalJson(existing) !== canonicalJson(input.value)) {
      throw new ResearchResourceStoreError("immutable-conflict", `${input.label} ${input.id} already exists`);
    }
    return "existing";
  }
  const result = await publishNoReplace({
    layout: input.layout,
    directory: input.directory,
    target: path.join(/* turbopackIgnore: true */ input.directory.path, `${input.id}.json`),
    bytes,
    label: `${input.label} ${input.id}`,
    maxBytes: MAX_OPERATIONAL_RECORD_BYTES,
    existingMismatchCode: "immutable-conflict",
  });
  const published = await readSafeFileWithIdentity({
    target: path.join(/* turbopackIgnore: true */ input.directory.path, `${input.id}.json`),
    rootRealPath: input.layout.rootRealPath,
    label: `${input.label} ${input.id}`,
    maxBytes: MAX_OPERATIONAL_RECORD_BYTES,
  });
  input.collection.records.set(input.id, structuredClone(input.value));
  input.collection.identities.set(input.id, published.identity);
  return result;
}

export async function replaceOperationalRecord<T>(input: {
  layout: StoreLayout;
  directory: PathIdentity;
  collection: OperationalCollection<T>;
  id: string;
  expected: T;
  value: T;
  label: string;
}): Promise<void> {
  const current = input.collection.records.get(input.id);
  const identity = input.collection.identities.get(input.id);
  if (current === undefined || !identity || canonicalJson(current) !== canonicalJson(input.expected)) {
    throw new ResearchResourceStoreError("revision-conflict", `${input.label} ${input.id} changed`);
  }
  const published = await publishReplace({
    layout: input.layout,
    directory: input.directory,
    target: path.join(/* turbopackIgnore: true */ input.directory.path, `${input.id}.json`),
    bytes: operationalBytes(input.value, `${input.label} ${input.id}`),
    expectedBytes: operationalBytes(input.expected, `${input.label} ${input.id}`),
    label: `${input.label} ${input.id}`,
    maxBytes: MAX_OPERATIONAL_RECORD_BYTES,
    expectedIdentity: identity,
  });
  input.collection.records.set(input.id, structuredClone(input.value));
  input.collection.identities.set(input.id, published);
}

export async function removeOperationalRecord<T>(input: {
  layout: StoreLayout;
  directory: PathIdentity;
  collection: OperationalCollection<T>;
  id: string;
  expected?: T;
  label: string;
}): Promise<boolean> {
  const current = input.collection.records.get(input.id);
  if (current === undefined) return false;
  const identity = input.collection.identities.get(input.id);
  if (!identity || (input.expected !== undefined && canonicalJson(current) !== canonicalJson(input.expected))) {
    throw new ResearchResourceStoreError("revision-conflict", `${input.label} ${input.id} changed`);
  }
  const disk = await readSafeFileWithIdentity({
    target: path.join(/* turbopackIgnore: true */ input.directory.path, `${input.id}.json`),
    rootRealPath: input.layout.rootRealPath,
    label: `${input.label} ${input.id}`,
    maxBytes: MAX_OPERATIONAL_RECORD_BYTES,
  });
  if (!sameIdentity(identity, disk.identity) ||
      !Buffer.from(disk.bytes).equals(Buffer.from(operationalBytes(current, `${input.label} ${input.id}`)))) {
    throw new ResearchResourceStoreError("revision-conflict", `${input.label} ${input.id} changed before deletion`);
  }
  await unlink(path.join(/* turbopackIgnore: true */ input.directory.path, `${input.id}.json`));
  await syncDirectory(input.directory.path);
  input.collection.records.delete(input.id);
  input.collection.identities.delete(input.id);
  return true;
}

export const NONTERMINAL_JOB_STATUSES = new Set<ResourceIngestJobV1["status"]>([
  "queued", "claimed", "paused_quota", "retry_wait",
]);

export function assertEmbeddingTaskTransition(
  expected: ResourceEmbeddingTaskRecordV1,
  next: ResourceEmbeddingTaskRecordV1,
): void {
  if (
    expected.resourceId !== next.resourceId
    || expected.snapshotId !== next.snapshotId
    || expected.lexicalRevision !== next.lexicalRevision
    || expected.providerId !== next.providerId
    || expected.modelId !== next.modelId
    || expected.dimensions !== next.dimensions
    || expected.modelRevision !== next.modelRevision
  ) {
    throw new ResearchResourceStoreError(
      "immutable-conflict",
      "embedding task identity cannot change",
    );
  }
  if (Date.parse(next.updatedAt) <= Date.parse(expected.updatedAt)) {
    throw new ResearchResourceStoreError("revision-conflict", "embedding task updatedAt must advance");
  }
  const allowed: Record<ResourceEmbeddingTaskRecordV1["status"], Set<ResourceEmbeddingTaskRecordV1["status"]>> = {
    queued: new Set(["building", "unavailable"]),
    building: new Set(["queued", "ready", "failed", "unavailable"]),
    ready: new Set(),
    failed: new Set(),
    unavailable: new Set(["queued"]),
  };
  if (!allowed[expected.status].has(next.status)) {
    throw new ResearchResourceStoreError("revision-conflict", "embedding task status transition is invalid");
  }
}

export function assertJobTransition(expected: ResourceIngestJobV1, next: ResourceIngestJobV1): void {
  if (
    expected.id !== next.id || expected.resourceId !== next.resourceId ||
    expected.resourceRevision !== next.resourceRevision ||
    expected.deletionRevision !== next.deletionRevision || expected.createdAt !== next.createdAt
  ) {
    throw new ResearchResourceStoreError("immutable-conflict", "job identity and captured revisions cannot change");
  }
  if (Date.parse(next.updatedAt) <= Date.parse(expected.updatedAt)) {
    throw new ResearchResourceStoreError("revision-conflict", "job updatedAt must advance");
  }
  if (!NONTERMINAL_JOB_STATUSES.has(expected.status)) {
    throw new ResearchResourceStoreError("revision-conflict", "terminal jobs cannot transition");
  }
  const allowed: Record<"queued" | "claimed" | "paused_quota" | "retry_wait", Set<ResourceIngestJobV1["status"]>> = {
    queued: new Set(["claimed", "cancelled"]),
    claimed: new Set(["claimed", "queued", "paused_quota", "retry_wait", "completed", "failed", "cancelled"]),
    paused_quota: new Set(["claimed", "cancelled"]),
    retry_wait: new Set(["claimed", "cancelled"]),
  };
  if (!allowed[expected.status as keyof typeof allowed].has(next.status)) {
    throw new ResearchResourceStoreError("revision-conflict", "job status transition is invalid");
  }
  if (next.attempt < expected.attempt || next.attempt > expected.attempt + 1) {
    throw new ResearchResourceStoreError("revision-conflict", "job attempt transition is invalid");
  }
  const stageIndex = RESOURCE_DELETION_PHASES.length + ["fetch", "snapshot", "extract", "publish_lexical"].indexOf(next.stage);
  const expectedStageIndex = RESOURCE_DELETION_PHASES.length + ["fetch", "snapshot", "extract", "publish_lexical"].indexOf(expected.stage);
  if (stageIndex < expectedStageIndex || stageIndex > expectedStageIndex + 1) {
    throw new ResearchResourceStoreError("revision-conflict", "job stage transition is invalid");
  }
  if (next.stage !== expected.stage && !(expected.status === "claimed" && next.status === "claimed")) {
    throw new ResearchResourceStoreError("revision-conflict", "only a claimed job may advance its stage");
  }
  if (next.status === "retry_wait" && next.attempt !== expected.attempt + 1) {
    throw new ResearchResourceStoreError("revision-conflict", "retry_wait must consume exactly one attempt");
  }
  if (next.status === "paused_quota" && next.attempt !== expected.attempt) {
    throw new ResearchResourceStoreError("revision-conflict", "paused_quota cannot consume an attempt");
  }
  if (next.status !== "retry_wait" && next.attempt !== expected.attempt && next.status !== "failed") {
    throw new ResearchResourceStoreError("revision-conflict", "only retry failure may consume an attempt");
  }
  if (next.status === "failed" && next.attempt !== expected.attempt + 1) {
    throw new ResearchResourceStoreError("revision-conflict", "a terminal failure must consume exactly one attempt");
  }
  if (next.status === "completed" && next.stage !== "publish_lexical") {
    throw new ResearchResourceStoreError("revision-conflict", "only lexical publication may complete a job");
  }
  if (next.status === "claimed") {
    if (Date.parse(next.availableAt) > Date.parse(next.updatedAt) ||
        Date.parse(next.lease!.expiresAt) <= Date.parse(next.updatedAt)) {
      throw new ResearchResourceStoreError("revision-conflict", "claimed job must be due with a future lease");
    }
  }
  if (expected.status === "claimed" && next.status === "queued" &&
      Date.parse(expected.lease!.expiresAt) > Date.parse(next.updatedAt)) {
    throw new ResearchResourceStoreError("revision-conflict", "an unexpired lease cannot be requeued");
  }
  if (expected.status === "claimed" && next.status === "claimed" &&
      expected.lease!.token !== next.lease!.token && Date.parse(expected.lease!.expiresAt) > Date.parse(next.updatedAt)) {
    throw new ResearchResourceStoreError("revision-conflict", "an unexpired claimed lease cannot be superseded");
  }
}

export function validateSnapshotInput(input: PublishResourceSnapshotInput): {
  snapshot: ResourceSnapshotV1;
  normalizedBlob: Uint8Array;
  rawBlob?: Uint8Array;
  recordBytes: Uint8Array;
} {
  const normalizedBlob = new Uint8Array(input.normalizedBlob);
  const rawBlob = input.rawBlob === undefined ? undefined : new Uint8Array(input.rawBlob);
  assertBlobSize(normalizedBlob, "normalized blob");
  if (rawBlob !== undefined) assertBlobSize(rawBlob, "raw blob");
  const snapshot = parseSnapshot(input.snapshot);
  if (normalizedBlob.byteLength !== snapshot.normalizedBytes ||
      sha256Digest(normalizedBlob) !== snapshot.normalizedBlobDigest) {
    throw new ResearchResourceStoreError("digest-mismatch", "normalized bytes do not match the snapshot");
  }
  if ((snapshot.rawBlobDigest === undefined) !== (rawBlob === undefined)) {
    throw new ResearchResourceStoreError("invalid-snapshot", "raw blob must be present exactly when rawBlobDigest is present");
  }
  if (snapshot.rawBlobDigest && rawBlob && sha256Digest(rawBlob) !== snapshot.rawBlobDigest) {
    throw new ResearchResourceStoreError("digest-mismatch", "raw bytes do not match the snapshot digest");
  }
  const recordBytes = new TextEncoder().encode(`${canonicalJson(snapshot)}\n`);
  if (recordBytes.byteLength > MAX_SNAPSHOT_RECORD_BYTES) {
    throw new ResearchResourceStoreError("too-large", "snapshot record exceeds 1 MiB");
  }
  return { snapshot, normalizedBlob, ...(rawBlob ? { rawBlob } : {}), recordBytes };
}

export async function publishSnapshotLocked(
  layout: StoreLayout,
  snapshots: Map<string, ResourceSnapshotV1>,
  input: PublishResourceSnapshotInput,
): Promise<{ created: boolean; snapshot: ResourceSnapshotV1 }> {
  const prepared = validateSnapshotInput(input);
  const existing = snapshots.get(prepared.snapshot.id);
  if (existing && canonicalJson(existing) !== canonicalJson(prepared.snapshot)) {
    throw new ResearchResourceStoreError("immutable-conflict", `snapshot ${prepared.snapshot.id} already exists with different content`);
  }
  await publishBlob(layout, prepared.snapshot.normalizedBlobDigest, prepared.normalizedBlob);
  if (prepared.snapshot.rawBlobDigest && prepared.rawBlob) {
    await publishBlob(layout, prepared.snapshot.rawBlobDigest, prepared.rawBlob);
  }
  const result = await publishNoReplace({
    layout,
    directory: layout.snapshots,
    target: snapshotFile(layout, prepared.snapshot.id),
    bytes: prepared.recordBytes,
    label: `snapshot ${prepared.snapshot.id}`,
    maxBytes: MAX_SNAPSHOT_RECORD_BYTES,
    existingMismatchCode: "immutable-conflict",
  });
  snapshots.set(prepared.snapshot.id, structuredClone(prepared.snapshot));
  return { created: result === "created", snapshot: structuredClone(prepared.snapshot) };
}

export async function collectUnreferencedBlobs(
  layout: StoreLayout,
  snapshots: Map<string, ResourceSnapshotV1>,
): Promise<string[]> {
  const referenced = new Set<string>();
  for (const snapshot of snapshots.values()) {
    referenced.add(snapshot.normalizedBlobDigest);
    if (snapshot.rawBlobDigest) referenced.add(snapshot.rawBlobDigest);
  }
  const shardNames: string[] = [];
  for await (const entry of await opendir(layout.sha256.path)) {
    shardNames.push(entry.name);
    if (shardNames.length > 256) {
      throw new ResearchResourceStoreError("too-large", "blob store exceeds the shard scan limit");
    }
  }
  const candidates: Array<{ digest: string; shard: PathIdentity; identity: PathIdentity }> = [];
  let scanned = 0;
  for (const shardName of shardNames.sort()) {
    if (!/^[a-f0-9]{2}$/.test(shardName)) {
      throw new ResearchResourceStoreError("corrupt", `unexpected blob shard ${shardName}`);
    }
    const shard = await ensureRealDirectory(
      path.join(/* turbopackIgnore: true */ layout.sha256.path, shardName),
      layout.rootRealPath,
      `blob shard ${shardName}`,
    );
    const names: string[] = [];
    for await (const entry of await opendir(shard.path)) {
      if (++scanned > MAX_OPERATIONAL_RECORDS) {
        throw new ResearchResourceStoreError("too-large", "blob store exceeds the record scan limit");
      }
      names.push(entry.name);
    }
    for (const digest of names.sort()) {
      if (/^\.tmp-[0-9]+-[a-f0-9]{24}$/.test(digest)) continue;
      if (!/^[a-f0-9]{64}$/.test(digest) || !digest.startsWith(shardName)) {
        throw new ResearchResourceStoreError("corrupt", `unexpected blob entry ${digest}`);
      }
      const record = await readSafeFileWithIdentity({
        target: path.join(/* turbopackIgnore: true */ shard.path, digest),
        rootRealPath: layout.rootRealPath,
        label: `blob ${digest}`,
        maxBytes: MAX_RESEARCH_RESOURCE_BLOB_BYTES,
      });
      if (sha256Digest(record.bytes) !== digest) {
        throw new ResearchResourceStoreError("digest-mismatch", `blob ${digest} is corrupt`);
      }
      if (!referenced.has(digest)) candidates.push({ digest, shard, identity: record.identity });
    }
  }
  const removed: string[] = [];
  for (const candidate of candidates) {
    await assertStableDirectory(candidate.shard, `blob shard ${candidate.digest.slice(0, 2)}`);
    const target = path.join(/* turbopackIgnore: true */ candidate.shard.path, candidate.digest);
    const current = await pathMetadata(target, `blob ${candidate.digest} is missing`);
    if (current.isSymbolicLink() || !current.isFile() || current.nlink !== 1 ||
        !sameIdentity(candidate.identity, current)) {
      throw new ResearchResourceStoreError("revision-conflict", `blob ${candidate.digest} changed before collection`);
    }
    await unlink(target);
    await syncDirectory(candidate.shard.path);
    removed.push(candidate.digest);
  }
  return removed;
}

export async function deleteSnapshotLocked(
  layout: StoreLayout,
  manifests: Map<string, ResourceManifestV1>,
  snapshots: Map<string, ResourceSnapshotV1>,
  snapshotId: string,
): Promise<{ deleted: boolean; removedBlobDigests: string[] }> {
  assertSnapshotId(snapshotId);
  if ([...manifests.values()].some((manifest) => manifest.currentSnapshotId === snapshotId)) {
    throw new ResearchResourceStoreError("snapshot-conflict", `snapshot ${snapshotId} is current for a resource manifest`);
  }
  const target = snapshots.get(snapshotId);
  if (!target) {
    return { deleted: false, removedBlobDigests: await collectUnreferencedBlobs(layout, snapshots) };
  }
  const current = await readSnapshotRecord(layout, snapshotId, false);
  if (!current || canonicalJson(current) !== canonicalJson(target)) {
    throw new ResearchResourceStoreError("corrupt", `snapshot ${snapshotId} changed during deletion accounting`);
  }
  // Validate the complete blob namespace before removing authoritative
  // snapshot metadata. A failed path/identity check therefore leaves the
  // snapshot readable, while a later crash after unlink is replayable GC.
  await collectUnreferencedBlobs(layout, snapshots);
  await assertStableDirectory(layout.snapshots, "snapshots");
  await unlink(snapshotFile(layout, snapshotId));
  await syncDirectory(layout.snapshots.path);
  snapshots.delete(snapshotId);
  const removedBlobDigests = await collectUnreferencedBlobs(layout, snapshots);
  return { deleted: true, removedBlobDigests };
}

export async function readSnapshotLocked(
  layout: StoreLayout,
  snapshotId: string,
): Promise<VerifiedResourceSnapshot> {
  assertSnapshotId(snapshotId);
  const snapshot = await readSnapshotRecord(layout, snapshotId, false);
  if (!snapshot) throw new ResearchResourceStoreError("missing", `snapshot ${snapshotId} is missing`);
  const normalizedBlob = await readBlob(layout, snapshot.normalizedBlobDigest);
  if (normalizedBlob.byteLength !== snapshot.normalizedBytes) {
    throw new ResearchResourceStoreError("digest-mismatch", `snapshot ${snapshotId} normalized byte length is corrupt`);
  }
  const rawBlob = snapshot.rawBlobDigest ? await readBlob(layout, snapshot.rawBlobDigest) : undefined;
  return { snapshot, normalizedBlob, ...(rawBlob === undefined ? {} : { rawBlob }) };
}

export async function withResearchResourceMaintenanceLock<T>(
  rootInput: string,
  operation: () => Promise<T>,
): Promise<T> {
  if (!path.isAbsolute(rootInput)) {
    throw new ResearchResourceStoreError("unsafe-path", "Research Resource store root must be absolute");
  }
  const root = path.resolve(/* turbopackIgnore: true */ rootInput);
  const layout = await ensureLayout(root);
  return withProcessIntentLock({
    intentsDirectory: layout.intents.path,
    label: "Research Resource store",
  }, async () => {
    await assertStableLayout(layout);
    return operation();
  });
}

async function purgeRestoreDisposableDirectory(
  layout: StoreLayout,
  directory: PathIdentity,
  label: string,
): Promise<number> {
  await assertStableLayout(layout);
  await assertStableDirectory(directory, label);
  const names: string[] = [];
  for await (const entry of await opendir(directory.path)) {
    if (names.length >= MAX_OPERATIONAL_RECORDS) {
      throw new ResearchResourceStoreError("too-large", `${label} exceeds the restore purge limit`);
    }
    names.push(entry.name);
  }

  let removed = 0;
  for (const name of names.sort()) {
    await assertStableLayout(layout);
    await assertStableDirectory(directory, label);
    const target = path.join(/* turbopackIgnore: true */ directory.path, name);
    const before = await pathMetadata(target, `${label} restore residue is missing`);
    if (before.isSymbolicLink()) {
      throw new ResearchResourceStoreError("symlink", `${label} restore residue is a symlink`);
    }
    if (!before.isFile()) {
      throw new ResearchResourceStoreError("unsafe-path", `${label} restore residue is not a regular file`);
    }
    if (before.nlink !== 1) {
      throw new ResearchResourceStoreError("unsafe-path", `${label} restore residue must have exactly one link`);
    }
    await assertSafeOwnership(target, before, `Research Resource ${label} restore residue`);
    let handle: FileHandle;
    try {
      handle = await open(target, readFlags());
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ELOOP") {
        throw new ResearchResourceStoreError("symlink", `${label} restore residue is a symlink`);
      }
      throw error;
    }
    try {
      const opened = await handle.stat();
      const after = await pathMetadata(target, `${label} restore residue is missing`);
      if (
        !opened.isFile()
        || opened.nlink !== 1
        || after.isSymbolicLink()
        || !after.isFile()
        || after.nlink !== 1
        || !sameIdentity(before, opened)
        || !sameIdentity(opened, after)
      ) {
        throw new ResearchResourceStoreError("symlink", `${label} restore residue identity changed`);
      }
      const resolved = await realpath(target);
      if (!isContained(layout.rootRealPath, resolved)) {
        throw new ResearchResourceStoreError("symlink", `${label} restore residue escapes the store root`);
      }
    } finally {
      await handle.close();
    }
    await assertStableDirectory(directory, label);
    const current = await pathMetadata(target, `${label} restore residue is missing`);
    if (current.isSymbolicLink() || !current.isFile() || current.nlink !== 1 || !sameIdentity(before, current)) {
      throw new ResearchResourceStoreError("symlink", `${label} restore residue changed before deletion`);
    }
    await unlink(target);
    await syncDirectory(directory.path);
    removed += 1;
  }
  await assertStableLayout(layout);
  return removed;
}

/**
 * Restore owns jobs, failures, and deletion journals as disposable state. This
 * purge deliberately does not parse their bytes, but still refuses links,
 * foreign ownership, directory swaps, and escapes before unlinking anything.
 */
export async function purgeResearchResourceRestoreDisposableState(
  rootInput: string,
): Promise<{ jobs: number; failures: number; deletions: number }> {
  if (!path.isAbsolute(rootInput)) {
    throw new ResearchResourceStoreError("unsafe-path", "Research Resource store root must be absolute");
  }
  const root = path.resolve(/* turbopackIgnore: true */ rootInput);
  return withResearchResourceMaintenanceLock(root, async () => {
    const layout = await ensureLayout(root);
    await assertStableLayout(layout);
    return {
      jobs: await purgeRestoreDisposableDirectory(layout, layout.jobs, "jobs"),
      failures: await purgeRestoreDisposableDirectory(layout, layout.failures, "failures"),
      deletions: await purgeRestoreDisposableDirectory(layout, layout.deletions, "deletions"),
    };
  });
}
