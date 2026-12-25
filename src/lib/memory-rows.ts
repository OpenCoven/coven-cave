import { formatDate, type DateTimePrefs } from "./datetime-format.ts";
import { fileMemoryMatches } from "./memory-search-policy.ts";
import {
  classifyProtection,
  detectStale,
  normalizeFileEntry,
  type GroupBy,
  type ProtectionTier,
  type RawFileEntry,
  type SortMode,
} from "./memory-management.ts";

export type FileMemoryRow = {
  kind: "file";
  rowId: `file:${string}`;
  title: string;
  path: string;
  contentPath: string;
  sortTime: string;
  size: number;
  sourceLabel: string;
  stale: boolean;
  protection: ProtectionTier;
};

/** Memory rows are files. The canonical-vault variant went with the vault
 *  itself — that store lives in the dedicated memory application now. */
export type MemoryRow = FileMemoryRow;
export type MemoryFeedState = "loading" | "ready" | "error";
export type MemoryListPresentation =
  | "loading"
  | "rows"
  | "empty"
  | "unavailable";

type BuildArgs = {
  files: RawFileEntry[];
  familiarFilter: string;
  query: string;
  sourceFilter: "all" | string;
  sortMode: SortMode;
  staleOnly: boolean;
  familiarLabel?: (id: string) => string;
  now?: number;
};

export function memoryListPresentation(input: {
  filesState: MemoryFeedState;
  rowCount: number;
}): MemoryListPresentation {
  if (input.rowCount > 0) return "rows";
  if (input.filesState === "loading") return "loading";
  if (input.filesState === "ready") return "empty";
  return "unavailable";
}

export function reconcileMemorySelection(input: {
  selectedRowId: string | null;
  rowIds: readonly string[];
  filesState: MemoryFeedState;
}): string | null {
  const { selectedRowId } = input;
  if (!selectedRowId || input.rowIds.includes(selectedRowId)) {
    return selectedRowId;
  }
  if (
    selectedRowId.startsWith("file:") &&
    input.filesState === "loading"
  ) {
    return selectedRowId;
  }
  return null;
}

function baseName(path: string): string {
  const segments = path.split("/").filter(Boolean);
  return segments[segments.length - 1] ?? path;
}


export function buildMemoryRows(args: BuildArgs): MemoryRow[] {
  const query = args.query.trim().toLowerCase();

  const fileRows: FileMemoryRow[] = args.files
    .filter(
      (entry) =>
        args.sourceFilter === "all" || entry.sourceKind === args.sourceFilter,
    )
    .filter((entry) => entry.familiarId === args.familiarFilter)
    .filter((entry) => fileMemoryMatches(entry, query))
    .map((entry) => {
      const managed = normalizeFileEntry(entry);
      return {
        kind: "file",
        rowId: `file:${entry.fullPath}`,
        title: baseName(entry.relPath),
        path: entry.fullPath,
        contentPath: entry.fullPath,
        sortTime: entry.modified,
        size: entry.size,
        sourceLabel: entry.sourceKindLabel,
        stale: detectStale(managed).stale,
        protection: classifyProtection(entry.fullPath),
      };
    });

  const rows: MemoryRow[] = args.staleOnly
    ? fileRows.filter((row) => row.stale)
    : fileRows;
  const size = (row: MemoryRow): number => row.size;
  const compare: Record<SortMode, (a: MemoryRow, b: MemoryRow) => number> = {
    recent: (a, b) =>
      a.sortTime < b.sortTime ? 1 : a.sortTime > b.sortTime ? -1 : 0,
    oldest: (a, b) =>
      a.sortTime > b.sortTime ? 1 : a.sortTime < b.sortTime ? -1 : 0,
    name: (a, b) => a.title.localeCompare(b.title),
    size: (a, b) => size(b) - size(a),
    staleFirst: (a, b) => Number(b.stale) - Number(a.stale),
  };
  return rows.sort(compare[args.sortMode]);
}

export type MemoryRowGroup = {
  key: string;
  label: string;
  rows: MemoryRow[];
};

const TYPE_LABEL = {
  file: "Files",
} satisfies Record<MemoryRow["kind"], string>;

function rowDateBucket(
  iso: string,
  now: number,
): { key: string; label: string } {
  const time = Date.parse(iso);
  if (Number.isNaN(time) || !time) return { key: "z-unknown", label: "Unknown" };
  const ageDays = (now - time) / 86_400_000;
  if (ageDays < 1) return { key: "a-today", label: "Today" };
  if (ageDays < 7) return { key: "b-week", label: "This week" };
  if (ageDays < 31) return { key: "c-month", label: "This month" };
  return { key: "d-older", label: "Older" };
}

