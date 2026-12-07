// Production module, synthetic dependency edges; never launch LM Studio/Vault.
import assert from "node:assert/strict";
import { EventEmitter, getEventListeners, once } from "node:events";
import { readFileSync } from "node:fs";
import path from "node:path";
import { PassThrough } from "node:stream";
import { StringDecoder } from "node:string_decoder";
import { test } from "node:test";
import { createContext, runInContext } from "node:vm";
import { transformSync } from "esbuild";
import { spawn as spawnFixture, type ChildProcess } from "node:child_process";
import { terminateProcessTree } from "../process-execution.ts";

const code = transformSync(readFileSync(new URL("./lmstudio-devices.ts", import.meta.url), "utf8"), { loader: "ts", format: "cjs" }).code;
const turn = () => new Promise<void>((resolve) => setImmediate(resolve));
type Options = { signal?: AbortSignal };
type Runner = (args: string[], options?: Options) => Promise<string | null>;
function harness(config: { warm?: () => Promise<void>; cleanup?: () => Promise<boolean>; platform?: string; envError?: boolean; spawnError?: boolean } = {}) {
  const child = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough(), pid: 12345 });
  const launches: unknown[][] = [], cleaned: unknown[] = [], warms: unknown[] = [];
  const timers = new Set<() => void>(); let clock = 0;
  const env = { PATH: "/fixture tools/工具", HOME: "/fixture home", SystemRoot: "C:\\Windows" };
  const modules: Record<string, unknown> = {
    "node:child_process": {
      spawn: (...args: unknown[]) => { launches.push(args); if (config.spawnError) throw new Error("private-path"); return child; },
      execFile: (...args: unknown[]) => {
        launches.push(args); if (config.spawnError) throw new Error("private-path");
        let stdout = ""; const decoder = new StringDecoder("utf8"); child.stdout.on("data", (chunk) => { stdout += decoder.write(chunk); });
        const callback = args[3] as (error: unknown, out: string) => void;
        const timer = () => callback(new Error("timeout"), stdout); timers.add(timer);
        child.on("close", (status) => { timers.delete(timer); callback(status === 0 ? null : new Error("failed"), stdout); });
        child.on("error", (error) => { timers.delete(timer); callback(error, stdout); }); return child;
      },
    },
    "node:fs": { existsSync: () => true }, "node:os": { homedir: () => "/fixture home/工具" },
    "node:path": config.platform === "win32" ? path.win32 : path.posix, "node:string_decoder": { StringDecoder },
    "../harness-spawn-env.ts": {
      warmHarnessSpawnPath: async () => { warms.push(true); await config.warm?.(); },
      canonicalProbeSpawnEnv: () => { if (config.envError) throw new Error("private-env"); return env; },
    },
    "../process-execution.ts": { terminateProcessTree: async (owned: unknown) => { cleaned.push(owned); return config.cleanup ? config.cleanup() : true; } },
  };
  const module = { exports: {} as { runLms: Runner; readLmStudioDevices(runner: Runner, options?: Options): Promise<{ ok: boolean }> } };
  runInContext(code, createContext({ module, exports: module.exports, Buffer, process: { platform: config.platform ?? "darwin", env: { NODE_ENV: "production", PATH: "/fallback path", HOME: "/fallback home", USERPROFILE: "/fallback profile", SystemRoot: "C:\\Windows", OPENAI_API_KEY: "fixture-secret" } }, performance: { now: () => clock },
    require(name: string) { assert.ok(name in modules, `unexpected import ${name}`); return modules[name]; },
    setTimeout(fn: () => void) { timers.add(fn); return fn; }, clearTimeout(fn: () => void) { timers.delete(fn); },
  }));
  return { child, launches, cleaned, warms, timers, env, run: module.exports.runLms, read: module.exports.readLmStudioDevices, advance(ms: number) { clock += ms; } };
}

test("lms uses admitted read-only array args, direct execution, existing probe env and owned group", async () => {
  const h = harness(); const result = h.run(["ls", "--json"]); await turn();
  h.child.stdout.write('[{"modelKey":"工具 model"}]'); h.child.emit("close", 0);
  assert.equal(await result, '[{"modelKey":"工具 model"}]');
  const [command,args,options] = h.launches[0] as [string,string[],Record<string,unknown>];
  assert.equal(command, "/fixture home/工具/.lmstudio/bin/lms"); assert.equal(JSON.stringify(args), '["ls","--json"]');
  assert.equal(options.env,h.env); assert.equal(options.shell,false); assert.equal(options.detached,true); assert.equal(JSON.stringify(options.stdio),'["ignore","pipe","ignore"]');
  assert.deepEqual(h.cleaned,[h.child]); assert.equal(h.timers.size,0);
});

