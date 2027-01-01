import assert from "node:assert/strict";
import test from "node:test";

import { cleanRuntimeSpeeds } from "./runtime-speeds.ts";

test("a speed listed twice is offered once, as first named", () => {
  assert.deepEqual(
    cleanRuntimeSpeeds([{ id: "fast", name: "Fast" }, { id: "fast", name: "Faster" }]),
    [{ id: "fast", name: "Fast" }],
  );
});

test("a name too long for the menu drops the speed, a long description only itself", () => {
  const name = "n".repeat(40);
  const description = "d".repeat(160);
  assert.deepEqual(
    cleanRuntimeSpeeds([
      { id: "fits", name, description },
      { id: "wordy", name: "Wordy", description: `${description}d` },
      { id: "long", name: `${name}n` },
    ]),
    [{ id: "fits", name, description }, { id: "wordy", name: "Wordy" }],
  );
});

test("a runaway list stops at eight speeds", () => {
  const many = Array.from({ length: 50 }, (_, index) => ({ id: `speed-${index}`, name: `Speed ${index}` }));
  assert.deepEqual(cleanRuntimeSpeeds(many), many.slice(0, 8));
});
