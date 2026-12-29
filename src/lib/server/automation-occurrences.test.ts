import assert from "node:assert/strict";
import test from "node:test";
import { CovenClientError, normalizeCovenError } from "@opencoven/coven-client";
import { cancelAutomationRun, readAutomationOccurrence, readAutomationOccurrences, retryAutomationRun } from "./automation-occurrences.ts";

const signal = new AbortController().signal;
const failure = (code: string) => new CovenClientError(normalizeCovenError({ code }, "automations.occurrenceHistory"));

// Recorded from the released Coven 0.4.10 daemon (a Run now with no runtime binary).
const occurrence = {
  automationId: "nightly", automationRevision: 2, createdAt: "2026-10-18T08:31:46.886Z",
  definitionDigest: "02b20ea2b1b73c3d86e8c1a2e9adb5b5571ea61f61f06eece80c04e91263b80e",
  failureReason: "failed to spawn harness `coven-code`; held for an operator retry until the run's deadline",
  fenceGeneration: 1, id: "occ-3ef12c9439ef478aacc4e863682088a7", kind: "manual", leaseExpiresAt: null,
  leaseOwner: null, scheduledFor: "2026-10-18T08:31:46.886755000Z", schedulerGeneration: null, state: "claimed",
  updatedAt: "2026-10-18T08:31:47.199Z",
};
const run = {
  attempts: [{
    adoptionKey: "automation:run-1:1", attemptNumber: 1, dispatchGeneration: 1, failureClass: "runtime_unavailable",
    id: "attempt-run-1-1", notBefore: "2026-10-18T08:31:46.897Z", occurrenceFenceGeneration: 1, occurrenceId: occurrence.id,
    openedAt: "2026-10-18T08:31:46.897Z", priorAttemptNumber: null, priorDisposition: null, retryClassification: "initial",
    runId: "run-1", sessionId: null, settledAt: "2026-10-18T08:31:47.199Z", state: "failed", stateReason: "failed to spawn harness",
  }],
  authorityProfile: null, automationId: "nightly", automationRevision: 2, definitionDigest: null, exitCode: null,
  familiarId: null, finishedAt: null, id: "run-1", logJson: "{\"private\":true}", occurrenceId: occurrence.id,
  outputCommit: null, receiptId: null, runtime: "coven-code", sessionId: "session-1", startedAt: "2026-10-18T08:31:46.897Z",
  status: "running", timeoutAt: "2026-10-18T08:36:46.897Z",
};

function client(overrides: Partial<{ occurrenceHistory: (id: string, query: { limit?: number; cursor?: string }) => Promise<unknown>; getOccurrence: (id: string) => Promise<unknown> }>) {
  const calls: unknown[] = [];
  return {
    calls,
    client: {
      occurrenceHistory: async (id: string, query: { limit?: number; cursor?: string }) => {
        calls.push(["history", id, query]);
        return overrides.occurrenceHistory ? overrides.occurrenceHistory(id, query) : Promise.reject(failure("unavailable"));
      },
      getOccurrence: async (id: string) => {
        calls.push(["get", id]);
        return overrides.getOccurrence ? overrides.getOccurrence(id) : Promise.reject(failure("unavailable"));
      },
    } as never,
  };
}

test("one bounded page of occurrences, newest first, with only the facts Cave shows", async () => {
  const { client: reader, calls } = client({
    occurrenceHistory: async () => ({ automationId: "nightly", data: [occurrence], cursor: { hasMore: true, next: "page-2" } }),
  });
  const result = await readAutomationOccurrences("nightly", new URLSearchParams(), signal, reader);
  assert.equal(result.kind, "available");
  if (result.kind !== "available") return;
  assert.deepEqual(calls, [["history", "nightly", { limit: 10 }]]);
  assert.equal(result.nextCursor, "page-2");
  assert.equal(result.occurrences[0].state, "claimed");
  assert.equal(result.occurrences[0].reasonRecorded, true);
  assert.doesNotMatch(JSON.stringify(result), /spawn|02b20ea2/);
});

