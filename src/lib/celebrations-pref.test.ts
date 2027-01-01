import { createElement } from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { memoryStorage } from "../../tests/fixtures/memory-storage.ts";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let renderer: ReactTestRenderer | null = null;

beforeEach(() => {
  vi.resetModules();
  vi.stubGlobal("window", Object.assign(new EventTarget(), { localStorage: memoryStorage() }));
});

afterEach(() => {
  act(() => renderer?.unmount());
  renderer = null;
  vi.unstubAllGlobals();
});

const load = () => import("./celebrations-pref.ts");

test("celebrations are on until someone turns them off", async () => {
  const pref = await load();
  const { readAppPreferences } = await import("./app-preferences.ts");
  expect(pref.readCelebrationsEnabled()).toBe(true);
  pref.writeCelebrationsEnabled(false);
  expect(pref.readCelebrationsEnabled()).toBe(false);
  expect(window.localStorage.getItem("cave:celebrations-enabled")).toBe("false");
  expect(readAppPreferences().general.celebrations).toBe(false);
});

test("the switch holds for this tab when the browser will not store it", async () => {
  const pref = await load();
  window.localStorage.setItem = () => { throw new Error("blocked"); };
  expect(() => pref.writeCelebrationsEnabled(false)).not.toThrow();
  expect(pref.readCelebrationsEnabled()).toBe(false);
});

test("an open page follows the switch, and a change made through the other preferences", async () => {
  const pref = await load();
  const { updateAppPreferences } = await import("./app-preferences.ts");
  const shown: boolean[] = [];
  const Page = () => { shown.push(pref.useCelebrationsEnabled()); return null; };
  act(() => { renderer = create(createElement(Page)); });
  act(() => pref.writeCelebrationsEnabled(false));
  expect(shown.at(-1)).toBe(false);
  act(() => updateAppPreferences({ general: { celebrations: true } }));
  expect(shown.at(-1)).toBe(true);
});
