import { opendir, unlink } from "node:fs/promises";
import type {
  ResourceManifestV1,
  ResourceSnapshotV1,
} from "../research-resource-contracts.ts";
import { canonicalJson } from "../research-protocol/digest.ts";
import { syncDirectory } from "./atomic-write.ts";
import {
  assertResourceId,
  assertStableDirectory,
  assertStableLayout,
  manifestFile,
  MAX_MANIFEST_RECORD_BYTES,
  MAX_MANIFEST_RECORDS,
  MAX_SNAPSHOT_RECORD_BYTES,
  MAX_SNAPSHOT_RECORDS,
  parseJson,
  parseManifest,
  parseSnapshot,
  publishNoReplace,
  publishReplace,
  readBlob,
  readSafeFile,
  readSafeFileWithIdentity,
  ResearchResourceStoreError,
  SAFE_STORE_ID,
  sameIdentity,
  snapshotFile,
  WINDOWS_DEVICE_IDS,
  type PathIdentity,
  type StoreLayout,
} from "./research-resource-fs.ts";
import type { ManifestCatalogCompatibilityOperation } from "./research-resource-store-types.ts";

export async function readManifestRecord(
  layout: StoreLayout,
  resourceId: string,
  missingAsNull: boolean,
): Promise<ResourceManifestV1 | null> {
  return (await readManifestRecordWithIdentity(layout, resourceId, missingAsNull))?.manifest ?? null;
}

export async function readManifestRecordWithIdentity(
  layout: StoreLayout,
  resourceId: string,
  missingAsNull: boolean,
): Promise<{ manifest: ResourceManifestV1; identity: PathIdentity } | null> {
  try {
    const record = await readSafeFileWithIdentity({
      target: manifestFile(layout, resourceId),
      rootRealPath: layout.rootRealPath,
      label: `manifest ${resourceId}`,
      maxBytes: MAX_MANIFEST_RECORD_BYTES,
    });
    const { bytes } = record;
    const manifest = parseManifest(parseJson(bytes, `manifest ${resourceId}`));
    if (manifest.id !== resourceId) {
      throw new ResearchResourceStoreError("corrupt", "manifest filename and id do not match");
    }
    const canonicalBytes = new TextEncoder().encode(`${canonicalJson(manifest)}\n`);
    if (!Buffer.from(bytes).equals(Buffer.from(canonicalBytes))) {
      throw new ResearchResourceStoreError(
        "corrupt",
        `manifest ${resourceId} is not canonical JSON`,
      );
    }
    return { manifest, identity: record.identity };
  } catch (error) {
    if (
      missingAsNull &&
      error instanceof ResearchResourceStoreError &&
      error.code === "missing"
    ) {
      return null;
    }
    throw error;
  }
}

export async function scanManifests(layout: StoreLayout): Promise<{
  records: Map<string, ResourceManifestV1>;
  identities: Map<string, PathIdentity>;
}> {
  await assertStableLayout(layout);
  const records = new Map<string, ResourceManifestV1>();
  const identities = new Map<string, PathIdentity>();
  const names: string[] = [];
  for await (const entry of await opendir(layout.manifests.path)) {
    if (names.length >= MAX_MANIFEST_RECORDS) {
      throw new ResearchResourceStoreError(
        "too-large",
        `manifest catalog exceeds the ${MAX_MANIFEST_RECORDS} record scan limit`,
      );
    }
    names.push(entry.name);
  }
  for (const name of names.sort()) {
    if (/^\.tmp-[0-9]+-[a-f0-9]{24}$/.test(name)) continue;
    if (!name.endsWith(".json")) {
      throw new ResearchResourceStoreError("corrupt", `unexpected manifest entry ${name}`);
    }
    const id = name.slice(0, -".json".length);
    if (!SAFE_STORE_ID.test(id) || WINDOWS_DEVICE_IDS.test(id)) {
      throw new ResearchResourceStoreError("corrupt", `unsafe manifest entry ${name}`);
    }
    const record = await readManifestRecordWithIdentity(layout, id, false);
    if (!record) throw new ResearchResourceStoreError("corrupt", `manifest ${id} vanished`);
    records.set(id, record.manifest);
    identities.set(id, record.identity);
  }
  const canonicalOwners = new Map<string, string>();
  const legacyOwners = new Map<string, string>();
  for (const manifest of records.values()) {
    const canonicalOwner = canonicalOwners.get(manifest.canonicalIdentity);
    if (canonicalOwner) {
      throw new ResearchResourceStoreError(
        "identity-conflict",
        `canonicalIdentity is owned by both ${canonicalOwner} and ${manifest.id}`,
      );
    }
    canonicalOwners.set(manifest.canonicalIdentity, manifest.id);
    if (manifest.legacySavedLink) {
      const legacyOwner = legacyOwners.get(manifest.legacySavedLink.id);
      if (legacyOwner) {
        throw new ResearchResourceStoreError(
          "identity-conflict",
          `legacy saved-link id is owned by both ${legacyOwner} and ${manifest.id}`,
        );
      }
      legacyOwners.set(manifest.legacySavedLink.id, manifest.id);
    }
  }
  await assertStableDirectory(layout.manifests, "manifests");
  return { records, identities };
}

