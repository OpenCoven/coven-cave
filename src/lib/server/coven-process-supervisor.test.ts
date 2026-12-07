import assert from "node:assert/strict";
import test from "node:test";
import { once } from "node:events";
import { chmodSync, mkdirSync, mkdtempSync, writeFileSync, readFileSync, constants as fsConstants } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createContext, runInContext } from "node:vm";
import { transformSync } from "esbuild";
import {
  COVEN_PROCESS_SUPERVISOR_PROTOCOL,
  CovenProcessSupervisorUnavailableError,
  resolveCovenProcessSupervisorCommand,
  validatedNativeCovenPath,
} from "./coven-process-supervisor.ts";

const TMP = mkdtempSync(path.join(tmpdir(), "coven-process-supervisor-"));
const NATIVE = path.join(TMP, process.platform === "win32" ? "coven.exe" : "coven");
const magic = process.platform === "win32"
  ? Buffer.from([0x4d, 0x5a, 0, 0])
  : process.platform === "darwin"
    ? Buffer.from([0xfe, 0xed, 0xfa, 0xcf])
    : Buffer.from([0x7f, 0x45, 0x4c, 0x46]);
writeFileSync(NATIVE, Buffer.concat([magic, Buffer.from("fixture")]));
chmodSync(NATIVE, 0o755);

test("machine-path output accepts only one absolute native Coven executable", () => {
  assert.equal(validatedNativeCovenPath(`${NATIVE}\n`), NATIVE);
  assert.equal(validatedNativeCovenPath(NATIVE), null, "missing protocol newline is rejected");
  assert.equal(validatedNativeCovenPath(`${NATIVE}\r\n`), null, "CRLF is not the exact wrapper contract");
  assert.equal(validatedNativeCovenPath(`${NATIVE}\n${NATIVE}\n`), null, "extra output cannot become argv");
  assert.equal(validatedNativeCovenPath(`relative/${path.basename(NATIVE)}\n`), null);
  assert.equal(validatedNativeCovenPath(`${path.join(TMP, "not-coven")}\n`), null);

  const scriptDir = path.join(TMP, "script-provider");
  mkdirSync(scriptDir);
  const script = path.join(scriptDir, process.platform === "win32" ? "coven.exe" : "coven");
  writeFileSync(script, "#!/bin/sh\nexit 0\n");
  chmodSync(script, 0o755);
  assert.equal(validatedNativeCovenPath(`${script}\n`), null, "a script cannot impersonate the native owner");
});

test("an already-native Coven path bypasses the npm wrapper and uses exact supervisor argv", async () => {
  let probes = 0;
  const resolved = await resolveCovenProcessSupervisorCommand({
    launchCommand: () => ({ command: NATIVE, fixedArgs: [] }),
    execFileImpl: (() => { probes += 1; throw new Error("must not probe"); }) as never,
  });
  assert.equal(probes, 0);
  assert.deepEqual(resolved, {
    command: NATIVE,
    fixedArgs: ["process-supervisor", "--protocol", COVEN_PROCESS_SUPERVISOR_PROTOCOL],
  });
});

test("the npm wrapper is only a bounded machine-path oracle", async () => {
  const wrapper = path.join(TMP, "print-native-path.cjs");
  writeFileSync(wrapper, `
if (process.argv.length !== 3 || process.argv[2] !== "--print-native-binary-path") process.exit(19);
process.stdout.write(${JSON.stringify(`${NATIVE}\n`)});
`);
  const resolved = await resolveCovenProcessSupervisorCommand({
    launchCommand: () => ({ command: process.execPath, fixedArgs: [wrapper] }),
    env: { ...process.env },
  });
  assert.deepEqual(resolved, {
    command: NATIVE,
    fixedArgs: ["process-supervisor", "--protocol", COVEN_PROCESS_SUPERVISOR_PROTOCOL],
  });
});

