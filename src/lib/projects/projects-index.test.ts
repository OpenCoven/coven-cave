import { test } from "node:test";
import assert from "node:assert/strict";

import {
  DEFAULT_INDEX_SORT,
  EMPTY_FILTER_REASONS,
  INDEX_LAYOUTS,
  PINNED_SECTION_KEY,
  buildIndexRows,
  filterTabDisabled,
  indexEmptyState,
  indexSummaryParts,
  displayProjectRoot,
  indexFilterCounts,
  shortProjectRoot,
  visibleIndexFilters,
  indexSections,
  indexSummary,
  moveRowFocus,
  nextIndexSort,
  projectInitials,
  rowMatchesQuery,
  sectionNamePeek,
  taskSummary,
  visibleIndexRows,
  type ProjectIndexRow,
} from "./projects-index.ts";
import { emptyProjectStats } from "./project-stats.ts";

const NOW = Date.parse("2026-12-09T12:00:00.000Z");
const ago = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString();

const project = (id: string, name: string, extra = {}) => ({
  id,
  name,
  root: `/Users/val/code/${id}`,
  createdAt: ago(100_000),
  updatedAt: ago(100_000),
  ...extra,
});

const withStats = (extra = {}) => ({ ...emptyProjectStats(), ...extra });

const projects = [
  project("cave", "Coven Cave", { repoUrl: "https://github.com/OpenCoven/coven-cave" }),
  project("docs", "Coven Docs", { repoUrl: "https://github.com/OpenCoven/coven-docs" }),
  project("hearth", "Hearth API", { repoUrl: "https://github.com/moonlit-labs/hearth-api" }),
  project("notes", "notes", { root: "/Users/val/scratch/notes" }),
];

const stats = new Map([
  ["cave", withStats({ running: 3, open: 14, needsYou: 3, lastActiveAt: ago(2), tasks: { queued: 8, running: 3, review: 2, failed: 1, completed: 6 } })],
  ["docs", withStats({ open: 2, needsYou: 2, lastActiveAt: ago(60), tasks: { queued: 0, running: 0, review: 2, failed: 0, completed: 0 } })],
  ["hearth", withStats({ lastActiveAt: ago(30) })],
]);

const rows = (pins: string[] = []) => buildIndexRows({ projects, stats, pins: new Set(pins), now: NOW });

test("a row carries its status, repository slug and home-relative root", () => {
  const [cave, , , notes] = rows();
  assert.equal(cave.status.label, "3 running");
  assert.equal(cave.repoSlug, "OpenCoven/coven-cave");
  assert.equal(cave.displayRoot, "~/code/cave");
  assert.equal(notes.repoSlug, null);
  assert.equal(notes.status.kind, "quiet", "a project with no stats is quiet, not broken");
});

test("the home folder reads ~ on every platform, and other paths are unchanged", () => {
  assert.equal(displayProjectRoot("/Users/val/code/app"), "~/code/app");
  assert.equal(displayProjectRoot("/home/val/code/app"), "~/code/app");
  assert.equal(displayProjectRoot("C:\\Users\\val\\code\\app"), "~/code/app");
  assert.equal(displayProjectRoot("/Users/val"), "~");
  assert.equal(displayProjectRoot("/workspace/coven-cave"), "/workspace/coven-cave");
  assert.equal(displayProjectRoot("/Users"), "/Users");
});

// ── A short root and filters that separate something (issue 7164) ─────────

test("a short root keeps the head and the last two folders", () => {
  assert.equal(shortProjectRoot("/Users/val/code/cave"), "~/code/cave");
  assert.equal(shortProjectRoot("/Users/val/Documents/GitHub/OpenCoven/coven-cave/"), "~/…/OpenCoven/coven-cave");
  assert.equal(shortProjectRoot("/private/tmp/a/b/scratchpad/demo-garden"), "/…/scratchpad/demo-garden");
  assert.equal(shortProjectRoot("D:\\work\\a\\b\\c\\d"), "D:/…/c/d");
  assert.equal(shortProjectRoot("/workspace/coven-cave"), "/workspace/coven-cave");
  assert.equal(shortProjectRoot("/"), "/");
  assert.equal(rows()[0].shortRoot, "~/code/cave");
});

