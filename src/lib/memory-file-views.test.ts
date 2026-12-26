import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  memoryFileCounts,
  memoryFileStats,
  parseMemoryFileView,
  readMemoryFileCounts,
} from "./memory-file-views.ts";

const entry = (familiarId: string | undefined, relPath: string) => ({
  root: "/home/me/.coven/workspaces/familiars/x",
  rootLabel: "Coven workspace files",
  relPath,
  fullPath: `/home/me/.coven/workspaces/familiars/x/${relPath}`,
  size: 2048,
  modified: "2026-12-09T08:00:00.000Z",
  sourceId: "coven",
  sourceKind: "workspace",
  sourceKindLabel: "Workspace",
  rootPath: "/home/me/.coven/workspaces/familiars/x",
  excerpt: "x".repeat(200),
  ...(familiarId ? { familiarId } : {}),
});

const inventory = [
  entry("nova", "MEMORY.md"),
  entry("nova", "memory/2026-12-09.md"),
  entry("sage", "MEMORY.md"),
  entry(undefined, "shared/notes.md"),
];

test("counts are files per familiar, with ownerless files in the total only", () => {
  assert.deepEqual(memoryFileCounts(inventory), { total: 4, byFamiliar: { nova: 2, sage: 1 } });
  assert.deepEqual(memoryFileCounts([]), { total: 0, byFamiliar: {} });
});

test("a familiar id cannot collide with an object's own members", () => {
  const counts = memoryFileCounts([{ familiarId: "constructor" }, { familiarId: "__proto__" }, { familiarId: "constructor" }]);
  assert.equal(counts.byFamiliar.constructor, 2);
  assert.equal(Object.keys(counts.byFamiliar).length, 2);
});

test("stats keep owner, path and modified time, and nothing else", () => {
  const stats = memoryFileStats(inventory);
  assert.equal(stats.length, inventory.length);
  assert.deepEqual(stats[0], {
    familiarId: "nova",
    relPath: "MEMORY.md",
    modified: "2026-12-09T08:00:00.000Z",
  });
  assert.equal("familiarId" in stats[3], false, "an ownerless file stays ownerless");
  for (const stat of stats) {
    assert.equal("excerpt" in stat, false);
    assert.equal("fullPath" in stat, false, "no absolute paths leave the server in this view");
  }
});

test("the smaller views are a fraction of the inventory", () => {
  const many = Array.from({ length: 500 }, (_, index) => entry(index % 2 ? "nova" : "sage", `memory/${index}.md`));
  const full = JSON.stringify({ ok: true, entries: many }).length;
  const counts = memoryFileCounts(many);
  const countsSize = JSON.stringify({ ok: true, total: counts.total, counts: counts.byFamiliar }).length;
  const statsSize = JSON.stringify({ ok: true, entries: memoryFileStats(many) }).length;
  assert.ok(countsSize < 100, `counts answer is ${countsSize} bytes`);
  assert.ok(statsSize < full / 3, `stats answer is ${statsSize} of ${full} bytes`);
});

test("reading a counts answer never yields unknown: a failure is zero files", () => {
  assert.deepEqual([...readMemoryFileCounts({ ok: true, total: 3, counts: { nova: 2, sage: 1 } })], [["nova", 2], ["sage", 1]]);
  for (const bad of [null, undefined, "nope", { ok: false, counts: { nova: 2 } }, { ok: true }, { ok: true, entries: [] }]) {
    const counts = readMemoryFileCounts(bad);
    assert.ok(counts instanceof Map);
    assert.equal(counts.size, 0);
  }
  // Values that are not counts are dropped, not trusted.
  assert.deepEqual([...readMemoryFileCounts({ ok: true, counts: { nova: "2", sage: -1, cody: 4, ghost: 0 } })], [["cody", 4]]);
});

test("the view parameter accepts the two views and rejects anything else", () => {
  assert.equal(parseMemoryFileView(null), null);
  assert.equal(parseMemoryFileView("counts"), "counts");
  assert.equal(parseMemoryFileView("stats"), "stats");
  assert.equal(parseMemoryFileView("everything"), "invalid");
  assert.equal(parseMemoryFileView(""), "invalid");
});

const read = (relative: string) => readFileSync(new URL(relative, import.meta.url), "utf8");

test("the shell counts memory without downloading the inventory", () => {
  const watcher = read("./use-milestone-watch.ts");
  assert.match(watcher, /"\/api\/memory\?view=counts"/, "the milestone watch asks for counts");
  assert.doesNotMatch(watcher, /"\/api\/memory"/, "and never for the full inventory");
  assert.match(watcher, /const memoryCounts = readMemoryFileCounts\(memoryRes\);/);
});

test("the dashboard asks for stats, not the inventory", () => {
  const dashboard = read("../components/dashboard/bento-dashboard.tsx");
  assert.match(dashboard, /"\/api\/memory\?view=stats"/);
  assert.doesNotMatch(dashboard, /"\/api\/memory"/);
});

test("the route answers both views and refuses an unknown one", () => {
  const route = read("../app/api/memory/route.ts");
  assert.match(route, /parseMemoryFileView\(searchParams\.get\("view"\)\)/);
  assert.match(route, /status: 400/);
  assert.match(route, /memoryFileCounts\(entries\)/);
  assert.match(route, /memoryFileStats\(entries\)/);
});