test("unsupported, ambiguous, and malformed providers fail closed", async () => {
  const unsupported = path.join(TMP, "unsupported-wrapper.cjs");
  writeFileSync(unsupported, "process.exit(2);\n");
  await assert.rejects(
    resolveCovenProcessSupervisorCommand({
      launchCommand: () => ({ command: process.execPath, fixedArgs: [unsupported] }),
      env: { ...process.env },
    }),
    CovenProcessSupervisorUnavailableError,
  );

  const noisy = path.join(TMP, "noisy-wrapper.cjs");
  writeFileSync(noisy, `process.stdout.write(${JSON.stringify(`${NATIVE}\nextra\n`)});\n`);
  await assert.rejects(
    resolveCovenProcessSupervisorCommand({
      launchCommand: () => ({ command: process.execPath, fixedArgs: [noisy] }),
      env: { ...process.env },
    }),
    CovenProcessSupervisorUnavailableError,
  );

  const warning = path.join(TMP, "warning-wrapper.cjs");
  writeFileSync(warning, `
process.stdout.write(${JSON.stringify(`${NATIVE}\n`)});
process.stderr.write("not the machine-readable provider contract\\n");
`);
  await assert.rejects(
    resolveCovenProcessSupervisorCommand({
      launchCommand: () => ({ command: process.execPath, fixedArgs: [warning] }),
      env: { ...process.env },
    }),
    CovenProcessSupervisorUnavailableError,
  );

  await assert.rejects(
    resolveCovenProcessSupervisorCommand({
      launchCommand: () => ({
        command: process.platform === "win32" ? "coven.cmd" : "coven",
        fixedArgs: [],
        unresolvedWindowsShim: true,
      }),
    }),
    CovenProcessSupervisorUnavailableError,
  );
});

test("native-path wrapper refusal settles when its owned wrapper ignores TERM", { timeout: 10000 }, async () => {
  const { execFile } = await import("node:child_process");
  const { setTimeout: delay } = await import("node:timers/promises");
  const wrapper = path.join(TMP, "term-resistant-owned-wrapper.cjs");
  writeFileSync(wrapper, "process.on('SIGTERM', () => {}); process.stderr.write('ready\\n'); setInterval(() => {}, 1000);\n");
  let child: ReturnType<typeof execFile> | undefined;
  let closed: Promise<void> = Promise.resolve();
  let fence: ReturnType<typeof setTimeout> | undefined;
  const env = Object.create(null) as NodeJS.ProcessEnv;
  const pending = resolveCovenProcessSupervisorCommand({
    launchCommand: () => ({ command: process.execPath, fixedArgs: [wrapper] }),
    env,
    execFileImpl: ((...args: unknown[]) => {
      child = Reflect.apply(execFile, undefined, args) as ReturnType<typeof execFile>;
      closed = new Promise<void>((resolve) => child!.once("close", () => resolve()));
      return child;
    }) as typeof execFile,
  }).then(() => "unexpected-success", (error: unknown) => error instanceof CovenProcessSupervisorUnavailableError ? "expected-refusal" : "wrong-error");
  let settledWithinBudget = false;
  try {
    assert.ok(child?.stderr);
    await once(child.stderr, "data", { signal: AbortSignal.timeout(2000) });
    settledWithinBudget = await new Promise<boolean>((resolve) => {
      fence = setTimeout(() => resolve(false), 3200);
      void pending.then(() => resolve(true));
    });
  } finally {
    if (fence) clearTimeout(fence);
    // Only the retained direct fixture handle; no numeric/group PID signalling.
    if (child && child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
    await Promise.race([closed, delay(1000, undefined, { ref: false }).then(() => { throw new Error("Owned wrapper did not reap"); })]);
  }
  assert.equal(settledWithinBudget, true, "Default TERM timeout cannot bound a wrapper that ignores TERM");
  assert.equal(await pending, "expected-refusal");
});

test("native path validation refuses lossy UTF-16 paths while preserving valid Unicode", () => {
  const directory = path.join(TMP, "utf16-\ufffd");
  mkdirSync(directory);
  const native = path.join(directory, path.basename(NATIVE));
  writeFileSync(native, Buffer.concat([magic, Buffer.from("fixture")]));
  chmodSync(native, 0o755);
  assert.equal(validatedNativeCovenPath(`${native}\n`), native);
  const malformed = native.replace("utf16-\ufffd", "utf16-\ud800");
  assert.equal(validatedNativeCovenPath(`${malformed}\n`), null, "An unpaired surrogate must not select the replacement-character file");
});

test("native wrapper refuses lossy UTF-8 bytes while preserving valid Unicode", async () => {
  const prefix = path.join(TMP, "utf8-");
  const directory = `${prefix}\ufffd`;
  mkdirSync(directory);
  const native = path.join(directory, path.basename(NATIVE));
  writeFileSync(native, Buffer.concat([magic, Buffer.from("fixture")]));
  chmodSync(native, 0o755);
  const wrapper = path.join(TMP, "owned-native-path-bytes.cjs");
  const malformed = Buffer.concat([Buffer.from(prefix), Buffer.from([0xff]), Buffer.from(`${path.sep}${path.basename(NATIVE)}\n`)]);
  writeFileSync(wrapper, `process.stdout.write(Buffer.from(${JSON.stringify(Array.from(malformed))}));\n`);
  const env = Object.create(null) as NodeJS.ProcessEnv;
  const dependencies = { launchCommand: () => ({ command: process.execPath, fixedArgs: [wrapper] }), env };
  await assert.rejects(resolveCovenProcessSupervisorCommand(dependencies), CovenProcessSupervisorUnavailableError);
  // The actual replacement character is a valid filename; reject malformed
  // encodings rather than banning a legitimate Unicode path component.
  writeFileSync(wrapper, `process.stdout.write(${JSON.stringify(`${native}\n`)});\n`);
  assert.equal((await resolveCovenProcessSupervisorCommand(dependencies)).command, native);
  const withBom = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(`${native}\n`)]);
  writeFileSync(wrapper, `process.stdout.write(Buffer.from(${JSON.stringify(Array.from(withBom))}));\n`);
  await assert.rejects(resolveCovenProcessSupervisorCommand(dependencies), CovenProcessSupervisorUnavailableError);
});

