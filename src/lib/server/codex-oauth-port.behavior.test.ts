// Exercise bind classification only; never invoke OAuth or inspect/kill a real PID.
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { readFileSync } from "node:fs";
import { spawn as nativeSpawn, type ChildProcess } from "node:child_process";
import { StringDecoder } from "node:string_decoder";
import { PassThrough } from "node:stream";
import { systemDiagnosticEnvironment, terminateProcessTree } from "../process-execution.ts";
import { createServer, createConnection, type Server } from "node:net";
import { createContext as nativeCreateContext, runInContext } from "node:vm";
import { test } from "node:test";
import { transformSync } from "esbuild";
// Shared module-loader defaults only; process behavior stays explicit in each case.
function createContext(globals: Record<string, unknown>) {
  const requireModule = globals.require as (name: string) => unknown;
  return nativeCreateContext({ Buffer, performance, setTimeout, clearTimeout, ...globals, require(name: string) {
    if (name === "node:string_decoder") return { StringDecoder };
    if (name === "../process-execution.ts") return { systemDiagnosticEnvironment, terminateProcessTree: globals.terminateProcessTree ?? (async () => true) };
    return requireModule(name);
  } });
}

function fixtureChild(output: string, beforeClose?: () => void) {
  const child = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough(), exitCode: null as number | null, signalCode: null as string | null });
  queueMicrotask(() => { child.stdout.emit("data", Buffer.from(output)); beforeClose?.(); child.exitCode = 0; child.emit("close", 0); });
  return child;
}

const code = transformSync(readFileSync(new URL("./codex-oauth-port.ts", import.meta.url), "utf8"), { loader: "ts", format: "cjs" }).code;
for (const errorCode of ["EPERM", "EADDRNOTAVAIL", "ENOBUFS"]) test(`OAuth port bind ${errorCode} cannot certify a free port`, async () => {
  const server = Object.assign(new EventEmitter(), { unref() {}, listen(this: EventEmitter) { this.emit("error", { code: errorCode }); }, close(done: () => void) { done(); } });
  const module = { exports: {} as { portIsFree(port: number): Promise<boolean> } };
  runInContext(code, createContext({ performance, setTimeout, clearTimeout, AbortController, module, exports: module.exports, require(name: string) {
    if (name === "node:net") return { createServer: () => server };
    if (name === "node:child_process") return { execFile: () => { throw new Error("No process probe is authorized in this fixture"); } };
    
    throw new Error(`unexpected import ${name}`);
  } }));
  assert.equal(await module.exports.portIsFree(1455), false);
});

test("OAuth port synchronous listen failure remains unavailable without rejecting", async () => {
  const server = Object.assign(new EventEmitter(), { unref() {}, listen() { throw new Error("fixture bind failure"); }, close(done: () => void) { done(); } });
  const module = { exports: {} as { portIsFree(port: number): Promise<boolean> } };
  runInContext(code, createContext({ performance, setTimeout, clearTimeout, AbortController, module, exports: module.exports, require(name: string) {
    if (name === "node:net") return { createServer: () => server };
    if (name === "node:child_process") return { execFile: () => { throw new Error("No process probe is authorized"); } };
    
    throw new Error(`unexpected import ${name}`);
  } }));
  assert.equal(await module.exports.portIsFree(1455), false);
});


test("A codex-looking descriptor alone cannot authorize terminating a port holder", async () => {
  let probes = 0; const signals: unknown[] = [];
  const module = { exports: {} as { preflightCodexOAuthPort(): Promise<{ kind: string }> } };
  runInContext(code, createContext({ performance, setTimeout, clearTimeout, AbortController, module, exports: module.exports, process: { platform: "darwin", kill: (...args: unknown[]) => {
    signals.push(args); if (args[1] === 0) throw Object.assign(new Error("fixture exit"), { code: "ESRCH" });
  } }, require(name: string) {
    if (name === "node:net") return { createServer: () => {
      const server = Object.assign(new EventEmitter(), { unref() {}, close(done: () => void) { done(); }, listen() { if (++probes === 1) server.emit("error", { code: "EADDRINUSE" }); else server.emit("listening"); } }); return server;
    } };
    if (name === "node:child_process") return { execFile() {}, spawn: (command: string) => fixtureChild(command === "lsof" ? "4242\n" : "node /fixture/codex.js login") };
    
    throw new Error(`unexpected import ${name}`);
  } }));
  const outcome = await module.exports.preflightCodexOAuthPort();
  assert.deepEqual(signals, [], "No owned process receipt exists for this unrelated listener");
  assert.ok(outcome.kind === "held-by-other" || outcome.kind === "held-unknown");
});

