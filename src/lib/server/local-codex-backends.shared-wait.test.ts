import assert from "node:assert/strict";
import { getEventListeners } from "node:events";
import { readFileSync } from "node:fs";
import { createContext, runInContext } from "node:vm";
import { test } from "node:test";
import ts from "typescript";
import { transformSync } from "esbuild";
import { LOCAL_CODEX_BACKENDS } from "../local-codex.ts";
import { EMPTY_LOCAL_MODEL_SETTINGS } from "./local-models-settings.ts";
import { clearLocalCodexProbeCache, probeLocalCodexBackend, readLocalModelsStatus } from "./local-codex-backends.ts";
const info = LOCAL_CODEX_BACKENDS["codex-lmstudio"];
const turn = () => new Promise<void>((resolve) => setImmediate(resolve));
const base = { env: {}, settings: EMPTY_LOCAL_MODEL_SETTINGS, lms: async () => "[]" };
const response = () => new Response('{"data":[]}');

test("local probe pre-abort refuses new shared work", async () => {
  clearLocalCodexProbeCache();
  const controller = new AbortController(); controller.abort(); let calls = 0;
  await assert.rejects(probeLocalCodexBackend(info, { ...base, signal: controller.signal, fetchImpl: async () => { calls++; return response(); } }), { name: "AbortError" });
  assert.equal(calls, 0);
});

test("local probe aborted waiter preserves peer discovery and its admitted signal", async () => {
  clearLocalCodexProbeCache();
  let release!: (value: Response) => void; let calls = 0; let workerSignal: AbortSignal | null | undefined;
  const fetchImpl = async (_url: string, init?: RequestInit) => { calls++; workerSignal = init?.signal; return new Promise<Response>((resolve) => { release = resolve; }); };
  const controller = new AbortController(); const reason = new Error("owned waiter cancelled");
  const options = { ...base, fetchImpl, signal: controller.signal };
  let settled = false;
  const first = probeLocalCodexBackend(info, options).then((value) => { settled = true; return { value, error: null }; }, (error: unknown) => { settled = true; return { value: null, error }; });
  const second = probeLocalCodexBackend(info, { ...base, fetchImpl });
  await turn(); options.signal = new AbortController().signal; controller.abort(reason); await turn();
  const prompt = settled; const listeners = getEventListeners(controller.signal, "abort").length;
  release(response()); const [aborted, peer] = await Promise.all([first, second]);
  assert.equal(prompt, true); assert.equal(aborted.error, reason); assert.equal(peer.kind, "available");
  assert.equal(listeners, 0); assert.equal(workerSignal?.aborted, false); assert.equal(calls, 1);
  assert.equal((await probeLocalCodexBackend(info, { ...base, fetchImpl })).kind, "available"); assert.equal(calls, 1);
});

test("local probe pre-abort refuses a warm cache without poisoning it", async () => {
  clearLocalCodexProbeCache(); let calls = 0;
  const options = { ...base, fetchImpl: async () => { calls++; return response(); } };
  await probeLocalCodexBackend(info, options);
  const controller = new AbortController(); controller.abort();
  await assert.rejects(probeLocalCodexBackend(info, { ...options, signal: controller.signal }), { name: "AbortError" });
  assert.equal((await probeLocalCodexBackend(info, options)).kind, "available"); assert.equal(calls, 1);
});

test("local probe successful waiter removes its signal listener", async () => {
  clearLocalCodexProbeCache(); const controller = new AbortController();
  assert.equal((await probeLocalCodexBackend(info, { ...base, signal: controller.signal, fetchImpl: async () => response() })).kind, "available");
  assert.equal(getEventListeners(controller.signal, "abort").length, 0);
});

test("local status pre-abort admits no backend work", async () => {
  clearLocalCodexProbeCache(); const controller = new AbortController(); controller.abort(); let calls = 0;
  await assert.rejects(readLocalModelsStatus({ ...base, editable: false, signal: controller.signal, fetchImpl: async () => { calls++; throw new Error("must not fetch"); } }), { name: "AbortError" });
  assert.equal(calls, 0);
});

