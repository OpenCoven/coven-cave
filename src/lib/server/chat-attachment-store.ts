import { lstat, mkdir, open, readdir, realpath, rm, writeFile } from "node:fs/promises";
import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";

import {
  cleanFileDataUrl,
  MAX_ATTACHMENT_FILE_BYTES,
  MAX_ATTACHMENT_IMAGE_BYTES,
  MAX_ATTACHMENT_MEDIA_BYTES,
  MEDIA_EXT_BY_MIME,
} from "../chat-attachments.ts";
import { caveHome } from "../coven-paths.ts";

/**
 * Durable home for chat image and audio/video attachments.
 *
 * The conversation store deliberately keeps base64 payloads out of its JSON
 * (a 5 MB screenshot would be ~6.7 MB of transcript), and the temp copy handed
 * to local harnesses is deleted as soon as the turn ends. Without a third
 * place to put the bytes, an image you sent survives only as long as the
 * optimistic turn lives in React state — reopen the thread and it degrades to
 * a filename chip (cave-cysu4).
 *
 * Files are flat and content-addressed by a random id: the transcript records
 * `storedId` and nothing else, so nothing here needs to know about sessions,
 * and no caller can steer a path with attacker-shaped input.
 */

/** `<uuid>.<ext>` — the whole of what a caller may ask for. */
const SAFE_STORED_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.[a-z0-9]{1,12}$/;
const IMAGE_EXT_BY_SUBTYPE: Record<string, string> = { jpeg: "jpg", "svg+xml": "svg" };
const FILE_MIME_BY_EXT: Record<string, string> = {
  css: "text/css",
  csv: "text/csv",
  html: "text/html",
  js: "text/javascript",
  json: "application/json",
  jsx: "text/jsx",
  md: "text/markdown",
  mjs: "text/javascript",
  pdf: "application/pdf",
  toml: "application/toml",
  ts: "text/typescript",
  tsx: "text/tsx",
  txt: "text/plain",
  xml: "application/xml",
  yaml: "application/yaml",
  yml: "application/yaml",
  zip: "application/zip",
};
const FILE_MIME_ALIASES_BY_EXT: Record<string, readonly string[]> = {
  js: ["application/javascript", "application/x-javascript"],
  json: ["text/json"],
  toml: ["text/toml"],
  xml: ["text/xml"],
  yaml: ["text/yaml", "application/x-yaml"],
  yml: ["text/yaml", "application/x-yaml"],
  zip: ["application/x-zip-compressed"],
};
const MIME_BY_EXT: Record<string, string> = {
  apng: "image/apng",
  avif: "image/avif",
  bmp: "image/bmp",
  gif: "image/gif",
  heic: "image/heic",
  heif: "image/heif",
  ico: "image/x-icon",
  jpg: "image/jpeg",
  png: "image/png",
  svg: "image/svg+xml",
  tif: "image/tiff",
  tiff: "image/tiff",
  webp: "image/webp",
  // Playable media — keep in lockstep with MEDIA_EXT_BY_MIME in
  // chat-attachments.ts, which allowlists what the chat surfaces will play.
  m4a: "audio/mp4",
  mov: "video/quicktime",
  mp3: "audio/mpeg",
  mp4: "video/mp4",
  ogg: "audio/ogg",
  wav: "audio/wav",
  webm: "video/webm",
  ...FILE_MIME_BY_EXT,
};
/** Files older than this are swept opportunistically on write. */
export const CHAT_ATTACHMENT_MAX_AGE_MS = 180 * 24 * 60 * 60 * 1000;
/** Upper bound on a single sweep so a huge directory never stalls a send. */
const SWEEP_SCAN_LIMIT = 2_000;

export class ChatAttachmentStoreError extends Error {
  readonly code: "invalid-id" | "missing" | "symlink" | "too-large";

  constructor(code: ChatAttachmentStoreError["code"], message: string) {
    super(message);
    this.name = "ChatAttachmentStoreError";
    this.code = code;
  }
}

export function chatAttachmentRoot(): string {
  return (
    process.env.COVEN_CAVE_CHAT_ATTACHMENTS_DIR?.trim() ||
    path.join(/* turbopackIgnore: true */ caveHome(), "chat-attachments")
  );
}

/** Remove an unpublished image created by a failed transcript migration.
 * Callers must supply only ids allocated by their own failed attempt. */
export async function removeChatImageAttachment(storedId: string): Promise<void> {
  // Saving can mint extensions (including .img) outside the serving MIME map.
  // The attempt's allocation ledger owns the id; validate its path shape here.
  if (!isValidChatAttachmentId(storedId)) return;
  const root = await resolvedRoot(false);
  const target = path.join(/* turbopackIgnore: true */ root, storedId);
  if (!isContained(root, target)) return;
  await rm(/* turbopackIgnore: true */ target, { force: true });
}

