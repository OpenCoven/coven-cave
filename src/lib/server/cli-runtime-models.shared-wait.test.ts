// Actual shared inventory function; query and environment edges are controlled.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { getEventListeners } from "node:events";
import { readFileSync } from "node:fs";
import { createContext, runInContext } from "node:vm";
import { test } from "node:test";
import ts from "typescript";
import { transformSync } from "esbuild";
type Model = { id: string; label: string };
type Inventory = { models: Model[]; provenance: string };
type Options = { now?: () => number; timeoutMs?: number; maxBytes?: number; spawnImpl?: unknown; signal?: AbortSignal; scopedEnv: () => object; launch: () => object; warmSpawnPath?: () => Promise<void> };
const models = [{ id: "openai/fixture", label: "Fixture" }];
const turn = () => new Promise<void>((resolve) => setImmediate(resolve));
function sharedHarness(warm?: () => Promise<void>, hooks: { afterCacheSet?: (advance: (time: number) => void) => void } = {}) {
  const source = readFileSync(new URL("./cli-runtime-models.ts", import.meta.url), "utf8");
  const ast = ts.createSourceFile("inventory.ts", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const names = new Set(["cache", "inFlight", "unavailable"]);
  const nodes = ast.statements.filter((node) => (ts.isVariableStatement(node) && node.declarationList.declarations.some((d) => ts.isIdentifier(d.name) && names.has(d.name.text))) || (ts.isFunctionDeclaration(node) && node.name?.text === "listCliRuntimeModels"));
  assert.equal(nodes.length, 4);
  const code = transformSync(nodes.map((node) => node.getText(ast)).join("\n"), { loader: "ts", format: "cjs" }).code;
  const workers: Array<{ resolve: (value: Model[]) => void; reject: (error: Error) => void; options: Pick<Options, "signal" | "timeoutMs" | "maxBytes" | "spawnImpl">; remainingMs?: () => number }> = [];
  let envs = 0, launches = 0, elapsed = 0, wall = 0;
  class ObservedMap<K, V> extends Map<K, V> {
    override set(key: K, value: V): this {
      const result = super.set(key, value);
      if (value !== null && typeof value === "object" && "expiresAt" in value) hooks.afterCacheSet?.(time => { elapsed = time; });
      return result;
    }
  }
  const module = { exports: {} as { listCliRuntimeModels: (runtime: string, id: string, options: Options) => Promise<Inventory> } };
  runInContext(code, createContext({ module, exports: module.exports, createHash, Map: ObservedMap, performance: { now: () => elapsed }, Date: { now: () => wall }, query: (_runtime: string, _launch: unknown, _env: unknown, options: Pick<Options, "signal" | "timeoutMs" | "maxBytes" | "spawnImpl">, remainingMs?: () => number) => new Promise<Model[]>((resolve, reject) => workers.push({ resolve, reject, options, remainingMs })) }));
  return { workers, wall: (time: number) => { wall = time; }, elapsed: (time: number) => { elapsed = time; }, envs: () => envs, launches: () => launches, options: (signal?: AbortSignal): Options => ({ signal, warmSpawnPath: warm, scopedEnv: () => { envs++; return { FIXTURE_SCOPE: "owned" }; }, launch: () => { launches++; return { command: "owned-fixture", args: [] }; } }), run: (options: Options, familiarId = "owned") => module.exports.listCliRuntimeModels("codex", familiarId, options), release: () => { for (const worker of workers) worker.resolve(models); } };
}

test("CLI shared inventory pre-abort skips warm-up and environment admission", async () => {
  let warms = 0; const h = sharedHarness(async () => { warms++; }); const controller = new AbortController(); controller.abort();
  const pending = h.run(h.options(controller.signal)); await turn(); h.release(); const result = await pending;
  assert.equal(result.provenance, "unavailable"); assert.equal(h.workers.length, 0); assert.equal(h.envs(), 0); assert.equal(warms, 0);
});

test("CLI shared inventory cancellation during warm-up preserves the live caller", async () => {
  let releaseWarm!: () => void; const warm = new Promise<void>((resolve) => { releaseWarm = resolve; });
  const h = sharedHarness(() => warm); const controller = new AbortController(); let settled = false;
  const first = h.run(h.options(controller.signal)).then((value) => { settled = true; return value; }); const peer = h.run(h.options());
  controller.abort(); await turn(); const prompt = settled; releaseWarm(); await turn(); h.release(); const [aborted, live] = await Promise.all([first, peer]);
  assert.equal(prompt, true); assert.equal(aborted.provenance, "unavailable"); assert.equal(live.provenance, "live"); assert.equal(h.workers.length, 1); assert.equal(h.envs(), 1); assert.equal(getEventListeners(controller.signal, "abort").length, 0);
});

test("CLI shared inventory abort releases only the admitted waiter", async () => {
  const h = sharedHarness(); const controller = new AbortController(); const options = h.options(controller.signal); let settled = false;
  const first = h.run(options).then((value) => { settled = true; return value; }); const peer = h.run(h.options());
  options.signal = new AbortController().signal; controller.abort(); await turn(); const prompt = settled; h.release(); const [aborted, live] = await Promise.all([first, peer]);
  assert.equal(prompt, true); assert.equal(aborted.provenance, "unavailable"); assert.equal(live.provenance, "live"); assert.equal(h.workers.length, 1); assert.equal(h.workers[0].options.signal, undefined); assert.equal(getEventListeners(controller.signal, "abort").length, 0);
  assert.equal((await h.run(h.options())).provenance, "cached"); assert.equal(h.workers.length, 1);
});

test("CLI shared inventory pre-abort refuses a warm cache without poisoning it", async () => {
  const h = sharedHarness(); const first = h.run(h.options()); h.release(); await first; const controller = new AbortController(); controller.abort();
  assert.equal((await h.run(h.options(controller.signal))).provenance, "unavailable"); assert.equal((await h.run(h.options())).provenance, "cached"); assert.equal(h.workers.length, 1);
});

test("CLI aborted waiter consumes late worker failure while live callers can retry", async () => {
  const h = sharedHarness(); const controller = new AbortController(); let settled = false;
  const first = h.run(h.options(controller.signal)).then((value) => { settled = true; return { value, error: null }; }, (error: unknown) => ({ value: null, error }));
  const peer = h.run(h.options()).then(() => false, () => true); controller.abort(); await turn(); const prompt = settled; h.workers[0].reject(new Error("controlled query failure"));
  const [aborted, failed] = await Promise.all([first, peer]); assert.equal(prompt, true); assert.equal(aborted.value?.provenance, "unavailable"); assert.equal(failed, true);
  const retry = h.run(h.options()); h.release(); assert.equal((await retry).provenance, "live"); assert.equal(h.workers.length, 2);
});

test("CLI successful waiter removes its cancellation listener", async () => {
  const h = sharedHarness(); const controller = new AbortController(); const pending = h.run(h.options(controller.signal)); h.release(); assert.equal((await pending).provenance, "live"); assert.equal(getEventListeners(controller.signal, "abort").length, 0);
});

// Actual aggregate admission/dispatch; policy shaping edges are controlled.
const aggregateSource = readFileSync(new URL("./runtime-model-options.ts", import.meta.url), "utf8");
const aggregateAst = ts.createSourceFile("aggregate.ts", aggregateSource, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
const aggregate = aggregateAst.statements.find((node): node is ts.FunctionDeclaration => ts.isFunctionDeclaration(node) && node.name?.text === "listRuntimeModelInventory"); assert.ok(aggregate);
const aggregateCode = transformSync(aggregate.getText(aggregateAst), { loader: "ts", format: "cjs" }).code;
function aggregateHarness() {
  const module = { exports: {} as { listRuntimeModelInventory: (runtime: string, id: string, options: Record<string, unknown>) => Promise<Inventory> } };
  runInContext(aggregateCode, createContext({ module, exports: module.exports, canonicalHarnessId: (id: string) => id, fallbackInventory: () => ({ models: [], provenance: "unavailable" }), sanitizeModels: (_runtime: string, values: Model[]) => values, withProvenance: (base: object, provenance: string, values: Model[]) => ({ ...base, models: values, provenance }), localCodexBackendInfo: (runtime: string) => runtime === "codex-lmstudio" ? { backend: "lmstudio" } : null }));
  return module.exports.listRuntimeModelInventory;
}
for (const runtime of ["codex", "claude"]) {
  const key = runtime === "codex" ? "listCodexInventory" : "listClaudeInventory";
  test(`${runtime} inventory aggregate forwards its admitted cancellation signal`, async () => {
    const run = aggregateHarness(); const controller = new AbortController(); let captured: AbortSignal | undefined;
    await run(runtime, "owned", { signal: controller.signal, [key]: async (_id: string, options?: { signal?: AbortSignal }) => { captured = options?.signal; return { models, provenance: "live" }; } });
    assert.equal(captured, controller.signal);
  });
  test(`${runtime} inventory aggregate pre-abort admits no discovery`, async () => {
    const run = aggregateHarness(); const controller = new AbortController(); controller.abort(); let calls = 0;
    const result = await run(runtime, "owned", { signal: controller.signal, [key]: async () => { calls++; return { models, provenance: "live" }; } });
    assert.equal(calls, 0); assert.equal(result.models.length, 0);
  });
  test(`${runtime} inventory aggregate refuses a result after caller cancellation`, async () => {
    const run = aggregateHarness(); const controller = new AbortController();
    const result = await run(runtime, "owned", { signal: controller.signal, [key]: async () => { controller.abort(); return { models, provenance: "live" }; } });
    assert.equal(result.models.length, 0);
  });
}
test("local backend inventory aggregate forwards its request cancellation", async () => {
  const run = aggregateHarness(); const controller = new AbortController(); let captured: AbortSignal | undefined;
  await run("codex-lmstudio", "owned", { signal: controller.signal, probeLocalBackend: async (_info: unknown, options?: { signal?: AbortSignal }) => { captured = options?.signal; return { kind: "unreachable" }; } });
  assert.equal(captured, controller.signal);
});


test("CLI aborted warm-up waiter consumes a later shared discovery failure", async () => {
  let rejectWarm!: (error: Error) => void; const warm = new Promise<void>((_resolve, reject) => { rejectWarm = reject; });
  const h = sharedHarness(() => warm); const controller = new AbortController();
  const first = h.run(h.options(controller.signal)).then((value) => ({ value, error: null }), (error: unknown) => ({ value: null, error }));
  const peer = h.run(h.options()).then(() => false, () => true); controller.abort(); await turn(); rejectWarm(new Error("controlled warm failure"));
  const [aborted, failed] = await Promise.all([first, peer]); assert.equal(aborted.value?.provenance, "unavailable"); assert.equal(failed, true); assert.equal(h.workers.length, 0); assert.equal(h.envs(), 0); assert.equal(getEventListeners(controller.signal, "abort").length, 0);
});

for (const key of ["timeoutMs", "maxBytes"] as const) {
  const values = key === "timeoutMs" ? [0, -1, NaN, Infinity, 1.5, 2_147_483_648] : [0, -1, NaN, Infinity, 1.5, Number.MAX_SAFE_INTEGER + 1];
  for (const value of values) test(`CLI public admission refuses ${key} ${String(value)} before preparation`, async () => {
    let warms = 0; const h = sharedHarness(async () => { warms++; });
    const options = { ...h.options(), [key]: value };
    const pending = h.run(options); await turn(); h.release(); const result = await pending;
    assert.equal(warms, 0); assert.equal(h.envs(), 0); assert.equal(h.launches(), 0); assert.equal(h.workers.length, 0); assert.equal(result.provenance, "unavailable");
  });
}
test("CLI public admission captures byte and timer budgets before warm-up mutation", async () => {
  let options!: Options; const h = sharedHarness(async () => { options.timeoutMs = NaN; options.maxBytes = Infinity; });
  options = { ...h.options(), timeoutMs: 8000, maxBytes: 256 };
  const pending = h.run(options); await turn(); h.release(); const result = await pending;
  assert.equal(result.provenance, "live"); assert.equal(h.workers[0].options.timeoutMs, 8000); assert.equal(h.workers[0].options.maxBytes, 256);
});
test("CLI public admission reads budget getters once", async () => {
  const h = sharedHarness(); const options = h.options(); let timerReads = 0, byteReads = 0;
  Object.defineProperty(options, "timeoutMs", { enumerable: true, get() { return ++timerReads === 1 ? 8000 : NaN; } });
  Object.defineProperty(options, "maxBytes", { enumerable: true, get() { return ++byteReads === 1 ? 256 : NaN; } });
  const pending = h.run(options); await turn(); h.release(); assert.equal((await pending).provenance, "live");
  assert.equal(timerReads, 1); assert.equal(byteReads, 1); assert.equal(h.workers[0].options.timeoutMs, 8000); assert.equal(h.workers[0].options.maxBytes, 256);
});
test("CLI public admission preserves an inherited spawner without selecting a default", async () => {
  const h = sharedHarness(), options = h.options(), spawnImpl = () => { throw new Error("query edge is controlled in this fixture"); };
  Object.setPrototypeOf(options, { spawnImpl });
  const pending = h.run(options); await turn(); h.release(); assert.equal((await pending).provenance, "live");
  assert.equal(h.workers[0].options.spawnImpl, spawnImpl);
});
test("CLI public admission preserves a non-enumerable environment provider", async () => {
  const h = sharedHarness(), options = h.options(); Object.defineProperty(options, "scopedEnv", { enumerable: false, value: options.scopedEnv });
  const pending = h.run(options); await turn(); h.release(); assert.equal((await pending).provenance, "live"); assert.equal(h.envs(), 1);
});
for (const [timeoutMs, maxBytes] of [[1, 1], [2_147_483_647, Number.MAX_SAFE_INTEGER]]) test(`CLI public admission preserves supported budget boundary ${timeoutMs}/${maxBytes}`, async () => {
  const h = sharedHarness(); const pending = h.run({ ...h.options(), timeoutMs, maxBytes }); await turn(); h.release();
  assert.equal((await pending).provenance, "live"); assert.equal(h.workers[0].options.timeoutMs, timeoutMs); assert.equal(h.workers[0].options.maxBytes, maxBytes);
});

test("CLI inventory refuses results that expire before the cache continuation", async () => {
  const h = sharedHarness(), pending = h.run(h.options()); h.elapsed(7999); h.release(); h.elapsed(8000);
  assert.equal((await pending).provenance, "unavailable");
  h.elapsed(8001); const retry = h.run(h.options()); h.release(); assert.equal((await retry).provenance, "live"); assert.equal(h.workers.length, 2);
});
test("CLI inventory refuses expiry during the cache clock callback", async () => {
  const h = sharedHarness(); let reads = 0; const options = { ...h.options(), now: () => { if (++reads === 2) h.elapsed(8000); return 0; } };
  const pending = h.run(options); h.release(); assert.equal((await pending).provenance, "unavailable");
  h.elapsed(8001); const retry = h.run(h.options()); h.release(); assert.equal((await retry).provenance, "live"); assert.equal(h.workers.length, 2);
});
test("CLI inventory removes only its late cache insertion after storage", async () => {
  let expire = true; const h = sharedHarness(undefined, { afterCacheSet(advance) { if (expire) { expire = false; advance(8000); } } });
  const pending = h.run(h.options()); h.release(); assert.equal((await pending).provenance, "unavailable");
  h.elapsed(8001); const retry = h.run(h.options()); h.release(); assert.equal((await retry).provenance, "live"); assert.equal(h.workers.length, 2);
});
test("CLI inventory retains an on-time cache entry beyond its discovery deadline", async () => {
  const h = sharedHarness(), pending = h.run(h.options()); h.elapsed(7999); h.release(); assert.equal((await pending).provenance, "live");
  h.elapsed(9000); assert.equal((await h.run(h.options())).provenance, "cached"); assert.equal(h.workers.length, 1);
});

test("CLI refused late insertion preserves existing entries at cache capacity", async () => {
  let insertions = 0; const h = sharedHarness(undefined, { afterCacheSet(advance) { if (++insertions === 65) advance(8000); } });
  for (let index = 0; index < 64; index++) { const pending = h.run(h.options(), `scope-${index}`); h.release(); assert.equal((await pending).provenance, "live"); }
  const late = h.run(h.options(), "late-scope"); h.release(); assert.equal((await late).provenance, "unavailable");
  h.elapsed(8001); const retained = h.run(h.options(), "scope-0"); h.release();
  assert.equal((await retained).provenance, "cached"); assert.equal(h.workers.length, 65);
});

test("CLI default cache lifetime expires despite a backward wall-clock jump", async () => {
  const h = sharedHarness(), first = h.run(h.options()); h.release(); await first;
  h.elapsed(60001); h.wall(-3_600_000); const next = h.run(h.options()); h.release();
  assert.equal((await next).provenance, "live"); assert.equal(h.workers.length, 2);
});
test("CLI default cache lifetime ignores premature forward wall-clock expiry", async () => {
  const h = sharedHarness(), first = h.run(h.options()); h.release(); await first;
  h.elapsed(59999); h.wall(1_000_000_000_000); const next = h.run(h.options()); h.release();
  assert.equal((await next).provenance, "cached"); assert.equal(h.workers.length, 1);
});
test("CLI default cache lifetime expires exactly at its monotonic boundary", async () => {
  const h = sharedHarness(), first = h.run(h.options()); h.release(); await first;
  h.elapsed(60000); const next = h.run(h.options()); h.release();
  assert.equal((await next).provenance, "live"); assert.equal(h.workers.length, 2);
});
test("CLI default cache lifetime preserves just-before-expiry metadata", async () => {
  const h = sharedHarness(), first = h.run(h.options()); h.release(); await first;
  h.elapsed(59999); assert.equal((await h.run(h.options())).provenance, "cached"); assert.equal(h.workers.length, 1);
});
test("CLI cache lifetime still honors an explicit injected clock", async () => {
  const h = sharedHarness(); let time = 0; const options = { ...h.options(), now: () => time };
  const first = h.run(options); h.release(); await first;
  h.elapsed(100000); time = 59999; assert.equal((await h.run(options)).provenance, "cached");
  time = 60000; const next = h.run(options); h.release(); assert.equal((await next).provenance, "live"); assert.equal(h.workers.length, 2);
});
for (const value of [NaN, Infinity, -Infinity]) {
  test(`CLI cache rejects non-finite admission clock ${String(value)}`, async () => {
    const h = sharedHarness(), pending = h.run({ ...h.options(), now: () => value }); h.release();
    assert.equal((await pending).provenance, "unavailable"); assert.equal(h.workers.length, 0);
  });
  test(`CLI cache refuses non-finite publication clock ${String(value)} without retention`, async () => {
    const h = sharedHarness(); let reads = 0; const pending = h.run({ ...h.options(), now: () => ++reads === 1 ? 0 : value }); h.release();
    assert.equal((await pending).provenance, "unavailable");
    const retry = h.run({ ...h.options(), now: () => 0 }); h.release(); assert.equal((await retry).provenance, "live"); assert.equal(h.workers.length, 2);
  });
}
