import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { textContent } from "../../../../tests/fixtures/react-rendered-text";
import { SidebarNav } from "./SidebarNav";

vi.mock("@/lib/icon", () => ({ Icon: () => null }));
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const tops: Record<string, number> = { Home: 120, "Agent tasks": 150, Inbox: 180, Suppliers: 240, Inventory: 270 };
const words = (node: unknown): string => typeof node === "string" ? node
  : Array.isArray(node) ? node.map(words).join("")
    : node && typeof node === "object" && "props" in node ? words((node as { props: { children?: unknown } }).props.children) : "";
let renderer: ReactTestRenderer;
beforeEach(() => act(() => {
  renderer = create(<SidebarNav />, {
    createNodeMock: (element) => ({
      getBoundingClientRect: () => ({ top: element.type === "div" ? 100 : tops[words(element)], height: 30 }),
    }),
  });
}));
afterEach(() => act(() => renderer.unmount()));

const item = (name: string) => renderer.root.findAll((node) => node.type === "button" && textContent(node).startsWith(name))[0];
const current = () => renderer.root.findAllByProps({ "aria-current": "page" }).map(textContent);
const highlight = () => renderer.root.findAll((node) => node.type === "span" && node.props.style?.top !== undefined)[0].props.style;

test("one page is current at a time", () => {
  expect(current()).toEqual(["Agent tasks4"]);
  act(() => item("Suppliers").props.onClick());
  expect(current()).toEqual(["Suppliers"]);
});

test("a new task raises the count and opens the tasks", () => {
  act(() => item("Inbox").props.onClick());
  act(() => item("New task").props.onClick());
  expect(current()).toEqual(["Agent tasks5"]);
});

test("the highlight follows the pointer or the keyboard, then returns to the current page", () => {
  expect(highlight()).toMatchObject({ top: 50, height: 30, opacity: 1 });
  act(() => item("Home").props.onMouseEnter());
  expect(highlight().top).toBe(20);
  act(() => item("Suppliers").props.onFocus());
  expect(highlight().top).toBe(140);
  act(() => item("Suppliers").props.onBlur());
  expect(highlight().top).toBe(50);
  expect(current()).toEqual(["Agent tasks4"]);
});
