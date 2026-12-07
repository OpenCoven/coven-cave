import assert from "node:assert/strict";
import fsPromises from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import {
  mkdir,
  mkdtemp,
  readdir,
  rm,
  utimes,
  writeFile,
} from "node:fs/promises";
import path from "node:path";
import { after, test } from "node:test";
import { pathToFileURL } from "node:url";
import { createContext, runInContext } from "node:vm";
import ts from "typescript";
import { transformSync } from "esbuild";

import { acquireProcessIntentLock, withProcessIntentLock } from "./process-intent-lock.ts";
import { windowsSystemRootEnvironment } from "../process-execution.ts";

const temporary = await mkdtemp(
  path.join(process.cwd(), ".process-intent-lock-test-"),
);

after(async () => {
  await rm(temporary, { recursive: true, force: true });
});

function waitForLine(child: ChildProcessWithoutNullStreams, expected: string): Promise<void> {
  return new Promise((resolve, reject) => {
    let stdout = "";
    let stderr = "";
    const onStdout = (chunk: Buffer) => {
      stdout += chunk.toString("utf8");
      if (!stdout.split(/\r?\n/).includes(expected)) return;
      cleanup();
      resolve();
    };
    const onStderr = (chunk: Buffer) => { stderr += chunk.toString("utf8"); };
    const onExit = (code: number | null) => {
      cleanup();
      reject(new Error(`lock child exited ${code} before ${expected}: ${stdout}${stderr}`));
    };
    const cleanup = () => {
      child.stdout.off("data", onStdout);
      child.stderr.off("data", onStderr);
      child.off("exit", onExit);
    };
    child.stdout.on("data", onStdout);
    child.stderr.on("data", onStderr);
    child.on("exit", onExit);
  });
}

test("an arbitrarily old live-owner intent is never reclaimed", async () => {
  const intentsDirectory = path.join(temporary, "live-owner");
  const releaseLiveOwner = await acquireProcessIntentLock({
    intentsDirectory,
    label: "test-live-owner-holder",
  });
  const [liveName] = await readdir(intentsDirectory);
  const livePath = path.join(intentsDirectory, liveName);
  await utimes(livePath, new Date(0), new Date(0));

  try {
    await assert.rejects(
      () =>
        acquireProcessIntentLock({
          intentsDirectory,
          timeoutMs: 40,
          label: "test-live-owner",
        }),
      /timed out/,
    );
    assert.ok((await readdir(intentsDirectory)).includes(liveName));
  } finally {
    await releaseLiveOwner();
  }
});

// ── Lamport's choosing phase (issue #5443) ───────────────────────────────────
// The ticket is taken before the intent file exists, with an await between, so
// a descheduled process registers late carrying an early ticket and can win the
// comparison against a contender that already decided it was oldest. Both then
// enter the critical section and one update is lost. These pin the guard.

test("a live chooser blocks ticket comparison until its intent is published", async () => {
  const intentsDirectory = path.join(temporary, "choosing-live");
  await mkdir(intentsDirectory, { recursive: true });
  // A marker naming THIS process, which is definitionally alive and whose
  // start identity therefore matches — a contender mid-choice.
  const seed = await acquireProcessIntentLock({
    intentsDirectory,
    label: "test-choosing-seed",
  });
  const [seedName] = await readdir(intentsDirectory);
  const identityHash = /-(\w{16})-/.exec(seedName)![1];
  await seed();
  const chooser = path.join(
    intentsDirectory,
    `${process.pid}-${identityHash}-abcdef0123456789.choosing`,
  );
  await writeFile(chooser, `${process.pid}\n`);

  try {
    // No intent file exists at all, so without the guard this would acquire
    // immediately. It must instead wait for the chooser to publish.
    await assert.rejects(
      () =>
        acquireProcessIntentLock({
          intentsDirectory,
          timeoutMs: 120,
          label: "test-choosing-live",
        }),
      /timed out/,
      "a contender must not compare tickets while another process is choosing one",
    );
  } finally {
    await rm(chooser, { force: true });
  }

  // Once the chooser is gone the lock is available again — the guard delays,
  // it does not wedge.
  const release = await acquireProcessIntentLock({
    intentsDirectory,
    label: "test-choosing-cleared",
  });
  await release();
});

test("a failed acquire leaves no choosing marker behind", async () => {
  const intentsDirectory = path.join(temporary, "choosing-cleanup");
  await mkdir(intentsDirectory, { recursive: true });
  // Hold the lock, then force a contender to fail by timing out. Whatever the
  // failure, its marker must not survive: the marker names a live process, so
  // the liveness check would read it as an active chooser and stall every
  // later contender — an outage caused by the very guard meant to prevent a
  // lost update. Copilot caught this on PR #5452; cleanup used to sit outside
  // the guard, so a rejecting close() escaped with the marker still on disk.
  const release = await acquireProcessIntentLock({
    intentsDirectory,
    label: "test-cleanup-holder",
  });
  try {
    await assert.rejects(
      () =>
        acquireProcessIntentLock({
          intentsDirectory,
          timeoutMs: 60,
          label: "test-cleanup-loser",
        }),
      /timed out/,
    );
    const leftovers = (await readdir(intentsDirectory))
      .filter((name) => name.endsWith(".choosing"));
    assert.deepEqual(leftovers, [], "a failed acquire must not strand its choosing marker");
  } finally {
    await release();
  }
  // And the directory is still usable afterwards.
  const next = await acquireProcessIntentLock({
    intentsDirectory,
    label: "test-cleanup-successor",
  });
  await next();
});

test("a chooser from a dead incarnation is reclaimed rather than blocking forever", async () => {
  const intentsDirectory = path.join(temporary, "choosing-stale");
  await mkdir(intentsDirectory, { recursive: true });
  // Same PID, deliberately wrong start identity: the process at that PID is
  // alive but is demonstrably a different incarnation, which is the one thing
  // that makes a marker reclaimable. Age alone never is.
  const stale = path.join(
    intentsDirectory,
    `${process.pid}-0000000000000000-abcdef0123456789.choosing`,
  );
  await writeFile(stale, "orphan\n");

  const release = await acquireProcessIntentLock({
    intentsDirectory,
    timeoutMs: 5_000,
    label: "test-choosing-stale",
  });
  assert.ok(
    !(await readdir(intentsDirectory)).includes(path.basename(stale)),
    "the unreclaimable-looking marker must be removed, not waited on forever",
  );
  await release();
});

test("an orphan from a reused PID is reclaimed by process-start identity", async () => {
  const intentsDirectory = path.join(temporary, "pid-reuse");
  const initialRelease = await acquireProcessIntentLock({
    intentsDirectory,
    label: "test-pid-reuse-seed",
  });
  const [liveName] = await readdir(intentsDirectory);
  await initialRelease();
  const reusedName = liveName.replace(
    /-([a-f0-9]{16})-([a-f0-9]+)\.lock$/,
    "-0000000000000000-$2.lock",
  );
  assert.notEqual(reusedName, liveName);
  await writeFile(path.join(intentsDirectory, reusedName), "orphan\n");

  const release = await acquireProcessIntentLock({
    intentsDirectory,
    label: "test-pid-reuse",
  });
  assert.ok(!(await readdir(intentsDirectory)).includes(reusedName));
  await release();
});

