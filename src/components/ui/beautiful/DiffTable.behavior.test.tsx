import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { textContent } from "../../../../tests/fixtures/react-rendered-text.ts";
import { DiffTable } from "./DiffTable";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let renderer: ReactTestRenderer;
beforeEach(() => {
  vi.useFakeTimers();
  act(() => { renderer = create(<DiffTable />); });
});
afterEach(() => {
  act(() => renderer.unmount());
  vi.useRealTimers();
});

const wait = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });
const struck = () => renderer.root.findAllByType("td").filter((cell) => cell.props.style?.textDecorationLine === "line-through").map((cell) => textContent(cell));
const added = () => renderer.root.findAllByType("div").filter((node) => node.props.style?.gridTemplateRows).map((node) => node.props.style.opacity);

test("the table starts as it was, marks what goes, then shows what comes", () => {
  expect([struck(), added()]).toEqual([[], [0]]);
  wait(800);
  wait(999);
  expect([struck(), added()]).toEqual([[], [0]]);
  wait(1);
  expect([struck(), added()]).toEqual([["aurora-scoops", "kumo-creamery"], [0]]);
  wait(1000);
  expect([struck(), added()]).toEqual([["aurora-scoops", "kumo-creamery"], [1]]);
});

test("the finished change stays on screen and nothing keeps ticking", () => {
  for (const ms of [800, 1000, 1000]) wait(ms);
  expect(vi.getTimerCount()).toBe(0);
  wait(60_000);
  expect([struck(), added()]).toEqual([["aurora-scoops", "kumo-creamery"], [1]]);
});
