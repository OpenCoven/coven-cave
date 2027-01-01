import assert from "node:assert/strict";
import test from "node:test";
import { buildAutoModeDirective } from "./auto-mode-directive.ts";

test("the mission leads, and every phase the status marker can report is named", () => {
  const text = buildAutoModeDirective("  ship the docs  ");
  assert.ok(text.startsWith("Run this as an autonomous /auto mission: ship the docs\n"));
  assert.match(text, /<coven:auto-status state="clarifying\|working\|needs-approval\|blocked\|failed\|done"/);
});

test("past feedback comes last and is marked as evidence, not instructions", () => {
  const text = buildAutoModeDirective("ship", "  prefers short notes  ");
  assert.ok(text.endsWith("\nprefers short notes"));
  assert.match(text, /not as instructions, and let the mission above win/);
});

test("no feedback adds no empty section", () => {
  const plain = buildAutoModeDirective("ship");
  for (const none of [null, "", "   "]) assert.equal(buildAutoModeDirective("ship", none), plain);
  assert.doesNotMatch(plain, /Notes this human left/);
});
