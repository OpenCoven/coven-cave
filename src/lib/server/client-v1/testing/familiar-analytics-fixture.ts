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
