import assert from "node:assert/strict";
import { ChildProcess } from "node:child_process";
import { PassThrough } from "node:stream";
import { test } from "node:test";
import { readFile } from "node:fs/promises";
import { sanitizeAboutDiagnosticText } from "./about-diagnostics.ts";
import { localDaemonTarget } from "./coven-daemon.ts";
import {
  daemonLaunchEnv,
  directDaemonLaunchCommand,
  outsideWindowsJobLaunch,
  parseDaemonLifecycleInspection,
  startLocalDaemon,
  terminateDaemonLaunchTree,
} from "./daemon-start.ts";
import { waitForDaemonReadiness } from "./daemon-readiness.ts";
import type { DaemonServiceManager } from "./daemon-service-manager.ts";
import {
  clearDaemonDiagnosticEventsForTests,
  createDaemonDiagnosticContext,
  listDaemonDiagnosticEvents,
} from "./server/daemon-diagnostics.ts";
import {
  daemonLifecycleOperation,
  resetDaemonLifecycleOwnerForTests,
} from "./server/daemon-lifecycle-owner.ts";

const daemonStart = await readFile(new URL("./daemon-start.ts", import.meta.url), "utf8");
const readinessSource = await readFile(new URL("./daemon-readiness.ts", import.meta.url), "utf8");

