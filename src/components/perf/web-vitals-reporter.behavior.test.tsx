import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { clearPerfSamples, getPerfSamples } from "@/lib/perf/perf-store";
import { memoryStorage, testWindow } from "../../../tests/fixtures/memory-storage";
import { perfOverlayEnabled, WebVitalsReporter } from "./web-vitals-reporter";

type Report = (metric: { name: string; value: number }) => void;
const vitals = vi.hoisted(() => ({ listen: vi.fn<(report: (metric: { name: string; value: number }) => void) => void>() }));
vi.mock("next/web-vitals", () => ({ useReportWebVitals: vitals.listen }));
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let renderer: ReactTestRenderer | null = null;
const sent: unknown[] = [];
function openPage(search: string, saved?: Map<string, string>) {
  vi.stubGlobal("window", testWindow({
    location: { search },
    localStorage: memoryStorage(saved),
    sessionStorage: memoryStorage(),
    addEventListener() {},
    dispatchEvent: (event: CustomEvent) => sent.push(event.detail),
  }));
  act(() => { renderer = create(<WebVitalsReporter />); });
}
beforeEach(() => {
  vi.useFakeTimers({ now: new Date("2026-05-01T00:00:00.000Z") });
  vi.stubGlobal("document", { addEventListener() {} });
  vitals.listen.mockClear();
  sent.length = 0;
});
afterEach(() => {
  act(() => renderer?.unmount());
  renderer = null;
  clearPerfSamples();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test("nothing is measured unless the perf overlay is on", () => {
  openPage("?perf=0");
  expect(vitals.listen).not.toHaveBeenCalled();
});

test.each([["the address", "?perf=1", undefined], ["the saved switch", "", new Map([["cave:perf-overlay", "1"]])]])(
  "%s turns measuring on",
  (_how, search, saved) => {
    openPage(search, saved);
    expect(vitals.listen).toHaveBeenCalled();
  },
);

test("each vital is rated, sent to the overlay, kept beside the earlier ones and saved", () => {
  openPage("?perf=1");
  const report: Report = vitals.listen.mock.calls[0][0];
  report({ name: "LCP", value: 5000 });
  report({ name: "CLS", value: 0.05 });
  const at = Date.parse("2026-05-01T00:00:00.000Z");
  const slow = { name: "LCP", value: 5000, rating: "poor", at };
  const steady = { name: "CLS", value: 0.05, rating: "good", at };
  expect(window.__caveVitals).toEqual({ LCP: slow, CLS: steady });
  expect(sent).toEqual([slow, steady]);
  expect(getPerfSamples()).toEqual([{ kind: "vital", ...slow }, { kind: "vital", ...steady }]);
});

test("blocked browser storage leaves measuring off instead of breaking the page", () => {
  vi.stubGlobal("window", testWindow({ location: { search: "" }, get localStorage() { throw new Error("SecurityError"); } }));
  expect(perfOverlayEnabled()).toBe(false);
});
