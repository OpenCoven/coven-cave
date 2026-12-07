// Executes the actual probe wrapper with injected process results; no installer or user state.
import assert from "node:assert/strict";
import { execFile, type ChildProcess } from "node:child_process";
import { promisify } from "node:util";
import { getEventListeners } from "node:events";
import { constants, readFileSync } from "node:fs";
import * as fsPromises from "node:fs/promises";
import path from "node:path";
import { tmpdir } from "node:os";
import * as zlib from "node:zlib";
import { test } from "node:test";
import { createContext, runInContext } from "node:vm";
import ts from "typescript";
import { transformSync } from "esbuild";

const source = readFileSync(new URL("./managed-node-toolchain.ts", import.meta.url), "utf8");
const ast = ts.createSourceFile("probe.ts", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
const selected = ast.statements.filter((node) => ts.isFunctionDeclaration(node)
  && ["isProbeTimeout", "runManagedNodeProbe"].includes(node.name?.text ?? ""));
assert.equal(selected.length, 2);
const code = transformSync(selected.map((node) => node.getText(ast)).join("\n") + "\nmodule.exports = runManagedNodeProbe;", { loader: "ts", format: "cjs" }).code;
type Run = (file: string, args: readonly string[], options: { maxBuffer?: number; shell?: boolean; signal?: AbortSignal }) => Promise<{ stdout: string; stderr: string }> & { child?: ChildProcess };
function harness() {
  let elapsed = 0;
  const module = { exports: undefined as unknown as (run: Run, label: string, file: string, args: readonly string[], env: object, timeout: number, signal?: AbortSignal) => Promise<{ stdout: string; stderr: string }> };
  runInContext(code, createContext({ module, Buffer, Error, performance: { now: () => elapsed } }));
  return { run: (exec: Run, timeout = 1500, signal?: AbortSignal) => module.exports(exec, "Node.js", "/owned path 工具/node", ["--version"], {}, timeout, signal), advance: (ms: number) => { elapsed = ms; } };
}

test("managed probe refuses a late success before timer callback dispatch", async () => {
  const h = harness();
  await assert.rejects(h.run(async () => { h.advance(1500); return { stdout: "v24.18.0", stderr: "" }; }), /timed out/);
});
test("managed probe refuses a combined UTF8 result above its output budget", async () => {
  const h = harness();
  await assert.rejects(h.run(async () => ({ stdout: "工".repeat(15000), stderr: "x".repeat(22000) })), /output.*limit/i);
});
test("managed probe accepts an exact combined output budget", async () => {
  const h = harness();
  const result = await h.run(async () => ({ stdout: "x".repeat(32768), stderr: "y".repeat(32768) }));
  assert.equal(Buffer.byteLength(result.stdout) + Buffer.byteLength(result.stderr), 65536);
});
test("managed probe bounds actual owned Node output before completion", async () => {
  const h = harness();
  const exec = promisify(execFile);
  await assert.rejects(h.run(async (_file, _args, options) => exec(process.execPath,
    ["-e", "process.stdout.write('x'.repeat(200000))"], { ...options, encoding: "utf8", env: { NODE_ENV: "test", PATH: "/usr/bin:/bin" } })), /maxBuffer|output.*limit/i);
});

test("managed probe timeout bounds an owned direct child with a POSIX TERM handler", { timeout: 5000 }, async (t) => {
  const h = harness(); const exec = promisify(execFile); let ready = false, output = "";
  const started = performance.now();
  const outcome = await h.run(async (_file, _args, options) => {
    const pending = exec(process.execPath, ["-e", "process.on('SIGTERM',()=>{}); process.stdout.write('OWNED_READY\\n'); setTimeout(()=>process.exit(0),1500);"],
      { ...options, encoding: "utf8", env: { NODE_ENV: "test", PATH: "/usr/bin:/bin" } });
    pending.child.stdout?.on("data", (chunk: Buffer | string) => { output += String(chunk); if (output.includes("OWNED_READY")) ready = true; });
    return pending;
  }, 250).then((value) => ({ value, error: null }), (error: unknown) => ({ value: null, error }));
  const elapsed = performance.now() - started;
  t.diagnostic(JSON.stringify({ elapsedMs: elapsed, ready, platform: process.platform, requestedTimeoutMs: 250, ownedSelfDeadlineMs: 1500, scope: "Owned direct child only; no descendant or identity proof" }));
  assert.equal(ready, true, "Owned child must install its TERM handler before timeout; otherwise fixture is inconclusive");
  assert.ok(elapsed < 1000, `Timeout waited ${elapsed}ms for the child's 1500ms self-deadline`);
  assert.match((outcome.error as Error)?.message ?? "No timeout refusal", /timed out/);
});

test("managed probe pre-abort refuses its process edge", async () => {
  const h = harness(); const c = new AbortController(); const reason = new Error("owned probe aborted"); c.abort(reason); let calls = 0;
  await assert.rejects(h.run(async () => { calls++; return { stdout: "v24.18.0", stderr: "" }; }, 1500, c.signal), (error: unknown) => error === reason);
  assert.equal(calls, 0);
});
test("managed probe cancellation kills its owned direct child before the timeout", { timeout: 5000 }, async (t) => {
  const h = harness(); const c = new AbortController(); const reason = new Error("owned active probe stopped"); const exec = promisify(execFile);
  let output = "", ready = false, closedAt = 0, closed!: Promise<void>; const signals: string[] = []; const started = performance.now();
  const outcome = await h.run((_file, _args, options) => {
    const pending = exec(process.execPath, ["-e", "process.on('SIGTERM',()=>{}); process.stdout.write('OWNED_READY\\n'); setTimeout(()=>process.exit(0),1800);"],
      { ...options, encoding: "utf8", env: { NODE_ENV: "test", PATH: "/usr/bin:/bin" } });
    const kill = pending.child.kill.bind(pending.child);
    pending.child.kill = (signal) => { signals.push(String(signal)); return kill(signal); };
    closed = new Promise<void>((resolve) => pending.child.once("close", () => { closedAt = performance.now(); resolve(); }));
    pending.child.stdout?.on("data", (chunk: Buffer | string) => { output += String(chunk); if (!ready && output.includes("OWNED_READY")) { ready = true; c.abort(reason); } });
    return pending;
  }, 1500, c.signal).then((value) => ({ value, error: null }), (error: unknown) => ({ value: null, error }));
  const elapsed = performance.now() - started; await closed;
  t.diagnostic(JSON.stringify({ elapsedMs: elapsed, rootCloseElapsedMs: closedAt - started, signals, ready, platform: process.platform, probeTimeoutMs: 1500, ownedSelfDeadlineMs: 1800, scope: "Owned direct child; callback cancellation is not descendant or retirement proof" }));
  assert.equal(ready, true); assert.ok(elapsed < 1000, `Cancellation waited ${elapsed}ms for timeout`);
  assert.ok(closedAt - started < 1000, `Owned root closed after ${closedAt - started}ms`); assert.ok(signals.includes("SIGKILL")); assert.equal(outcome.error, reason);
  assert.equal(getEventListeners(c.signal, "abort").length, 0);
});

test("managed probe removes its owned abort hook after successful completion", async () => {
  const h = harness(); const c = new AbortController(); let kills = 0;
  const child = { exitCode: null, signalCode: null, kill: () => { kills++; return true; } } as unknown as ChildProcess;
  const result = await h.run(() => Object.assign(Promise.resolve({ stdout: "v24.18.0", stderr: "" }), { child }), 1500, c.signal);
  c.abort(); assert.equal(result.stdout, "v24.18.0"); assert.equal(kills, 0); assert.equal(getEventListeners(c.signal, "abort").length, 0);
});
test("managed probe abort recheck never signals a known-exited child", async () => {
  const h = harness(); const c = new AbortController(); const reason = new Error("owned admission abort"); let kills = 0;
  const child = { exitCode: 0, signalCode: null, kill: () => { kills++; return true; } } as unknown as ChildProcess;
  await assert.rejects(h.run(() => { c.abort(reason); return Object.assign(Promise.resolve({ stdout: "v24.18.0", stderr: "" }), { child }); }, 1500, c.signal), (error: unknown) => error === reason);
  assert.equal(kills, 0); assert.equal(getEventListeners(c.signal, "abort").length, 0);
});
for (const failure of ["false", "throw"] as const) test(`managed probe ${failure} kill result cannot turn cancellation into success`, async () => {
  const h = harness(); const c = new AbortController(); const reason = new Error("owned refusal"); let release!: (result: { stdout: string; stderr: string }) => void, kills = 0;
  const child = { exitCode: null, signalCode: null, kill: () => { kills++; if (failure === "throw") throw new Error("owned kill unavailable"); return false; } } as unknown as ChildProcess;
  const pending = h.run(() => Object.assign(new Promise<{ stdout: string; stderr: string }>((resolve) => { release = resolve; }), { child }), 1500, c.signal)
    .then((value) => ({ value, error: null }), (error: unknown) => ({ value: null, error }));
  c.abort(reason); release({ stdout: "v24.18.0", stderr: "" }); const result = await pending;
  assert.equal(result.error, reason); assert.equal(kills, 1); assert.equal(getEventListeners(c.signal, "abort").length, 0);
});

// Exercise the unchanged archive response consumer with real owned web streams.
// Regressions caught: awaiting cancellation before refusal, retained locks,
// declared-length refusal without teardown, and accepting an aborted EOF.
const responseFunction = ast.statements.filter((node) => ts.isFunctionDeclaration(node) && node.name?.text === "responseBuffer");
assert.equal(responseFunction.length, 1);
const responseCode = transformSync(responseFunction[0]!.getText(ast) + "\nmodule.exports = responseBuffer;", { loader: "ts", format: "cjs" }).code;
function archiveReader() {
  const module = { exports: undefined as unknown as (response: Response, maxBytes: number, signal?: AbortSignal) => Promise<Buffer> };
  runInContext(responseCode, createContext({ module, Buffer, Error, Number, Promise }));
  return module.exports;
}

test("managed archive reader releases a completed exact-limit stream", async () => {
  const body = new ReadableStream<Uint8Array>({ start(controller) { controller.enqueue(new Uint8Array([1, 2, 3])); controller.close(); } });
  assert.deepEqual(await archiveReader()(new Response(body), 3), Buffer.from([1, 2, 3]));
  assert.equal(body.locked, false);
});

test("managed archive overflow refuses without awaiting stalled source cancellation", async () => {
  let cancelled = 0, settle!: () => void;
  const body = new ReadableStream<Uint8Array>({
    start(controller) { controller.enqueue(new Uint8Array([1, 2, 3, 4])); },
    cancel() { cancelled++; return new Promise<void>((resolve) => { settle = resolve; }); },
  });
  const outcome = archiveReader()(new Response(body), 3).then(() => "accepted", (error: unknown) => (error as Error).message);
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const result = await Promise.race([outcome, new Promise<string>((resolve) => { timer = setTimeout(() => resolve("still awaiting cancellation"), 100); })]);
    assert.match(result, /approved size limit/);
    assert.equal(cancelled, 1);
    assert.equal(body.locked, false);
  } finally { clearTimeout(timer); settle?.(); await outcome; }
});

