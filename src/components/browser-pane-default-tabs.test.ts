import assert from "node:assert/strict";
import { test } from "node:test";
import { DOCS_URL, HOME_TAB, loadPinnedTabs, loadRailPinned, savePinnedTabs, saveRailPinned } from "./browser-tab-state.ts";

test("a new browser opens OpenCoven and restores only user tabs", (t) => {
  let saved: string | null = null;
  Object.defineProperty(globalThis, "window", { configurable: true, value: { localStorage: {
    getItem: () => saved,
    setItem: (_key: string, value: string) => { saved = value; },
  } } });
  t.after(() => { Reflect.deleteProperty(globalThis, "window"); });
  assert.deepEqual(loadPinnedTabs(), [HOME_TAB]);
  assert.equal(HOME_TAB.url, "https://opencoven.ai");
  assert.equal(loadRailPinned(), false);
  saveRailPinned(true);
  assert.equal(loadRailPinned(), true);
  saveRailPinned(false);
  assert.equal(loadRailPinned(), false);
  const tab = { id: "custom-docs", url: DOCS_URL, title: "Docs", kind: "pinned", pinned: true } as const;
  const edited = { ...tab, id: "github", url: "https://github.com/OpenCoven/ui" };
  saved = JSON.stringify([{ ...tab, id: "opencoven-docs" }, edited, tab]);
  assert.deepEqual(loadPinnedTabs(), [edited, tab]);
  savePinnedTabs([tab, HOME_TAB]);
  assert.deepEqual(JSON.parse(saved!), [tab]);
  savePinnedTabs([]);
  assert.deepEqual(loadPinnedTabs(), [HOME_TAB]);
});
