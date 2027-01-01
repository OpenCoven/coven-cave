import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import {
  daemonMutationOwnerSnapshot,
  resetDaemonMutationOwnerForTests,
  runDaemonMutation,
  type DaemonMutationKind,
  type RunDaemonMutationInput,
} from "./daemon-mutation-owner.ts";

beforeEach(() => resetDaemonMutationOwnerForTests());
afterEach(() => resetDaemonMutationOwnerForTests());

type Result = {
  ok: boolean;
  code: string;
  caller?: string;
  inFlight?: DaemonMutationKind;
  retryAfterMs?: number;
  previous?: DaemonMutationKind;
};

function mutation(
  kind: DaemonMutationKind,
  overrides: Partial<RunDaemonMutationInput<Result>> = {},
): RunDaemonMutationInput<Result> {
  return {
    kind,
    run: async () => ({ ok: true, code: "ok" }),
    outcome: (result) => (result.ok ? "ok" : result.code),
    probeReady: async () => false,
    reconciled: () => ({ ok: true, code: "reconciled" }),
    refused: (refusal) => ({ ok: false, ...refusal }),
    now: () => 0,
    ...overrides,
  };
}

test("a start, recovery or restart that arrives during a compatible mutation joins it", async () => {
  const gate = Promise.withResolvers<Result>();
  let runs = 0;
  const run = async () => {
    runs += 1;
    return gate.promise;
  };
  const first = runDaemonMutation(mutation("start", { run }));
  const joinedRecovery = runDaemonMutation(mutation("recovery", { run }));
  const joinedStart = runDaemonMutation(mutation("start", { run }));
  assert.deepEqual(daemonMutationOwnerSnapshot().inFlight, { kind: "start", startedAt: 0 });
  gate.resolve({ ok: true, code: "ok" });
  const results = await Promise.all([first, joinedRecovery, joinedStart]);
  assert.equal(runs, 1, "one mutation ran");
  assert.deepEqual(results, [results[0], results[0], results[0]], "joiners receive the same result");
  assert.equal(daemonMutationOwnerSnapshot().inFlight, null);
  assert.deepEqual(daemonMutationOwnerSnapshot().lastOutcome, { kind: "start", code: "ok", settledAt: 0 });
});

test("a restart never joins a start or recovery: it is refused by name while they run", async () => {
  const gate = Promise.withResolvers<Result>();
  const start = runDaemonMutation(mutation("recovery", { run: () => gate.promise }));
  const restart = await runDaemonMutation(mutation("restart"));
  assert.deepEqual(restart, { ok: false, code: "mutation_in_flight", inFlight: "recovery" });
  gate.resolve({ ok: true, code: "ok" });
  await start;
  const restartGate = Promise.withResolvers<Result>();
  let restartRuns = 0;
  const second = runDaemonMutation(mutation("restart", {
    run: () => {
      restartRuns += 1;
      return restartGate.promise;
    },
  }));
  const joinedRestart = runDaemonMutation(mutation("restart", { run: async () => { throw new Error("must not run"); } }));
  const joinedStart = runDaemonMutation(mutation("start", { run: async () => { throw new Error("must not run"); } }));
  const outcome = { ok: true, code: "ok" };
  restartGate.resolve(outcome);
  assert.equal(await joinedRestart, outcome, "two restarts share one mutation");
  assert.equal(await joinedStart, outcome, "a start during a restart waits for the restart's running daemon");
  assert.equal(await second, outcome);
  assert.equal(restartRuns, 1);
});