test("OAuth preflight response explains unverified ownership for a codex-looking holder", async () => {
  const route = transformSync(readFileSync(new URL("../../app/api/onboarding/codex-port-preflight/route.ts", import.meta.url), "utf8"), { loader: "ts", format: "cjs" }).code;
  const module = { exports: {} as { POST(): Promise<{ body: { message: string }; status: number }> } };
  runInContext(route, createContext({ performance, setTimeout, clearTimeout, AbortController, module, exports: module.exports, require(name: string) {
    if (name === "next/server") return { NextResponse: { json: (body: unknown, options?: { status: number }) => ({ body, status: options?.status ?? 200 }) } };
    if (name === "@/lib/server/codex-oauth-port") return { CODEX_OAUTH_PORT: 1455, preflightCodexOAuthPort: async () => ({ kind: "held-by-other", pid: 4242, descriptor: "node /fixture/codex.js login" }) };
    throw new Error(`unexpected import ${name}`);
  } }));
  const response = await module.exports.POST();
  assert.equal(response.status, 409);
  assert.match(response.body.message, /ownership.*unverified/i);
  assert.doesNotMatch(response.body.message, /does not look like/i);
});

for (const closeError of [undefined, new Error("fixture close failure")]) test(`OAuth port close ${closeError ? "failure stays unavailable" : "success certifies a free port"}`, async () => {
  const server = Object.assign(new EventEmitter(), { unref() {}, listen(this: EventEmitter) { this.emit("listening"); }, close(done: (error?: Error) => void) { done(closeError); } });
  const module = { exports: {} as { portIsFree(port: number): Promise<boolean> } };
  runInContext(code, createContext({ performance, setTimeout, clearTimeout, AbortController, module, exports: module.exports, require(name: string) {
    if (name === "node:net") return { createServer: () => server };
    if (name === "node:child_process") return { execFile: () => { throw new Error("No process probe is authorized"); } };
    
    throw new Error(`unexpected import ${name}`);
  } }));
  assert.equal(await module.exports.portIsFree(1455), closeError === undefined);
});

for (const phase of ["deadline", "close-deadline", "overdue-close", "abort", "pre-abort"]) test(`OAuth port ${phase} is bounded and cannot certify freedom on late close`, async () => {
  const controller = new AbortController();
  if (phase === "pre-abort") controller.abort();
  let now = 0;
  let timer: (() => void) | undefined; let created = 0; let closes = 0; let listenSignal: AbortSignal | undefined;
  let closeDone: ((error?: Error) => void) | undefined;
  const server = Object.assign(new EventEmitter(), { unref() {}, listen(options: { signal?: AbortSignal }) { listenSignal = options.signal; }, close(done?: (error?: Error) => void) { closes++; closeDone = done; } });
  const module = { exports: {} as { portIsFree(port: number, options: { timeoutMs: number; signal: AbortSignal }): Promise<boolean> } };
  runInContext(code, createContext({ performance: { now: () => now }, AbortController, setTimeout(fn: () => void) { timer = fn; return 1; }, clearTimeout() {}, module, exports: module.exports, require(name: string) {
    if (name === "node:net") return { createServer: () => { created++; return server; } };
    if (name === "node:child_process") return { execFile: () => { throw new Error("No process probe is authorized"); } };
    
    throw new Error(`unexpected import ${name}`);
  } }));
  const pending = module.exports.portIsFree(1455, { timeoutMs: 20, signal: controller.signal });
  if (phase === "pre-abort") assert.equal(created, 0);
  else {
    assert.equal(typeof timer, "function", "A bind/close deadline must be armed before listening");
    if (phase === "overdue-close") {
      now = 21; server.emit("listening"); closeDone?.();
    }
    if (phase === "close-deadline") {
      server.emit("listening");
      let destroyed = false; server.emit("connection", { destroy() { destroyed = true; } });
      assert.equal(destroyed, true, "An accepted probe socket cannot hold server close open");
    }
    if (phase === "deadline" || phase === "close-deadline") timer!(); else if (phase !== "overdue-close") controller.abort();
    assert.equal(listenSignal?.aborted, true, "Native pending listen must receive cancellation");
    assert.ok(closes > 0, "Only the owned probe server is closed");
  }
  assert.equal(await pending, false);
  server.emit("listening"); closeDone?.();
  assert.equal(await pending, false, "Late successful close cannot upgrade failure");
});

