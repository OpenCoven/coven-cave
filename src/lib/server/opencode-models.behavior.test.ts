// Exercise the production boundary without launching OpenCode or reading Vault.
import assert from "node:assert/strict";
import { EventEmitter, getEventListeners } from "node:events";
import { readFileSync } from "node:fs";
import { PassThrough } from "node:stream";
import { test } from "node:test";
import { createContext as nativeCreateContext, runInContext } from "node:vm";
function createContext(globals: Record<string, unknown>) { return nativeCreateContext({ performance, ...globals }); }
import { StringDecoder } from "node:string_decoder";
import path from "node:path";
import { spawn as spawnFixture, type ChildProcess } from "node:child_process";
import { transformSync } from "esbuild";
import { terminateProcessTree } from "../process-execution.ts";

const code = transformSync(readFileSync(new URL("./opencode-models.ts", import.meta.url), "utf8"), { loader: "ts", format: "cjs" }).code;
const turn = () => new Promise<void>((resolve) => setImmediate(resolve));
const model = "provider/工具-model";
type ListModels = (familiar?: string | null, options?: { signal?: AbortSignal }) => Promise<unknown[]>;

function harness(options: { cleanup?: () => Promise<boolean>; preparationMs?: number; platform?: string; ready?: boolean; spawnError?: boolean } = {}) {
  const child = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough(), pid: 12345, kill: () => true });
  let clock = 0;
  const delays: number[] = [];
  const timers = new Set<() => void>();
  const launches: unknown[][] = [];
  const cleaned: unknown[] = [];
  const scopes: unknown[] = [];
  const parsed: string[] = [];
  const env = { PATH: "/fixture path/工具", HOME: "/fixture home" };
  const command = "/fixture path/工具/opencode";
  const modules: Record<string, unknown> = {
    "node:child_process": { spawn: (...args: unknown[]) => { launches.push(args); if (options.spawnError) throw new Error("private path"); return child; } },
    "node:string_decoder": { StringDecoder },
    "@/lib/opencode-bin": {
      openCodeSpawnEnv: (scope: unknown) => { clock += options.preparationMs ?? 0; scopes.push(scope); return env; },
      openCodeLaunch: (args: string[]) => ({ command, args }),
      openCodeAvailabilityProbe: () => ({}),
    },
    "@/lib/runtime-availability": { evaluateRuntimeAvailability: () => ({ state: options.ready === false ? "missing" : "ready" }) },
    "@/lib/opencode-models": { parseOpenCodeModels: (value: string) => { parsed.push(value); return [{ id: value.trim() }]; } },
    "@/lib/process-execution": { terminateProcessTree: async (owned: unknown) => { cleaned.push(owned); return options.cleanup ? options.cleanup() : true; } },
  };
  const module = { exports: {} as { listOpenCodeModels: ListModels } };
  runInContext(code, createContext({ module, exports: module.exports, Buffer, performance: { now: () => clock }, process: { platform: options.platform ?? "darwin" },
    require(name: string) { assert.ok(name in modules, `unexpected import ${name}`); return modules[name]; },
    setTimeout(fn: () => void, milliseconds: number) { delays.push(milliseconds); timers.add(fn); return fn; }, clearTimeout(fn: () => void) { timers.delete(fn); },
  }));
  return { advance(ms: number) { clock += ms; }, delays, child, timers, launches, cleaned, scopes, env, command, parsed, list: module.exports.listOpenCodeModels };
}

test("OpenCode uses a scoped environment, fixed array arguments and owned POSIX group", async () => {
  const h = harness();
  const result = h.list("sage");
  const [command, args, options] = h.launches[0] as [string, string[], Record<string, unknown>];
  assert.equal(command, h.command);
  assert.equal(JSON.stringify(args), '["models"]');
  assert.deepEqual(h.scopes, ["sage"]);
  assert.equal(options.env, h.env);
  assert.equal(options.shell, false);
  assert.equal(options.detached, true);
  assert.equal(JSON.stringify(options.stdio), '["ignore","pipe","ignore"]');
  const encoded = Buffer.from(model + "\n");
  const split = encoded.indexOf(Buffer.from("工具")) + 1;
  h.child.stdout.write(encoded.subarray(0, split));
  h.child.stdout.write(encoded.subarray(split));
  h.child.emit("close", 0);
  assert.equal(JSON.stringify(await result), JSON.stringify([{ id: model }]));
  assert.deepEqual(h.cleaned, [h.child]);
  assert.equal(h.timers.size, 0);
});

