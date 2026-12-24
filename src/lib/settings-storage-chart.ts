/**
 * Pure shaping for the Settings storage view: the local space-usage rows as
 * ranked chart rows, their size text, and the chart's one-sentence summary.
 * No chart library and no clock, so the rules unit-test on their own.
 */

import { formatBytes, type SpaceUsageRow } from "@/lib/dashboard-analytics";

export type StorageChartRow = {
  key: string;
  label: string;
  bytes: number;
  /** "34 MB", or "at least 34 MB" when the scan hit its cap for the area. */
  sizeText: string;
  /** "12 files", or "at least 5,000 files" for a capped area. */
  filesText: string;
  lastModifiedMs: number | null;
  truncated: boolean;
  href: string | null;
  actionLabel: string | null;
};

/** Height of one chart row: the name and size line above an 8px bar. */
export const STORAGE_ROW_HEIGHT = 40;

const count = new Intl.NumberFormat("en-US");

export function storageSizeText(bytes: number, truncated: boolean): string {
  const size = formatBytes(bytes);
  return truncated ? `at least ${size}` : size;
}

function filesText(files: number, truncated: boolean): string {
  const text = `${count.format(files)} ${files === 1 ? "file" : "files"}`;
  return truncated ? `at least ${text}` : text;
}

/** Largest first; equal sizes keep a stable alphabetical order. */
export function storageChartRows(rows: SpaceUsageRow[]): StorageChartRow[] {
  return [...rows]
    .sort((a, b) => b.bytes - a.bytes || a.label.localeCompare(b.label))
    .map((row) => ({
      key: row.id,
      label: row.label,
      bytes: row.bytes,
      sizeText: storageSizeText(row.bytes, row.truncated),
      filesText: filesText(row.files, row.truncated),
      lastModifiedMs: row.lastModifiedMs,
      truncated: row.truncated,
      href: row.href,
      actionLabel: row.actionLabel,
    }));
}

/** The total across areas. A capped area makes the total a lower bound too. */
export function storageTotalText(rows: StorageChartRow[]): string {
  const total = rows.reduce((sum, row) => sum + row.bytes, 0);
  return storageSizeText(total, rows.some((row) => row.truncated));
}

/** Past this many areas the summary names the largest and counts the rest. */
const SUMMARY_LIMIT = 8;

export function summarizeStorage(rows: StorageChartRow[]): string {
  if (rows.length === 0) return "Storage by area: nothing stored yet.";
  const named = rows.slice(0, SUMMARY_LIMIT).map((row) => `${row.label} ${row.sizeText}`);
  const rest = rows.length - named.length;
  const noun = rows.length === 1 ? "area" : "areas";
  return `Bar chart, storage by area, ${rows.length} ${noun}, largest first, total ${storageTotalText(rows)}: ${named.join(", ")}${
    rest > 0 ? `, and ${rest} more` : ""
  }.`;
}
