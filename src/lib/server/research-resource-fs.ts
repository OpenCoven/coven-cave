import { constants } from "node:fs";
import {
  link,
  lstat,
  mkdir,
  open,
  realpath,
  rename,
  rm,
  type FileHandle,
} from "node:fs/promises";
import path from "node:path";
import { randomBytes } from "node:crypto";

import {
  parseResourceManifestV1,
  parseResourceSnapshotV1,
  type ResourceManifestV1,
  type ResourceSnapshotV1,
} from "../research-resource-contracts.ts";
import type { ProtocolParseResult } from "../research-protocol/common.ts";
import { sha256Digest } from "../research-protocol/digest.ts";
import { assertExclusivePathOwnership } from "./client-v1/path-ownership.ts";
import { syncDirectory, writeAllFileBytes } from "./atomic-write.ts";

export const MAX_RESEARCH_RESOURCE_BLOB_BYTES = 512 * 1024 * 1024;
export const MAX_RESEARCH_RESOURCE_MANIFESTS = 100_000;
export const MAX_SNAPSHOT_RECORD_BYTES = 1024 * 1024;
export const MAX_SNAPSHOT_RECORDS = 100_000;
export const MAX_MANIFEST_RECORD_BYTES = 1024 * 1024;
export const MAX_MANIFEST_RECORDS = MAX_RESEARCH_RESOURCE_MANIFESTS;
export const MAX_OPERATIONAL_RECORD_BYTES = 1024 * 1024;
export const MAX_OPERATIONAL_RECORDS = 100_000;
export const DIRECTORY_MODE = 0o700;
export const FILE_MODE = 0o600;
export const SAFE_STORE_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;
export const WINDOWS_DEVICE_IDS = /^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])$/i;

export class ResearchResourceStoreError extends Error {
  readonly code:
    | "invalid-id"
    | "invalid-manifest"
    | "invalid-snapshot"
    | "invalid-operational-record"
    | "digest-mismatch"
    | "immutable-conflict"
    | "revision-conflict"
    | "identity-conflict"
    | "snapshot-conflict"
    | "missing"
    | "too-large"
    | "symlink"
    | "unsafe-path"
    | "corrupt";

  constructor(
    code: ResearchResourceStoreError["code"],
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = "ResearchResourceStoreError";
    this.code = code;
  }
}

export async function assertSafeOwnership(
  candidate: string,
  metadata: Parameters<typeof assertExclusivePathOwnership>[1],
  label: string,
): Promise<void> {
  try {
    await assertExclusivePathOwnership(candidate, metadata, label);
  } catch (error) {
    if (error instanceof ResearchResourceStoreError) throw error;
    throw new ResearchResourceStoreError(
      "unsafe-path",
      `${label} ownership is unsafe`,
      { cause: error },
    );
  }
}

export type PathIdentity = {
  path: string;
  dev: number | bigint;
  ino: number | bigint;
};

export type StoreLayout = {
  root: PathIdentity;
  rootRealPath: string;
  manifests: PathIdentity;
  snapshots: PathIdentity;
  blobs: PathIdentity;
  sha256: PathIdentity;
  locks: PathIdentity;
  intents: PathIdentity;
  jobs: PathIdentity;
  embeddingTasks: PathIdentity;
  failures: PathIdentity;
  fences: PathIdentity;
  deletions: PathIdentity;
  tombstones: PathIdentity;
};

export function pathIdentity(
  candidate: string,
  metadata: { dev: number | bigint; ino: number | bigint },
): PathIdentity {
  return { path: candidate, dev: metadata.dev, ino: metadata.ino };
}

export function sameIdentity(
  left: Pick<PathIdentity, "dev" | "ino">,
  right: Pick<PathIdentity, "dev" | "ino">,
): boolean {
  return left.dev === right.dev && left.ino === right.ino;
}

export function isContained(root: string, candidate: string): boolean {
  const relative = path.relative(root, candidate);
  return (
    relative === "" ||
    (relative !== ".." &&
      !relative.startsWith(`..${path.sep}`) &&
      !path.isAbsolute(relative))
  );
}

