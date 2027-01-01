import assert from "node:assert/strict";
import test from "node:test";
import { draftFromSlashArgs } from "./reminder-slash-draft.ts";

test("a time in the text fills the when field", () => {
  assert.deepEqual(draftFromSlashArgs("  in 30m check the build "), { title: "check the build", whenText: "in 30m" });
  assert.deepEqual(draftFromSlashArgs("call the bank @ tomorrow 9am"), { title: "call the bank", whenText: "tomorrow 9am" });
});

test("text without a time keeps every word as the title", () => {
  assert.deepEqual(draftFromSlashArgs("  water the plants "), { title: "water the plants", whenText: "" });
  assert.deepEqual(draftFromSlashArgs("   "), { title: "", whenText: "" });
});
