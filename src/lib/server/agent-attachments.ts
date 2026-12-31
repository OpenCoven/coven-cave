import fs from "node:fs";
import path from "node:path";
import {
  cleanImageDataUrl,
  extractAgentAttachmentMarkers,
  MAX_ATTACHMENT_FILE_BYTES,
  MAX_ATTACHMENT_IMAGE_BYTES,
  MAX_ATTACHMENT_MEDIA_BYTES,
  MAX_ATTACHMENT_TEXT_CHARS,
  type ChatAttachment,
} from "@/lib/chat-attachments";
import {
  saveChatImageAttachmentSync,
  saveChatMediaAttachmentFromFileSync,
  saveChatPdfAttachmentFromFileSync,
} from "@/lib/server/chat-attachment-store";

/**
 * Server-side parser for agent-produced inline attachments.
 *
 * A familiar surfaces a file in its reply with a fenced marker block:
 *
 *   ```coven:attachment
 *   { "path": "/abs/path/to/file.png", "name": "file.png" }
 *   ```
 *
 * The server resolves the path against the chat runtime's granted local roots
 * (anything outside those roots is silently dropped), reads the file under a
 * size cap, and turns it into a
 * {@link ChatAttachment}. Images ride through as a bounded base64 data URL so
 * the chat surface can preview them; text files carry their (truncated) text;
 * media and PDFs are copied into the attachment store; everything else is
 * metadata-only. The marker block is stripped from the
 * persisted/streamed assistant text so the user never sees the raw JSON.
 *
 * This lives in `lib/server/` (not `chat-attachments.ts`) because it pulls in
 * `node:fs` + the server-only path allowlist; `chat-attachments.ts` is shared
 * with the client bundle and must stay node-free.
 */

const MAX_AGENT_ATTACHMENTS = 10;
/** Matches the decoded-image cap in chat-attachments so previews stay bounded. */
/** Re-uses the shared cap from chat-attachments so image previews stay consistently bounded. */
const MAX_AGENT_ATTACHMENT_BYTES = MAX_ATTACHMENT_IMAGE_BYTES;

const IMAGE_EXT_MIME: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
};

/** Playable media a familiar can surface inline. Copied into the durable
 * attachment store (not inlined as a data URL — a data URL would bloat the
 * stream 4/3 and the media cap is 10× the image cap) and referenced by
 * `storedId`; keep in lockstep with MEDIA_EXT_BY_MIME in chat-attachments.ts. */
const MEDIA_EXT_MIME: Record<string, string> = {
  ".mp3": "audio/mpeg",
  ".m4a": "audio/mp4",
  ".wav": "audio/wav",
  ".ogg": "audio/ogg",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".mov": "video/quicktime",
};

const TEXT_EXTS = new Set([
  ".txt", ".md", ".markdown", ".json", ".yaml", ".yml", ".csv", ".tsv",
  ".log", ".js", ".jsx", ".ts", ".tsx", ".css", ".html", ".xml", ".sh",
  ".py", ".rs", ".go", ".toml", ".ini", ".env", ".sql",
]);

type AttachmentMarker = { path: string; name?: string };

export type AgentAttachmentParseOptions = {
  /**
   * Runtime-scoped local roots that agent-produced attachment markers may read from.
   * Omit or pass an empty array for runtimes that must not read local files
   * (for example SSH).
   */
  allowedRoots?: readonly string[];
};

/** Strip control characters and cap length — mirrors the `cleanName` guard in chat-attachments.ts. */
function sanitizeAttachmentName(name: string): string {
  const base = name.split(/[\\/]/).filter(Boolean).pop() ?? "attachment";
  return base.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 180) || "attachment";
}

function parseMarker(body: string): AttachmentMarker | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body.trim());
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object") return null;
  const raw = parsed as Record<string, unknown>;
  if (typeof raw.path !== "string" || !raw.path.trim()) return null;
  return {
    path: raw.path.trim(),
    name: typeof raw.name === "string" && raw.name.trim()
      ? sanitizeAttachmentName(raw.name)
      : undefined,
  };
}

function isWithinRoot(candidate: string, root: string): boolean {
  const relative = path.relative(root, candidate);
  return !relative || (
    relative !== ".."
    && !relative.startsWith(`..${path.sep}`)
    && !path.isAbsolute(relative)
  );
}

