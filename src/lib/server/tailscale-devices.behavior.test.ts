// Run the actual boundary with synthetic children; never invoke Tailscale/Vault.
import assert from "node:assert/strict";
import { EventEmitter, getEventListeners, once } from "node:events";
import { readFileSync } from "node:fs";
import { PassThrough } from "node:stream";
import path from "node:path";
import { StringDecoder } from "node:string_decoder";
import { test } from "node:test";
import { createContext as nativeCreateContext, runInContext } from "node:vm";
function createContext(globals: Record<string, unknown>) { return nativeCreateContext({ performance, ...globals }); }
import { transformSync } from "esbuild";
import { spawn as spawnFixture, type ChildProcess } from "node:child_process";
import { terminateProcessTree } from "../process-execution.ts";

const code = transformSync(readFileSync(new URL("./tailscale-devices.ts", import.meta.url), "utf8"), { loader: "ts", format: "cjs" }).code;
const turn = () => new Promise<void>((resolve) => setImmediate(resolve));
type Result = { ok: boolean; reason?: string; devices?: { name: string }[] };
type Load = (timeout?: number, options?: { signal?: AbortSignal }) => Promise<Result>;
const unavailable = { ok: false, reason: "Tailscale status unavailable" };
const payload = JSON.stringify({ Self: { HostName: "工具 computer" } });

function harness(config: { cleanup?: () => Promise<boolean>; preparationMs?: number; platform?: string; throwSpawn?: boolean; throwEnv?: boolean } = {}) {
  const child = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough(), pid: 12345 });
  const launches: unknown[][] = [];
  const cleaned: unknown[] = [];
  let clock = 0;
  const delays: number[] = [];
  const timers = new Set<() => void>();
  const env = { HOME: "/fixture home/工具", PATH: "/fixture path" };
  const command = "/fixture path/工具/tailscale";
  const modules: Record<string, unknown> = {
    "node:child_process": {
      spawn: (...args: unknown[]) => { launches.push(args); if (config.throwSpawn) throw new Error("private credential path"); return child; },
      // Preserve the old execFile callback lifecycle for a meaningful red run.
      execFile: (...args: unknown[]) => {
        launches.push(args); if (config.throwSpawn) throw new Error("private credential path");
        let stdout = "", stderr = ""; const outDecoder = new StringDecoder("utf8"), errDecoder = new StringDecoder("utf8");
        child.stdout.on("data", (c) => { stdout += outDecoder.write(c); });
        child.stderr.on("data", (c) => { stderr += errDecoder.write(c); });
        const callback = args[3] as (error: unknown, out: string, err: string) => void;
        const timer = () => callback(new Error("timeout"), stdout, stderr); timers.add(timer);
        child.on("close", (status) => { timers.delete(timer); callback(status === 0 ? null : new Error("failed"), stdout, stderr); });
        child.on("error", (error) => { timers.delete(timer); callback(error, stdout, stderr); });
        return child;
      },
    },
    "node:string_decoder": { StringDecoder },
    "../mobile-handoff.ts": { tailscaleBin: () => command, tailscaleSpawnEnv: () => { clock += config.preparationMs ?? 0; if (config.throwEnv) throw new Error("private credential path"); return env; } },
    "../process-execution.ts": { terminateProcessTree: async (owned: unknown) => { cleaned.push(owned); return config.cleanup ? config.cleanup() : true; } },
  };
  const module = { exports: {} as { loadTailscaleDevices: Load } };
  runInContext(code, createContext({ module, exports: module.exports, Buffer, performance: { now: () => clock }, process: { platform: config.platform ?? "darwin" },
    require(name: string) { assert.ok(name in modules, `unexpected import ${name}`); return modules[name]; },
    setTimeout(fn: () => void, milliseconds: number) { delays.push(milliseconds); timers.add(fn); return fn; }, clearTimeout(fn: () => void) { timers.delete(fn); },
  }));
  return { advance(ms: number) { clock += ms; }, delays, child, launches, cleaned, timers, env, command, load: module.exports.loadTailscaleDevices };
}