export function assertStoreId(value: string, label: string): void {
  if (!SAFE_STORE_ID.test(value) || WINDOWS_DEVICE_IDS.test(value)) {
    throw new ResearchResourceStoreError(
      "invalid-id",
      `${label} id is not a safe cross-platform store path segment`,
    );
  }
}

export function assertSnapshotId(value: string): void {
  assertStoreId(value, "snapshot");
}

export function assertResourceId(value: string): void {
  assertStoreId(value, "resource");
}

export function assertBlobSize(bytes: Uint8Array, label: string): void {
  if (bytes.byteLength > MAX_RESEARCH_RESOURCE_BLOB_BYTES) {
    throw new ResearchResourceStoreError(
      "too-large",
      `${label} exceeds the 512 MiB Research Resource blob limit`,
    );
  }
}

export function assertPrivateMode(mode: number, expected: number, label: string): void {
  if (process.platform === "win32") return;
  if ((mode & 0o777) !== expected) {
    throw new ResearchResourceStoreError(
      "unsafe-path",
      `${label} permissions must be ${expected.toString(8)}`,
    );
  }
}

export async function pathMetadata(candidate: string, missingMessage: string) {
  try {
    return await lstat(candidate);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      throw new ResearchResourceStoreError("missing", missingMessage);
    }
    throw error;
  }
}

export async function ensureRealDirectory(
  candidate: string,
  rootRealPath: string | null,
  label: string,
): Promise<PathIdentity> {
  let created = false;
  try {
    await mkdir(candidate, { mode: DIRECTORY_MODE });
    created = true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
  }
  const before = await pathMetadata(candidate, `${label} directory is missing`);
  if (before.isSymbolicLink()) {
    throw new ResearchResourceStoreError("symlink", `${label} directory is a symlink`);
  }
  if (!before.isDirectory()) {
    throw new ResearchResourceStoreError("unsafe-path", `${label} path is not a directory`);
  }
  await assertSafeOwnership(candidate, before, `Research Resource ${label} directory`);
  const resolved = await realpath(candidate);
  if (rootRealPath !== null && !isContained(rootRealPath, resolved)) {
    throw new ResearchResourceStoreError("symlink", `${label} directory escapes the store root`);
  }
  const after = await lstat(candidate);
  if (!sameIdentity(before, after)) {
    throw new ResearchResourceStoreError("symlink", `${label} directory identity changed`);
  }
  assertPrivateMode(after.mode, DIRECTORY_MODE, `${label} directory`);
  if (created) await syncDirectory(path.dirname(candidate));
  return pathIdentity(candidate, after);
}

export async function assertStableDirectory(entry: PathIdentity, label: string): Promise<void> {
  const current = await pathMetadata(entry.path, `${label} directory is missing`);
  if (current.isSymbolicLink() || !current.isDirectory() || !sameIdentity(entry, current)) {
    throw new ResearchResourceStoreError("symlink", `${label} directory identity changed`);
  }
  await assertSafeOwnership(entry.path, current, `Research Resource ${label} directory`);
  assertPrivateMode(current.mode, DIRECTORY_MODE, `${label} directory`);
}

export function noFollowFlag(): number {
  return process.platform === "win32" || typeof constants.O_NOFOLLOW !== "number"
    ? 0
    : constants.O_NOFOLLOW;
}

export function readFlags(): number {
  return constants.O_RDONLY | noFollowFlag();
}

export function exclusiveWriteFlags(): number {
  return constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | noFollowFlag();
}

