import assert from "node:assert/strict";
import test from "node:test";

import { escapeHtml, escapeRegExp } from "./string-literals.ts";

test("escaped text in a pattern matches only itself", () => {
  for (const text of ["a.b", "1+1", "what?", "$5 ^ (x|y)", "list[0]{2}*", "C:\\notes", ""]) {
    assert.match(text, new RegExp(`^${escapeRegExp(text)}$`));
  }
  assert.doesNotMatch("axb", new RegExp(`^${escapeRegExp("a.b")}$`));
  assert.doesNotMatch("y", new RegExp(`^${escapeRegExp("x|y")}$`));
});

test("text put into a page cannot open a tag or leave its attribute", () => {
  assert.equal(
    escapeHtml(`<img src="x" onerror='go()'>`),
    "&lt;img src=&quot;x&quot; onerror=&#39;go()&#39;&gt;",
  );
});

test("text that already looks escaped is shown as it was typed", () => {
  assert.equal(escapeHtml("&lt; & &"), "&amp;lt; &amp; &amp;");
});