test("lms caller deadline includes the shared async warm-up and cannot launch after it expires", async () => {
  let release!: () => void; const warm = new Promise<void>((resolve) => { release = resolve; });
  const h = harness({ warm: () => warm }); let settled = false; const result = h.run(["ls","--json"]).then(v=>{settled=true;return v;});
  assert.equal(h.timers.size,1); for(const timer of [...h.timers]) timer(); await turn();
  const settledBeforeWarm = settled; release(); await turn(); h.child.emit("close",0); await result;
  assert.equal(settledBeforeWarm,true); assert.equal(h.launches.length,0); assert.equal(await result,null); assert.equal(h.timers.size,0);
});

test("lms refuses an overdue warm-up even when its timer callback has not run", async () => {
  let release!: () => void; const warm = new Promise<void>((resolve) => { release = resolve; });
  const h = harness({warm:()=>warm}); const result=h.run(["ls","--json"]); h.advance(6001); release(); await turn(); h.child.emit("close",0); await result;
  assert.equal(h.launches.length,0);
});

test("lms snapshots admitted arguments and refuses mutation or non-probe commands", async () => {
  let release!: () => void; const warm=new Promise<void>(resolve=>{release=resolve;}); const h=harness({warm:()=>warm});
  const args=["link","status","--json"];const result=h.run(args);args.splice(0,args.length,"load","private-model");release();await turn();h.child.emit("close",0);await result;
  assert.equal(JSON.stringify(h.launches[0][1]), '["link","status","--json"]');
  for(const args of [[],["ls"],["load","private-model"],["ls","--json","--extra"],["link","status","--json","--extra"]]){
    const bad=harness();const result=bad.run(args);await turn();bad.child.emit("close",0);await result;assert.equal(bad.launches.length,0);assert.equal(bad.warms.length,0);
  }
});

test("lms timeout waits for cleanup and rejects late close", async()=>{
  let release!:(v:boolean)=>void;const pending=new Promise<boolean>(resolve=>{release=resolve;});const h=harness({cleanup:()=>pending});let settled=false;
  const result=h.run(["ls","--json"]).then(v=>{settled=true;return v;});await turn();for(const timer of [...h.timers])timer();h.child.stdout.write("late");h.child.emit("close",0);await turn();const early=settled;release(true);await result;
  assert.equal(early,false);assert.deepEqual(h.cleaned,[h.child]);assert.equal(await result,null);assert.equal(h.timers.size,0);
});

test("lms pre-abort and cancellation during warm-up never start a child",async()=>{
  const controller=new AbortController();controller.abort();const before=harness();const result=before.run(["ls","--json"],{signal:controller.signal});await turn();before.child.emit("close",0);await result;assert.equal(before.warms.length,0);assert.equal(before.launches.length,0);
  let release!:()=>void;const warm=new Promise<void>(resolve=>{release=resolve;});const h=harness({warm:()=>warm});const active=new AbortController();const pending=h.run(["ls","--json"],{signal:active.signal});active.abort();release();await turn();h.child.emit("close",0);assert.equal(await pending,null);assert.equal(h.launches.length,0);assert.equal(getEventListeners(active.signal,"abort").length,0);
});

test("lms active abort and cancellation during successful close suppress output",async()=>{
  for(const closeFirst of [false,true]){
    let release!:(v:boolean)=>void;const pending=new Promise<boolean>(resolve=>{release=resolve;});const h=harness({cleanup:()=>pending});const controller=new AbortController();const result=h.run(["ls","--json"],{signal:controller.signal});await turn();h.child.stdout.write("valid");if(closeFirst)h.child.emit("close",0);controller.abort();h.child.emit("close",0);release(true);
    assert.equal(await result,null);assert.deepEqual(h.cleaned,[h.child]);assert.equal(getEventListeners(controller.signal,"abort").length,0);assert.equal(h.timers.size,0);
  }
});