export function assertUniqueManifest(
  records: Map<string, ResourceManifestV1>,
  candidate: ResourceManifestV1,
): void {
  for (const existing of records.values()) {
    if (existing.id === candidate.id) continue;
    if (existing.canonicalIdentity === candidate.canonicalIdentity) {
      throw new ResearchResourceStoreError(
        "identity-conflict",
        "canonicalIdentity already belongs to another resource",
      );
    }
    if (
      candidate.legacySavedLink &&
      existing.legacySavedLink?.id === candidate.legacySavedLink.id
    ) {
      throw new ResearchResourceStoreError(
        "identity-conflict",
        "legacy saved-link id already belongs to another resource",
      );
    }
  }
}

export async function readSnapshotRecord(
  layout: StoreLayout,
  snapshotId: string,
  missingAsNull: boolean,
): Promise<ResourceSnapshotV1 | null> {
  try {
    const bytes = await readSafeFile({
      target: snapshotFile(layout, snapshotId),
      rootRealPath: layout.rootRealPath,
      label: `snapshot ${snapshotId}`,
      maxBytes: MAX_SNAPSHOT_RECORD_BYTES,
    });
    const snapshot = parseSnapshot(parseJson(bytes, `snapshot ${snapshotId}`));
    if (snapshot.id !== snapshotId) {
      throw new ResearchResourceStoreError("corrupt", "snapshot filename and id do not match");
    }
    const canonicalBytes = new TextEncoder().encode(`${canonicalJson(snapshot)}\n`);
    if (!Buffer.from(bytes).equals(Buffer.from(canonicalBytes))) {
      throw new ResearchResourceStoreError(
        "corrupt",
        `snapshot ${snapshotId} is not canonical immutable JSON`,
      );
    }
    return snapshot;
  } catch (error) {
    if (
      missingAsNull &&
      error instanceof ResearchResourceStoreError &&
      error.code === "missing"
    ) {
      return null;
    }
    throw error;
  }
}

export async function scanSnapshots(layout: StoreLayout): Promise<Map<string, ResourceSnapshotV1>> {
  await assertStableLayout(layout);
  const records = new Map<string, ResourceSnapshotV1>();
  const names: string[] = [];
  for await (const entry of await opendir(layout.snapshots.path)) {
    if (names.length >= MAX_SNAPSHOT_RECORDS) {
      throw new ResearchResourceStoreError(
        "too-large",
        `snapshot store exceeds the ${MAX_SNAPSHOT_RECORDS} record scan limit`,
      );
    }
    names.push(entry.name);
  }
  for (const name of names.sort()) {
    if (name.startsWith(".tmp-")) continue;
    if (!name.endsWith(".json")) {
      throw new ResearchResourceStoreError("corrupt", `unexpected snapshot entry ${name}`);
    }
    const id = name.slice(0, -".json".length);
    if (!SAFE_STORE_ID.test(id) || WINDOWS_DEVICE_IDS.test(id)) {
      throw new ResearchResourceStoreError("corrupt", `unsafe snapshot entry ${name}`);
    }
    const snapshot = await readSnapshotRecord(layout, id, false);
    if (!snapshot) throw new ResearchResourceStoreError("corrupt", `snapshot ${id} vanished`);
    records.set(id, snapshot);
  }
  await assertStableDirectory(layout.snapshots, "snapshots");
  return records;
}

