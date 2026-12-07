// Actual PUT function; settings/status/auth edges are controlled, no user state.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { createContext, runInContext } from "node:vm";
import ts from "typescript";
import { transformSync } from "esbuild";

const source = readFileSync(new URL("./route.ts", import.meta.url), "utf8");
const ast = ts.createSourceFile("route.ts", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
const put = ast.statements.find((node): node is ts.FunctionDeclaration => ts.isFunctionDeclaration(node) && node.name?.text === "PUT"); assert.ok(put);
const code = transformSync(put.getText(ast), { loader: "ts", format: "cjs" }).code;
const turn = () => new Promise<void>((resolve) => setImmediate(resolve));
type Outcome = { ok: boolean; settings?: object };
function harness(options: { body?: () => Promise<unknown>; beforeChange?: () => Promise<void>; afterWrite?: () => Promise<void>; status?: (options: { signal?: AbortSignal }) => Promise<unknown> } = {}) {
  let bodies = 0, writes = 0, clears = 0, statuses = 0;
  const module = { exports: {} as { PUT: (request: Request) => Promise<Response> } };
  runInContext(code, createContext({ module, exports: module.exports,
    NextResponse: { json: (body: unknown, init?: ResponseInit) => Response.json(body, init) },
    MAX_BODY_BYTES: 8192, rejectNonLocalRequest: () => null,
    readJsonBody: async () => { bodies++; return { ok: true, body: options.body ? await options.body() : {} }; },
    applyLocalModelsSettingsPatch: () => ({ ok: true, settings: { endpoints: {} } }),
    updateLocalModelSettings: async (change: (value: object) => { settings: object | null; result: Outcome }) => {
      await options.beforeChange?.(); const result = change({}); if (result.settings) { writes++; await options.afterWrite?.(); } return result.result;
    },
    clearLocalCodexProbeCache: () => { clears++; },
    readLocalModelsStatus: async (args: { signal?: AbortSignal }) => { statuses++; return options.status ? options.status(args) : { ok: true }; },
  }));
  return { put: module.exports.PUT, counts: () => ({ bodies, writes, clears, statuses }) };
}
const request = (controller: AbortController) => new Request("http://localhost/api/local-models", { method: "PUT", signal: controller.signal });

test("local models save pre-abort admits no body, mutation or probe", async () => {
  const c = new AbortController(); c.abort(); const h = harness();
  assert.equal((await h.put(request(c))).status, 499);
  assert.deepEqual(h.counts(), { bodies: 0, writes: 0, clears: 0, statuses: 0 });
});
test("local models save abort after body parsing refuses mutation", async () => {
  const c = new AbortController(); const h = harness({ body: async () => { c.abort(); return {}; } });
  assert.equal((await h.put(request(c))).status, 499); assert.equal(h.counts().writes, 0); assert.equal(h.counts().statuses, 0);
});
test("local models queued save rechecks cancellation before its change is committed", async () => {
  const c = new AbortController(); let release!: () => void;
  const h = harness({ beforeChange: () => new Promise<void>((resolve) => { release = resolve; }) });
  const pending = h.put(request(c)); await turn(); c.abort(); release();
  assert.equal((await pending).status, 499); assert.equal(h.counts().writes, 0); assert.equal(h.counts().clears, 0);
});
test("local models save releases cancelled status wait after preserving committed mutation invalidation", async () => {
  const c = new AbortController(); let release!: () => void;
  const h = harness({ status: async ({ signal }) => {
    await new Promise<void>((resolve) => { release = resolve; signal?.addEventListener("abort", () => resolve(), { once: true }); });
    signal?.throwIfAborted(); return { ok: true };
  } });
  let settled = false; const pending = h.put(request(c)).then((r) => { settled = true; return r; });
  await turn(); c.abort(); await turn(); const prompt = settled; release();
  assert.equal((await pending).status, 499); assert.equal(prompt, true);
  assert.equal(h.counts().writes, 1); assert.equal(h.counts().clears, 1);
});
test("local models live save retains its normal response and cache invalidation", async () => {
  const h = harness(); const r = await h.put(request(new AbortController()));
  assert.equal(r.status, 200); assert.deepEqual(await r.json(), { ok: true });
  assert.deepEqual(h.counts(), { bodies: 1, writes: 1, clears: 1, statuses: 1 });
});

test("local models save cancelled during its admitted write still invalidates the committed address", async () => {
  const c = new AbortController(); let release!: () => void;
  const h = harness({ afterWrite: () => new Promise<void>((resolve) => { release = resolve; }) });
  const pending = h.put(request(c)); await turn(); c.abort(); release();
  assert.equal((await pending).status, 499);
  assert.equal(h.counts().writes, 1); assert.equal(h.counts().clears, 1); assert.equal(h.counts().statuses, 0);
});
