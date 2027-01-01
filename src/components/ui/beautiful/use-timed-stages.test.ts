import { createElement } from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { useTimedStages } from "./use-timed-stages";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let renderer: ReactTestRenderer;
let stage = -1;

function Stages({ delays }: { delays: readonly number[] }) {
  stage = useTimedStages(delays);
  return null;
}

const show = (delays: readonly number[]) => act(() => { renderer = create(createElement(Stages, { delays })); });
const wait = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => {
  act(() => renderer.unmount());
  vi.useRealTimers();
});

test("each stage waits its own delay, then the last one stays", () => {
  show([100, 300]);
  expect(stage).toBe(0);
  wait(99);
  expect(stage).toBe(0);
  wait(1);
  expect(stage).toBe(1);
  wait(299);
  expect(stage).toBe(1);
  wait(1);
  expect(stage).toBe(2);
  expect(vi.getTimerCount()).toBe(0);
  wait(10_000);
  expect(stage).toBe(2);
});

test("no delays means nothing to wait for", () => {
  show([]);
  expect(stage).toBe(0);
  expect(vi.getTimerCount()).toBe(0);
});

test("leaving the page mid-way stops the clock", () => {
  show([100, 300]);
  wait(100);
  act(() => renderer.unmount());
  expect(vi.getTimerCount()).toBe(0);
});