test("lms bounds raw and decoded UTF8 stdout and preserves split characters",async()=>{
  const good=harness();const result=good.run(["ls","--json"]);await turn();const bytes=Buffer.from("工具");good.child.stdout.write(bytes.subarray(0,1));good.child.stdout.write(bytes.subarray(1));good.child.emit("close",0);assert.equal(await result,"工具");
  for(const bytes of [Buffer.alloc(4*1024*1024+1),Buffer.alloc(2*1024*1024,0xff)]){const h=harness();const result=h.run(["ls","--json"]);await turn();h.child.stdout.write(bytes);h.child.emit("close",0);assert.equal(await result,null);assert.deepEqual(h.cleaned,[h.child]);}
});

test("lms fallback excludes server mode and credentials; spawn and cleanup failures stay unavailable",async()=>{
  const fallback=harness({envError:true});const result=fallback.run(["ls","--json"]);await turn();fallback.child.emit("close",0);await result;
  const env=(fallback.launches[0][2] as {env:Record<string,unknown>}).env;assert.equal(env.NODE_ENV,undefined);assert.equal(env.OPENAI_API_KEY,undefined);assert.equal(env.SystemRoot,"C:\\Windows");assert.equal(Object.getPrototypeOf(env),null);
  for(const config of [{spawnError:true},{cleanup:async()=>false},{cleanup:async()=>{throw new Error("private path");}}]){const h=harness(config);const result=h.run(["ls","--json"]);await turn();h.child.stdout.write("valid");h.child.emit("close",0);assert.equal(await result,null);assert.equal(h.timers.size,0);}
});

test("lms Windows normal completion does not taskkill an exited PID",async()=>{
  const h=harness({platform:"win32",cleanup:async()=>false});const result=h.run(["ls","--json"]);await turn();h.child.stdout.write("valid");h.child.emit("close",0);assert.equal(await result,"valid");assert.equal((h.launches[0][2] as {detached:boolean}).detached,false);assert.equal(h.cleaned.length,0);
});

test("LM Studio device listing forwards its caller signal to both read-only probes",async()=>{
  const h=harness();const calls: Array<{args:string[];options?:Options}>=[];const controller=new AbortController();
  const runner:Runner=async(args,options)=>{calls.push({args,options});return args[0]==="ls"?'[]':'{}';};assert.equal((await h.read(runner,{signal:controller.signal})).ok,true);assert.equal(calls.length,2);for(const call of calls)assert.equal(call.options?.signal,controller.signal);
});


for (const reason of ["timeout", "cancellation"] as const) test(`real ${process.platform} lms ${reason} leaves no fixture PID within its bounded reap window`, { timeout: 10000 }, async (t) => {
  let child: ChildProcess | undefined;
  let ready: Promise<unknown[]> | undefined;
  let deadline: (() => void) | undefined;
  const program = 'const {spawn}=require("node:child_process");const c=spawn(process.execPath,["-e","setInterval(()=>{},1000)"],{stdio:"ignore"});process.stdout.write(String(c.pid)+"\\n");setInterval(()=>{},1000);';
  const modules: Record<string, unknown> = {
    "node:child_process": { spawn: (_command: string, _args: string[], options: Parameters<typeof spawnFixture>[2]) => {
      child = spawnFixture(process.execPath, ["-e", program], options); ready = once(child.stdout!, "data", { signal: AbortSignal.timeout(3000) }); return child;
    } },
    "node:fs": { existsSync: () => false }, "node:os": { homedir: () => "/nonexistent-cave-fixture-home" }, "node:path": path,
    "node:string_decoder": { StringDecoder },
    "../harness-spawn-env.ts": { warmHarnessSpawnPath: async () => {}, canonicalProbeSpawnEnv: () => ({ HOME: "/nonexistent-cave-fixture-home", PATH: "/nonexistent-cave-fixture-path",
      ...(process.env.SYSTEMROOT ? { SYSTEMROOT: process.env.SYSTEMROOT } : {}), ...(process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {}),
    }) },
    "../process-execution.ts": { terminateProcessTree },
  };
  const module = { exports: {} as { runLms: Runner } };
  runInContext(code, createContext({ module, exports: module.exports, Buffer, process: { platform: process.platform }, performance,
    require(name: string) { assert.ok(name in modules, `unexpected import ${name}`); return modules[name]; },
    setTimeout(fn: () => void) { deadline = fn; return fn; }, clearTimeout() {},
  }));
  t.after(async () => { if (child) await terminateProcessTree(child); });
  const controller = new AbortController(); const result = module.exports.runLms(["ls", "--json"], { signal: controller.signal });
  await turn(); assert.ok(ready); const [chunk] = await ready; const descendant = Number(String(chunk).trim());
  assert.ok(Number.isSafeInteger(descendant) && descendant > 0); assert.ok(child?.pid); process.kill(descendant, 0);
  if (reason === "timeout") deadline!(); else controller.abort(); assert.equal(await result, null);
  for (const pid of [child.pid, descendant]) {
    const expires = Date.now() + 1000;
    for (;;) {
      try { process.kill(pid, 0); } catch (error) { assert.equal((error as NodeJS.ErrnoException).code, "ESRCH"); break; }
      assert.ok(Date.now() < expires, `owned lms fixture PID ${pid} survived its reap deadline`); await new Promise(resolve => setTimeout(resolve, 10));
    }
  }
});

