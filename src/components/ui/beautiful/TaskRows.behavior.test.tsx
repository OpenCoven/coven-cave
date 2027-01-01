import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { textContent } from "../../../../tests/fixtures/react-rendered-text.ts";
import { TaskRows } from "./TaskRows";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let renderer: ReactTestRenderer;
beforeEach(() => {
  vi.useFakeTimers();
  act(() => { renderer = create(<TaskRows />); });
});
afterEach(() => {
  act(() => renderer.unmount());
  vi.useRealTimers();
});

const row = (label: string) => renderer.root.find((node) => node.type === "button" && textContent(node).includes(label));
const isOpen = (label: string) => row(label).props["aria-expanded"];
const press = (label: string) => act(() => row(label).props.onClick());
const wait = (ms: number) => { for (let left = ms; left > 0; left -= 100) act(() => { vi.advanceTimersByTime(100); }); };

test("the drafts task fails, is retried and ends completed", () => {
  expect(textContent(row("Draft supplier emails"))).not.toMatch(/Failed|Completed/);
  wait(3900);
  expect(textContent(row("Draft supplier emails"))).toContain("Failed");
  wait(1400);
  expect(textContent(row("Draft supplier emails"))).toContain("Completed");
  wait(2400);
  expect(vi.getTimerCount()).toBe(0);
});

test("the running task opens its steps and folds them again by itself", () => {
  expect(isOpen("Build reorder task list")).toBe(false);
  wait(1500);
  expect(isOpen("Build reorder task list")).toBe(true);
  wait(2400);
  expect(isOpen("Build reorder task list")).toBe(false);
});

test("a row the person opened or closed stays that way", () => {
  press("Verified vendor records");
  expect(isOpen("Verified vendor records")).toBe(true);
  wait(1500);
  press("Build reorder task list");
  expect(isOpen("Build reorder task list")).toBe(false);
  press("Build reorder task list");
  wait(6200);
  expect(isOpen("Build reorder task list")).toBe(true);
  expect(isOpen("Verified vendor records")).toBe(true);
  expect(isOpen("Draft supplier emails")).toBe(false);
});