test("Tailscale uses fixed direct arguments, existing environment builder and an owned POSIX group", async () => {
  const h = harness(); const result = h.load();
  const [command, args, options] = h.launches[0] as [string, string[], Record<string, unknown>];
  h.child.stdout.write(payload); h.child.emit("close", 0);
  const value = await result;
  assert.equal(command, h.command); assert.equal(JSON.stringify(args), '["status","--json"]');
  assert.equal(options.env, h.env); assert.equal(options.shell, false); assert.equal(options.detached, true);
  assert.equal(JSON.stringify(options.stdio), '["ignore","pipe","pipe"]');
  assert.equal(value.devices?.[0].name, "工具 computer"); assert.deepEqual(h.cleaned, [h.child]); assert.equal(h.timers.size, 0);
});

test("Tailscale deadline awaits cleanup and fences a late successful close", async () => {
  let release!: (value: boolean) => void;
  const pending = new Promise<boolean>((resolve) => { release = resolve; });
  const h = harness({ cleanup: () => pending }); let settled = false;
  const result = h.load().then((v) => { settled = true; return v; });
  for (const timer of [...h.timers]) timer();
  h.child.stdout.write(payload); h.child.emit("close", 0); await turn();
  const settledEarly = settled; release(true); await result;
  assert.equal(settledEarly, false); assert.deepEqual(h.cleaned, [h.child]);
  assert.equal(JSON.stringify(await result), JSON.stringify(unavailable)); assert.equal(h.timers.size, 0);
});

test("Tailscale request cancellation and pre-abort reject live inventory", async () => {
  const h = harness(); const controller = new AbortController();
  const result = h.load(5000, { signal: controller.signal }); controller.abort();
  h.child.stdout.write(payload); h.child.emit("close", 0);
  assert.equal(JSON.stringify(await result), JSON.stringify(unavailable)); assert.deepEqual(h.cleaned, [h.child]);
  assert.equal(getEventListeners(controller.signal, "abort").length, 0); assert.equal(h.timers.size, 0);
  const before = harness(); const aborted = before.load(5000, { signal: controller.signal }); before.child.emit("close", 0); await aborted;
  assert.equal(before.launches.length, 0);
});

test("Tailscale cancellation during successful-close cleanup cannot return devices", async () => {
  let release!: (value: boolean) => void;
  const pending = new Promise<boolean>((resolve) => { release = resolve; });
  const h = harness({ cleanup: () => pending }); const controller = new AbortController();
  const result = h.load(5000, { signal: controller.signal }); h.child.stdout.write(payload); h.child.emit("close", 0);
  controller.abort(); release(true);
  assert.equal(JSON.stringify(await result), JSON.stringify(unavailable));
});

for (const stream of ["stdout", "stderr"] as const) test(`Tailscale rejects ${stream} overflow and awaits owned cleanup`, async () => {
  const h = harness(); const result = h.load();
  h.child[stream].write(Buffer.alloc(stream === "stdout" ? 2 * 1024 * 1024 + 1 : 64 * 1024 + 1, 0x61));
  h.child.stdout.write(payload); h.child.emit("close", 0);
  assert.equal(JSON.stringify(await result), JSON.stringify(unavailable)); assert.deepEqual(h.cleaned, [h.child]);
});

test("Tailscale preserves split UTF-8 and refuses malformed decoded-byte expansion", async () => {
  const h = harness(); const result = h.load(); const encoded = Buffer.from(payload); const split = encoded.indexOf(Buffer.from("工具")) + 1;
  h.child.stdout.write(encoded.subarray(0, split)); h.child.stdout.write(encoded.subarray(split)); h.child.emit("close", 0);
  assert.equal((await result).devices?.[0].name, "工具 computer");
  const bad = harness(); const failed = bad.load(); bad.child.stdout.write(Buffer.alloc(1024 * 1024, 0xff)); bad.child.emit("close", 0);
  assert.equal(JSON.stringify(await failed), JSON.stringify(unavailable)); assert.deepEqual(bad.cleaned, [bad.child]);
});

