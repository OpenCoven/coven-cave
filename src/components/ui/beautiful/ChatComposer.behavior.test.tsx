import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { textContent } from "../../../../tests/fixtures/react-rendered-text.ts";
import { ChatComposer } from "./ChatComposer";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let renderer: ReactTestRenderer;
beforeEach(() => {
  vi.useFakeTimers();
  act(() => { renderer = create(<ChatComposer />); });
});
afterEach(() => {
  act(() => renderer.unmount());
  vi.useRealTimers();
});

const shown = () => textContent(renderer.toJSON());
const field = () => renderer.root.findByType("input").props;
const send = () => renderer.root.findByProps({ "aria-label": "Send" }).props;
const type = (value: string) => act(() => field().onChange({ target: { value } }));
const wait = (ms: number) => act(() => vi.advanceTimersByTime(ms));

test("a sent message replaces the old one, and the replies come back one after the other", () => {
  type("  Compare lemon  ");
  act(() => field().onKeyDown({ key: "Enter" }));
  expect(shown()).toContain("Compare lemon");
  expect(shown()).not.toMatch(/last summer|Sales History/);
  expect(field().value).toBe("");

  wait(500);
  expect(shown()).toContain("Sales History");
  expect(shown()).not.toContain("Trend Detection");
  wait(1400);
  expect(shown()).toContain("Trend Detection");
});

test("sending again while the replies arrive starts them over", () => {
  type("First");
  act(() => send().onClick());
  wait(500);
  expect(shown()).toContain("Sales History");
  type("Second");
  act(() => send().onClick());
  expect(shown()).toContain("Second");
  expect(shown()).not.toContain("Sales History");
  wait(499);
  expect(shown()).not.toContain("Sales History");
  wait(1);
  expect(shown()).toContain("Sales History");
  wait(900);
  expect(shown()).not.toContain("Trend Detection");
});

test("blank text cannot be sent", () => {
  type("   ");
  expect(send().disabled).toBe(true);
  act(() => field().onKeyDown({ key: "Enter" }));
  expect(shown()).toContain("Compare mint chip to last summer");
  expect(field().value).toBe("   ");
});
