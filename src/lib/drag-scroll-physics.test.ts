import assert from "node:assert/strict";
import { isSettled, releaseVelocity, restingPoint, rubberBand, stepSpring } from "./drag-scroll-physics.ts";

// Inside the strip the pointer and the cards move together; past an end the
// strip gives less and less and never leaves its limit.
assert.equal(rubberBand(120, 500, 300), 120);
const near = rubberBand(-30, 500, 300);
const far = rubberBand(-3000, 500, 300);
assert.ok(near < 0 && near > -30, "it resists straight away");
assert.ok(far < near && far > -100, "and stays within a third of the width");
assert.ok(Math.abs(rubberBand(530, 500, 300) - 500 + near) < 1e-6, "both ends feel the same");

// A drag to the left scrolls right.
assert.equal(releaseVelocity([{ x: 300, t: 0 }, { x: 200, t: 50 }], 50), 2);
// Holding still before letting go is not a throw.
assert.equal(releaseVelocity([{ x: 300, t: 0 }, { x: 200, t: 50 }], 400), 0);
assert.equal(releaseVelocity([], 10), 0);
assert.equal(releaseVelocity([{ x: 1, t: 5 }], 5), 0);

const stops = [0, 172, 344, 516, 688];
assert.equal(restingPoint(60, 0, stops, 600), 0, "a small drag returns to its card");
assert.equal(restingPoint(100, 0, stops, 600), 172, "past halfway it takes the next");
assert.equal(restingPoint(60, 1, stops, 600), 344, "a throw carries further");
assert.equal(restingPoint(60, 9, stops, 600), 600, "and stops at the end");
assert.equal(restingPoint(-80, -3, stops, 600), 0);

// It lands on the target without passing it, at any frame rate.
for (const frame of [8, 16, 33, 100]) {
  let state = { position: 0, velocity: 0 };
  let highest = 0;
  let elapsed = 0;
  while (!isSettled(state, 172) && elapsed < 3000) {
    state = stepSpring(state, 172, frame);
    highest = Math.max(highest, state.position);
    elapsed += frame;
  }
  assert.ok(elapsed < 1500 * Math.max(1, frame / 64), `settles at ${frame}ms frames, took ${elapsed}ms`);
  assert.ok(highest < 173, `no wobble at ${frame}ms frames, reached ${highest}`);
}

console.log("drag-scroll-physics.test.ts: ok");
