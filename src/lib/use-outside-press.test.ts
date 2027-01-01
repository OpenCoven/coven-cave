import { createElement } from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { useOutsidePress } from "./use-outside-press.ts";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

type Options = Parameters<typeof useOutsidePress>[2];

let renderer: ReactTestRenderer | null = null;
let closed = 0;
const close = () => { closed += 1; };
const inside = { nodeName: "BUTTON" };
const outside = { nodeName: "MAIN" };
const menu = { current: { contains: (node: unknown) => node === inside } as HTMLElement };
const gone = { current: null };

function Menu({ panel = menu, options }: { panel?: { current: HTMLElement | null }; options?: Options }) {
  useOutsidePress(panel, close, options);
  return null;
}

const render = (props: Parameters<typeof Menu>[0] = {}) => act(() => { renderer = create(createElement(Menu, props)); });

function press(on: unknown, type = "mousedown", scope: EventTarget = window) {
  const event = new Event(type);
  Object.defineProperty(event, "target", { value: on });
  scope.dispatchEvent(event);
}

beforeEach(() => {
  vi.useFakeTimers();
  closed = 0;
  vi.stubGlobal("window", Object.assign(new EventTarget(), { setTimeout, clearTimeout }));
  vi.stubGlobal("document", new EventTarget());
});

afterEach(() => {
  act(() => renderer?.unmount());
  renderer = null;
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test("a press outside closes the menu and a press inside does not", () => {
  render();
  press(inside);
  expect(closed).toBe(0);
  press(outside);
  expect(closed).toBe(1);
});

test("the press that opened a delayed menu cannot close it", () => {
  render({ options: { delayMs: 50 } });
  press(outside);
  expect(closed).toBe(0);
  vi.advanceTimersByTime(50);
  press(outside);
  expect(closed).toBe(1);
});

test("a menu closed or switched off ignores presses, even one closed during its delay", () => {
  render({ options: { enabled: false } });
  press(outside);
  act(() => renderer?.update(createElement(Menu, {})));
  act(() => renderer?.unmount());
  press(outside);
  render({ options: { delayMs: 50 } });
  act(() => renderer?.unmount());
  vi.advanceTimersByTime(50);
  press(outside);
  expect(closed).toBe(0);
});

test("a press when the panel has left the page closes only if asked to", () => {
  render({ panel: gone });
  press(outside);
  expect(closed).toBe(0);
  act(() => renderer?.update(createElement(Menu, { panel: gone, options: { closeWhenDetached: true } })));
  press(outside);
  expect(closed).toBe(1);
});

test("a menu can listen for pen and touch presses on the document", () => {
  render({ options: { event: "pointerdown", target: "document" } });
  press(outside);
  expect(closed).toBe(0);
  press(outside, "pointerdown", document);
  expect(closed).toBe(1);
});