test("OpenCode timeout waits for tree cleanup and rejects a late successful close", async () => {
  let release!: (value: boolean) => void;
  const pending = new Promise<boolean>((resolve) => { release = resolve; });
  const h = harness({ cleanup: () => pending });
  let settled = false;
  const result = h.list().then((value) => { settled = true; return value; });
  for (const timer of [...h.timers]) timer();
  h.child.stdout.write(model);
  h.child.emit("close", 0);
  await turn();
  assert.deepEqual(h.cleaned, [h.child]);
  assert.equal(settled, false);
  release(true);
  assert.equal((await result).length, 0);
  assert.equal(h.parsed.length, 0);
  assert.equal(h.timers.size, 0);
});

test("OpenCode rejects output over the byte budget and cleans once", async () => {
  const h = harness();
  const result = h.list();
  h.child.stdout.write(Buffer.alloc(512 * 1024, 0x61));
  h.child.stdout.write(Buffer.from("é"));
  h.child.stdout.write(Buffer.alloc(1024));
  h.child.emit("close", 0);
  assert.equal((await result).length, 0);
  assert.deepEqual(h.cleaned, [h.child]);
  assert.equal(h.timers.size, 0);
  assert.equal(h.parsed.length, 0);
});

test("invalid UTF-8 cannot expand the decoded inventory beyond its byte budget", async () => {
  const h = harness();
  const result = h.list();
  h.child.stdout.write(Buffer.alloc(256 * 1024, 0xff));
  h.child.emit("close", 0);
  assert.equal((await result).length, 0);
  assert.equal(h.parsed.length, 0);
  assert.deepEqual(h.cleaned, [h.child]);
});

test("OpenCode request cancellation owns cleanup and removes its listener", async () => {
  const h = harness();
  const controller = new AbortController();
  const result = h.list("sage", { signal: controller.signal });
  controller.abort();
  // A close cannot turn cancellation into a live inventory.
  h.child.stdout.write(model);
  h.child.emit("close", 0);
  assert.equal((await result).length, 0);
  assert.deepEqual(h.cleaned, [h.child]);
  assert.equal(h.timers.size, 0);
  assert.equal(getEventListeners(controller.signal, "abort").length, 0);
  const before = harness();
  const aborted = before.list("sage", { signal: controller.signal });
  // Release the legacy implementation in the failing-first run.
  before.child.emit("close", 0);
  await aborted;
  assert.equal(before.launches.length, 0);
  assert.equal(before.scopes.length, 0);
});

test("failed or rejected cleanup cannot certify an inventory", async () => {
  for (const cleanup of [async () => false, async () => { throw new Error("cleanup failed"); }]) {
    const h = harness({ cleanup });
    const result = h.list();
    h.child.stdout.write(model);
    h.child.emit("close", 0);
    assert.equal((await result).length, 0);
    assert.deepEqual(h.cleaned, [h.child]);
  }
});

test("cancellation during successful-close cleanup suppresses the inventory", async () => {
  let release!: (value: boolean) => void;
  const pending = new Promise<boolean>((resolve) => { release = resolve; });
  const h = harness({ cleanup: () => pending });
  const controller = new AbortController();
  const result = h.list("sage", { signal: controller.signal });
  h.child.stdout.write(model);
  h.child.emit("close", 0);
  controller.abort();
  release(true);
  assert.equal((await result).length, 0);
  assert.deepEqual(h.cleaned, [h.child]);
  assert.equal(getEventListeners(controller.signal, "abort").length, 0);
});

test("Windows launch is not detached and async errors settle once", async () => {
  const h = harness({ platform: "win32" });
  const result = h.list();
  assert.equal((h.launches[0][2] as Record<string, unknown>).detached, false);
  h.child.emit("error", new Error("private path"));
  h.child.emit("close", 0);
  assert.equal((await result).length, 0);
  assert.deepEqual(h.cleaned, [h.child]);
  assert.equal(h.timers.size, 0);
});

test("successful Windows close preserves inventory without taskkilling an exited PID", async () => {
  const h = harness({ platform: "win32", cleanup: async () => false });
  const result = h.list();
  h.child.stdout.write(model);
  h.child.emit("close", 0);
  assert.equal(JSON.stringify(await result), JSON.stringify([{ id: model }]));
  assert.equal(h.cleaned.length, 0);
  assert.equal(h.timers.size, 0);
});

test("missing runtime and synchronous spawn failures stay unavailable without a live timer", async () => {
  for (const options of [{ ready: false }, { spawnError: true }]) {
    const h = harness(options);
    assert.equal((await h.list()).length, 0);
    assert.equal(h.cleaned.length, 0);
    assert.equal(h.timers.size, 0);
  }
});

