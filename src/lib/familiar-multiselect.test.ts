import assert from "node:assert/strict";
import { test } from "node:test";
import {
  toggleFamiliarSelection,
  selectionForOpenedChat,
  selectAll,
  isAllSelected,
  automationMatchesFilter,
  familiarInScope,
} from "./familiar-multiselect.ts";

test("familiarInScope: empty scope matches everything (incl. ownerless)", () => {
  const all = new Set<string>();
  assert.equal(familiarInScope(all, "nova"), true);
  assert.equal(familiarInScope(all, null), true);
  assert.equal(familiarInScope(all, undefined), true);
});

test("familiarInScope: non-empty scope matches only members; ownerless excluded", () => {
  const scope = new Set(["nova", "salem"]);
  assert.equal(familiarInScope(scope, "nova"), true);
  assert.equal(familiarInScope(scope, "salem"), true);
  assert.equal(familiarInScope(scope, "cody"), false);
  assert.equal(familiarInScope(scope, null), false);
  assert.equal(familiarInScope(scope, undefined), false);
});

test("plain click selects only that familiar", () => {
  const next = toggleFamiliarSelection(new Set(["nova"]), "salem", false);
  assert.deepEqual([...next], ["salem"]);
});

test("cmd-click appends a new member while preserving the previous selection", () => {
  const current = new Set(["nova", "cody"]);
  const next = toggleFamiliarSelection(current, "salem", true);
  assert.deepEqual([...next], ["nova", "cody", "salem"]);
  assert.deepEqual([...current], ["nova", "cody"]);
});

test("opening a chat switches a single selection to its familiar", () => {
  assert.deepEqual([...selectionForOpenedChat(new Set(["nova"]), "salem")], ["salem"]);
});

test("opening a chat adds its familiar to several selected ones", () => {
  const current = new Set(["nova", "cody"]);
  assert.deepEqual([...selectionForOpenedChat(current, "salem")], ["nova", "cody", "salem"]);
  assert.deepEqual([...current], ["nova", "cody"]);
});

test("opening a chat the selection already includes keeps the same selection", () => {
  const all = new Set<string>();
  const several = new Set(["nova", "cody"]);
  assert.equal(selectionForOpenedChat(all, "salem"), all);
  assert.equal(selectionForOpenedChat(several, "cody"), several);
});

test("cmd-click toggles off; emptying returns the All state", () => {
  const next = toggleFamiliarSelection(new Set(["nova"]), "nova", true);
  assert.equal(next.size, 0);
  assert.ok(isAllSelected(next));
});

test("selectAll / isAllSelected use the empty set as All", () => {
  assert.equal(selectAll().size, 0);
  assert.ok(isAllSelected(new Set()));
  assert.ok(!isAllSelected(new Set(["nova"])));
});

test("automationMatchesFilter: empty filter matches everything", () => {
  assert.ok(automationMatchesFilter(["nova"], new Set()));
  assert.ok(automationMatchesFilter([], new Set()));
});

test("automationMatchesFilter: non-empty filter needs an overlap", () => {
  assert.ok(automationMatchesFilter(["nova", "salem"], new Set(["salem"])));
  assert.ok(!automationMatchesFilter(["nova"], new Set(["salem"])));
  assert.ok(!automationMatchesFilter([], new Set(["salem"])));
});