function extensionFor(mimeType: string): string {
  const subtype = mimeType.split("/")[1]?.toLowerCase() ?? "";
  const mapped = IMAGE_EXT_BY_SUBTYPE[subtype] ?? subtype;
  return /^[a-z0-9]{1,8}$/.test(mapped) ? mapped : "img";
}

/** Canonical mime for a stored id, derived from the id itself — never from a
 * caller-supplied header. Unknown extensions are refused rather than guessed. */
export function chatAttachmentMimeType(storedId: string): string | null {
  const ext = storedId.slice(storedId.lastIndexOf(".") + 1).toLowerCase();
  return MIME_BY_EXT[ext] ?? null;
}

export function isValidChatAttachmentId(value: unknown): value is string {
  return typeof value === "string" && SAFE_STORED_ID.test(value);
}

/** Size cap for a stored id, by what its extension says it holds: images keep
 * the tight image cap, playable media get the larger media cap. */
export function chatAttachmentMaxBytes(storedId: string): number {
  const mimeType = chatAttachmentMimeType(storedId) ?? "";
  if (mimeType.startsWith("audio/") || mimeType.startsWith("video/")) {
    return MAX_ATTACHMENT_MEDIA_BYTES;
  }
  return mimeType.startsWith("image/")
    ? MAX_ATTACHMENT_IMAGE_BYTES
    : MAX_ATTACHMENT_FILE_BYTES;
}

function isContained(root: string, candidate: string): boolean {
  const relative = path.relative(root, candidate);
  return (
    relative !== "" &&
    relative !== ".." &&
    !relative.startsWith(`..${path.sep}`) &&
    !path.isAbsolute(relative)
  );
}

/** Resolve the store root, refusing a symlinked root outright. */
async function resolvedRoot(create: boolean): Promise<string> {
  const root = chatAttachmentRoot();
  if (create) await mkdir(/* turbopackIgnore: true */ root, { recursive: true, mode: 0o700 });
  let meta;
  try {
    meta = await lstat(/* turbopackIgnore: true */ root);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      throw new ChatAttachmentStoreError("missing", "attachment store not found");
    }
    throw error;
  }
  if (meta.isSymbolicLink()) {
    throw new ChatAttachmentStoreError("symlink", "attachment store root is a symlink");
  }
  if (!meta.isDirectory()) {
    throw new ChatAttachmentStoreError("symlink", "attachment store root is not a directory");
  }
  // `root` is the caveHome()-derived attachment store, resolved at runtime.
  return realpath(/* turbopackIgnore: true */ root);
}

/**
 * Persist one validated image payload. Returns the stored id to record on the
 * transcript, or null when the payload is unusable — callers fall back to the
 * existing metadata-only behavior rather than failing the send.
 */
export async function saveChatImageAttachment(
  dataUrl: string,
  mimeType: string,
): Promise<string | null> {
  if (!mimeType.startsWith("image/")) return null;
  const comma = dataUrl.indexOf(",");
  if (comma === -1) return null;
  const payload = Buffer.from(dataUrl.slice(comma + 1), "base64");
  if (payload.byteLength === 0 || payload.byteLength > MAX_ATTACHMENT_IMAGE_BYTES) return null;
  try {
    const root = await resolvedRoot(true);
    const storedId = `${randomUUID()}.${extensionFor(mimeType)}`;
    if (!SAFE_STORED_ID.test(storedId)) return null;
    const target = path.join(/* turbopackIgnore: true */ root, storedId);
    if (!isContained(root, target)) return null;
    // `wx` refuses to follow an existing symlink planted at the target.
    await writeFile(/* turbopackIgnore: true */ target, payload, { mode: 0o600, flag: "wx" });
    return storedId;
  } catch {
    // Best effort: the turn still sends, the transcript just keeps metadata.
    return null;
  }
}

/**
 * Sync twin of {@link saveChatImageAttachment} for the agent-attachment path,
 * which is synchronous (#5587). Same mime check, size cap, exclusive-create
 * write and 0600 mode. Before this, agent images were inlined into the
 * transcript as base64 and re-shipped on every open of the thread.
 */
