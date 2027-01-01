import { cloneElement, type ComponentType, type ReactElement, type ReactNode } from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { buildRunDayRows, type RunDayRow } from "@/lib/familiar-runtime-chart-data";
import { textContent } from "../../tests/fixtures/react-rendered-text.ts";
import RunsPerDayChartBody from "./familiar-runs-per-day-chart.recharts";

type Part = "completed" | "failed" | "cancelled";
type Content = ReactElement<{ active: boolean; payload: { payload: unknown; dataKey: string; name: string; value: unknown }[] }>;
const plot = vi.hoisted(() => ({ rows: [] as unknown[], pointed: [] as { payload: unknown; dataKey: string; name: string; value: unknown }[] }));
vi.mock("recharts", () => {
  const Chart = ({ children, role, "aria-label": label }: { children: ReactNode; role: string; "aria-label": string }) => (
    <div role={role} aria-label={label}>{children}</div>
  );
  return {
    ResponsiveContainer: ({ children }: { children: ReactNode }) => children,
    BarChart: Chart, ComposedChart: Chart,
    XAxis: () => null, YAxis: () => null, CartesianGrid: () => null, Legend: () => null, Line: () => null,
    Bar: ({ dataKey, shape: Shape }: { dataKey: Part; shape: ComponentType<Record<string, unknown>> }) => (
      <g id={dataKey}>{(plot.rows as RunDayRow[]).map((row) => <Shape key={row.date} payload={row} x={0} y={0} width={24} height={row[dataKey] * 10} />)}</g>
    ),
    Rectangle: ({ y, height, radius }: { y: number; height: number; radius: unknown }) => <rect data-drawn y={y} height={height} data-rounded={Array.isArray(radius)} />,
    Tooltip: ({ content }: { content: Content }) => (
      <div role="tooltip">{cloneElement(content, { active: plot.pointed.length > 0, payload: plot.pointed })}</div>
    ),
  };
});

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let renderer: ReactTestRenderer;
beforeEach(() => {
  vi.stubGlobal("document", { documentElement: {} });
  vi.stubGlobal("getComputedStyle", () => ({ getPropertyValue: () => "" }));
  plot.pointed = [];
});
afterEach(() => {
  act(() => renderer.unmount());
  vi.unstubAllGlobals();
});

const [mixed, cancelledOnly] = buildRunDayRows([
  { date: "2026-12-07", completed: 3, failed: 1, cancelled: 0 },
  { date: "2026-12-08", completed: 0, failed: 0, cancelled: 1 },
]);
function show(rows: RunDayRow[], showRate = true) {
  plot.rows = rows;
  act(() => { renderer = create(<RunsPerDayChartBody rows={rows} runsSummary="Runs by day" rateSummary="Rate by day" showRate={showRate} />); });
}
const drawn = (part: Part) => renderer.root.findByProps({ id: part }).findAllByProps({ "data-drawn": true })
  .map(({ props }) => ({ y: props.y, height: props.height, rounded: props["data-rounded"] }));
const tooltips = () => renderer.root.findAllByProps({ role: "tooltip" }).map((node) => textContent(node));

test("only the top part of a day is rounded, parts below leave a gap, and nothing is drawn for none", () => {
  show([mixed]);
  expect(drawn("completed")).toEqual([{ y: 2, height: 28, rounded: false }]);
  expect(drawn("failed")).toEqual([{ y: 0, height: 10, rounded: true }]);
  expect(drawn("cancelled")).toEqual([]);
});

test("pointing at a day gives its runs and its success rate", () => {
  plot.pointed = [{ payload: mixed, dataKey: "successRate", name: "successRate", value: 75 }];
  show([mixed]);
  const [runs, rate] = tooltips();
  expect(runs).toContain("Dec 7 · 4 runs · 75% success");
  expect(rate).toBe("Dec 7Success rate75%");
});

test("a day of only cancelled runs says it has no rate, not 0%", () => {
  plot.pointed = [{ payload: cancelledOnly, dataKey: "cancelled", name: "cancelled", value: 1 }];
  show([cancelledOnly]);
  expect(tooltips()[0]).toContain("Dec 8 · 1 run · no settled run");
});

test("each plot is described, and without any rate a sentence takes that plot's place", () => {
  const plots = () => renderer.root.findAll((node) => node.type === "div" && node.props.role === "img").map((node) => node.props["aria-label"]);
  show([mixed]);
  expect(plots()).toEqual(["Runs by day", "Rate by day"]);
  act(() => renderer.update(<RunsPerDayChartBody rows={[cancelledOnly]} runsSummary="Runs by day" rateSummary="Rate by day" showRate={false} />));
  expect(plots()).toEqual(["Runs by day"]);
  expect(textContent(renderer.toJSON())).toContain("there is no success rate to plot");
});