test("persistent stale-intent removal failure respects the absolute timeout", async () => {
  const intentsDirectory = path.join(temporary, "stale-removal-timeout");
  const seedRelease = await acquireProcessIntentLock({
    intentsDirectory,
    label: "test-stale-removal-seed",
  });
  const [seedName] = await readdir(intentsDirectory);
  await seedRelease();
  const staleName = seedName.replace(
    /-([a-f0-9]{16})-([a-f0-9]+)\.lock$/,
    "-0000000000000000-$2.lock",
  );
  const stalePath = path.join(intentsDirectory, staleName);
  await mkdir(stalePath);
  await writeFile(path.join(stalePath, "obstruction"), "blocked\n");

  const startedAt = Date.now();
  const attempt = acquireProcessIntentLock({
    intentsDirectory,
    timeoutMs: 50,
    label: "test-stale-removal",
  });
  let watchdog: NodeJS.Timeout | undefined;
  try {
    await assert.rejects(
      Promise.race([
        attempt,
        new Promise<never>((_, reject) => {
          watchdog = setTimeout(
            () => reject(new Error("lock attempt exceeded 300ms")),
            300,
          );
        }),
      ]),
      /^Error: timed out waiting for test-stale-removal lock$/,
    );
    assert.ok(Date.now() - startedAt < 300);
  } finally {
    if (watchdog) clearTimeout(watchdog);
    await rm(stalePath, { recursive: true, force: true });
    const release = await attempt.catch(() => null);
    if (release) await release();
  }
});

test("one release call retains cleanup until a failed removal recovers", async () => {
  const intentsDirectory = path.join(temporary, "release-retry");
  const release = await acquireProcessIntentLock({
    intentsDirectory,
    label: "test-release-retry",
  });
  const [ownName] = await readdir(intentsDirectory);
  const ownPath = path.join(intentsDirectory, ownName);
  await rm(ownPath);
  await mkdir(ownPath);
  await writeFile(path.join(ownPath, "obstruction"), "blocked\n");

  await release();
  await rm(ownPath, { recursive: true });
  const successorRelease = await acquireProcessIntentLock({
    intentsDirectory,
    timeoutMs: 1_000,
    label: "test-release-retry-successor",
  });
  await successorRelease();
  assert.deepEqual(await readdir(intentsDirectory), []);
});

test("release is idempotent and cannot remove a successor intent", async () => {
  const intentsDirectory = path.join(temporary, "release");
  const release = await acquireProcessIntentLock({
    intentsDirectory,
    label: "test-release",
  });
  await release();
  const successor =
    `999999999999999999999999-${process.pid + 1}-bbbbbbbbbbbbbbbb.lock`;
  await writeFile(path.join(intentsDirectory, successor), "successor\n");
  await release();
  assert.deepEqual(await readdir(intentsDirectory), [successor]);
});

test("an outer lease waits for detached reentrant work before a same-process successor enters", async () => {
  const intentsDirectory = path.join(temporary, "detached-reentrant-same-process");
  let releaseNested!: () => void;
  let markNestedStarted!: () => void;
  const nestedGate = new Promise<void>((resolve) => { releaseNested = resolve; });
  const nestedStarted = new Promise<void>((resolve) => { markNestedStarted = resolve; });
  let nestedFinished = false;
  const outer = withProcessIntentLock({ intentsDirectory, label: "detached outer" }, async () => {
    void withProcessIntentLock({ intentsDirectory, label: "detached nested" }, async () => {
      markNestedStarted();
      await nestedGate;
      nestedFinished = true;
    });
  });
  await nestedStarted;

  const successor = acquireProcessIntentLock({
    intentsDirectory,
    label: "detached same-process successor",
    timeoutMs: 2_000,
  });
  assert.equal(await Promise.race([
    successor.then(() => true),
    new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 100)),
  ]), false, "the successor cannot enter while detached nested work is suspended");

  releaseNested();
  await outer;
  const releaseSuccessor = await successor;
  assert.equal(nestedFinished, true);
  await releaseSuccessor();
});

test("an outer lease keeps a cross-process successor queued behind detached nested work", async () => {
  const intentsDirectory = path.join(temporary, "detached-reentrant-cross-process");
  let releaseNested!: () => void;
  let markNestedStarted!: () => void;
  const nestedGate = new Promise<void>((resolve) => { releaseNested = resolve; });
  const nestedStarted = new Promise<void>((resolve) => { markNestedStarted = resolve; });
  const outer = withProcessIntentLock({ intentsDirectory, label: "cross-process outer" }, async () => {
    void withProcessIntentLock({ intentsDirectory, label: "cross-process nested" }, async () => {
      markNestedStarted();
      await nestedGate;
    });
  });
  await nestedStarted;

  const moduleUrl = pathToFileURL(path.join(process.cwd(), "src/lib/server/process-intent-lock.ts")).href;
  const child = spawn(process.execPath, [
    "--experimental-strip-types",
    "--input-type=module",
    "-e",
    `const { acquireProcessIntentLock } = await import(${JSON.stringify(moduleUrl)});
     process.stdout.write("STARTED\\n");
     const release = await acquireProcessIntentLock({
       intentsDirectory: process.argv[1], label: "detached child successor", timeoutMs: 5000,
     });
     process.stdout.write("ACQUIRED\\n");
     await release();`,
    intentsDirectory,
  ], { cwd: process.cwd(), stdio: ["pipe", "pipe", "pipe"] });
  const childExited = new Promise<void>((resolve, reject) => {
    child.once("exit", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`detached lock child exited ${code}`));
    });
  });
  await waitForLine(child, "STARTED");
  const acquired = waitForLine(child, "ACQUIRED");
  assert.equal(await Promise.race([
    acquired.then(() => true),
    new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 200)),
  ]), false, "another process remains queued until detached nested work settles");

  releaseNested();
  await outer;
  await acquired;
  await childExited;
});

test("a detached nested rejection releases the lease without masking an outer error", async () => {
  const intentsDirectory = path.join(temporary, "detached-reentrant-errors");
  const outerError = new Error("outer operation failed");
  const nestedError = new Error("nested operation failed");
  let nested: Promise<void> | undefined;
  const outer = withProcessIntentLock({ intentsDirectory, label: "error outer" }, async () => {
    nested = withProcessIntentLock({ intentsDirectory, label: "error nested" }, async () => {
      await Promise.resolve();
      throw nestedError;
    });
    throw outerError;
  });

  await assert.rejects(outer, (error) => error === outerError);
  await assert.rejects(nested!, (error) => error === nestedError);
  const releaseSuccessor = await acquireProcessIntentLock({
    intentsDirectory,
    label: "error successor",
    timeoutMs: 1_000,
  });
  await releaseSuccessor();
});