for (const phase of ["pre-abort", "lsof", "ps"]) test(`OAuth preflight ${phase} cancellation stops further probing and ignores late results`, async () => {
  const controller = new AbortController(); if (phase === "pre-abort") controller.abort();
  const calls: string[] = []; let creates = 0;
  const module = { exports: {} as { preflightCodexOAuthPort(options: { signal: AbortSignal }): Promise<{ kind: string }> } };
  runInContext(code, createContext({ performance, setTimeout, clearTimeout, AbortController, process: { platform: "darwin" }, module, exports: module.exports, require(name: string) {
    if (name === "node:net") return { createServer: () => { creates++; const server = Object.assign(new EventEmitter(), { unref() {}, close() {}, listen() { server.emit("error", { code: "EADDRINUSE" }); } }); return server; } };
    if (name === "node:child_process") return { execFile() {}, spawn(command: string) { calls.push(command); return fixtureChild(command === "lsof" ? "4242\n" : "fixture holder", () => { if (phase === command) controller.abort(); }); } };
    
    throw new Error(`unexpected import ${name}`);
  } }));
  const outcome = await module.exports.preflightCodexOAuthPort({ signal: controller.signal });
  assert.equal(outcome.kind, "held-unknown");
  assert.equal(creates, phase === "pre-abort" ? 0 : 1);
  assert.deepEqual(calls, phase === "pre-abort" ? [] : phase === "lsof" ? ["lsof"] : ["lsof", "ps"]);
});

test("OAuth preflight POST forwards its request signal", async () => {
  const controller = new AbortController(); let received: AbortSignal | undefined;
  const route = transformSync(readFileSync(new URL("../../app/api/onboarding/codex-port-preflight/route.ts", import.meta.url), "utf8"), { loader: "ts", format: "cjs" }).code;
  const module = { exports: {} as { POST(request: { signal: AbortSignal }): Promise<unknown> } };
  runInContext(route, createContext({ module, exports: module.exports, require(name: string) {
    if (name === "next/server") return { NextResponse: { json: (body: unknown) => body } };
    if (name === "@/lib/server/codex-oauth-port") return { CODEX_OAUTH_PORT: 1455, preflightCodexOAuthPort: async (options?: { signal?: AbortSignal }) => { received = options?.signal; return { kind: "held-unknown" }; } };
    throw new Error(`unexpected import ${name}`);
  } }));
  await module.exports.POST({ signal: controller.signal });
  assert.equal(received, controller.signal);
});

test("OAuth holder PID output requires one complete positive uint32 decimal record", async () => {
  let stdout = "";
  const module = { exports: {} as { pidHoldingPort(port: number): Promise<number | null> } };
  runInContext(code, createContext({ module, exports: module.exports, process: { platform: "darwin" }, require(name: string) {
    if (name === "node:net") return { createServer() { throw new Error("No bind is authorized"); } };
    if (name === "node:child_process") return { spawn: () => fixtureChild(stdout) };
    
    throw new Error(`unexpected import ${name}`);
  } }));
  for (const [text, expected] of [
    ["4242\n", 4242], [" 4242\r\n", 4242], ["4294967295\n", 4294967295],
    ["4242junk\n", null], ["junk\n4242\n", null], ["0\n", null], ["-1\n", null],
    ["1.5\n", null], ["1e3\n", null], ["4294967296\n", null], ["4242\n4242\n", null], ["", null],
  ] as const) {
    stdout = text;
    assert.equal(await module.exports.pidHoldingPort(1455), expected, JSON.stringify(text));
  }
});

