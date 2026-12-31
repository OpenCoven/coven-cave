import assert from "node:assert/strict";
import { test } from "node:test";
import {
  OPEN_COVEN_TOOLS,
  checkNpmLatestVersion,
  checkNpmLatestVersionPatiently,
  copyableInstallCommand,
  composeOpenCovenToolStatus,
  npmLaunchCommandForPath,
  npmViewLaunchCommandForPath,
  openCovenToolReadinessStatuses,
  probeOpenCovenBinaryAt,
  withPatientVersionRead,
} from "./opencoven-tools-status.ts";

const checkedAt = new Date("2026-07-12T16:00:00.000Z");

function verifiedProbe(version: string) {
  return {
    path: "C:\\tools\\coven.cmd",
    executablePath: "C:\\tools\\node_modules\\@opencoven\\cli\\bin\\coven.js",
    executableVerified: true,
    version,
    packageName: "@opencoven/cli",
    packagePath: "C:\\tools\\node_modules\\@opencoven\\cli",
  } as const;
}

test("local readiness completes without waiting for a blocked registry probe", async () => {
  let registryCalls = 0;
  const blockedRegistryProbe = () => {
    registryCalls += 1;
    return new Promise<never>(() => {});
  };
  // Simulate npm being hung elsewhere in the process. Readiness has no
  // dependency on that operation and must still settle.
  void blockedRegistryProbe();
  const readiness = openCovenToolReadinessStatuses({
    env: { NODE_ENV: "test", PATH: "/test" },
    discover: async () => verifiedProbe("0.4.0"),
  });
  const result = await Promise.race([
    readiness,
    new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error("readiness waited for registry")), 100),
    ),
  ]);
  assert.equal(result[0]?.compatible, true);
  assert.equal(result[0]?.latestCheck, null);
  assert.equal(registryCalls, 1);
});

function windowsNpmShim() {
  const npmCmd = String.raw`C:\Program Files\nodejs\npm.cmd`;
  const npmCli = String.raw`C:\Program Files\nodejs\node_modules\npm\bin\npm-cli.js`;
  const fileExists = (candidate: string) => candidate === npmCli;
  return { npmCli, npmCmd, fileExists };
}

test("Windows npm.cmd latest checks launch npm-cli.js through Node with fixed argv", async () => {
  const { npmCli, npmCmd, fileExists } = windowsNpmShim();
  assert.deepEqual(npmLaunchCommandForPath(npmCmd, "win32", fileExists), {
    command: process.execPath,
    fixedArgs: [npmCli],
  });
  assert.deepEqual(npmViewLaunchCommandForPath(npmCmd, "win32", fileExists), {
    command: process.execPath,
    fixedArgs: [npmCli],
  }, "the compatibility alias uses the same spaced-path-safe mapping");

  const result = await checkNpmLatestVersion(OPEN_COVEN_TOOLS[0], {
    platform: "win32",
    now: () => checkedAt,
    resolveNpmPath: async () => npmCmd,
    fileExists,
    env: () => ({ ...process.env, PATH: "C:\\fake" }),
    execFile: async (command, args, options) => {
      assert.equal(command, process.execPath, "Windows never passes npm.cmd to execFile");
      assert.deepEqual(
        args,
        [npmCli, "view", "@opencoven/cli", "version", "--json"],
        "the npm registry query is a fixed argv array",
      );
      assert.equal(options.timeout, 5000);
      return { stdout: "\"0.0.54\"" };
    },
  });

  assert.deepEqual(result, {
    status: "verified",
    checkedAt: checkedAt.toISOString(),
    latest: "0.0.54",
  });
});

