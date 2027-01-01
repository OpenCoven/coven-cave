import { createElement } from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { memoryStorage } from "../../tests/fixtures/memory-storage";
import { CHAT_TERMINAL_HEIGHT_STORAGE_KEY as KEY } from "./chat-terminal-height";
import { useChatTerminalHeight } from "./use-chat-terminal-height";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let renderer: ReactTestRenderer | null = null;
let storage: Storage;
let browser: EventTarget & { localStorage: Storage; innerHeight: number };
const panel: { current: HTMLElement | null } = { current: null };

function Terminal() {
  const { height, grip } = useChatTerminalHeight(panel, true);
  return createElement("div", { role: "separator", "aria-valuenow": height, ...grip });
}
const grip = () => renderer!.root.findByProps({ role: "separator" }).props;
const height = () => grip()["aria-valuenow"];
const mount = () => act(() => { renderer = create(createElement(Terminal)); });
const press = (key: string, held = {}) => act(() => grip().onKeyDown({ key, preventDefault() {}, ...held }));
const grab = (button = 0) => act(() => grip().onPointerDown({
  button, pointerId: 1, clientY: 500, preventDefault() {}, currentTarget: { focus() {} },
}));
const pointer = (type: string, clientY: number, pointerId = 1) => act(() => {
  browser.dispatchEvent(Object.assign(new Event(type), { clientY, pointerId }));
});

beforeEach(() => {
  storage = memoryStorage();
  browser = Object.assign(new EventTarget(), { localStorage: storage, innerHeight: 1000 });
  vi.stubGlobal("window", browser);
});
afterEach(() => {
  act(() => renderer?.unmount());
  renderer = null;
  panel.current = null;
  vi.unstubAllGlobals();
});

test("it opens at a share of the window until you choose a height, then at yours", () => {
  mount();
  expect(height()).toBe(300);
  act(() => { browser.innerHeight = 800; browser.dispatchEvent(new Event("resize")); });
  expect(height()).toBe(240);

  press("ArrowUp");
  expect(height()).toBe(256);
  act(() => renderer?.unmount());
  mount();
  expect(height()).toBe(256);
});

test("Enter or a double-click forgets the height you chose", () => {
  storage.setItem(KEY, "200");
  mount();
  press("Enter");
  expect(height()).toBe(300);
  expect(storage.getItem(KEY)).toBeNull();

  press("ArrowDown");
  act(() => grip().onDoubleClick());
  expect(height()).toBe(300);
});

test("keyboard shortcuts on the handle are left to the app", () => {
  mount();
  for (const held of [{ metaKey: true }, { ctrlKey: true }, { altKey: true }]) press("ArrowUp", held);
  expect(height()).toBe(300);
});

test("dragging up makes it taller, and the height is saved when you let go", () => {
  mount();
  grab();
  pointer("pointermove", 450);
  pointer("pointermove", 100, 2);
  expect(height()).toBe(350);
  expect(storage.getItem(KEY)).toBeNull();

  pointer("pointerup", 450);
  expect(storage.getItem(KEY)).toBe("350");
  pointer("pointermove", 200);
  expect(height()).toBe(350);
});

test("a click or a right-button drag does not save a height", () => {
  mount();
  grab();
  pointer("pointerup", 500);
  grab(2);
  pointer("pointermove", 300);
  pointer("pointerup", 300);
  expect(height()).toBe(300);
  expect(storage.getItem(KEY)).toBeNull();
});

test("a short chat shows less of the terminal but keeps the height you chose", () => {
  storage.setItem(KEY, "400");
  const box = (px: number) => ({ getBoundingClientRect: () => ({ height: px }), getClientRects: () => [{}], isConnected: true });
  const composer = box(100);
  const chat = { ...box(0), querySelectorAll: () => [composer] };
  const host = { ...box(0), previousElementSibling: chat, parentElement: { clientHeight: 500, children: [] as unknown[] } };
  host.parentElement.children = [chat, host, box(24)];
  panel.current = host as unknown as HTMLElement;
  let resized!: () => void;
  const stop = vi.fn();
  class Observer { observe() {} unobserve() {} disconnect = stop; }
  vi.stubGlobal("MutationObserver", Observer);
  vi.stubGlobal("ResizeObserver", class extends Observer {
    constructor(callback: () => void) { super(); resized = callback; }
  });

  mount();
  expect(height()).toBe(280);
  expect(storage.getItem(KEY)).toBe("400");
  host.parentElement.clientHeight = 900;
  act(() => resized());
  expect(height()).toBe(400);

  act(() => renderer?.unmount());
  expect(stop).toHaveBeenCalledTimes(2);
});

test("it still resizes when the browser blocks saved settings", () => {
  Object.defineProperty(browser, "localStorage", { get() { throw new DOMException("blocked", "SecurityError"); } });
  mount();
  press("ArrowUp");
  expect(height()).toBe(316);
});