test("a duplicate of a timed-out mutation is refused inside the window unless health proves it finished", async () => {
  let now = 10_000;
  const clock = () => now;
  const timedOut = await runDaemonMutation(mutation("start", {
    run: async () => ({ ok: false, code: "readiness_timeout" }),
    now: clock,
  }));
  assert.equal(timedOut.code, "readiness_timeout");

  now += 5_000;
  let runs = 0;
  const refused = await runDaemonMutation(mutation("start", {
    run: async () => {
      runs += 1;
      return { ok: true, code: "ok" };
    },
    timeoutWindowMs: 30_000,
    now: clock,
  }));
  assert.deepEqual(refused, { ok: false, code: "duplicate_after_timeout", retryAfterMs: 25_000, previous: "start" });
  assert.equal(runs, 0, "a refusal never replays the launch");

  const reconciled = await runDaemonMutation(mutation("start", {
    run: async () => {
      runs += 1;
      return { ok: true, code: "ok" };
    },
    probeReady: async () => true,
    timeoutWindowMs: 30_000,
    now: clock,
  }));
  assert.deepEqual(reconciled, { ok: true, code: "reconciled" }, "a late-ready daemon settles the timed-out mutation");
  assert.equal(runs, 0);
  assert.deepEqual(
    daemonMutationOwnerSnapshot().lastOutcome,
    { kind: "start", code: "ok", settledAt: 15_000 },
    "reconciliation records a settled outcome so the window closes",
  );
});

test("the window expires and a different kind is never a duplicate", async () => {
  let now = 0;
  const clock = () => now;
  await runDaemonMutation(mutation("restart", {
    run: async () => ({ ok: false, code: "readiness_timeout" }),
    now: clock,
  }));
  let runs = 0;
  const recovery = await runDaemonMutation(mutation("recovery", {
    run: async () => {
      runs += 1;
      return { ok: true, code: "ok" };
    },
    now: clock,
  }));
  assert.equal(recovery.code, "ok", "an automatic recovery after a timed-out restart is a different mutation");
  await runDaemonMutation(mutation("restart", {
    run: async () => ({ ok: false, code: "readiness_timeout" }),
    now: clock,
  }));
  now = 30_000;
  const afterWindow = await runDaemonMutation(mutation("restart", {
    run: async () => {
      runs += 1;
      return { ok: true, code: "ok" };
    },
    timeoutWindowMs: 30_000,
    now: clock,
  }));
  assert.equal(afterWindow.code, "ok");
  assert.equal(runs, 2);
});

test("a mutation that throws releases the lane and records the throw, not a timeout", async () => {
  await assert.rejects(
    runDaemonMutation(mutation("start", { run: async () => { throw new Error("boom"); } })),
    /boom/,
  );
  assert.equal(daemonMutationOwnerSnapshot().inFlight, null);
  assert.deepEqual(daemonMutationOwnerSnapshot().lastOutcome, { kind: "start", code: "unexpected-error", settledAt: 0 });
  const next = await runDaemonMutation(mutation("start"));
  assert.equal(next.code, "ok", "the next request runs normally");
});

test("other failures are recorded but never refuse the next request", async () => {
  await runDaemonMutation(mutation("start", { run: async () => ({ ok: false, code: "spawn_failed" }) }));
  let runs = 0;
  await runDaemonMutation(mutation("start", {
    run: async () => {
      runs += 1;
      return { ok: true, code: "ok" };
    },
  }));
  assert.equal(runs, 1);
});

test("a backwards clock jump after a timeout refuses for at most one window, never longer", async () => {
  let now = 100_000;
  const clock = () => now;
  await runDaemonMutation(mutation("start", {
    run: async () => ({ ok: false, code: "readiness_timeout" }),
    now: clock,
  }));
  now = 40_000; // sleep/wake stand-in: wall clock corrected backwards by a minute
  const refused = await runDaemonMutation(mutation("start", { timeoutWindowMs: 30_000, now: clock }));
  assert.equal(refused.code, "duplicate_after_timeout");
  assert.equal(refused.retryAfterMs, 30_000, "the refusal is bounded by the window, not by the size of the jump");
  now = 40_000 + 30_000;
  let runs = 0;
  const admitted = await runDaemonMutation(mutation("start", {
    run: async () => {
      runs += 1;
      return { ok: true, code: "ok" };
    },
    timeoutWindowMs: 30_000,
    now: clock,
  }));
  assert.equal(admitted.code, "ok");
  assert.equal(runs, 1, "one window after the jump, the mutation is admitted again");
});

