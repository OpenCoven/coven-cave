// @ts-nocheck
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// Issue 7164: the undo toast sits inside Notice, a flex row. Without a
// min-width its content row grew to the sentence's full width, the toast
// clipped it at 420px, and Undo went with the clipped part.
const css = readFileSync(new URL("../../styles/globals/shared-pickers-and-toasts.css", import.meta.url), "utf8");
const rule = (selector) => {
  const start = css.indexOf(`\n${selector} {`);
  assert.ok(start >= 0, `${selector} rule exists`);
  return css.slice(start, css.indexOf("}", start) + 1);
};

test("the toast's content row may shrink to the toast's width", () => {
  const content = rule(".ui-undo-toast__content");
  assert.match(content, /flex: 1;/);
  assert.match(content, /min-width: 0;/);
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
