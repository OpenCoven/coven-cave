import assert from "node:assert/strict";
import { getEventListeners } from "node:events";
import { test } from "node:test";
import { copilotModelHarness } from "./copilot-models.test-fixture.ts";
const turn = () => new Promise<void>(resolve => setImmediate(resolve));
test("Copilot pre-abort refuses all preparation and query admission", async () => {
  const h = copilotModelHarness(), c = new AbortController(); c.abort(); h.dependencies.signal = c.signal;
  assert.equal((await h.list()).models.length, 0); assert.deepEqual(h.calls, { warm: 0, env: 0, resolve: 0, spawn: 0 }); assert.equal(getEventListeners(c.signal, "abort").length, 0);
});
test("Copilot caller can leave pending warm without admitting a later query", async () => {
  const h = copilotModelHarness(), c = new AbortController(); let release!: () => void, settled = false;
  const gate = new Promise<void>(resolve => { release = resolve; }); h.dependencies.signal = c.signal;
  h.dependencies.warmSpawnPath = async () => { h.calls.warm++; await gate; };
  const pending = h.list().then(value => { settled = true; return value; }); await turn(); c.abort(); await turn(); const prompt = settled; release(); const result = await pending; await turn();
  assert.equal(prompt, true); assert.equal(result.models.length, 0); assert.equal(h.calls.env, 0); assert.equal(h.calls.spawn, 0); assert.equal(getEventListeners(c.signal, "abort").length, 0);
});
test("Copilot synchronous environment cancellation refuses later launch", async () => {
  const h = copilotModelHarness(), c = new AbortController(); h.dependencies.signal = c.signal;
  h.dependencies.scopedEnv = () => { h.calls.env++; c.abort(); return { PATH: "/owned" }; };
  assert.equal((await h.list()).models.length, 0); assert.equal(h.calls.resolve, 0); assert.equal(h.calls.spawn, 0); assert.equal(getEventListeners(c.signal, "abort").length, 0);
});
test("Copilot captured signal survives options mutation and is read once", async () => {
  const h = copilotModelHarness(), c = new AbortController(), replacement = new AbortController(); let reads = 0;
  Object.defineProperty(h.dependencies, "signal", { enumerable: true, get() { return ++reads === 1 ? c.signal : replacement.signal; } });
  h.dependencies.warmSpawnPath = async () => { h.calls.warm++; c.abort(); };
  assert.equal((await h.list()).models.length, 0); assert.equal(reads, 1); assert.equal(h.calls.env, 0); assert.equal(h.calls.spawn, 0); assert.equal(getEventListeners(c.signal, "abort").length, 0); assert.equal(getEventListeners(replacement.signal, "abort").length, 0);
});
test("Copilot cached inventory is refused after synchronous cache-clock cancellation", async () => {
  const h = copilotModelHarness(), c = new AbortController(); assert.ok((await h.list()).models.length > 0);
  h.dependencies.signal = c.signal; h.dependencies.now = () => { c.abort(); return 0; };
  assert.equal((await h.list()).models.length, 0); assert.equal(h.calls.spawn, 1); assert.equal(getEventListeners(c.signal, "abort").length, 0);
});
test("Copilot joined caller cancellation leaves the shared query and survivor cache intact", async () => {
  let release!: () => void;
  const h = copilotModelHarness({ deliverResponse(method, deliver) { if (method === "models.list") release = deliver; else deliver(); } });
  const first = new AbortController(), second = new AbortController(); let firstSettled = false, secondSettled = false;
  h.dependencies.signal = first.signal; const a = h.list().then(value => { firstSettled = true; return value; }); await turn();
  h.dependencies.signal = second.signal; const b = h.list().then(value => { secondSettled = true; return value; }); await turn();
  first.abort(); await turn(); const prompt = firstSettled, survivorStillWaiting = !secondSettled, killsBeforeRelease = [...h.signals]; release();
  const [cancelled, survivor] = await Promise.all([a, b]);
  assert.equal(prompt, true); assert.equal(survivorStillWaiting, true); assert.deepEqual(killsBeforeRelease, []); assert.equal(cancelled.models.length, 0); assert.ok(survivor.models.some(model => model.id === "github/owned")); assert.equal(h.calls.spawn, 1);
  assert.equal((await h.list()).provenance, "cached"); assert.equal(h.calls.spawn, 1); assert.equal(getEventListeners(first.signal, "abort").length, 0); assert.equal(getEventListeners(second.signal, "abort").length, 0);
});
test("Copilot consumes a late warm rejection after caller cancellation", async () => {
  const h = copilotModelHarness(), c = new AbortController(); let reject!: (reason: Error) => void, settled = false;
  const gate = new Promise<void>((_resolve, fail) => { reject = fail; }); h.dependencies.signal = c.signal; h.dependencies.warmSpawnPath = () => gate;
  const pending = h.list().then(value => { settled = true; return { value }; }, error => { settled = true; return { error }; }); await turn(); c.abort(); await turn(); const prompt = settled; reject(new Error("owned late warm failure")); const result = await pending; await turn();
  assert.equal(prompt, true); assert.ok("value" in result); assert.equal(result.value.models.length, 0); assert.equal(h.calls.spawn, 0); assert.equal(getEventListeners(c.signal, "abort").length, 0);
});
test("Copilot consumes a late shared rejection and can recover after caller cancellation", async () => {
  let release!: () => void, fail = true;
  const h = copilotModelHarness({ deliverResponse(method, deliver) { if (method === "models.list") release = deliver; else deliver(); }, afterNormalize() { if (fail) throw new Error("owned late normalization failure"); } });
  const c = new AbortController(); h.dependencies.signal = c.signal; let settled = false;
  const pending = h.list().then(value => { settled = true; return { value }; }, error => { settled = true; return { error }; }); await turn(); c.abort(); await turn(); const prompt = settled; release(); const result = await pending; await turn();
  assert.equal(prompt, true); assert.ok("value" in result); assert.equal(result.value.models.length, 0); assert.equal(getEventListeners(c.signal, "abort").length, 0);
  fail = false; h.dependencies.signal = undefined; const recovery = h.list(); await turn(); release(); assert.ok((await recovery).models.length > 0); assert.equal(h.calls.spawn, 2);
});
test("Copilot preserves uncancelled warm failure identity and removes its listener", async () => {
  const h = copilotModelHarness(), c = new AbortController(), reason = new Error("owned warm failure"); h.dependencies.signal = c.signal; h.dependencies.warmSpawnPath = async () => { throw reason; };
  await assert.rejects(h.list(), (error: unknown) => error === reason); assert.equal(getEventListeners(c.signal, "abort").length, 0);
});
