/**
 * project-stats.ts
 *
 * Pure per-project derivations for the Projects page: task counts by
 * lifecycle, chat counts, the 14-day chat activity buckets and the moment a
 * project was last active. No React, no fetch. The page binds these to Board
 * cards (GET /api/board) and the session list the Workspace already holds.
 */

import { normalizeProjectRoot } from "../cave-projects-types.ts";
import type { CardLifecycle } from "../cave-board-types.ts";

/** Days of chat activity the sparkline and heat strip show, today included. */
export const CHAT_ACTIVITY_DAYS = 14;

const DAY_MS = 24 * 60 * 60 * 1000;

export type ProjectRef = { id: string; root: string };

/** The Board card fields these derivations read. */
export type ProjectTaskInput = {
  id: string;
  projectId?: string | null;
  cwd?: string | null;
  sessionId?: string | null;
  lifecycle: CardLifecycle;
  updatedAt: string;
};

/** The session fields these derivations read. */
export type ProjectChatInput = {
  id: string;
  project_root: string;
  status: string;
  updated_at: string;
  archived_at?: string | null;
  generated?: boolean;
};

/** The five lifecycle columns the project page counts, in reading order. */
export const TASK_BUCKETS = ["queued", "running", "review", "failed", "completed"] as const;
export type TaskBucket = (typeof TASK_BUCKETS)[number];
export type ProjectTaskCounts = Record<TaskBucket, number>;

export type ProjectStats = {
  tasks: ProjectTaskCounts;
  /** Queued, running, in review or failed: everything not yet finished. */
  open: number;
  /** In review or failed: the tasks waiting on a person. */
  needsYou: number;
  /** Running tasks, plus running chats that no running task already owns. */
  running: number;
  /** Chats in this project that a person can open. */
  chats: number;
  /** Chats active inside the activity window. */
  recentChats: number;
  /** One count per day, oldest first, today last. */
  chatBuckets: number[];
  /** Latest chat or task activity, or null when the project has neither. */
  lastActiveAt: string | null;
};

/**
 * Which count a lifecycle feeds. A dispatched task is already in a familiar's
 * hands, so it reads as running. A cancelled task is settled without being
 * done, so it feeds no count.
 */
export function taskBucket(lifecycle: CardLifecycle): TaskBucket | null {
  if (lifecycle === "queued") return "queued";
  if (lifecycle === "dispatched" || lifecycle === "running") return "running";
  if (lifecycle === "review") return "review";
  if (lifecycle === "failed") return "failed";
  if (lifecycle === "completed") return "completed";
  return null;
}

/** A chat a person can open: not archived and not a generator's own run. */
export function isVisibleProjectChat(chat: ProjectChatInput): boolean {
  return !chat.archived_at && !chat.generated;
}

export function isRunningChatStatus(status: string | null | undefined): boolean {
  return status === "running" || status === "queued";
}

export function emptyProjectStats(): ProjectStats {
  return {
    tasks: { queued: 0, running: 0, review: 0, failed: 0, completed: 0 },
    open: 0,
    needsYou: 0,
    running: 0,
    chats: 0,
    recentChats: 0,
    chatBuckets: Array.from({ length: CHAT_ACTIVITY_DAYS }, () => 0),
    lastActiveAt: null,
  };
}

function startOfLocalDay(ms: number): number {
  const day = new Date(ms);
  day.setHours(0, 0, 0, 0);
  return day.getTime();
}

/** Whole local days between a moment and today; 0 is today, 1 is yesterday. */
export function daysAgo(ms: number, now: number): number {
  // Rounding absorbs the 23- and 25-hour days around a clock change.
  return Math.round((startOfLocalDay(now) - startOfLocalDay(ms)) / DAY_MS);
}

function later(a: string | null, b: string): string | null {
  const next = Date.parse(b);
  if (!Number.isFinite(next)) return a;
  if (!a) return b;
  return next > Date.parse(a) ? b : a;
}

/**
 * The project a task belongs to. Its stable `projectId` wins; a task that
 * predates project ids falls back to a working directory that is exactly a
 * registered root.
 */
export function taskProjectId(
  task: Pick<ProjectTaskInput, "projectId" | "cwd">,
  projectIds: ReadonlySet<string>,
  idByRoot: ReadonlyMap<string, string>,
): string | null {
  if (task.projectId && projectIds.has(task.projectId)) return task.projectId;
  if (task.projectId) return null;
  if (!task.cwd) return null;
  return idByRoot.get(normalizeProjectRoot(task.cwd)) ?? null;
}

