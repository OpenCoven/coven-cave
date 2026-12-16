// Smaller answers from GET /api/memory for callers that do not render the
// inventory (#6774).
//
// The full inventory carries four path and label strings and a 200-character
// excerpt per file: about 3 KB an entry, 1.5 MB at 500 files, and it grows
// with every daily note. The shell asked for all of it on every boot to count
// files per familiar, and the dashboard asked for it to find each familiar's
// newest file. These projections give those callers what they read and
// nothing else.
//
// Framework- and fs-free: the route builds the answer and the clients read it
// from one definition.

export const MEMORY_FILE_VIEWS = ["counts", "stats"] as const;
export type MemoryFileView = (typeof MEMORY_FILE_VIEWS)[number];

/** What per-familiar statistics read from an inventory entry. */
export type MemoryFileStat = {
  familiarId?: string;
  relPath: string;
  modified: string;
};

/** Files per familiar. Ownerless files count toward `total` only. */
export type MemoryFileCounts = {
  total: number;
  byFamiliar: Record<string, number>;
};

type StatSource = {
  familiarId?: string | null;
  relPath: string;
  modified: string;
};

export function parseMemoryFileView(value: string | null): MemoryFileView | null | "invalid" {
  if (value === null) return null;
  return (MEMORY_FILE_VIEWS as readonly string[]).includes(value) ? (value as MemoryFileView) : "invalid";
}

export function memoryFileStats(entries: readonly StatSource[]): MemoryFileStat[] {
  return entries.map((entry) => ({
    ...(entry.familiarId ? { familiarId: entry.familiarId } : {}),
    relPath: entry.relPath,
    modified: entry.modified,
  }));
}

export function memoryFileCounts(entries: readonly { familiarId?: string | null }[]): MemoryFileCounts {
  const byFamiliar: Record<string, number> = Object.create(null);
  for (const entry of entries) {
    if (!entry.familiarId) continue;
    byFamiliar[entry.familiarId] = (byFamiliar[entry.familiarId] ?? 0) + 1;
  }
  return { total: entries.length, byFamiliar: { ...byFamiliar } };
}

/**
 * Read a `view=counts` answer into a map. Anything else, including a failed
 * request or an older server's full inventory, reads as no files: the floor
 * the milestone watch already used when the scan did not answer.
 */
export function readMemoryFileCounts(response: unknown): Map<string, number> {
  const counts = new Map<string, number>();
  if (!response || typeof response !== "object") return counts;
  const { ok, counts: raw } = response as { ok?: unknown; counts?: unknown };
  if (ok !== true || !raw || typeof raw !== "object") return counts;
  for (const [familiarId, value] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof value === "number" && Number.isFinite(value) && value > 0) counts.set(familiarId, value);
  }
  return counts;
}