test("filters show only the states that separate projects, and never hide the one you are on", () => {
  const c = (all: number, active: number, needs: number, quiet: number) => ({ all, active, needs, quiet });
  assert.deepEqual(visibleIndexFilters(c(5, 1, 1, 4), "all"), ["all", "active", "needs", "quiet"]);
  assert.deepEqual(visibleIndexFilters(c(5, 0, 0, 5), "all"), ["all"], "every project in one state separates nothing");
  assert.deepEqual(visibleIndexFilters(c(1, 1, 1, 0), "all"), ["all"], "one project separates nothing");
  assert.deepEqual(visibleIndexFilters(c(5, 0, 0, 5), "needs"), ["all", "needs"], "the chosen tab stays when it empties");
  assert.deepEqual(visibleIndexFilters(c(0, 0, 0, 0), "all"), ["all"]);
});

test("monograms take the first letters of the first two words", () => {
  assert.equal(projectInitials("Coven Cave"), "CC");
  assert.equal(projectInitials("coven-cave app"), "CC");
  assert.equal(projectInitials("notes"), "NO");
  assert.equal(projectInitials("  "), "?");
});

test("search matches name, path and repository slug, ignoring case", () => {
  const [cave] = rows();
  assert.equal(rowMatchesQuery(cave, "coven"), true);
  assert.equal(rowMatchesQuery(cave, "CODE/CAVE"), true);
  assert.equal(rowMatchesQuery(cave, "opencoven/"), true);
  assert.equal(rowMatchesQuery(cave, "hearth"), false);
  assert.equal(rowMatchesQuery(cave, "   "), true);
});

test("filter counts follow the search, and quiet means neither running nor waiting", () => {
  assert.deepEqual(indexFilterCounts(rows(), ""), { all: 4, active: 1, needs: 2, quiet: 2 });
  assert.deepEqual(indexFilterCounts(rows(), "coven"), { all: 2, active: 1, needs: 2, quiet: 0 });
});

test("the default sort is most recently active first, with pinned projects leading", () => {
  const order = (list: ProjectIndexRow[]) => list.map((row) => row.project.id);
  assert.deepEqual(
    order(visibleIndexRows(rows(), { filter: "all", query: "", sort: DEFAULT_INDEX_SORT })),
    ["cave", "hearth", "docs", "notes"],
  );
  assert.deepEqual(
    order(visibleIndexRows(rows(["notes"]), { filter: "all", query: "", sort: DEFAULT_INDEX_SORT })),
    ["notes", "cave", "hearth", "docs"],
    "a pinned project leads whatever the sort",
  );
  assert.deepEqual(
    order(visibleIndexRows(rows(), { filter: "all", query: "", sort: { key: "name", dir: 1 } })),
    ["cave", "docs", "hearth", "notes"],
  );
  assert.deepEqual(
    order(visibleIndexRows(rows(), { filter: "all", query: "", sort: { key: "tasks", dir: -1 } })),
    ["cave", "docs", "hearth", "notes"],
    "ties fall back to the name",
  );
  assert.deepEqual(
    order(visibleIndexRows(rows(), { filter: "needs", query: "docs", sort: DEFAULT_INDEX_SORT })),
    ["docs"],
  );
});

test("clicking the active column flips it; another column starts in its own direction", () => {
  assert.deepEqual(nextIndexSort(DEFAULT_INDEX_SORT, "recent"), { key: "recent", dir: 1 });
  assert.deepEqual(nextIndexSort(DEFAULT_INDEX_SORT, "name"), { key: "name", dir: 1 });
  assert.deepEqual(nextIndexSort({ key: "name", dir: 1 }, "tasks"), { key: "tasks", dir: -1 });
});

