import { cloneElement, type ReactElement, type ReactNode } from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { MetricRadar } from "@/lib/familiar-signal-chart-data";
import { textContent } from "../../tests/fixtures/react-rendered-text.ts";
import MetricRadarChartBody from "./familiar-metric-radar-chart.recharts";

type Tick = { x: number; y: number; textAnchor: string; payload: { value: string } };
const axis = vi.hoisted((): { tick: Tick } => ({ tick: { x: 0, y: 0, textAnchor: "middle", payload: { value: "" } } }));
vi.mock("recharts", () => ({
  ResponsiveContainer: ({ children }: { children: ReactNode }) => children,
  RadarChart: ({ children }: { children: ReactNode }) => <figure>{children}</figure>,
  Radar: ({ dataKey, strokeDasharray }: { dataKey: string; strokeDasharray?: string }) => <i data-shape={dataKey} data-dashed={Boolean(strokeDasharray)} />,
  PolarRadiusAxis: ({ domain }: { domain: number[] }) => <b data-domain={domain} />,
  PolarAngleAxis: ({ tick }: { tick: ReactElement<Tick> }) => cloneElement(tick, axis.tick),
  PolarGrid: () => null, Tooltip: () => null, Legend: () => null,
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

const radar: MetricRadar = {
  rows: [{ key: "confidence", metric: "Confidence", latest: 85, previous: 70 }],
  latestLabel: "Dec 9", previousLabel: "Dec 7", unit: "day",
};
function show(over: Partial<MetricRadar> = {}, tick: Partial<Tick> = {}) {
  axis.tick = { x: 90, y: 10, textAnchor: "middle", payload: { value: "Confidence" }, ...tick };
  act(() => { renderer = create(<MetricRadarChartBody radar={{ ...radar, ...over }} summary="Four metrics" />); });
}
const shapes = () => renderer.root.findAllByType("i").map((shape) => [shape.props["data-shape"], shape.props["data-dashed"]]);
const key = () => renderer.root.findAllByProps({ role: "listitem" }).map((item) => textContent(item));
const label = () => ({
  lines: renderer.root.findAllByType("tspan").map((line) => textContent(line)),
  y: renderer.root.findByType("text").props.y,
});

test("the earlier period is a dashed shape under the latest, and the key dates both", () => {
  show();
  expect(shapes()).toEqual([["previous", true], ["latest", false]]);
  expect(key()).toEqual(["Latest: Dec 9", "Before: Dec 7"]);
  expect(renderer.root.findByType("b").props["data-domain"]).toEqual([0, 100]);
});

test("with no earlier period, nothing is drawn or named for it", () => {
  show({ previousLabel: null });
  expect(shapes()).toEqual([["latest", false]]);
  expect(key()).toEqual(["Latest: Dec 9"]);
});

test.each([
  ["Memory recall", ["Memory", "recall"]],
  ["File-finding", ["File-", "finding"]],
  ["Confidence", ["Confidence"]],
])("the name %s breaks where it can", (value, lines) => {
  show({}, { payload: { value } });
  expect(label().lines).toEqual(lines);
});

test("two-line names grow away from the plot at the top and bottom, and centre at the sides", () => {
  const at = (tick: Partial<Tick>) => {
    show({}, { payload: { value: "Memory recall" }, ...tick });
    const { y } = label();
    act(() => renderer.unmount());
    return y;
  };
  expect(at({ y: 20 })).toBe(8);
  expect(at({ y: 160 })).toBe(170);
  expect(at({ y: 20, textAnchor: "start" })).toBe(18);
  show();
});
