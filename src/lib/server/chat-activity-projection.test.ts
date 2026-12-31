import assert from "node:assert/strict";
import test from "node:test";
import type { ToolActivity } from "../chat-activity.ts";
import { projectToolObservation } from "./chat-activity-projection.ts";

type Args = Parameters<typeof projectToolObservation>[0];
const [A1, A2] = ["00000000-0000-4000-8000-00000000000a", "00000000-0000-4000-8000-00000000000b"];
let next = 0;
const context = { harness: "claude", version: "1.0.0", protocol: "stream-json", runId: "00000000-0000-4000-8000-000000000001", nextSequence: () => ++next } as Args["context"];
const observe = (status: Args["status"], now: number, previous?: ToolActivity, over: Partial<Args> = {}) => {
  const activity = projectToolObservation({ context, attemptId: A1, callId: "call-1", status, source: "runtime-report", now, previous, ...over });
  assert.ok(activity, `${status} at ${now} is recorded`);
  return activity;
};

test("a tool's times and place are kept as it runs and finishes", () => {
  const requested = observe("requested", 10);
  const running = observe("running", 20, requested);
  const done = observe("ok", 30, running);
  assert.deepEqual([requested.executionObservedAt, running.executionObservedAt, done.executionObservedAt], [null, 20, 20]);
  assert.deepEqual([running.terminalObservedAt, done.terminalObservedAt], [null, 30]);
  assert.equal(done.firstObservedAt, 10);
  assert.equal(done.sequence, requested.sequence);
});

test("a finished tool does not start again", () => {
  const done = observe("ok", 30);
  assert.deepEqual(observe("running", 40, done), done);
});

test("time never runs backwards", () => {
  assert.equal(observe("running", 5, observe("requested", 10)).updatedAt, 10);
});

test("another attempt starts its own record", () => {
  const first = observe("ok", 30);
  const retry = observe("running", 40, first, { attemptId: A2 });
  assert.equal(retry.firstObservedAt, 40);
  assert.notEqual(retry.sequence, first.sequence);
});