export async function verifyCurrentSnapshot(
  layout: StoreLayout,
  manifest: ResourceManifestV1,
): Promise<void> {
  if (!manifest.currentSnapshotId) return;
  try {
    const snapshot = await readSnapshotRecord(layout, manifest.currentSnapshotId, false);
    if (
      !snapshot ||
      snapshot.resourceId !== manifest.id ||
      snapshot.resourceRevision !== manifest.revision
    ) {
      throw new ResearchResourceStoreError(
        "snapshot-conflict",
        "current snapshot does not match the manifest resource and revision",
      );
    }
    const normalizedBlob = await readBlob(layout, snapshot.normalizedBlobDigest);
    if (normalizedBlob.byteLength !== snapshot.normalizedBytes) {
      throw new ResearchResourceStoreError(
        "snapshot-conflict",
        "current snapshot normalized byte length is corrupt",
      );
    }
    if (snapshot.rawBlobDigest) await readBlob(layout, snapshot.rawBlobDigest);
  } catch (error) {
    if (error instanceof ResearchResourceStoreError && error.code === "snapshot-conflict") {
      throw error;
    }
    throw new ResearchResourceStoreError(
      "snapshot-conflict",
      "current snapshot could not be verified",
      { cause: error },
    );
  }
}

export function manifestBytes(manifest: ResourceManifestV1): Uint8Array {
  const bytes = new TextEncoder().encode(`${canonicalJson(manifest)}\n`);
  if (bytes.byteLength > MAX_MANIFEST_RECORD_BYTES) {
    throw new ResearchResourceStoreError("too-large", "manifest record exceeds 1 MiB");
  }
  return bytes;
}

export function detachedManifest(manifest: ResourceManifestV1): ResourceManifestV1 {
  return structuredClone(manifest);
}

export function sortedDetachedManifests(
  records: Map<string, ResourceManifestV1>,
): ResourceManifestV1[] {
  return [...records.values()]
    .sort(
      (left, right) =>
        right.updatedAt.localeCompare(left.updatedAt) || left.id.localeCompare(right.id),
    )
    .map(detachedManifest);
}

export function parseExpectedRevision(expectedRevision: number): void {
  if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 1) {
    throw new ResearchResourceStoreError(
      "revision-conflict",
      "expectedRevision must be a positive safe integer",
    );
  }
}

export function assertNextRevision(
  existing: ResourceManifestV1,
  manifest: ResourceManifestV1,
  expectedRevision: number,
): void {
  if (existing.revision !== expectedRevision) {
    throw new ResearchResourceStoreError(
      "revision-conflict",
      "manifest revision changed before the update",
    );
  }
  if (manifest.revision !== expectedRevision + 1) {
    throw new ResearchResourceStoreError(
      "revision-conflict",
      "next manifest revision must increment expectedRevision exactly once",
    );
  }
  if (Date.parse(manifest.updatedAt) <= Date.parse(existing.updatedAt)) {
    throw new ResearchResourceStoreError(
      "revision-conflict",
      "updatedAt must advance on every manifest revision",
    );
  }
}

