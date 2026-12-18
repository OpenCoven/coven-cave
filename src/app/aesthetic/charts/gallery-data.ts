/**
 * Data for the /aesthetic/charts gallery.
 *
 * Every number here is a measurement of this repository at one commit, so the
 * gallery charts real data and a reader can check it. Nothing is sampled,
 * smoothed or invented. To refresh, re-run the commands below at a newer
 * commit and replace the whole snapshot, never one series on its own.
 *
 *   Commit   7cecc3b4e297bad1e967878d16a0b11f072b58f4 (origin/main, 7 Dec 2026)
 *   Weeks    twelve whole weeks, Monday 00:00 UTC to Sunday, 14 Sep to 6 Dec 2026
 *
 *   commits      git log --first-parent --format=%cI --since=<start> --until=<end> <commit>
 *   web/native   the same log with `-- src` and `-- src-tauri apps/ios`
 *   weekdays     the same 733 commits, by UTC weekday
 *   files        git ls-tree -r --name-only <commit>, by top folder and by extension
 *   budgets      `pnpm build` at <commit>: scripts/bundle-budget.mjs output
 */

export const SNAPSHOT = {
  commit: "7cecc3b",
  date: "7 Dec 2026",
} as const;

export type WeekRow = { week: string; commits: number; web: number; native: number };

/** Commits that landed on main each week, and how many of them touched web source or the native shells. */
export const WEEKLY_COMMITS: WeekRow[] = [
  { week: "2026-09-14", commits: 68, web: 54, native: 6 },
  { week: "2026-09-21", commits: 84, web: 66, native: 8 },
  { week: "2026-09-28", commits: 89, web: 53, native: 26 },
  { week: "2026-10-05", commits: 65, web: 37, native: 23 },
  { week: "2026-10-12", commits: 88, web: 63, native: 11 },
  { week: "2026-10-19", commits: 85, web: 54, native: 16 },
  { week: "2026-10-26", commits: 63, web: 38, native: 10 },
  { week: "2026-11-02", commits: 33, web: 20, native: 2 },
  { week: "2026-11-09", commits: 31, web: 20, native: 6 },
  { week: "2026-11-16", commits: 43, web: 24, native: 11 },
  { week: "2026-11-23", commits: 12, web: 7, native: 1 },
  { week: "2026-11-30", commits: 72, web: 40, native: 11 },
];

export const TOTAL_COMMITS = 733;

/** The same 733 commits by the weekday they landed on (UTC). */
export const WEEKDAY_COMMITS: Array<{ day: string; commits: number }> = [
  { day: "Mon", commits: 116 },
  { day: "Tue", commits: 86 },
  { day: "Wed", commits: 78 },
  { day: "Thu", commits: 107 },
  { day: "Fri", commits: 95 },
  { day: "Sat", commits: 99 },
  { day: "Sun", commits: 152 },
];

/** Tracked files by top-level folder: the seven largest of 7,069. */
export const FILES_BY_AREA: Array<{ area: string; files: number }> = [
  { area: "src", files: 4891 },
  { area: "docs", files: 679 },
  { area: "scripts", files: 442 },
  { area: "apps", files: 303 },
  { area: "tests", files: 181 },
  { area: "marketplace", files: 141 },
  { area: "src-tauri", files: 126 },
];

export const TOTAL_FILES = 7069;

/**
 * Tracked files by language, from the file extension. Five parts: CSS (188)
 * and Rust (55) are counted in Other, because a ring cannot show a part that
 * small and a sixth colour would not stay tellable from the rest.
 */
export const FILES_BY_LANGUAGE: Array<{ language: string; files: number }> = [
  { language: "TypeScript", files: 4729 },
  { language: "Markdown", files: 466 },
  { language: "JavaScript", files: 405 },
  { language: "Swift", files: 267 },
  { language: "Other", files: 1202 },
];

/** How much of each build budget the production build uses, in percent. */
export const BUDGET_USE: Array<{ budget: string; used: number; detail: string }> = [
  { budget: "Root CSS", used: 82, detail: "524 of 640 KB" },
  { budget: "Shell JS", used: 67, detail: "435 of 650 KB" },
  { budget: "First-load JS", used: 63, detail: "1,761 of 2,800 KB" },
  { budget: "First-load CSS", used: 61, detail: "579 of 945 KB" },
];

/**
 * The five series colours, in the order they are assigned. Written out rather
 * than built from an index so the token gate can read every name.
 */
export const SERIES_COLORS = ["var(--chart-1)", "var(--chart-2)", "var(--chart-3)", "var(--chart-4)", "var(--chart-5)"] as const;

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;

/**
 * "2026-09-14" as "14 Sep". Spelled out here rather than left to Intl, whose
 * short month names differ between engines ("Sep" in one, "Sept" in another),
 * so the server, the browser and the tests would not agree.
 */
export function formatWeek(iso: string): string {
  const [, month, day] = iso.split("-").map(Number);
  return `${day} ${MONTHS[month - 1]}`;
}

const COUNT_FORMAT = new Intl.NumberFormat("en-US");

export function formatCount(value: number): string {
  return COUNT_FORMAT.format(value);
}
