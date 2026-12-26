import assert from "node:assert/strict";
import * as memoryRowsModule from "./memory-rows.ts";
import { buildMemoryRows, groupMemoryRows, type MemoryRow } from "./memory-rows.ts";

// Memory rows are files. The canonical-vault variant went with the vault
// itself, which lives in the dedicated memory application now, so the cases
// below that proved canonical/file INTERLEAVING, canonical scoping, the safe
// search-field allowlist and the missing-summary reconciliation went with it.
//
// Every case that was really about FILE behaviour is kept, including the ones
// that happened to be written as "files survive a canonical failure" — those
// assert that one feed's state does not decide the list's, which still holds
// with one feed.

const NOW = Date.parse("2026-06-13T12:00:00Z");

const files = [
  {
    fullPath: "/Users/x/.coven/echo/memory/old.md",
    relPath: "old.md",
    rootLabel: "echo",
    sourceKind: "coven-origin",
    sourceKindLabel: "Coven origin",
    size: 2048,
    modified: "2026-01-01T00:00:00Z",
    familiarId: "echo",
  },
  {
    fullPath: "/Users/x/.coven/echo/memory/new.md",
    relPath: "new.md",
    rootLabel: "echo",
    sourceKind: "runtime",
    sourceKindLabel: "Runtime memory",
    size: 100,
    modified: "2026-06-13T11:30:00Z",
    familiarId: "echo",
  },
];

function rows(
  overrides: Partial<Parameters<typeof buildMemoryRows>[0]> = {},
): MemoryRow[] {
  return buildMemoryRows({
    files,
    familiarFilter: "echo",
    query: "",
    sourceFilter: "all",
    sortMode: "recent",
    staleOnly: false,
    familiarLabel: (id) => (id === "echo" ? "Echo" : id),
    now: NOW,
    ...overrides,
  });
}

// ── Ordering ─────────────────────────────────────────────────────────────────
{
  const result = rows();
  assert.deepEqual(
    result.map((row) => row.rowId),
    [
      "file:/Users/x/.coven/echo/memory/new.md",
      "file:/Users/x/.coven/echo/memory/old.md",
    ],
    "rows sort by recency, newest first",
  );
  assert.ok(
    result.every((row) => row.kind === "file"),
    "every row is a file row",
  );
}

// ── Scoping ──────────────────────────────────────────────────────────────────
{
  const result = rows({ familiarFilter: "other" });
  assert.equal(result.length, 0, "file rows are familiar-scoped");
}

{
  assert.deepEqual(
    rows({ sourceFilter: "runtime" }).map((row) => row.rowId),
    ["file:/Users/x/.coven/echo/memory/new.md"],
    "source filters narrow the file list",
  );
}

// ── Search ───────────────────────────────────────────────────────────────────
{
  assert.deepEqual(
    rows({ query: "/Users/x/.coven/echo/memory/new.md" }).map((row) => row.rowId),
    ["file:/Users/x/.coven/echo/memory/new.md"],
    "file search retains path matching",
  );
  assert.deepEqual(
    rows({ query: "runtime memory" }).map((row) => row.rowId),
    ["file:/Users/x/.coven/echo/memory/new.md"],
    "file search matches the source label",
  );
}

// ── Sorting ──────────────────────────────────────────────────────────────────
{
  assert.deepEqual(
    rows({ sortMode: "name" }).map((row) => row.title),
    ["new.md", "old.md"],
    "name sort is alphabetical",
  );
  assert.deepEqual(
    rows({ sortMode: "size" }).map((row) => row.title),
    ["old.md", "new.md"],
    "size sort is largest first",
  );
}

// ── Grouping ─────────────────────────────────────────────────────────────────
const groupedRows: MemoryRow[] = [
  {
    kind: "file",
    rowId: "file:/x/new.md",
    title: "new.md",
    path: "/x/new.md",
    contentPath: "/x/new.md",
    size: 10,
    sortTime: "2026-06-13T10:00:00Z",
    sourceLabel: "Runtime memory",
    stale: false,
    protection: "normal",
  },
  {
    kind: "file",
    rowId: "file:/x/old.md",
    title: "old.md",
    path: "/x/old.md",
    contentPath: "/x/old.md",
    size: 20,
    sortTime: "2026-01-01T00:00:00Z",
    sourceLabel: "Coven origin",
    stale: false,
    protection: "normal",
  },
];

{
  const groups = groupMemoryRows(groupedRows, "type");
  assert.deepEqual(
    groups.map((group) => group.label),
    ["Files"],
    "type grouping has one label now that files are the only kind",
  );
}

{
  const groups = groupMemoryRows(groupedRows, "source");
  assert.deepEqual(
    groups.map((group) => group.label).sort(),
    ["Coven origin", "Runtime memory"],
    "source grouping splits by the file's own source label",
  );
}

{
  const groups = groupMemoryRows(groupedRows, "date", NOW);
  assert.equal(groups.find((group) => group.label === "Today")?.rows.length, 1);
  assert.equal(groups.find((group) => group.label === "Older")?.rows.length, 1);
}

