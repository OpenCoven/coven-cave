import { createElement } from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { memoryStorage } from "../../tests/fixtures/memory-storage";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const KEY = "cave:familiar-order:v1";
const daemon = [{ id: "nova" }, { id: "sage" }, { id: "opal" }];
let storage: Storage;
let renderer: ReactTestRenderer | null = null;
let order: typeof import("./cave-familiar-order");

const shown = () => renderer!.root.findByType("p").props.children;
const mount = () => act(() => {
  const List = () => createElement("p", null, order.applyFamiliarOrder(daemon, order.useFamiliarOrder()).map((f) => f.id).join(","));
  renderer = create(createElement(List));
});

beforeEach(async () => {
  storage = memoryStorage();
  vi.stubGlobal("window", Object.assign(new EventTarget(), { localStorage: storage }));
  vi.resetModules();
  order = await import("./cave-familiar-order");
});
afterEach(() => {
  act(() => renderer?.unmount());
  renderer = null;
  vi.unstubAllGlobals();
});

test("a saved order comes first and familiars it does not know follow in their own order", () => {
  const ids = (saved: string[]) => order.applyFamiliarOrder(daemon, saved).map((familiar) => familiar.id);
  expect(ids(["opal"])).toEqual(["opal", "nova", "sage"]);
  expect(ids(["gone", "sage", "sage", "nova"])).toEqual(["sage", "nova", "opal"]);
  expect(ids([])).toEqual(["nova", "sage", "opal"]);
});

test("reordering shows at once and is kept for next time, each familiar once", () => {
  mount();
  expect(shown()).toBe("nova,sage,opal");
  act(() => order.setFamiliarOrder(["opal", "nova", "opal", "sage"]));
  expect(shown()).toBe("opal,nova,sage");
  expect(JSON.parse(storage.getItem(KEY)!)).toEqual(["opal", "nova", "sage"]);
});

test("a reorder in another tab shows here, and other saved settings do not disturb it", () => {
  mount();
  storage.setItem(KEY, '["sage"]');
  const saved = (key: string) => act(() => { window.dispatchEvent(Object.assign(new Event("storage"), { key })); });
  saved("cave:other");
  expect(shown()).toBe("nova,sage,opal");
  saved(KEY);
  expect(shown()).toBe("sage,nova,opal");
});

test("a damaged saved order falls back to the daemon's order", () => {
  storage.setItem(KEY, "{broken");
  mount();
  expect(shown()).toBe("nova,sage,opal");
});
