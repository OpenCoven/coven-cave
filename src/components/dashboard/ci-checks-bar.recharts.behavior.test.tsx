import { cloneElement, type ReactElement, type ReactNode } from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { CiCheckCounts } from "@/lib/bento-dashboard";
import { textContent } from "../../../tests/fixtures/react-rendered-text.ts";
import CiChecksBarBody from "./ci-checks-bar.recharts";

type Row = Record<string, number>;
const plot = vi.hoisted(() => ({ row: {} as Record<string, number>, domain: [] as number[] }));
vi.mock("recharts", () => ({
  ResponsiveContainer: ({ children }: { children: ReactNode }) => children,
  BarChart: ({ children, data, role, "aria-label": label }: { children: ReactNode; data: Row[]; role: string; "aria-label": string }) => {
    plot.row = data[0];
    return <div role={role} aria-label={label}>{children}</div>;
  },
  XAxis: ({ domain }: { domain: number[] }) => { plot.domain = domain; return null; },
  YAxis: () => null, CartesianGrid: () => null, Legend: () => null,
  Bar: ({ dataKey, shape, fill }: { dataKey: string; shape: ReactElement<Partial<Record<"x" | "y" | "width" | "height", number>> & { fill?: string }>; fill: string }) => (
    <g id={dataKey}>{cloneElement(shape, { x: 10, y: 0, height: 8, width: plot.row[dataKey], fill })}</g>
  ),
  Tooltip: ({ content }: { content: ReactElement<{ active: boolean; payload: unknown[] }> }) => (
    <div role="tooltip">{cloneElement(content, { active: true, payload: Object.entries(plot.row).slice(1).map(([dataKey, value]) => ({ dataKey, name: dataKey, value, payload: plot.row })) })}</div>
  ),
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

function show(passing: number, pending: number, failing: number) {
  const counts: CiCheckCounts = { passing, pending, failing, reported: passing + pending + failing, unreported: 0 };
  act(() => { renderer = create(<CiChecksBarBody counts={counts} summary="Checks on pull requests" />); });
}
const drawn = (part: string) => renderer.root.findByProps({ id: part }).findAllByType("rect").map(({ props }) => ({ x: props.x, width: props.width }));

test("parts are parted by a gap, a sliver keeps its full width, and none draws nothing", () => {
  show(300, 0, 1);
  expect(drawn("ciPassing")).toEqual([{ x: 11, width: 298 }]);
  expect(drawn("ciPending")).toEqual([]);
  expect(drawn("ciFailing")).toEqual([{ x: 10, width: 1 }]);
  expect(plot.domain).toEqual([0, 301]);
});

test("the strip is described in words, and pointing at it names each count", () => {
  show(4, 2, 1);
  expect(renderer.root.find((node) => node.type === "div" && node.props.role === "img").props["aria-label"]).toBe("Checks on pull requests");
  expect(textContent(renderer.root.findByProps({ role: "tooltip" }))).toBe("Passing4Pending2Failing1");
});

test("with no checks at all the scale still has a length", () => {
  show(0, 0, 0);
  expect(plot.domain).toEqual([0, 1]);
});
