import assert from "node:assert/strict";
import test, { beforeEach, mock } from "node:test";

import { sessionRow } from "../../tests/fixtures/session-row.ts";
import { computePresence } from "./presence.ts";
import type { Familiar } from "./types.ts";

const nova: Familiar = { id: "nova", display_name: "Nova", role: "Engineer", status: "online" };
const session = (status: string, updatedAt = "2026-03-10T11:30:00.000Z", familiarId = "nova") =>
  sessionRow({ id: `${status}-${updatedAt}`, familiarId, status, updated_at: updatedAt });
const state = (over: Partial<Parameters<typeof computePresence>[0]> = {}) =>
  computePresence({ familiar: nova, sessions: [], needsReply: false, ...over }).state;

beforeEach(() => {
  mock.timers.reset();
  mock.timers.enable({ apis: ["Date"], now: new Date("2026-03-10T12:00:00.000Z") });
});

test("a waiting reply outranks running work, which outranks an earlier failure", () => {
  const sessions = [session("failed"), session("running")];
  assert.equal(state({ sessions, needsReply: true }), "blocked");
  assert.equal(state({ sessions }), "focused");
  assert.equal(state({ sessions: [session("failed")] }), "failed");
});

test("a failure stops showing after an hour", () => {
  assert.equal(state({ sessions: [session("failed", "2026-03-10T11:00:01.000Z")] }), "failed");
  assert.equal(state({ sessions: [session("failed", "2026-03-10T11:00:00.000Z")] }), "idle");
  const older = session("failed", "2026-03-09T11:00:00.000Z");
  assert.equal(state({ sessions: [older, session("failed"), older] }), "failed");
});

test("a failure stops showing once a newer chat finishes", () => {
  const failed = session("failed", "2026-03-10T11:20:00.000Z");
  const finished = session("completed", "2026-03-10T11:50:00.000Z");
  assert.equal(state({ sessions: [failed, finished] }), "idle");
  assert.equal(state({ sessions: [finished, failed] }), "idle");
});

test("another familiar's work says nothing about this one", () => {
  const sessions = [session("running", undefined, "echo"), session("failed", undefined, "echo")];
  assert.equal(state({ sessions }), "idle");
  assert.equal(state({ familiar: { ...nova, status: "offline" }, sessions }), "offline");
});

test("a familiar reached through a remote lane is never offline or missing", () => {
  const familiar = { ...nova, status: "offline" };
  assert.equal(state({ familiar, harnessInstalled: false }), "missing");
  assert.equal(state({ familiar, harnessInstalled: false, isRemoteHarness: true }), "remote");
  assert.equal(state({ familiar, needsReply: true, isRemoteHarness: true }), "blocked");
});

test("dreaming means its memory changed within a day", () => {
  const withMemory = (memory_freshness: string) => state({ familiar: { ...nova, memory_freshness } });
  for (const fresh of ["30s ago", "90m ago", "23h ago"]) assert.equal(withMemory(fresh), "dreaming", fresh);
  for (const old of ["24h ago", "2d ago", "never", ""]) assert.equal(withMemory(old), "idle", old);
});