/** Every registered project's stats, keyed by project id. */
export function projectStatsById(args: {
  projects: readonly ProjectRef[];
  tasks: readonly ProjectTaskInput[];
  chats: readonly ProjectChatInput[];
  now: number;
}): Map<string, ProjectStats> {
  const stats = new Map<string, ProjectStats>();
  const idByRoot = new Map<string, string>();
  for (const project of args.projects) {
    stats.set(project.id, emptyProjectStats());
    idByRoot.set(normalizeProjectRoot(project.root), project.id);
  }
  const projectIds = new Set(stats.keys());

  // Sessions a running task already accounts for, so one piece of work is
  // not counted as both a running task and a running chat.
  const runningTaskSessions = new Set<string>();

  for (const task of args.tasks) {
    const projectId = taskProjectId(task, projectIds, idByRoot);
    const entry = projectId ? stats.get(projectId) : undefined;
    if (!entry) continue;
    entry.lastActiveAt = later(entry.lastActiveAt, task.updatedAt);
    const bucket = taskBucket(task.lifecycle);
    if (!bucket) continue;
    entry.tasks[bucket] += 1;
    if (bucket === "running" && task.sessionId) runningTaskSessions.add(task.sessionId);
  }

  for (const chat of args.chats) {
    if (!isVisibleProjectChat(chat)) continue;
    const projectId = idByRoot.get(normalizeProjectRoot(chat.project_root));
    const entry = projectId ? stats.get(projectId) : undefined;
    if (!entry) continue;
    entry.chats += 1;
    entry.lastActiveAt = later(entry.lastActiveAt, chat.updated_at);
    if (isRunningChatStatus(chat.status) && !runningTaskSessions.has(chat.id)) entry.running += 1;
    const updated = Date.parse(chat.updated_at);
    if (!Number.isFinite(updated)) continue;
    const age = daysAgo(updated, args.now);
    if (age < 0 || age >= CHAT_ACTIVITY_DAYS) continue;
    entry.recentChats += 1;
    entry.chatBuckets[CHAT_ACTIVITY_DAYS - 1 - age] += 1;
  }

  for (const entry of stats.values()) {
    entry.running += entry.tasks.running;
    entry.needsYou = entry.tasks.review + entry.tasks.failed;
    entry.open = entry.tasks.queued + entry.tasks.running + entry.needsYou;
  }
  return stats;
}

/** "Mon 7 Dec" style labels for the activity buckets, oldest first. */
export function chatBucketLabels(now: number, locale?: string): string[] {
  const format = new Intl.DateTimeFormat(locale, { weekday: "short", day: "numeric", month: "short" });
  const today = startOfLocalDay(now);
  return Array.from({ length: CHAT_ACTIVITY_DAYS }, (_, index) => {
    const day = new Date(today);
    day.setDate(day.getDate() - (CHAT_ACTIVITY_DAYS - 1 - index));
    return format.format(day);
  });
}

/** One sentence that carries the activity strip for a screen reader. */
export function chatActivitySummary(stats: Pick<ProjectStats, "recentChats">): string {
  const count = stats.recentChats;
  if (count === 0) return `No chats in the last ${CHAT_ACTIVITY_DAYS} days`;
  return `${count} chat${count === 1 ? "" : "s"} in the last ${CHAT_ACTIVITY_DAYS} days`;
}

/** How each task state reads on a project's status strip. Failed and Review
 *  carry tone because they wait on a person; the rest stay neutral. */
export const TASK_BUCKET_PRESENTATION: Record<TaskBucket, { label: string; tone: "danger" | "warning" | "neutral" }> = {
  queued: { label: "Queued", tone: "neutral" },
  running: { label: "Running", tone: "neutral" },
  review: { label: "Review", tone: "warning" },
  failed: { label: "Failed", tone: "danger" },
  completed: { label: "Completed", tone: "neutral" },
};

export type TaskStripSegment = { bucket: TaskBucket; label: string; count: number; tone: "danger" | "warning" | "neutral" };

/** The states a project's status strip shows: only those with tasks in them, in
 *  bucket order. Empty when the project has no tasks at all. */
export function taskStripSegments(tasks: Record<TaskBucket, number>): TaskStripSegment[] {
  return TASK_BUCKETS.filter((bucket) => tasks[bucket] > 0).map((bucket) => ({
    bucket,
    count: tasks[bucket],
    ...TASK_BUCKET_PRESENTATION[bucket],
  }));
}

/** Days in the window with at least one chat. */
export function activeDays(buckets: readonly number[]): number {
  return buckets.filter((count) => count > 0).length;
}

/** Below this many active days the bars say less than the sentence. */
export const ACTIVITY_BARS_MIN_DAYS = 3;

/** A day bar's height step, 0–8, against the busiest day in the window. A day
 *  with any chats gets at least one step so it never reads as empty. */
export function dayBarLevel(count: number, max: number): number {
  if (count <= 0 || max <= 0) return 0;
  return Math.max(1, Math.round((count / max) * 8));
}

/** A project's Chats list groups by day only once it is long enough to need it. */
export const CHAT_GROUP_MIN_ROWS = 6;

const CHAT_DAY_GROUPS = [
  { label: "Today", match: (age: number) => age <= 0 },
  { label: "Yesterday", match: (age: number) => age === 1 },
  { label: "Earlier", match: (age: number) => age > 1 },
] as const;

/**
 * Chats grouped Today / Yesterday / Earlier, newest order kept within each
 * group. A list shorter than CHAT_GROUP_MIN_ROWS stays one unlabelled group.
 */
export function chatDayGroups<T extends { updated_at: string }>(
  chats: readonly T[],
  now: number,
): Array<{ label: string | null; chats: T[] }> {
  if (chats.length < CHAT_GROUP_MIN_ROWS) return chats.length > 0 ? [{ label: null, chats: [...chats] }] : [];
  const aged = chats.map((chat) => {
    const updated = Date.parse(chat.updated_at);
    return { chat, age: Number.isFinite(updated) ? daysAgo(updated, now) : Number.POSITIVE_INFINITY };
  });
  return CHAT_DAY_GROUPS.map((group) => ({
    label: group.label as string | null,
    chats: aged.filter((entry) => group.match(entry.age)).map((entry) => entry.chat),
  })).filter((group) => group.chats.length > 0);
}
