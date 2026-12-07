// Actual GET handlers and wait helper, with owned configuration/network substitutes.
import assert from "node:assert/strict";
import { getEventListeners } from "node:events";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { createContext, runInContext, runInThisContext } from "node:vm";
import { transformSync } from "esbuild";
import { waitForModelInventoryStep } from "./model-inventory-wait.ts";
const turn = () => new Promise<void>((resolve) => setImmediate(resolve));
const config = { defaults: {}, familiars: {} };
type Overrides = { hostRealm?: boolean; warm?: () => Promise<unknown>; config?: () => Promise<unknown>; inventory?: (signal?: AbortSignal) => Promise<unknown> };
function harness(route: string, overrides: Overrides = {}) {
  const calls = { warm: 0, config: 0, inventory: 0, state: 0, controls: 0 }; let captured: AbortSignal | undefined;
  const modules: Record<string, unknown> = {
    "next/server": { NextResponse: { json: (body: unknown, init?: ResponseInit) => Response.json(body, init) } },
    "@/lib/harness-spawn-env": { warmHarnessSpawnPath: () => { calls.warm++; return overrides.warm?.() ?? Promise.resolve(); } },
    "@/lib/harness-adapters": { canonicalHarnessId: (id: string) => id },
    "@/lib/runtime-models": { catalogForRuntime: () => ({}) },
    "@/lib/cave-config": { loadConfig: () => { calls.config++; return overrides.config?.() ?? Promise.resolve(config); }, bindingFor: () => ({ harness: "opencode", runtime: { kind: "local" } }) },
    "@/lib/familiar-runtime": { isSshRuntime: () => false },
    "@/lib/server/familiar-id": { isValidFamiliarId: () => true },
    "@/lib/server/api-security": { rejectNonLocalRequest: () => null },
    "@/lib/server/runtime-model-options": { listRuntimeModelInventory: (_runtime: string, _familiar: string, options: { signal?: AbortSignal }) => { calls.inventory++; captured = options.signal; return overrides.inventory?.(options.signal) ?? Promise.resolve({ models: [], allowCustom: true }); } },
    "@/lib/cave-conversations": {},
    "@/lib/chat-model-state": { resolveChatModelState: () => { calls.state++; return { harness: "opencode", runtime: "local" }; } },
    "@/lib/model-control-capabilities": { modelControlCapabilities: () => { calls.controls++; return []; }, withForwardableRuntimeCliControls: (value: unknown) => value },
    "@/app/api/chat/send/chat-send-capabilities": {},
    "@/lib/server/direct-transport-reasoning-gates": { NO_DIRECT_REASONING: {} },
    "@/lib/hermes-responses-stream": {},
  };
  const module = { exports: {} as { GET: (req: Request, context: unknown) => Promise<Response> } };
  const code = transformSync(readFileSync(new URL(route, import.meta.url), "utf8"), { loader: "ts", format: "cjs" }).code;
  const requireOwned = (name: string) => {
    if (name === "@/lib/server/model-inventory-wait") {
      return { waitForModelInventoryStep };
    }
    assert.ok(Object.hasOwn(modules, name), `unexpected import ${name}`); return modules[name];
  };
  if (overrides.hostRealm) runInThisContext(`(function(module,exports,require,URL,Set){${code}\n})`)(module, module.exports, requireOwned, URL, Set);
  else runInContext(code, createContext({ module, exports: module.exports, URL, Set, require: requireOwned }));
  return { calls, captured: () => captured, get: (req: Request, params = Promise.resolve({ runtime: "opencode" })) => module.exports.GET(req, { params }) };
}
const routes = ["../../app/api/runtime-models/[runtime]/route.ts", "../../app/api/chat/model-state/route.ts"];
for (const route of routes) {
  test(`${route} forwards cancellation and refuses a late inventory result`, async () => {
    const controller = new AbortController(); const req = new Request("http://localhost/api/models?familiarId=sage", { signal: controller.signal });
    const h = harness(route, { inventory: async signal => { assert.equal(signal, req.signal); controller.abort(); return { models: [], allowCustom: true }; } });
    assert.equal((await h.get(req)).status, 499); assert.equal(h.captured(), req.signal); assert.equal(getEventListeners(req.signal, "abort").length, 0);
  });
  test(`${route} pre-abort refuses all preparation admission`, async () => {
    const c = new AbortController(); c.abort(); const req = new Request("http://localhost/api/models?familiarId=sage", { signal: c.signal }), h = harness(route);
    assert.equal((await h.get(req)).status, 499); assert.deepEqual(h.calls, { warm: 0, config: 0, inventory: 0, state: 0, controls: 0 });
  });
  for (const phase of ["warm", "config", "inventory"] as const) test(`${route} caller can leave pending ${phase} without admitting later work`, async () => {
    const c = new AbortController(), req = new Request("http://localhost/api/models?familiarId=sage", { signal: c.signal }); let release!: (value: unknown) => void, settled = false;
    const gate = new Promise<unknown>(resolve => { release = resolve; }); const h = harness(route, { [phase]: () => gate });
    const pending = h.get(req).then(value => { settled = true; return value; }); await turn(); c.abort(); await turn(); const prompt = settled;
    release(phase === "config" ? config : { models: [], allowCustom: true }); const response = await pending; await turn();
    assert.equal(prompt, true); assert.equal(response.status, 499); assert.equal(getEventListeners(req.signal, "abort").length, 0);
    if (phase !== "inventory") assert.equal(h.calls.inventory, 0);
    if (phase === "warm") assert.equal(h.calls.config, 0);
    if (phase === "config") assert.equal(h.calls.config, 1);
  });
  test(`${route} preserves normal success and unexpected warm failure`, async () => {
    const req = new Request("http://localhost/api/models?familiarId=sage"); assert.equal((await harness(route).get(req)).status, 200);
    const reason = new Error("owned warm failure"); await assert.rejects(harness(route, { warm: async () => { throw reason; } }).get(req), (error: unknown) => error === reason);
  });
}
test("runtime models GET cancels a parameter wait before configuration admission", async () => {
  const h = harness(routes[0]!), c = new AbortController(), req = new Request("http://localhost/api/models?familiarId=sage", { signal: c.signal }); let release!: (value: { runtime: string }) => void, settled = false;
  const params = new Promise<{ runtime: string }>(resolve => { release = resolve; }); const pending = h.get(req, params).then(value => { settled = true; return value; }); await turn(); c.abort(); await turn(); const prompt = settled;
  release({ runtime: "opencode" }); const response = await pending; assert.equal(prompt, true); assert.equal(response.status, 499); assert.equal(h.calls.config, 0); assert.equal(h.calls.inventory, 0);
});

for (const route of routes) test(`${route} refuses publication after producer settlement races cancellation`, async () => {
  const c = new AbortController(), req = new Request("http://localhost/api/models?familiarId=sage", { signal: c.signal }); let release!: (value: unknown) => void;
  const inventory = new Promise<unknown>(resolve => { release = resolve; }); const h = harness(route, { hostRealm: true, inventory: () => inventory });
  const pending = h.get(req); await turn();
  // Registered after the helper's producer reaction, before the route resumes.
  void inventory.then(() => c.abort()); release({ models: [], allowCustom: true });
  const response = await pending; assert.equal(response.status, 499); assert.equal(h.calls.controls, 0); assert.equal(getEventListeners(req.signal, "abort").length, 0);
});
