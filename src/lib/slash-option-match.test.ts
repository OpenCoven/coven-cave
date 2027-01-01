import assert from "node:assert/strict";
import test from "node:test";
import { resolveSlashOption } from "./slash-option-match.ts";

const options = [
  { id: "sage", label: "Mini helper" },
  { id: "gpt-6-mini", label: "Mini" },
  { id: "gpt-6", label: "Full" },
];

test("an exact id or label wins over an earlier partial match", () => {
  assert.equal(resolveSlashOption("gpt-6", options, "label")?.id, "gpt-6");
  assert.equal(resolveSlashOption("  MINI ", options, "label")?.id, "gpt-6-mini");
});

test("part of a name finds the first option that has it", () => {
  assert.equal(resolveSlashOption("help", options, "label")?.id, "sage");
  assert.equal(resolveSlashOption("gpt", options, "label")?.id, "gpt-6-mini");
});

test("nothing typed or nothing found picks nothing", () => {
  assert.equal(resolveSlashOption("   ", options, "label"), null);
  assert.equal(resolveSlashOption("claude", options, "label"), null);
});
