import assert from "node:assert/strict";
import test from "node:test";
import { asciiSlug } from "./ascii-slug.ts";

test("words join with single dashes and no dash at either end", () => {
  assert.equal(asciiSlug("  Hello, World!  "), "hello-world");
  assert.equal(asciiSlug("a -- b__c"), "a-b-c");
});

test("a name cannot carry a path or a dot into a slug", () => {
  assert.equal(asciiSlug("../../etc/passwd"), "etc-passwd");
  assert.equal(asciiSlug("v1.2.3"), "v1-2-3");
});

test("text without ASCII letters or digits has no slug", () => {
  assert.equal(asciiSlug("日本語"), "");
  assert.equal(asciiSlug("---"), "");
  assert.equal(asciiSlug(""), "");
});