// Actual GET AST with only status/auth/NextResponse edges controlled.
const source = readFileSync(new URL("../../app/api/local-models/route.ts", import.meta.url), "utf8");
const ast = ts.createSourceFile("route.ts", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
const get = ast.statements.find((node): node is ts.FunctionDeclaration => ts.isFunctionDeclaration(node) && node.name?.text === "GET"); assert.ok(get);
const code = transformSync(get.getText(ast), { loader: "ts", format: "cjs" }).code;
function route(reader: (options: { signal?: AbortSignal }) => Promise<unknown>) {
  const module = { exports: {} as { GET: (req: Request) => Promise<Response> } };
  runInContext(code, createContext({ module, exports: module.exports, URL, NextResponse: { json: (value: unknown, init?: ResponseInit) => Response.json(value, init) }, rejectNonLocalRequest: () => null, readLocalModelsStatus: reader }));
  return module.exports.GET;
}
test("local models GET pre-abort avoids reading status", async () => {
  let calls = 0; const get = route(async () => { calls++; return { ok: true }; });
  const controller = new AbortController(); controller.abort();
  assert.equal((await get(new Request("http://localhost/api/local-models", { signal: controller.signal }))).status, 499); assert.equal(calls, 0);
});
test("local models GET forwards cancellation and refuses a late status", async () => {
  let release!: () => void; let admitted: AbortSignal | undefined;
  const get = route(async (options) => { admitted = options.signal; await new Promise<void>((resolve) => { release = resolve; options.signal?.addEventListener("abort", () => resolve(), { once: true }); }); options.signal?.throwIfAborted(); return { ok: true }; });
  const controller = new AbortController(); const req = new Request("http://localhost/api/local-models", { signal: controller.signal });
  let settled = false; const pending = get(req).then((value) => { settled = true; return value; });
  await turn(); controller.abort(); await turn(); const prompt = settled; release();
  assert.equal((await pending).status, 499); assert.equal(prompt, true); assert.equal(admitted, req.signal);
});
test("local models GET preserves a live status response", async () => {
  const get = route(async () => ({ ok: true, backends: [] })); const result = await get(new Request("http://localhost/api/local-models"));
  assert.equal(result.status, 200); assert.deepEqual(await result.json(), { ok: true, backends: [] });
});

test("local Codex preflight pre-abort starts no shared probe", async () => {
  const { preflightLocalCodex } = await import("./local-codex-backends.ts");
  clearLocalCodexProbeCache(); const controller = new AbortController(); controller.abort(); let calls = 0;
  await assert.rejects(preflightLocalCodex("codex-lmstudio", "lmstudio/fixture", { ...base, signal: controller.signal, fetchImpl: async () => { calls++; return response(); } }), { name: "AbortError" });
  assert.equal(calls, 0);
});

test("local Codex preflight abort releases only its shared wait", async () => {
  const { preflightLocalCodex } = await import("./local-codex-backends.ts");
  clearLocalCodexProbeCache(); let release!: (value: Response) => void; let calls = 0;
  const fetchImpl = async () => { calls++; return new Promise<Response>((resolve) => { release = resolve; }); };
  const controller = new AbortController(); let settled = false;
  const pending = preflightLocalCodex("codex-lmstudio", "lmstudio/fixture", { ...base, signal: controller.signal, fetchImpl }).then((value) => { settled = true; return { value, error: null }; }, (error: unknown) => { settled = true; return { value: null, error }; });
  const peer = probeLocalCodexBackend(info, { ...base, fetchImpl });
  await turn(); controller.abort(); await turn(); const prompt = settled; release(response());
  const [cancelled, live] = await Promise.all([pending, peer]);
  assert.equal(prompt, true); assert.equal((cancelled.error as Error)?.name, "AbortError"); assert.equal(live.kind, "available"); assert.equal(calls, 1);
});

test("local Codex preflight retains cancellation while settings I/O is pending", async () => {
  const source = readFileSync(new URL("./local-codex-backends.ts", import.meta.url), "utf8");
  const ast = ts.createSourceFile("backend.ts", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const names = new Set(["waitForLocalProbe", "preflightLocalCodex"]);
  const functions = ast.statements.filter((node): node is ts.FunctionDeclaration => ts.isFunctionDeclaration(node) && Boolean(node.name && names.has(node.name.text)));
  assert.equal(functions.length, 2);
  const code = transformSync(functions.map((node) => node.getText(ast)).join("\n"), { loader: "ts", format: "cjs" }).code;
  let release!: (value: typeof EMPTY_LOCAL_MODEL_SETTINGS) => void; let probes = 0;
  const module = { exports: {} as { preflightLocalCodex: (_harness: string, _model: string, options: { signal: AbortSignal }) => Promise<unknown> } };
  runInContext(code, createContext({ module, exports: module.exports, localCodexBackendInfo: () => info, localCodexNativeModel: () => "fixture", readLocalModelSettings: () => new Promise((resolve) => { release = resolve; }), probeLocalCodexBackend: async () => { probes++; return { kind: "unreachable", endpoint: "fixture" }; } }));
  const controller = new AbortController(); const reason = new Error("owned settings wait cancelled"); const options = { signal: controller.signal }; let settled = false;
  const pending = module.exports.preflightLocalCodex("codex-lmstudio", "lmstudio/fixture", options).then((value) => { settled = true; return { value, error: null }; }, (error: unknown) => { settled = true; return { value: null, error }; });
  options.signal = new AbortController().signal; controller.abort(reason); await turn(); const prompt = settled; release(EMPTY_LOCAL_MODEL_SETTINGS); const result = await pending;
  assert.equal(prompt, true); assert.equal(result.error, reason); assert.equal(probes, 0); assert.equal(getEventListeners(controller.signal, "abort").length, 0);
});

// Actual cache declarations/function, with wall and elapsed clocks independent.
function cacheClockHarness() {
  const source = readFileSync(new URL("./local-codex-backends.ts", import.meta.url), "utf8");
  const ast = ts.createSourceFile("backend.ts", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const variables = new Set(["CACHE_TTL_MS", "FAILURE_TTL_MS", "cache"]);
  const functions = new Set(["waitForLocalProbe", "probeLocalCodexBackend"]);
  const nodes = ast.statements.filter((node) =>
    (ts.isVariableStatement(node) && node.declarationList.declarations.some((d) => ts.isIdentifier(d.name) && variables.has(d.name.text))) ||
    (ts.isFunctionDeclaration(node) && Boolean(node.name && functions.has(node.name.text))) ||
    (ts.isClassDeclaration(node) && node.name?.text === "ProbeError"));
  assert.equal(nodes.length, 6);
  const code = transformSync(nodes.map((node) => node.getText(ast)).join("\n"), { loader: "ts", format: "cjs" }).code;
  type Result = { kind: string; endpoint: string; models: never[]; version: null; deviceCheck: string };
  const value: Result = { kind: "available", endpoint: "http://127.0.0.1:1234", models: [], version: null, deviceCheck: "checked" };
  const workers: Array<{ resolve: (value: Result) => void; reject: (error: Error) => void }> = [];
  let wall = 0, elapsed = 0;
  const module = { exports: {} as { probeLocalCodexBackend: (info: unknown, options: { settings: object; fresh?: boolean }) => Promise<Result> } };
  const worker = () => new Promise<Result>((resolve, reject) => { workers.push({ resolve, reject }); });
  runInContext(code, createContext({ module, exports: module.exports, Date: { now: () => wall }, performance: { now: () => elapsed }, fetch: () => { throw new Error("must not fetch"); }, resolveLocalCodexEndpoint: () => ({ ok: true, endpoint: value.endpoint }), probeLmStudio: worker, probeOllama: worker }));
  return { workers, value, run: (fresh = false) => module.exports.probeLocalCodexBackend(info, { settings: {}, fresh }), clocks: (nextWall: number, nextElapsed: number) => { wall = nextWall; elapsed = nextElapsed; }, release: () => { for (const worker of workers) worker.resolve(value); } };
}

test("local probe cache expires after elapsed TTL despite wall-clock rollback", async () => {
  const h = cacheClockHarness(); const first = h.run(); h.workers[0].resolve(h.value); await first;
  h.clocks(-100_000, 15_000); const next = h.run();
  try { assert.equal(h.workers.length, 2); }
  finally { h.release(); await next; }
});

test("local probe cache survives a forward wall jump within elapsed TTL", async () => {
  const h = cacheClockHarness(); const first = h.run(); h.workers[0].resolve(h.value); await first;
  h.clocks(100_000_000, 1_000); const next = h.run();
  try { assert.equal(h.workers.length, 1); }
  finally { h.release(); await next; }
});

test("local probe keeps one in-flight discovery beyond the cache TTL", async () => {
  const h = cacheClockHarness(); const first = h.run(); h.clocks(20_000, 20_000); const second = h.run();
  try { assert.equal(h.workers.length, 1); }
  finally { h.release(); await Promise.all([first, second]); }
});

test("local probe success TTL starts at discovery completion", async () => {
  const h = cacheClockHarness(); const first = h.run(); h.clocks(20_000, 20_000); h.workers[0].resolve(h.value); await first;
  h.clocks(34_000, 34_000); const next = h.run();
  try { assert.equal(h.workers.length, 1); }
  finally { h.release(); await next; }
});

test("local probe failure TTL starts at discovery completion", async () => {
  const h = cacheClockHarness(); const first = h.run(); h.clocks(20_000, 20_000); h.workers[0].reject(new Error("controlled failure")); assert.equal((await first).kind, "unreachable");
  h.clocks(22_000, 22_000); const next = h.run();
  try { assert.equal(h.workers.length, 1); assert.equal((await next).kind, "unreachable"); }
  finally { h.release(); await next; }
});

test("explicit fresh local probe still replaces in-flight discovery", async () => {
  const h = cacheClockHarness(); const first = h.run(); const second = h.run(true);
  try { assert.equal(h.workers.length, 2); }
  finally { h.release(); await Promise.all([first, second]); }
});