test("an inherited async context that starts after deactivation reacquires the lock", async () => {
  const intentsDirectory = path.join(temporary, "expired-inherited-context");
  let startInherited!: () => void;
  const inheritedGate = new Promise<void>((resolve) => { startInherited = resolve; });
  let inheritedEntered = false;
  let inherited: Promise<void> | undefined;
  await withProcessIntentLock({ intentsDirectory, label: "inherited outer" }, async () => {
    inherited = (async () => {
      await inheritedGate;
      await withProcessIntentLock({ intentsDirectory, label: "inherited late work" }, async () => {
        inheritedEntered = true;
      });
    })();
  });

  const releaseHolder = await acquireProcessIntentLock({
    intentsDirectory,
    label: "inherited successor holder",
    timeoutMs: 1_000,
  });
  startInherited();
  assert.equal(await Promise.race([
    inherited!.then(() => true),
    new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 100)),
  ]), false, "expired inherited context cannot bypass the current holder");
  assert.equal(inheritedEntered, false);
  await releaseHolder();
  await inherited;
  assert.equal(inheritedEntered, true);
});

for (const failure of ['writeFile', 'close']) {
  test(`intent ${failure} failure removes the owned intent and permits a successor`, async () => {
    const directory = await fsPromises.mkdtemp(path.join(temporary, 'cave-lock-publication-'));
    const originalOpen = fsPromises.open;
    const injectedError = new Error(`injected ${failure} failure`);
    let injected = false;
    try {
      fsPromises.open = async function (...args: Parameters<typeof fsPromises.open>) {
        const target = args[0];
      const handle = await originalOpen(...args);
        if (String(target).startsWith(directory + path.sep) && String(target).endsWith('.lock') && !injected) {
          injected = true;
          if (failure === 'close') {
            const close = handle.close.bind(handle);
            handle.close = async () => { await close(); throw injectedError; };
          } else {
            handle.writeFile = async () => { throw injectedError; };
          }
        }
        return handle;
      };
      syncBuiltinESMExports();
      await assert.rejects(acquireProcessIntentLock({ intentsDirectory: directory, label: 'publication' }), error => error === injectedError);
      fsPromises.open = originalOpen;
      syncBuiltinESMExports();
      assert.equal(injected, true);
      assert.deepEqual(await fsPromises.readdir(directory), [], 'failed publication must not strand a live-owner lock');
      const release = await acquireProcessIntentLock({ intentsDirectory: directory, label: 'successor' });
      await release();
      assert.deepEqual(await fsPromises.readdir(directory), []);
    } finally {
      fsPromises.open = originalOpen;
      syncBuiltinESMExports();
      await fsPromises.rm(directory, { recursive: true, force: true });
    }
  });
}

test('publication cleanup retains retry ownership while the failed-close handle is open', async () => {
  const directory = await fsPromises.mkdtemp(path.join(temporary, 'cave-lock-open-handle-'));
  const originalOpen = fsPromises.open;
  const originalRm = fsPromises.rm;
  const closeFailure = new Error('injected close failure with descriptor retained');
  let releaseHandle: (() => Promise<void>) | undefined;
  let ownedPath: string | undefined;
  let removalAttempts = 0;
  try {
    fsPromises.open = async function (...args: Parameters<typeof fsPromises.open>) {
      const target = args[0];
      const handle = await originalOpen(...args);
      if (String(target).startsWith(directory + path.sep) && String(target).endsWith('.lock') && !ownedPath) {
        ownedPath = String(target);
        releaseHandle = handle.close.bind(handle);
        handle.close = async () => { throw closeFailure; };
      }
      return handle;
    };
    fsPromises.rm = async function (...args: Parameters<typeof fsPromises.rm>) {
      const target = args[0];
      if (String(target) === ownedPath) {
        removalAttempts++;
        if (releaseHandle) throw Object.assign(new Error('descriptor still held'), { code: 'EPERM' });
      }
      return originalRm(...args);
    };
    syncBuiltinESMExports();
    await assert.rejects(acquireProcessIntentLock({ intentsDirectory: directory, label: 'held-descriptor' }), error => error === closeFailure);
    assert.ok(removalAttempts >= 1, 'publication failure must attempt owned-intent removal');
    assert.deepEqual((await fsPromises.readdir(directory)).filter(name => name.endsWith('.choosing')), []);
    assert.ok(releaseHandle);
    await releaseHandle();
    releaseHandle = undefined;
    fsPromises.open = originalOpen;
    syncBuiltinESMExports();
    const release = await acquireProcessIntentLock({ intentsDirectory: directory, label: 'after-held-descriptor' });
    await release();
    assert.ok(removalAttempts >= 2, 'cleanup must retry after the descriptor is released');
    assert.deepEqual(await fsPromises.readdir(directory), []);
  } finally {
    fsPromises.open = originalOpen;
    fsPromises.rm = originalRm;
    syncBuiltinESMExports();
    try {
      if (releaseHandle) await releaseHandle();
    } finally {
      releaseHandle = undefined;
      await fsPromises.rm(directory, { recursive: true, force: true });
    }
  }
});

for (const code of ["EPERM", "EACCES", "EINTR", "EINVAL", "no-code", "ESRCH"]) test(`intent identity never infers absence from uncertain liveness: ${code}`, async () => {
  const source = await fsPromises.readFile(new URL("./process-intent-lock.ts", import.meta.url), "utf8");
  const ast = ts.createSourceFile("process-intent-lock.ts", source, ts.ScriptTarget.Latest, true);
  const names = new Set(["processIsAlive", "processStartIdentity"]);
  const selected = ast.statements.filter((node) => ts.isFunctionDeclaration(node) && node.name && names.has(node.name.text));
  assert.equal(selected.length, names.size);
  const module = { exports: {} as { processIsAlive(pid: number): boolean; processStartIdentity(pid: number): Promise<string | null> } };
  let probes = 0, identityAttempts = 0;
  runInContext(transformSync(selected.map((node) => node.getText(ast)).join("\n") + "\nexport { processIsAlive, processStartIdentity };", { loader: "ts", format: "cjs" }).code,
    createContext({ module, exports: module.exports, path, windowsSystemRootEnvironment,
      process: { pid: 101, platform: "darwin", env: {}, kill(pid: number, signal: number) {
        assert.equal(pid, 202); assert.equal(signal, 0); probes++;
        throw Object.assign(new Error("Synthetic probe failure"), code === "no-code" ? {} : { code });
      } },
      execFileAsync: async () => { identityAttempts++; throw new Error("Synthetic identity probe unavailable; no host launch"); },
      readFile: async () => { throw new Error("Host filesystem reads forbidden"); },
    }));
  assert.equal(module.exports.processIsAlive(101), true, "The current process does not need an external probe");
  assert.equal(probes, 0);
  const absent = code === "ESRCH";
  assert.equal(module.exports.processIsAlive(202), !absent);
  if (absent) {
    assert.equal(await module.exports.processStartIdentity(202), null);
    assert.equal(identityAttempts, 0);
  } else {
    await assert.rejects(module.exports.processStartIdentity(202), /could not verify process identity/);
    assert.equal(identityAttempts, 1);
  }
});

