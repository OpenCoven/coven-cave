import assert from "node:assert/strict";
import test from "node:test";
import { inferOrigin, isActiveSessionOrigin } from "./session-origin.ts";

const origin = (title: string, harness = "claude") => inferOrigin({ title, harness });

test("a schedule's runs are known by their runtime or their title", () => {
  assert.equal(origin("Anything", "cron:daily"), "cron");
  assert.equal(origin("Anything", "Heartbeat"), "heartbeat");
  assert.equal(origin("[cron] Nightly"), "cron");
  assert.equal(origin("[heartbeat] check"), "heartbeat");
});

test("boards, calls and mentions are known by how their titles start", () => {
  assert.equal(origin("[board] Fix it"), "board");
  assert.equal(origin("Board: Fix it"), "board");
  assert.equal(origin("[call] Nova"), "call");
  assert.equal(origin("Call from Nova"), "call");
  assert.equal(origin("Voice call from Nova"), "call");
  assert.equal(origin("@nova look at this"), "mention");
});

test("a title that only ends in \"from\" and a word is not a call", () => {
  for (const title of ["Summarize errors from yesterday", "Import notes from Notion", "Migrate the app from Heroku"]) {
    assert.equal(origin(title), "chat", title);
  }
});

test("anything else is a chat", () => {
  assert.equal(origin("cronjob ideas"), "chat");
  assert.equal(inferOrigin({ title: "", harness: "" }), "chat");
});

test("flow is a real origin, but not one a new chat may claim", () => {
  assert.equal(isActiveSessionOrigin("chat"), true);
  for (const value of ["flow", "voice", "", null, 1]) assert.equal(isActiveSessionOrigin(value), false);
});
