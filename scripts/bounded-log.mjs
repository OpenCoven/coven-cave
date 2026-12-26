import { randomBytes } from "node:crypto";
import {
  appendFileSync,
  closeSync,
  mkdirSync,
  openSync,
  readSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";

export const DEFAULT_MAX_LOG_BYTES = 512 * 1024;
export const DEFAULT_RETAIN_LOG_BYTES = 256 * 1024;

/**
 * Append one JSONL line to a local hook log and atomically trim the file to
 * its newest complete lines whenever it exceeds `maxBytes`.
 *
 * Uses positioned tail reads so a large pre-existing log is never slurped into
 * memory, and atomic temp-file rename so concurrent readers never see a
 * partially written file.
 */
export function appendBoundedLine(
  filePath,
  line,
  {
    maxBytes = DEFAULT_MAX_LOG_BYTES,
    retainBytes = DEFAULT_RETAIN_LOG_BYTES,
  } = {},
) {
  const normalized = line.endsWith("\n") ? line : `${line}\n`;
  mkdirSync(path.dirname(filePath), { recursive: true });
  appendFileSync(filePath, normalized);

  const safeRetain = Math.max(1, Math.min(retainBytes, maxBytes));
  let size = 0;
  try {
    size = statSync(filePath).size;
  } catch {
    return;
  }
  if (size <= maxBytes) return;

  const readLen = Math.min(size, safeRetain);
  const offset = size - readLen;
  const buf = Buffer.allocUnsafe(readLen);
  let fd;
  try {
    fd = openSync(filePath, "r");
    let totalRead = 0;
    while (totalRead < readLen) {
      const n = readSync(fd, buf, totalRead, readLen - totalRead, offset + totalRead);
      if (n <= 0) break;
      totalRead += n;
    }
    const slice = buf.subarray(0, totalRead);
    const firstNewline = offset > 0 ? slice.indexOf(0x0a) : -1;
    const trimmed =
      firstNewline !== -1 && firstNewline + 1 < slice.length
        ? slice.subarray(firstNewline + 1)
        : slice;
    const tmpPath = `${filePath}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
    try {
      writeFileSync(tmpPath, trimmed);
      renameSync(tmpPath, filePath);
    } catch {
      try {
        unlinkSync(tmpPath);
      } catch {
        // best-effort cleanup
      }
    }
  } finally {
    if (fd !== undefined) {
      try {
        closeSync(fd);
      } catch {
        // ignore close errors
      }
    }
  }
}
