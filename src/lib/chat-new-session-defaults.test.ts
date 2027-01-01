// New-session defaults (Chat.dc.html 2b — "Save as default").
//
// The button is only worth having if the value it writes actually wins at
// session start, and only safe if a stale value cannot pin a new chat to a
// project that no longer exists. Both are pinned here.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  clearNewSessionDefaults,
  newSessionDefaults,
  newSessionDefaultsMatch,
  readNewSessionDefaults,
  writeNewSessionDefaults,
} from "./chat-new-session-defaults.ts";
import type { CaveProject } from "./cave-projects-types.ts";
import { NO_PROJECT_ID, resolveChatProjectSelection } from "./chat-projects.ts";

function storage(seed: Record<string, string> = {}) {
  const map = new Map(Object.entries(seed));
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => map.set(k, v),
    removeItem: (k: string) => map.delete(k),
    _map: map,
  };
}
const KEY = "cave:chat:new-session-defaults:v1";

// The record is project-only on purpose: a `model` field that nothing consumed
// would make the button's promise decorative (caught in review on #4194).
// Deferred to cave-x0k78 — the model subsystem has override-scope semantics a
// persisted default has to choose between.
test("the stored record carries the project and nothing it cannot honour", () => {
  const s = storage();
  writeNewSessionDefaults(s, { projectId: "p1" });
  assert.deepEqual(JSON.parse(s.getItem(KEY) ?? "null"), { projectId: "p1" }, "no unconsumed fields");
});

test("round-trips a saved selection", () => {
  const s = storage();
  writeNewSessionDefaults(s, { projectId: "p1" });
  assert.deepEqual(readNewSessionDefaults(s), { projectId: "p1" });
});

test("no storage, absent key and corrupt JSON all mean 'no opinion'", () => {
  assert.deepEqual(readNewSessionDefaults(null), newSessionDefaults());
  assert.deepEqual(readNewSessionDefaults(storage()), newSessionDefaults());
  assert.deepEqual(readNewSessionDefaults(storage({ [KEY]: "{not json" })), newSessionDefaults());
  // A corrupt value must never throw on boot — that would take the composer out.
  assert.doesNotThrow(() => readNewSessionDefaults(storage({ [KEY]: "[]" })));
});

test("a default naming something that no longer exists is dropped, not honoured", () => {
  const s = storage();
  writeNewSessionDefaults(s, { projectId: "deleted" });
  const read = readNewSessionDefaults(s, { projectIds: ["p1"] });
  assert.equal(read.projectId, null, "a deleted project falls back to inference");
  // Unvalidated reads (no known lists) still return the raw value.
  assert.equal(readNewSessionDefaults(s).projectId, "deleted");
});

test("writes survive a storage that throws (private mode / quota)", () => {
  const hostile = { setItem: () => { throw new Error("quota"); } };
  assert.doesNotThrow(() => writeNewSessionDefaults(hostile, { projectId: "p1" }));
});

test("match reports when saving would be a no-op", () => {
  const saved = { projectId: "p1" };
  assert.equal(newSessionDefaultsMatch(saved, { projectId: "p1" }), true);
  assert.equal(newSessionDefaultsMatch(saved, { projectId: "p2" }), false);
  // undefined and null are the same "unset" to the caller.
  // @ts-expect-error the function guards against a selection that carries no project field
  assert.equal(newSessionDefaultsMatch({ projectId: null }, {}), true);
});

test("clear removes the key entirely rather than writing nulls", () => {
  const s = storage();
  writeNewSessionDefaults(s, { projectId: "p1" });
  clearNewSessionDefaults(s);
  assert.equal(s._map.has(KEY), false);
});

// ── The half that makes the button real ────────────────────────────────────
const SAVED_AT = "2026-06-01T00:00:00.000Z";
const PROJECTS: CaveProject[] = [
  { id: "p1", name: "One", root: "/repo/one", createdAt: SAVED_AT, updatedAt: SAVED_AT },
  { id: "p2", name: "Two", root: "/repo/two", createdAt: SAVED_AT, updatedAt: SAVED_AT },
];

test("a pinned default beats the recent-chat inference", () => {
  const picked = resolveChatProjectSelection({
    draftId: null,
    hasSession: false,
    sessionProjectRoot: null,
    fallbackProjectRoot: null,
    recentProjectRoot: "/repo/two",
    defaultProjectId: "p1",
    projects: PROJECTS,
  });
  assert.equal(picked.projectId, "p1", "an explicit choice outranks a guess");
});

test("but every contextual signal still outranks the pinned default", () => {
  const draft = resolveChatProjectSelection({
    draftId: "p2", hasSession: false, sessionProjectRoot: null, fallbackProjectRoot: null,
    defaultProjectId: "p1", projects: PROJECTS,
  });
  assert.equal(draft.projectId, "p2", "an in-session pick wins");

  const task = resolveChatProjectSelection({
    draftId: null, hasSession: false, sessionProjectRoot: null, fallbackProjectRoot: null,
    taskProjectId: "p2", defaultProjectId: "p1", projects: PROJECTS,
  });
  assert.equal(task.projectId, "p2", "a linked task's project wins — opening a card must land on it");
});

test("a deleted pinned default leaves the draft untagged", () => {
  const picked = resolveChatProjectSelection({
    draftId: null, hasSession: false, sessionProjectRoot: null, fallbackProjectRoot: null,
    recentProjectRoot: "/repo/two", defaultProjectId: "gone", projects: PROJECTS,
  });
  assert.equal(picked.projectId, NO_PROJECT_ID);
});

test("resuming a workspace chat keeps its scope when its directory is also a registered project", () => {
  const selection = resolveChatProjectSelection({
    draftId: null, hasSession: true, sessionUsesWorkspace: true,
    sessionProjectRoot: PROJECTS[0].root, fallbackProjectRoot: PROJECTS[0].root,
    defaultProjectId: PROJECTS[1].id, projects: PROJECTS,
  });
  assert.deepEqual(selection, { projectId: NO_PROJECT_ID, project: null });
});
