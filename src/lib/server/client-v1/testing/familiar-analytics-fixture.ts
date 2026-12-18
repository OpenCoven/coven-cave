import assert from "node:assert/strict";
import {
  EXECUTION_ATTEMPT_SCHEMA_VERSION,
  normalizeExecutionAttemptSnapshot,
  type ExecutionAttemptSnapshotV1,
} from "../../../familiar-execution-analytics.ts";

export function snapshot(overrides: Record<string, unknown> = {}): ExecutionAttemptSnapshotV1 {
  const value = normalizeExecutionAttemptSnapshot({
    schemaVersion: EXECUTION_ATTEMPT_SCHEMA_VERSION,
    attemptId: "ea1_test",
    familiarId: "scribe",
    sessionId: "session-test",
    turnId: "turn-test",
    attemptNumber: 1,
    execution: { kind: "assistant-response", origin: "chat" },
    timing: { completedAt: "2026-08-18T09:00:00.000Z" },
    outcome: { status: "succeeded" },
    provenance: {
      source: "live",
      sourceSchema: "execution-attempt-v1",
      capturedAt: "2026-08-18T09:00:00.000Z",
    },
    coverage: { knownFields: [] },
    ...overrides,
  });
  assert.ok(value);
  return value;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * How many runs finished on each UTC day before `now`, as
 * `[daysAgo, completed, failed, cancelled]`. The plan covers the cases a chart
 * has to get right: a day with no runs, a day of nothing but cancellations
 * (runs, but no success rate), a day split evenly, and runs older than the
 * 14-day window that only the longer windows count.
 */
export const RUNTIME_SERIES_PLAN: ReadonlyArray<readonly [number, number, number, number]> = [
  [0, 5, 1, 0],
  [1, 3, 0, 1],
  // Two days ago: no runs at all.
  [3, 0, 0, 2],
  [4, 2, 2, 0],
  [5, 6, 0, 0],
  [6, 4, 1, 1],
  [9, 3, 0, 0],
  [12, 1, 1, 0],
  [30, 4, 1, 0],
];

const RUNTIME_SERIES_RUNTIMES = [
  { harness: { id: "claude-code", version: "2.1.0" }, model: "claude-sonnet-4-6" },
  { harness: { id: "claude-code", version: "2.1.0" }, model: "claude-sonnet-4-6" },
  { harness: { id: "codex", version: "0.9.0" }, model: "gpt-5.2-codex" },
] as const;

/**
 * A deterministic run history for one familiar, placed on UTC days relative to
 * `now`, for tests and browser fixtures that need a populated analytics
 * window. Feed it to `buildFamiliarExecutionAnalytics` so the result is shaped
 * by the same code the route runs. The three runs nine days ago use a third
 * model, which makes that model a small sample.
 */
export function runtimeAttemptSeries({ familiarId, now }: { familiarId: string; now: Date }): ExecutionAttemptSnapshotV1[] {
  const nowMs = now.getTime();
  const midnight = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const attempts: ExecutionAttemptSnapshotV1[] = [];
  for (const [daysAgo, completed, failed, cancelled] of RUNTIME_SERIES_PLAN) {
    const statuses = [
      ...Array.from({ length: completed }, () => "succeeded"),
      ...Array.from({ length: failed }, () => "error"),
      ...Array.from({ length: cancelled }, () => "cancelled"),
    ];
    statuses.forEach((status, index) => {
      // Today's runs are spread between midnight and now, so none is in the future.
      const offset = daysAgo === 0
        ? Math.floor(((nowMs - midnight) * (index + 1)) / (statuses.length + 1))
        : 12 * 60 * 60 * 1000 + index * 60_000;
      const completedAt = new Date(midnight - daysAgo * DAY_MS + offset).toISOString();
      const serial = attempts.length;
      const runtime = daysAgo === 9
        ? { harness: { id: "claude-code", version: "2.1.0" }, model: "claude-opus-4-7" }
        : RUNTIME_SERIES_RUNTIMES[serial % RUNTIME_SERIES_RUNTIMES.length];
      attempts.push(snapshot({
        attemptId: `ea1_series_${String(serial).padStart(3, "0")}`,
        familiarId,
        sessionId: `session-series-${daysAgo}`,
        turnId: `turn-series-${serial}`,
        harness: runtime.harness,
        models: { forwarded: runtime.model, confirmed: runtime.model },
        timing: { completedAt, durationMs: 1_200 + serial * 350 },
        outcome: { status },
        provenance: { source: "live", sourceSchema: "execution-attempt-v1", capturedAt: completedAt },
      }));
    });
  }
  return attempts;
}