// Model a path changing from a regular executable to a FIFO before open.
// No filesystem object is opened and no potentially blocking operation runs.
test("native magic validation checks the opened descriptor before reading", () => {
  const code = transformSync(readFileSync(new URL("./coven-process-supervisor.ts", import.meta.url), "utf8"), { loader: "ts", format: "cjs" }).code;
  const module = { exports: {} as { validatedNativeCovenPath(value: string, platform: string): string | null } };
  let descriptorChecks = 0, reads = 0, closes = 0;
  let openFlags: unknown;
  const modules: Record<string, unknown> = {
    "node:child_process": { execFile() { throw new Error("Host launch forbidden"); } },
    "node:path": path,
    "node:fs": {
      constants: fsConstants,
      statSync: () => ({ isFile: () => true }),
      accessSync() {},
      openSync(_file: string, flags: unknown) { openFlags = flags; return 42; },
      fstatSync(fd: number) { assert.equal(fd, 42); descriptorChecks++; return { isFile: () => false }; },
      readSync(_fd: number, buffer: Buffer) { reads++; buffer.set([0xfe, 0xed, 0xfa, 0xcf]); return 4; },
      closeSync(fd: number) { assert.equal(fd, 42); closes++; },
    },
    "../coven-bin.ts": {},
    "../harness-spawn-env.ts": {},
    "../utf16.ts": { hasUnpairedUtf16Surrogate: () => false },
  };
  runInContext(code, createContext({ module, exports: module.exports, Buffer,
    require(name: string) { assert.ok(name in modules, `unexpected import ${name}`); return modules[name]; },
  }));
  assert.equal(module.exports.validatedNativeCovenPath("/fixture/coven\n", "darwin"), null, "A path stat cannot qualify a different opened descriptor");
  assert.equal(descriptorChecks, 1);
  assert.equal(reads, 0, "Never read a non-regular opened descriptor");
  assert.equal(closes, 1);
  assert.equal(typeof openFlags, "number");
  assert.ok((Number(openFlags) & fsConstants.O_NONBLOCK) !== 0, "Path replacement must not block open on a FIFO");
});
