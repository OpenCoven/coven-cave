import { cloneElement, type ComponentType, type ReactElement, type ReactNode } from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { buildPressureRows, type PressureRow } from "@/lib/familiar-signal-chart-data";
import { textContent } from "../../tests/fixtures/react-rendered-text.ts";
import ContextPressureChartBody from "./familiar-context-pressure-chart.recharts";

type Hover = { active?: boolean; payload?: { payload?: PressureRow }[] };
const plot = vi.hoisted((): { rows: PressureRow[]; hover: Hover } => ({ rows: [], hover: {} }));
vi.mock("recharts", () => ({
  ResponsiveContainer: ({ children }: { children: ReactNode }) => children,
  BarChart: ({ children, "aria-label": label }: { children: ReactNode; "aria-label": string }) => <figure aria-label={label}>{children}</figure>,
  XAxis: ({ domain }: { domain: number[] }) => <i data-domain={domain} />,
  YAxis: () => null,
  Legend: () => null,
  Bar: ({ shape: Shape }: { shape: ComponentType<{ payload: PressureRow; width: number }> }) =>
    plot.rows.map((row) => <Shape key={row.key} payload={row} width={row.count * 10} />),
  Rectangle: ({ fill }: { fill: string }) => <rect fill={fill} />,
  Tooltip: ({ content }: { content: ReactElement<Hover> }) => <aside>{cloneElement(content, plot.hover)}</aside>,
  usePlotArea: () => ({ x: 80, y: 0, width: 200, height: 88 }),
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

function show(rows: PressureRow[], hover: Hover = {}) {
  Object.assign(plot, { rows, hover });
  act(() => { renderer = create(<ContextPressureChartBody rows={rows} summary="Pressure across 4 reports" />); });
}
const scale = () => renderer.root.findByType("i").props["data-domain"];
const rows = buildPressureRows({ adequate: 3, tight: 0, excess: 0, critical: 1 });

test("every reading has its count beside it, and bars are measured against all the reports", () => {
  show(rows);
  const counts = renderer.root.findAllByType("text");
  expect(counts.map((node) => textContent(node))).toEqual(["3", "0", "0", "1"]);
  expect(counts.map((node) => node.props.y)).toEqual([11, 33, 55, 77]);
  expect(scale()).toEqual([0, 4]);
  expect(renderer.root.findAllByProps({ "aria-label": "Pressure across 4 reports" }).length).toBeGreaterThan(0);
});

test("a reading nobody reported draws no bar, and each bar has its own reading's colour", () => {
  show(rows);
  const fills = renderer.root.findAllByType("rect").map((bar) => bar.props.fill);
  expect(fills).toHaveLength(2);
  expect(fills[0]).toContain("adequate");
  expect(fills[1]).toContain("critical");
});

test("a window with no reports keeps a usable scale", () => {
  show(buildPressureRows({ adequate: 0, tight: 0, excess: 0, critical: 0 }));
  expect(scale()).toEqual([0, 1]);
});

test("pointing at a bar explains it, and leaving clears the explanation", () => {
  const payload = [{ payload: rows[0] }];
  show(rows, { active: true, payload });
  expect(textContent(renderer.root.findByType("aside"))).toBe(`AdequateReports3 (75%)${rows[0].meaning}`);
  act(() => renderer.unmount());
  show(rows, { active: false, payload });
  expect(textContent(renderer.root.findByType("aside"))).toBe("");
});
