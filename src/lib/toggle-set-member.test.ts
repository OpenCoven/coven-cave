import assert from "node:assert/strict";
import test from "node:test";

import { setMemberPresence, toggleSetMember } from "./toggle-set-member.ts";

test("toggling adds a missing member at the end and removes a present one", () => {
  assert.deepEqual([...toggleSetMember(["a", "b"], "c")], ["a", "b", "c"]);
  assert.deepEqual([...toggleSetMember(["a", "b", "c"], "b")], ["a", "c"]);
});

test("the set that was passed in is left alone", () => {
  const current = new Set(["a"]);
  assert.notEqual(toggleSetMember(current, "a"), current);
  assert.notEqual(setMemberPresence(current, "b", true), current);
  setMemberPresence(current, "a", false);
  assert.deepEqual([...current], ["a"]);
});

test("setting presence twice gives the same answer as setting it once", () => {
  const added = setMemberPresence(["a"], "b", true);
  assert.deepEqual([...setMemberPresence(added, "b", true)], ["a", "b"]);
  const removed = setMemberPresence(added, "a", false);
  assert.deepEqual([...setMemberPresence(removed, "a", false)], ["b"]);
});
