import assert from "node:assert/strict";
import { test } from "node:test";
import { parseHomeTaskOrigin } from "./home-task-handoff.ts";

test("a legacy task preserves its explicit familiar and project for Chat validation", () => {
  assert.deepEqual(parseHomeTaskOrigin({
    title: "  Review the task  ",
    familiarId: "cody",
    projectRoot: "/work/docs/",
    suggestions: ["Inspect the failing path", "  Run focused tests  ", ""],
  }), {
    title: "Review the task",
    familiarId: "cody",
    projectRoot: "/work/docs/",
    suggestions: ["Inspect the failing path", "Run focused tests"],
  });
});

test("a legacy task can explicitly target the familiar workspace", () => {
  assert.deepEqual(parseHomeTaskOrigin({ title: "Review the task", projectRoot: null }), {
    title: "Review the task",
    projectRoot: null,
  });
});

test("malformed task intent cannot open Chat or select a different context", () => {
  assert.equal(parseHomeTaskOrigin({ title: "", projectRoot: "/work/docs" }), null);
  assert.equal(parseHomeTaskOrigin({ title: "Review", projectRoot: {} }), null);
  assert.equal(parseHomeTaskOrigin({ title: "Review", familiarId: ["cody"] }), null);
});