// ── Presentation ─────────────────────────────────────────────────────────────
// The distinction these cases defend is unchanged: an EMPTY list means
// something different depending on whether the feed settled. A failed feed with
// no rows must never render as true-empty, because "nothing here" and "we could
// not look" are different claims.
{
  const presentation = (
    memoryRowsModule as typeof memoryRowsModule & {
      memoryListPresentation(input: {
        filesState: "loading" | "ready" | "error";
        rowCount: number;
      }): "loading" | "rows" | "empty" | "unavailable";
    }
  ).memoryListPresentation;
  assert.equal(typeof presentation, "function", "memory list presentation is exported");
  assert.equal(
    presentation({ filesState: "error", rowCount: 1 }),
    "rows",
    "rows already loaded stay visible through a later failure",
  );
  assert.equal(
    presentation({ filesState: "error", rowCount: 0 }),
    "unavailable",
    "a failed empty feed never masquerades as true-empty",
  );
  assert.equal(
    presentation({ filesState: "ready", rowCount: 0 }),
    "empty",
    "true-empty requires the feed to be ready",
  );
  assert.equal(
    presentation({ filesState: "loading", rowCount: 0 }),
    "loading",
    "an unsettled feed reads as loading, not empty",
  );
}

// ── Selection reconciliation ─────────────────────────────────────────────────
{
  const reconcile = (
    memoryRowsModule as typeof memoryRowsModule & {
      reconcileMemorySelection(input: {
        selectedRowId: string | null;
        rowIds: readonly string[];
        filesState: "loading" | "ready" | "error";
      }): string | null;
    }
  ).reconcileMemorySelection;
  assert.equal(typeof reconcile, "function", "selection reconciliation is exported");
  assert.equal(
    reconcile({
      selectedRowId: "file:/x/new.md",
      rowIds: ["file:/x/new.md"],
      filesState: "ready",
    }),
    "file:/x/new.md",
    "a visible selection stays selected",
  );
  assert.equal(
    reconcile({
      selectedRowId: "file:/x/new.md",
      rowIds: [],
      filesState: "loading",
    }),
    "file:/x/new.md",
    "a selection survives while its feed is still settling",
  );
  assert.equal(
    reconcile({
      selectedRowId: "file:/x/new.md",
      rowIds: [],
      filesState: "ready",
    }),
    null,
    "a removed or query-filtered row returns to the list once settled",
  );
  assert.equal(
    reconcile({
      selectedRowId: "file:/x/new.md",
      rowIds: [],
      filesState: "error",
    }),
    null,
    "a failed feed also releases a selection that is no longer present",
  );
}

// #7095: in date order, memories read as a timeline of days.
{
  const { memoryTimelineDays, memoryUsesTimeline } = memoryRowsModule;
  assert.equal(typeof memoryTimelineDays, "function", "the timeline helper is exported");
  // Local wall-clock times, so the day boundaries hold in any time zone.
  const local = (y: number, m: number, d: number, h = 12, min = 0) => new Date(y, m - 1, d, h, min).toISOString();
  const now = new Date(2026, 11, 17, 15, 0).getTime(); // Thu 17 Dec 2026, 15:00
  const row = (id: string, sortTime: string) => ({
    kind: "file", rowId: `file:/m/${id}`, title: `${id}.md`, path: `/m/${id}`, contentPath: `/m/${id}`,
    sortTime, size: 1, sourceLabel: "Coven origin", stale: false, protection: "normal",
  }) as MemoryRow;
  const rows = [
    row("late-today", local(2026, 12, 17, 9, 30)),
    row("early-today", local(2026, 12, 17, 0, 5)),
    row("late-yesterday", local(2026, 12, 16, 23, 59)),
    row("monday", local(2026, 12, 14)),
    row("last-week", local(2026, 12, 10)),
    row("last-year", local(2025, 12, 31)),
    row("undated", "not a date"),
  ];
  const prefs = { clock: "24h", date: "mmdd" } as const;
  const days = memoryTimelineDays(rows, prefs, now);
  assert.deepEqual(
    days.map((day) => [day.label, day.rows.map((r) => r.rowId.slice(8))]),
    [
      ["Today", ["late-today", "early-today"]],
      ["Yesterday", ["late-yesterday"]],
      ["Monday", ["monday"]],
      ["Thursday, Dec 10", ["last-week"]],
      ["Wednesday, Dec 31, 2025", ["last-year"]],
      ["Undated", ["undated"]],
    ],
    "calendar days in the rows' own order, named like chat recency",
  );
  assert.equal(new Set(days.map((day) => day.key)).size, days.length, "each day has its own key");
  assert.equal(days[0].rows.length + days[1].rows.length, 3);
  assert.equal(memoryTimelineDays(rows, { clock: "24h", date: "ddmm" }, now)[3].label, "Thursday, 10 Dec", "day-first dates follow the preference");
  assert.deepEqual(
    memoryTimelineDays([...rows].reverse(), prefs, now).map((day) => day.label),
    ["Undated", "Wednesday, Dec 31, 2025", "Thursday, Dec 10", "Monday", "Yesterday", "Today"],
    "oldest-first keeps its order",
  );
  assert.deepEqual(memoryTimelineDays([], prefs, now), []);

  for (const sort of ["recent", "oldest"] as const) {
    for (const group of ["none", "date"] as const) assert.equal(memoryUsesTimeline(sort, group), true, `${sort}/${group}`);
    for (const group of ["type", "source", "familiar"] as const) assert.equal(memoryUsesTimeline(sort, group), false, `${sort}/${group}`);
  }
  for (const sort of ["name", "size", "staleFirst"] as const) assert.equal(memoryUsesTimeline(sort, "none"), false, sort);
}
