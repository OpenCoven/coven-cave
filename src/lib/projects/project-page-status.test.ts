// @ts-nocheck
import { test } from "node:test";
import assert from "node:assert/strict";

import { IDLE_WINDOW_MS, projectPageStatus } from "./project-page-status.ts";

const NOW = Date.parse("2026-12-09T12:00:00.000Z");
const ago = (ms) => new Date(NOW - ms).toISOString();
const stats = (extra = {}) => ({
  running: 0,
  needsYou: 0,
  lastActiveAt: null,
  tasks: { review: 0, failed: 0 },
  ...extra,
});

test("running work wins over tasks that need you", () => {
  const status = projectPageStatus(stats({ running: 3, needsYou: 2, tasks: { review: 2, failed: 0 } }), NOW);
  assert.deepEqual(status, { kind: "running", label: "3 running", tone: "accent", live: true });
});

test("needs you agrees in number and warns", () => {
  assert.equal(projectPageStatus(stats({ needsYou: 1, tasks: { review: 1, failed: 0 } }), NOW).label, "1 needs you");
  const many = projectPageStatus(stats({ needsYou: 3, tasks: { review: 2, failed: 1 } }), NOW);
  assert.equal(many.label, "3 need you");
  assert.equal(many.tone, "warning");
  assert.equal(many.live, true);
});

test("only failures, nothing to review, takes the danger tone", () => {
  assert.equal(projectPageStatus(stats({ needsYou: 2, tasks: { review: 0, failed: 2 } }), NOW).tone, "danger");
});

test("activity inside a week is idle; older, or none, is quiet", () => {
  assert.equal(projectPageStatus(stats({ lastActiveAt: ago(60_000) }), NOW).kind, "idle");
  assert.equal(projectPageStatus(stats({ lastActiveAt: ago(IDLE_WINDOW_MS - 1) }), NOW).kind, "idle");
  assert.equal(projectPageStatus(stats({ lastActiveAt: ago(IDLE_WINDOW_MS) }), NOW).kind, "quiet");
  assert.equal(projectPageStatus(stats(), NOW).kind, "quiet");
  assert.equal(projectPageStatus(stats({ lastActiveAt: "not a date" }), NOW).kind, "quiet");
  const idle = projectPageStatus(stats({ lastActiveAt: ago(1) }), NOW);
  assert.equal(idle.live, false, "idle and quiet are plain text, without a dot");
  assert.equal(idle.tone, "muted");
});
