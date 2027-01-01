import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, beforeEach, mock, test } from "node:test";

const envBefore = { ...process.env };
const root = await mkdtemp(path.join(os.tmpdir(), "cave-tombstones-"));
process.env.COVEN_HOME = root;
process.env.COVEN_CAVE_HOME = path.join(root, "cave");
const { addTombstone, readTombstones, removedFamiliarIds, takeTombstone } = await import("./familiar-tombstones.ts");

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.parse("2026-06-15T12:00:00.000Z");
const file = path.join(root, "cave", "removed-familiars.json");
const removed = (id: string, daysAgo = 0) => ({
  id,
  displayName: id,
  removedAt: new Date(NOW - daysAgo * DAY).toISOString(),
  tomlBlock: `[[familiar]]\nid = "${id}"`,
  binding: { model: "test-model" },
});

mock.timers.enable({ apis: ["Date"], now: NOW });
beforeEach(() => rm(file, { force: true }));
after(async () => {
  mock.timers.reset();
  process.env = envBefore;
  await rm(root, { recursive: true, force: true });
});

test("a removed familiar is hidden until it is restored, and restores only once", async () => {
  await addTombstone(removed("sage"));
  await addTombstone(removed("nova"));
  assert.deepEqual(await removedFamiliarIds(), new Set(["sage", "nova"]));

  assert.deepEqual(await takeTombstone("sage"), removed("sage"));
  assert.equal(await takeTombstone("sage"), null);
  assert.deepEqual(await removedFamiliarIds(), new Set(["nova"]));
});

test("two familiars removed at the same moment can both be restored", async () => {
  await Promise.all([addTombstone(removed("sage")), addTombstone(removed("nova"))]);
  assert.deepEqual(await removedFamiliarIds(), new Set(["nova", "sage"]));

  const restored = await Promise.all([takeTombstone("sage"), takeTombstone("nova")]);
  assert.deepEqual(restored, [removed("sage"), removed("nova")]);
  assert.deepEqual(await readTombstones(), []);
});

test("removing a familiar again keeps only its latest settings", async () => {
  await addTombstone(removed("sage", 2));
  const latest = { ...removed("sage"), displayName: "Sage the Second" };
  await addTombstone(latest);
  assert.deepEqual(await readTombstones(), [latest]);
});

test("a familiar removed over 30 days ago can no longer be restored", async () => {
  await addTombstone(removed("recent", 29));
  await addTombstone(removed("old", 31));
  assert.deepEqual(await removedFamiliarIds(), new Set(["recent"]));
  assert.equal((await readTombstones(NOW + 2 * DAY)).length, 0);
});

test("a damaged file hides nobody, and the next removal repairs it", async () => {
  await addTombstone(removed("sage"));
  await writeFile(file, '{ "entries": [');
  assert.deepEqual(await readTombstones(), []);
  await addTombstone(removed("nova"));
  assert.deepEqual(JSON.parse(await readFile(file, "utf8")), { entries: [removed("nova")] });
});
