// Actual resolver module and Web streams; all env/network inputs are owned fixtures.
import assert from "node:assert/strict";
import * as crypto from "node:crypto";
import { getEventListeners } from "node:events";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { createContext, runInContext } from "node:vm";
import { transformSync } from "esbuild";
import { cleanModelId, isSyntheticLocalModel } from "../chat-model-state.ts";
import { hermesApiConfig, hermesResponsesUrl } from "../hermes-responses-stream.ts";
import { parseBoundedJsonBody } from "../voice/bounded-json.ts";
const code = transformSync(readFileSync(new URL("./hermes-models.ts", import.meta.url), "utf8"), { loader: "ts", format: "cjs" }).code;
const ownedEnv = () => ({ HERMES_API_URL: "https://owned.invalid/v1", HERMES_API_KEY: "owned-synthetic-key" });
const turn = () => new Promise<void>((resolve) => setImmediate(resolve));
type Dependencies = { fetchImpl: typeof fetch; maxBytes?: number; timeoutMs?: number; signal?: AbortSignal; warmSpawnPath?: () => Promise<void>; scopedEnv?: () => Record<string, string> };
function harness(clock?: { now: () => number; onClean?: () => void; onTimer?: (callback: () => void) => void; wallNow?: () => number }) {
  const forbidden = () => { throw new Error("Default provider env/network admission is forbidden by this fixture"); };
  const modules: Record<string, unknown> = { "node:crypto": crypto, "../chat-model-state.ts": { cleanModelId: (value: unknown) => { clock?.onClean?.(); return cleanModelId(value); }, isSyntheticLocalModel }, "../harness-spawn-env.ts": { harnessSpawnEnv: forbidden, warmHarnessSpawnPath: forbidden }, "../hermes-responses-stream.ts": { hermesApiConfig, hermesResponsesUrl }, "../voice/bounded-json.ts": { parseBoundedJsonBody } };
  const module = { exports: {} as { listHermesModels: (scope: string, dependencies: object) => Promise<Array<{ id: string; label: string }>> } };
  runInContext(code, createContext({ module, exports: module.exports, AbortController, TextDecoder, Date: clock?.wallNow ? { now: clock.wallNow } : Date, performance: { now: clock?.now ?? (() => performance.now()) }, setTimeout: clock ? (callback: () => void) => { clock.onTimer?.(callback); return 0; } : setTimeout, clearTimeout: clock ? () => {} : clearTimeout, fetch: forbidden, require: (name: string) => { assert.ok(Object.hasOwn(modules, name), name); return modules[name]; } }));
  return Object.assign((dependencies: Dependencies) => module.exports.listHermesModels("owned-scope", { scopedEnv: ownedEnv, ...dependencies }), { raw: module.exports.listHermesModels });
}
for (const kind of ["status", "declared"] as const) test(`Hermes ${kind} refusal does not await source cancellation settlement`, async () => {
  const list = harness(); let cancelled = 0, release!: () => void, settled = false;
  const body = new ReadableStream<Uint8Array>({ cancel() { cancelled++; return new Promise<void>((resolve) => { release = resolve; }); } }, { highWaterMark: 0 });
  const response = new Response(body, kind === "status" ? { status: 503 } : { headers: { "content-length": "9" } });
  const pending = list({ fetchImpl: async () => response, maxBytes: 8 }).then(value => { settled = true; return value; });
  await turn(); const prompt = settled;
  release?.(); const result = await pending;
  assert.equal(prompt, true); assert.equal(cancelled, 1); assert.equal(result.length, 0); assert.equal(body.locked, false);
});
test("Hermes exact-limit split UTF8 payload preserves models and releases its reader", async () => {
  const list = harness(), bytes = Buffer.from('{"data":[{"id":"openrouter/owned"}],"note":"工具"}');
  const split = bytes.indexOf(Buffer.from("工")) + 1;
  const body = new ReadableStream<Uint8Array>({ start(controller) { controller.enqueue(bytes.subarray(0, split)); controller.enqueue(bytes.subarray(split)); controller.close(); } });
  const result = await list({ fetchImpl: async () => new Response(body), maxBytes: bytes.length });
  assert.equal(result.length, 1); assert.equal(result[0]?.id, "openrouter/owned"); assert.equal(body.locked, false);
});
test("Hermes refuses malformed UTF8 without caching an otherwise valid model", async () => {
  const list = harness(); let calls = 0;
  const invalid = Buffer.concat([Buffer.from('{"data":[{"id":"openrouter/owned"}],"note":"'), Buffer.from([0xff]), Buffer.from('"}')]);
  const fetchImpl = async () => { calls++; return new Response(calls === 1 ? invalid : '{"data":[{"id":"openrouter/recovered"}]}'); };
  assert.equal((await list({ fetchImpl })).length, 0);
  assert.equal((await list({ fetchImpl }))[0]?.id, "openrouter/recovered"); assert.equal(calls, 2);
});
test("Hermes stalled body timeout releases its reader without awaiting cancellation", async () => {
  const list = harness(); let cancelled = 0, signal: AbortSignal | undefined;
  const body = new ReadableStream<Uint8Array>({ cancel() { cancelled++; return new Promise<void>(() => {}); } }, { highWaterMark: 0 });
  const result = await list({ timeoutMs: 10, fetchImpl: async (_input, init) => { signal = init?.signal ?? undefined; return new Response(body); } });
  await turn(); assert.equal(result.length, 0); assert.equal(cancelled, 1); assert.equal(body.locked, false); assert.ok(signal); assert.equal(getEventListeners(signal, "abort").length, 0);
});
test("Hermes invalid byte budget refuses fetch before acquiring a response body", async () => {
  const list = harness(); let reads = 0, cancelled = 0;
  const body = new ReadableStream<Uint8Array>({ pull(controller) { reads++; controller.enqueue(Buffer.from('{"data":[{"id":"openrouter/owned"}]}')); controller.close(); }, cancel() { cancelled++; } }, { highWaterMark: 0 });
  assert.equal((await list({ maxBytes: NaN, fetchImpl: async () => new Response(body) })).length, 0);
  assert.equal(reads, 0); assert.equal(cancelled, 0); assert.equal(body.locked, false);
});

