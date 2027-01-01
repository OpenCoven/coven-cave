import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, expect, test, vi } from "vitest";
import type { FamiliarExecutionSlice } from "@/lib/familiar-execution-analytics";
import { textContent } from "../../tests/fixtures/react-rendered-text.ts";
import { RunsPerDayChart, RuntimeSlicesChart } from "./familiar-runtime-charts";

vi.mock("next/dynamic", () => ({
  default: () => ({ showRate }: { showRate?: boolean }) => <div role="img" data-rate={showRate} />,
}));

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let renderer: ReactTestRenderer;
afterEach(() => act(() => renderer.unmount()));

const shown = () => textContent(renderer.toJSON());
const plots = () => renderer.root.findAllByProps({ role: "img" });
const tableRows = () =>
  renderer.root.findByType("tbody").findAllByType("tr").map((row) => row.children.map((cell) => textContent(cell)));

test("a window with no daily numbers offers the one that has them", () => {
  const onShowDaily = vi.fn();
  act(() => { renderer = create(<RunsPerDayChart days={undefined} windowTitle="Last 8 weeks" onShowDaily={onShowDaily} />); });
  expect(shown()).toContain("Last 8 weeks is not split by day.");
  act(() => renderer.root.findByType("button").props.onClick());
  expect(onShowDaily).toHaveBeenCalledOnce();
});

test("days without a run say so instead of an empty plot", () => {
  const days = [{ date: "2026-12-07", completed: 0, failed: 0, cancelled: 0 }];
  act(() => { renderer = create(<RunsPerDayChart days={days} windowTitle="Last 7 days" />); });
  expect(shown()).toContain("No runs on these days");
  expect(plots()).toHaveLength(0);
});

test("a day of only cancelled runs has no success rate, which is not 0%", () => {
  const cancelled = { date: "2026-12-07", completed: 0, failed: 0, cancelled: 2 };
  act(() => { renderer = create(<RunsPerDayChart days={[cancelled]} windowTitle="Last 7 days" />); });
  expect(tableRows()).toEqual([["Dec 7", "0", "0", "2", "No settled run"]]);
  expect(plots()[0].props["data-rate"]).toBe(false);

  const failed = { date: "2026-12-08", completed: 0, failed: 1, cancelled: 0 };
  act(() => renderer.update(<RunsPerDayChart days={[cancelled, failed]} windowTitle="Last 7 days" />));
  expect(tableRows()[1]).toEqual(["Dec 8", "0", "1", "0", "0%"]);
  expect(plots()[0].props["data-rate"]).toBe(true);
});

test("each model is a sentence and a table row, and no models means no section", () => {
  const slice: FamiliarExecutionSlice = {
    key: "sonnet", attempts: 2, completed: 1, failed: 1, cancelled: 0, successRate: 0.5, toolCalls: 0, toolFailures: 0,
  };
  act(() => { renderer = create(<RuntimeSlicesChart label="Models" subject="model" slices={[slice]} />); });
  expect(textContent(renderer.root.findByType("li"))).toBe("sonnet: 2 attempts, 50% success, median duration Unreported, small sample");
  expect(tableRows()).toEqual([["sonnet", "50%", "2 (small sample)", "Unreported", "Unreported", "sonnet"]]);
  act(() => renderer.update(<RuntimeSlicesChart label="Models" subject="model" slices={[]} />));
  expect(renderer.toJSON()).toBeNull();
});
