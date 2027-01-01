import assert from "node:assert/strict";
import { test } from "node:test";
import { PLAN_REQUEST } from "../../lib/chat-visible-plan.ts";
import { placeholderFor, planningPrompt } from "./home-destinations.ts";

test("the message box names the chosen familiar", () => {
  assert.equal(placeholderFor("chat", " Nova "), "Message Nova…");
  assert.equal(placeholderFor("board", " Nova "), "Describe what you want Nova to complete…");
});

test("with no familiar, or a blank name, the message box stays neutral", () => {
  for (const name of [null, "", "   "]) {
    assert.equal(placeholderFor("chat", name), "Write a message…");
    assert.equal(placeholderFor("board", name), "Describe what you want a familiar to complete…");
  }
});

test("planning asks the same question whoever is chosen", () => {
  assert.equal(placeholderFor("plan", "Nova"), placeholderFor("plan", null));
});

test("a plan request comes before the person's words, and stands alone without them", () => {
  assert.equal(planningPrompt("Ship the chart"), `${PLAN_REQUEST}\n\nShip the chart`);
  assert.equal(planningPrompt(""), PLAN_REQUEST);
});
