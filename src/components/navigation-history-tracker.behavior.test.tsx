import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { memoryStorage } from "../../tests/fixtures/memory-storage.ts";
import { canMoveSurfaceHistory, moveSurfaceHistory, resetSurfaceHistoryForTest } from "@/lib/surface-history";
import { NavigationHistoryTracker } from "./navigation-history-tracker";

const route = vi.hoisted(() => ({ path: "/settings" }));
vi.mock("next/navigation", () => ({ usePathname: () => route.path }));

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let renderer: ReactTestRenderer | null = null;
let page: EventTarget;
let sessionStorage: Storage;
let entries: { path: string; state: unknown }[];
let at: number;

const showPath = () => act(() => {
  route.path = entries[at].path;
  if (renderer) renderer.update(<NavigationHistoryTracker />);
  else renderer = create(<NavigationHistoryTracker />);
});
function openPage(path: string) {
  entries = [...entries.slice(0, at + 1), { path, state: null }];
  at = entries.length - 1;
  showPath();
}

beforeEach(() => {
  page = new EventTarget();
  sessionStorage = memoryStorage();
  entries = [{ path: "/settings", state: null }];
  at = 0;
  vi.useFakeTimers();
  vi.stubGlobal("window", Object.assign(page, {
    sessionStorage,
    location: { get pathname() { return entries[at].path; } },
    history: {
      get state() { return entries[at].state; },
      get length() { return entries.length; },
      replaceState: (state: unknown) => { entries[at].state = state; },
      go: (delta: number) => { at += delta; },
    },
  }));
  resetSurfaceHistoryForTest();
  showPath();
});
afterEach(() => {
  act(() => renderer?.unmount());
  renderer = null;
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test("a page opened from another one can be left again with Back, and returned to with Forward", () => {
  expect(canMoveSurfaceHistory(-1)).toBe(false);
  openPage("/dashboard");
  expect(canMoveSurfaceHistory(-1)).toBe(true);

  moveSurfaceHistory(-1);
  page.dispatchEvent(new Event("popstate"));
  showPath();
  expect(entries[at].path).toBe("/settings");
  expect([canMoveSurfaceHistory(-1), canMoveSurfaceHistory(1)]).toEqual([false, true]);
});

test("the browser's own Back moves the history too, until the app closes", () => {
  openPage("/dashboard");
  at = 0;
  page.dispatchEvent(new Event("popstate"));
  expect([canMoveSurfaceHistory(-1), canMoveSurfaceHistory(1)]).toEqual([false, true]);

  act(() => renderer?.unmount());
  at = 1;
  page.dispatchEvent(new Event("popstate"));
  expect(canMoveSurfaceHistory(-1)).toBe(false);
});

test("a page the browser kept alive picks up moves made while it was away", () => {
  const before = sessionStorage.getItem("cave:navigation-history:v1") ?? "";
  openPage("/dashboard");
  const after = sessionStorage.getItem("cave:navigation-history:v1") ?? "";

  act(() => renderer?.unmount());
  renderer = null;
  at = 0;
  sessionStorage.setItem("cave:navigation-history:v1", before);
  resetSurfaceHistoryForTest();
  showPath();
  expect(canMoveSurfaceHistory(1)).toBe(false);

  sessionStorage.setItem("cave:navigation-history:v1", after);
  page.dispatchEvent(Object.assign(new Event("pageshow"), { persisted: false }));
  expect(canMoveSurfaceHistory(1)).toBe(false);
  page.dispatchEvent(Object.assign(new Event("pageshow"), { persisted: true }));
  expect(canMoveSurfaceHistory(1)).toBe(true);
});