test("managed archive declared oversize initiates body cancellation", async () => {
  let cancelled = 0;
  const body = new ReadableStream<Uint8Array>({ cancel() { cancelled++; } });
  await assert.rejects(archiveReader()(new Response(body, { headers: { "content-length": "4" } }), 3), /approved size limit/);
  assert.equal(cancelled, 1); assert.equal(body.locked, false);
});

test("managed archive abort refuses a pending read and releases its lock", async () => {
  const controller = new AbortController(); let cancelled = 0, settle!: () => void;
  const body = new ReadableStream<Uint8Array>({ cancel() { cancelled++; return new Promise<void>((resolve) => { settle = resolve; }); } });
  const outcome = archiveReader()(new Response(body), 3, controller.signal);
  controller.abort(new Error("owned archive cancelled"));
  try {
    await assert.rejects(outcome, /cancelled/);
    assert.equal(cancelled, 1); assert.equal(body.locked, false);
    assert.equal(getEventListeners(controller.signal, "abort").length, 0);
  } finally { settle?.(); }
});

test("managed archive read failure releases its reader lock", async () => {
  const body = new ReadableStream<Uint8Array>({ start(controller) { controller.error(new Error("owned transport failure")); } });
  await assert.rejects(archiveReader()(new Response(body), 3), /owned transport failure/);
  assert.equal(body.locked, false);
});

