import assert from "node:assert/strict";
import { test } from "node:test";
import { copilotModelHarness as harness } from "./copilot-models.test-fixture.ts";
for (const key of ["timeoutMs", "forceKillGraceMs"]) for (const value of [-1, 0, Number.NaN, Number.POSITIVE_INFINITY, 1.5, 2 ** 31]) test(`Copilot rejects ${key} timer ${String(value)} before preparation`, async () => {
  const h = harness(); h.dependencies[key] = value; const result = await h.list();
  assert.deepEqual(h.calls, { warm: 0, env: 0, resolve: 0, spawn: 0 }); assert.equal(result.models.length, 0); assert.equal(result.provenance, "live"); assert.deepEqual(h.timers, []);
});
test("Copilot captures both timer values before asynchronous warm-up", async () => {
  const h = harness(); h.dependencies.timeoutMs = 8_000; h.dependencies.forceKillGraceMs = 250;
  h.dependencies.warmSpawnPath = async () => { h.calls.warm++; h.dependencies.timeoutMs = Number.NaN; h.dependencies.forceKillGraceMs = Number.POSITIVE_INFINITY; };
  const result = await h.list(); assert.ok(result.models.some(model => model.id === "github/owned")); assert.deepEqual(h.timers, [8_000, 250]);
});
test("Copilot reads timer getters once and retains ordinary inventory results", async () => {
  const h = harness(); let timeoutReads = 0, graceReads = 0;
  Object.defineProperty(h.dependencies, "timeoutMs", { enumerable: true, get() { timeoutReads++; return timeoutReads === 1 ? 8_000 : Number.NaN; } });
  Object.defineProperty(h.dependencies, "forceKillGraceMs", { enumerable: true, get() { graceReads++; return graceReads === 1 ? 250 : Number.NaN; } });
  const result = await h.list(); assert.ok(result.models.some(model => model.id === "github/owned")); assert.equal(timeoutReads, 1); assert.equal(graceReads, 1); assert.deepEqual(h.timers, [8_000, 250]);
});
for (const timer of [1, 2 ** 31 - 1]) test(`Copilot accepts supported timer boundary ${timer}`, async () => {
  const h = harness(); h.dependencies.timeoutMs = timer; h.dependencies.forceKillGraceMs = timer;
  const result = await h.list(); assert.ok(result.models.some(model => model.id === "github/owned")); assert.deepEqual(h.timers, [timer, timer]);
});

test("Copilot preserves non-enumerable injected environment providers", async () => {
  const h = harness(); Object.defineProperty(h.dependencies, "scopedEnv", { enumerable: false, value: h.dependencies.scopedEnv });
  const result = await h.list(); assert.ok(result.models.some(model => model.id === "github/owned")); assert.equal(h.calls.env, 1); assert.equal(h.calls.spawn, 1);
});
test("Copilot preserves inherited injected spawners without selecting a host default", async () => {
  const h = harness(), spawnImpl = h.dependencies.spawnImpl; delete h.dependencies.spawnImpl; Object.setPrototypeOf(h.dependencies, { spawnImpl });
  const result = await h.list(); assert.ok(result.models.some(model => model.id === "github/owned")); assert.equal(h.calls.spawn, 1);
});