export async function createManifestLocked(
  layout: StoreLayout,
  records: Map<string, ResourceManifestV1>,
  identities: Map<string, PathIdentity>,
  inputManifest: ResourceManifestV1,
): Promise<{ created: boolean; manifest: ResourceManifestV1 }> {
  const prepared = await validateManifestCreate(layout, records, inputManifest);
  if (prepared.existing) {
    return { created: false, manifest: detachedManifest(prepared.manifest) };
  }
  const manifest = prepared.manifest;
  const result = await publishNoReplace({
    layout,
    directory: layout.manifests,
    target: manifestFile(layout, manifest.id),
    bytes: prepared.recordBytes,
    label: `manifest ${manifest.id}`,
    maxBytes: MAX_MANIFEST_RECORD_BYTES,
    existingMismatchCode: "immutable-conflict",
  });
  records.set(manifest.id, detachedManifest(manifest));
  const published = await readManifestRecordWithIdentity(layout, manifest.id, false);
  if (!published) throw new ResearchResourceStoreError("corrupt", `manifest ${manifest.id} vanished`);
  identities.set(manifest.id, published.identity);
  return { created: result === "created", manifest: detachedManifest(manifest) };
}

export async function validateManifestCreate(
  layout: StoreLayout,
  records: Map<string, ResourceManifestV1>,
  inputManifest: ResourceManifestV1,
): Promise<{
  manifest: ResourceManifestV1;
  recordBytes: Uint8Array;
  existing: boolean;
}> {
  const manifest = parseManifest(inputManifest);
  if (manifest.revision !== 1) {
    throw new ResearchResourceStoreError(
      "revision-conflict",
      "new manifests must start at revision 1",
    );
  }
  const recordBytes = manifestBytes(manifest);
  const existing = records.get(manifest.id);
  if (existing) {
    if (canonicalJson(existing) === canonicalJson(manifest)) {
      assertUniqueManifest(records, manifest);
      await verifyCurrentSnapshot(layout, manifest);
      return { manifest, recordBytes, existing: true };
    }
    throw new ResearchResourceStoreError(
      "immutable-conflict",
      `manifest ${manifest.id} already exists with different content`,
    );
  }
  assertUniqueManifest(records, manifest);
  await verifyCurrentSnapshot(layout, manifest);
  return { manifest, recordBytes, existing: false };
}

export async function updateManifestLocked(
  layout: StoreLayout,
  records: Map<string, ResourceManifestV1>,
  identities: Map<string, PathIdentity>,
  input: { id: string; expectedRevision: number; manifest: ResourceManifestV1 },
): Promise<ResourceManifestV1> {
  const prepared = await validateManifestUpdate(layout, records, input);
  return publishPreparedManifestUpdate(layout, records, identities, prepared);
}

export async function publishPreparedManifestUpdate(
  layout: StoreLayout,
  records: Map<string, ResourceManifestV1>,
  identities: Map<string, PathIdentity>,
  prepared: {
    existing: ResourceManifestV1;
    manifest: ResourceManifestV1;
    recordBytes: Uint8Array;
  },
): Promise<ResourceManifestV1> {
  const { existing, manifest } = prepared;
  const expectedIdentity = identities.get(manifest.id);
  if (!expectedIdentity) {
    throw new ResearchResourceStoreError("corrupt", `manifest ${manifest.id} identity is missing`);
  }
  const publishedIdentity = await publishReplace({
    layout,
    directory: layout.manifests,
    target: manifestFile(layout, manifest.id),
    bytes: prepared.recordBytes,
    expectedBytes: manifestBytes(existing),
    label: `manifest ${manifest.id}`,
    maxBytes: MAX_MANIFEST_RECORD_BYTES,
    expectedIdentity,
  });
  records.set(manifest.id, detachedManifest(manifest));
  identities.set(manifest.id, publishedIdentity);
  return detachedManifest(manifest);
}

