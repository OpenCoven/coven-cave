import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { textContent } from "../../../../tests/fixtures/react-rendered-text.ts";
import { FineTuneCard } from "./FineTuneCard";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let renderer: ReactTestRenderer;
beforeEach(() => act(() => { renderer = create(<FineTuneCard />); }));
afterEach(() => act(() => renderer.unmount()));

const slider = (label: string) => renderer.root.findByProps({ role: "slider", "aria-label": label }).props;
const value = (label: string) => slider(label)["aria-valuenow"];
const text = () => textContent(renderer.root);
const button = (label: string) => renderer.root.findAllByType("button").filter((node) => textContent(node) === label)[0].props;

function press(label: string, key: string, shiftKey = false) {
  const preventDefault = vi.fn();
  act(() => slider(label).onKeyDown({ key, shiftKey, preventDefault }));
  return preventDefault.mock.calls.length === 1;
}
const type = (label: string, next: string) =>
  act(() => renderer.root.findByProps({ "aria-label": `${label} value` }).props.onChange({ target: { value: next } }));

test("arrow keys step a value, Shift steps ten, and it stops at its limits", () => {
  expect(press("W", "ArrowUp")).toBe(true);
  expect(press("W", "ArrowRight", true)).toBe(true);
  expect(value("W")).toBe(335);
  press("W", "ArrowDown");
  expect(value("W")).toBe(334);
  press("Opacity", "ArrowUp", true);
  expect(value("Opacity")).toBe(100);
  for (let i = 0; i < 4; i += 1) press("Radius", "ArrowLeft", true);
  expect(value("Radius")).toBe(0);
  expect(press("W", "Tab")).toBe(false);
});

test("a drag moves the value from where it started, and stops when let go", () => {
  const setPointerCapture = vi.fn();
  act(() => slider("H").onPointerMove({ clientX: 500 }));
  expect(value("H")).toBe(96);
  act(() => slider("H").onPointerDown({ target: { setPointerCapture }, pointerId: 7, clientX: 100 }));
  act(() => slider("H").onPointerMove({ clientX: 120 }));
  act(() => slider("H").onPointerMove({ clientX: 140 }));
  expect(value("H")).toBe(116);
  expect(setPointerCapture).toHaveBeenCalledExactlyOnceWith(7);
  act(() => slider("H").onPointerUp());
  act(() => slider("H").onPointerMove({ clientX: 300 }));
  expect(value("H")).toBe(116);
});

test("typed values lose their units and stay in range, and a lone minus changes nothing", () => {
  type("W", "480px");
  expect(value("W")).toBe(480);
  type("W", "-");
  expect(value("W")).toBe(480);
  type("Opacity", "250");
  expect(value("Opacity")).toBe(100);
});

test("the card says it was edited only while something differs from the start", () => {
  expect(text()).toContain("Adjust");
  press("Radius", "ArrowUp");
  expect(text()).toContain("Edited");
  press("Radius", "ArrowDown");
  expect(text()).not.toContain("Edited");
});

test("choosing a type shows it and closes the menu, and one layout is on at a time", () => {
  act(() => button("Select type").onClick());
  expect(button("Select type")["aria-expanded"]).toBe(true);
  act(() => button("Classic").onClick());
  expect(button("Classic")["aria-expanded"]).toBe(false);
  expect(text()).not.toContain("Seasonal");
  act(() => renderer.root.findByProps({ "aria-label": "grid layout" }).props.onClick());
  expect(renderer.root.findAllByProps({ "aria-pressed": true }).map((node) => node.props["aria-label"])).toEqual(["grid layout"]);
});

test("a width can be typed one digit at a time", () => {
  const field = () => renderer.root.findByProps({ "aria-label": "W value" }).props;
  for (const digit of ["5", "0", "0"]) type("W", digit === "5" ? digit : `${field().value}${digit}`);
  expect(value("W")).toBe(500);
  type("W", "5");
  act(() => field().onBlur());
  expect(field().value).toBe(40);
});