// Bound decompressor output before a lying ZIP size can allocate a large result.
function deflatedZip(data: Buffer, declaredSize = data.length, entryName = "node-工具/npm.txt"): Buffer {
  const name = Buffer.from(entryName); const compressed = zlib.deflateRawSync(data);
  let crc = 0xffffffff;
  for (const byte of data) { crc ^= byte; for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0); }
  crc = (crc ^ 0xffffffff) >>> 0;
  const local = Buffer.alloc(30); local.writeUInt32LE(0x04034b50); local.writeUInt16LE(20, 4); local.writeUInt16LE(0x800, 6); local.writeUInt16LE(8, 8); local.writeUInt32LE(crc, 14); local.writeUInt32LE(compressed.length, 18); local.writeUInt32LE(declaredSize, 22); local.writeUInt16LE(name.length, 26);
  const central = Buffer.alloc(46); central.writeUInt32LE(0x02014b50); central.writeUInt16LE(20, 6); central.writeUInt16LE(0x800, 8); central.writeUInt16LE(8, 10); central.writeUInt32LE(crc, 16); central.writeUInt32LE(compressed.length, 20); central.writeUInt32LE(declaredSize, 24); central.writeUInt16LE(name.length, 28);
  const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50); end.writeUInt16LE(1, 8); end.writeUInt16LE(1, 10); end.writeUInt32LE(central.length + name.length, 12); end.writeUInt32LE(local.length + name.length + compressed.length, 16);
  return Buffer.concat([local, name, compressed, central, name, end]);
}
async function zipHarness(t: { after: (callback: () => Promise<unknown>) => void }) {
  const root = await fsPromises.mkdtemp(path.join(tmpdir(), "c6303-zip-工具-")); t.after(async () => {
    // Restore only this known owned fixture directory if a regression removes
    // traversal rights; cleanup must not mask the original assertion failure.
    await fsPromises.chmod(path.join(root, "node-工具"), 0o755).catch((error: NodeJS.ErrnoException) => { if (error.code !== "ENOENT") throw error; });
    await fsPromises.rm(root, { recursive: true, force: true });
  });
  let inflatedBytes = 0, inflaterCalls = 0;
  const modules: Record<string, unknown> = { "node:fs": { constants }, "node:fs/promises": fsPromises, "node:path": path,
    "node:zlib": { gunzipSync: zlib.gunzipSync, inflateRawSync: (input: Buffer, options?: zlib.ZlibOptions) => { inflaterCalls++; const result = zlib.inflateRawSync(input, options); inflatedBytes += result.length; return result; } },
  };
  const module = { exports: {} as { extractSafeZip: (archive: Buffer, root: string) => Promise<void> } };
  const archiveCode = transformSync(readFileSync(new URL("./managed-node-archive.ts", import.meta.url), "utf8"), { loader: "ts", format: "cjs" }).code;
  runInContext(archiveCode, createContext({ module, exports: module.exports, Buffer, Error, require: (name: string) => { assert.ok(Object.hasOwn(modules, name), name); return modules[name]; } }));
  return { run: (archive: Buffer) => module.exports.extractSafeZip(archive, root), root, counts: () => ({ inflatedBytes, inflaterCalls }) };
}
for (const declared of [0, 1]) test(`managed ZIP refuses inflated output beyond declared ${declared} bytes before materializing it`, async (t) => {
  const h = await zipHarness(t); await assert.rejects(h.run(deflatedZip(Buffer.alloc(65536, 97), declared)), /archive rejected/);
  assert.equal(h.counts().inflaterCalls, 1); assert.equal(h.counts().inflatedBytes, 0);
  assert.deepEqual(await fsPromises.readdir(h.root), []);
});
for (const data of [Buffer.alloc(0), Buffer.from("npm")]) test(`managed ZIP preserves ordinary deflated entry of ${data.length} bytes`, async (t) => {
  const h = await zipHarness(t); await h.run(deflatedZip(data));
  assert.deepEqual(await fsPromises.readFile(path.join(h.root, "node-工具", "npm.txt")), data);
  assert.equal(h.counts().inflatedBytes, data.length);
});

test("managed ZIP explicit directories permit subsequent contained file extraction", async (t) => {
  const h = await zipHarness(t); await h.run(deflatedZip(Buffer.alloc(0), 0, "node-工具/"));
  await h.run(deflatedZip(Buffer.from("npm")));
  assert.equal(await fsPromises.readFile(path.join(h.root, "node-工具", "npm.txt"), "utf8"), "npm");
});
