import { createElement } from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { useMenuKeyboard } from "./use-menu-keyboard";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const page = { activeElement: null as unknown };
const item = (name: string) => ({ name, focus() { page.activeElement = this; } });
const onOpenChange = vi.fn();
let items: ReturnType<typeof item>[];
let frames: Map<number, () => void>;
let renderer: ReactTestRenderer;
let menu: ReturnType<typeof useMenuKeyboard>;

function Probe({ open }: { open: boolean }) {
  menu = useMenuKeyboard(open, onOpenChange);
  return createElement("div", { ref: menu.menuRef, onKeyDown: menu.onBodyKeyDown },
    createElement("button", { onKeyDown: menu.onTriggerKeyDown, onPointerDown: menu.onTriggerPointerDown }));
}
const setOpen = (open: boolean) => act(() => renderer.update(createElement(Probe, { open })));
const paint = () => { for (const [id, run] of [...frames]) { frames.delete(id); run(); } };
const focused = () => items.find((candidate) => candidate === page.activeElement)?.name ?? null;
function press(on: "button" | "div", key: string) {
  const event = { key, preventDefault: vi.fn(), stopPropagation: vi.fn() };
  act(() => renderer.root.findByType(on).props.onKeyDown(event));
  return event.preventDefault.mock.calls.length > 0;
}

beforeEach(() => {
  items = ["Rename", "Share", "Delete"].map(item);
  frames = new Map();
  page.activeElement = null;
  onOpenChange.mockClear();
  let next = 0;
  vi.stubGlobal("document", page);
  vi.stubGlobal("requestAnimationFrame", (run: () => void) => { frames.set(++next, run); return next; });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => frames.delete(id));
  act(() => {
    renderer = create(createElement(Probe, { open: false }), {
      createNodeMock: (element) => (element.type === "div" ? { querySelectorAll: () => items } : null),
    });
  });
});
afterEach(() => {
  act(() => renderer.unmount());
  vi.unstubAllGlobals();
});

test("a menu opened from the keyboard puts focus on its first item", () => {
  for (const key of ["ArrowDown", "Enter", " "]) {
    page.activeElement = null;
    press("button", key);
    setOpen(true);
    paint();
    expect(focused()).toBe("Rename");
    setOpen(false);
  }
  expect(onOpenChange.mock.calls).toEqual([[true]]);
});

test("a menu opened with the pointer leaves focus alone, even after an earlier key press", () => {
  press("button", "Enter");
  act(() => renderer.root.findByType("button").props.onPointerDown());
  setOpen(true);
  paint();
  expect(focused()).toBeNull();
  press("button", "ArrowDown");
  paint();
  expect(focused()).toBe("Rename");
  expect(onOpenChange).not.toHaveBeenCalled();
});

test("a menu closed before it is drawn does not take focus", () => {
  press("button", "ArrowDown");
  setOpen(true);
  setOpen(false);
  paint();
  expect(focused()).toBeNull();
});

test("the arrows go round the items, and Home and End jump to the ends", () => {
  const visited = ["ArrowUp", "ArrowDown", "ArrowDown", "End", "ArrowDown", "ArrowUp", "Home"].map((key) => {
    expect(press("div", key)).toBe(true);
    return focused();
  });
  expect(visited).toEqual(["Delete", "Rename", "Share", "Delete", "Rename", "Delete", "Rename"]);
});

test("other keys, and a menu with nothing to choose, are left to the page", () => {
  expect(press("div", "r")).toBe(false);
  items = [];
  expect(press("div", "ArrowDown")).toBe(false);
});
