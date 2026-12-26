import assert from "node:assert/strict";
import { test } from "node:test";
import {
  THINKING_LEVELS,
  cleanThinkingLevels,
  nearestThinkingLevel,
  thinkingLevelHint,
  thinkingLevelLabel,
} from "./thinking-levels.ts";

test("every harness's level words sit on one ordered scale", () => {
  assert.deepEqual([...THINKING_LEVELS], ["none", "minimal", "low", "medium", "high", "xhigh", "max", "ultra", "persistent"]);
  assert.equal(thinkingLevelLabel("xhigh"), "Extra high");
  assert.equal(thinkingLevelLabel("none"), "Off");
  assert.equal(thinkingLevelLabel("custom-word"), "custom-word", "an unknown word is shown as reported");
  for (const level of THINKING_LEVELS) assert.ok(thinkingLevelHint(level), `${level} explains what it changes`);
});

test("untrusted level lists keep known words in scale order", () => {
  assert.deepEqual(cleanThinkingLevels(["max", "low", "bogus", "low", 3, "xhigh"]), ["low", "xhigh", "max"]);
  assert.deepEqual(cleanThinkingLevels([]), []);
  assert.equal(cleanThinkingLevels("high"), undefined, "a non-list is unknown, not empty");
});

test("a pick carried to another model lands on its nearest level, never a costlier tie", () => {
  assert.equal(nearestThinkingLevel("high", ["low", "medium", "high"]), "high");
  assert.equal(nearestThinkingLevel("xhigh", ["low", "medium", "high", "max"]), "high", "Extra high to a model without it: High beats Max on a tie");
  assert.equal(nearestThinkingLevel("max", ["low", "medium", "high"]), "high");
  assert.equal(nearestThinkingLevel("minimal", ["low", "medium", "high", "xhigh", "max"]), "low");
  assert.equal(nearestThinkingLevel("ultra", ["low", "medium", "high", "xhigh", "max"]), "max");
  assert.equal(nearestThinkingLevel("high", []), null);
  assert.equal(nearestThinkingLevel("bogus", ["low"]), null);
});