test("a cursor continues the walk, and a refused cursor is the request's fault", async () => {
  const { client: reader, calls } = client({ occurrenceHistory: async () => { throw failure("invalid_options"); } });
  const result = await readAutomationOccurrences("nightly", new URLSearchParams({ cursor: "stale-cursor" }), signal, reader);
  assert.deepEqual(result, { kind: "invalid" });
  assert.deepEqual(calls, [["history", "nightly", { limit: 10, cursor: "stale-cursor" }]]);
});

test("invalid ids, extra or repeated parameters and oversized cursors never reach the daemon", async () => {
  for (const [id, query] of [
    ["has spaces", ""], ["", ""], ["nightly", "after=1"], ["nightly", "cursor=a&cursor=b"], ["nightly", "cursor="], ["nightly", `cursor=${"x".repeat(513)}`],
  ]) {
    const { client: reader, calls } = client({});
    assert.deepEqual(await readAutomationOccurrences(id, new URLSearchParams(query), signal, reader), { kind: "invalid" });
    assert.equal(calls.length, 0);
  }
});

test("a page that cannot be projected, or claims more without a cursor, fails as a whole", async () => {
  for (const page of [
    { automationId: "nightly", data: [{ ...occurrence, scheduledFor: "soon" }], cursor: { hasMore: false } },
    { automationId: "nightly", data: [{ ...occurrence, automationId: "other" }], cursor: { hasMore: false } },
    { automationId: "nightly", data: [occurrence], cursor: { hasMore: true } },
  ]) {
    const { client: reader } = client({ occurrenceHistory: async () => page });
    assert.deepEqual(await readAutomationOccurrences("nightly", new URLSearchParams(), signal, reader), { kind: "unavailable" });
  }
});

test("daemon refusals map to unsupported and unavailable without raw detail", async () => {
  for (const [code, kind] of [["capability_unsupported", "unsupported"], ["unsupported_operation", "unsupported"], ["unavailable", "unavailable"], ["timeout", "unavailable"]]) {
    const { client: reader } = client({ occurrenceHistory: async () => { throw failure(code); } });
    assert.deepEqual(await readAutomationOccurrences("nightly", new URLSearchParams(), signal, reader), { kind });
  }
});

test("one occurrence with its runs and attempts, from one producer snapshot", async () => {
  const { client: reader, calls } = client({ getOccurrence: async () => ({ occurrence: { ...occurrence, runs: [run], runsTruncated: false } }) });
  const result = await readAutomationOccurrence("nightly", occurrence.id, signal, reader);
  assert.equal(result.kind, "available");
  if (result.kind !== "available" || !result.occurrence) return assert.fail("expected an occurrence");
  assert.deepEqual(calls, [["get", occurrence.id]]);
  assert.equal(result.occurrence.runs[0].status, "running");
  assert.equal(result.occurrence.runs[0].attempts[0].failureClass, "runtime_unavailable");
  assert.doesNotMatch(JSON.stringify(result), /spawn|private|automation:run-1/);
});

test("an occurrence of another automation is absent here, and mismatched runs fail closed", async () => {
  const other = client({ getOccurrence: async () => ({ occurrence: { ...occurrence, automationId: "weekly", runs: [], runsTruncated: false } }) });
  const absent = await readAutomationOccurrence("nightly", occurrence.id, signal, other.client);
  assert.equal(absent.kind === "available" && absent.occurrence, null);
  const missing = client({ getOccurrence: async () => ({ occurrence: null }) });
  const none = await readAutomationOccurrence("nightly", occurrence.id, signal, missing.client);
  assert.equal(none.kind === "available" && none.occurrence, null);
  const crossed = client({ getOccurrence: async () => ({ occurrence: { ...occurrence, runs: [{ ...run, automationId: "weekly" }], runsTruncated: false } }) });
  assert.deepEqual(await readAutomationOccurrence("nightly", occurrence.id, signal, crossed.client), { kind: "unavailable" });
});