export async function readSafeFileWithIdentity(input: {
  target: string;
  rootRealPath: string;
  label: string;
  maxBytes: number;
}): Promise<{ bytes: Uint8Array; identity: PathIdentity }> {
  const before = await pathMetadata(input.target, `${input.label} is missing`);
  if (before.isSymbolicLink()) {
    throw new ResearchResourceStoreError("symlink", `${input.label} is a symlink`);
  }
  if (!before.isFile()) {
    throw new ResearchResourceStoreError("unsafe-path", `${input.label} is not a regular file`);
  }
  if (before.nlink !== 1) {
    throw new ResearchResourceStoreError("unsafe-path", `${input.label} must have exactly one link`);
  }
  if (before.size > input.maxBytes) {
    throw new ResearchResourceStoreError("too-large", `${input.label} exceeds its size limit`);
  }
  await assertSafeOwnership(input.target, before, `Research Resource ${input.label}`);
  assertPrivateMode(before.mode, FILE_MODE, input.label);
  let handle: FileHandle;
  try {
    handle = await open(input.target, readFlags());
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ELOOP") {
      throw new ResearchResourceStoreError("symlink", `${input.label} is a symlink`);
    }
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      throw new ResearchResourceStoreError("missing", `${input.label} is missing`);
    }
    throw error;
  }
  try {
    const opened = await handle.stat();
    const after = await pathMetadata(input.target, `${input.label} is missing`);
    if (
      !opened.isFile() ||
      opened.nlink !== 1 ||
      opened.size > input.maxBytes ||
      after.isSymbolicLink() ||
      !after.isFile() ||
      !sameIdentity(before, opened) ||
      !sameIdentity(opened, after)
    ) {
      throw new ResearchResourceStoreError(
        "symlink",
        `${input.label} identity changed while opening`,
      );
    }
    const resolved = await realpath(input.target);
    if (!isContained(input.rootRealPath, resolved)) {
      throw new ResearchResourceStoreError("symlink", `${input.label} escapes the store root`);
    }
    const chunks: Buffer[] = [];
    let total = 0;
    while (true) {
      const chunk = Buffer.allocUnsafe(Math.min(64 * 1024, input.maxBytes - total + 1));
      const { bytesRead } = await handle.read(chunk, 0, chunk.byteLength, null);
      if (bytesRead === 0) break;
      total += bytesRead;
      if (total > input.maxBytes) {
        throw new ResearchResourceStoreError(
          "too-large",
          `${input.label} exceeds its size limit`,
        );
      }
      chunks.push(chunk.subarray(0, bytesRead));
    }
    return {
      bytes: new Uint8Array(Buffer.concat(chunks, total)),
      identity: pathIdentity(input.target, opened),
    };
  } finally {
    await handle.close();
  }
}

export async function readSafeFile(input: {
  target: string;
  rootRealPath: string;
  label: string;
  maxBytes: number;
}): Promise<Uint8Array> {
  return (await readSafeFileWithIdentity(input)).bytes;
}

export async function publishNoReplace(input: {
  layout: StoreLayout;
  directory: PathIdentity;
  target: string;
  bytes: Uint8Array;
  label: string;
  maxBytes: number;
  existingMismatchCode: "corrupt" | "immutable-conflict";
}): Promise<"created" | "existing"> {
  await assertStableLayout(input.layout);
  await assertStableDirectory(input.directory, input.label);
  const temporary = path.join(
    /* turbopackIgnore: true */ input.directory.path,
    `.tmp-${process.pid}-${randomBytes(12).toString("hex")}`,
  );
  let handle: FileHandle | null = null;
  let result: "created" | "existing" = "created";
  let openedIdentity: Awaited<ReturnType<FileHandle["stat"]>> | null = null;
  try {
    handle = await open(temporary, exclusiveWriteFlags(), FILE_MODE);
    openedIdentity = await handle.stat();
    const temporaryInfo = await lstat(temporary);
    if (!openedIdentity.isFile() || !sameIdentity(openedIdentity, temporaryInfo)) {
      throw new ResearchResourceStoreError("symlink", `${input.label} temporary identity changed`);
    }
    await writeAllFileBytes(handle, input.bytes, "Research Resource write made no progress");
    await handle.sync();
    await handle.close();
    handle = null;
    await assertStableLayout(input.layout);
    const closedTemporary = await lstat(temporary);
    if (!sameIdentity(openedIdentity, closedTemporary)) {
      throw new ResearchResourceStoreError("symlink", `${input.label} temporary identity changed`);
    }
    try {
      await link(temporary, input.target);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      const existing = await readSafeFile({
        target: input.target,
        rootRealPath: input.layout.rootRealPath,
        label: input.label,
        maxBytes: input.maxBytes,
      });
      if (!Buffer.from(existing).equals(Buffer.from(input.bytes))) {
        throw new ResearchResourceStoreError(
          input.existingMismatchCode,
          `${input.label} already exists with different bytes`,
        );
      }
      result = "existing";
    }
  } finally {
    await handle?.close().catch(() => {});
    await rm(temporary, { force: true });
  }
  if (result === "created") {
    const published = await pathMetadata(input.target, `${input.label} is missing`);
    if (!openedIdentity || !sameIdentity(openedIdentity, published) || published.nlink !== 1) {
      throw new ResearchResourceStoreError("unsafe-path", `${input.label} publication is unsafe`);
    }
    await assertSafeOwnership(input.target, published, `Research Resource ${input.label}`);
    assertPrivateMode(published.mode, FILE_MODE, input.label);
    await syncDirectory(input.directory.path);
  }
  return result;
}