for (const platform of ["darwin", "win32"]) test(`intent identity subprocess has finite timeout and output contracts: ${platform}`, async () => {
  const source = await fsPromises.readFile(new URL("./process-intent-lock.ts", import.meta.url), "utf8");
  const ast = ts.createSourceFile("process-intent-lock.ts", source, ts.ScriptTarget.Latest, true);
  const names = new Set(["processIsAlive", "processStartIdentity"]);
  const selected = ast.statements.filter((node) => ts.isFunctionDeclaration(node) && node.name && names.has(node.name.text));
  assert.equal(selected.length, 2);
  const launches: Array<{ command: string; args: string[]; options: Record<string, unknown> }> = [];
  const module = { exports: {} as { processStartIdentity(pid: number): Promise<string | null> } };
  runInContext(transformSync(selected.map((node) => node.getText(ast)).join("\n") + "\nexport { processStartIdentity };", { loader: "ts", format: "cjs" }).code,
    createContext({ module, exports: module.exports, path, windowsSystemRootEnvironment,
      process: { pid: 101, platform, env: platform === "win32" ? { SystemRoot: "C:\\Windows" } : {}, kill(pid: number, signal: number) { assert.equal(pid, 202); assert.equal(signal, 0); } },
      execFileAsync: async (command: string, args: string[], options: Record<string, unknown>) => {
        launches.push({ command, args, options });
        return { stdout: platform === "win32" ? "123456789012345678\r\n" : "Mon   Oct 26 12:34:56 2026\n" };
      },
      readFile: async () => { throw new Error("Host filesystem access forbidden"); },
    }));
  assert.equal(await module.exports.processStartIdentity(202), platform === "win32" ? "win32:123456789012345678" : "darwin:Mon Oct 26 12:34:56 2026");
  assert.equal(launches.length, 1);
  const { command, args, options } = launches[0];
  assert.equal(command, platform === "win32" ? "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe" : "/bin/ps");
  assert.ok(Array.isArray(args));
  assert.ok(Number.isInteger(options.timeout) && Number(options.timeout) > 0 && Number(options.timeout) <= 2000);
  assert.ok(Number.isInteger(options.maxBuffer) && Number(options.maxBuffer) > 0 && Number(options.maxBuffer) <= 4096);
  assert.equal(options.shell, false);
  assert.equal(options.killSignal, "SIGKILL", "A stalled identity oracle must not ignore a TERM-only timeout");
});

for (const scenario of ["timeout", "overflow"]) test(`intent identity bounded execFile adapter rejects owned ${scenario} fixture`, { timeout: 8000 }, async () => {
  const { execFile } = await import("node:child_process");
  const source = await fsPromises.readFile(new URL("./process-intent-lock.ts", import.meta.url), "utf8");
  const ast = ts.createSourceFile("process-intent-lock.ts", source, ts.ScriptTarget.Latest, true);
  const selected = ast.statements.filter((node) => ts.isFunctionDeclaration(node) && ["processIsAlive", "processStartIdentity"].includes(node.name?.text ?? ""));
  assert.equal(selected.length, 2);
  const module = { exports: {} as { processStartIdentity(pid: number): Promise<string | null> } };
  let fallbackFired = false;
  runInContext(transformSync(selected.map((node) => node.getText(ast)).join("\n") + "\nexport { processStartIdentity };", { loader: "ts", format: "cjs" }).code,
    createContext({ module, exports: module.exports, path, windowsSystemRootEnvironment,
      process: { pid: 101, platform: "darwin", env: {}, kill(pid: number, signal: number) { assert.equal(pid, 202); assert.equal(signal, 0); } },
      execFileAsync: async (_command: string, _args: string[], options: Record<string, unknown>) => new Promise((resolve, reject) => {
        const env = Object.create(null) as NodeJS.ProcessEnv;
        env.HOME = "/nonexistent-cave-intent-fixture-home";
        const program = scenario === "timeout"
          ? "process.on('SIGTERM',()=>{});process.stdout.write('ready');setInterval(()=>{},1000)"
          : "process.stdout.write('x'.repeat(16384));setInterval(()=>{},1000)";
        let guard: ReturnType<typeof setTimeout> | undefined;
        // Redirect only command/argv/environment to an owned flat Node fixture;
        // production timeout, maxBuffer and killSignal remain unchanged.
        const owned = execFile(process.execPath, ["-e", program], { ...options, env, encoding: "utf8" }, (error, stdout, stderr) => {
          clearTimeout(guard);
          if (error) reject(Object.assign(error, { stdout, stderr }));
          else resolve({ stdout, stderr });
        });
        guard = setTimeout(() => { fallbackFired = true; owned.kill("SIGKILL"); }, 4500);
      }),
    }));
  await assert.rejects(module.exports.processStartIdentity(202), (error: unknown) => {
    assert.match(String(error), /could not verify process identity/);
    const cause = (error as Error & { cause?: { code?: string; killed?: boolean; signal?: string; stdout?: string } }).cause;
    assert.ok(cause);
    if (scenario === "timeout") {
      assert.equal(cause.killed, true);
      assert.equal(cause.signal, "SIGKILL");
      assert.equal(cause.stdout, "ready");
    } else assert.equal(cause.code, "ERR_CHILD_PROCESS_STDIO_MAXBUFFER");
    return true;
  });
  assert.equal(fallbackFired, false, "Production options, not the fixture fallback, must end the child");
});

for (const kind of ["intent", "chooser"]) test(`intent identity preserves a live ${kind} across caller timezones`, {
  skip: process.platform !== "darwin", timeout: 8000,
}, async (t) => {
  const intentsDirectory = path.join(temporary, `timezone-${kind}`);
  const moduleUrl = new URL("./process-intent-lock.ts", import.meta.url).href;
  const children: Array<{ child: ChildProcessWithoutNullStreams; closed: Promise<number | null> }> = [];
  const launch = (role: "holder" | "contender", timezone: string) => {
    const program = `
      import { acquireProcessIntentLock } from ${JSON.stringify(moduleUrl)};
      import { readdir, rename, rm } from 'node:fs/promises';
      import path from 'node:path';
      const directory=${JSON.stringify(intentsDirectory)};
      const lifetime=setTimeout(()=>process.exit(2),5000);
      let marker;
      const release=await acquireProcessIntentLock({intentsDirectory:directory,label:'owned-timezone-test',timeoutMs:300});
      if (${JSON.stringify(role)}==='holder' && ${JSON.stringify(kind)}==='chooser') {
        const [name]=await readdir(directory);
        const match=/^\\d{24}-(\\d+)-([a-f0-9]{16})-/.exec(name);
        marker=path.join(directory,match[1]+'-'+match[2]+'-abcdef.choosing');
        await rename(path.join(directory,name),marker);
      }
      console.log('held');
      if (${JSON.stringify(role)}==='holder') await new Promise(resolve=>process.stdin.once('data',resolve));
      await release();
      if(marker) await rm(marker,{force:true});
      clearTimeout(lifetime);process.stdin.destroy();
    `;
    const env = Object.create(null) as NodeJS.ProcessEnv;
    Object.assign(env, { PATH: "/usr/bin:/bin:/usr/sbin:/sbin", LANG: "C", LC_ALL: "C", TZ: timezone, HOME: temporary, TMPDIR: temporary });
    const child = spawn(process.execPath, ["--experimental-strip-types", "--input-type=module", "-e", program], { env, stdio: "pipe" });
    const closed = new Promise<number | null>((resolve) => child.once("close", resolve));
    children.push({ child, closed });
    return { child, closed };
  };
  t.after(async () => {
    for (const { child } of children) if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
    await Promise.all(children.map(({ closed }) => closed));
  });
  const holder = launch("holder", "UTC");
  await waitForLine(holder.child, "held");
  const [original] = await readdir(intentsDirectory);
  const contender = launch("contender", "America/Los_Angeles");
  let stderr = "";
  contender.child.stderr.on("data", (chunk: Buffer) => { stderr += chunk.toString(); });
  assert.equal(await contender.closed, 1, "A contender must time out rather than reclaim a live owner");
  assert.match(stderr, /timed out waiting for owned-timezone-test lock/);
  assert.equal(holder.child.exitCode, null);
  assert.ok((await readdir(intentsDirectory)).includes(original), "Preserve the original live owner's file");
  holder.child.stdin.end("q");
  assert.equal(await holder.closed, 0);
});

