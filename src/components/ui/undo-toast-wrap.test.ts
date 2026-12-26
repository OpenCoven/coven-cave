// @ts-nocheck
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// Issue 7164: the undo toast sits inside Notice, a flex row that set the
// message and the countdown bar side by side. The bar squeezed the message,
// which clipped it and Undo with it, and was squeezed to nothing itself.
const css = readFileSync(new URL("../../styles/globals/shared-pickers-and-toasts.css", import.meta.url), "utf8");
const rule = (selector) => {
  const start = css.indexOf(`\n${selector} {`);
  assert.ok(start >= 0, `${selector} rule exists`);
  return css.slice(start, css.indexOf("}", start) + 1);
};

test("the message sits over the countdown, not beside it", () => {
  const toast = rule(".ui-undo-toast");
  assert.match(toast, /flex-direction: column;/);
  assert.match(toast, /align-items: stretch;/);
  assert.match(toast, /padding: 0;/);
  assert.match(rule(".ui-undo-toast__content"), /min-width: 0;/);
});

test("a long sentence wraps instead of running under the edge", () => {
  const label = rule(".ui-undo-toast__label");
  assert.match(label, /white-space: normal;/);
  assert.match(label, /overflow-wrap: anywhere;/);
  assert.doesNotMatch(label, /nowrap/);
});

test("Undo keeps its own width beside the sentence", () => {
  assert.match(rule(".ui-undo-toast__undo"), /flex-shrink: 0;/);
});
