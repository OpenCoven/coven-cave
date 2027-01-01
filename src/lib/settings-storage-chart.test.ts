import assert from "node:assert/strict";
import { spaceUsageRows } from "./dashboard-analytics.ts";
import { storageChartRows, storageSizeText, storageTotalText, summarizeStorage } from "./settings-storage-chart.ts";

const area = (id: string, label: string, bytes: number, files: number, over = {}) => ({
  id, label, relPath: `~/.coven/${id}`, exists: true, bytes, files, lastModifiedMs: 1_000, truncated: false, ...over,
});

// ── Ranked largest first; equal sizes fall back to the name ─
const rows = storageChartRows(spaceUsageRows([
  area("memory", "Familiar memory", 3 * 1024 * 1024, 3),
  area("conversations", "Chat transcripts", 6 * 1024 * 1024, 10),
  area("skills", "Skills", 1024, 1),
  area("prompts", "Prompt templates", 1024, 2),
  area("flows", "Flows", 0, 0), // empty → dropped by spaceUsageRows
]));
assert.deepEqual(rows.map((r) => r.key), ["conversations", "memory", "prompts", "skills"], "largest first, ties by name");
assert.equal(rows[0].sizeText, "6.0 MB");
assert.equal(rows[0].filesText, "10 files");
assert.equal(rows[3].filesText, "1 file", "a single file reads in the singular");

// ── A capped area is a lower bound, and so is any total that includes it ─
assert.equal(storageSizeText(2048, true), "at least 2.0 KB");
const capped = storageChartRows(spaceUsageRows([
  area("workspaces", "Familiar workspaces", 10 * 1024, 5000, { truncated: true }),
  area("journal", "Journal", 1024, 1),
]));
assert.equal(capped[0].sizeText, "at least 10 KB");
assert.equal(capped[0].filesText, "at least 5,000 files");
assert.equal(storageTotalText(capped), "at least 11 KB", "one capped area makes the total a lower bound");
assert.equal(storageTotalText(rows), "9.0 MB", "no capped area: an exact total");

// ── The summary carries the ranking and the values ─
assert.equal(
  summarizeStorage(capped),
  "Bar chart, storage by area, 2 areas, largest first, total at least 11 KB: Familiar workspaces at least 10 KB, Journal 1.0 KB.",
);
assert.equal(summarizeStorage([]), "Storage by area: nothing stored yet.");
const many = storageChartRows(spaceUsageRows(Array.from({ length: 10 }, (_, i) => area(`a${i}`, `Area ${i}`, (i + 1) * 1024, 1))));
assert.match(summarizeStorage(many), /, and 2 more\.$/, "past eight areas the summary counts the rest");

console.log("settings-storage-chart.test.ts passed");
