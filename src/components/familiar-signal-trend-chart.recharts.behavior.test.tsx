import { cloneElement, type ReactElement, type ReactNode } from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { SignalTrendRow } from "@/lib/familiar-signal-chart-data";
import { textContent } from "../../tests/fixtures/react-rendered-text.ts";
import SignalTrendChartBody from "./familiar-signal-trend-chart.recharts";

type Hover = { active: boolean; payload: { payload: SignalTrendRow; dataKey: string; name: string; value: number | null }[] };
const hover = vi.hoisted((): { now: Hover } => ({ now: { active: false, payload: [] } }));
vi.mock("recharts", () => ({
  ResponsiveContainer: ({ children }: { children: ReactNode }) => children,
  LineChart: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  Line: ({ dataKey, connectNulls }: { dataKey: string; connectNulls?: boolean }) => <i data-line={dataKey} data-joined={connectNulls} />,
  Tooltip: ({ content }: { content: ReactElement<Hover> }) => <aside>{cloneElement(content, hover.now)}</aside>,
  Legend: () => null, CartesianGrid: () => null, XAxis: () => null, YAxis: () => null,
}));
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let renderer: ReactTestRenderer;
beforeEach(() => {
  vi.stubGlobal("document", { documentElement: {} });
  vi.stubGlobal("getComputedStyle", () => ({ getPropertyValue: () => "" }));
});
afterEach(() => {
  act(() => renderer.unmount());
  vi.unstubAllGlobals();
});

const row = (count: number): SignalTrendRow => ({ key: "2026-12-07", label: "Dec 7", count, score: 82, confidence: 85, toolReliability: 90, memoryRecall: 75, fileLocatability: 70 });

function tooltip(payload: Hover["payload"]) {
  hover.now = { active: true, payload };
  act(() => { renderer = create(<SignalTrendChartBody rows={[row(1)]} summary="Four metrics" />); });
  return textContent(renderer.root.findByType("aside"));
}
const point = (count: number) => [{ payload: row(count), dataKey: "confidence", name: "confidence", value: 85 }];

test("pointing at a period says how many reports it holds and its score", () => {
  expect(tooltip(point(1))).toContain("Dec 7 · 1 report · score 82");
  act(() => renderer.unmount());
  expect(tooltip(point(3))).toContain("Dec 7 · 3 reports · score 82");
});

test("pointing between measured periods shows nothing", () => {
  expect(tooltip([])).toBe("");
});

test("all four metrics are drawn, each joined across periods with no report", () => {
  tooltip([]);
  const lines = renderer.root.findAllByType("i").map((line) => [line.props["data-line"], line.props["data-joined"]]);
  expect(lines).toEqual([["confidence", true], ["toolReliability", true], ["memoryRecall", true], ["fileLocatability", true]]);
});
