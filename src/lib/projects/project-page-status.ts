/**
 * project-page-status.ts
 *
 * The one-word state a project shows on the Projects page: work is running,
 * tasks are waiting on a person, the project was active this week, or it has
 * gone quiet. Distinct from `project-status.ts`, which reads a single
 * project's chat sessions for the chat rail.
 */

import type { ProjectStats } from "./project-stats.ts";

export type ProjectPageStatusKind = "running" | "needs" | "idle" | "quiet";

/** Which state token the label and its dot take. */
export type ProjectPageStatusTone = "accent" | "warning" | "danger" | "muted";

export type ProjectPageStatus = {
  kind: ProjectPageStatusKind;
  label: string;
  tone: ProjectPageStatusTone;
  /** Running and needs-you are live states and carry a dot; the rest are plain text. */
  live: boolean;
};

/** A project with activity inside this window is idle, not quiet. */
export const IDLE_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

type StatusInput = Pick<ProjectStats, "running" | "needsYou" | "lastActiveAt"> & {
  tasks: Pick<ProjectStats["tasks"], "review" | "failed">;
};

export function projectPageStatus(stats: StatusInput, now: number): ProjectPageStatus {
  if (stats.running > 0) {
    return { kind: "running", label: `${stats.running} running`, tone: "accent", live: true };
  }
  if (stats.needsYou > 0) {
    return {
      kind: "needs",
      label: `${stats.needsYou} ${stats.needsYou === 1 ? "needs" : "need"} you`,
      // Only failures, nothing to review: the stronger colour.
      tone: stats.tasks.failed > 0 && stats.tasks.review === 0 ? "danger" : "warning",
      live: true,
    };
  }
  const last = stats.lastActiveAt ? Date.parse(stats.lastActiveAt) : Number.NaN;
  if (Number.isFinite(last) && now - last < IDLE_WINDOW_MS) {
    return { kind: "idle", label: "Idle", tone: "muted", live: false };
  }
  return { kind: "quiet", label: "Quiet", tone: "muted", live: false };
}
