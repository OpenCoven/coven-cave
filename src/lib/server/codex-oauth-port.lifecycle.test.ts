import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { readFileSync } from "node:fs";
import { PassThrough } from "node:stream";
import { StringDecoder } from "node:string_decoder";
import { createContext as nativeCreateContext, runInContext } from "node:vm";
import { systemDiagnosticEnvironment } from "../process-execution.ts";
import { test } from "node:test";
import { transformSync } from "esbuild";

function createContext(globals: Record<string, unknown>) {
  const loader = globals.require as (name: string) => Record<string, unknown>;
  return nativeCreateContext({ ...globals, require(name: string) {
    const value = loader(name);
    return name === "../process-execution.ts" ? { systemDiagnosticEnvironment, ...value } : value;
  } });
}

const code = transformSync(readFileSync(new URL("./codex-oauth-port.ts", import.meta.url), "utf8"), { loader: "ts", format: "cjs" }).code;

for (const target of ["describePid", "pidHoldingPort"]) for (const trigger of ["timeout", "abort", "overflow", "success", "utf8", "cleanup-false", "cleanup-reject"]) test(`OAuth ${target} ${trigger} waits for owned-tree cleanup and fences late close`, async () => {
  const controller = new AbortController();
  const child = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough(), pid: 424242, exitCode: null as number | null, signalCode: null as string | null });
  let timer: (() => void) | undefined; let spawned = 0; let cleanupCalls = 0;
  let releaseCleanup: ((complete: boolean) => void) | undefined;
  let rejectCleanup: ((error: Error) => void) | undefined;
  let launchOptions: { detached?: boolean; shell?: boolean; env?: Record<string, string> } | undefined;
  const module = { exports: {} as Record<string, (value: number, signal?: AbortSignal) => Promise<string | number | null>> };
  runInContext(code, createContext({ module, exports: module.exports, process: { platform: "darwin" }, Buffer, StringDecoder,
    performance: { now: () => 0 }, setTimeout(callback: () => void, milliseconds: number) { assert.equal(milliseconds, 2000); timer = callback; return 1; }, clearTimeout() {},
    require(name: string) {
      if (name === "node:net") return { createServer() { throw new Error("No network probe authorized"); } };
      if (name === "node:string_decoder") return { StringDecoder };
      if (name === "node:child_process") return {
        execFile() { throw new Error("Legacy execFile cannot own a detached group"); },
        spawn(command: string, args: string[], options: typeof launchOptions) {
          assert.equal(command, target === "describePid" ? "ps" : "lsof"); assert.deepEqual(Array.from(args), target === "describePid" ? ["-o", "command=", "-p", "4242"] : ["-a", "-nP", "-ti", "tcp:1455", "-sTCP:LISTEN"]);
          spawned++; launchOptions = options; return child;
        },
      };
      if (name === "node:util") return { promisify: () => async () => { throw new Error("Legacy callback lifecycle is not qualified"); } };
      if (name === "../process-execution.ts") return { terminateProcessTree(candidate: unknown) {
        assert.equal(candidate, child); cleanupCalls++;
        return new Promise<boolean>((resolve, reject) => { releaseCleanup = resolve; rejectCleanup = reject; });
      } };
      throw new Error(`unexpected import ${name}`);
    },
  }));
  let settled = false; const pending = module.exports[target]!(target === "describePid" ? 4242 : 1455, controller.signal).then((result) => { settled = true; return result; });
  assert.equal(spawned, 1, "Diagnostic must directly own its child and POSIX group");
  assert.equal(launchOptions?.detached, true); assert.equal(launchOptions?.shell, false);
  assert.equal(Object.getPrototypeOf(launchOptions?.env), null);
  assert.equal(typeof timer, "function");
  if (trigger === "timeout") timer!();
  if (trigger === "abort") controller.abort();
  if (trigger === "overflow") child.stdout.emit("data", Buffer.alloc(65537, 120));
  if (trigger === "utf8") { const bytes = Buffer.from("fixture € descriptor"); child.stdout.emit("data", bytes.subarray(0, 9)); child.stdout.emit("data", bytes.subarray(9)); child.exitCode = 0; child.emit("close", 0); }
  if (["success", "cleanup-false", "cleanup-reject"].includes(trigger)) { child.stdout.emit("data", Buffer.from(target === "describePid" ? "fixture descriptor" : "4242\n")); child.exitCode = 0; child.emit("close", 0); }
  assert.equal(cleanupCalls, 1);
  child.emit("close", 0); await Promise.resolve();
  assert.equal(settled, false, "Close must not bypass pending tree cleanup");
  if (trigger === "cleanup-reject") rejectCleanup!(new Error("fixture cleanup rejection"));
  else releaseCleanup!(trigger !== "cleanup-false");
  assert.equal(await pending, target === "pidHoldingPort" ? (trigger === "success" ? 4242 : null) : trigger === "success" ? "fixture descriptor" : trigger === "utf8" ? "fixture € descriptor" : "");
  assert.equal(cleanupCalls, 1);
});

