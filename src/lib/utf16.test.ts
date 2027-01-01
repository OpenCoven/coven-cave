import assert from "node:assert/strict";
import test from "node:test";
import { hasUnpairedUtf16Surrogate } from "./utf16.ts";

test("ordinary text and whole emoji are safe", () => {
  for (const text of ["", "plain", "😀", "a😀b😀", "👩‍👩‍👧"]) assert.equal(hasUnpairedUtf16Surrogate(text), false, text);
});

test("half of an emoji is found wherever it sits", () => {
  const [high, low] = ["\ud83d", "\ude00"];
  for (const text of [high, low, `a${high}`, `${high}a`, `${low}${high}`, `${high}${high}${low}`, `😀${low}`]) {
    assert.equal(hasUnpairedUtf16Surrogate(text), true, JSON.stringify(text));
  }
});