for (const timeoutMs of [0, -1, NaN, Infinity, 0.5, 2 ** 31]) test(`Hermes invalid timer ${timeoutMs} refuses fetch admission`, async () => {
  let fetches = 0, timers = 0; const list = harness({ now: () => 0, onTimer: () => { timers++; } });
  const models = await list({ timeoutMs, fetchImpl: async () => { fetches++; return new Response('{"data":[{"id":"openrouter/owned"}]}'); } });
  assert.equal(models.length, 0); assert.equal(fetches, 0); assert.equal(timers, 0);
});
test("Hermes late headers cannot publish or populate cache when timer delivery is held", async () => {
  let elapsed = 0, fetches = 0; const list = harness({ now: () => elapsed });
  const fetchImpl = async () => { fetches++; if (fetches === 1) elapsed = 10; return new Response(JSON.stringify({ data: [{ id: fetches === 1 ? "openrouter/late" : "openrouter/recovered" }] })); };
  assert.equal((await list({ timeoutMs: 10, fetchImpl })).length, 0);
  assert.equal((await list({ timeoutMs: 10, fetchImpl }))[0]?.id, "openrouter/recovered"); assert.equal(fetches, 2);
});
test("Hermes late body chunk refuses before EOF while timer delivery is held", async () => {
  let elapsed = 0, settled = false, cancelled = 0, source!: ReadableStreamDefaultController<Uint8Array>, sent = false;
  const list = harness({ now: () => elapsed });
  const body = new ReadableStream<Uint8Array>({ start(controller) { source = controller; }, pull(controller) { if (!sent) { sent = true; elapsed = 10; controller.enqueue(Buffer.from('{"data":[{"id":"openrouter/late"}]}')); } }, cancel() { cancelled++; } }, { highWaterMark: 0 });
  const pending = list({ timeoutMs: 10, fetchImpl: async () => new Response(body) }).then(value => { settled = true; return value; });
  await turn(); const prompt = settled; try { source.close(); } catch { /* already cancelled */ }
  const result = await pending; assert.equal(prompt, true); assert.equal(result.length, 0); assert.equal(cancelled, 1); assert.equal(body.locked, false);
});
test("Hermes refuses success that becomes late during normalization", async () => {
  let elapsed = 0; const list = harness({ now: () => elapsed, onClean: () => { elapsed = 10; } });
  assert.equal((await list({ timeoutMs: 10, fetchImpl: async () => new Response('{"data":[{"id":"openrouter/late"}]}') })).length, 0);
});
test("Hermes preserves success just before its deadline", async () => {
  let elapsed = 0; const list = harness({ now: () => elapsed });
  const result = await list({ timeoutMs: 10, fetchImpl: async () => { elapsed = 9; return new Response('{"data":[{"id":"openrouter/owned"}]}'); } });
  assert.equal(result[0]?.id, "openrouter/owned");
});