for (const populated of [true, false]) test(`intent identity POSIX environment excludes credentials and loaders: ${populated}`, async () => {
  const source = await fsPromises.readFile(new URL("./process-intent-lock.ts", import.meta.url), "utf8");
  const ast = ts.createSourceFile("process-intent-lock.ts", source, ts.ScriptTarget.Latest, true);
  const selected = ast.statements.filter((node) => ts.isFunctionDeclaration(node) && ["processIsAlive", "processStartIdentity"].includes(node.name?.text ?? ""));
  const env = Object.freeze(populated ? {
    PATH: "/fixture-untrusted-bin", HOME: "/fixture-home", COVEN_TOKEN: "fixture-secret", GITHUB_TOKEN: "fixture-pat",
    NODE_OPTIONS: "--require /fixture-loader.cjs", DYLD_INSERT_LIBRARIES: "/fixture-loader.dylib", LD_PRELOAD: "/fixture-loader.so",
    LANG: "fr_FR.UTF-8", LC_ALL: "C", LC_TIME: "fr_FR.UTF-8", LC_CTYPE: "en_US.UTF-8", TZ: "America/Los_Angeles",
  } : {});
  let command = "", projected: Record<string, string> | undefined;
  const module = { exports: {} as { processStartIdentity(pid: number): Promise<string | null> } };
  runInContext(transformSync(selected.map((node) => node.getText(ast)).join("\n") + "\nexport { processStartIdentity };", { loader: "ts", format: "cjs" }).code,
    createContext({ module, exports: module.exports, path, windowsSystemRootEnvironment,
      process: { pid: 101, platform: "darwin", env, kill() { throw new Error("Host signals forbidden"); } },
      execFileAsync: async (file: string, _args: string[], options: { env?: Record<string, string> }) => { command = file; projected = options.env; return { stdout: "fixture start\n" }; },
    }));
  assert.equal(await module.exports.processStartIdentity(101), "darwin:fixture start");
  assert.ok(projected, "Do not inherit the parent environment");
  assert.equal(Object.getPrototypeOf(projected), null);
  assert.equal(command, "/bin/ps", "Resolve the system oracle without caller PATH search");
  assert.equal(projected.PATH, "/usr/bin:/bin:/usr/sbin:/sbin");
  const inherited = populated ? ["LANG", "LC_ALL", "LC_TIME", "LC_CTYPE", "TZ"] : [];
  assert.deepEqual(Object.keys(projected).sort(), ["PATH", ...inherited].sort());
  for (const key of inherited) assert.equal(projected[key], (env as Record<string, string>)[key], "Preserve legacy identity formatting context");
});

for (const timezone of ["UTC", "America/Los_Angeles", "Pacific/Kiritimati"]) test(`intent identity POSIX projection preserves actual formatting: ${timezone}`, {
  skip: process.platform !== "darwin", timeout: 5000,
}, async () => {
  const { execFile } = await import("node:child_process");
  const { promisify } = await import("node:util");
  const execute = promisify(execFile);
  const env = Object.assign(Object.create(null) as NodeJS.ProcessEnv, { PATH: "/usr/bin:/bin:/usr/sbin:/sbin", LANG: "C", LC_ALL: "C", TZ: timezone, HOME: temporary, FIXTURE_PRIVATE_VALUE: "not-a-real-credential" });
  const legacy = await execute("/bin/ps", ["-o", "lstart=", "-p", String(process.pid)], { env, timeout: 2000, maxBuffer: 4096, killSignal: "SIGKILL" });
  const source = await fsPromises.readFile(new URL("./process-intent-lock.ts", import.meta.url), "utf8");
  const ast = ts.createSourceFile("process-intent-lock.ts", source, ts.ScriptTarget.Latest, true);
  const selected = ast.statements.filter((node) => ts.isFunctionDeclaration(node) && ["processIsAlive", "processStartIdentity"].includes(node.name?.text ?? ""));
  const module = { exports: {} as { processStartIdentity(pid: number): Promise<string | null> } };
  runInContext(transformSync(selected.map((node) => node.getText(ast)).join("\n") + "\nexport { processStartIdentity };", { loader: "ts", format: "cjs" }).code,
    createContext({ module, exports: module.exports, path, windowsSystemRootEnvironment,
      process: { pid: process.pid, platform: "darwin", env, kill() { throw new Error("Self-identity must not issue a liveness signal"); } },
      execFileAsync: execute,
    }));
  assert.equal(await module.exports.processStartIdentity(process.pid), `darwin:${legacy.stdout.trim().replace(/\s+/g, " ")}`);
});

async function windowsIdentityProbe(env: Record<string, string | undefined>) {
  const source = await fsPromises.readFile(new URL("./process-intent-lock.ts", import.meta.url), "utf8");
  const ast = ts.createSourceFile("process-intent-lock.ts", source, ts.ScriptTarget.Latest, true);
  const selected = ast.statements.filter((node) => ts.isFunctionDeclaration(node) && ["processIsAlive", "processStartIdentity"].includes(node.name?.text ?? ""));
  const foundation = await fsPromises.readFile(new URL("../process-execution.ts", import.meta.url), "utf8");
  const foundationAst = ts.createSourceFile("process-execution.ts", foundation, ts.ScriptTarget.Latest, true);
  const helper = foundationAst.statements.find((node) => ts.isFunctionDeclaration(node) && node.name?.text === "windowsSystemRootEnvironment");
  const shared = { exports: {} as { windowsSystemRootEnvironment?: unknown } };
  if (helper) runInContext(transformSync(helper.getText(foundationAst), { loader: "ts", format: "cjs" }).code, createContext({ module: shared, exports: shared.exports, path }));
  const launches: Array<{ command: string; args: string[]; options: { env?: Record<string, string> } }> = [];
  const module = { exports: {} as { processStartIdentity(pid: number): Promise<string | null> } };
  runInContext(transformSync(selected.map((node) => node.getText(ast)).join("\n") + "\nexport { processStartIdentity };", { loader: "ts", format: "cjs" }).code,
    createContext({ module, exports: module.exports, path, windowsSystemRootEnvironment: shared.exports.windowsSystemRootEnvironment,
      process: { pid: 101, platform: "win32", env, kill() { throw new Error("Self-identity must not signal"); } },
      execFileAsync: async (command: string, args: string[], options: { env?: Record<string, string> }) => { launches.push({ command, args, options }); return { stdout: "123456789012345678\r\n" }; },
    }));
  return { run: () => module.exports.processStartIdentity(101), launches };
}