export async function validateManifestUpdate(
  layout: StoreLayout,
  records: Map<string, ResourceManifestV1>,
  input: { id: string; expectedRevision: number; manifest: ResourceManifestV1 },
): Promise<{
  existing: ResourceManifestV1;
  manifest: ResourceManifestV1;
  recordBytes: Uint8Array;
}> {
  assertResourceId(input.id);
  parseExpectedRevision(input.expectedRevision);
  const manifest = parseManifest(input.manifest);
  if (manifest.id !== input.id) {
    throw new ResearchResourceStoreError("immutable-conflict", "manifest id cannot change");
  }
  const existing = records.get(input.id);
  if (!existing) {
    throw new ResearchResourceStoreError("missing", `manifest ${input.id} is missing`);
  }
  assertNextRevision(existing, manifest, input.expectedRevision);
  if (
    manifest.id !== existing.id ||
    manifest.canonicalIdentity !== existing.canonicalIdentity ||
    manifest.createdAt !== existing.createdAt ||
    canonicalJson(manifest.legacySavedLink ?? null) !==
      canonicalJson(existing.legacySavedLink ?? null)
  ) {
    throw new ResearchResourceStoreError(
      "immutable-conflict",
      "manifest identity, creation time, and legacy origin cannot change",
    );
  }
  assertUniqueManifest(records, manifest);
  await verifyCurrentSnapshot(layout, manifest);
  return { existing, manifest, recordBytes: manifestBytes(manifest) };
}

export async function assertCompatibilityDeletion(
  layout: StoreLayout,
  records: Map<string, ResourceManifestV1>,
  inputExpected: ResourceManifestV1,
): Promise<ResourceManifestV1> {
  const expected = parseManifest(inputExpected);
  const existing = records.get(expected.id);
  if (!existing) {
    throw new ResearchResourceStoreError("missing", `manifest ${expected.id} is missing`);
  }
  if (canonicalJson(existing) !== canonicalJson(expected)) {
    throw new ResearchResourceStoreError(
      "revision-conflict",
      `manifest ${expected.id} changed before compatibility deletion`,
    );
  }
  if (!existing.legacySavedLink) {
    throw new ResearchResourceStoreError(
      "immutable-conflict",
      "compatibility deletion requires a legacy saved-link origin",
    );
  }
  if (existing.currentSnapshotId) {
    throw new ResearchResourceStoreError(
      "snapshot-conflict",
      "compatibility deletion cannot remove a current snapshot owner",
    );
  }
  if (existing.ingest.desired || existing.ingest.state !== "metadata_only") {
    throw new ResearchResourceStoreError(
      "immutable-conflict",
      "compatibility deletion is limited to metadata-only resources not desired for ingest",
    );
  }
  const snapshots = await scanSnapshots(layout);
  if ([...snapshots.values()].some((snapshot) => snapshot.resourceId === existing.id)) {
    throw new ResearchResourceStoreError(
      "snapshot-conflict",
      "compatibility deletion cannot remove a resource referenced by a snapshot",
    );
  }
  return existing;
}

export async function deleteCompatibilityManifestLocked(
  layout: StoreLayout,
  records: Map<string, ResourceManifestV1>,
  identities: Map<string, PathIdentity>,
  expectedManifest: ResourceManifestV1,
): Promise<{ deleted: true; manifest: ResourceManifestV1 }> {
  const existing = await assertCompatibilityDeletion(layout, records, expectedManifest);
  const expectedIdentity = identities.get(existing.id);
  if (!expectedIdentity) {
    throw new ResearchResourceStoreError("corrupt", `manifest ${existing.id} identity is missing`);
  }
  await assertStableDirectory(layout.manifests, "manifests");
  const current = await readSafeFileWithIdentity({
    target: manifestFile(layout, existing.id),
    rootRealPath: layout.rootRealPath,
    label: `manifest ${existing.id}`,
    maxBytes: MAX_MANIFEST_RECORD_BYTES,
  });
  if (
    !sameIdentity(current.identity, expectedIdentity) ||
    !Buffer.from(current.bytes).equals(Buffer.from(manifestBytes(existing)))
  ) {
    throw new ResearchResourceStoreError(
      "revision-conflict",
      `manifest ${existing.id} changed before compatibility deletion`,
    );
  }
  await unlink(manifestFile(layout, existing.id));
  await syncDirectory(layout.manifests.path);
  records.delete(existing.id);
  identities.delete(existing.id);
  return { deleted: true, manifest: detachedManifest(existing) };
}

