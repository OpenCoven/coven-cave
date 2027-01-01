import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, expect, test, vi } from "vitest";
import type { PreparedTaskHandoff } from "@/lib/cave-board-types";
import { textContent } from "../../../tests/fixtures/react-rendered-text.ts";
import { ChartRoomHandoffReference } from "./chart-room-handoff-reference";

vi.mock("@/lib/icon", () => ({ Icon: () => null }));
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let renderer: ReactTestRenderer;
afterEach(() => act(() => renderer.unmount()));

const handoff: PreparedTaskHandoff = {
  id: "handoff-7",
  marker: "receipt-abc",
  state: "prepared",
  sender: "nova",
  recipient: "echo",
  instruction: "Finish the chart",
  preparedAt: "2026-12-07T15:00:00.000Z",
};

function facts(shown: PreparedTaskHandoff) {
  act(() => { renderer = create(<ChartRoomHandoffReference handoff={shown} taskId="card-3" />); });
  const values = renderer.root.findAllByType("dd");
  return Object.fromEntries(renderer.root.findAllByType("dt").map((term, index) => [textContent(term), textContent(values[index])]));
}

test("the task and the handoff are named by their own ids", () => {
  expect(facts(handoff)).toMatchObject({ "Task ID": "card-3", "Handoff ID": "handoff-7", "Receipt marker": "receipt-abc" });
  expect(renderer.root.findByType("time").props.dateTime).toBe(handoff.preparedAt);
});

test("a handoff with no receipt marker says so", () => {
  expect(facts({ ...handoff, marker: undefined })["Receipt marker"]).toBe("No marker recorded");
});

test("the reference stays folded until it is asked for", () => {
  facts(handoff);
  const trigger = renderer.root.findByType("button");
  expect(trigger.props["aria-expanded"]).toBe(false);
  act(() => trigger.props.onClick({ defaultPrevented: false }));
  expect(renderer.root.findByType("button").props["aria-expanded"]).toBe(true);
});
