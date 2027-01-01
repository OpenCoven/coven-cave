import assert from "node:assert/strict";
import { sessionsPerDay, spaceUsageRows, formatBytes } from "./dashboard-analytics.ts";
import type { SpaceUsageArea } from "./server/space-usage.ts";
import { sessionRow } from "../../tests/fixtures/session-row.ts";

const NOW = Date.parse("2026-06-29T12:00:00Z");
const day = (offset: number) => new Date(NOW - offset * 86400_000).toISOString();
const sess = (id: string, familiarId: string, createdOffset: number, archived = false) => sessionRow({
  id, familiarId, created_at: day(createdOffset), updated_at: day(createdOffset),
  archived_at: archived ? day(0) : null, title: id,
});

const sessions = [
  sess("a", "f1", 0), sess("b", "f1", 0), sess("c", "f1", 3),
  sess("d", "f2", 0),
  sess("old", "f1", 30),       // outside 7d window
  sess("arch", "f1", 0, true), // archived → excluded
];

// ── sessionsPerDay: length=days, oldest→newest, today's bucket counts today ────
const f1Days = sessionsPerDay(sessions, "f1", NOW, 7);
assert.equal(f1Days.length, 7, "one bucket per day");
assert.equal(f1Days[6], 2, "two f1 sessions today (a,b); archived excluded");
assert.equal(f1Days[3], 1, "one f1 session 3 days ago");
assert.equal(f1Days[0], 0, "nothing 6 days ago");
assert.equal(sessionsPerDay(sessions, null, NOW, 7)[6], 3, "null familiarId counts all (a,b,d)");

// ── Space usage rows: share, cleanup destinations, formatting ─
const area = (id: string, label: string, bytes: number, files: number, over: Partial<SpaceUsageArea> = {}): SpaceUsageArea => ({
  id, label, relPath: `~/.coven/${id}`, exists: true, bytes, files, lastModifiedMs: NOW - bytes, truncated: false, ...over,
});
const spaceAreas = [
  area("memory", "Familiar memory", 3000, 3),
  area("conversations", "Chat transcripts", 6000, 10),
  area("trash", "Trash", 1000, 1, { truncated: true }),
  area("flows", "Flows", 0, 0),                        // empty → dropped
  { ...area("journal", "Journal", 0, 0), exists: false }, // missing → dropped
];
const spaceRows = spaceUsageRows(spaceAreas);
assert.deepEqual(spaceRows.map((r) => r.id).sort(), ["conversations", "memory", "trash"], "empty and missing areas are dropped");
assert.equal(spaceRows.find((r) => r.id === "conversations")?.sharePct, 60, "share is pct of total scanned bytes");
assert.equal(spaceRows.find((r) => r.id === "memory")?.href, "/?mode=agents", "memory row carries a cleanup destination");
const trash = spaceRows.find((r) => r.id === "trash");
assert.ok(trash);
assert.equal(trash.href, null, "areas without an owning surface stay plain rows");
assert.equal(trash.truncated, true, "truncation flag survives to the row");

assert.equal(formatBytes(0), "0 B");
assert.equal(formatBytes(512), "512 B");
assert.equal(formatBytes(2048), "2.0 KB");
assert.equal(formatBytes(1024 * 1024 * 34), "34 MB");
assert.equal(formatBytes(1024 ** 3 * 1.5), "1.5 GB");

console.log("dashboard-analytics.test.ts passed");