export function saveChatImageAttachmentSync(dataUrl: string, mimeType: string): string | null {
  if (!mimeType.startsWith("image/")) return null;
  const comma = dataUrl.indexOf(",");
  if (comma === -1) return null;
  const payload = Buffer.from(dataUrl.slice(comma + 1), "base64");
  if (payload.byteLength === 0 || payload.byteLength > MAX_ATTACHMENT_IMAGE_BYTES) return null;
  try {
    const root = resolvedRootSync();
    const storedId = `${randomUUID()}.${extensionFor(mimeType)}`;
    if (!SAFE_STORED_ID.test(storedId)) return null;
    const target = path.join(/* turbopackIgnore: true */ root, storedId);
    if (!isContained(root, target)) return null;
    // `wx` refuses to follow an existing symlink planted at the target.
    fs.writeFileSync(/* turbopackIgnore: true */ target, payload, { mode: 0o600, flag: "wx" });
    return storedId;
  } catch {
    return null;
  }
}

/**
 * Persist one validated audio/video payload from a data URL (the user-send
 * path). Returns the stored id, or null when the payload is unusable —
 * callers fall back to metadata-only rather than failing the send.
 */
export async function saveChatMediaAttachment(
  dataUrl: string,
  mimeType: string,
): Promise<string | null> {
  const ext = MEDIA_EXT_BY_MIME[mimeType.toLowerCase()];
  if (!ext) return null;
  const comma = dataUrl.indexOf(",");
  if (comma === -1) return null;
  const payload = Buffer.from(dataUrl.slice(comma + 1), "base64");
  if (payload.byteLength === 0 || payload.byteLength > MAX_ATTACHMENT_MEDIA_BYTES) return null;
  try {
    const root = await resolvedRoot(true);
    const storedId = `${randomUUID()}.${ext}`;
    if (!SAFE_STORED_ID.test(storedId)) return null;
    const target = path.join(/* turbopackIgnore: true */ root, storedId);
    if (!isContained(root, target)) return null;
    await writeFile(/* turbopackIgnore: true */ target, payload, { mode: 0o600, flag: "wx" });
    return storedId;
  } catch {
    return null;
  }
}

/** Persist a bounded source/document attachment so transcript retries can
 * rematerialize the exact bytes for a local harness. */
export async function saveChatFileAttachment(
  dataUrl: string,
  mimeType: string,
  fileName: string,
): Promise<string | null> {
  const payload = cleanFileDataUrl(dataUrl);
  if (!payload || payload.mimeType !== mimeType.toLowerCase()) return null;
  const ext = path.extname(fileName).slice(1).toLowerCase();
  const canonicalMime = FILE_MIME_BY_EXT[ext];
  const extensionMatchesMime = payload.mimeType === canonicalMime ||
    payload.mimeType === "application/octet-stream" ||
    FILE_MIME_ALIASES_BY_EXT[ext]?.includes(payload.mimeType);
  if (!canonicalMime || !extensionMatchesMime) return null;
  const comma = payload.dataUrl.indexOf(",");
  const bytes = Buffer.from(payload.dataUrl.slice(comma + 1), "base64");
  if (bytes.byteLength === 0 || bytes.byteLength > MAX_ATTACHMENT_FILE_BYTES) return null;
  try {
    const root = await resolvedRoot(true);
    const storedId = `${randomUUID()}.${ext}`;
    if (!SAFE_STORED_ID.test(storedId)) return null;
    const target = path.join(/* turbopackIgnore: true */ root, storedId);
    if (!isContained(root, target)) return null;
    await writeFile(/* turbopackIgnore: true */ target, bytes, { mode: 0o600, flag: "wx" });
    return storedId;
  } catch {
    return null;
  }
}

/**
 * Persist a media file by copying it into the store — the agent-attachment
 * path, where the source already lives on disk inside a granted root and
 * base64 round-tripping a multi-megabyte mp4 through a data URL would be pure
 * waste. Synchronous because `parseAgentAttachments` is synchronous.
 *
 * `sourcePath` MUST already be validated by the caller (realpath inside an
 * allowed root, regular file, size under the media cap) — this function only
 * re-checks the size and copies.
 */
export function saveChatMediaAttachmentFromFileSync(
  sourcePath: string,
  mimeType: string,
): string | null {
  const ext = MEDIA_EXT_BY_MIME[mimeType.toLowerCase()];
  return ext ? copyIntoStoreSync(sourcePath, ext, MAX_ATTACHMENT_MEDIA_BYTES) : null;
}

/** The same copy for a PDF a familiar sends, under the same caller rules. */
export function saveChatPdfAttachmentFromFileSync(sourcePath: string): string | null {
  return copyIntoStoreSync(sourcePath, "pdf", MAX_ATTACHMENT_FILE_BYTES);
}