for (const target of ["describePid", "pidHoldingPort"]) test(`native OAuth ${target} timeout reaps a SIGTERM-resistant owned fixture`, { timeout: 10000 }, async () => {
  const { spawn } = await import("node:child_process");
  const { terminateProcessTree } = await import("../process-execution.ts");
  let child: ReturnType<typeof spawn> | undefined;
  let cleanupCalls = 0; let fenceUsed = false;
  const module = { exports: {} as Record<string, (value: number) => Promise<string | number | null>> };
  runInContext(code, createContext({ module, exports: module.exports, process: { platform: process.platform }, Buffer, performance, setTimeout, clearTimeout,
    require(name: string) {
      if (name === "node:net") return { createServer() { throw new Error("No network probe authorized"); } };
      if (name === "node:string_decoder") return { StringDecoder };
      if (name === "node:util") return { promisify: () => async () => { throw new Error("No callback diagnostic authorized"); } };
      if (name === "../process-execution.ts") return { terminateProcessTree(candidate: unknown) { assert.equal(candidate, child); cleanupCalls++; return terminateProcessTree(child!); } };
      if (name === "node:child_process") return { execFile() {}, spawn(command: string, _args: string[], options: Parameters<typeof spawn>[2]) {
        assert.notEqual(process.platform, "win32", "Windows diagnostics must refuse before launch");
        assert.equal(command, target === "describePid" ? "ps" : "lsof"); assert.equal(options?.detached, true);
        child = spawn(process.execPath, ["-e", "process.on('SIGTERM',()=>{});process.stdout.write('ready\\n');setInterval(()=>{},1000)"], options);
        return child;
      } };
      throw new Error(`unexpected import ${name}`);
    },
  }));
  const fence = setTimeout(() => { fenceUsed = true; child?.kill("SIGKILL"); }, 6500);
  const started = performance.now();
  try {
    assert.equal(await module.exports[target]!(target === "describePid" ? 4242 : 1455), target === "describePid" ? "" : null);
    assert.equal(fenceUsed, false, "Production lifecycle must finish without the fixture fence");
    if (process.platform === "win32") { assert.equal(child, undefined); assert.equal(cleanupCalls, 0); }
    else {
      assert.ok(child); assert.equal(cleanupCalls, 1);
      assert.equal(child.signalCode, "SIGKILL");
      assert.ok(performance.now() - started < 5500, "Deadline plus bounded cleanup must finish before the independent fence");
    }
  } finally {
    clearTimeout(fence);
    if (child && child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
  }
});

for (const target of ["describePid", "pidHoldingPort"]) for (const trigger of ["timeout", "abort"]) test(`native OAuth ${target} ${trigger} removes its owned parent and descendant`, { timeout: 10000 }, async (t) => {
  const { spawn } = await import("node:child_process");
  const { terminateProcessTree } = await import("../process-execution.ts");
  const { setTimeout: delay } = await import("node:timers/promises");
  const controller = new AbortController();
  let child: ReturnType<typeof spawn> | undefined; let descendantPid: number | undefined;
  let cleanupCalls = 0; let helperResult: boolean | undefined; let fenceUsed = false;
  let onReady: (() => void) | undefined; const ready = new Promise<void>((resolve) => { onReady = resolve; });
  const descendantSource = "process.stdout.write('ready');setInterval(()=>{},1000)";
  const parentSource = `process.on('SIGTERM',()=>{});const c=require('node:child_process').spawn(process.execPath,['-e',${JSON.stringify(descendantSource)}],{stdio:['ignore','pipe','ignore']});process.stdout.write(JSON.stringify({pid:c.pid})+'\\n');c.stdout.once('data',()=>process.stdout.write(JSON.stringify({ready:true})+'\\n'));c.on('exit',()=>{});setInterval(()=>{},1000);`;
  const module = { exports: {} as Record<string, (value: number, signal?: AbortSignal) => Promise<string | number | null>> };
  const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch (error) { if ((error as NodeJS.ErrnoException).code === "ESRCH") return false; throw error; } };
  const emergency = () => {
    if (child && child.exitCode === null && child.signalCode === null && child.pid) {
      try { process.kill(-child.pid, "SIGKILL"); } catch (error) { if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error; }
    }
    // After parent exit, a descendant number is not a stable ownership receipt.
    // Report unresolved absence rather than signal a potentially reused PID.
  };
  runInContext(code, createContext({ module, exports: module.exports, process: { platform: process.platform }, Buffer, performance, setTimeout, clearTimeout,
    require(name: string) {
      if (name === "node:net") return { createServer() { throw new Error("No network probe authorized"); } };
      if (name === "node:string_decoder") return { StringDecoder };
      if (name === "../process-execution.ts") return { terminateProcessTree(candidate: unknown) {
        assert.equal(candidate, child); cleanupCalls++;
        return terminateProcessTree(child!).then((complete) => { helperResult = complete; return complete; });
      } };
      if (name === "node:child_process") return { spawn(command: string, _args: string[], options: Parameters<typeof spawn>[2]) {
        assert.notEqual(process.platform, "win32"); assert.equal(options?.detached, true);
        assert.equal(command, target === "describePid" ? "ps" : "lsof");
        child = spawn(process.execPath, ["-e", parentSource], options);
        let text = "";
        child.stdout!.on("data", (chunk: Buffer) => {
          text += chunk.toString();
          let newline: number;
          while ((newline = text.indexOf("\n")) !== -1) {
            const message = JSON.parse(text.slice(0, newline)) as { pid?: number; ready?: boolean }; text = text.slice(newline + 1);
            if (message.pid !== undefined) { assert.ok(Number.isSafeInteger(message.pid) && message.pid > 0); descendantPid = message.pid; }
            if (message.ready) onReady!();
          }
        });
        return child;
      } };
      throw new Error(`unexpected import ${name}`);
    },
  }));
  const fence = setTimeout(() => { fenceUsed = true; emergency(); }, 6500);
  try {
    const pending = module.exports[target]!(target === "describePid" ? 4242 : 1455, controller.signal);
    if (process.platform === "win32") { assert.equal(await pending, target === "describePid" ? "" : null); assert.equal(child, undefined); assert.equal(cleanupCalls, 0); return; }
    await Promise.race([ready, delay(1500).then(() => { throw new Error("Owned descendant did not become ready before deadline"); })]);
    assert.ok(child?.pid); assert.ok(descendantPid); assert.equal(alive(child.pid), true); assert.equal(alive(descendantPid), true);
    if (trigger === "abort") {
      assert.equal(cleanupCalls, 0); controller.abort();
      assert.equal(cleanupCalls, 1, "Abort must initiate cleanup before the deadline timer");
    }
    assert.equal(await pending, target === "describePid" ? "" : null);
    assert.equal(fenceUsed, false); assert.equal(cleanupCalls, 1); assert.equal(child.signalCode, "SIGKILL");
    for (const pid of [child.pid, descendantPid]) {
      const expires = performance.now() + 1000;
      while (alive(pid) && performance.now() < expires) await delay(10);
      assert.equal(alive(pid), false, `Owned fixture PID ${pid} must be absent`);
    }
    t.diagnostic(`Owned parent/descendant absent; cleanup helper returned ${String(helperResult)} (not upgraded by PID observations)`);
  } finally { clearTimeout(fence); emergency(); }
});

