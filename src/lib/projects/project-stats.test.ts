import { test } from "node:test";
import assert from "node:assert/strict";

import {
  CHAT_ACTIVITY_DAYS,
  CHAT_GROUP_MIN_ROWS,
  activeDays,
  chatActivitySummary,
  chatDayGroups,
  dayBarLevel,
  taskStripSegments,
  chatBucketLabels,
  daysAgo,
  isVisibleProjectChat,
  projectStatsById,
  taskBucket,
  taskProjectId,
  type ProjectChatInput,
  type ProjectTaskInput,
} from "./project-stats.ts";

// Local-time instants, so the day buckets hold in every time zone.
const NOW = new Date(2026, 11, 9, 15, 0, 0).getTime();
const at = (daysBack: number, hour = 12) => new Date(2026, 11, 9 - daysBack, hour, 0, 0).toISOString();

const projects = [
  { id: "cave", root: "/Users/val/code/coven-cave" },
  { id: "docs", root: "/Users/val/code/coven-docs/" },
];

const task = (
  id: string,
  lifecycle: ProjectTaskInput["lifecycle"],
  extra: Partial<ProjectTaskInput> = {},
): ProjectTaskInput => ({
  id,
  projectId: "cave",
  lifecycle,
  updatedAt: at(3),
  ...extra,
});

const chat = (id: string, extra: Partial<ProjectChatInput> = {}): ProjectChatInput => ({
  id,
  project_root: "/Users/val/code/coven-cave",
  status: "completed",
  updated_at: at(1),
  archived_at: null,
  ...extra,
});

test("a lifecycle feeds exactly one count, and cancelled feeds none", () => {
  assert.equal(taskBucket("queued"), "queued");
  assert.equal(taskBucket("dispatched"), "running", "a dispatched task is already in a familiar's hands");
  assert.equal(taskBucket("running"), "running");
  assert.equal(taskBucket("review"), "review");
  assert.equal(taskBucket("failed"), "failed");
  assert.equal(taskBucket("completed"), "completed");
  assert.equal(taskBucket("cancelled"), null);
});

test("tasks are counted by lifecycle, with open and needs-you totals", () => {
  const stats = projectStatsById({
    projects,
    tasks: [
      task("a", "queued"),
      task("b", "dispatched"),
      task("c", "running"),
      task("d", "review"),
      task("e", "failed"),
      task("f", "completed"),
      task("g", "cancelled"),
    ],
    chats: [],
    now: NOW,
  }).get("cave");
  assert.ok(stats);
  assert.deepEqual(stats.tasks, { queued: 1, running: 2, review: 1, failed: 1, completed: 1 });
  assert.equal(stats.open, 5, "completed and cancelled tasks are not open");
  assert.equal(stats.needsYou, 2, "review and failed wait on a person");
  assert.equal(stats.running, 2);
});

test("a task belongs to its project id, or to a working directory that is exactly a root", () => {
  const ids = new Set(["cave", "docs"]);
  const byRoot = new Map([["/Users/val/code/coven-cave", "cave"]]);
  assert.equal(taskProjectId({ projectId: "cave" }, ids, byRoot), "cave");
  assert.equal(taskProjectId({ projectId: "gone", cwd: "/Users/val/code/coven-cave" }, ids, byRoot), null,
    "a task tied to a removed project is not re-homed by its folder");
  assert.equal(taskProjectId({ cwd: "/Users/val/code/coven-cave/" }, ids, byRoot), "cave");
  assert.equal(taskProjectId({ cwd: "/Users/val/code/coven-cave/src" }, ids, byRoot), null);
  assert.equal(taskProjectId({}, ids, byRoot), null);
});

test("chats bucket by normalized root; archived and generated sessions are left out", () => {
  const stats = projectStatsById({
    projects,
    tasks: [],
    chats: [
      chat("one"),
      chat("two", { project_root: "/Users/val/code/coven-cave/" }),
      chat("archived", { archived_at: at(2) }),
      chat("generated", { generated: true }),
      chat("elsewhere", { project_root: "/Users/val/code/other" }),
      chat("docs", { project_root: "/Users/val/code/coven-docs" }),
    ],
    now: NOW,
  });
  assert.equal(stats.get("cave")?.chats, 2);
  assert.equal(stats.get("docs")?.chats, 1, "a trailing slash on the registered root still matches");
  assert.equal(isVisibleProjectChat(chat("x", { generated: true })), false);
});