function resolveAttachmentPath(markerPath: string, allowedRoots: readonly string[] = []): string | null {
  // Marker paths and granted roots exist only at chat runtime and are bounded
  // by the allowlist below; they are never server bundle inputs.
  let realMarkerPath: string;
  try {
    realMarkerPath = fs.realpathSync(/* turbopackIgnore: true */ markerPath);
  } catch {
    return null;
  }

  for (const root of allowedRoots) {
    let realRoot: string;
    try {
      realRoot = fs.realpathSync(/* turbopackIgnore: true */ root);
    } catch {
      continue;
    }
    if (isWithinRoot(realMarkerPath, realRoot)) return realMarkerPath;
  }
  return null;
}

function buildAttachment(marker: AttachmentMarker, options: AgentAttachmentParseOptions = {}): ChatAttachment | null {
  const resolved = resolveAttachmentPath(marker.path, options.allowedRoots);
  if (!resolved) return null; // outside the runtime/granted roots — drop silently

  let stat: fs.Stats;
  try {
    stat = fs.statSync(/* turbopackIgnore: true */ resolved);
  } catch {
    return null;
  }
  const ext = path.extname(resolved).toLowerCase();
  const mediaMime = MEDIA_EXT_MIME[ext];
  const isPdf = ext === ".pdf";
  const maxBytes = mediaMime
    ? MAX_ATTACHMENT_MEDIA_BYTES
    : isPdf ? MAX_ATTACHMENT_FILE_BYTES : MAX_AGENT_ATTACHMENT_BYTES;
  if (!stat.isFile() || stat.size > maxBytes) return null;

  const name = marker.name ?? sanitizeAttachmentName(path.basename(resolved));
  const size = stat.size;

  if (mediaMime) {
    // Copy into the durable store and reference by storedId: the client's
    // chatAttachmentSrc resolves it to /api/chat/attachment for playback, and
    // the transcript keeps the id so the player survives a reload.
    const storedId = saveChatMediaAttachmentFromFileSync(resolved, mediaMime);
    if (storedId) {
      return { name, size, type: mediaMime, mimeType: mediaMime, storedId };
    }
    return { name, size, type: mediaMime, mimeType: mediaMime };
  }

  if (isPdf) {
    const storedId = saveChatPdfAttachmentFromFileSync(resolved);
    const type = "application/pdf";
    return { name, size, type, mimeType: type, ...(storedId ? { storedId } : {}) };
  }

  const imageMime = IMAGE_EXT_MIME[ext];
  if (imageMime) {
    try {
      const dataUrl = `data:${imageMime};base64,${fs.readFileSync(/* turbopackIgnore: true */ resolved).toString("base64")}`;
      const image = cleanImageDataUrl(dataUrl);
      if (image) {
        // Stored and referenced by id like media (#5587): an inlined base64
        // image is persisted into the transcript and shipped on every open.
        // Inline stays only as the fallback when the store is unavailable.
        const storedId = saveChatImageAttachmentSync(image.dataUrl, image.mimeType);
        if (storedId) return { name, size, type: imageMime, mimeType: image.mimeType, storedId };
        return { name, size, type: imageMime, mimeType: image.mimeType, dataUrl: image.dataUrl };
      }
    } catch {
      /* fall through to metadata-only */
    }
    return { name, size, type: imageMime, mimeType: imageMime };
  }

  if (TEXT_EXTS.has(ext)) {
    try {
      const raw = fs.readFileSync(/* turbopackIgnore: true */ resolved, "utf8").replace(/\r\n/g, "\n");
      const text = raw.slice(0, MAX_ATTACHMENT_TEXT_CHARS);
      return {
        name,
        size,
        type: "text/plain",
        text,
        ...(raw.length > MAX_ATTACHMENT_TEXT_CHARS ? { truncated: true } : {}),
      };
    } catch {
      /* fall through to metadata-only */
    }
  }

  return { name, size };
}

/**
 * Extract `coven:attachment` marker blocks from agent text, resolve+read the
 * referenced files (allowlist-guarded, size-capped), and return the cleaned
 * text alongside the resulting attachments. Capped at
 * {@link MAX_AGENT_ATTACHMENTS} files; markers that don't resolve are dropped
 * but still stripped from the text.
 */
export function parseAgentAttachments(
  text: string,
  options: AgentAttachmentParseOptions = {},
): { text: string; attachments: ChatAttachment[] } {
  const { text: cleaned, markers } = extractAgentAttachmentMarkers(text);
  const attachments: ChatAttachment[] = [];
  for (const body of markers) {
    if (attachments.length >= MAX_AGENT_ATTACHMENTS) break;
    const marker = parseMarker(body);
    const attachment = marker ? buildAttachment(marker, options) : null;
    if (attachment) attachments.push(attachment);
  }
  return { text: cleaned, attachments };
}