test("intent identity Windows oracle uses shared root validation and a restricted system environment", async () => {
  const env = Object.freeze({ SystemRoot: "Z:\\工具 Windows", sYsTeMrOoT: "z:/工具 Windows", PATH: "C:\\attacker", PSModulePath: "C:\\attacker-modules", HOME: "C:\\private", NODE_OPTIONS: "--require fixture", COVEN_TOKEN: "fixture-secret" });
  const h = await windowsIdentityProbe(env);
  assert.equal(await h.run(), "win32:123456789012345678");
  assert.equal(h.launches.length, 1);
  const { command, options } = h.launches[0];
  assert.ok(options.env, "Do not inherit the server environment");
  assert.equal(Object.getPrototypeOf(options.env), null);
  assert.equal(command, "Z:\\工具 Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe");
  assert.deepEqual(Object.keys(options.env).sort(), ["PATH", "PSModulePath", "SystemRoot", "WINDIR"].sort());
  assert.equal(options.env.SystemRoot, "Z:\\工具 Windows");
  assert.equal(options.env.WINDIR, "Z:\\工具 Windows");
  assert.equal(options.env.PATH, "Z:\\工具 Windows\\System32");
  assert.equal(options.env.PSModulePath, "Z:\\工具 Windows\\System32\\WindowsPowerShell\\v1.0\\Modules");
});

for (const [name, env] of [
  ["missing", {}], ["relative", { SystemRoot: "Windows" }], ["drive-relative", { SystemRoot: "C:Windows" }],
  ["remote", { SystemRoot: "\\\\server\\Windows" }], ["conflicting aliases", { SystemRoot: "C:\\Windows", SYSTEMROOT: "D:\\Windows" }],
  ["parent traversal", { SystemRoot: "C:\\Windows\\..\\other" }], ["alternate stream", { SystemRoot: "C:\\Windows:evil" }],
  ["control character", { SystemRoot: "C:\\Win\nows" }], ["inherited root", Object.create({ SystemRoot: "C:\\Windows" }) as Record<string, string>],
] as Array<[string, Record<string, string | undefined>]>) test(`intent identity Windows oracle refuses an unresolved root: ${name}`, async () => {
  const h = await windowsIdentityProbe(env);
  await assert.rejects(h.run(), /could not verify process identity/);
  assert.equal(h.launches.length, 0);
});

for (const phase of ["admission", "retry"]) test(`intent deadline expires despite a backward wall clock: ${phase}`, async () => {
  const source = await fsPromises.readFile(new URL("./process-intent-lock.ts", import.meta.url), "utf8");
  const ast = ts.createSourceFile("process-intent-lock.ts", source, ts.ScriptTarget.Latest, true);
  const names = new Set(["timeoutError", "assertBeforeDeadline", "waitBeforeRetry"]);
  const selected = ast.statements.filter((node) => ts.isFunctionDeclaration(node) && node.name && names.has(node.name.text));
  assert.equal(selected.length, names.size);
  let monotonic = phase === "admission" ? 101 : 95;
  let wallReads = 0;
  const delays: number[] = [];
  const module = { exports: {} as { assertBeforeDeadline(deadline: number, label: string): void; waitBeforeRetry(deadline: number, label: string): Promise<void> } };
  runInContext(transformSync(selected.map((node) => node.getText(ast)).join("\n") + "\nexport { assertBeforeDeadline, waitBeforeRetry };", { loader: "ts", format: "cjs" }).code,
    createContext({ module, exports: module.exports, queueMicrotask,
      Date: { now() { wallReads++; return 0; } }, performance: { now: () => monotonic },
      setTimeout(callback: () => void, ms: number) { delays.push(ms); monotonic = 110; queueMicrotask(callback); return 1; },
    }));
  if (phase === "admission") assert.throws(() => module.exports.assertBeforeDeadline(100, "fixture"), /timed out waiting for fixture lock/);
  else {
    await assert.rejects(module.exports.waitBeforeRetry(100, "fixture"), /timed out waiting for fixture lock/);
    assert.equal(delays.length, 1);
    assert.ok(delays[0] > 0 && delays[0] <= 5, "Retry delay cannot exceed the remaining elapsed-time budget");
  }
  assert.equal(wallReads, 0, "Elapsed-time enforcement must not read the adjusted wall clock");
});

for (const value of [NaN, Infinity, -Infinity, -1, 0, 0.5, 2147483648, Number.MAX_SAFE_INTEGER, "15000", true, {}]) test(`intent budget rejects invalid timeout before filesystem access: ${typeof value}:${String(value)}`, async () => {
  const source = await fsPromises.readFile(new URL("./process-intent-lock.ts", import.meta.url), "utf8");
  const ast = ts.createSourceFile("process-intent-lock.ts", source, ts.ScriptTarget.Latest, true);
  const fn = ast.statements.find((node) => ts.isFunctionDeclaration(node) && node.name?.text === "acquireProcessIntentLock");
  assert.ok(fn);
  let accesses = 0;
  const module = { exports: {} as { acquireProcessIntentLock(options: unknown): Promise<unknown> } };
  runInContext(transformSync(fn.getText(ast), { loader: "ts", format: "cjs" }).code, createContext({ module, exports: module.exports,
    performance: { now: () => 0 },
    lstat: async () => { accesses++; throw Object.assign(new Error("Controlled filesystem fence"), { code: "EACCES" }); },
  }));
  await assert.rejects(module.exports.acquireProcessIntentLock({ intentsDirectory: "/synthetic", label: "fixture", timeoutMs: value }), /timeout must be an integer/);
  assert.equal(accesses, 0);
});

for (const value of [undefined, 1, 2147483647]) test(`intent budget accepts its documented timeout boundary: ${String(value)}`, async () => {
  const source = await fsPromises.readFile(new URL("./process-intent-lock.ts", import.meta.url), "utf8");
  const ast = ts.createSourceFile("process-intent-lock.ts", source, ts.ScriptTarget.Latest, true);
  const names = new Set(["timeoutError", "assertBeforeDeadline", "acquireProcessIntentLock"]);
  const selected = ast.statements.filter((node) => ts.isFunctionDeclaration(node) && node.name && names.has(node.name.text));
  let accesses = 0;
  const module = { exports: {} as { acquireProcessIntentLock(options: unknown): Promise<unknown> } };
  runInContext(transformSync(selected.map((node) => node.getText(ast)).join("\n"), { loader: "ts", format: "cjs" }).code, createContext({ module, exports: module.exports,
    performance: { now: () => 0 },
    lstat: async () => { accesses++; throw Object.assign(new Error("Controlled filesystem fence"), { code: "EACCES" }); },
  }));
  await assert.rejects(module.exports.acquireProcessIntentLock({ intentsDirectory: "/synthetic", label: "fixture", timeoutMs: value }), /Controlled filesystem fence/);
  assert.equal(accesses, 1);
});

