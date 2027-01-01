import assert from "node:assert/strict";
import test from "node:test";
import { setNewestMapEntry, trimOldestMapEntries } from "./ordered-map-cache.ts";

test("setting a key again moves it to the newest place", () => {
  const entries = new Map([["a", 1], ["b", 2]]);
  setNewestMapEntry(entries, "a", 3);
  assert.deepEqual([...entries], [["b", 2], ["a", 3]]);
});

test("trimming drops the oldest entries and stops at the limit", () => {
  const entries = new Map([["a", 1], ["b", 2], ["c", 3]]);
  trimOldestMapEntries(entries, 2);
  assert.deepEqual([...entries.keys()], ["b", "c"]);
  trimOldestMapEntries(entries, 2);
  assert.equal(entries.size, 2);
});

test("a stored undefined key is still an entry that can be dropped", () => {
  const entries = new Map<string | undefined, number>([[undefined, 1], ["b", 2]]);
  trimOldestMapEntries(entries, 1);
  assert.deepEqual([...entries.keys()], ["b"]);
});