test("an occurrence id outside Coven's grammar never reaches the daemon", async () => {
  for (const id of ["", "../etc", "has space", "x".repeat(201)]) {
    const { client: reader, calls } = client({});
    assert.deepEqual(await readAutomationOccurrence("nightly", id, signal, reader), { kind: "invalid" });
    assert.equal(calls.length, 0);
  }
});

const cancelKey = "cave-0f6f1c9e-0000-4000-8000-000000000001";
const cancelBody = { command: "cancel", adoptionKey: cancelKey };
const pending = (retryable: boolean) => ({ outcome: "rejected", error: { code: "CANCEL_PENDING", retryable } });

function canceller(answer: () => Promise<unknown>, automationId = "nightly") {
  const sent: unknown[] = [];
  return {
    sent,
    client: {
      getOccurrence: async () => ({ occurrence: { ...occurrence, automationId, runs: [run], runsTruncated: false } }),
      cancelOccurrence: async (id: string, context: unknown) => { sent.push([id, context]); return answer(); },
    } as never,
  };
}

test("a cancel is sent once, for this automation's own occurrence", async () => {
  const { client: sender, sent } = canceller(async () => ({ outcome: "committed", result: { occurrenceId: occurrence.id, status: "cancelled" } }));
  assert.deepEqual(await cancelAutomationRun("nightly", occurrence.id, cancelBody, signal, sender), { kind: "cancelled" });
  assert.deepEqual(sent, [[occurrence.id, { adoptionKey: cancelKey, intent: "Cancel from Cave", principalId: "cave" }]]);

  const other = canceller(async () => { throw new Error("must not send"); }, "weekly");
  assert.deepEqual(await cancelAutomationRun("nightly", occurrence.id, cancelBody, signal, other.client), { kind: "absent" });
  assert.equal(other.sent.length, 0);
});

test("each cancel answer keeps its own meaning", async () => {
  for (const [answer, expected] of [
    [{ outcome: "replayed", result: { status: "cancelled" } }, { kind: "cancelled" }],
    [{ outcome: "committed", result: { status: "recovery_required" } }, { kind: "recovery" }],
    [pending(true), { kind: "pending", resend: true }],
    [pending(false), { kind: "pending", resend: false }],
    [{ outcome: "rejected", error: { code: "ILLEGAL_TRANSITION", retryable: false } }, { kind: "refused", code: "ILLEGAL_TRANSITION" }],
    [{ outcome: "rejected", error: { code: "NOT_FOUND", retryable: false } }, { kind: "absent" }],
  ]) {
    const { client: sender, sent } = canceller(async () => answer);
    assert.deepEqual(await cancelAutomationRun("nightly", occurrence.id, cancelBody, signal, sender), expected);
    assert.equal(sent.length, 1);
  }
  for (const [code, kind] of [["outcome_unknown", "unknown"], ["capability_unsupported", "unsupported"], ["unavailable", "unavailable"]]) {
    const { client: sender } = canceller(async () => { throw failure(code); });
    assert.deepEqual(await cancelAutomationRun("nightly", occurrence.id, cancelBody, signal, sender), { kind });
  }
});

test("a malformed cancel never reaches the daemon", async () => {
  for (const [id, target, body] of [
    ["bad id", occurrence.id, cancelBody], ["nightly", "../occ", cancelBody], ["nightly", occurrence.id, null],
    ["nightly", occurrence.id, { command: "stop", adoptionKey: cancelKey }], ["nightly", occurrence.id, { command: "cancel", adoptionKey: "mine" }],
    ["nightly", occurrence.id, { ...cancelBody, force: true }],
  ] as const) {
    const { client: sender, sent } = canceller(async () => { throw new Error("must not send"); });
    assert.deepEqual(await cancelAutomationRun(id, target, body, signal, sender), { kind: "invalid" });
    assert.equal(sent.length, 0);
  }
});

