import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, expect, test } from "vitest";
import { textContent } from "../../../tests/fixtures/react-rendered-text.ts";
import { ChartRoomSchedule } from "./chart-room-schedule";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let renderer: ReactTestRenderer;
afterEach(() => act(() => renderer.unmount()));

type Dates = { startDate?: string | null; endDate?: string | null };
const show = (dates: Dates) => act(() => { renderer = create(<ChartRoomSchedule label="Task schedule" {...dates} />); });
const rows = () => renderer.root.findAllByType("dt").map((term, at) => [textContent(term), textContent(renderer.root.findAllByType("dd")[at])]);

test("a step with no dates shows no schedule", () => {
  show({});
  expect(renderer.toJSON()).toBeNull();
  act(() => renderer.update(<ChartRoomSchedule label="Task schedule" startDate={null} endDate="" />));
  expect(renderer.toJSON()).toBeNull();
});

test.each<[string, Dates, string[][]]>([
  ["only a start", { startDate: "2026-12-01", endDate: null }, [["Opens", "2026-12-01"]]],
  ["only an end", { endDate: "2026-12-09" }, [["Closes", "2026-12-09"]]],
  ["both", { startDate: "2026-12-01", endDate: "2026-12-09" }, [["Opens", "2026-12-01"], ["Closes", "2026-12-09"]]],
])("a step with %s shows just that, under the schedule's name", (_name, dates, expected) => {
  show(dates);
  expect(rows()).toEqual(expected);
  expect(renderer.root.findByType("dl").props["aria-label"]).toBe("Task schedule");
});
