// @ts-nocheck
import { test } from "node:test";
import assert from "node:assert/strict";

import {
  INDEX_ROUTE,
  INDEX_VIEW_STORAGE_KEY,
  parseIdList,
  parseIndexSort,
  parseIndexView,
  parseProjectsRoute,
  pruneIds,
  resolveProjectsRoute,
  sameRoute,
  toggleId,
} from "./projects-page-state.ts";

test("the index view has its own key, apart from the access console's", () => {
  assert.notEqual(INDEX_VIEW_STORAGE_KEY, "cave:projects:view");
});

test("an unknown stored view falls back to rows", () => {
  assert.equal(parseIndexView("grid"), "grid");
  assert.equal(parseIndexView("access"), "access");
  assert.equal(parseIndexView("tree"), "rows", "the access console's tree view is not an index view");
  assert.equal(parseIndexView(null), "rows");
});

test("a stored sort must name a real column and direction", () => {
  assert.deepEqual(parseIndexSort('{"key":"name","dir":1}'), { key: "name", dir: 1 });
  assert.deepEqual(parseIndexSort('{"key":"size","dir":1}'), { key: "recent", dir: -1 });
  assert.deepEqual(parseIndexSort('{"key":"name","dir":2}'), { key: "recent", dir: -1 });
  assert.deepEqual(parseIndexSort("not json"), { key: "recent", dir: -1 });
  assert.deepEqual(parseIndexSort(null), { key: "recent", dir: -1 });
});

test("id lists keep strings once and survive malformed storage", () => {
  assert.deepEqual(parseIdList('["a","b","a",3,""]'), ["a", "b"]);
  assert.deepEqual(parseIdList('{"a":1}'), []);
  assert.deepEqual(parseIdList("["), []);
  assert.deepEqual(toggleId(["a", "b"], "a"), ["b"]);
  assert.deepEqual(toggleId(["a"], "b"), ["a", "b"]);
  assert.deepEqual(pruneIds(["a", "gone", "b"], new Set(["a", "b"])), ["a", "b"]);
});

test("a stored route needs a project id, and an unknown tab opens Overview", () => {
  assert.deepEqual(parseProjectsRoute('{"projectId":"cave","tab":"tasks"}'), { projectId: "cave", tab: "tasks" });
  assert.deepEqual(parseProjectsRoute('{"projectId":"cave","tab":"files"}'), { projectId: "cave", tab: "overview" });
  assert.deepEqual(parseProjectsRoute('{"tab":"tasks"}'), INDEX_ROUTE);
  assert.deepEqual(parseProjectsRoute("nope"), INDEX_ROUTE);
});

test("a remembered project that was removed falls back to the index", () => {
  const known = new Set(["cave"]);
  assert.deepEqual(resolveProjectsRoute({ projectId: "cave", tab: "access" }, known), { projectId: "cave", tab: "access" });
  assert.deepEqual(resolveProjectsRoute({ projectId: "gone", tab: "access" }, known), INDEX_ROUTE);
  assert.equal(sameRoute({ projectId: null, tab: "tasks" }, INDEX_ROUTE), true, "the index has no tab of its own");
  assert.equal(sameRoute({ projectId: "a", tab: "tasks" }, { projectId: "a", tab: "chats" }), false);
});
