import { createElement, StrictMode, Suspense, startTransition, useLayoutEffect } from "react";
// @ts-expect-error -- react-test-renderer has no bundled declarations.
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { WorkspaceSurfacePreferencesProvider, useSurfacePreference, SURFACE_PREFERENCES_STORAGE_KEY } from "./surface-preferences";
import { surfacePreferenceSpecs } from "./surface-preference-specs";

// Observe the provider's React dispatch boundary, while retaining real React
// state, context, hydration effects and functional-update behavior.
const { dispatches } = vi.hoisted(() => ({ dispatches: [] as unknown[] }));
vi.mock("react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react")>();
  return {
    ...actual,
    useState: (initial: unknown) => {
      const [value, dispatch] = actual.useState(initial);
      return [value, (next: unknown) => {
        dispatches.push(next);
        dispatch(next);
      }];
    },
  };
});

let root: ReactTestRenderer;
let local: Map<string, string>;
let selected: ReturnType<typeof useSurfacePreference<string | null>>;
let view: ReturnType<typeof useSurfacePreference<"docs" | "graph" | "journal">>;
let count: ReturnType<typeof useSurfacePreference<number>>;
const counter = { key: "test.counter", defaultValue: 0, parse: (v: unknown) => typeof v === "number" && Number.isInteger(v) ? v : undefined };
function Probe({ beforeHydration = false }: { beforeHydration?: boolean }) {
  selected = useSurfacePreference(surfacePreferenceSpecs.grimoire.selected);
  view = useSurfacePreference(surfacePreferenceSpecs.grimoire.view);
  count = useSurfacePreference(counter);
  useLayoutEffect(() => { if (beforeHydration) view[1]("journal"); }, [beforeHydration]);
  return createElement("output", null, JSON.stringify([selected[0], view[0], count[0]]));
}
function mount(beforeHydration = false) {
  act(() => { root = create(createElement(WorkspaceSurfacePreferencesProvider, null, createElement(Probe, { beforeHydration }))); });
  dispatches.length = 0;
}
function stored() { return JSON.parse(local.get(SURFACE_PREFERENCES_STORAGE_KEY)!).values; }
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  local = new Map();
  vi.stubGlobal("window", { localStorage: { getItem: (key: string) => local.get(key) ?? null, setItem: (key: string, value: string) => local.set(key, value) } });
});
afterEach(() => { act(() => root?.unmount()); vi.unstubAllGlobals(); });

test("repeated equivalent selection and view writes never reach React dispatch", () => {
  mount();
  act(() => { selected[1](null); view[1]("journal"); });
  dispatches.length = 0;
  act(() => { for (let cycle = 0; cycle < 100; cycle++) { selected[1](null); view[1]("journal"); } });
  expect(dispatches).toHaveLength(0);
  expect(stored()).toMatchObject({ "grimoire.selected": null, "grimoire.view": "journal" });
});

test("sequential writes in one batch use the latest pending value and preserve sibling fields", () => {
  mount();
  act(() => { view[1]("journal"); selected[1]("memory:/fixture.md"); view[1]("docs"); count[1](n => n + 1); count[1](n => n + 1); });
  expect(view[0]).toBe("docs");
  expect(count[0]).toBe(2);
  expect(stored()).toMatchObject({ "grimoire.selected": "memory:/fixture.md", "grimoire.view": "docs", "test.counter": 2 });
});

test("unchanged functional updates are rejected before dispatch", () => {
  mount();
  act(() => { count[1](1); });
  dispatches.length = 0;
  act(() => { for (let n = 0; n < 100; n++) count[1](v => v); });
  expect(dispatches).toHaveLength(0);
  expect(count[0]).toBe(1);
});

test("clearing an existing selection still persists null", () => {
  mount();
  act(() => { selected[1]("memory:/fixture.md"); });
  act(() => { selected[1](null); });
  expect(selected[0]).toBeNull();
  expect(stored()["grimoire.selected"]).toBeNull();
});