export async function replaceCompatibilityManifestLocked(
  layout: StoreLayout,
  records: Map<string, ResourceManifestV1>,
  identities: Map<string, PathIdentity>,
  input: { expectedManifest: ResourceManifestV1; manifest: ResourceManifestV1 },
): Promise<ResourceManifestV1> {
  const prepared = await validateCompatibilityReplacement(layout, records, input);
  const { existing, manifest, recordBytes } = prepared;
  const expectedIdentity = identities.get(existing.id);
  if (!expectedIdentity) {
    throw new ResearchResourceStoreError("corrupt", `manifest ${existing.id} identity is missing`);
  }
  const publishedIdentity = await publishReplace({
    layout,
    directory: layout.manifests,
    target: manifestFile(layout, manifest.id),
    bytes: recordBytes,
    expectedBytes: manifestBytes(existing),
    label: `manifest ${manifest.id}`,
    maxBytes: MAX_MANIFEST_RECORD_BYTES,
    expectedIdentity,
  });
  records.set(manifest.id, detachedManifest(manifest));
  identities.set(manifest.id, publishedIdentity);
  return detachedManifest(manifest);
}

export async function validateCompatibilityReplacement(
  layout: StoreLayout,
  records: Map<string, ResourceManifestV1>,
  input: { expectedManifest: ResourceManifestV1; manifest: ResourceManifestV1 },
): Promise<{
  existing: ResourceManifestV1;
  manifest: ResourceManifestV1;
  recordBytes: Uint8Array;
}> {
  const existing = await assertCompatibilityDeletion(layout, records, input.expectedManifest);
  const manifest = parseManifest(input.manifest);
  if (manifest.id !== existing.id) {
    throw new ResearchResourceStoreError(
      "immutable-conflict",
      "compatibility replacement cannot change the manifest id",
    );
  }
  assertNextRevision(existing, manifest, existing.revision);
  if (
    !manifest.legacySavedLink ||
    manifest.currentSnapshotId ||
    manifest.ingest.desired ||
    manifest.ingest.state !== "metadata_only"
  ) {
    throw new ResearchResourceStoreError(
      "immutable-conflict",
      "compatibility replacement must remain an unreferenced metadata-only saved link",
    );
  }
  const replacementRecords = new Map(records);
  replacementRecords.delete(existing.id);
  assertUniqueManifest(replacementRecords, manifest);
  await verifyCurrentSnapshot(layout, manifest);
  const recordBytes = manifestBytes(manifest);
  return { existing, manifest, recordBytes };
}

export async function preflightCompatibilityMutation(
  layout: StoreLayout,
  records: Map<string, ResourceManifestV1>,
  operations: readonly ManifestCatalogCompatibilityOperation[],
): Promise<void> {
  if (operations.length > MAX_MANIFEST_RECORDS) {
    throw new ResearchResourceStoreError(
      "too-large",
      `compatibility mutation exceeds the ${MAX_MANIFEST_RECORDS} operation limit`,
    );
  }
  const simulated = new Map(
    [...records].map(([id, manifest]) => [id, detachedManifest(manifest)]),
  );
  for (const operation of operations) {
    switch (operation.kind) {
      case "create": {
        const prepared = await validateManifestCreate(layout, simulated, operation.manifest);
        simulated.set(prepared.manifest.id, detachedManifest(prepared.manifest));
        break;
      }
      case "update": {
        const prepared = await validateManifestUpdate(layout, simulated, operation);
        simulated.set(prepared.manifest.id, detachedManifest(prepared.manifest));
        break;
      }
      case "replace": {
        const prepared = await validateCompatibilityReplacement(layout, simulated, operation);
        simulated.set(prepared.manifest.id, detachedManifest(prepared.manifest));
        break;
      }
      case "delete": {
        const existing = await assertCompatibilityDeletion(
          layout,
          simulated,
          operation.expectedManifest,
        );
        simulated.delete(existing.id);
        break;
      }
    }
  }
}
