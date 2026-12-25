import { resolveFileRefTarget } from "./file-ref.ts";

/** A file the chat's own reader opens (#7104 part 6). */
export type ChatFileTarget = {
  /** What to call it: repo-relative inside the chat's folder, else in full. */
  path: string;
  /** Absolute path handed to /api/project-file. */
  absPath: string;
  /** Where its changes are read from: the chat's folder, or the file's own
   *  when it lives in another checkout. */
  root: string;
  line?: number;
  /** "changes" opens on the diff, for a file the familiar edited. */
  view?: "changes";
};

/** Where a path clicked in chat leads, or null when it leads nowhere safe.
 *  The server still decides what may be read. */
export function chatFileTarget(
  path: string,
  root: string | null | undefined,
  files: ReadonlySet<string> | null | undefined,
): ChatFileTarget | null {
  const clean = path.replace(/^(?:\.\/)+/, "");
  if (!clean || clean.includes("\0") || clean.split(/[\\/]+/).includes("..")) return null;
  const base = root?.replace(/\/+$/, "") || null;
  if (base) {
    // A file just created is not in the index yet, and still opens.
    const rel = resolveFileRefTarget({ path: clean }, base, files)
      ?? (clean.startsWith(`${base}/`) ? clean.slice(base.length + 1) : clean.startsWith("/") ? null : clean);
    if (rel) return { path: rel, absPath: `${base}/${rel}`, root: base };
  }
  if (!clean.startsWith("/")) return null;
  return { path: clean, absPath: clean, root: clean.slice(0, clean.lastIndexOf("/")) || "/" };
}

/** The change-list entry for an absolute path. The list is relative to the
 *  repository's real root, which can be spelled another way (macOS's /tmp and
 *  /private/tmp), so the longest whole-name tail decides then. */
export function changedEntryFor<T extends { path: string }>(
  absPath: string,
  repoRoot: string | null | undefined,
  files: readonly T[],
): T | null {
  const wanted = absPath.normalize("NFC");
  const base = repoRoot?.replace(/\/+$/, "").normalize("NFC");
  if (base && wanted.startsWith(`${base}/`)) {
    const rel = wanted.slice(base.length + 1);
    return files.find((file) => file.path.normalize("NFC") === rel) ?? null;
  }
  return files
    .filter((file) => wanted.endsWith(`/${file.path.normalize("NFC")}`))
    .sort((a, b) => b.path.length - a.path.length)[0] ?? null;
}
