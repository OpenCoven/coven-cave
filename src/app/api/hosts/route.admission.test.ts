// Actual POST handler with owned in-memory config/probe dependencies only.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createContext, runInContext } from "node:vm";
import { test } from "node:test";
import ts from "typescript";
import { transformSync } from "esbuild";
import { normalizeFamiliarRuntime, isSshRuntime } from "../../../lib/familiar-runtime.ts";
import { parseBoundedJsonBody, JsonBodyTooLargeError } from "../../../lib/voice/bounded-json.ts";
const source = readFileSync(new URL("./route.ts", import.meta.url), "utf8");
const ast = ts.createSourceFile("route.ts", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
const post = ast.statements.find((node): node is ts.FunctionDeclaration => ts.isFunctionDeclaration(node) && node.name?.text === "POST");
assert.ok(post);
assert.match(source, /const MAX_HOST_REQUEST_BODY_BYTES = 8_192;/);
const code = transformSync(post.getText(ast), { loader: "ts", format: "cjs" }).code;
const turn = () => new Promise<void>((resolve) => setImmediate(resolve));
const config = { remoteHosts: [{ host: "retained", cwd: "~" }] };
function harness(load?: () => Promise<typeof config>) {
  let probes = 0, loads = 0;
  const saves: unknown[] = [];
  const module = { exports: {} as { POST?: (req: Request) => Promise<Response> } };
  runInContext(code, createContext({ module, exports: module.exports,
    NextResponse: { json: (body: unknown, init?: ResponseInit) => Response.json(body, init) },
    rejectNonLocalRequest: () => null, normalizeFamiliarRuntime, isSshRuntime,
    parseBoundedJsonBody, JsonBodyTooLargeError, MAX_HOST_REQUEST_BODY_BYTES: 8192,
    probeSshHost: async () => { probes++; return true; },
    loadConfig: async () => { loads++; return load ? load() : config; },
    saveConfig: async (value: unknown) => { saves.push(value); },
  }));
  return { post: module.exports.POST!, probes: () => probes, loads: () => loads, saves };
}
for (const body of [null, []]) test(`host registration refuses ${JSON.stringify(body)} before probing`, async () => {
  const h = harness();
  const response = await h.post(new Request("http://localhost/api/hosts", { method: "POST", body: JSON.stringify(body) }));
  assert.equal(response.status, 400);
  assert.equal(h.probes(), 0); assert.equal(h.loads(), 0); assert.equal(h.saves.length, 0);
});
test("host registration refuses oversized body before probing", async () => {
  const h = harness();
  const response = await h.post(new Request("http://localhost/api/hosts", { method: "POST", body: JSON.stringify({host:"fixture-host",cwd:"x".repeat(8192)}) }));
  assert.equal(response.status, 413);
  assert.equal(h.probes(), 0); assert.equal(h.loads(), 0); assert.equal(h.saves.length, 0);
});
test("host registration refuses pre-abort before parsing or probing", async () => {
  const h = harness(); const controller = new AbortController(); controller.abort();
  const response = await h.post(new Request("http://localhost/api/hosts", { method: "POST", body: JSON.stringify({host:"fixture-host"}), signal:controller.signal }));
  assert.equal(response.status, 499);
  assert.equal(h.probes(), 0); assert.equal(h.loads(), 0); assert.equal(h.saves.length, 0);
});
test("host registration refuses persistence after cancellation during config load", async () => {
  let release!: (value: typeof config) => void;
  const pendingConfig = new Promise<typeof config>((resolve) => { release = resolve; });
  const h = harness(() => pendingConfig); const controller = new AbortController();
  const pending = h.post(new Request("http://localhost/api/hosts", { method:"POST", body:JSON.stringify({host:"fixture-host"}), signal:controller.signal }));
  try { await turn(); assert.equal(h.loads(),1); controller.abort(); }
  finally { release(config); }
  assert.equal((await pending).status,499);
  assert.equal(h.saves.length,0);
});
test("host registration preserves admitted Unicode remote paths and existing hosts", async () => {
  const h = harness();
  const response = await h.post(new Request("http://localhost/api/hosts", { method:"POST", body:JSON.stringify({host:"fixture-host",cwd:"/fixture space/工具"}) }));
  assert.equal(response.status,200);
  assert.equal(h.probes(),1); assert.equal(h.loads(),1);
  assert.equal(JSON.stringify(h.saves),JSON.stringify([{remoteHosts:[...config.remoteHosts,{host:"fixture-host",cwd:"/fixture space/工具"}]}]));
});
