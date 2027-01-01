import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, expect, test, vi } from "vitest";
import type { PulsePoint, PulseSeries } from "@/lib/session-pulse-series";
import { textContent } from "../../tests/fixtures/react-rendered-text.ts";
import { PulseChart } from "./familiar-pulse-chart";

type PlotProps = { points: PulsePoint[]; summary: string; onSelect?: (point: PulsePoint) => void };

vi.mock("next/dynamic", () => ({
  default: () => ({ points, summary, onSelect }: PlotProps) => (
    <div role="img" aria-label={summary}>
      {points.map((point) => <button key={point.key} disabled={!onSelect} onClick={() => onSelect?.(point)}>{point.label}</button>)}
    </div>
  ),
}));

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let renderer: ReactTestRenderer;
afterEach(() => act(() => renderer.unmount()));

const day = { key: "2026-12-07", label: "Dec 7", count: 3 };
const days: PulseSeries = { unit: "day", span: "last 1 day", total: 3, points: [{ key: day.key, label: day.label, count: 3, day }] };
const weeks: PulseSeries = { unit: "week", span: "last 1 week", total: 3, points: [{ key: "2026-12-07", label: "Dec 7 – Dec 13", count: 3, day: null }] };

function show(series: PulseSeries, onSelectDay?: (picked: { key: string }) => void) {
  act(() => { renderer = create(<PulseChart series={series} onSelectDay={onSelectDay} />); });
}

test("a quiet window says so and what to do next", () => {
  show({ ...days, total: 0, points: [] });
  expect(textContent(renderer.toJSON())).toBe("No sessions in the last 1 day. Start a chat with this familiar and it appears here.");
});

test("pressing a day filters to that day", () => {
  const picked = vi.fn();
  show(days, picked);
  expect(renderer.root.findByProps({ role: "img" }).props["aria-label"]).toContain("Press Enter on a day");
  act(() => renderer.root.findByType("button").props.onClick());
  expect(picked).toHaveBeenCalledExactlyOnceWith(day);
});

test("a week cannot be picked, and the chart does not promise it can", () => {
  show(weeks, vi.fn());
  expect(renderer.root.findByType("button").props.disabled).toBe(true);
  expect(renderer.root.findByProps({ role: "img" }).props["aria-label"]).not.toContain("Press Enter");
});
