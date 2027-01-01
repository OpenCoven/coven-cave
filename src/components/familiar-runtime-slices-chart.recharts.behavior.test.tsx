import { cloneElement, type ComponentType, type ReactElement, type ReactNode } from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { FamiliarExecutionSlice } from "@/lib/familiar-execution-analytics";
import { buildSliceRows, type RuntimeSliceRow } from "@/lib/familiar-runtime-chart-data";
import { textContent } from "../../tests/fixtures/react-rendered-text.ts";
import RuntimeSlicesChartBody from "./familiar-runtime-slices-chart.recharts";

const plot = vi.hoisted(() => ({ rows: [] as { bar: number }[], pointedAt: undefined as unknown, active: false }));
vi.mock("recharts", () => ({
  ResponsiveContainer: ({ children }: { children: ReactNode }) => children,
  BarChart: ({ children }: { children: ReactNode }) => children,
  XAxis: () => null,
  YAxis: () => null,
  Legend: () => null,
  Bar: ({ shape: Shape }: { shape: ComponentType<{ payload: unknown; width: number }> }) =>
    plot.rows.map((row, index) => <Shape key={index} payload={row} width={row.bar} />),
  Rectangle: ({ fillOpacity }: { fillOpacity: number }) => <rect fillOpacity={fillOpacity} />,
  Tooltip: ({ content }: { content: ReactElement<{ active: boolean; payload: { payload: unknown }[] }> }) => (
    <div role="tooltip">{cloneElement(content, { active: plot.active, payload: [{ payload: plot.pointedAt }] })}</div>
  ),
  usePlotArea: () => ({ x: 0, y: 0, width: 220, height: 104 }),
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

const slice: FamiliarExecutionSlice = {
  key: "sonnet", attempts: 40, completed: 36, failed: 4, cancelled: 0, successRate: 0.9, medianDurationMs: 1500, toolCalls: 0, toolFailures: 0,
};
const [steady, thin, unsettled] = buildSliceRows([
  { ...slice, providers: ["anthropic"], rawIds: ["Sonnet", "sonnet"] },
  { ...slice, key: "a-very-long-model-name-from-somewhere", attempts: 2, successRate: 0.5 },
  { ...slice, key: "waiting", attempts: 1, successRate: null, medianDurationMs: undefined },
]);

function show(rows: RuntimeSliceRow[], pointedAt: RuntimeSliceRow | null = null) {
  // Recharts keeps handing over the last row after the pointer leaves.
  Object.assign(plot, { rows, pointedAt: pointedAt ?? rows[0], active: pointedAt !== null });
  act(() => { renderer = create(<RuntimeSlicesChartBody rows={rows} summary="Success by model" />); });
}
const tooltip = () => textContent(renderer.root.findByProps({ role: "tooltip" }));

test("a small sample is drawn lighter, and no settled run draws no bar", () => {
  show([steady, thin, unsettled]);
  const bars = renderer.root.findAllByType("rect").map((bar) => bar.props.fillOpacity);
  expect(bars).toHaveLength(2);
  expect(bars[1]).toBeLessThan(bars[0]);
});

test("a long name is cut before it reaches its rate, and the rate stays whole", () => {
  show([thin]);
  const [name, rate] = renderer.root.findAllByType("text").map((node) => textContent(node));
  expect(name).toBe("a-very-long-model-n…");
  expect(rate).toBe("50%");
  expect(tooltip()).toBe("");
});

test("pointing at a bar explains it, including how it was reported", () => {
  show([steady], steady);
  expect(tooltip()).toBe("sonnetSuccess90%Attempts40Median duration1.5 sProvideranthropicReported asSonnet, sonnet");
});

test("the explanation warns about a small sample and leaves out an unknown provider", () => {
  show([thin], thin);
  expect(tooltip()).toContain("Attempts2 (small sample)");
  expect(tooltip()).not.toContain("Provider");
});
