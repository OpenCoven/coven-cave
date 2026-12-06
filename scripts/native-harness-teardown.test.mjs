// The runtime activity harnesses' teardown must never turn a passing suite
// into an uncaught crash (#6340). These cases pin the helper's contract with
// injected fs functions, one real-filesystem removal, and a source guard that
// every harness routes its root removal through the helper.
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

import { LATE_WRITE_LISTING_LIMIT, lateWriteRecord, removeFixtureRoot, settleNativeFixtureDaemon } from "./native-harness-teardown.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));

const HARNESSES = [
  "runtime-activity-native-transport.mjs",
  "runtime-activity-effect-recovery.mjs",
  "runtime-activity-client-fixture.mjs",
  "runtime-activity-browser-fixture.mjs",
];

function fsError(code, target) {
  const error = new Error(`${code}: synthetic, rmdir '${target}'`);
  error.code = code;
  error.syscall = "rmdir";
  error.path = target;
  return error;
}

test("a clean removal reports removed and asks rm for its own retry budget", async () => {
  const calls = [];
  const result = await removeFixtureRoot("/synthetic/root", {
    rm: async (target, options) => { calls.push({ target, options }); },
    readdir: async () => { throw new Error("readdir must not run on success"); },
  });
  assert.deepEqual(result, { removed: true });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].target, "/synthetic/root");
  assert.deepEqual(calls[0].options, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

test("a persistent late write names what is under the directory rm could not empty, recursively", async () => {
  const offending = "/synthetic/root/coven/cave";
  let listed = null;
  const result = await removeFixtureRoot("/synthetic/root", {
    rm: async () => { throw fsError("ENOTEMPTY", offending); },
    readdir: async (target, options) => {
      listed = { target, options };
      return ["sessions", "sessions/abc/turns.jsonl", "cave.log"];
    },
  });
  assert.deepEqual(listed, { target: offending, options: { recursive: true } },
    "the listing targets the directory rm could not empty and descends into it");
  assert.equal(result.removed, false);
  assert.equal(result.code, "ENOTEMPTY");
  assert.equal(result.path, offending);
  assert.match(result.message, /ENOTEMPTY/, "the error text, which carries the rmdir path, is kept");
  assert.deepEqual(result.entries, ["cave.log", "sessions", "sessions/abc/turns.jsonl"], "relative paths, sorted");
  assert.equal(result.truncated, false);
  assert.deepEqual(lateWriteRecord(result), {
    code: "ENOTEMPTY", path: offending, message: result.message,
    entries: ["cave.log", "sessions", "sessions/abc/turns.jsonl"], truncated: false,
  });
});

test("a transient writer reads as an empty listing, distinct from an unlistable one", async () => {
  const transient = await removeFixtureRoot("/synthetic/root", {
    rm: async () => { throw fsError("ENOTEMPTY", "/synthetic/root/coven/cave"); },
    readdir: async () => [],
  });
  assert.deepEqual(transient.entries, []);
  const unlistable = await removeFixtureRoot("/synthetic/root", {
    rm: async () => { throw fsError("EPERM", "/synthetic/root/coven"); },
    readdir: async () => { throw fsError("ENOENT", "/synthetic/root/coven"); },
  });
  assert.equal(unlistable.removed, false);
  assert.equal(unlistable.code, "EPERM");
  assert.equal(unlistable.entries, null);
});

test("a runaway writer's listing is capped and marked truncated", async () => {
  const many = Array.from({ length: LATE_WRITE_LISTING_LIMIT + 25 }, (_, index) => `f${String(index).padStart(3, "0")}`);
  const result = await removeFixtureRoot("/synthetic/root", {
    rm: async () => { throw fsError("ENOTEMPTY", "/synthetic/root/coven/cave"); },
    readdir: async () => many,
  });
  assert.equal(result.entries.length, LATE_WRITE_LISTING_LIMIT);
  assert.equal(result.truncated, true);
  assert.equal(result.entries[0], "f000");
});

test("an error without a path or code falls back to the root and UNKNOWN", async () => {
  const result = await removeFixtureRoot("/synthetic/root", {
    rm: async () => { throw new Error("no fields"); },
    readdir: async () => [],
  });
  assert.equal(result.removed, false);
  assert.equal(result.path, "/synthetic/root");
  assert.equal(result.code, "UNKNOWN");
  assert.equal(result.message, "no fields");
});

test("the helper refuses an empty root rather than removing nothing silently", async () => {
  await assert.rejects(() => removeFixtureRoot(""), TypeError);
  await assert.rejects(() => removeFixtureRoot(undefined), TypeError);
});

test("a real nested fixture root is removed with the default fs", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "cave-native-teardown-test-"));
  try {
    const cave = path.join(root, "coven", "cave");
    await mkdir(cave, { recursive: true });
    await writeFile(path.join(cave, "late.log"), "late write\n");
    const result = await removeFixtureRoot(root, { retryDelay: 1 });
    assert.deepEqual(result, { removed: true });
    await assert.rejects(() => stat(root), /ENOENT/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("a real directory is listed recursively when removal is refused", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "cave-native-teardown-list-"));
  try {
    await mkdir(path.join(root, "coven", "cave", "sessions"), { recursive: true });
    await writeFile(path.join(root, "coven", "cave", "sessions", "turns.jsonl"), "{}\n");
    const result = await removeFixtureRoot(root, {
      rm: async () => { throw fsError("ENOTEMPTY", path.join(root, "coven", "cave")); },
    });
    assert.deepEqual(result.entries, ["sessions", path.join("sessions", "turns.jsonl")]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("every runtime activity harness routes its root removal through the helper", async () => {
  for (const name of HARNESSES) {
    const source = await readFile(path.join(here, name), "utf8");
    assert.match(source, /import \{[^}]*\bremoveFixtureRoot\b[^}]*\} from ["']\.\/native-harness-teardown\.mjs["'];/, `${name} imports the helper`);
    assert.match(source, /await removeFixtureRoot\(root\b/, `${name} removes its root through the helper`);
    assert.doesNotMatch(source, /\brm\(\s*root\b/, `${name} no longer calls rm on its root directly`);
    assert.match(source, /teardownLateWrite/, `${name} records a persistent late write in result.json`);
  }
});

const original = { pid: 42, birthToken: "macos:42:100:123" };
const replacement = "macos:42:101:456";
const stopReceipt = { exitCode: 0, timedOut: false, outputComplete: true, cleanupComplete: true, elapsedMs: 12 };

function daemonFixture({ probes = [original.birthToken, null], ...overrides } = {}) {
  let time = 0;
  const calls = [];
  const result = settleNativeFixtureDaemon({
    identity: original, covenHome: "/fixture/coven",
    readStatePid: async () => original.pid,
    readBirthToken: async (pid, budget) => {
      calls.push(["probe", pid, budget]);
      assert.ok(probes.length, "an unexpected identity probe ran");
      const probe = probes.shift();
      if (probe instanceof Error) throw probe;
      if (typeof probe === "function") return probe((advance) => { time += advance; });
      return probe;
    },
    stop: async () => { calls.push(["stop"]); return stopReceipt; },
    receiptPath: "/evidence/daemon-stop.json",
    inspect: async (name) => { calls.push(["inspect", name]); throw fsError("ENOENT", name); },
    now: () => time,
    pause: async (ms) => { time += ms; },
    ...overrides,
  });
  return { result, calls };
}

test("a successful stop waits for the captured daemon and independently checks both paths", async () => {
  const probes = [original.birthToken, ...Array(7).fill(original.birthToken), null];
  const { result, calls } = daemonFixture({ probes });
  const record = await result;
  assert.equal(record.beforeStop.status, "owned");
  assert.equal(record.stop.status, "succeeded");
  assert.equal(record.stop.receiptPath, "/evidence/daemon-stop.json");
  assert.equal(record.stop.elapsedMs, 12);
  assert.deepEqual(record.originalExit, { status: "exited", elapsedMs: 700, observedBirthToken: null });
  assert.equal(record.daemonStopped, true);
  assert.equal(record.noDaemonState, true);
  assert.deepEqual(calls.slice(-2), [["inspect", "/fixture/coven/daemon.json"], ["inspect", "/fixture/coven/coven.sock"]]);
});

test("clean exit and post-stop PID reuse both prove the original daemon exited", async () => {
  for (const [token, status] of [[null, "exited"], [replacement, "pid-reused"]]) {
    const { result, calls } = daemonFixture({ probes: [original.birthToken, token] });
    const record = await result;
    assert.equal(record.originalExit.status, status);
    assert.equal(record.originalExit.observedBirthToken, token);
    assert.equal(record.daemonStopped, true);
    assert.equal(calls.filter(([op]) => op === "stop").length, 1);
  }
});

test("missing identity, PID reuse or changed state PID refuse stop", async () => {
  for (const options of [{ identity: null }, { probes: [replacement] }, { readStatePid: async () => 43 }]) {
    const { result, calls } = daemonFixture(options);
    const record = await result;
    assert.notEqual(record.beforeStop.status, "owned");
    assert.equal(record.stop.status, "not-run");
    assert.equal(record.daemonStopped, false);
    assert.equal(record.noDaemonState, true);
    assert.ok(calls.every(([op]) => op !== "stop"));
  }
});

test("failed, timed-out and incomplete stop receipts cannot pass even with absent state", async () => {
  for (const receipt of [
    { ...stopReceipt, exitCode: 17 },
    { ...stopReceipt, exitCode: 124, timedOut: true, owner: { rootExitCode: -15 } },
    { ...stopReceipt, cleanupComplete: false },
    { ...stopReceipt, outputComplete: false },
  ]) {
    const { result, calls } = daemonFixture({
      probes: [original.birthToken],
      stop: async () => { throw Object.assign(new Error("stop failed"), { receipt }); },
    });
    const record = await result;
    assert.equal(record.stop.status, "failed");
    assert.equal(record.stop.exitCode, receipt.exitCode);
    assert.equal(record.stop.timedOut, receipt.timedOut);
    assert.equal(record.stop.rootSignal, receipt.owner ? 15 : null);
    assert.equal(record.originalExit.status, "not-observed");
    assert.equal(record.daemonStopped, false);
    assert.equal(record.noDaemonState, true);
    assert.equal(calls.filter(([op]) => op === "probe").length, 1);
  }
});

test("the post-stop deadline bounds probes and rejects a late exit or a probe error", async () => {
  const { result, calls } = daemonFixture({
    exitBudgetMs: 150, probes: [original.birthToken, original.birthToken, original.birthToken],
  });
  assert.deepEqual((await result).originalExit, { status: "deadline-exceeded", elapsedMs: 150 });
  assert.deepEqual(calls.filter(([op]) => op === "probe").slice(1).map(([, , budget]) => budget), [150, 50]);
  const late = await daemonFixture({
    exitBudgetMs: 150, probes: [original.birthToken, advance => { advance(151); return null; }],
  }).result;
  assert.equal(late.originalExit.status, "deadline-exceeded");
  assert.equal(late.daemonStopped, false);
  const failed = await daemonFixture({ probes: [original.birthToken, fsError("EIO", "identity")] }).result;
  assert.equal(failed.originalExit.status, "probe-error");
  assert.equal(failed.daemonStopped, false);
});

test("each present or unreadable state path fails its own cleanup predicate", async () => {
  for (const retained of ["daemon.json", "coven.sock"]) {
    for (const status of ["present", "unreadable"]) {
      const record = await daemonFixture({
        inspect: async (name) => {
          if (!name.endsWith(retained)) throw fsError("ENOENT", name);
          if (status === "unreadable") throw fsError("EACCES", name);
        },
      }).result;
      assert.equal(record.daemonStopped, true);
      assert.equal(record.noDaemonState, false);
      assert.equal(record.statePaths[retained].status, status);
      assert.equal(Object.values(record.statePaths).filter(entry => entry.status === "absent").length, 1);
    }
  }
});
