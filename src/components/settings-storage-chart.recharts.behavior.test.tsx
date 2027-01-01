import { cloneElement, type ReactElement, type ReactNode } from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { storageChartRows, type StorageChartRow } from "@/lib/settings-storage-chart";
import { textContent } from "../../tests/fixtures/react-rendered-text.ts";
import StorageChartBody from "./settings-storage-chart.recharts";

const pointer = vi.hoisted(() => ({ row: undefined as unknown, active: false }));
vi.mock("recharts", () => ({
  ResponsiveContainer: ({ children }: { children: ReactNode }) => children,
  BarChart: ({ children, role, "aria-label": label }: { children: ReactNode; role: string; "aria-label": string }) => (
    <div role={role} aria-label={label}>{children}</div>
  ),
  XAxis: ({ domain }: { domain: [number, number] }) => <i data-scale={domain[1]} />,
  YAxis: () => null,
  Bar: () => null,
  Legend: () => null,
  Tooltip: ({ content }: { content: ReactElement<{ active: boolean; payload: { payload: unknown }[] }> }) => (
    <div role="tooltip">{cloneElement(content, { active: pointer.active, payload: [{ payload: pointer.row }] })}</div>
  ),
  usePlotArea: () => ({ x: 0, y: 0, width: 320, height: 80 }),
}));

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let renderer: ReactTestRenderer;
beforeEach(() => {
  vi.stubGlobal("document", { documentElement: {} });
  vi.stubGlobal("getComputedStyle", () => ({ getPropertyValue: () => "" }));
});
afterEach(() => {
  act(() => renderer.unmount());
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const area = { relPath: "", sharePct: 0, files: 1, lastModifiedMs: null, truncated: false, href: null, actionLabel: null };
const rows = storageChartRows([
  { ...area, id: "memory", label: "Memory", bytes: 2048 },
  { ...area, id: "chats", label: "Chats", bytes: 4096, files: 5000, truncated: true, lastModifiedMs: Date.UTC(2026, 0, 1, 10) },
]);

function show(shown: StorageChartRow[], pointedAt: StorageChartRow | null = null) {
  // Recharts keeps handing over the last row after the pointer leaves.
  Object.assign(pointer, { row: pointedAt ?? shown[0], active: pointedAt !== null });
  act(() => { renderer = create(<StorageChartBody rows={shown} summary="Storage by area" />); });
}
const tooltip = () => textContent(renderer.root.findByProps({ role: "tooltip" }));

test("every area's name and size are drawn on their own line, measured against the largest", () => {
  show(rows);
  const text = renderer.root.findAllByType("text");
  expect(text.map((node) => textContent(node))).toEqual(["Chats", "at least 4.0 KB", "Memory", "2.0 KB"]);
  expect(text[0].props.y).toBe(text[1].props.y);
  expect(text[2].props.y - text[0].props.y).toBe(40);
  expect(renderer.root.findByType("i").props["data-scale"]).toBe(4096);
  expect(tooltip()).toBe("");
});

test("pointing at an area gives its size, files and last change", () => {
  vi.useFakeTimers({ now: Date.UTC(2026, 0, 1, 12), toFake: ["Date"] });
  show(rows, rows[0]);
  expect(tooltip()).toBe("ChatsSizeat least 4.0 KBFilesat least 5,000 filesLast changed2h ago");
});

test("an area never written to says Never, not a date from 1970", () => {
  show(rows, rows[1]);
  expect(tooltip()).toContain("Last changedNever");
});

test("empty areas, or none at all, still give the chart a real scale", () => {
  show([{ ...rows[1], bytes: 0 }]);
  expect(renderer.root.findByType("i").props["data-scale"]).toBe(1);
  act(() => renderer.update(<StorageChartBody rows={[]} summary="Nothing stored" />));
  expect(renderer.root.findAllByType("text")).toEqual([]);
});
