import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { startSpan } from "@/lib/perf/marks";
import { clearPerfSamples } from "@/lib/perf/perf-store";
import { textContent } from "../../../tests/fixtures/react-rendered-text.ts";
import { PerfOverlayPanel } from "./perf-overlay-panel";
import type { CaveVital } from "./web-vitals-reporter";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let renderer: ReactTestRenderer;
let clock = 0;
let page: EventTarget & { __caveVitals?: Record<string, CaveVital> };
beforeEach(() => {
  page = new EventTarget();
  vi.stubGlobal("window", page);
  vi.stubGlobal("document", new EventTarget());
  vi.spyOn(performance, "now").mockImplementation(() => clock);
});
afterEach(() => {
  act(() => renderer.unmount());
  clearPerfSamples();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const show = () => act(() => { renderer = create(<PerfOverlayPanel />); });
const shown = () => textContent(renderer.toJSON());
function measure(name: string, ms: number) {
  const end = startSpan(name);
  clock += ms;
  end();
}

test("page measures appear as they arrive, by name and in their own unit", () => {
  show();
  expect(shown()).toBe("PERFwaiting for vitals…");
  page.__caveVitals = {
    LCP: { name: "LCP", value: 1234.6, rating: "good", at: 0 },
    CLS: { name: "CLS", value: 0.1234, rating: "needs-improvement", at: 0 },
  };
  act(() => { page.dispatchEvent(new Event("cave:web-vital")); });
  expect(shown()).toBe("PERFCLS0.123LCP1235 ms");
});

test("the last four timed steps are kept in view, including ones from before it opened", () => {
  measure("boot", 5);
  measure("rail", 10.4);
  show();
  expect(shown()).toContain("boot5 msrail10 ms");
  act(() => { for (const name of ["one", "two", "three"]) measure(name, 20); });
  expect(shown()).toMatch(/vitals…rail10 msone20 mstwo20 msthree20 ms$/);
});

test("closing the panel stops listening", () => {
  const stop = vi.spyOn(page, "removeEventListener");
  show();
  act(() => renderer.unmount());
  expect(stop.mock.calls.map(([name]) => name).sort()).toEqual(["cave:perf-measure", "cave:web-vital"]);
});
