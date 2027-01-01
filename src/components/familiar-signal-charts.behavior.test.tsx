import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, expect, test, vi } from "vitest";
import { deriveSignalTrends, type ThreadMetricSnapshot, type TrendGranularity } from "@/lib/signal-trends";
import { textContent } from "../../tests/fixtures/react-rendered-text.ts";
import { ContextPressureChart, MetricRadarChart, SignalTrendChart } from "./familiar-signal-charts";

vi.mock("@/lib/icon", () => ({ Icon: () => null }));
vi.mock("next/dynamic", () => ({
  default: () => ({ summary, rows }: { summary: string; rows?: unknown[] }) => <div role="img" aria-label={summary} data-rows={rows} />,
}));
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const NOW = Date.parse("2026-05-08T12:00:00.000Z");
const report = (day: string, confidence: number): ThreadMetricSnapshot => ({
  id: `${day}-${confidence}`, sessionId: "chat-1", reportedAt: `2026-05-${day}T09:00:00.000Z`, confidence, toolReliability: 80, memoryRecall: 60, fileLocatability: 40, contextPressure: "adequate",
});
const trends = (reports: ThreadMetricSnapshot[], unit: TrendGranularity = "day") => deriveSignalTrends(reports, NOW, unit);

let renderer: ReactTestRenderer;
afterEach(() => act(() => renderer.unmount()));
const show = (chart: React.ReactElement) => act(() => { renderer = create(chart); });
const shown = () => textContent(renderer.toJSON());
const plot = () => renderer.root.findByProps({ role: "img" }).props;

test("a trend needs reports in two periods before it is drawn", () => {
  show(<SignalTrendChart trends={trends([report("08", 90), report("08", 70)])} />);
  expect(renderer.toJSON()).toBeNull();
});

test("the table lists only the days with reports, with their averages in the heading's order", () => {
  show(<SignalTrendChart trends={trends([report("05", 50), report("08", 90), report("08", 70)])} />);
  act(() => {
    for (const toggle of renderer.root.findAll((node) => node.props["aria-expanded"] === false && node.type === "button")) toggle.props.onClick({ defaultPrevented: false });
  });
  const cells = (row: ReturnType<ReactTestRenderer["root"]["findByType"]>) => row.children.map(textContent);
  expect(cells(renderer.root.findByType("thead").findByType("tr")).slice(0, 3)).toEqual(["Day (UTC)", "Reports", "Avg confidence"]);
  const rows = renderer.root.findByType("tbody").findAllByType("tr").map(cells);
  expect(rows.map((row) => row.slice(0, 6))).toEqual([["May 5", "1", "50", "80", "60", "40"], ["May 8", "2", "80", "80", "60", "40"]]);
  expect(plot()["data-rows"].length).toBeGreaterThan(2);
});

test("weekly numbers are named as weeks", () => {
  show(<SignalTrendChart trends={trends([report("01", 50), report("08", 90)], "week")} />);
  expect(shown()).toContain("Each metric per week");
  expect(renderer.root.findByProps({ role: "region" }).props["aria-label"]).toBe("Thread metrics per week, as a table");
});

test("the radar compares with the last period that had reports, or says there is none yet", () => {
  show(<MetricRadarChart trends={trends([])} />);
  expect(renderer.toJSON()).toBeNull();
  act(() => renderer.update(<MetricRadarChart trends={trends([report("08", 90)])} />));
  expect(shown()).toContain("An earlier one appears here once it has reports.");
  act(() => renderer.update(<MetricRadarChart trends={trends([report("05", 50), report("08", 90)])} />));
  expect(shown()).toBe("Latest day with reports against the one before it");
  expect(plot()["aria-label"]).toContain("for May 8 against May 5: ");
  expect(plot()["aria-label"]).toContain("90, was 50");
});

test("context pressure says how many reports read each way", () => {
  show(<ContextPressureChart counts={{ adequate: 3, tight: 1, excess: 0, critical: 1 }} />);
  expect(plot()["aria-label"]).toBe("Bar chart of context pressure across 5 thread reports: adequate 3, tight 1, excess 0, critical 1.");
});