test("registry timeouts return explicit freshness and error state", async () => {
  const failure = Object.assign(new Error("Command failed"), {
    killed: true,
    signal: "SIGTERM",
  });
  const latestCheck = await checkNpmLatestVersion(OPEN_COVEN_TOOLS[0], {
    now: () => checkedAt,
    resolveNpmPath: async () => process.execPath,
    execFile: async () => {
      throw failure;
    },
  });

  assert.deepEqual(latestCheck, {
    status: "failed",
    checkedAt: checkedAt.toISOString(),
    error: "timeout",
  });
  const status = composeOpenCovenToolStatus(
    OPEN_COVEN_TOOLS[0],
    verifiedProbe("0.0.53"),
    latestCheck,
  );
  assert.equal(status.latest, null);
  assert.equal(status.outdated, false, "failed checks do not imply a version comparison");
  assert.equal(status.latestCheck.status, "failed");
});

test("a verified newer npm version produces an outdated result", async () => {
  const latestCheck = await checkNpmLatestVersion(OPEN_COVEN_TOOLS[0], {
    now: () => checkedAt,
    resolveNpmPath: async () => process.execPath,
    execFile: async () => ({ stdout: "\"0.0.54\"" }),
  });
  const status = composeOpenCovenToolStatus(
    OPEN_COVEN_TOOLS[0],
    verifiedProbe("0.0.53"),
    latestCheck,
  );

  assert.equal(status.latestCheck.status, "verified");
  assert.equal(status.latest, "0.0.54");
  assert.equal(status.outdated, true);
});

test("missing npm, registry errors, and malformed versions remain explicit failures", async () => {
  const unavailable = await checkNpmLatestVersion(OPEN_COVEN_TOOLS[0], {
    now: () => checkedAt,
    resolveNpmPath: async () => null,
  });
  assert.equal(unavailable.status, "failed");
  assert.equal(unavailable.error, "npm_unavailable");

  const registryError = await checkNpmLatestVersion(OPEN_COVEN_TOOLS[0], {
    now: () => checkedAt,
    resolveNpmPath: async () => process.execPath,
    execFile: async () => {
      throw Object.assign(new Error("DNS lookup failed"), { code: "EAI_AGAIN" });
    },
  });
  assert.equal(registryError.status, "failed");
  assert.equal(registryError.error, "registry_error");

  const runtimeError = await checkNpmLatestVersion(OPEN_COVEN_TOOLS[0], {
    now: () => checkedAt,
    resolveNpmPath: async () => "/broken/node/bin/npm",
    execFile: async () => {
      throw Object.assign(
        new Error("node: error while loading shared libraries: libatomic.so.1"),
        { code: 127 },
      );
    },
  });
  assert.equal(runtimeError.status, "failed");
  assert.equal(runtimeError.error, "runtime_error");

  const malformed = await checkNpmLatestVersion(OPEN_COVEN_TOOLS[0], {
    now: () => checkedAt,
    resolveNpmPath: async () => process.execPath,
    execFile: async () => ({ stdout: "\"not-a-semver\"" }),
  });
  assert.equal(malformed.status, "failed");
  assert.equal(malformed.error, "malformed_version");
});

test("npm found only via the refreshed environment runs the query with that environment", async () => {
  const staleEnv: NodeJS.ProcessEnv = { NODE_ENV: "test", PATH: "/stale" };
  const refreshedEnv: NodeJS.ProcessEnv = { NODE_ENV: "test", PATH: "/refreshed" };
  const seen: NodeJS.ProcessEnv[] = [];
  const result = await checkNpmLatestVersion(OPEN_COVEN_TOOLS[0], {
    now: () => checkedAt,
    env: () => staleEnv,
    refreshEnv: () => refreshedEnv,
    resolveNpmPath: async (env) => (env === refreshedEnv ? "/usr/local/bin/npm" : null),
    execFile: async (_command, _args, options) => {
      seen.push(options.env);
      return { stdout: "\"0.0.54\"" };
    },
  });
  assert.equal(result.status, "verified", "the refreshed environment recovers the lookup");
  assert.deepEqual(
    seen,
    [refreshedEnv],
    "the registry query runs with the same environment that located npm",
  );
});

