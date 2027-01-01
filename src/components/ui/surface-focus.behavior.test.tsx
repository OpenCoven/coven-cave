import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { SurfaceFocus, SurfaceFocusButton, useSurfaceExpanded } from "./surface-focus";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let renderer: ReactTestRenderer;
let page: EventTarget;
const focusToggle = vi.fn();

function Body() {
  return <p>{useSurfaceExpanded() ? "full window" : "in the page"}</p>;
}

beforeEach(() => {
  vi.useFakeTimers();
  focusToggle.mockClear();
  page = new EventTarget();
  vi.stubGlobal("window", Object.assign(page, { setTimeout, clearTimeout }));
  vi.stubGlobal("document", { fullscreenElement: null });
  act(() => {
    renderer = create(<SurfaceFocus label="Tasks"><SurfaceFocusButton /><Body /></SurfaceFocus>, {
      createNodeMock: ({ type }) => (type === "div" ? { querySelector: () => ({ focus: focusToggle }) } : null),
    });
  });
});
afterEach(() => {
  act(() => renderer.unmount());
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const button = () => renderer.root.findByType("button").props;
const shown = () => renderer.root.findByType("p").children.join("");

function escape(over: Record<string, unknown> = {}) {
  const event = Object.assign(new Event("keydown", { cancelable: true }), { key: "Escape", repeat: false, isComposing: false });
  for (const [name, value] of Object.entries(over)) Object.defineProperty(event, name, { value });
  act(() => {
    page.dispatchEvent(event);
    vi.runAllTimers();
  });
}

test("the button opens the page to the full window and says how to leave", () => {
  expect(shown()).toBe("in the page");
  expect(button()).toMatchObject({ "aria-label": "Focus Tasks", title: "Focus Tasks" });
  act(() => button().onClick());
  expect(shown()).toBe("full window");
  expect(button()).toMatchObject({ "aria-label": "Exit Tasks focus", title: "Exit Tasks focus (Esc)" });
});

test("Escape leaves it and puts the keyboard back on the button", () => {
  act(() => button().onClick());
  escape();
  expect(shown()).toBe("in the page");
  expect(focusToggle).toHaveBeenCalledOnce();
});

test.each([
  ["is held down", { repeat: true }],
  ["ends a word being composed", { isComposing: true }],
  ["was pressed in an open menu", { target: { closest: () => ({}) } }],
  ["was used by an editor", { defaultPrevented: true }],
])("an Escape that %s does not leave it", (_name, over) => {
  act(() => button().onClick());
  escape(over);
  expect(shown()).toBe("full window");
});

test("outside a page there is no button", () => {
  act(() => renderer.update(<SurfaceFocusButton />));
  expect(renderer.toJSON()).toBeNull();
});