test("Hermes pre-abort refuses warm/env/fetch admission", async () => {
  const list = harness(), c = new AbortController(); c.abort(); let warm = 0, env = 0, fetches = 0;
  const result = await list({ signal: c.signal, warmSpawnPath: async () => { warm++; }, scopedEnv: () => { env++; return ownedEnv(); }, fetchImpl: async () => { fetches++; return new Response('{"data":[]}'); } });
  assert.equal(result.length, 0); assert.equal(warm, 0); assert.equal(env, 0); assert.equal(fetches, 0); assert.equal(getEventListeners(c.signal, "abort").length, 0);
});
test("Hermes captures its caller signal and stops waiting for shared warmup", async () => {
  const list = harness(), c = new AbortController(); let release!: () => void, env = 0, fetches = 0, settled = false;
  const options: Dependencies = { signal: c.signal, warmSpawnPath: () => new Promise<void>(resolve => { release = resolve; }), scopedEnv: () => { env++; return ownedEnv(); }, fetchImpl: async () => { fetches++; return new Response('{"data":[{"id":"openrouter/owned"}]}'); } };
  const pending = list.raw("owned-scope", options).then(value => { settled = true; return value; }); await turn(); options.signal = new AbortController().signal; c.abort(); await turn(); const prompt = settled;
  release(); const result = await pending; await turn();
  assert.equal(prompt, true); assert.equal(result.length, 0); assert.equal(env, 0); assert.equal(fetches, 0); assert.equal(getEventListeners(c.signal, "abort").length, 0);
});
test("Hermes cancelling one joined caller preserves the shared query and cache", async () => {
  const list = harness(), firstController = new AbortController(), secondController = new AbortController(); let release!: (response: Response) => void, fetches = 0, signal: AbortSignal | undefined, settled = false;
  const fetchImpl: typeof fetch = async (_url, init) => { fetches++; signal = init?.signal ?? undefined; return new Promise<Response>(resolve => { release = resolve; }); };
  const first = list({ fetchImpl, signal: firstController.signal }).then(value => { settled = true; return value; }); const second = list({ fetchImpl, signal: secondController.signal });
  await turn(); firstController.abort(); await turn(); const prompt = settled, sharedAborted = signal?.aborted;
  release(new Response('{"data":[{"id":"openrouter/owned"}]}')); const [cancelled, survivor] = await Promise.all([first, second]);
  assert.equal(prompt, true); assert.equal(cancelled.length, 0); assert.equal(survivor[0]?.id, "openrouter/owned"); assert.equal(sharedAborted, false); assert.equal(fetches, 1);
  assert.equal((await list({ fetchImpl }))[0]?.id, "openrouter/owned"); assert.equal(fetches, 1); assert.equal(getEventListeners(firstController.signal, "abort").length, 0); assert.equal(getEventListeners(secondController.signal, "abort").length, 0);
});
test("Hermes captured signal refuses fetch after synchronous env cancellation", async () => {
  const list = harness(), c = new AbortController(); let fetches = 0;
  const options: Dependencies = { signal: c.signal, scopedEnv: () => { options.signal = new AbortController().signal; c.abort(); return ownedEnv(); }, fetchImpl: async () => { fetches++; return new Response('{"data":[{"id":"openrouter/owned"}]}'); } };
  assert.equal((await list.raw("owned-scope", options)).length, 0); assert.equal(fetches, 0);
});
for (const direction of ["backward", "forward"] as const) test(`Hermes default cache lifetime survives a ${direction} wall-clock jump`, async () => {
  let elapsed = 0, wall = 100000, fetches = 0; const list = harness({ now: () => elapsed, wallNow: () => wall });
  const fetchImpl: typeof fetch = async () => { fetches++; return new Response(JSON.stringify({ data: [{ id: fetches === 1 ? "openrouter/first" : "openrouter/second" }] })); };
  assert.equal((await list({ fetchImpl }))[0]?.id, "openrouter/first");
  elapsed = direction === "backward" ? 60000 : 59999; wall = direction === "backward" ? 0 : 10000000;
  const result = await list({ fetchImpl }); assert.equal(result[0]?.id, direction === "backward" ? "openrouter/second" : "openrouter/first"); assert.equal(fetches, direction === "backward" ? 2 : 1);
});