test("the activity buckets cover fourteen local days, oldest first and today last", () => {
  const stats = projectStatsById({
    projects,
    tasks: [],
    chats: [
      chat("today", { updated_at: at(0, 9) }),
      chat("today-2", { updated_at: at(0, 14) }),
      chat("yesterday", { updated_at: at(1, 23) }),
      chat("edge", { updated_at: at(13, 1) }),
      chat("too-old", { updated_at: at(14, 23) }),
    ],
    now: NOW,
  }).get("cave");
  assert.ok(stats);
  assert.equal(stats.chatBuckets.length, CHAT_ACTIVITY_DAYS);
  assert.equal(stats.chatBuckets.at(-1), 2);
  assert.equal(stats.chatBuckets.at(-2), 1);
  assert.equal(stats.chatBuckets[0], 1);
  assert.equal(stats.recentChats, 4, "a chat last active fourteen days ago is outside the window");
  assert.equal(stats.chats, 5, "but it is still one of the project's chats");
  assert.equal(chatBucketLabels(NOW, "en-US").length, CHAT_ACTIVITY_DAYS);
});

test("daysAgo counts local calendar days, not 24-hour spans", () => {
  const lateYesterday = new Date(2026, 11, 8, 23, 59).getTime();
  const earlyToday = new Date(2026, 11, 9, 0, 1).getTime();
  assert.equal(daysAgo(lateYesterday, earlyToday), 1);
  assert.equal(daysAgo(earlyToday, NOW), 0);
});

test("running counts running tasks plus running chats no running task owns", () => {
  const stats = projectStatsById({
    projects,
    tasks: [task("t", "running", { sessionId: "task-chat" })],
    chats: [
      chat("task-chat", { status: "running" }),
      chat("free-chat", { status: "running" }),
      chat("queued-chat", { status: "queued" }),
      chat("done-chat"),
    ],
    now: NOW,
  }).get("cave");
  assert.ok(stats);
  assert.equal(stats.running, 3, "the task's own chat is not counted a second time");
});

test("last active is the latest chat or task activity, and null with neither", () => {
  const stats = projectStatsById({
    projects,
    tasks: [task("t", "completed", { updatedAt: at(2) })],
    chats: [chat("c", { updated_at: at(5) })],
    now: NOW,
  });
  const docs = stats.get("docs");
  assert.ok(docs);
  assert.equal(stats.get("cave")?.lastActiveAt, at(2));
  assert.equal(docs.lastActiveAt, null);
  assert.deepEqual(docs.tasks, { queued: 0, running: 0, review: 0, failed: 0, completed: 0 });
});

test("the activity summary carries the count in words", () => {
  assert.equal(chatActivitySummary({ recentChats: 0 }), "No chats in the last 14 days");
  assert.equal(chatActivitySummary({ recentChats: 1 }), "1 chat in the last 14 days");
  assert.equal(chatActivitySummary({ recentChats: 38 }), "38 chats in the last 14 days");
});

test("the status strip shows only the states that hold tasks, with tone on Failed and Review", () => {
  const segments = taskStripSegments({ queued: 0, running: 2, review: 1, failed: 3, completed: 0 });
  assert.deepEqual(
    segments.map((s) => [s.bucket, s.label, s.count, s.tone]),
    [
      ["running", "Running", 2, "neutral"],
      ["review", "Review", 1, "warning"],
      ["failed", "Failed", 3, "danger"],
    ],
  );
  // Nothing at all collapses the strip to its idle line.
  assert.deepEqual(taskStripSegments({ queued: 0, running: 0, review: 0, failed: 0, completed: 0 }), []);
});

test("day bars step against the busiest day and never draw a busy day as empty", () => {
  assert.equal(dayBarLevel(0, 10), 0);
  assert.equal(dayBarLevel(10, 10), 8);
  assert.equal(dayBarLevel(5, 10), 4);
  assert.equal(dayBarLevel(1, 100), 1, "one chat still shows");
  assert.equal(dayBarLevel(3, 0), 0);
  assert.equal(activeDays([0, 1, 0, 4, 0, 2]), 3);
});

test("a project's chats group by day only once the list is long", () => {
  const rows = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `c${i}`, updated_at: at(i) }));
  const short = chatDayGroups(rows(CHAT_GROUP_MIN_ROWS - 1), NOW);
  assert.equal(short.length, 1);
  assert.equal(short[0].label, null);
  assert.equal(short[0].chats.length, CHAT_GROUP_MIN_ROWS - 1);

  const long = chatDayGroups(rows(CHAT_GROUP_MIN_ROWS), NOW);
  assert.deepEqual(long.map((g) => [g.label, g.chats.length]), [["Today", 1], ["Yesterday", 1], ["Earlier", CHAT_GROUP_MIN_ROWS - 2]]);
  assert.deepEqual(chatDayGroups([], NOW), []);
});