assert.match(daemonStart, /waitForDaemonReadiness/);
assert.match(daemonStart, /runnerExitGraceMs: startTimeoutMs/, "the daemonizing CLI launcher gets the complete health deadline");
assert.match(daemonStart, /path: "\/api\/v1\/health"/);
assert.match(daemonStart, /detached: platform !== "win32"/, "POSIX launch owns a process group");
assert.match(daemonStart, /windowsHide: true/, "daemon launch suppresses Windows console allocation");
assert.doesNotMatch(daemonStart, /shell: launch\.unresolvedWindowsShim/, "unresolved Windows shims never fall back to cmd.exe");
assert.match(daemonStart, /taskkill/, "Windows timeout cleanup owns the shell process tree");
assert.match(daemonStart, /const cleanup = await terminateLaunchTree\(child\)/, "timeout cleanup is executed, not merely declared");
assert.match(readinessSource, /A final probe closes the race/);
assert.match(daemonStart, /runnerFailed: \(\) => spawnError !== null/, "a spawn error ends readiness; nothing was handed off to wait for");
assert.match(daemonStart, /sanitizeAboutDiagnosticText/, "daemon-start responses reuse the value-safe diagnostics sanitizer");
assert.match(daemonStart, /sanitizeDaemonStartDiagnostic\(stdout\)/, "launcher stdout is redacted before it reaches a client");
assert.match(daemonStart, /sanitizeDaemonStartDiagnostic\(stderr\)/, "launcher stderr is redacted before it reaches a client");
assert.match(daemonStart, /assessDaemonStartupCompatibility/, "readiness must validate runtime coherence, not only socket reachability");
assert.match(daemonStart, /code: "runtime_incompatible"/, "a stale or incompatible runtime has a stable actionable outcome");
assert.match(daemonStart, /RuntimeStartupCoordinator/, "duplicate launches and repeated failures share one bounded startup lane");
assert.match(daemonStart, /code: "address_in_use"/, "an address someone else holds has its own actionable outcome");
assert.match(daemonStart, /inspectDaemonAddress/, "occupancy is proven by connecting, not inferred from a failed health probe");
assert.match(daemonStart, /daemonStartCoordinator\.run/, "production starts enter the shared coordinator");
assert.match(
  daemonStart,
  /beginDaemonLifecycleOperation\(\s*\n\s*options\.automatic \? "recovery" : options\.restart \? "restart" : "start",/,
  "every start records itself as the one lifecycle mutation in flight (#6298)",
);
assert.match(daemonStart, /lifecycleOperation\.end\(\)/, "the in-flight record is released when the start settles");
assert.match(
  daemonStart,
  /const result = runDaemonMutation<DaemonStartResult>\(\{\s*\n\s*kind,/,
  "production starts, recoveries and restarts are admitted by the one mutation owner (#6298 slice 2)",
);
assert.doesNotMatch(daemonStart, /activeDaemonStart/, "the ad-hoc shared-operation latch is gone; the owner joins or refuses");
assert.match(daemonStart, /\| "mutation_in_flight"\s*\n\s*\| "duplicate_after_timeout";/, "the owner's refusals are named start outcomes");
assert.match(daemonStart, /refusal\.code === "mutation_in_flight"/, "a restart during another mutation is refused by name");
assert.match(daemonStart, /probeReady: \(\) => localDaemonReadyNow\(diagnostics\)/, "a timed-out mutation is reconciled through health, never replayed");
assert.match(
  daemonStart,
  /lifecycle\?\.phase\("stopping"\);\s*\n\s*try \{\s*\n\s*await stopDaemon\(\)\.catch\(\(\) => undefined\);\s*\n\s*\} finally \{\s*\n\s*lifecycle\?\.phase\(null\);/,
  "the restart hand-back marks the stopping phase only while the displaced daemon is being stopped",
);
assert.match(
  daemonStart,
  /findService: async \(\) => null,\s*\n\s*\.\.\.options,/,
  "a test that does not model a service manager never consults (or kicks) the real launchd job",
);

test("local daemon targets keep their socket path and resolution provenance aligned", () => {
  const previousSocket = process.env.COVEN_SOCKET;
  const previousHome = process.env.COVEN_HOME;
  const expectedSocket = process.platform === "win32"
    ? String.raw`\\.\pipe\coven-daemon-target-test.sock`
    : "/tmp/coven-daemon-target-test.sock";
  const expectedHome = process.platform === "win32"
    ? String.raw`C:\Users\Cave\.coven`
    : "/tmp/coven-daemon-target-test-home";

  process.env.COVEN_SOCKET = expectedSocket;
  process.env.COVEN_HOME = expectedHome;
  try {
    const target = localDaemonTarget();
    assert.equal(target.mode, "local");
    assert.equal(target.label, "Local daemon");
    assert.deepEqual(target.socketResolution, {
      socketPath: expectedSocket,
      source: "coven-socket-env",
      availability: "available",
    });
    assert.equal(target.socketPath, target.socketResolution.socketPath);
  } finally {
    if (previousSocket === undefined) delete process.env.COVEN_SOCKET;
    else process.env.COVEN_SOCKET = previousSocket;
    if (previousHome === undefined) delete process.env.COVEN_HOME;
    else process.env.COVEN_HOME = previousHome;
  }
});

for (const [payload, expected] of [
  [{ status: "running", ok: true }, { status: "running" }],
  [{ status: "stopped", ok: false }, { status: "stopped" }],
  [{ status: "stale", ok: false, pid: 42 }, { status: "stale" }],
  [{ status: "future" }, { status: "unknown" }],
  [null, { status: "unknown" }],
]) {
  assert.deepEqual(parseDaemonLifecycleInspection(payload), expected);
}

function fakeChild(pid = 4321) {
  const child = Object.assign(new ChildProcess(), {
    pid,
    exitCode: null,
    signalCode: null,
    stdout: new PassThrough(),
    stderr: new PassThrough(),
    kill: () => true,
  });
  return child;
}

{
  const safe = sanitizeAboutDiagnosticText(
    "failed at C:\\Users\\Example Person\\.npmrc token=ghp_1234567890abcdefghijklmnopqrstuv",
  );
  assert.doesNotMatch(safe, /Example Person|npmrc|ghp_/, "daemon start diagnostics redact local paths and credentials");
  assert.match(safe, /\[local path omitted\]|\[redacted\]/, "redaction remains apparent to the user");
}

test("a launcher that failed to spawn ends readiness after one final probe, not after the deadline", async () => {
  let probes = 0;
  const result = await waitForDaemonReadiness({
    probe: async () => { probes += 1; return { ok: false }; },
    timeoutMs: 8_000,
    pollMs: 250,
    runnerExitGraceMs: 8_000,
    runnerExited: () => true,
    runnerFailed: () => true,
    now: () => 0,
    sleep: async () => assert.fail("nothing was handed off; there is nothing to wait for"),
  });
  assert.deepEqual(result, { ready: false, attempts: 2, elapsedMs: 0, runnerExited: true });
  assert.equal(probes, 2);
});

for (const [name, code, expectedMessage] of [
  ["missing", "ENOENT", /Coven CLI|coven/i],
  ["corrupt or non-executable", "EACCES", /EACCES|permission/i],
] as const) {
  test(`a ${name} binary is a named spawn failure that does not wait out the readiness deadline`, async () => {
    const child = fakeChild();
    const result = await startLocalDaemon({
      startTimeoutMs: 5_000,
      probe: async () => ({ ok: false }),
      inspectLifecycle: async () => ({ status: "stopped" }),
      inspectAddress: async () => "free",
      launchCommand: () => ({ command: "coven", args: ["daemon", "start"] }),
      spawnEnvironment: () => ({ NODE_ENV: "test" }),
      spawnImpl: () => {
        queueMicrotask(() => {
          child.emit("error", Object.assign(new Error(`spawn coven ${code}`), { code }));
          child.emit("close", null);
        });
        return child;
      },
    });
    assert.equal(result.ok, false);
    assert.equal(result.code, "spawn_failed");
    assert.match(result.error, expectedMessage);
    assert.equal(result.readinessAttempts, 2, "one probe, then the final probe");
  });
}

test("a foreground launcher is successful as soon as health becomes ready", async () => {
  let now = 0;
  let probes = 0;
  const result = await waitForDaemonReadiness({
    probe: async () => ({ ok: ++probes === 3 }),
    timeoutMs: 1000,
    pollMs: 100,
    runnerExited: () => false,
    now: () => now,
    sleep: async (ms) => { now += ms; },
  });
  assert.deepEqual(result, { ready: true, attempts: 3, elapsedMs: 200, runnerExited: false });
});

test("daemon startup propagates one correlation into the CLI child and lifecycle events", async () => {
  clearDaemonDiagnosticEventsForTests();
  const diagnostics = createDaemonDiagnosticContext({
    correlationId: "55555555-5555-4555-8555-555555555555",
    generation: 4,
  });
  let spawnEnv: NodeJS.ProcessEnv | undefined;
  const result = await startLocalDaemon({
    restart: true,
    diagnostics,
    startTimeoutMs: 50,
    readinessPollMs: 1,
    probe: async () => ({ ok: true }),
    spawnImpl: (_command, _args, options) => {
      spawnEnv = options.env;
      return fakeChild();
    },
  });

  assert.equal(result.ok, true);
  assert.equal(spawnEnv?.COVEN_CAVE_CORRELATION_ID, diagnostics.correlationId);
  assert.equal(spawnEnv?.COVEN_CAVE_DIAGNOSTIC_GENERATION, "4");
  assert.equal(spawnEnv?.COVEN_CAVE_DIAGNOSTIC_OPERATION, "daemon-start");
  const events = listDaemonDiagnosticEvents();
  assert.deepEqual(
    events.map(({ correlationId, generation, operation, phase, outcome }) => ({
      correlationId,
      generation,
      operation,
      phase,
      outcome,
    })),
    [
      {
        correlationId: "55555555-5555-4555-8555-555555555555",
        generation: 4,
        operation: "daemon-start",
        phase: "startup",
        outcome: "started",
      },
      {
        correlationId: "55555555-5555-4555-8555-555555555555",
        generation: 4,
        operation: "daemon-start",
        phase: "startup",
        outcome: "succeeded",
      },
    ],
  );
});

test("the deadline performs one final health probe before reporting timeout", async () => {
  let now = 0;
  let probes = 0;
  const result = await waitForDaemonReadiness({
    probe: async () => ({ ok: ++probes === 3 }),
    timeoutMs: 100,
    pollMs: 100,
    runnerExited: () => false,
    now: () => now,
    sleep: async (ms) => { now += ms; },
  });
  assert.deepEqual(result, { ready: true, attempts: 3, elapsedMs: 100, runnerExited: false });
});

test("an exited launcher reports not-ready only after its final probe", async () => {
  let probes = 0;
  const result = await waitForDaemonReadiness({
    probe: async () => ({ ok: ++probes === 2 }),
    timeoutMs: 1000,
    pollMs: 100,
    runnerExited: () => true,
    now: () => 0,
    sleep: async () => assert.fail("an exited launcher should not sleep"),
  });
  assert.deepEqual(result, { ready: true, attempts: 2, elapsedMs: 0, runnerExited: true });
});

test("an exited launcher keeps probing through a bounded supervisor grace", async () => {
  let now = 0;
  let probes = 0;
  const result = await waitForDaemonReadiness({
    probe: async () => ({ ok: ++probes === 3 }),
    timeoutMs: 1000,
    pollMs: 100,
    runnerExitGraceMs: 200,
    runnerExited: () => true,
    now: () => now,
    sleep: async (ms) => { now += ms; },
  });
  assert.deepEqual(result, { ready: true, attempts: 3, elapsedMs: 200, runnerExited: true });
});

for (const lifecycle of ["stale", "unknown"] as const) {
  test(`automatic recovery defers without spawning when lifecycle is ${lifecycle}`, async () => {
    let spawnCalls = 0;
    const result = await startLocalDaemon({
      automatic: true,
      probe: async () => ({ ok: false }),
      inspectLifecycle: async () => ({ status: lifecycle }),
      spawnImpl: () => {
        spawnCalls += 1;
        return fakeChild();
      },
    });

    assert.equal(spawnCalls, 0, "a live or unconfirmed owner must never get a competing daemon");
    assert.equal(result.ok, false);
    assert.equal(result.code, "owner_unreachable");
    assert.equal(result.status, 409);
    assert.equal(result.launchMode, "none");
  });
}

test("an automatic request cannot use restart to skip the lifecycle preflight", async () => {
  let spawnCalls = 0;
  const result = await startLocalDaemon({
    automatic: true,
    restart: true,
    probe: async () => ({ ok: false }),
    inspectLifecycle: async () => ({ status: "stale" }),
    spawnImpl: () => {
      spawnCalls += 1;
      return fakeChild();
    },
  });

  assert.equal(spawnCalls, 0, "restart must not let an automatic request bypass the fail-closed preflight");
  assert.equal(result.ok, false);
  assert.equal(result.code, "owner_unreachable");
});

test("a start is visible as the in-flight lifecycle operation until it settles", async () => {
  resetDaemonLifecycleOwnerForTests();
  const seen: (string | null)[] = [];
  try {
    for (const [automatic, restart, kind] of [[false, false, "start"], [true, false, "recovery"], [false, true, "restart"]] as const) {
      let probes = 0;
      const result = await startLocalDaemon({
        automatic,
        restart,
        probe: async () => {
          seen.push(daemonLifecycleOperation()?.kind ?? null);
          return { ok: ++probes >= 2 };
        },
        inspectLifecycle: async () => ({ status: "stopped" }),
        inspectAddress: async () => "free",
        spawnImpl: () => fakeChild(),
      });
      assert.equal(result.ok, true);
      assert.ok(seen.includes(kind), `${kind} was recorded while its probe ran`);
      assert.equal(daemonLifecycleOperation(), null, `${kind} released its record when it settled`);
      seen.length = 0;
    }
  } finally {
    resetDaemonLifecycleOwnerForTests();
  }
});

test("automatic recovery still starts after lifecycle proves stopped", async () => {
  const child = fakeChild();
  let spawnCalls = 0;
  let probes = 0;
  const result = await startLocalDaemon({
    automatic: true,
    probe: async () => ({ ok: ++probes >= 2 }),
    inspectLifecycle: async () => ({ status: "stopped" }),
    // Declared, not defaulted: the real probe would connect to this machine's
    // own daemon socket and refuse, making the result depend on whether the
    // developer running the suite happens to have a daemon up.
    inspectAddress: async () => "free",
    spawnImpl: () => {
      spawnCalls += 1;
      return child;
    },
  });

  assert.equal(spawnCalls, 1);
  assert.equal(result.ok, true);
});

test("daemon command resolution launches a proven shim target directly", () => {
  assert.deepEqual(
    directDaemonLaunchCommand({ command: process.execPath, fixedArgs: ["C:\\tools\\coven.js"] }),
    {
      command: process.execPath,
      args: ["C:\\tools\\coven.js", "daemon", "start"],
      shell: false,
    },
  );
  assert.throws(
    () => directDaemonLaunchCommand({
      command: "C:\\Users\\example\\AppData\\Roaming\\npm\\coven.cmd",
      fixedArgs: [],
      unresolvedWindowsShim: true,
    }),
    /could not safely resolve the Coven Windows command shim/i,
  );
});

test("Windows daemon launch is hidden, shell-free, and signals the native wrapper", async () => {
  const child = fakeChild();
  let seen: { command: string; args: string[]; options: Record<string, unknown> } | undefined;
  const result = await startLocalDaemon({
    restart: true,
    probe: async () => ({ ok: true }),
    platform: "win32",
    launchCommand: () => ({ command: process.execPath, args: ["coven.js", "daemon", "start"], shell: false }),
    spawnEnvironment: () => ({ NODE_ENV: "test", PATH: "C:\\Windows\\System32" }),
    spawnImpl: (command, args, options) => {
      seen = { command, args, options: options as Record<string, unknown> };
      return child;
    },
  });

  assert.equal(result.ok, true);
  assert.equal(result.launchMode, "direct");
  assert.equal(seen?.options.windowsHide, true);
  assert.equal(seen?.options.shell, false);
  assert.equal(seen?.options.detached, false);
  assert.equal(
    (seen?.options.env as NodeJS.ProcessEnv).COVEN_WINDOWS_HIDE_NATIVE_WINDOW,
    "1",
  );
});

test("the Windows app starts Coven outside the job that ends with Cave (#7281)", () => {
  const launch = { command: "C:\\Coven\\coven.exe", args: ["daemon", "start"] };
  const env: NodeJS.ProcessEnv = { NODE_ENV: "test", COVEN_CAVE_OUTSIDE_JOB_LAUNCHER: "C:\\Cave\\app.exe" };
  const wrapped = outsideWindowsJobLaunch(launch, env, () => true);
  assert.equal(wrapped.command, "C:\\Cave\\app.exe");
  assert.deepEqual(wrapped.args, ["--coven-cave-internal-outside-job-v1", "C:\\Coven\\coven.exe", "daemon", "start"]);
  assert.ok(wrapped.cwd, "the service must not hold Cave's own folder open");

  assert.equal(outsideWindowsJobLaunch(launch, { NODE_ENV: "test" }, () => true), launch, "a server run without the app launches directly");
  assert.equal(outsideWindowsJobLaunch(launch, env, (file) => file !== launch.command), launch, "a missing Coven keeps its own error");
  assert.equal(outsideWindowsJobLaunch(launch, env, (file) => file === launch.command), launch, "a missing launcher never blocks the start");
  const bare = { command: "coven", args: ["daemon", "start"] };
  assert.equal(outsideWindowsJobLaunch(bare, env, () => true), bare);
  assert.equal("COVEN_CAVE_OUTSIDE_JOB_LAUNCHER" in daemonLaunchEnv(env), false);
});

test("the Windows launcher marker matches the native host", async () => {
  const native = await readFile(new URL("../../src-tauri/src/windows_process_job.rs", import.meta.url), "utf8");
  for (const value of ["--coven-cave-internal-outside-job-v1", "COVEN_CAVE_OUTSIDE_JOB_LAUNCHER"]) {
    assert.ok(native.includes(`"${value}"`) && daemonStart.includes(`"${value}"`), value);
  }
});

test("an injected shell fallback is refused before spawn", async () => {
  let spawnCalls = 0;
  const result = await startLocalDaemon({
    restart: true,
    probe: async () => ({ ok: false }),
    platform: "win32",
    launchCommand: () => ({ command: "coven.cmd", args: ["daemon", "start"], shell: true }),
    spawnImpl: () => {
      spawnCalls += 1;
      return fakeChild();
    },
  });
  assert.equal(spawnCalls, 0);
  assert.equal(result.ok, false);
  assert.equal(result.code, "spawn_failed");
  assert.equal(result.launchMode, "direct");
  assert.match(result.error, /could not safely resolve the Coven Windows command shim/i);
});

test("a readiness timeout terminates the Windows launch tree", async () => {
  const child = fakeChild();
  let cleanupCalls = 0;
  const result = await startLocalDaemon({
    restart: true,
    startTimeoutMs: 0,
    probe: async () => ({ ok: false }),
    spawnImpl: () => child,
    terminateLaunchTree: async (launched) => {
      cleanupCalls += 1;
      assert.equal(launched, child, "the exact spawned launcher is cleaned up");
      return { attempted: true, completed: true, mode: "windows-tree" };
    },
    platform: "win32",
  });
  assert.equal(cleanupCalls, 1);
  assert.deepEqual(result, {
    ok: false,
    code: "readiness_timeout",
    error: "daemon readiness timed out",
    stdout: "",
    stderr: "",
    status: 504,
    readinessAttempts: 3,
    elapsedMs: result.elapsedMs,
    launchMode: "direct",
    cleanup: { attempted: true, completed: true, mode: "windows-tree" },
  });
});

test("cleanup's own child close remains a readiness timeout", async () => {
  const child = fakeChild();
  const result = await startLocalDaemon({
    restart: true,
    startTimeoutMs: 0,
    probe: async () => ({ ok: false }),
    spawnImpl: () => child,
    terminateLaunchTree: async () => {
      child.emit("close", null);
      return { attempted: true, completed: true, mode: "windows-tree" };
    },
    platform: "win32",
  });
  assert.equal(result.ok, false);
  assert.equal(result.code, "readiness_timeout");
  assert.equal(result.status, 504);
  assert.deepEqual(result.cleanup, { attempted: true, completed: true, mode: "windows-tree" });
});

test("the pre-cleanup health probe preserves a daemon that becomes healthy at the deadline", async () => {
  const child = fakeChild();
  let probes = 0;
  let cleanupCalls = 0;
  const result = await startLocalDaemon({
    restart: true,
    startTimeoutMs: 0,
    probe: async () => ({ ok: ++probes === 3 }),
    spawnImpl: () => child,
    terminateLaunchTree: async () => {
      cleanupCalls += 1;
      return { attempted: true, completed: true, mode: "windows-tree" };
    },
    platform: "win32",
  });
  assert.equal(cleanupCalls, 0, "a final healthy probe must never be cleaned up");
  assert.equal(result.ok, true);
  assert.equal(result.readinessAttempts, 3);
});

test("an exited but unhealthy launcher is cleaned up before it is reported", async () => {
  const child = fakeChild();
  let cleanupCalls = 0;
  const result = await startLocalDaemon({
    restart: true,
    startTimeoutMs: 1,
    probe: async () => ({ ok: false }),
    spawnImpl: () => {
      queueMicrotask(() => child.emit("close", 1));
      return child;
    },
    terminateLaunchTree: async () => {
      cleanupCalls += 1;
      return { attempted: true, completed: true, mode: "windows-tree" };
    },
    platform: "win32",
  });
  assert.equal(cleanupCalls, 1);
  assert.equal(result.ok, false);
  assert.equal(result.code, "runner_exited");
  assert.deepEqual(result.cleanup, { attempted: true, completed: true, mode: "windows-tree" });
});

for (const [reason, code] of [
  ["mobile gateway initialization failed; check mobile/gateway.json, its permissions and local address/port availability", "mobile_gateway_failed"],
  ["invalid mobile gateway configuration; check mobile/gateway.json", "mobile_gateway_configuration"],
] as const) {
  test(`an exited launcher reports ${code} for its mobile gateway failure`, async () => {
    const child = fakeChild();
    const result = await startLocalDaemon({
      restart: true,
      startTimeoutMs: 1,
      probe: async () => ({ ok: false }),
      spawnImpl: () => {
        queueMicrotask(() => {
          child.stderr.write(`Error: ${reason}: address already in use at /private/example\n`);
          child.emit("close", 1);
        });
        return child;
      },
      terminateLaunchTree: async () => ({ attempted: true, completed: true, mode: "process-group" }),
    });
    assert.equal(result.ok, false);
    assert.equal(result.code, code);
    assert.equal(result.exitCode, 1);
    assert.doesNotMatch(result.error, /\/private\/example/);
    assert.equal(result.cleanup?.completed, true);
  });
}

test("an occupied-address launcher failure is named, not reported as a bare early exit", async () => {
  const child = fakeChild();
  let cleanupCalls = 0;
  const result = await startLocalDaemon({
    restart: true,
    startTimeoutMs: 1,
    probe: async () => ({ ok: false }),
    spawnImpl: () => {
      queueMicrotask(() => {
        child.stderr.write("listen EADDRINUSE: address already in use");
        child.emit("close", 1);
      });
      return child;
    },
    terminateLaunchTree: async () => {
      cleanupCalls += 1;
      return { attempted: true, completed: true, mode: "windows-tree" };
    },
    platform: "win32",
  });

  assert.equal(cleanupCalls, 1);
  assert.equal(result.ok, false);
  assert.equal(result.code, "address_in_use", "the launcher's own bind failure outranks the exit it caused");
  assert.equal(result.status, 409);
  assert.match(result.error, /already using the local Coven daemon address/i);
  assert.match(result.error, /then try again/i, "the diagnostic carries one next step");
  assert.match(result.stderr, /EADDRINUSE|address already in use/, "the raw launcher output stays diagnosable");
  assert.deepEqual(result.cleanup, { attempted: true, completed: true, mode: "windows-tree" });
});

test("an already-bound address is refused by name instead of spawning a doomed launcher", async () => {
  let spawnCalls = 0;
  const result = await startLocalDaemon({
    probe: async () => ({ ok: false }),
    inspectAddress: async () => "occupied",
    spawnImpl: () => {
      spawnCalls += 1;
      return fakeChild();
    },
  });

  assert.equal(spawnCalls, 0, "a launcher that cannot win its own bind must never be started");
  assert.equal(result.ok, false);
  assert.equal(result.code, "address_in_use");
  assert.equal(result.status, 409);
  assert.equal(result.launchMode, "none");
  assert.match(result.error, /already using the local Coven daemon address/i);
  assert.doesNotMatch(result.error, /[\\/]/, "the diagnostic never carries a socket path across the API boundary");
});

for (const occupancy of ["free", "unknown"] as const) {
  test(`a ${occupancy} address still launches`, async () => {
    let spawnCalls = 0;
    let probes = 0;
    const child = fakeChild();
    const result = await startLocalDaemon({
      probe: async () => ({ ok: ++probes >= 2 }),
      inspectAddress: async () => occupancy,
      spawnImpl: () => {
        spawnCalls += 1;
        return child;
      },
    });

    assert.equal(spawnCalls, 1, "only proven occupancy refuses; an unreadable address must not strand a start");
    assert.equal(result.ok, true);
  });
}

test("restart never consults occupancy, because the occupant is what it replaces", async () => {
  let inspections = 0;
  let probes = 0;
  const child = fakeChild();
  const result = await startLocalDaemon({
    restart: true,
    probe: async () => ({ ok: ++probes >= 2 }),
    inspectAddress: async () => {
      inspections += 1;
      return "occupied";
    },
    spawnImpl: () => child,
  });

  assert.equal(inspections, 0, "a restart that refused its own daemon's address could never restart anything");
  assert.equal(result.ok, true);
});

test("automatic recovery checks lifecycle ownership before it checks the address", async () => {
  const order: string[] = [];
  let spawnCalls = 0;
  const result = await startLocalDaemon({
    automatic: true,
    probe: async () => ({ ok: false }),
    inspectLifecycle: async () => {
      order.push("lifecycle");
      return { status: "stopped" };
    },
    inspectAddress: async () => {
      order.push("address");
      return "occupied";
    },
    spawnImpl: () => {
      spawnCalls += 1;
      return fakeChild();
    },
  });

  assert.deepEqual(order, ["lifecycle", "address"], "a live owner is the more specific answer and reports first");
  assert.equal(spawnCalls, 0);
  assert.equal(result.ok, false);
  assert.equal(result.code, "address_in_use");
});

test("a daemon runtime on an independent release line is adopted after launch", async () => {
  const child = fakeChild();
  let cleanupCalls = 0;
  const result = await startLocalDaemon({
    restart: true,
    startTimeoutMs: 0,
    readHealthDocument: async () => ({
      ok: true,
      apiVersion: "coven.daemon.v1",
      covenVersion: "0.0.0",
    }),
    spawnImpl: () => child,
    terminateLaunchTree: async () => {
      cleanupCalls += 1;
      return { attempted: true, completed: true, mode: "process-group" };
    },
    platform: "linux",
  });

  assert.equal(cleanupCalls, 0);
  assert.equal(result.ok, true);
});

test("Windows cleanup delegates the complete owned tree to taskkill", async () => {
  const child = fakeChild(5199);
  let taskkillPid = null;
  const result = await terminateDaemonLaunchTree(child, {
    platform: "win32",
    terminateWindowsTree: async (pid) => {
      taskkillPid = pid;
      return true;
    },
  });
  assert.equal(taskkillPid, 5199);
  assert.deepEqual(result, { attempted: true, completed: true, mode: "windows-tree" });
});

test("POSIX cleanup escalates an owned process group when the launcher does not exit", async () => {
  const child = fakeChild(5200);
  const signals: [number, NodeJS.Signals][] = [];
  const result = await terminateDaemonLaunchTree(child, {
    platform: "linux",
    killProcessGroup: (pid, signal) => signals.push([pid, signal]),
    waitForExit: async () => true,
    processGroupAlive: () => true,
    waitForProcessGroupExit: async () => true,
  });
  assert.deepEqual(signals, [[5200, "SIGTERM"], [5200, "SIGKILL"]]);
  assert.deepEqual(result, { attempted: true, completed: true, mode: "process-group" });
});

console.log("daemon-start.test.ts: ok");


// ── An OS service owns the daemon (#5730) ─────────────────────────────────────
// A Cave-launched daemon that wins the serve lock leaves the launchd job
// crash-looping, and its harness sessions could not sign in. With a service
// installed, Cave hands every start and restart to it and never spawns.

const SERVICE: DaemonServiceManager = { kind: "launchd", label: "com.opencoven.coven-daemon", target: "gui/501/com.opencoven.coven-daemon" };

type StartOptions = NonNullable<Parameters<typeof startLocalDaemon>[0]>;

function serviceHarness({ running = true, kick = { code: 0, stdout: "", stderr: "" }, readyAfter = 2 } = {}) {
  const calls = { spawn: 0, kick: [] as { label: string; restart: boolean }[], stop: 0 };
  let probes = 0;
  const options: StartOptions = {
    findService: async () => SERVICE,
    serviceRunning: async () => running,
    kickstartService: async (service, options) => {
      calls.kick.push({ label: service.label, restart: options.restart });
      return kick;
    },
    stopDaemon: async () => { calls.stop += 1; },
    probe: async () => ({ ok: readyAfter > 0 && ++probes >= readyAfter }),
    inspectLifecycle: async () => ({ status: "stopped" }),
    inspectAddress: async () => "free",
    startTimeoutMs: 40,
    readinessPollMs: 1,
    spawnImpl: () => {
      calls.spawn += 1;
      return fakeChild();
    },
  };
  return { calls, options };
}

test("automatic recovery with a launchd service kicks the service and never spawns a daemon of its own", async () => {
  const { calls, options } = serviceHarness();
  const result = await startLocalDaemon({ automatic: true, ...options });
  assert.equal(calls.spawn, 0, "Cave must not race the service for the serve lock");
  assert.deepEqual(calls.kick, [{ label: SERVICE.label, restart: false }]);
  assert.equal(calls.stop, 0);
  assert.equal(result.ok, true);
  assert.equal(result.launchMode, "service");
});

test("a manual start with a launchd service also goes through the service", async () => {
  const { calls, options } = serviceHarness();
  const result = await startLocalDaemon({ ...options });
  assert.equal(calls.spawn, 0);
  assert.deepEqual(calls.kick, [{ label: SERVICE.label, restart: false }]);
  assert.equal(result.launchMode, "service");
});

test("restart hands a displaced daemon back: stop it, then kickstart -k the service", async () => {
  const { calls, options } = serviceHarness({ running: false });
  const result = await startLocalDaemon({ restart: true, ...options });
  assert.equal(calls.stop, 1, "the daemon holding the lock outside the service is stopped first");
  assert.deepEqual(calls.kick, [{ label: SERVICE.label, restart: true }]);
  assert.equal(calls.spawn, 0);
  assert.equal(result.ok, true);
});

test("the restart hand-back projects stopping while the displaced daemon stops, then recovering", async () => {
  resetDaemonLifecycleOwnerForTests();
  const seen: ReturnType<typeof daemonLifecycleOperation>[] = [];
  const { options } = serviceHarness({ running: false });
  options.stopDaemon = async () => { seen.push(daemonLifecycleOperation()); };
  options.kickstartService = async () => {
    seen.push(daemonLifecycleOperation());
    return { code: 0, stdout: "", stderr: "" };
  };
  try {
    const result = await startLocalDaemon({ restart: true, ...options });
    assert.equal(result.ok, true);
    assert.equal(seen.length, 2);
    const [stopping, kicking] = seen;
    assert.ok(stopping && kicking);
    assert.equal(stopping.kind, "restart");
    assert.equal(stopping.phase, "stopping", "the stop window is visible as stopping");
    assert.equal(kicking.kind, "restart");
    assert.equal(kicking.phase, undefined, "the kick runs after the stopping phase clears");
    assert.equal(daemonLifecycleOperation(), null);
  } finally {
    resetDaemonLifecycleOwnerForTests();
  }
});

test("restart of a healthy service only restarts the service", async () => {
  const { calls, options } = serviceHarness({ running: true });
  await startLocalDaemon({ restart: true, ...options });
  assert.equal(calls.stop, 0, "the service's own instance is restarted by launchd, not stopped behind its back");
  assert.deepEqual(calls.kick, [{ label: SERVICE.label, restart: true }]);
});

test("a refused kickstart is reported by name, and Cave still does not spawn", async () => {
  const { calls, options } = serviceHarness({ kick: { code: 113, stdout: "", stderr: "Could not find service" } });
  const result = await startLocalDaemon({ automatic: true, ...options });
  assert.equal(calls.spawn, 0);
  assert.equal(result.ok, false);
  assert.equal(result.code, "spawn_failed");
  assert.equal(result.launchMode, "service");
  assert.match(result.error, /com\.opencoven\.coven-daemon/);
  assert.match(result.error, /Could not find service/);
});

test("a service that never becomes healthy times out by name instead of falling back to a spawn", async () => {
  const { calls, options } = serviceHarness({ readyAfter: 0 });
  const result = await startLocalDaemon({ automatic: true, ...options });
  assert.equal(calls.spawn, 0);
  assert.equal(result.ok, false);
  assert.equal(result.code, "readiness_timeout");
  assert.equal(result.status, 504);
  assert.match(result.error, /launchctl print gui\/501\/com\.opencoven\.coven-daemon/);
});

test("a healthy daemon serving while its service is not running is reported as a conflict", async () => {
  const conflicted = serviceHarness({ running: false, readyAfter: 1 });
  const result = await startLocalDaemon({ ...conflicted.options });
  assert.equal(result.ok, true);
  assert.equal(result.alreadyRunning, true);
  assert.deepEqual(result.serviceConflict, { label: SERVICE.label });
  assert.equal(conflicted.calls.kick.length, 0, "detection never restarts anything by itself");

  const owned = serviceHarness({ running: true, readyAfter: 1 });
  const ownedResult = await startLocalDaemon({ ...owned.options });
  assert.equal(ownedResult.ok, true);
  assert.equal(ownedResult.alreadyRunning, true);
  assert.equal(ownedResult.serviceConflict, undefined, "the service's own daemon is not a conflict");

  const unmanaged = await startLocalDaemon({ probe: async () => ({ ok: true }), findService: async () => null });
  assert.equal(unmanaged.ok, true);
  assert.equal(unmanaged.alreadyRunning, true);
  assert.equal(unmanaged.serviceConflict, undefined);
});

test("without a service, Cave still launches its own daemon (unchanged)", async () => {
  const { calls, options } = serviceHarness();
  const result = await startLocalDaemon({ ...options, findService: async () => null });
  assert.equal(calls.spawn, 1);
  assert.equal(calls.kick.length, 0);
  assert.equal(result.launchMode, "direct");
});

test("a daemon Cave launches does not inherit the Next server's runtime settings", async () => {
  let spawnEnv: NodeJS.ProcessEnv | undefined;
  await startLocalDaemon({
    restart: true,
    startTimeoutMs: 20,
    readinessPollMs: 1,
    probe: async () => ({ ok: true }),
    findService: async () => null,
    spawnEnvironment: () => ({
      PATH: "/usr/bin:/bin",
      HOME: "/Users/me",
      COVEN_HOME: "/Users/me/.coven",
      PORT: "3020",
      HOSTNAME: "127.0.0.1",
      NODE_ENV: "production",
      TURBOPACK: "1",
      NEXT_DEPLOYMENT_ID: "dpl_123",
      __NEXT_PRIVATE_ORIGIN: "http://127.0.0.1:3020",
      npm_lifecycle_event: "start",
      npm_package_name: "coven-cave",
      INIT_CWD: "/Applications/CovenCave.app",
    }),
    spawnImpl: (_command, _args, options) => {
      spawnEnv = options.env;
      return fakeChild();
    },
  });
  assert.ok(spawnEnv);
  for (const key of ["PORT", "HOSTNAME", "NODE_ENV", "TURBOPACK", "NEXT_DEPLOYMENT_ID", "__NEXT_PRIVATE_ORIGIN", "npm_lifecycle_event", "npm_package_name", "INIT_CWD"]) {
    assert.equal(spawnEnv[key], undefined, `${key} stays with the server`);
  }
  assert.equal(spawnEnv.PATH, "/usr/bin:/bin");
  assert.equal(spawnEnv.HOME, "/Users/me");
  assert.equal(spawnEnv.COVEN_HOME, "/Users/me/.coven");
  assert.ok(spawnEnv.COVEN_CAVE_CORRELATION_ID, "Cave's own diagnostic correlation still reaches the daemon");
});

test("daemonLaunchEnv keeps the user's own npm configuration", () => {
  const env = daemonLaunchEnv({ NODE_ENV: "test", NPM_CONFIG_PREFIX: "/Users/me/.npm-global", npm_config_registry: "https://r.example", PATH: "/bin" });
  assert.equal(env.NPM_CONFIG_PREFIX, "/Users/me/.npm-global", "an exported user setting is not a server runtime var");
  assert.equal(env.npm_config_registry, undefined, "lowercase npm_config_* is injected by `npm run`/`pnpm start`");
});

test("the service is asked before Cave's own preflights, which could refuse first", async () => {
  // A shadowed or missing CLI makes `coven daemon status` unknown, which the
  // Cave-owned preflight treats as "owner unreachable" — it must not stop
  // Cave from asking the actual owner to start (review on #5734).
  const unknownLifecycle = serviceHarness();
  const result = await startLocalDaemon({ automatic: true, ...unknownLifecycle.options, inspectLifecycle: async () => ({ status: "unknown" }) });
  assert.equal(result.launchMode, "service");
  assert.equal(result.ok, true);
  assert.deepEqual(unknownLifecycle.calls.kick, [{ label: SERVICE.label, restart: false }]);

  // An address the service itself holds while unhealthy is not a reason to
  // refuse without kicking it.
  const occupied = serviceHarness();
  const occupiedResult = await startLocalDaemon({ ...occupied.options, inspectAddress: async () => "occupied" });
  assert.equal(occupiedResult.launchMode, "service");
  assert.equal(occupied.calls.kick.length, 1);
  assert.equal(occupied.calls.spawn, 0);
});

test("package-manager lifecycle state stays with the server too", () => {
  const env = daemonLaunchEnv({
    NODE_ENV: "test",
    PATH: "/bin",
    PNPM_SCRIPT_SRC_DIR: "/Applications/CovenCave.app",
    npm_execpath: "/usr/local/lib/node_modules/pnpm/bin/pnpm.cjs",
    npm_command: "run-script",
    npm_user_agent: "pnpm/10",
  });
  assert.deepEqual(Object.keys(env), ["PATH"]);
});