for (const settlement of ["response", "rejection"] as const) test(`Hermes header timeout abandons an abort-ignoring fetch and consumes late ${settlement}`, async () => {
  let fire!: () => void, resolve!: (value: Response) => void, reject!: (reason: Error) => void;
  let settled = false, cancelled = 0, fetches = 0, requestSignal: AbortSignal | undefined;
  const list = harness({ now: () => 0, onTimer: callback => { fire = callback; } });
  const pending = list({ timeoutMs: 10, fetchImpl: async (_url, init) => {
    fetches++; requestSignal = init?.signal ?? undefined;
    return new Promise<Response>((yes, no) => { resolve = yes; reject = no; });
  } }).then(value => { settled = true; return value; });
  fire(); await turn(); const prompt = settled;
  if (settlement === "response") resolve(new Response(new ReadableStream<Uint8Array>({ cancel() { cancelled++; return new Promise<void>(() => {}); } })));
  else reject(new Error("Owned late transport rejection"));
  const result = await pending; await turn();
  assert.equal(prompt, true, "Logical timeout must leave an abort-ignoring header wait");
  assert.equal(result.length, 0); assert.equal(requestSignal?.aborted, true);
  assert.equal(cancelled, settlement === "response" ? 1 : 0);
  assert.equal(getEventListeners(requestSignal!, "abort").length, 0);
  assert.equal((await list({ fetchImpl: async () => { fetches++; return new Response('{"data":[{"id":"openrouter/recovered"}]}'); } }))[0]?.id, "openrouter/recovered");
  assert.equal(fetches, 2);
});
test("Hermes synchronous timeout refuses header admission", async () => {
  let fetches = 0;
  const list = harness({ now: () => 0, onTimer: callback => callback() });
  assert.equal((await list({ fetchImpl: async () => { fetches++; return new Response('{"data":[]}'); } })).length, 0);
  assert.equal(fetches, 0);
});

for (const [field, values] of [["timeoutMs", [0, -1, NaN, Infinity, 0.5, 2 ** 31]], ["maxBytes", [-1, NaN, Infinity, 0.5, Number.MAX_SAFE_INTEGER + 1]]] as const) {
  for (const value of values) test(`Hermes invalid public ${field} ${value} refuses warm/env/fetch admission`, async () => {
    const list = harness(); let warm = 0, env = 0, fetches = 0;
    const result = await list({ [field]: value, warmSpawnPath: async () => { warm++; }, scopedEnv: () => { env++; return ownedEnv(); }, fetchImpl: async () => { fetches++; return new Response('{"data":[]}'); } });
    assert.equal(result.length, 0); assert.equal(warm, 0); assert.equal(env, 0); assert.equal(fetches, 0);
  });
}
for (const field of ["timeoutMs", "maxBytes"] as const) test(`Hermes captures admitted ${field} before shared warmup`, async () => {
  const list = harness(); let release!: () => void, fetches = 0;
  const options: Dependencies = { timeoutMs: 1000, maxBytes: 128, warmSpawnPath: () => new Promise<void>(resolve => { release = resolve; }), fetchImpl: async () => { fetches++; return new Response('{"data":[{"id":"openrouter/owned"}]}'); } };
  const pending = list.raw("owned-scope", { scopedEnv: ownedEnv, ...options, warmSpawnPath: () => { options[field] = NaN; return options.warmSpawnPath!(); }, get timeoutMs() { return options.timeoutMs; }, get maxBytes() { return options.maxBytes; } });
  await turn(); release();
  assert.equal((await pending)[0]?.id, "openrouter/owned"); assert.equal(fetches, 1);
});
for (const [field, value] of [["timeoutMs", 1], ["timeoutMs", 2 ** 31 - 1], ["maxBytes", 0], ["maxBytes", Number.MAX_SAFE_INTEGER]] as const) test(`Hermes admits supported ${field} endpoint ${value}`, async () => {
  const list = harness({ now: () => 0 }); let warm = 0, env = 0, fetches = 0;
  const result = await list({ [field]: value, warmSpawnPath: async () => { warm++; }, scopedEnv: () => { env++; return ownedEnv(); }, fetchImpl: async () => { fetches++; return new Response('{"data":[{"id":"openrouter/owned"}]}'); } });
  assert.equal(warm, 1); assert.equal(env, 1); assert.equal(fetches, 1);
  assert.equal(result[0]?.id, field === "maxBytes" && value === 0 ? undefined : "openrouter/owned");
});

