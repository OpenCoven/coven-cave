import assert from "node:assert/strict";
import test from "node:test";
import { isValidPackSlug } from "./knowledge-pack-types.ts";

test("a pack id is a short lowercase name", () => {
  for (const id of ["a", "coven-basics", "0day", "a".repeat(64)]) assert.equal(isValidPackSlug(id), true, id);
});

test("an id that could leave its folder or break a path is refused", () => {
  for (const id of ["", "..", "a/b", "a\\b", "a.b", "-a", "A", "a b", "a\n", "a\0", "a".repeat(65), null, undefined, 7, ["a"]]) {
    assert.equal(isValidPackSlug(id), false, JSON.stringify(id));
  }
});