export async function publishReplace(input: {
  layout: StoreLayout;
  directory: PathIdentity;
  target: string;
  bytes: Uint8Array;
  expectedBytes: Uint8Array;
  label: string;
  maxBytes: number;
  expectedIdentity: PathIdentity;
}): Promise<PathIdentity> {
  await assertStableLayout(input.layout);
  await assertStableDirectory(input.directory, input.label);
  const temporary = path.join(
    /* turbopackIgnore: true */ input.directory.path,
    `.tmp-${process.pid}-${randomBytes(12).toString("hex")}`,
  );
  let handle: FileHandle | null = null;
  let openedIdentity: Awaited<ReturnType<FileHandle["stat"]>> | null = null;
  try {
    handle = await open(temporary, exclusiveWriteFlags(), FILE_MODE);
    openedIdentity = await handle.stat();
    const temporaryInfo = await lstat(temporary);
    if (!openedIdentity.isFile() || !sameIdentity(openedIdentity, temporaryInfo)) {
      throw new ResearchResourceStoreError("symlink", `${input.label} temporary identity changed`);
    }
    await writeAllFileBytes(handle, input.bytes, "Research Resource write made no progress");
    await handle.sync();
    await handle.close();
    handle = null;

    const current = await readSafeFileWithIdentity({
      target: input.target,
      rootRealPath: input.layout.rootRealPath,
      label: input.label,
      maxBytes: input.maxBytes,
    });
    if (
      !sameIdentity(current.identity, input.expectedIdentity) ||
      !Buffer.from(current.bytes).equals(Buffer.from(input.expectedBytes))
    ) {
      throw new ResearchResourceStoreError(
        "revision-conflict",
        `${input.label} changed before replacement`,
      );
    }
    await assertStableLayout(input.layout);
    const closedTemporary = await lstat(temporary);
    if (!sameIdentity(openedIdentity, closedTemporary)) {
      throw new ResearchResourceStoreError("symlink", `${input.label} temporary identity changed`);
    }
    await rename(temporary, input.target);
    const published = await pathMetadata(input.target, `${input.label} is missing`);
    if (!sameIdentity(openedIdentity, published) || published.nlink !== 1) {
      throw new ResearchResourceStoreError("unsafe-path", `${input.label} replacement is unsafe`);
    }
    await assertSafeOwnership(input.target, published, `Research Resource ${input.label}`);
    assertPrivateMode(published.mode, FILE_MODE, input.label);
    await syncDirectory(input.directory.path);
    return pathIdentity(input.target, published);
  } finally {
    await handle?.close().catch(() => {});
    await rm(temporary, { force: true });
  }
}

export function requireStoreRecord<T>(
  parsed: ProtocolParseResult<T>,
  code: ResearchResourceStoreError["code"],
): T {
  if (!parsed.ok) {
    throw new ResearchResourceStoreError(code, `${parsed.error.path}: ${parsed.error.message}`);
  }
  return parsed.value;
}

