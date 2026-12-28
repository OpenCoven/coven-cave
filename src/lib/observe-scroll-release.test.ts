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
  return { following, scrollTo, stop };
}

// observeScrollRelease also listens on window for the end of a scrollbar drag.
Object.assign(globalThis, { window: new EventTarget() });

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