export function groupMemoryRows(
  rows: MemoryRow[],
  by: GroupBy,
  now = Date.now(),
): MemoryRowGroup[] {
  if (by === "none") return [{ key: "all", label: "All", rows: [...rows] }];
  const groups = new Map<string, MemoryRowGroup>();
  for (const row of rows) {
    let key: string;
    let label: string;
    if (by === "type") {
      key = row.kind;
      label = TYPE_LABEL[row.kind];
    } else if (by === "source") {
      key = row.sourceLabel;
      label = row.sourceLabel;
    } else if (by === "date") {
      ({ key, label } = rowDateBucket(row.sortTime, now));
    } else {
      key = "z:files";
      label = "Files";
    }
    if (!groups.has(key)) groups.set(key, { key, label, rows: [] });
    groups.get(key)!.rows.push(row);
  }
  return [...groups.values()].sort((a, b) => a.key.localeCompare(b.key));
}

/** A calendar day on the memory timeline (#7095). */
export type MemoryTimelineDay = {
  /** Local date (`2026-12-17`), or `undated` for a row without a valid time. */
  key: string;
  label: string;
  rows: MemoryRow[];
};

/** A timeline only reads in date order, and grouping by type or source is a
 *  different arrangement the user chose; those keep the plain list. */
export function memoryUsesTimeline(sortMode: SortMode, groupMode: GroupBy): boolean {
  return (sortMode === "recent" || sortMode === "oldest") && (groupMode === "none" || groupMode === "date");
}

const DAY_MS = 86_400_000;

function localDayStart(date: Date): number {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

function localDayKey(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** Today, Yesterday, a weekday within the last week, then the full date —
 *  the same names chat recency uses, in the user's date order. */
function timelineDayLabel(date: Date, prefs: DateTimePrefs, now: Date): string {
  const ageDays = Math.round((localDayStart(now) - localDayStart(date)) / DAY_MS);
  if (ageDays === 0) return "Today";
  if (ageDays === 1) return "Yesterday";
  if (ageDays > 1 && ageDays < 7) return date.toLocaleDateString([], { weekday: "long" });
  return formatDate(date, prefs, { weekday: true, year: date.getFullYear() !== now.getFullYear() });
}

/**
 * Rows by local calendar day, keeping the rows' own order (newest or oldest
 * first) and naming each day once. Rows without a valid time share one
 * "Undated" day where the order puts them.
 */
export function memoryTimelineDays(
  rows: readonly MemoryRow[],
  prefs: DateTimePrefs,
  now = Date.now(),
): MemoryTimelineDay[] {
  const today = new Date(now);
  const days: MemoryTimelineDay[] = [];
  const byKey = new Map<string, MemoryTimelineDay>();
  for (const row of rows) {
    const time = Date.parse(row.sortTime);
    const date = Number.isNaN(time) ? null : new Date(time);
    const key = date ? localDayKey(date) : "undated";
    let day = byKey.get(key);
    if (!day) {
      day = { key, label: date ? timelineDayLabel(date, prefs, today) : "Undated", rows: [] };
      byKey.set(key, day);
      days.push(day);
    }
    day.rows.push(row);
  }
  return days;
}

/**
 * A row's name on the timeline. A dated file repeats the heading it sits under,
 * so it reads as what it is: its own words, or "Daily note". Edited on another
 * day, it says which day it is for.
 */
export function memoryTimelineTitle(
  row: Pick<MemoryRow, "title" | "sortTime">,
  prefs: DateTimePrefs,
  now = Date.now(),
): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})(?:[-_ ]+(.+?))?\.(?:md|markdown|txt)$/i.exec(row.title);
  if (!match) return row.title;
  const [, year, month, day, rest = ""] = match;
  const date = new Date(Number(year), Number(month) - 1, Number(day));
  if (date.getMonth() !== Number(month) - 1 || date.getDate() !== Number(day)) return row.title;
  const words = /[a-z]/i.test(rest) ? rest.replace(/[-_]+/g, " ").trim() : "";
  const name = words ? words[0].toUpperCase() + words.slice(1) : "Daily note";
  const edited = Date.parse(row.sortTime);
  if (!Number.isNaN(edited) && localDayKey(new Date(edited)) === localDayKey(date)) return name;
  return `${name} · ${timelineDayLabel(date, prefs, new Date(now))}`;
}