export function parseManifest(value: unknown): ResourceManifestV1 {
  const record = requireStoreRecord(parseResourceManifestV1(value), "invalid-manifest");
  assertResourceId(record.id);
  if (record.canonicalIdentity.trim() !== record.canonicalIdentity) {
    throw new ResearchResourceStoreError(
      "invalid-manifest",
      "canonicalIdentity must not have leading or trailing whitespace",
    );
  }
  return record;
}

export function parseSnapshot(value: unknown): ResourceSnapshotV1 {
  const record = requireStoreRecord(parseResourceSnapshotV1(value), "invalid-snapshot");
  assertSnapshotId(record.id);
  return record;
}

export function parseJson(bytes: Uint8Array, label: string): unknown {
  try {
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    throw new ResearchResourceStoreError("corrupt", `${label} is not valid UTF-8 JSON`);
  }
}

export function snapshotFile(layout: StoreLayout, snapshotId: string): string {
  assertSnapshotId(snapshotId);
  return path.join(/* turbopackIgnore: true */ layout.snapshots.path, `${snapshotId}.json`);
}

export function manifestFile(layout: StoreLayout, resourceId: string): string {
  assertResourceId(resourceId);
  return path.join(/* turbopackIgnore: true */ layout.manifests.path, `${resourceId}.json`);
}

export async function assertStableLayout(layout: StoreLayout): Promise<void> {
  await assertStableDirectory(layout.root, "store root");
  await assertStableDirectory(layout.manifests, "manifests");
  await assertStableDirectory(layout.snapshots, "snapshots");
  await assertStableDirectory(layout.blobs, "blobs");
  await assertStableDirectory(layout.sha256, "sha256 blobs");
  await assertStableDirectory(layout.locks, "locks");
  await assertStableDirectory(layout.intents, "lock intents");
  await assertStableDirectory(layout.jobs, "jobs");
  await assertStableDirectory(layout.embeddingTasks, "embedding tasks");
  await assertStableDirectory(layout.failures, "failures");
  await assertStableDirectory(layout.fences, "fences");
  await assertStableDirectory(layout.deletions, "deletions");
  await assertStableDirectory(layout.tombstones, "tombstones");
  if ((await realpath(layout.root.path)) !== layout.rootRealPath) {
    throw new ResearchResourceStoreError("symlink", "store root identity changed");
  }
}

export async function ensureLayout(root: string): Promise<StoreLayout> {
  await mkdir(root, { recursive: true, mode: DIRECTORY_MODE });
  const rootIdentity = await ensureRealDirectory(root, null, "store root");
  const rootRealPath = await realpath(root);
  const manifests = await ensureRealDirectory(path.join(/* turbopackIgnore: true */ root, "manifests"), rootRealPath, "manifests");
  const snapshots = await ensureRealDirectory(path.join(/* turbopackIgnore: true */ root, "snapshots"), rootRealPath, "snapshots");
  const blobs = await ensureRealDirectory(path.join(/* turbopackIgnore: true */ root, "blobs"), rootRealPath, "blobs");
  const sha256 = await ensureRealDirectory(path.join(/* turbopackIgnore: true */ root, "blobs", "sha256"), rootRealPath, "sha256 blobs");
  const locks = await ensureRealDirectory(path.join(/* turbopackIgnore: true */ root, "locks"), rootRealPath, "locks");
  const intents = await ensureRealDirectory(path.join(/* turbopackIgnore: true */ root, "locks", "intents"), rootRealPath, "lock intents");
  const jobs = await ensureRealDirectory(path.join(/* turbopackIgnore: true */ root, "jobs"), rootRealPath, "jobs");
  const embeddingTasks = await ensureRealDirectory(
    path.join(/* turbopackIgnore: true */ root, "embedding-tasks"), rootRealPath, "embedding tasks",
  );
  const failures = await ensureRealDirectory(path.join(/* turbopackIgnore: true */ root, "failures"), rootRealPath, "failures");
  const fences = await ensureRealDirectory(path.join(/* turbopackIgnore: true */ root, "fences"), rootRealPath, "fences");
  const deletions = await ensureRealDirectory(path.join(/* turbopackIgnore: true */ root, "deletions"), rootRealPath, "deletions");
  const tombstones = await ensureRealDirectory(path.join(/* turbopackIgnore: true */ root, "tombstones"), rootRealPath, "tombstones");
  return {
    root: rootIdentity,
    rootRealPath,
    manifests,
    snapshots,
    blobs,
    sha256,
    locks,
    intents,
    jobs,
    embeddingTasks,
    failures,
    fences,
    deletions,
    tombstones,
  };
}

