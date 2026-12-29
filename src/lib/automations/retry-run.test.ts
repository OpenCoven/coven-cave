import assert from "node:assert/strict";
import test from "node:test";
import type { AutomationOccurrenceDetailView } from "./occurrences.ts";
import { keepsRetryKey, parseRetryRunResult, retryRunMessage, retryTarget } from "./retry-run.ts";

const NOW = Date.parse("2026-12-29T12:00:00.000Z");
const attempt = {
  id: "attempt-1", attemptNumber: 1, state: "failed", failureClass: "runtime_error", retryClassification: "initial", priorDisposition: null,
  dispatchGeneration: 1, notBefore: "2026-12-29T11:00:00.000Z", openedAt: "2026-12-29T11:00:00.000Z", settledAt: "2026-12-29T11:01:00.000Z", reasonRecorded: false,
};
const run = {
  id: "run-1", status: "running", automationRevision: 1, startedAt: "2026-12-29T11:00:00.000Z", finishedAt: null, timeoutAt: "2026-12-29T13:00:00.000Z",
  exitCode: null, runtime: "claude", familiarId: null, sessionId: null, receiptRecorded: false, attempts: [attempt],
};
const held = (runChange = {}, attempts: object[] = [attempt], state = "running") =>
  ({ id: "occ-1", state, runs: [{ ...run, attempts, ...runChange }], runsTruncated: false }) as unknown as AutomationOccurrenceDetailView;

test("Retry names the last attempt of a run Coven is holding after a failure", () => {
  assert.deepEqual(retryTarget(held(), NOW), { runId: "run-1", attemptNumber: 1, disposition: "failed" });
  assert.deepEqual(retryTarget(held({}, [attempt], "claimed"), NOW), { runId: "run-1", attemptNumber: 1, disposition: "failed" });
  const second = { ...attempt, id: "attempt-2", attemptNumber: 2, state: "timed_out" };
  for (const attempts of [[attempt, second], [second, attempt]]) {
    assert.deepEqual(retryTarget(held({}, attempts), NOW), { runId: "run-1", attemptNumber: 2, disposition: "timed_out" });
  }
});

test("Retry is not offered when Coven would refuse it", () => {
  for (const [name, detail] of Object.entries({
    "still working": held({}, [{ ...attempt, state: "started", settledAt: null }]),
    "a newer attempt is working": held({}, [attempt, { ...attempt, attemptNumber: 2, state: "adopted", settledAt: null }]),
    "nobody knows how it ended": held({}, [{ ...attempt, state: "ambiguous" }]),
    "it worked": held({}, [{ ...attempt, state: "succeeded" }]),
    "the run is over": held({ status: "failed", finishedAt: "2026-12-29T11:30:00.000Z" }),
    "the deadline has passed": held({ timeoutAt: "2026-12-29T12:00:00.000Z" }),
    "there is no deadline": held({ timeoutAt: null }),
    "there is no attempt": held({}, []),
    "it needs recovery": held({}, [attempt], "recovery_required"),
    "it is already planned again": held({}, [attempt], "planned"),
  })) assert.equal(retryTarget(detail, NOW), null, name);
});

test("only Cave's own answers are read; anything else says nothing was confirmed", () => {
  for (const good of [{ kind: "retried", attemptNumber: 2 }, { kind: "refused", code: "DEADLINE_EXCEEDED" }, { kind: "absent" }, { kind: "unavailable" }]) {
    assert.deepEqual(parseRetryRunResult(good), good);
  }
  for (const bad of [null, {}, { kind: "retried" }, { kind: "retried", attemptNumber: 1 }, { kind: "retried", attemptNumber: "2" }, { kind: "refused", code: "made up" }]) {
    assert.deepEqual(parseRetryRunResult(bad), { kind: "unknown" });
  }
});

test("each answer says what happened and what to do", () => {
  assert.equal(retryRunMessage({ kind: "retried", attemptNumber: 2 }), "Coven accepted the retry. Attempt 2 starts within about a minute.");
  assert.match(retryRunMessage({ kind: "refused", code: "DEADLINE_EXCEEDED" }), /deadline has passed.*Run now/);
  assert.match(retryRunMessage({ kind: "refused", code: "ILLEGAL_TRANSITION" }), /paused/);
  assert.match(retryRunMessage({ kind: "refused", code: "RETRY_DISPOSITION_INVALID" }), /changed/);
  assert.match(retryRunMessage({ kind: "refused", code: "INTERNAL" }), /INTERNAL/);
  assert.match(retryRunMessage({ kind: "unknown" }), /couldn't confirm/);
});

test("only a lost answer keeps its request key", () => {
  assert.equal(keepsRetryKey({ kind: "unknown" }), true);
  assert.equal(keepsRetryKey({ kind: "refused", code: "ILLEGAL_TRANSITION" }), false);
  assert.equal(keepsRetryKey({ kind: "retried", attemptNumber: 2 }), false);
});