test("OAuth process descriptor rejects invalid PID selectors before invoking ps", async () => {
  let calls = 0;
  const module = { exports: {} as { describePid(pid: number): Promise<string> } };
  runInContext(code, createContext({ module, exports: module.exports, process: { platform: "darwin" }, require(name: string) {
    if (name === "node:net") return { createServer() { throw new Error("No bind is authorized"); } };
    if (name === "node:child_process") return { execFile() {}, spawn() { calls++; return fixtureChild("fixture"); } };
    
    throw new Error(`unexpected import ${name}`);
  } }));
  for (const pid of [0, -1, 1.5, NaN, Infinity, 4294967296]) assert.equal(await module.exports.describePid(pid), "");
  assert.equal(calls, 0);
  assert.equal(await module.exports.describePid(4242), "fixture");
  assert.equal(calls, 1);
});

function nativeProbeFixture() {
  const servers: Server[] = []; const ports: number[] = [];
  const module = { exports: {} as { portIsFree(port: number): Promise<boolean> } };
  runInContext(code, createContext({ performance, setTimeout, clearTimeout, AbortController, module, exports: module.exports, require(name: string) {
    if (name === "node:net") return { createServer: () => {
      const server = createServer(); servers.push(server);
      server.on("listening", () => { const address = server.address(); if (address && typeof address !== "string") ports.push(address.port); });
      return server;
    } };
    if (name === "node:child_process") return { execFile() { throw new Error("Native fixture must not discover processes"); } };
    
    throw new Error(`unexpected import ${name}`);
  } }));
  return { probe: module.exports.portIsFree, servers, ports };
}

test("native OAuth probe closes its own ephemeral loopback listener", { timeout: 5000 }, async (t) => {
  const fixture = nativeProbeFixture();
  t.after(() => { for (const server of fixture.servers) server.close(); });
  assert.equal(await fixture.probe(0), true);
  assert.equal(fixture.servers.length, 1);
  assert.equal(fixture.ports.length, 1);
  assert.ok(fixture.ports[0]! > 0);
  assert.equal(fixture.servers[0]!.listening, false);
  assert.equal(fixture.servers[0]!.address(), null);
});

test("native OAuth occupied-port probe preserves an owned listener and its protocol", { timeout: 5000 }, async (t) => {
  const sockets = new Set<ReturnType<typeof createConnection>>();
  const listener = createServer((socket) => { sockets.add(socket); socket.on("close", () => sockets.delete(socket)); socket.end("owned-fixture-ok"); });
  t.after(() => { for (const socket of sockets) socket.destroy(); listener.close(); });
  await new Promise<void>((resolve, reject) => { listener.once("error", reject); listener.listen({ port: 0, host: "127.0.0.1", exclusive: true }, resolve); });
  const address = listener.address(); assert.ok(address && typeof address !== "string");
  const fixture = nativeProbeFixture();
  t.after(() => { for (const server of fixture.servers) server.close(); });
  assert.equal(await fixture.probe(address.port), false);
  assert.equal(listener.listening, true);
  assert.equal(fixture.servers[0]!.listening, false);
  const received = await new Promise<string>((resolve, reject) => {
    const client = createConnection({ port: address.port, host: "127.0.0.1" }); sockets.add(client);
    let body = ""; client.setEncoding("utf8");
    client.on("data", (chunk) => { body += chunk; }); client.once("error", reject);
    client.once("end", () => { client.destroy(); resolve(body); });
    client.once("close", () => sockets.delete(client));
  });
  assert.equal(received, "owned-fixture-ok");
});

test("OAuth diagnostic launches avoid shell execution and expose bounded streams", async () => {
  const calls: string[] = [];
  const module = { exports: {} as { pidHoldingPort(port: number): Promise<number | null>; describePid(pid: number): Promise<string> } };
  runInContext(code, createContext({ module, exports: module.exports, process: { platform: "darwin" }, require(name: string) {
    if (name === "node:net") return { createServer() { throw new Error("No bind is authorized"); } };
    if (name === "node:child_process") return { execFile() {}, spawn(command: string, _args: string[], options: { shell?: boolean; detached?: boolean; stdio?: string[] }) { calls.push(command); assert.equal(options.shell, false); assert.equal(options.detached, true); assert.deepEqual(Array.from(options.stdio ?? []), ["ignore", "pipe", "pipe"]); return fixtureChild(command === "lsof" ? "4242\n" : "fixture"); } };
    
    throw new Error(`unexpected import ${name}`);
  } }));
  assert.equal(await module.exports.pidHoldingPort(1455), 4242);
  assert.equal(await module.exports.describePid(4242), "fixture");
  assert.deepEqual(calls, ["lsof", "ps"]);
});