function copyIntoStoreSync(sourcePath: string, ext: string, maxBytes: number): string | null {
  try {
    const meta = fs.lstatSync(/* turbopackIgnore: true */ sourcePath);
    if (!meta.isFile() || meta.size === 0 || meta.size > maxBytes) return null;
    const root = resolvedRootSync();
    const storedId = `${randomUUID()}.${ext}`;
    if (!SAFE_STORED_ID.test(storedId)) return null;
    const target = path.join(/* turbopackIgnore: true */ root, storedId);
    if (!isContained(root, target)) return null;
    // COPYFILE_EXCL refuses to follow a symlink planted at the target,
    // mirroring the `wx` flag on the async write path.
    fs.copyFileSync(/* turbopackIgnore: true */ sourcePath, target, fs.constants.COPYFILE_EXCL);
    fs.chmodSync(/* turbopackIgnore: true */ target, 0o600);
    return storedId;
  } catch {
    return null;
  }
}

/** Sync twin of {@link resolvedRoot} for the sync agent-attachment save. */
function resolvedRootSync(): string {
  const root = chatAttachmentRoot();
  fs.mkdirSync(/* turbopackIgnore: true */ root, { recursive: true, mode: 0o700 });
  const meta = fs.lstatSync(/* turbopackIgnore: true */ root);
  if (meta.isSymbolicLink()) {
    throw new ChatAttachmentStoreError("symlink", "attachment store root is a symlink");
  }
  if (!meta.isDirectory()) {
    throw new ChatAttachmentStoreError("symlink", "attachment store root is not a directory");
  }
  return fs.realpathSync(/* turbopackIgnore: true */ root);
}

/** Read a stored attachment's bytes. Throws rather than serving anything the
 * id did not literally name. */
export async function readChatImageAttachment(
  storedId: string,
): Promise<{ data: Buffer; mimeType: string }> {
  if (!isValidChatAttachmentId(storedId)) {
    throw new ChatAttachmentStoreError("invalid-id", "invalid attachment id");
  }
  const mimeType = chatAttachmentMimeType(storedId);
  if (!mimeType) {
    throw new ChatAttachmentStoreError("invalid-id", "unsupported attachment type");
  }
  const root = await resolvedRoot(false);
  const target = path.join(/* turbopackIgnore: true */ root, storedId);
  if (!isContained(root, target)) {
    throw new ChatAttachmentStoreError("invalid-id", "attachment escapes the store root");
  }
  let meta;
  try {
    meta = await lstat(/* turbopackIgnore: true */ target);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      throw new ChatAttachmentStoreError("missing", "attachment not found");
    }
    throw error;
  }
  if (meta.isSymbolicLink()) {
    throw new ChatAttachmentStoreError("symlink", "attachment is a symlink");
  }
  if (!meta.isFile()) {
    throw new ChatAttachmentStoreError("missing", "attachment not found");
  }
  const maxBytes = chatAttachmentMaxBytes(storedId);
  if (meta.size > maxBytes) {
    throw new ChatAttachmentStoreError("too-large", "attachment exceeds the size limit");
  }
  const handle = await open(/* turbopackIgnore: true */ target, "r");
  try {
    // Re-check through the open descriptor: the path could have been swapped
    // between lstat and open.
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > maxBytes) {
      throw new ChatAttachmentStoreError("missing", "attachment not found");
    }
    const data = Buffer.alloc(stat.size);
    await handle.read(data, 0, stat.size, 0);
    return { data, mimeType };
  } finally {
    await handle.close().catch(() => {});
  }
}

/**
 * Drop attachments older than the retention window. Opportunistic and bounded:
 * a failure here must never surface to a send.
 */
export async function sweepChatImageAttachments(now = Date.now()): Promise<number> {
  let removed = 0;
  try {
    const root = await resolvedRoot(false);
    const entries = await readdir(/* turbopackIgnore: true */ root, { withFileTypes: true });
    for (const entry of entries.slice(0, SWEEP_SCAN_LIMIT)) {
      if (!entry.isFile() || !isValidChatAttachmentId(entry.name)) continue;
      const target = path.join(/* turbopackIgnore: true */ root, entry.name);
      if (!isContained(root, target)) continue;
      try {
        const meta = await lstat(/* turbopackIgnore: true */ target);
        if (meta.isSymbolicLink()) continue;
        if (now - meta.mtimeMs <= CHAT_ATTACHMENT_MAX_AGE_MS) continue;
        await rm(/* turbopackIgnore: true */ target, { force: true });
        removed += 1;
      } catch {
        // Skip anything that races us.
      }
    }
  } catch {
    // No store yet, or an unreadable root — nothing to sweep.
  }
  return removed;
}