test("native OAuth fixed-system tools inspect only the owned listener and test PID", { timeout: 10000 }, async (t) => {
  const { createServer, createConnection } = await import("node:net");
  const { existsSync } = await import("node:fs");
  const { pidHoldingPort, describePid } = await import("./codex-oauth-port.ts");
  if (process.platform === "win32") {
    assert.equal(await pidHoldingPort(49152), null);
    assert.equal(await describePid(process.pid), "");
    return;
  }
  const directories = ["/usr/bin", "/bin", "/usr/sbin", "/sbin"];
  const lsof = directories.map((directory) => `${directory}/lsof`).find(existsSync);
  const ps = directories.map((directory) => `${directory}/ps`).find(existsSync);
  const sockets = new Set<ReturnType<typeof createConnection>>();
  const listener = createServer((socket) => { sockets.add(socket); socket.once("close", () => sockets.delete(socket)); socket.end("owned-system-tool-fixture"); });
  t.after(async () => {
    for (const socket of sockets) socket.destroy();
    await new Promise<void>((resolve, reject) => listener.close((error) => error ? reject(error) : resolve()));
  });
  await new Promise<void>((resolve, reject) => { listener.once("error", reject); listener.listen({ host: "127.0.0.1", port: 0, exclusive: true }, resolve); });
  const address = listener.address(); assert.ok(address && typeof address !== "string");
  const holder = await pidHoldingPort(address.port);
  assert.equal(holder, lsof ? process.pid : null, "Installed lsof must identify this test's owned listener; absent lsof must remain unknown");
  const descriptor = await describePid(process.pid);
  if (ps) assert.ok(descriptor.includes("node"), "Installed ps must describe only this known Node test process");
  else assert.equal(descriptor, "");
  assert.equal(listener.listening, true);
  const body = await new Promise<string>((resolve, reject) => {
    const client = createConnection({ host: "127.0.0.1", port: address.port }); sockets.add(client);
    let text = ""; client.setEncoding("utf8"); client.on("data", (chunk) => { text += chunk; });
    client.once("error", reject); client.once("end", () => { client.destroy(); resolve(text); }); client.once("close", () => sockets.delete(client));
  });
  assert.equal(body, "owned-system-tool-fixture");
  t.diagnostic(`System tools: lsof=${lsof ?? "absent (unknown fallback only)"}; ps=${ps ?? "absent (empty fallback only)"}; owned listener preserved; no holder signal sent`);
});