for (const platform of ["darwin", "win32"]) for (const scenario of ["remaining", "expired", "spent", "late"]) test(`intent budget fences identity oracle ${platform}:${scenario}`, async () => {
  const source = await fsPromises.readFile(new URL("./process-intent-lock.ts", import.meta.url), "utf8");
  const ast = ts.createSourceFile("process-intent-lock.ts", source, ts.ScriptTarget.Latest, true);
  const selected = ast.statements.filter((node) => ts.isFunctionDeclaration(node) && ["processIsAlive", "processStartIdentity"].includes(node.name?.text ?? ""));
  let now = scenario === "expired" ? 100 : 95;
  const env = Object.create(null) as Record<string, string>;
  Object.defineProperty(env, platform === "win32" ? "SystemRoot" : "LANG", { enumerable: true, get() {
    if (scenario === "spent") now = 100;
    return platform === "win32" ? "C:\\Windows" : "C";
  } });
  const timeouts: number[] = [];
  const module = { exports: {} as { processStartIdentity(pid: number, deadline?: number): Promise<string | null> } };
  runInContext(transformSync(selected.map((node) => node.getText(ast)).join("\n") + "\nexport { processStartIdentity };", { loader: "ts", format: "cjs" }).code,
    createContext({ module, exports: module.exports, path, windowsSystemRootEnvironment,
      process: { pid: 101, platform, env, kill() { throw new Error("Host signal forbidden"); } }, performance: { now: () => now },
      execFileAsync: async (_command: string, _args: string[], options: { timeout: number }) => {
        timeouts.push(options.timeout); if (scenario === "late") now = 100;
        return { stdout: "123456789012345678\n" };
      },
    }));
  if (scenario === "remaining") {
    assert.ok(await module.exports.processStartIdentity(101, 100));
    assert.deepEqual(timeouts, [5]);
  } else {
    await assert.rejects(module.exports.processStartIdentity(101, 100), /could not verify process identity/);
    assert.deepEqual(timeouts, scenario === "late" ? [5] : []);
  }
});

test("intent budget refuses a late Linux procfs identity", async () => {
  const source = await fsPromises.readFile(new URL("./process-intent-lock.ts", import.meta.url), "utf8");
  const ast = ts.createSourceFile("process-intent-lock.ts", source, ts.ScriptTarget.Latest, true);
  const selected = ast.statements.filter((node) => ts.isFunctionDeclaration(node) && ["processIsAlive", "processStartIdentity", "readProcessIdentityFile"].includes(node.name?.text ?? ""));
  assert.equal(selected.length, 3);
  let now = 95, reads = 0, closes = 0, opens = 0;
  const fsConstants = (await import("node:fs")).constants;
  const module = { exports: {} as { processStartIdentity(pid: number, deadline?: number): Promise<string | null> } };
  runInContext(transformSync(selected.map((node) => node.getText(ast)).join("\n") + "\nexport { processStartIdentity };", { loader: "ts", format: "cjs" }).code,
    createContext({ module, exports: module.exports, Buffer, fsConstants, process: { pid: 101, platform: "linux" }, performance: { now: () => now },
      open: async () => {
        opens++;
        now = 100;
        return { stat: async () => ({ isFile: () => true }), read: async () => { reads++; return { bytesRead: 0 }; }, close: async () => { closes++; } };
      },
    }));
  await assert.rejects(module.exports.processStartIdentity(101, 100), (error: unknown) => {
    assert.match(String(error), /could not verify process identity/);
    assert.match(String((error as Error).cause), /deadline expired/);
    return true;
  });
  assert.equal(reads, 0);
  assert.equal(opens, 1, "Do not start the companion open after expiry");
  assert.equal(closes, opens);
});

for (const phase of ["directory", "identity", "choosing", "intent"]) test(`intent budget retains cleanup when expiry occurs during ${phase}`, async () => {
  const source = await fsPromises.readFile(new URL("./process-intent-lock.ts", import.meta.url), "utf8");
  const ast = ts.createSourceFile("process-intent-lock.ts", source, ts.ScriptTarget.Latest, true);
  const names = new Set(["timeoutError", "assertBeforeDeadline", "acquireProcessIntentLock"]);
  const selected = ast.statements.filter((node) => ts.isFunctionDeclaration(node) && node.name && names.has(node.name.text));
  let now = 0, identities = 0, opens = 0, closes = 0, writes = 0;
  const files = new Set<string>(), budgets: unknown[] = [];
  const module = { exports: {} as { acquireProcessIntentLock(options: unknown): Promise<unknown> } };
  runInContext(transformSync(selected.map((node) => node.getText(ast)).join("\n"), { loader: "ts", format: "cjs" }).code,
    createContext({ module, exports: module.exports, path,
      performance: { now: () => now }, process: { pid: 101, hrtime: { bigint: () => BigInt(1) } },
      lstat: async () => { if (phase === "directory") now = 100; return {}; }, assertIntentDirectory() {},
      processStartIdentity: async (_pid: number, deadline?: number) => { identities++; budgets.push(deadline); if (phase === "identity") now = 100; return "fixture-start"; },
      identityHash: () => "a".repeat(16), randomBytes: () => Buffer.alloc(8, 1),
      open: async (file: string) => {
        opens++; files.add(file);
        if ((phase === "choosing" && opens === 1) || (phase === "intent" && opens === 2)) now = 100;
        return { writeFile: async () => { writes++; }, close: async () => { closes++; } };
      },
      removeIntent: async (file: string) => { files.delete(file); return true; },
    }));
  await assert.rejects(module.exports.acquireProcessIntentLock({ intentsDirectory: "/synthetic/intents", label: "fixture", timeoutMs: 50 }), /timed out waiting for fixture lock/);
  assert.equal(files.size, 0, "Keep ownership until all created fixture paths are removed");
  if (phase === "directory" || phase === "identity") {
    assert.equal(opens, 0, "Expired startup cannot publish a choosing marker");
    assert.equal(identities, phase === "directory" ? 0 : 1);
  } else {
    assert.equal(opens, phase === "choosing" ? 1 : 2);
    assert.equal(closes, opens);
    assert.equal(writes, phase === "choosing" ? 0 : 1, "An expired open must close without starting another write");
  }
  if (identities) assert.deepEqual(budgets, [50], "Pass the same acquisition deadline into identity lookup");
});