test("the read says whether this Coven accepts a cancel or a retry", async () => {
  const get = { getOccurrence: async () => ({ occurrence: { ...occurrence, runs: [run], runsTruncated: false } }) };
  for (const [capabilities, canCancel, canRetry] of [
    [async () => ({ status: "available", actions: ["coven.automations.command.v1", "coven.automations.occurrence.cancel.v1"] }), true, false],
    [async () => ({ status: "available", actions: ["coven.automations.command.v1", "coven.automations.attempt.retry.v1"] }), false, true],
    [async () => ({ status: "available", actions: ["coven.automations.attempt.retry.v1"] }), false, false],
    [async () => ({ status: "available", actions: ["coven.automations.command.v1"] }), false, false],
    [async () => { throw failure("unavailable"); }, false, false],
  ] as const) {
    const result = await readAutomationOccurrence("nightly", occurrence.id, signal, { ...get, capabilities } as never);
    assert.equal(result.kind === "available" && result.canCancel, canCancel);
    assert.equal(result.kind === "available" && result.canRetry, canRetry);
  }
});

const retryBody = { command: "retry", adoptionKey: cancelKey, runId: run.id, attemptNumber: 1, disposition: "failed" };

function retrier(answer: () => Promise<unknown>, automationId = "nightly") {
  const sent: unknown[] = [];
  return {
    sent,
    client: {
      getOccurrence: async () => ({ occurrence: { ...occurrence, automationId, runs: [run], runsTruncated: false } }),
      retryAttempt: async (...args: unknown[]) => { sent.push(args.slice(0, 2)); return answer(); },
    } as never,
  };
}

test("a retry is sent once, naming the attempt the person saw", async () => {
  const { client: sender, sent } = retrier(async () => ({ outcome: "committed", result: { runId: run.id, attemptNumber: 2, status: "planned" } }));
  assert.deepEqual(await retryAutomationRun("nightly", occurrence.id, retryBody, signal, sender), { kind: "retried", attemptNumber: 2 });
  assert.deepEqual(sent, [[
    { runId: run.id, priorAttemptNumber: 1, priorDisposition: "failed" },
    { adoptionKey: cancelKey, intent: "Retry from Cave", principalId: "cave" },
  ]]);
});

test("a retry never reaches a run of another automation or occurrence", async () => {
  for (const [automationId, body] of [["weekly", retryBody], ["nightly", { ...retryBody, runId: "run-other" }]] as const) {
    const { client: sender, sent } = retrier(async () => { throw new Error("must not send"); }, automationId);
    assert.deepEqual(await retryAutomationRun("nightly", occurrence.id, body, signal, sender), { kind: "absent" });
    assert.equal(sent.length, 0);
  }
});

test("each retry answer keeps its own meaning", async () => {
  for (const [answer, expected] of [
    [{ outcome: "replayed", result: { attemptNumber: 2 } }, { kind: "retried", attemptNumber: 2 }],
    [{ outcome: "rejected", error: { code: "DEADLINE_EXCEEDED", retryable: false } }, { kind: "refused", code: "DEADLINE_EXCEEDED" }],
    [{ outcome: "rejected", error: { code: "NOT_FOUND", retryable: false } }, { kind: "absent" }],
  ]) {
    const { client: sender } = retrier(async () => answer);
    assert.deepEqual(await retryAutomationRun("nightly", occurrence.id, retryBody, signal, sender), expected);
  }
  for (const [code, kind] of [["outcome_unknown", "unknown"], ["capability_unsupported", "unsupported"], ["unavailable", "unavailable"]]) {
    const { client: sender } = retrier(async () => { throw failure(code); });
    assert.deepEqual(await retryAutomationRun("nightly", occurrence.id, retryBody, signal, sender), { kind });
  }
});

test("a malformed retry never reaches the daemon", async () => {
  for (const body of [
    null, cancelBody, { ...retryBody, runId: "../run" }, { ...retryBody, attemptNumber: 0 }, { ...retryBody, attemptNumber: "1" },
    { ...retryBody, disposition: "ambiguous" }, { ...retryBody, adoptionKey: "mine" }, { ...retryBody, force: true },
  ]) {
    const { client: sender, sent } = retrier(async () => { throw new Error("must not send"); });
    assert.deepEqual(await retryAutomationRun("nightly", occurrence.id, body, signal, sender), { kind: "invalid" });
    assert.equal(sent.length, 0);
  }
});