test("LM Studio listing rejects cancellation after models finish while optional peer status is pending", async () => {
  const h = harness(); const controller = new AbortController(); let release!: (value: string | null) => void;
  const link = new Promise<string | null>((resolve) => { release = resolve; });
  const result = h.read(async (args) => args[0] === "ls" ? '[{"modelKey":"fixture","deviceIdentifier":null}]' : link, { signal: controller.signal });
  await turn(); controller.abort(); release(null); assert.equal((await result).ok, false);
  let calls = 0; await h.read(async () => { calls++; return '[]'; }, { signal: controller.signal }); assert.equal(calls, 0);
});


test("lms removes the admitted signal listener after caller options change", async () => {
  const h = harness();
  const admitted = new AbortController();
  const replacement = new AbortController();
  const options: Options = { signal: admitted.signal };
  const result = h.run(["ls", "--json"], options);
  await turn();
  options.signal = replacement.signal;
  h.child.stdout.write("valid");
  h.child.emit("close", 0);
  assert.equal(await result, "valid");
  assert.equal(getEventListeners(admitted.signal, "abort").length, 0);
  assert.equal(getEventListeners(replacement.signal, "abort").length, 0);
});

test("lms preserves admitted cancellation during cleanup after options change", async () => {
  let release!: (complete: boolean) => void;
  const cleanup = new Promise<boolean>((resolve) => { release = resolve; });
  const h = harness({ cleanup: () => cleanup });
  const admitted = new AbortController();
  const options: Options = { signal: admitted.signal };
  const result = h.run(["ls", "--json"], options);
  await turn();
  h.child.stdout.write("valid");
  h.child.emit("close", 0);
  options.signal = new AbortController().signal;
  admitted.abort();
  release(true);
  assert.equal(await result, null);
});

test("LM Studio listing keeps its admitted signal across asynchronous probes", async () => {
  const h = harness();
  const admitted = new AbortController();
  const options: Options = { signal: admitted.signal };
  const releases: Array<(value: string) => void> = [];
  const runner: Runner = () => new Promise<string>((resolve) => { releases.push(resolve); });
  const result = h.read(runner, options);
  options.signal = new AbortController().signal;
  admitted.abort();
  releases[0]("[]");
  releases[1]("{}");
  assert.equal((await result).ok, false);
});

for (const platform of ["darwin", "win32"]) test(`lms ${platform} stdout transport failure refuses a successful close`, async () => {
  const h = harness({ platform });
  const result = h.run(["ls", "--json"]);
  await turn();
  h.child.stdout.write("[]");
  let fault: unknown;
  try { h.child.stdout.emit("error", new Error("synthetic stdout transport failure")); } catch (error) { fault = error; }
  h.child.emit("close", 0);
  const value = await result;
  assert.equal(fault, undefined, "stdout error must have an owned listener");
  assert.equal(value, null, "failed transport must not certify a model listing");
  assert.deepEqual(h.cleaned, [h.child]);
  assert.equal(h.timers.size, 0);
});

test("lms stdout transport failure joins cleanup before returning refusal", async () => {
  let release!: (complete: boolean) => void;
  const cleanup = new Promise<boolean>((resolve) => { release = resolve; });
  const h = harness({ cleanup: () => cleanup });
  let settled = false;
  const result = h.run(["ls", "--json"]).then((value) => { settled = true; return value; });
  await turn();
  let fault: unknown;
  try { h.child.stdout.emit("error", new Error("synthetic stdout transport failure")); } catch (error) { fault = error; }
  await turn();
  const beforeCleanup = settled;
  h.child.emit("close", 0);
  release(true);
  const value = await result;
  assert.equal(fault, undefined);
  assert.equal(beforeCleanup, false);
  assert.equal(value, null);
  assert.deepEqual(h.cleaned, [h.child]);
  assert.equal(h.timers.size, 0);
});
