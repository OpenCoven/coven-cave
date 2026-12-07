import assert from "node:assert/strict";
import { test } from "node:test";
import { copilotModelHarness } from "./copilot-models.test-fixture.ts";
for (const phase of ["spawn", "connect", "models", "encode-request", "parse", "normalize", "cache-clock", "cache-store"] as const) test(`Copilot refuses late ${phase} and does not cache it while timers are held`, async () => {
  let tick = 0, late = true, cacheClockReads = 0;
  class DeadlineMap<K, V> extends Map<K, V> {
    override set(key: K, value: V): this {
      const result = super.set(key, value);
      if (phase === "cache-store" && late && value && typeof value === "object" && "models" in value) tick = 100;
      return result;
    }
  }
  const h = copilotModelHarness({ monotonicNow: () => tick, mapConstructor: DeadlineMap,
    beforeSpawn: () => { if (late && phase === "spawn") tick = 100; },
    beforeResponse: method => { if (late && ((phase === "connect" && method === "connect") || (phase === "models" && method === "models.list"))) tick = 100; },
    afterStringify: value => { if (late && phase === "encode-request" && value && typeof value === "object" && "id" in value && value.id === 2) tick = 100; },
    afterParse: value => { if (late && phase === "parse" && value && typeof value === "object" && "id" in value && value.id === 2) tick = 100; },
    afterNormalize: () => { if (late && phase === "normalize") tick = 100; },
    cacheNow: () => { if (late && phase === "cache-clock" && ++cacheClockReads === 2) tick = 100; return 0; },
  });
  h.dependencies.timeoutMs = 100;
  const result = await h.list(); assert.equal(result.models.length, 0, `late ${phase} cannot become usable inventory`);
  if (phase === "spawn") assert.deepEqual(h.methods, []);
  if (phase === "connect" || phase === "encode-request") assert.deepEqual(h.methods, ["connect"]);
  late = false; tick = 0;
  const recovered = await h.list(); assert.ok(recovered.models.some(model => model.id === "github/owned")); assert.equal(recovered.provenance, "live"); assert.equal(h.calls.spawn, 2);
  assert.equal((await h.list()).provenance, "cached"); assert.equal(h.calls.spawn, 2);
});
test("Copilot refuses query spawn when the active monotonic deadline is already reached", async () => {
  let reads = 0;
  const h = copilotModelHarness({ monotonicNow: () => ++reads === 1 ? 0 : 100 }); h.dependencies.timeoutMs = 100;
  assert.equal((await h.list()).models.length, 0); assert.equal(h.calls.spawn, 0); assert.deepEqual(h.methods, []);
});
test("Copilot retains a just-before-deadline result with held timer delivery", async () => {
  let tick = 0;
  const h = copilotModelHarness({ monotonicNow: () => tick, beforeResponse: method => { if (method === "models.list") tick = 99; } }); h.dependencies.timeoutMs = 100;
  assert.ok((await h.list()).models.some(model => model.id === "github/owned")); assert.equal(h.calls.spawn, 1);
});

for (const elapsed of [40, 40.25]) test(`Copilot arms only the remaining query budget after ${elapsed}ms spawn setup`, async () => {
  let tick = 0;
  const h = copilotModelHarness({ monotonicNow: () => tick, beforeSpawn: () => { tick = elapsed; } }); h.dependencies.timeoutMs = 100;
  assert.ok((await h.list()).models.some(model => model.id === "github/owned")); assert.equal(h.timers[0], Math.ceil(100 - elapsed));
});

test("Copilot remaining-budget rounding cannot overflow the accepted timer at long uptime", async () => {
  const h = copilotModelHarness({ monotonicNow: () => 3_000_000_000.1 }); h.dependencies.timeoutMs = 2 ** 31 - 1;
  assert.ok((await h.list()).models.some(model => model.id === "github/owned")); assert.equal(h.timers[0], 2 ** 31 - 1);
});