for (const shape of ["inherited", "non-enumerable"] as const) test(`Hermes preserves ${shape} fetch injection`, async () => {
  const list = harness(); let fetches = 0;
  const binding = { fetchImpl: async () => { fetches++; return new Response('{"data":[{"id":"openrouter/owned"}]}'); } };
  const options = shape === "inherited" ? Object.create(binding) : Object.defineProperty({}, "fetchImpl", { value: binding.fetchImpl });
  options.scopedEnv = ownedEnv;
  assert.equal((await list.raw("owned-scope", options))[0]?.id, "openrouter/owned"); assert.equal(fetches, 1);
});
test("Hermes captures fetch and scoped environment before shared warmup", async () => {
  const list = harness(); let release!: () => void, originalFetches = 0, changedFetches = 0, originalEnvs = 0, changedEnvs = 0;
  const options: Dependencies = { scopedEnv: () => { originalEnvs++; return ownedEnv(); }, warmSpawnPath: () => new Promise<void>(resolve => { release = resolve; }), fetchImpl: async () => { originalFetches++; return new Response('{"data":[{"id":"openrouter/owned"}]}'); } };
  const pending = list.raw("owned-scope", options); await turn();
  options.scopedEnv = () => { changedEnvs++; return ownedEnv(); };
  options.fetchImpl = async () => { changedFetches++; return new Response('{"data":[{"id":"openrouter/changed"}]}'); };
  release(); assert.equal((await pending)[0]?.id, "openrouter/owned");
  assert.equal(originalFetches, 1); assert.equal(originalEnvs, 1); assert.equal(changedFetches, 0); assert.equal(changedEnvs, 0);
});
test("Hermes reads each declared dependency once before shared warmup", async () => {
  const list = harness(); const c = new AbortController(); let warmed = false;
  const reads = new Map<string, number>();
  const bindings = { signal: c.signal, timeoutMs: 1000, maxBytes: 128, fetchImpl: async () => new Response('{"data":[{"id":"openrouter/owned"}]}'), scopedEnv: ownedEnv, warmSpawnPath: async () => { warmed = true; }, now: () => 0, cacheMs: 60000, maxCacheEntries: 64, maxConcurrentDiscoveries: 4 };
  const options = Object.fromEntries([]);
  for (const [key, value] of Object.entries(bindings)) Object.defineProperty(options, key, { enumerable: true, get() { reads.set(key, (reads.get(key) ?? 0) + 1); assert.equal(warmed, false, `Original ${key} getter read after warmup`); return value; } });
  assert.equal((await list.raw("owned-scope", options))[0]?.id, "openrouter/owned");
  assert.deepEqual(Object.fromEntries(reads), Object.fromEntries(Object.keys(bindings).map(key => [key, 1])));
  assert.equal(getEventListeners(c.signal, "abort").length, 0);
});
test("Hermes pre-abort does not evaluate other dependency getters", async () => {
  const list = harness(); const c = new AbortController(); c.abort(); let evaluated = 0;
  const options = { signal: c.signal, get fetchImpl() { evaluated++; throw new Error("Unadmitted fetch getter"); }, get scopedEnv() { evaluated++; throw new Error("Unadmitted env getter"); } };
  assert.equal((await list.raw("owned-scope", options)).length, 0); assert.equal(evaluated, 0);
});
