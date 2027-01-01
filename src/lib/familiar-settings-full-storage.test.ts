import assert from "node:assert/strict";
import test, { after } from "node:test";

import { memoryStorage, testWindow } from "../../tests/fixtures/memory-storage.ts";

const realFetch = globalThis.fetch;
const full = () => { throw new DOMException("The quota has been exceeded.", "QuotaExceededError"); };
globalThis.window = testWindow({
  localStorage: { ...memoryStorage(), setItem: full },
  addEventListener: () => {},
});
const sent: { url: string; body: unknown }[] = [];
globalThis.fetch = async (url, init) => {
  sent.push({ url: String(url), body: JSON.parse(String(init?.body)) });
  return Response.json({ ok: true });
};
after(() => {
  globalThis.fetch = realFetch;
  Reflect.deleteProperty(globalThis, "window");
});

const { archiveFamiliar, readArchivedFamiliarsSnapshot, unarchiveFamiliar } = await import("./cave-familiar-archive.ts");
const { readFamiliarOverridesSnapshot, setFamiliarOverride } = await import("./cave-familiar-overrides.ts");
const { setFamiliarOrder } = await import("./cave-familiar-order.ts");

test("a familiar can still be archived and brought back when browser storage is full", () => {
  archiveFamiliar("sage");
  assert.deepEqual(Object.keys(readArchivedFamiliarsSnapshot()), ["sage"]);
  unarchiveFamiliar("sage");
  assert.deepEqual(readArchivedFamiliarsSnapshot(), {});
});

test("a familiar's new name still shows and is saved to the config when browser storage is full", async () => {
  setFamiliarOverride("sage", { display_name: "Sage the Second" });
  assert.equal(readFamiliarOverridesSnapshot().sage?.display_name, "Sage the Second");
  for (let turn = 0; turn < 50 && sent.length === 0; turn += 1) await new Promise(setImmediate);
  assert.deepEqual(sent, [{ url: "/api/config", body: { familiars: { sage: { display_name: "Sage the Second" } } } }]);
});

test("familiars can still be reordered when browser storage is full", () => {
  assert.doesNotThrow(() => setFamiliarOrder(["sage", "nova"]));
});