test("Tailscale refuses failed cleanup, invalid deadlines and path-bearing spawn failures", async () => {
  for (const cleanup of [async () => false, async () => { throw new Error("private cleanup path"); }]) {
    const h = harness({ cleanup }); const result = h.load(); h.child.stdout.write(payload); h.child.emit("close", 0);
    assert.equal(JSON.stringify(await result), JSON.stringify(unavailable));
  }
  for (const deadline of [0, -1, NaN, Infinity, 30001, 0.5]) {
    const h = harness(); const result = h.load(deadline); h.child.emit("close", 0); await result; assert.equal(h.launches.length, 0);
  }
  for (const options of [{ throwSpawn: true }, { throwEnv: true }]) {
    const h = harness(options); assert.equal(JSON.stringify(await h.load()), JSON.stringify(unavailable)); assert.equal(h.timers.size, 0);
  }
});

test("Tailscale keeps typed CLI failures without echoing stderr or private errors", async () => {
  for (const [stderr, error, expected] of [
    ["not logged in credential-secret", undefined, "Tailscale is signed out"],
    ["failed to connect to local tailscaled private-path", undefined, "Tailscale is not running"],
    ["private-path", { code: "ENOENT", message: "private-path" }, "Tailscale CLI not found"],
    ["private-path", { code: "EACCES", message: "private-path" }, "Tailscale status unavailable"],
  ] as const) {
    const h = harness(); const result = h.load(); h.child.stderr.write(stderr);
    if (error) h.child.emit("error", error); else h.child.emit("close", 1);
    assert.equal((await result).reason, expected); assert.deepEqual(h.cleaned, [h.child]);
  }
});

test("Tailscale Windows normal close preserves devices without targeting an exited PID", async () => {
  const h = harness({ platform: "win32", cleanup: async () => false }); const result = h.load();
  h.child.stdout.write(payload); h.child.emit("close", 0);
  assert.equal((h.launches[0][2] as Record<string, unknown>).detached, false);
  assert.equal((await result).devices?.[0].name, "工具 computer"); assert.equal(h.cleaned.length, 0);
});

test("Tailscale GET forwards the request signal and preserves typed response", async () => {
  const source = transformSync(readFileSync(new URL("../../app/api/tailscale/devices/route.ts", import.meta.url), "utf8"), { loader: "ts", format: "cjs" }).code;
  let received: unknown[] = [];
  const module = { exports: {} as { GET: (request: Request) => Promise<unknown> } };
  runInContext(source, createContext({ module, exports: module.exports, require(name: string) {
    if (name === "next/server") return { NextResponse: { json: (value: unknown) => value } };
    if (name === "@/lib/server/tailscale-devices") return { loadTailscaleDevices: async (...args: unknown[]) => { received = args; return unavailable; } };
    throw new Error(`unexpected import ${name}`);
  } }));
  const request = new Request("http://fixture.test/api/tailscale/devices");
  assert.equal(await module.exports.GET(request), unavailable);
  assert.equal((received[1] as { signal?: AbortSignal } | undefined)?.signal, request.signal);
});