export async function ensureShard(layout: StoreLayout, digest: string): Promise<PathIdentity> {
  if (!/^[a-f0-9]{64}$/.test(digest)) {
    throw new ResearchResourceStoreError("invalid-snapshot", "blob digest is not lowercase SHA-256");
  }
  await assertStableLayout(layout);
  return ensureRealDirectory(
    path.join(/* turbopackIgnore: true */ layout.sha256.path, digest.slice(0, 2)),
    layout.rootRealPath,
    `blob shard ${digest.slice(0, 2)}`,
  );
}

export async function existingShard(layout: StoreLayout, digest: string): Promise<PathIdentity> {
  if (!/^[a-f0-9]{64}$/.test(digest)) {
    throw new ResearchResourceStoreError("invalid-snapshot", "blob digest is not lowercase SHA-256");
  }
  await assertStableLayout(layout);
  const shardPath = path.join(/* turbopackIgnore: true */ layout.sha256.path, digest.slice(0, 2));
  const metadata = await pathMetadata(shardPath, `blob shard ${digest.slice(0, 2)} is missing`);
  if (metadata.isSymbolicLink()) {
    throw new ResearchResourceStoreError("symlink", `blob shard ${digest.slice(0, 2)} is a symlink`);
  }
  if (!metadata.isDirectory()) {
    throw new ResearchResourceStoreError("unsafe-path", `blob shard ${digest.slice(0, 2)} is not a directory`);
  }
  await assertSafeOwnership(
    shardPath,
    metadata,
    `Research Resource blob shard ${digest.slice(0, 2)} directory`,
  );
  const resolved = await realpath(shardPath);
  if (!isContained(layout.rootRealPath, resolved)) {
    throw new ResearchResourceStoreError("symlink", `blob shard ${digest.slice(0, 2)} escapes the store root`);
  }
  const after = await lstat(shardPath);
  if (!sameIdentity(metadata, after)) {
    throw new ResearchResourceStoreError("symlink", `blob shard ${digest.slice(0, 2)} identity changed`);
  }
  assertPrivateMode(after.mode, DIRECTORY_MODE, `blob shard ${digest.slice(0, 2)} directory`);
  return pathIdentity(shardPath, after);
}

export async function publishBlob(layout: StoreLayout, digest: string, bytes: Uint8Array): Promise<void> {
  assertBlobSize(bytes, "blob");
  if (sha256Digest(bytes) !== digest) {
    throw new ResearchResourceStoreError("digest-mismatch", "blob bytes do not match their digest");
  }
  const shard = await ensureShard(layout, digest);
  await publishNoReplace({
    layout,
    directory: shard,
    target: path.join(/* turbopackIgnore: true */ shard.path, digest),
    bytes,
    label: `blob ${digest}`,
    maxBytes: MAX_RESEARCH_RESOURCE_BLOB_BYTES,
    existingMismatchCode: "corrupt",
  });
}

export async function readBlob(layout: StoreLayout, digest: string): Promise<Uint8Array> {
  const shard = await existingShard(layout, digest);
  const bytes = await readSafeFile({
    target: path.join(/* turbopackIgnore: true */ shard.path, digest),
    rootRealPath: layout.rootRealPath,
    label: `blob ${digest}`,
    maxBytes: MAX_RESEARCH_RESOURCE_BLOB_BYTES,
  });
  if (sha256Digest(bytes) !== digest) {
    throw new ResearchResourceStoreError("digest-mismatch", `blob ${digest} is corrupt`);
  }
  await assertStableDirectory(shard, `blob shard ${digest.slice(0, 2)}`);
  return bytes;
}