for (const ready of [true, false]) {
  test(`timeout reconciliation (${ready}) joins a newer in-flight restart`, async () => {
    await runDaemonMutation(mutation("start", {
      run: async () => ({ ok: false, code: "readiness_timeout" }),
    }));
    const probe = Promise.withResolvers<boolean>();
    const pending = runDaemonMutation(mutation("start", { probeReady: () => probe.promise }));
    const restart = Promise.withResolvers<Result>();
    const newer = runDaemonMutation(mutation("restart", { run: () => restart.promise }));
    probe.resolve(ready);
    await Promise.resolve();
    assert.equal(daemonMutationOwnerSnapshot().lastOutcome?.code, "readiness_timeout");
    const result = { ok: false, code: "spawn_failed" };
    restart.resolve(result);
    assert.deepEqual(await pending, result);
    await newer;
  });

  test(`timeout reconciliation (${ready}) rechecks admission after a newer mutation settles`, async () => {
    await runDaemonMutation(mutation("start", {
      run: async () => ({ ok: false, code: "readiness_timeout" }),
    }));
    const probe = Promise.withResolvers<boolean>();
    let runs = 0;
    const pending = runDaemonMutation(mutation("start", {
      probeReady: () => probe.promise,
      run: async () => { runs += 1; return { ok: false, code: "spawn_failed" }; },
    }));
    await runDaemonMutation(mutation("restart"));
    probe.resolve(ready);
    assert.equal((await pending).code, "spawn_failed");
    assert.equal(runs, 1, "admission uses the current outcome, not the old timeout");
    assert.equal(daemonMutationOwnerSnapshot().lastOutcome?.code, "spawn_failed");
  });
}

test("a synchronous throw releases the mutation lane", async () => {
  await assert.rejects(runDaemonMutation(mutation("start", {
    run: () => { throw new Error("sync failure"); },
  })), /sync failure/);
  assert.equal(daemonMutationOwnerSnapshot().inFlight, null);
  assert.equal((await runDaemonMutation(mutation("start"))).code, "ok");
});

test("concurrent timeout reconciliation shares proof without replaying restart", async () => {
  await runDaemonMutation(mutation("restart", {
    run: async () => ({ ok: false, code: "readiness_timeout" }),
  }));
  const probe = Promise.withResolvers<boolean>();
  let probes = 0;
  let runs = 0;
  const input = mutation("restart", {
    probeReady: () => { probes += 1; return probe.promise; },
    run: async () => { runs += 1; return { ok: true, code: "ok" }; },
  });
  const first = runDaemonMutation(input);
  const second = runDaemonMutation(input);
  probe.resolve(true);
  const results = await Promise.all([first, second]);
  assert.deepEqual(results, [input.reconciled(), input.reconciled()]);
  assert.equal(probes, 1);
  assert.equal(runs, 0, "two waiters must not turn a health check into another restart");
});

for (const ready of [true, false]) {
  test(`shared reconciliation (${ready}) preserves each requester's result`, async () => {
    await runDaemonMutation(mutation("start", {
      run: async () => ({ ok: false, code: "readiness_timeout" }),
    }));
    const proof = Promise.withResolvers<boolean>();
    let probes = 0;
    const input = (caller: string) => mutation("start", {
      probeReady: () => { probes += 1; return proof.promise; },
      reconciled: () => ({ ok: true, code: "reconciled", caller }),
      refused: (refusal) => ({ ok: false, caller, ...refusal }),
    });
    const first = runDaemonMutation(input("first"));
    const second = runDaemonMutation(input("second"));
    proof.resolve(ready);
    const results = await Promise.all([first, second]);
    assert.deepEqual(results.map((result) => result.caller), ["first", "second"]);
    assert.equal(probes, 1, "only the health proof is shared");
  });
}