test("native OAuth diagnostic buffer limits reject owned fixture stdout and stderr overflow", { timeout: 10000 }, async (t) => {
  for (const target of ["describePid", "pidHoldingPort"]) for (const stream of ["stdout", "stderr"]) {
    let launches = 0; let cleanups = 0; let deadlineFired = false; let child: ChildProcess | undefined;
    t.after(() => { if (child && child.exitCode === null && child.signalCode === null) child.kill("SIGKILL"); });
    const module = { exports: {} as Record<string, (value: number) => Promise<string | number | null>> };
    runInContext(code, createContext({ module, exports: module.exports, process: { platform: "darwin" },
      setTimeout(callback: () => void, milliseconds: number) { return setTimeout(() => { deadlineFired = true; callback(); }, milliseconds); },
      terminateProcessTree(candidate: ChildProcess) { assert.equal(candidate, child); cleanups++; return terminateProcessTree(candidate); },
      require(name: string) {
        if (name === "node:net") return { createServer() { throw new Error("No bind is authorized"); } };
        if (name === "node:child_process") return { execFile() {}, spawn(command: string, _args: string[], options: Parameters<typeof nativeSpawn>[2]) {
          assert.equal(command, target === "describePid" ? "ps" : "lsof"); launches++;
          child = nativeSpawn(process.execPath, ["-e", `if ('${stream}' === 'stderr') process.stdout.write('accepted-if-no-overflow'); process.${stream}.write('x'.repeat(65537)); setInterval(()=>{},1000)`], options); return child;
        } };
        
        throw new Error(`unexpected import ${name}`);
      },
    }));
    assert.equal(await module.exports[target]!(target === "describePid" ? 4242 : 1455), target === "describePid" ? "" : null);
    assert.equal(launches, 1); assert.equal(cleanups, 1, stream);
    assert.equal(deadlineFired, false, "Overflow must trigger cleanup before the deadline");
  }
});

test("OAuth diagnostics supply only fixed system search and locale settings", async () => {
  let calls = 0;
  const checkEnv = (env?: Record<string, string>) => {
    assert.ok(env, "Missing env inherits the server environment");
    assert.equal(Object.getPrototypeOf(env), null);
    assert.deepEqual(Object.keys(env).sort(), ["LANG", "LC_ALL", "PATH"]);
    assert.equal(env.PATH, "/usr/bin:/bin:/usr/sbin:/sbin");
    assert.equal(env.LANG, "C"); assert.equal(env.LC_ALL, "C");
  };
  const module = { exports: {} as { pidHoldingPort(port: number): Promise<number | null>; describePid(pid: number): Promise<string> } };
  runInContext(code, createContext({ module, exports: module.exports, process: { platform: "darwin", env: { PATH: "/fixture/untrusted", NODE_OPTIONS: "fixture-runtime-injection", PROVIDER_KEY: "fixture-secret" } }, require(name: string) {
    if (name === "node:net") return { createServer() { throw new Error("No bind is authorized"); } };
    if (name === "node:child_process") return { execFile() {}, spawn(command: string, _args: string[], options: { env?: Record<string, string> }) { calls++; checkEnv(options.env); return fixtureChild(command === "lsof" ? "4242\n" : "fixture"); } };
    
    throw new Error(`unexpected import ${name}`);
  } }));
  assert.equal(await module.exports.pidHoldingPort(1455), 4242);
  assert.equal(await module.exports.describePid(4242), "fixture");
  assert.equal(calls, 2);
});