for (const reason of ["timeout", "cancellation"] as const) test(`real ${process.platform} Tailscale ${reason} reaps only its fixture tree`, { timeout: 10000 }, async (t) => {
  let child: ChildProcess | undefined;
  let ready: Promise<unknown[]> | undefined;
  let deadline: (() => void) | undefined;
  const program = 'const {spawn}=require("node:child_process"); const c=spawn(process.execPath,["-e","setInterval(()=>{},1000)"],{stdio:"ignore"}); process.stdout.write(String(c.pid)+"\\n"); setInterval(()=>{},1000);';
  const modules: Record<string, unknown> = {
    "node:child_process": { spawn: (_command: string, _args: string[], options: Parameters<typeof spawnFixture>[2]) => {
      child = spawnFixture(process.execPath, ["-e", program], options);
      ready = once(child.stdout!, "data", { signal: AbortSignal.timeout(3000) });
      return child;
    } },
    "node:string_decoder": { StringDecoder },
    "../mobile-handoff.ts": { tailscaleBin: () => process.execPath, tailscaleSpawnEnv: () => ({ HOME: "/nonexistent-cave-fixture-home", PATH: "/nonexistent-cave-fixture-path",
      ...(process.env.SYSTEMROOT ? { SYSTEMROOT: process.env.SYSTEMROOT } : {}),
      ...(process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {}),
    }) },
    "../process-execution.ts": { terminateProcessTree },
  };
  const module = { exports: {} as { loadTailscaleDevices: Load } };
  runInContext(code, createContext({ module, exports: module.exports, Buffer, process: { platform: process.platform },
    require(name: string) { assert.ok(name in modules, `unexpected import ${name}`); return modules[name]; },
    setTimeout(fn: () => void) { deadline = fn; return fn; }, clearTimeout() {},
  }));
  t.after(async () => { if (child) await terminateProcessTree(child); });
  const controller = new AbortController();
  const result = module.exports.loadTailscaleDevices(5000, { signal: controller.signal });
  assert.ok(ready); const [data] = await ready;
  const descendant = Number(String(data).trim()); assert.ok(Number.isSafeInteger(descendant) && descendant > 0); assert.ok(child?.pid);
  process.kill(descendant, 0);
  if (reason === "timeout") deadline!(); else controller.abort();
  assert.equal(JSON.stringify(await result), JSON.stringify(unavailable));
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

// Integration regression: use the actual shared helper, with all host operations
// replaced inside a separate VM. Never call Tailscale, Vault or host signals.
test("Tailscale actual shared cleanup keeps normal POSIX status usable", async () => {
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
  const pending = h.load();
  h.child.stdout.write(payload);
  Object.assign(h.child, { exitCode: 0, signalCode: null });
  h.child.emit("close", 0);
  const result = await pending;
  assert.equal(signalAttempts, 0);
  assert.equal(result.ok, true, "Normal status output must remain usable after ownership-safe tree cleanup");
  assert.equal(result.devices?.[0].name, "工具 computer");
});

for (const platform of ["darwin", "win32"]) for (const stream of ["stdout", "stderr"] as const) test(`Tailscale ${platform} ${stream} probe stream failure joins one cleanup`, async () => {
  let release!: (complete: boolean) => void;
  const cleanup = new Promise<boolean>((resolve) => { release = resolve; });
  const h = harness({ platform, cleanup: () => cleanup });
  let settled = false;
  const result = h.load().then((value) => { settled = true; return value; });
  h.child.stdout.write(payload);
  const faults: unknown[] = [];
  for (let i = 0; i < 2; i++) { try { h.child[stream].emit("error", new Error("synthetic transport failure")); } catch (error) { faults.push(error); } }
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
  assert.equal(JSON.stringify(value), JSON.stringify(unavailable));
  assert.equal(h.timers.size, 0);
});

for (const platform of ["darwin", "win32"]) test("Tailscale " + platform + " admitted signal listener is removed after options mutation", async () => {
  const h = harness({ platform }), admitted = new AbortController(), replacement = new AbortController();
  const options = { signal: admitted.signal };
  const result = h.load(5000, options);
  options.signal = replacement.signal;
  h.child.stdout.write(payload); h.child.emit("close", 0);
  const value = await result;
  assert.equal(value.ok, true);
  assert.equal(getEventListeners(admitted.signal, "abort").length, 0);
  assert.equal(getEventListeners(replacement.signal, "abort").length, 0);
});
for (const platform of ["darwin", "win32"]) test("Tailscale " + platform + " admitted signal ignores an aborted replacement", async () => {
  const h = harness({ platform }), admitted = new AbortController(), replacement = new AbortController();
  const options = { signal: admitted.signal };
  const result = h.load(5000, options);
  replacement.abort(); options.signal = replacement.signal;
  h.child.stdout.write(payload); h.child.emit("close", 0);
  const value = await result;
  assert.equal(value.ok, true);
  assert.equal(getEventListeners(admitted.signal, "abort").length, 0);
});
test("Tailscale admitted signal still refuses cancellation during pending cleanup after options mutation", async () => {
  let release!: (complete: boolean) => void;
  const cleanup = new Promise<boolean>((resolve) => { release = resolve; });
  const h = harness({ cleanup: () => cleanup }), admitted = new AbortController();
  const options = { signal: admitted.signal };
  const result = h.load(5000, options);
  h.child.stdout.write(payload); h.child.emit("close", 0);
  options.signal = new AbortController().signal; admitted.abort(); release(true);
  const value = await result;
  assert.equal(value.ok, false);
  assert.equal(getEventListeners(admitted.signal, "abort").length, 0);
  assert.equal(h.timers.size, 0);
});

test("Tailscale invalid timeout avoids reading an admitted signal getter", async () => {
  const h = harness();
  const options = { get signal(): AbortSignal { throw new Error("signal must not be consulted for invalid timeout"); } };
  for (const timeout of [0, 30_001]) {
    let result!: Promise<Result>;
    assert.doesNotThrow(() => { result = h.load(timeout, options); });
    assert.equal((await result).ok, false);
  }
  assert.equal(h.launches.length, 0);
});

for (const platform of ["darwin", "win32"]) for (const elapsed of [5000, 5001]) test(`Tailscale ${platform} elapsed probe deadline refuses close at ${elapsed}ms`, async () => {
  const h = harness({ platform });
  const result = h.load(5000);
  h.child.stdout.write(payload); h.advance(elapsed); h.child.emit("close", 0);
  const value = await result;
  assert.equal(value.ok, false);
  assert.equal(h.timers.size, 0);
});
for (const platform of ["darwin", "win32"]) test(`Tailscale ${platform} elapsed probe deadline preserves a timely close`, async () => {
  const h = harness({ platform });
  const result = h.load(5000);
  h.child.stdout.write(payload); h.advance(4999); h.child.emit("close", 0);
  const value = await result;
  assert.equal(value.ok, true);
  assert.equal(h.timers.size, 0);
});
test("Tailscale elapsed probe deadline includes prelaunch environment preparation", async () => {
  const h = harness({ preparationMs: 5001 });
  const result = h.load(5000);
  h.child.stdout.write(payload); h.child.emit("close", 0);
  const value = await result;
  assert.equal(h.launches.length, 0);
  assert.equal(value.ok, false);
});
test("Tailscale elapsed probe deadline refuses success after pending cleanup crosses expiry", async () => {
  let release!: (complete: boolean) => void;
  const cleanup = new Promise<boolean>((resolve) => { release = resolve; });
  const h = harness({ cleanup: () => cleanup });
  const result = h.load(5000);
  h.child.stdout.write(payload); h.child.emit("close", 0);
  h.advance(5000); release(true);
  const value = await result;
  assert.equal(value.ok, false);
  assert.equal(h.timers.size, 0);
});
test("Tailscale elapsed probe deadline funds only the remaining timer budget", async () => {
  const h = harness({ preparationMs: 100 });
  const result = h.load(5000);
  h.child.stdout.write(payload); h.child.emit("close", 0);
  const value = await result;
  assert.equal(value.ok, true);
  assert.equal(h.delays[0], 4900);
});