test("Windows diagnostic guards reject before subprocess admission", async () => {
  const run = async (candidateCode: string) => {
    let attempts = 0; let timers = 0; let cleanups = 0;
    const module = { exports: {} as { pidHoldingPort(port: number): Promise<number | null>; describePid(pid: number): Promise<string> } };
    runInContext(candidateCode, createContext({ module, exports: module.exports, process: { platform: "win32" }, Buffer, performance: { now: () => 0 },
      setTimeout() { timers++; return 1; }, clearTimeout() {}, require(name: string) {
        if (name === "node:net") return { createServer() { throw new Error("No network probe authorized"); } };
        if (name === "node:string_decoder") return { StringDecoder };
        if (name === "node:child_process") return { spawn() { attempts++; throw new Error("No native subprocess is authorized in this fixture"); } };
        if (name === "../process-execution.ts") return { terminateProcessTree: async () => { cleanups++; return false; } };
        throw new Error(`unexpected import ${name}`);
      },
    }));
    assert.equal(await module.exports.pidHoldingPort(49152), null);
    assert.equal(await module.exports.describePid(4242), "");
    return { attempts, timers, cleanups };
  };
  assert.deepEqual(await run(code), { attempts: 0, timers: 0, cleanups: 0 });
  const disabledGuard = code.replaceAll('process.platform === "win32"', "false");
  assert.notEqual(disabledGuard, code);
  assert.deepEqual(await run(disabledGuard), { attempts: 2, timers: 2, cleanups: 0 }, "Fallback values alone cannot establish zero admission");
});