test("the grid leads with Pinned, then one section per organization", () => {
  const sections = indexSections(rows(["docs"]), { searching: false, collapsed: new Set(["moonlit-labs"]) });
  assert.deepEqual(sections.map((section) => section.key), [PINNED_SECTION_KEY, "opencoven", "moonlit-labs", "scratch"]);
  assert.deepEqual(sections[0].rows.map((row) => row.project.id), ["docs"]);
  assert.deepEqual(sections[1].rows.map((row) => row.project.id), ["cave"], "a pinned project is not repeated");
  assert.equal(sections[2].collapsed, true);
  assert.equal(sections[1].label, "OpenCoven");
});

test("a search folds Pinned away and opens every section, so no match is hidden", () => {
  const sections = indexSections(rows(["docs"]), { searching: true, collapsed: new Set(["opencoven"]) });
  assert.equal(sections.some((section) => section.key === PINNED_SECTION_KEY), false);
  assert.deepEqual(sections[0].rows.map((row) => row.project.id), ["cave", "docs"]);
  assert.equal(sections.every((section) => !section.collapsed), true);
});

test("summaries agree in number and leave out zero counts", () => {
  assert.equal(indexSummary(rows()), "4 projects · 1 active · 2 need you");
  assert.equal(indexSummary(rows().slice(3)), "1 project");
  assert.equal(indexSummary(rows().slice(1, 2)), "1 project · 1 needs you");
  assert.equal(taskSummary({ open: 14, needsYou: 3 }), "14 open · 3 for you");
  assert.equal(taskSummary({ open: 4, needsYou: 0 }), "4 open");
  assert.equal(taskSummary({ open: 0, needsYou: 0 }), "No open tasks");
  assert.equal(sectionNamePeek(["A", "B", "C", "D", "E"]), "A, B, C +2");
  assert.equal(sectionNamePeek(["A", "B"]), "A, B");
});

test("row focus moves inside the list and starts at the nearest end", () => {
  assert.equal(moveRowFocus(null, 1, 3), 0);
  assert.equal(moveRowFocus(null, -1, 3), 2);
  assert.equal(moveRowFocus(2, 1, 3), 2);
  assert.equal(moveRowFocus(0, -1, 3), 0);
  assert.equal(moveRowFocus(1, 1, 3), 2);
  assert.equal(moveRowFocus(0, 1, 0), null);
});

// ── Filters and calm empty states (#6842, #6843) ───────────────────────────

test("an empty status tab is disabled with a reason, except All and the tab already chosen", () => {
  assert.equal(filterTabDisabled("active", 0, "all"), true);
  assert.equal(filterTabDisabled("active", 2, "all"), false);
  assert.equal(filterTabDisabled("all", 0, "active"), false);
  assert.equal(filterTabDisabled("needs", 0, "needs"), false, "a tab that empties under you keeps you there");
  for (const reason of Object.values(EMPTY_FILTER_REASONS)) {
    assert.match(reason, /^[A-Z][^!]*\.$/, "one sentence, sentence case, no exclamation");
  }
});

test("each empty state offers one action that fits it", () => {
  assert.deepEqual(indexEmptyState("active", "").action, { label: "Start a task in a project", kind: "start-task" });
  assert.equal(indexEmptyState("needs", "").action.kind, "show-all");
  assert.equal(indexEmptyState("quiet", "").headline, "Every project has seen work lately.");
  const search = indexEmptyState("active", "  zzz ");
  assert.equal(search.headline, "No projects match “zzz”.");
  assert.equal(search.action.kind, "clear-search", "a search outranks the tab");
});

test("the subtitle splits off the needs-you count so it can link to that tab", () => {
  const parts = indexSummaryParts(rows());
  assert.equal(`${parts.lead} · ${parts.needs} ${parts.needs === 1 ? "needs" : "need"} you`, indexSummary(rows()));
});

test("Rows and Grid are the layouts; Access is a mode of its own", () => {
  assert.deepEqual([...INDEX_LAYOUTS], ["rows", "grid"]);
});
