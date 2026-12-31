import assert from "node:assert/strict";
import test from "node:test";
import { observeScrollRelease } from "./use-stick-to-bottom.ts";

/** A 400 px viewport over 1000 px of chat, following its newest message. */
function chat() {
  const el = Object.assign(new EventTarget(), { scrollTop: 600, scrollHeight: 1000, clientHeight: 400, clientWidth: 300 });
  const following = { current: true };
  const stop = observeScrollRelease(el as unknown as HTMLElement, following, () => { following.current = false; });
  const scrollTo = (top: number, size: Partial<typeof el> = {}) => {
    Object.assign(el, size, { scrollTop: top });
    el.dispatchEvent(new Event("scroll"));
  };
  const focusInside = () => el.dispatchEvent(new Event("focusin"));
  return { following, scrollTo, focusInside, stop };
}

// observeScrollRelease also listens on window for the end of a scrollbar drag.
let frames: FrameRequestCallback[] = [];
const nextFrame = () => { const due = frames; frames = []; for (const run of due) run?.(0); };
Object.assign(globalThis, {
  window: new EventTarget(),
  requestAnimationFrame: (run: FrameRequestCallback) => frames.push(run), // never 0
  cancelAnimationFrame: (id: number) => { delete frames[id - 1]; },
});

test("moving up without a wheel, touch or key stops following (#7253)", () => {
  // Moving focus scrolls the page by itself. The next layout change must not
  // pull the reader back down from under the button they reached.
  const { following, scrollTo, stop } = chat();
  scrollTo(200);
  assert.equal(following.current, false);
  stop();
});

test("following survives everything that isn't a move away from the bottom", () => {
  const { following, scrollTo, stop } = chat();
  scrollTo(800, { scrollHeight: 1200 }); // a new message, pinned
  assert.equal(following.current, true, "a pin moves down");
  scrollTo(500, { scrollHeight: 900 }); // a finished step folds away
  assert.equal(following.current, true, "shorter content moves the end up");
  scrollTo(450, { scrollHeight: 1000 }); // the browser holds its place while text grows
  assert.equal(following.current, true, "a layout change is not a reader");
  scrollTo(300, { clientHeight: 700 }); // the composer or window resizes
  assert.equal(following.current, true, "a taller viewport moves the end up");
  scrollTo(330);
  scrollTo(300); // the elastic bounce past the end and back
  assert.equal(following.current, true, "a bounce at the end stays at the end");
  stop();
});

test("the browser's second move after content folds away isn't a reader (#7253)", () => {
  // WebKit, recorded: a finished step folds (3272 to 3225 px), the page lands
  // on its new end, and one frame later it moves up 60 px more at that same
  // size, just before the pin that brings it back.
  const { following, scrollTo, stop } = chat();
  scrollTo(2636, { scrollHeight: 3272, clientHeight: 636 });
  scrollTo(2589, { scrollHeight: 3225 });
  nextFrame();
  scrollTo(2529);
  assert.equal(following.current, true, "the pin still brings the end back");
  nextFrame();
  scrollTo(2589); // the pin
  // Once that has settled, moving up is the reader again.
  scrollTo(2000);
  assert.equal(following.current, false);
  stop();
});

test("moving focus stops following even while the page settles (#7253)", () => {
  const { following, scrollTo, focusInside, stop } = chat();
  scrollTo(500, { scrollHeight: 900 }); // a finished step folds away
  focusInside(); // Tab reaches a link further up
  scrollTo(100);
  assert.equal(following.current, false, "focus is the reader, not the browser settling");
  stop();
});

test("an earlier focus change doesn't turn a later settling move into a reader", () => {
  const { following, scrollTo, focusInside, stop } = chat();
  focusInside(); // a click on something already in view
  nextFrame();
  nextFrame();
  scrollTo(500, { scrollHeight: 900 });
  nextFrame();
  scrollTo(440);
  assert.equal(following.current, true);
  stop();
});
