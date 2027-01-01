import { createElement } from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { useSlashSearchShortcut } from "./use-slash-search-shortcut.ts";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let renderer: ReactTestRenderer | null = null;
let page: EventTarget;
let focused = 0;
const search = { focus: () => { focused += 1; } } as HTMLInputElement;

function Surface({ input }: { input: HTMLInputElement | null }) {
  useSlashSearchShortcut({ current: input });
  return null;
}

const render = (input: HTMLInputElement | null = search) => act(() => {
  renderer = create(createElement(Surface, { input }));
});

function press(init: Partial<KeyboardEvent>, target: Partial<HTMLElement> = { tagName: "BODY" }) {
  const event = Object.assign(new Event("keydown", { cancelable: true }), init);
  Object.defineProperty(event, "target", { value: target });
  page.dispatchEvent(event);
  return event;
}

beforeEach(() => {
  focused = 0;
  page = new EventTarget();
  vi.stubGlobal("document", page);
});

afterEach(() => {
  act(() => renderer?.unmount());
  renderer = null;
  vi.unstubAllGlobals();
});

test("slash moves to the search box without typing a slash into it", () => {
  render();
  expect(press({ key: "/" }).defaultPrevented).toBe(true);
  expect(focused).toBe(1);
});

test("slash stays a plain character while the person is typing", () => {
  render();
  for (const target of [{ tagName: "INPUT" }, { tagName: "TEXTAREA" }, { tagName: "SELECT" }, { tagName: "DIV", isContentEditable: true }]) {
    expect(press({ key: "/" }, target).defaultPrevented).toBe(false);
  }
  expect(focused).toBe(0);
});

test("other keys and shortcuts that include slash are left alone", () => {
  render();
  for (const init of [{ key: "a" }, { key: "/", metaKey: true }, { key: "/", ctrlKey: true }, { key: "/", altKey: true }]) {
    expect(press(init).defaultPrevented).toBe(false);
  }
  expect(focused).toBe(0);
});

test("slash is not swallowed when there is no search box or the surface has closed", () => {
  render(null);
  expect(press({ key: "/" }).defaultPrevented).toBe(false);
  act(() => renderer?.unmount());
  render();
  act(() => renderer?.unmount());
  expect(press({ key: "/" }).defaultPrevented).toBe(false);
  expect(focused).toBe(0);
});