test("native OAuth diagnostic fixture child receives the minimal environment", { timeout: 10000 }, async () => {
  let launches = 0;
  const module = { exports: {} as { describePid(pid: number): Promise<string> } };
  runInContext(code, createContext({ module, exports: module.exports, terminateProcessTree, process: { platform: process.platform, env: { PROVIDER_KEY: "fixture-secret", NODE_OPTIONS: "fixture-hook", PATH: "/fixture/untrusted" } }, require(name: string) {
    if (name === "node:net") return { createServer() { throw new Error("No bind is authorized"); } };
    if (name === "node:child_process") return { execFile() {}, spawn(command: string, _args: string[], options: Parameters<typeof nativeSpawn>[2]) {
      assert.equal(command, "ps"); launches++;
      return nativeSpawn(process.execPath, ["-e", "process.stdout.write(JSON.stringify(process.env))"], options);
    } };
    
    throw new Error(`unexpected import ${name}`);
  } }));
  const output = await module.exports.describePid(4242);
  if (process.platform === "win32") { assert.equal(output, ""); assert.equal(launches, 0); return; }
  assert.equal(launches, 1);
  const env = JSON.parse(output) as Record<string, string>;
  assert.equal(env.PROVIDER_KEY, undefined); assert.equal(env.NODE_OPTIONS, undefined);
  assert.equal(env.PATH, "/usr/bin:/bin:/usr/sbin:/sbin");
  assert.equal(env.LANG, "C"); assert.equal(env.LC_ALL, "C");
  {
    const nativeKeys = Object.keys(env).filter((key) => process.platform !== "darwin" || key !== "__CF_USER_TEXT_ENCODING").sort();
    assert.deepEqual(nativeKeys, ["LANG", "LC_ALL", "PATH"]);
  }
});

for (const kind of ["held-by-other", "cleared-stale-codex"]) test(`OAuth preflight ${kind} response omits raw process arguments and paths`, async () => {
  const route = transformSync(readFileSync(new URL("../../app/api/onboarding/codex-port-preflight/route.ts", import.meta.url), "utf8"), { loader: "ts", format: "cjs" }).code;
  const module = { exports: {} as { POST(): Promise<{ body: { descriptor?: string; message: string }; status: number }> } };
  runInContext(route, createContext({ module, exports: module.exports, require(name: string) {
    if (name === "next/server") return { NextResponse: { json: (body: unknown, options?: { status: number }) => ({ body, status: options?.status ?? 200 }) } };
    if (name === "@/lib/server/codex-oauth-port") return { CODEX_OAUTH_PORT: 1455, preflightCodexOAuthPort: async () => ({ kind, pid: 4242, killedPid: 4242, descriptor: "node /fixture/private/profile --credential fixture-secret-value\nextra-argument" }) };
    throw new Error(`unexpected import ${name}`);
  } }));
  const response = await module.exports.POST();
  assert.equal(response.status, kind === "held-by-other" ? 409 : 200);
  assert.equal(response.body.descriptor, "");
  assert.doesNotMatch(JSON.stringify(response.body), /fixture-secret-value|private\/profile|extra-argument/);
  assert.match(response.body.message, /4242/);
});

for (const target of ["describePid", "pidHoldingPort"]) for (const stream of ["stdout", "stderr"] as const) test(`OAuth ${target} ${stream} stream failure waits for one cleanup and refuses late success`, async () => {
  const child = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough() });
  let release!: (complete: boolean) => void;
  const cleanup = new Promise<boolean>((resolve) => { release = resolve; });
  let cleanups = 0;
  const timers = new Set<() => void>();
  const module = { exports: {} as Record<string, (value: number) => Promise<string | number | null>> };
  runInContext(code, createContext({ module, exports: module.exports, process: { platform: "darwin" },
    setTimeout(fn: () => void) { timers.add(fn); return fn; }, clearTimeout(fn: () => void) { timers.delete(fn); },
    terminateProcessTree(candidate: unknown) { assert.equal(candidate, child); cleanups++; return cleanup; },
    require(name: string) {
      if (name === "node:net") return { createServer() { throw new Error("No bind authorized"); } };
      if (name === "node:child_process") return { spawn: () => child };
      throw new Error(`unexpected import ${name}`);
    },
  }));
  let settled = false;
  const result = module.exports[target]!(target === "describePid" ? 4242 : 1455).then((value) => { settled = true; return value; });
  child.stdout.write(target === "describePid" ? "valid descriptor" : "4242\n");
  const faults: unknown[] = [];
  for (let i = 0; i < 2; i++) {
    try { child[stream].emit("error", new Error("synthetic stream failure")); } catch (error) { faults.push(error); }
  }
  const cleanupBeforeClose = cleanups;
  child.emit("close", 0);
  await Promise.resolve();
  const beforeCleanup = settled;
  release(true);
  const value = await result;
  assert.deepEqual(faults, [], "every stream failure must be consumed");
  assert.equal(cleanupBeforeClose, 1, "stream failure starts cleanup before close or deadline");
  assert.equal(beforeCleanup, false);
  assert.equal(cleanups, 1);
  assert.equal(value, target === "describePid" ? "" : null);
  assert.equal(timers.size, 0);
});