for (const completedAt of [12_000, 31_000]) {
  test(`a negative reconciliation charges time spent probing (${completedAt}ms)`, async () => {
    let now = 0;
    await runDaemonMutation(mutation("start", {
      run: async () => ({ ok: false, code: "readiness_timeout" }), now: () => now,
    }));
    now = 1;
    const proof = Promise.withResolvers<boolean>();
    let runs = 0;
    const pending = runDaemonMutation(mutation("start", {
      probeReady: () => proof.promise,
      run: async () => { runs += 1; return { ok: true, code: "ok" }; },
      now: () => now,
    }));
    await Promise.resolve();
    now = completedAt;
    proof.resolve(false);
    const result = await pending;
    if (completedAt >= 30_000) {
      assert.equal(result.code, "ok");
      assert.equal(runs, 1, "the expired window admits one current mutation");
    } else {
      assert.equal(result.code, "duplicate_after_timeout");
      assert.equal(result.retryAfterMs, 30_000 - completedAt);
      assert.equal(runs, 0);
    }
  });
}

test("mutation code starts synchronously with its real joinable lane already published", async () => {
  const finish = Promise.withResolvers<Result>();
  let observed: ReturnType<typeof daemonMutationOwnerSnapshot>["inFlight"] | undefined;
  const pending = runDaemonMutation(mutation("start", {
    run: () => { observed = daemonMutationOwnerSnapshot().inFlight; return finish.promise; },
  }));
  try {
    assert.deepEqual(observed, { kind: "start", startedAt: 0 });
    const joined = runDaemonMutation(mutation("recovery"));
    finish.resolve({ ok: true, code: "ok" });
    assert.deepEqual(await joined, await pending);
  } finally {
    finish.resolve({ ok: true, code: "ok" });
    await pending;
  }
});

test("the owner snapshot exposes a pending reconciliation and clears it after settlement", async () => {
  await runDaemonMutation(mutation("restart", {
    run: async () => ({ ok: false, code: "readiness_timeout" }),
  }));
  const proof = Promise.withResolvers<boolean>();
  const pending = runDaemonMutation(mutation("restart", { probeReady: () => proof.promise }));
  try {
    assert.deepEqual(daemonMutationOwnerSnapshot().reconciliation, {
      kind: "restart", startedAt: 0,
    });
  } finally {
    proof.resolve(true);
    await pending;
  }
  assert.equal(daemonMutationOwnerSnapshot().reconciliation, null);
});

test("a reentrant mutation joins the actual pending result", async () => {
  const finish = Promise.withResolvers<Result>();
  let joined!: Promise<Result>;
  let nestedRuns = 0;
  const first = runDaemonMutation(mutation("start", {
    run: () => {
      joined = runDaemonMutation(mutation("recovery", {
        run: async () => { nestedRuns += 1; return { ok: false, code: "wrong-run" }; },
      }));
      return finish.promise;
    },
  }));
  assert.ok(joined, "nested admission happens before the outer call returns");
  let settled = false;
  void joined.then(() => { settled = true; });
  await Promise.resolve();
  assert.equal(settled, false, "a placeholder must not settle a reentrant join");
  finish.resolve({ ok: true, code: "actual-result" });
  assert.deepEqual(await joined, await first);
  assert.equal((await joined).code, "actual-result");
  assert.equal(nestedRuns, 0);
});

test("a rejected shared proof clears reconciliation and permits a later probe", async () => {
  await runDaemonMutation(mutation("start", {
    run: async () => ({ ok: false, code: "readiness_timeout" }),
  }));
  const proof = Promise.withResolvers<boolean>();
  const first = runDaemonMutation(mutation("start", { probeReady: () => proof.promise }));
  const second = runDaemonMutation(mutation("start", { probeReady: () => assert.fail("proof must be shared") }));
  proof.reject(new Error("health unavailable"));
  await Promise.all([
    assert.rejects(first, /health unavailable/),
    assert.rejects(second, /health unavailable/),
  ]);
  assert.equal(daemonMutationOwnerSnapshot().reconciliation, null);
  assert.equal((await runDaemonMutation(mutation("start", { probeReady: async () => true }))).code, "reconciled");
});
