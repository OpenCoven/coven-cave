import { createElement } from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { useMacTrafficLightsForNavState } from "./use-mac-traffic-lights";

const invoke = vi.hoisted(() => vi.fn<(command: string, args: { visible: boolean }) => Promise<void>>());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let renderer: ReactTestRenderer | undefined;
let page: EventTarget;
let dataset: { trafficLights?: string };

function openIn(userAgent: string, shell: object = { __TAURI_INTERNALS__: {} }) {
  page = new EventTarget();
  dataset = {};
  vi.stubGlobal("navigator", { userAgent });
  vi.stubGlobal("document", { documentElement: { dataset } });
  vi.stubGlobal("window", {
    ...shell,
    addEventListener: page.addEventListener.bind(page),
    removeEventListener: page.removeEventListener.bind(page),
    setTimeout,
    clearTimeout,
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  invoke.mockReset().mockResolvedValue();
  vi.spyOn(console, "warn").mockImplementation(() => {});
  openIn("Macintosh; Intel Mac OS X 10_15_7");
});

afterEach(async () => {
  await settle(() => renderer?.unmount());
  renderer = undefined;
  await settle(() => vi.runAllTimers());
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function settle(change: () => void) {
  await act(async () => {
    change();
    await vi.dynamicImportSettled();
  });
}

function Nav({ open }: { open: boolean }) {
  useMacTrafficLightsForNavState(open);
  return null;
}

const show = (open: boolean, key = "nav") =>
  settle(() => {
    const nav = createElement(Nav, { open, key });
    if (renderer) renderer.update(nav);
    else renderer = create(nav);
  });
const asked = () => invoke.mock.calls.map(([, args]) => args.visible);

test("closing the sidebar hides the window buttons, and they stay hidden after switching apps", async () => {
  await show(false);
  expect(asked()).toEqual([false]);
  expect(dataset.trafficLights).toBe("hidden");

  await settle(() => { page.dispatchEvent(new Event("focus")); });
  expect(asked()).toEqual([false, false]);

  await show(true);
  await settle(() => { page.dispatchEvent(new Event("focus")); });
  expect(asked()).toEqual([false, false, true]);
  expect(dataset.trafficLights).toBe("visible");
});

test("the page keeps room for the buttons when macOS could not hide them", async () => {
  invoke.mockRejectedValue(new Error("no window"));
  await show(false);
  expect(dataset.trafficLights).toBe("visible");
});

test("leaving the app shell brings the window buttons back", async () => {
  await show(false);
  await settle(() => renderer?.unmount());
  await settle(() => vi.runAllTimers());
  expect(asked()).toEqual([false, true]);
  expect(dataset.trafficLights).toBe("visible");
});

test("replacing one shell with another does not flash the buttons", async () => {
  await show(false, "first");
  await show(false, "second");
  await settle(() => vi.runAllTimers());
  expect(asked()).not.toContain(true);
  expect(dataset.trafficLights).toBe("hidden");
});

test("a browser, Windows and an iPhone never ask for window buttons", async () => {
  for (const open of [
    () => openIn("Macintosh; Intel Mac OS X 10_15_7", {}),
    () => openIn("Windows NT 10.0; Win64; x64"),
    () => openIn("iPhone; CPU iPhone OS 19_0 like Mac OS X"),
  ]) {
    open();
    await show(false);
    await settle(() => renderer?.unmount());
    renderer = undefined;
  }
  expect(invoke).not.toHaveBeenCalled();
});
