import assert from "node:assert/strict";
import { test } from "node:test";
import { copilotModelHarness } from "./copilot-models.test-fixture.ts";
const turn = () => new Promise<void>(resolve => setImmediate(resolve));
for (const channel of ["stdin", "stdout", "stderr", "process"] as const) {
  test(`Copilot ${channel} errors settle pending discovery without escaping or caching a reply`, async () => {
    let release!: () => void, hold = true;
    const h = copilotModelHarness({ deliverResponse(method, deliver) { if (hold && method === "models.list") release = deliver; else deliver(); } });
    const pending = h.list(); await turn(); const child = h.children[0]!;
    const target = channel === "process" ? child : child[channel], escaped: unknown[] = [];
    for (let index = 0; index < 2; index++) { try { target.emit("error", Object.assign(new Error("owned pipe fault"), { code: "EPIPE" })); } catch (error) { escaped.push(error); } }
    release(); const result = await pending;
    assert.deepEqual(escaped, []); assert.equal(result.models.length, 0); assert.deepEqual(h.signals, ["SIGTERM"]);
    hold = false; const recovered = await h.list(); assert.ok(recovered.models.some(model => model.id === "github/owned")); assert.equal(recovered.provenance, "live"); assert.equal(h.calls.spawn, 2);
  });
  test(`Copilot repeated late ${channel} errors are consumed without a second finish`, async () => {
    const h = copilotModelHarness(); assert.ok((await h.list()).models.length > 0);
    const child = h.children[0]!, target = channel === "process" ? child : child[channel], escaped: unknown[] = [], before = [...h.signals];
    for (let index = 0; index < 2; index++) { try { target.emit("error", new Error("owned late pipe fault")); } catch (error) { escaped.push(error); } }
    assert.deepEqual(escaped, []); assert.deepEqual(h.signals, before); assert.equal((await h.list()).provenance, "cached"); assert.equal(h.calls.spawn, 1);
  });
}
for (const channel of ["stdout", "stderr"] as const) test(`Copilot subscribes to ${channel} errors before starting stream flow`, async () => {
  const h = copilotModelHarness({ onChild(child) {
    if (channel === "stdout") {
      const original = child.stdout.on;
      Object.defineProperty(child.stdout, "on", { value(event: string, listener: unknown) {
        const result = Reflect.apply(original, child.stdout, [event, listener]);
        if (event === "data") child.stdout.emit("error", new Error("owned read activation fault"));
        return result;
      } });
    } else Object.defineProperty(child.stderr, "resume", { value() { child.stderr.emit("error", new Error("owned drain activation fault")); return child.stderr; } });
  } });
  const result = await h.list().then(value => ({ value }), error => ({ error }));
  assert.ok("value" in result); assert.equal(result.value.models.length, 0); assert.deepEqual(h.signals, ["SIGTERM"]); assert.deepEqual(h.methods, []);
});

test("Copilot does not arm a late force-kill after synchronous owned child close", async () => {
  const h = copilotModelHarness({ onChild(child) { const kill = child.kill; child.kill = signal => { const result = kill(signal); child.emit("close", 0); return result; }; } });
  assert.ok((await h.list()).models.length > 0); assert.deepEqual(h.signals, ["SIGTERM"]); assert.equal(h.timers.length, 1);
});
test("Copilot observes close during stream-start failure before arming escalation", async () => {
  const h = copilotModelHarness({ onChild(child) {
    const kill = child.kill; child.kill = signal => { const result = kill(signal); child.emit("close", 0); return result; };
    const original = child.stdout.on;
    Object.defineProperty(child.stdout, "on", { value(event: string, listener: unknown) { const result = Reflect.apply(original, child.stdout, [event, listener]); if (event === "data") child.stdout.emit("error", new Error("owned activation failure")); return result; } });
  } });
  const result = await h.list().then(value => ({ value }), error => ({ error }));
  assert.ok("value" in result); assert.equal(result.value.models.length, 0); assert.deepEqual(h.signals, ["SIGTERM"]); assert.equal(h.timers.length, 1); assert.deepEqual(h.methods, []);
});