test("a latest check that runs out of time is repeated with a long wait (#7282)", async () => {
  const calls: Array<{ args: string[]; timeout: number }> = [];
  const run = (failure: object) => checkNpmLatestVersionPatiently(OPEN_COVEN_TOOLS[0], {
    platform: "linux",
    env: () => ({ NODE_ENV: "test" }),
    resolveNpmPath: async () => "/opt/npm",
    execFile: async (_command, args, options) => {
      calls.push({ args, timeout: options.timeout });
      if (calls.length === 1) throw Object.assign(new Error("npm failed"), failure);
      return { stdout: '"0.5.0"' };
    },
  });
  const slow = await run({ killed: true, signal: "SIGTERM" });
  assert.equal(slow.status, "verified");
  assert.equal(calls.length, 2);
  assert.ok(calls[1]!.timeout >= 30_000, "long enough for a 25-second npm");
  assert.ok(calls[1]!.args.includes("--fetch-retries=0"));

  calls.length = 0;
  const refused = await run({ code: 1, stderr: "ECONNREFUSED" });
  assert.equal(refused.status, "failed");
  assert.equal(calls.length, 1, "only a timeout is repeated");
});

test("a version read that runs out of time is repeated once with more time (#7282)", async () => {
  const timeouts: Array<number | undefined> = [];
  const timedOut = { ...verifiedProbe("0.4.0"), version: null, error: "version-probe-timeout" as const };
  const recovered = await withPatientVersionRead(async (timeoutMs) => {
    timeouts.push(timeoutMs);
    return timeouts.length === 1 ? timedOut : verifiedProbe("0.4.0");
  });
  assert.equal(recovered.version, "0.4.0");
  assert.equal(timeouts.length, 2);
  assert.ok(timeouts[1]! > 5_000);

  let reads = 0;
  const broken = await withPatientVersionRead(async () => {
    reads += 1;
    return { ...timedOut, error: "version-probe-failed" as const };
  });
  assert.equal(broken.error, "version-probe-failed");
  assert.equal(reads, 1, "a broken launcher is not waited for");
});

test("a real slow launcher is told apart from a broken one", { skip: process.platform === "win32" }, async () => {
  const { mkdtemp, rm, writeFile } = await import("node:fs/promises");
  const root = await mkdtemp((await import("node:path")).join((await import("node:os")).tmpdir(), "coven-slow-"));
  try {
    const env = { NODE_ENV: "test", PATH: process.env.PATH } as NodeJS.ProcessEnv;
    await writeFile(`${root}/slow`, "#!/bin/sh\nexec sleep 20\n", { mode: 0o755 });
    await writeFile(`${root}/broken`, "#!/bin/sh\nexit 3\n", { mode: 0o755 });
    const slow = await probeOpenCovenBinaryAt(OPEN_COVEN_TOOLS[0], `${root}/slow`, env, { timeoutMs: 300 });
    const broken = await probeOpenCovenBinaryAt(OPEN_COVEN_TOOLS[0], `${root}/broken`, env, { timeoutMs: 10_000 });
    assert.equal(slow.error, "version-probe-timeout");
    assert.equal(broken.error, "version-probe-failed");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("the copied command is offered only when it updates the Coven Cave uses (#7282)", () => {
  const tool = OPEN_COVEN_TOOLS[0];
  const posix = { root: "/home/a/.local/share/cave/toolchain", platform: "linux" as const };
  assert.equal(copyableInstallCommand(tool, `${posix.root}/npm/bin/coven`, posix), null);
  assert.equal(copyableInstallCommand(tool, "/usr/local/bin/coven", posix), tool.installCommand);
  assert.equal(copyableInstallCommand(tool, null, posix), tool.installCommand);
  const windows = { root: "C:\\Users\\a\\Cave\\toolchain", platform: "win32" as const };
  assert.equal(copyableInstallCommand(tool, "c:\\users\\a\\cave\\toolchain\\npm\\coven.cmd", windows), null);
});
