import { createElement, Fragment } from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { memoryStorage } from "../../tests/fixtures/memory-storage";
import { useFamiliarProjectPreferences } from "./use-familiar-project-preferences";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

type Preferences = ReturnType<typeof useFamiliarProjectPreferences>;
let renderer: ReactTestRenderer | null = null;
let storage: Storage;
let browser: EventTarget;
const seen = new Map<string, Preferences>();

function Probe({ name, familiarId }: { name: string; familiarId: string | null }) {
  seen.set(name, useFamiliarProjectPreferences(familiarId));
  return null;
}

function show(probes: Record<string, string | null>) {
  act(() => {
    renderer = create(createElement(Fragment, null, Object.entries(probes).map(([name, familiarId]) =>
      createElement(Probe, { key: name, name, familiarId }))));
  });
}

function prefs(name: string): Preferences {
  const found = seen.get(name);
  if (!found) throw new Error(`${name} is not shown`);
  return found;
}

beforeEach(() => {
  storage = memoryStorage();
  browser = new EventTarget();
  vi.stubGlobal("window", Object.assign(browser, { localStorage: storage }));
});

afterEach(() => {
  act(() => renderer?.unmount());
  renderer = null;
  seen.clear();
  vi.unstubAllGlobals();
});

test("a pin shows in every open picker for that familiar and in no other", () => {
  show({ picker: "nova", palette: "nova", other: "echo" });
  act(() => { prefs("picker").togglePin("cave"); });
  act(() => { prefs("palette").togglePin("docs"); });
  expect(prefs("picker").pinnedIds).toEqual(["cave", "docs"]);
  expect(prefs("palette").pinnedIds).toEqual(["cave", "docs"]);
  expect(prefs("other").pinnedIds).toEqual([]);
  act(() => { prefs("picker").togglePin("cave"); });
  expect(prefs("palette").pinnedIds).toEqual(["docs"]);
});

test("each familiar keeps its own default project, and it can be cleared", () => {
  show({ nova: "nova", echo: "echo" });
  act(() => { expect(prefs("nova").setDefault("cave")).toBe(true); });
  expect(prefs("nova").defaultId).toBe("cave");
  expect(prefs("echo").defaultId).toBeNull();
  act(() => { expect(prefs("nova").setDefault(null)).toBe(true); });
  expect(prefs("nova").defaultId).toBeNull();
});

test("a pin made in another window appears here", () => {
  show({ picker: "nova" });
  act(() => {
    storage.setItem("cave:project-pins:v1:nova", '["cave"]');
    browser.dispatchEvent(new Event("storage"));
  });
  expect(prefs("picker").pinnedIds).toEqual(["cave"]);
});

test("damaged saved pins read as what is still usable, and can be pinned over", () => {
  storage.setItem("cave:project-pins:v1:nova", "[oops");
  storage.setItem("cave:project-pins:v1:echo", '[7,"docs",null]');
  show({ nova: "nova", echo: "echo" });
  expect(prefs("nova").pinnedIds).toEqual([]);
  expect(prefs("echo").pinnedIds).toEqual(["docs"]);
  act(() => { expect(prefs("nova").togglePin("cave")).toBe(true); });
  expect(prefs("nova").pinnedIds).toEqual(["cave"]);
});

test("a choice that could not be saved is reported, not claimed", () => {
  show({ nova: "nova", nobody: null });
  expect(prefs("nobody").setDefault("cave")).toBe(false);
  expect(prefs("nobody").togglePin("cave")).toBe(false);
  storage.setItem = () => { throw new DOMException("full", "QuotaExceededError"); };
  act(() => {
    expect(prefs("nova").setDefault("cave")).toBe(false);
    expect(prefs("nova").togglePin("cave")).toBe(false);
  });
  expect(prefs("nova").defaultId).toBeNull();
  expect(prefs("nova").pinnedIds).toEqual([]);
});
