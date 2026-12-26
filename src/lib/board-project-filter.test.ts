import assert from "node:assert/strict";
import test, { beforeEach } from "node:test";
import {
  boardProjectScope, effectiveProjectSelection, readProjectSelection,
  resetProjectSelectionsForTests, toggleProject, writeProjectSelection,
} from "./board-project-filter.ts";

const store = new Map<string, string>();
let reads = 0;
(globalThis as { window?: unknown }).window = {
  localStorage: {
    getItem: (key: string) => { reads += 1; return store.get(key) ?? null; },
    setItem: (key: string, value: string) => { store.set(key, value); },
    removeItem: (key: string) => { store.delete(key); },
  },
};
beforeEach(() => { store.clear(); reads = 0; resetProjectSelectionsForTests(); });
const ids = (selection: ReadonlySet<string> | null) => (selection ? [...selection] : null);

test("each familiar keeps its own projects, and several share a key in any order", () => {
  assert.equal(boardProjectScope("nova"), "nova");
  assert.equal(boardProjectScope(null), "all");
  assert.equal(boardProjectScope("nova", new Set()), "all");
  assert.equal(boardProjectScope(null, new Set(["sage", "nova"])), boardProjectScope(null, new Set(["nova", "sage"])));
  writeProjectSelection("nova", new Set(["a"]));
  writeProjectSelection("sage", new Set(["b", "c"]));
  resetProjectSelectionsForTests();
  assert.deepEqual(ids(readProjectSelection("nova")), ["a"]);
  assert.deepEqual(ids(readProjectSelection("sage")), ["b", "c"]);
});

test("storage is read once per familiar, and all projects stores nothing", () => {
  assert.equal(readProjectSelection("nova"), null);
  readProjectSelection("nova");
  assert.equal(reads, 1);
  writeProjectSelection("nova", new Set(["a"]));
  assert.equal(store.size, 1);
  writeProjectSelection("nova", null);
  assert.equal(store.size, 0);
  assert.equal(readProjectSelection("nova"), null);
  assert.equal(reads, 1);
});

test("damaged storage shows every project", () => {
  for (const raw of ["{", "[]", '"a"', "[1,null]"]) {
    resetProjectSelectionsForTests();
    store.set("cave:board:projects:nova", raw);
    assert.equal(readProjectSelection("nova"), null, raw);
  }
});

test("a saved project with no tasks left never empties the board", () => {
  assert.equal(effectiveProjectSelection(new Set(["gone"]), ["a", "b"]), null);
  assert.deepEqual(ids(effectiveProjectSelection(new Set(["gone", "a"]), ["a", "b"])), ["a"]);
  assert.equal(effectiveProjectSelection(new Set(["a", "b"]), ["a", "b"]), null);
});

test("choosing projects narrows from all, adds, removes, and returns to all", () => {
  const all = ["a", "b", "c"];
  const one = toggleProject(null, "a", all);
  assert.deepEqual(ids(one), ["a"]);
  const two = toggleProject(one, "b", all);
  assert.deepEqual(ids(two), ["a", "b"]);
  assert.equal(toggleProject(two, "c", all), null);
  assert.deepEqual(ids(toggleProject(two, "a", all)), ["b"]);
  assert.equal(toggleProject(one, "a", all), null);
});