for (const reason of ["timeout", "cancellation"] as const) test(`real ${process.platform} ${reason} reaps the OpenCode fixture and its descendant`, { timeout: 10000 }, async (t) => {
  let child: ChildProcess | undefined;
  let deadline: (() => void) | undefined;
  let ready!: (pid: number) => void;
  const spawned = new Promise<number>((resolve) => { ready = resolve; });
  const program = 'const {spawn}=require("node:child_process"); const c=spawn(process.execPath,["-e","setInterval(()=>{},1000)"],{stdio:"ignore"}); process.stdout.write(String(c.pid)+"\\n"); setInterval(()=>{},1000);';
  const modules: Record<string, unknown> = {
    "node:child_process": { spawn: (_command: string, _args: string[], options: Parameters<typeof spawnFixture>[2]) => {
      child = spawnFixture(process.execPath, ["-e", program], options);
      child.stdout!.once("data", (chunk: Buffer) => ready(Number(chunk.toString().trim())));
      return child;
    } },
    "node:string_decoder": { StringDecoder },
    "@/lib/opencode-bin": {
      openCodeSpawnEnv: () => ({ HOME: "/nonexistent-cave-fixture-home", PATH: "/nonexistent-cave-fixture-path",
        ...(process.env.SYSTEMROOT ? { SYSTEMROOT: process.env.SYSTEMROOT } : {}),
        ...(process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {}),
      }),
      openCodeLaunch: () => ({ command: process.execPath, args: [] }), openCodeAvailabilityProbe: () => ({}),
    },
    "@/lib/runtime-availability": { evaluateRuntimeAvailability: () => ({ state: "ready" }) },
    "@/lib/opencode-models": { parseOpenCodeModels: () => { throw new Error("timeout must not parse output"); } },
    "@/lib/process-execution": { terminateProcessTree },
  };
  const module = { exports: {} as { listOpenCodeModels: ListModels } };
  runInContext(code, createContext({ module, exports: module.exports, Buffer, process: { platform: process.platform },
    require(name: string) { assert.ok(name in modules, `unexpected import ${name}`); return modules[name]; },
    setTimeout(fn: () => void) { deadline = fn; return fn; }, clearTimeout() {},
  }));
  t.after(async () => { if (child) await terminateProcessTree(child); });
  const controller = new AbortController();
  const result = module.exports.listOpenCodeModels(undefined, { signal: controller.signal });
  const descendant = await spawned;
  assert.ok(Number.isSafeInteger(descendant) && descendant > 0);
  assert.ok(child?.pid);
  process.kill(descendant, 0);
  if (reason === "timeout") deadline!();
  else controller.abort();
  assert.equal((await result).length, 0);
  // The OS can retain a dying orphan PID briefly after the helper returns
  // false (macOS EPERM during exit). Observe actual absence within a finite
  // reap window; this does not turn a failed helper result into success.
  for (const pid of [child.pid, descendant]) {
    const reapDeadline = Date.now() + 1_000;
    for (;;) {
      try { process.kill(pid, 0); }
      catch (error) { assert.equal((error as NodeJS.ErrnoException).code, "ESRCH"); break; }
      assert.ok(Date.now() < reapDeadline, `owned fixture PID ${pid} survived the reap observation deadline`);
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
  }
});

// Compose both production modules while denying all host process operations.
test("OpenCode actual shared cleanup keeps normal POSIX models usable", async () => {
  const helperCode = transformSync(readFileSync(new URL("../process-execution.ts", import.meta.url), "utf8"), { loader: "ts", format: "cjs" }).code;
  const helper = { exports: {} as { terminateProcessTree(child: unknown): Promise<boolean> } };
  let signalAttempts = 0;
  runInContext(helperCode, createContext({ module: helper, exports: helper.exports, Buffer, setTimeout, clearTimeout,
    process: { platform: "darwin", env: {}, kill() { signalAttempts++; throw new Error("Host signals forbidden in this fixture"); } },
    require(name: string) {
      if (name === "node:child_process") return { spawn() { throw new Error("Host launch forbidden"); } };
      if (name === "node:path") return path;
      if (name === "node:string_decoder") return { StringDecoder };
      if (name === "./ansi.ts") return { stripAnsi: (value: string) => value };
      if (name === "./secret-redaction.ts") return { redactSecretText: (value: string) => value };
      throw new Error(`unexpected helper import ${name}`);
    },
  }));
  const h = harness({ cleanup: () => helper.exports.terminateProcessTree(h.child) });
  const pending = h.list("sage");
  h.child.stdout.write(model + "\n");
  Object.assign(h.child, { exitCode: 0, signalCode: null });
  h.child.emit("close", 0);
  const result = await pending;
  assert.equal(signalAttempts, 0);
  assert.equal(h.timers.size, 0);
  assert.equal(JSON.stringify(result), JSON.stringify([{ id: model }]), "Normal model output must remain usable after ownership-safe tree cleanup");
});

for (const platform of ["darwin", "win32"]) test(`OpenCode ${platform} stdout probe stream failure joins one cleanup`, async () => {
  let release!: (complete: boolean) => void;
  const cleanup = new Promise<boolean>((resolve) => { release = resolve; });
  const h = harness({ platform, cleanup: () => cleanup });
  let settled = false;
  const result = h.list().then((value) => { settled = true; return value; });
  h.child.stdout.write(model);
  const faults: unknown[] = [];
  for (let i = 0; i < 2; i++) { try { h.child.stdout.emit("error", new Error("synthetic transport failure")); } catch (error) { faults.push(error); } }
  const cleanupBeforeClose = h.cleaned.length;
  h.child.emit("close", 0);
  await turn();
  const beforeCleanup = settled;
  release(true);
  const value = await result;
  assert.deepEqual(faults, []);
  assert.equal(cleanupBeforeClose, 1);
  assert.equal(beforeCleanup, false);
  assert.deepEqual(h.cleaned, [h.child]);
  assert.equal(JSON.stringify(value), "[]");
  assert.deepEqual(h.parsed, []);
  assert.equal(h.timers.size, 0);
});

for (const platform of ["darwin", "win32"]) test("OpenCode " + platform + " admitted signal listener is removed after options mutation", async () => {
  const h = harness({ platform }), admitted = new AbortController(), replacement = new AbortController();
  const options = { signal: admitted.signal };
  const result = h.list("sage", options);
  options.signal = replacement.signal;
  h.child.stdout.write(model); h.child.emit("close", 0);
  const value = await result;
  assert.equal(value.length, 1);
  assert.equal(getEventListeners(admitted.signal, "abort").length, 0);
  assert.equal(getEventListeners(replacement.signal, "abort").length, 0);
});
for (const platform of ["darwin", "win32"]) test("OpenCode " + platform + " admitted signal ignores an aborted replacement", async () => {
  const h = harness({ platform }), admitted = new AbortController(), replacement = new AbortController();
  const options = { signal: admitted.signal };
  const result = h.list("sage", options);
  replacement.abort(); options.signal = replacement.signal;
  h.child.stdout.write(model); h.child.emit("close", 0);
  const value = await result;
  assert.equal(value.length, 1);
  assert.equal(getEventListeners(admitted.signal, "abort").length, 0);
});
test("OpenCode admitted signal still refuses cancellation during pending cleanup after options mutation", async () => {
  let release!: (complete: boolean) => void;
  const cleanup = new Promise<boolean>((resolve) => { release = resolve; });
  const h = harness({ cleanup: () => cleanup }), admitted = new AbortController();
  const options = { signal: admitted.signal };
  const result = h.list("sage", options);
  h.child.stdout.write(model); h.child.emit("close", 0);
  options.signal = new AbortController().signal; admitted.abort(); release(true);
  const value = await result;
  assert.equal(value.length, 0);
  assert.equal(getEventListeners(admitted.signal, "abort").length, 0);
  assert.equal(h.timers.size, 0);
});

for (const platform of ["darwin", "win32"]) for (const elapsed of [8000, 8001]) test(`OpenCode ${platform} elapsed probe deadline refuses close at ${elapsed}ms`, async () => {
  const h = harness({ platform });
  const result = h.list("sage");
  h.child.stdout.write(model); h.advance(elapsed); h.child.emit("close", 0);
  const value = await result;
  assert.equal(value.length, 0);
  assert.equal(h.timers.size, 0);
});
for (const platform of ["darwin", "win32"]) test(`OpenCode ${platform} elapsed probe deadline preserves a timely close`, async () => {
  const h = harness({ platform });
  const result = h.list("sage");
  h.child.stdout.write(model); h.advance(7999); h.child.emit("close", 0);
  const value = await result;
  assert.equal(value.length, 1);
  assert.equal(h.timers.size, 0);
});
test("OpenCode elapsed probe deadline includes prelaunch environment preparation", async () => {
  const h = harness({ preparationMs: 8001 });
  const result = h.list("sage");
  h.child.stdout.write(model); h.child.emit("close", 0);
  const value = await result;
  assert.equal(h.launches.length, 0);
  assert.equal(value.length, 0);
});
test("OpenCode elapsed probe deadline refuses success after pending cleanup crosses expiry", async () => {
  let release!: (complete: boolean) => void;
  const cleanup = new Promise<boolean>((resolve) => { release = resolve; });
  const h = harness({ cleanup: () => cleanup });
  const result = h.list("sage");
  h.child.stdout.write(model); h.child.emit("close", 0);
  h.advance(8000); release(true);
  const value = await result;
  assert.equal(value.length, 0);
  assert.equal(h.timers.size, 0);
});
test("OpenCode elapsed probe deadline funds only the remaining timer budget", async () => {
  const h = harness({ preparationMs: 100 });
  const result = h.list("sage");
  h.child.stdout.write(model); h.child.emit("close", 0);
  const value = await result;
  assert.equal(value.length, 1);
  assert.equal(h.delays[0], 7900);
});