test("a navigation write before hydration wins over older storage", () => {
  local.set(SURFACE_PREFERENCES_STORAGE_KEY, JSON.stringify({ version: 1, values: { "grimoire.view": "docs", "test.counter": 7 } }));
  mount(true);
  expect(view[0]).toBe("journal");
  expect(count[0]).toBe(7);
  expect(stored()["grimoire.view"]).toBe("journal");
});

test("invalid fields are removed without losing valid sibling preferences", () => {
  local.set(SURFACE_PREFERENCES_STORAGE_KEY, JSON.stringify({ version: 1, values: { "grimoire.view": "invalid", "test.counter": 7 } }));
  mount();
  expect(view[0]).toBe("docs");
  expect(stored()).toEqual({ "test.counter": 7 });
});


test("a setter retained across renders reads the latest registry", () => {
  mount();
  const retained = view[1];
  act(() => { selected[1]("memory:/fixture.md"); view[1]("journal"); });
  dispatches.length = 0;
  act(() => { retained("journal"); });
  expect(dispatches).toHaveLength(0);
  act(() => { retained("docs"); });
  expect(stored()).toMatchObject({ "grimoire.selected": "memory:/fixture.md", "grimoire.view": "docs" });
});

test("StrictMode hydration preserves pre-hydration navigation and sibling values", () => {
  local.set(SURFACE_PREFERENCES_STORAGE_KEY, JSON.stringify({ version: 1, values: { "grimoire.view": "docs", "test.counter": 7 } }));
  act(() => { root = create(createElement(StrictMode, null, createElement(WorkspaceSurfacePreferencesProvider, null, createElement(Probe, { beforeHydration: true })))); });
  expect(stored()).toMatchObject({ "grimoire.view": "journal", "test.counter": 7 });
});

test("a rejected updater leaves the latest registry available to subsequent writes", () => {
  mount();
  act(() => { count[1](1); });
  expect(() => count[1](() => { throw new Error("rejected updater"); })).toThrow("rejected updater");
  act(() => { count[1](n => n + 1); });
  expect(count[0]).toBe(2);
});


function suspendedMount() {
  let ready = false;
  let release!: () => void;
  const blocked = new Promise<void>(resolve => { release = resolve; });
  function Destination() {
    const [destination] = useSurfacePreference(surfacePreferenceSpecs.grimoire.view);
    if (destination === "journal" && !ready) throw blocked;
    return createElement("span", null, destination);
  }
  act(() => { root = create(createElement(WorkspaceSurfacePreferencesProvider, null,
    createElement(Probe), createElement(Suspense, { fallback: createElement("span", null, "Waiting") }, createElement(Destination)))); });
  return { setView: view[1], setCount: count[1], release: () => { ready = true; release(); } };
}

test("an urgent write promotes the same value from a suspended transition", async () => {
  const controls = suspendedMount();
  await act(async () => { startTransition(() => controls.setView("journal")); });
  expect(JSON.stringify(root.toJSON())).not.toContain("Waiting");
  act(() => { controls.setView("journal"); });
  expect(JSON.stringify(root.toJSON())).toContain("Waiting");
  await act(async () => { controls.release(); });
  expect(JSON.stringify(root.toJSON())).not.toContain("Waiting");
  dispatches.length = 0;
  act(() => { controls.setView("journal"); });
  expect(dispatches).toHaveLength(0);
});

test("an urgent sibling write does not promote a suspended preference", async () => {
  const controls = suspendedMount();
  await act(async () => { startTransition(() => controls.setView("journal")); });
  act(() => { controls.setCount(1); });
  expect(JSON.stringify(root.toJSON())).not.toContain("Waiting");
  expect(root.root.findByType("output").children[0]).toBe('[null,"docs",1]');
  await act(async () => { controls.release(); });
  expect(root.root.findByType("output").children[0]).toBe('[null,"journal",1]');
});

test("an urgent unchanged value still overrides an earlier deferred write after a sibling commit", async () => {
  const controls = suspendedMount();
  await act(async () => { startTransition(() => controls.setView("journal")); });
  act(() => { controls.setCount(1); });
  act(() => { controls.setView("docs"); });
  await act(async () => { controls.release(); });
  expect(root.root.findByType("output").children[0]).toBe('[null,"docs",1]');
});