test("intent budget limits an owned execFile fixture to the remaining acquisition window", { timeout: 5000 }, async () => {
  const { execFile } = await import("node:child_process");
  const source = await fsPromises.readFile(new URL("./process-intent-lock.ts", import.meta.url), "utf8");
  const ast = ts.createSourceFile("process-intent-lock.ts", source, ts.ScriptTarget.Latest, true);
  const selected = ast.statements.filter((node) => ts.isFunctionDeclaration(node) && ["processIsAlive", "processStartIdentity"].includes(node.name?.text ?? ""));
  const module = { exports: {} as { processStartIdentity(pid: number, deadline?: number): Promise<string | null> } };
  let fallbackFired = false, suppliedTimeout = Infinity;
  runInContext(transformSync(selected.map((node) => node.getText(ast)).join("\n") + "\nexport { processStartIdentity };", { loader: "ts", format: "cjs" }).code,
    createContext({ module, exports: module.exports, performance,
      process: { pid: 101, platform: "darwin", env: {}, kill(pid: number, signal: number) { assert.equal(pid, 202); assert.equal(signal, 0); } },
      execFileAsync: async (_command: string, _args: string[], options: { timeout: number }) => new Promise((resolve, reject) => {
        suppliedTimeout = options.timeout;
        const env = Object.create(null) as NodeJS.ProcessEnv;
        env.HOME = "/nonexistent-cave-budget-fixture-home";
        let guard: ReturnType<typeof setTimeout> | undefined;
        const owned = execFile(process.execPath, ["-e", "process.on('SIGTERM',()=>{});setInterval(()=>{},1000)"], { ...options, env, encoding: "utf8" }, (error, stdout, stderr) => {
          clearTimeout(guard);
          if (error) reject(Object.assign(error, { stdout, stderr })); else resolve({ stdout, stderr });
        });
        guard = setTimeout(() => { fallbackFired = true; owned.kill("SIGKILL"); }, 1500);
      }),
    }));
  await assert.rejects(module.exports.processStartIdentity(202, performance.now() + 500), (error: unknown) => {
    assert.match(String(error), /could not verify process identity/);
    assert.equal((error as Error & { cause?: { signal?: string } }).cause?.signal, "SIGKILL");
    return true;
  });
  assert.ok(suppliedTimeout > 0 && suppliedTimeout <= 500);
  assert.equal(fallbackFired, false, "The acquisition budget must stop the child before the safety fallback");
});

async function linuxIdentityReaderFixture(scenario: string) {
  const source = await fsPromises.readFile(new URL("./process-intent-lock.ts", import.meta.url), "utf8");
  const ast = ts.createSourceFile("process-intent-lock.ts", source, ts.ScriptTarget.Latest, true);
  const selected = ast.statements.filter((node) => ts.isFunctionDeclaration(node) && ["processIsAlive", "processStartIdentity", "readProcessIdentityFile"].includes(node.name?.text ?? ""));
  const fields = Array.from({ length: 20 }, (_, index) => index === 0 ? "S" : index === 19 ? "123" : "0").join(" ");
  let stat = Buffer.concat([Buffer.from("101 (工具 ) "), Buffer.from([0xff]), Buffer.from(") " + fields + "\n")]);
  let boot = Buffer.from("12345678-1234-1234-1234-123456789abc\n");
  if (scenario === "stat overflow") stat = Buffer.concat([stat, Buffer.alloc(65536, 0x20)]);
  if (scenario === "boot overflow") boot = Buffer.concat([boot, Buffer.alloc(256, 0x20)]);
  let opens = 0, closes = 0, reads = 0, now = 0;
  let releaseCompanion: (() => void) | undefined;
  const lengths: number[] = [];
  const fsConstants = (await import("node:fs")).constants;
  const module = { exports: {} as { processStartIdentity(pid: number, deadline?: number): Promise<string | null> } };
  runInContext(transformSync(selected.map((node) => node.getText(ast)).join("\n") + "\nexport { processStartIdentity };", { loader: "ts", format: "cjs" }).code,
    createContext({ module, exports: module.exports, Buffer, fsConstants,
      process: { pid: 101, platform: "linux" }, performance: { now: () => now },
      readFile: async (file: string) => (file.endsWith("/stat") ? stat : boot).toString("utf8"),
      open: async (file: string, flags: number) => {
        opens++;
        assert.ok((flags & fsConstants.O_NOFOLLOW) !== 0);
        assert.ok((flags & fsConstants.O_NONBLOCK) !== 0);
        if (scenario === "late open") now = 100;
        const bytes = file.endsWith("/stat") ? stat : boot;
        let position = 0;
        return {
          stat: async () => ({ isFile: () => scenario !== "non-regular", size: 0 }),
          read: async (buffer: Buffer, offset: number, length: number) => {
            reads++; lengths.push(buffer.length);
            if (scenario === "companion pending" && file.endsWith("/stat") && position === 0) {
              await new Promise<void>((resolve) => { releaseCompanion = resolve; });
            }
            if (scenario === "read failure") throw new Error("Synthetic read failure");
            if (scenario === "malformed count") return { bytesRead: length + 1 };
            const count = Math.min(7, length, bytes.length - position);
            bytes.copy(buffer, offset, position, position + count); position += count;
            return { bytesRead: count };
          },
          close: async () => { closes++; if (scenario === "close failure" || (scenario === "companion pending" && !file.endsWith("/stat"))) throw new Error("Synthetic close failure"); },
        };
      },
    }));
  return { run: () => module.exports.processStartIdentity(101, 100), counters: () => ({ opens, closes, reads, lengths }), releaseCompanion: () => { assert.ok(releaseCompanion); releaseCompanion(); } };
}

for (const scenario of ["short reads", "stat overflow", "boot overflow", "non-regular", "late open", "read failure", "malformed count", "close failure"]) test(`intent Linux identity reader enforces descriptor and byte contracts: ${scenario}`, async () => {
  const h = await linuxIdentityReaderFixture(scenario);
  if (scenario === "short reads") assert.equal(await h.run(), "linux:12345678-1234-1234-1234-123456789abc:123");
  else await assert.rejects(h.run(), /could not verify process identity/);
  const counts = h.counters();
  if (counts.opens) {
    assert.equal(counts.closes, counts.opens, "Every opened identity descriptor must be closed");
    assert.ok(counts.lengths.every((size) => size <= 65537));
    if (scenario === "non-regular" || scenario === "late open") assert.equal(counts.reads, 0);
  }
});


test("intent Linux identity waits for companion reader ownership after failure", async () => {
  const h = await linuxIdentityReaderFixture("companion pending");
  let settled = false;
  const pending = h.run().then((value) => { settled = true; return value; }, (error: unknown) => { settled = true; return error; });
  let outcome: unknown;
  try {
    await new Promise<void>((resolve) => setImmediate(resolve));
    assert.equal(h.counters().opens, 2);
    assert.equal(h.counters().closes, 1);
    assert.equal(settled, false, "A failed read must not abandon its pending companion");
  } finally { h.releaseCompanion(); outcome = await pending; }
  assert.match(String(outcome), /could not verify process identity/);
  assert.equal(h.counters().closes, 2);
});
