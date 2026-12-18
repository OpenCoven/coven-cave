import test from "node:test";
import assert from "node:assert/strict";
import {
  readWorkspaceContext,
  writeWorkspaceContext,
} from "./workspace-context-storage.ts";
import type { StorageLike } from "./workspace-context-storage.ts";

function memoryStorage(): StorageLike {
  const store = new Map<string, string>();
  return {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => { store.set(key, value); },
    removeItem: (key: string) => { store.delete(key); },
  };
}

test("migrates only familiar IDs from the last workspace selection", () => {
  const storage = memoryStorage();
  storage.setItem("cave:workspace:project-scope:v1", JSON.stringify("old"));
  const map = JSON.stringify({ old: ["sage", "cody", "cody"], unrelated: ["nova"] });
  storage.setItem("cave:workspace:familiar-scope-by-project:v1", map);
  assert.deepEqual(readWorkspaceContext(storage, []), { projectId: null, familiarIds: ["cody", "sage"] });
  writeWorkspaceContext(storage, { projectId: null, familiarIds: [] });
  assert.deepEqual(readWorkspaceContext(storage, ["nova"], { projectId: "alpha", familiarIds: ["cody"] }).familiarIds, []);
  assert.deepEqual(readWorkspaceContext(storage, ["nova"]), { projectId: null, familiarIds: [] });
  assert.equal(storage.getItem("cave:workspace:familiar-scope-by-project:v1"), map);
});

test("restores the familiar from setup without restoring its project", () => {
  const storage = memoryStorage();
  assert.deepEqual(readWorkspaceContext(storage, [], { projectId: "alpha", familiarIds: ["cody"] }), { projectId: null, familiarIds: ["cody"] });
  assert.deepEqual(readWorkspaceContext(storage, ["nova"], { projectId: "alpha", familiarIds: ["cody"] }).familiarIds, ["nova"]);
  assert.deepEqual(readWorkspaceContext(storage, ["nova"]), { projectId: null, familiarIds: ["nova"] });
});

test("writes the familiar filter atomically and preserves it on a failed update", () => {
  const storage = memoryStorage();
  writeWorkspaceContext(storage, { projectId: null, familiarIds: ["sage", "cody", "sage"] });
  assert.throws(() => writeWorkspaceContext({ ...storage, setItem: () => { throw new Error("quota"); } }, { projectId: null, familiarIds: [] }), /quota/);
  assert.deepEqual(readWorkspaceContext(storage, []).familiarIds, ["cody", "sage"]);
});

test("malformed saved familiar data remains available for recovery", () => {
  const storage = memoryStorage();
  storage.setItem("cave:workspace:familiar-filter:v1", "{}");
  assert.throws(() => readWorkspaceContext(storage, []), /Invalid familiar filter/);
  assert.equal(storage.getItem("cave:workspace:familiar-filter:v1"), "{}");
});
