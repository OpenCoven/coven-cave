import { renderToStaticMarkup } from "react-dom/server";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, expect, test, vi } from "vitest";
import { memoryStorage, testWindow } from "../../../tests/fixtures/memory-storage.ts";
import { PerfOverlay } from "./perf-overlay";

vi.mock("next/dynamic", () => ({ default: () => () => <aside>Performance</aside> }));

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let renderer: ReactTestRenderer | undefined;
afterEach(() => {
  act(() => renderer?.unmount());
  vi.unstubAllGlobals();
});

function open(search: string, localStorage: Storage = memoryStorage()) {
  vi.stubGlobal("window", testWindow({ location: { search }, localStorage }));
  act(() => { renderer = create(<PerfOverlay />); });
  return renderer!.toJSON();
}

test("an ordinary session has no performance panel", () => {
  expect(open("?perf=0")).toBeNull();
});

test("the link switch and the saved switch each show the panel", () => {
  expect(open("?mode=chat&perf=1")).not.toBeNull();
  expect(open("", memoryStorage(new Map([["cave:perf-overlay", "1"]])))).not.toBeNull();
});

test("the first markup stays empty even when the panel is on, so the page matches the server's", () => {
  vi.stubGlobal("window", testWindow({ location: { search: "?perf=1" }, localStorage: memoryStorage() }));
  expect(renderToStaticMarkup(<PerfOverlay />)).toBe("");
});
