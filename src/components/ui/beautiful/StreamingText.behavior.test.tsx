import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { textContent } from "../../../../tests/fixtures/react-rendered-text";
import { StreamingText } from "./StreamingText";

vi.mock("@/lib/icon", () => ({ Icon: () => null }));
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let renderer: ReactTestRenderer;
beforeEach(() => {
  vi.useFakeTimers();
  act(() => { renderer = create(<StreamingText />); });
});
afterEach(() => {
  act(() => renderer.unmount());
  vi.useRealTimers();
});

const answer = () => textContent(renderer.root.findAllByType("p")[0]);
const step = () => act(() => vi.advanceTimersByTime(55));
function finish() {
  for (let word = 0; word < 100 && !answer().includes("same range."); word += 1) step();
}
const sources = () => renderer.root.findAll((node) => node.type === "button" && textContent(node) === "10 sources")[0];
const sourceList = () => renderer.root.findAll((node) => node.props.style?.gridTemplateRows !== undefined)[0].props.style;

test("words arrive one at a time, with the source after the sentence it supports", () => {
  expect(answer()).toBe("");
  step();
  expect(answer()).toBe("Pistachio ");
  step();
  expect(answer()).toBe("Pistachio is ");
  finish();
  expect(answer()).toMatch(/by 8 points\. scoopdata\.ioStone-fruit flavors .* same range\. $/);
});

test("the actions cannot be clicked until the answer is complete", () => {
  const actions = () => renderer.root.findByProps({ "aria-label": "Copy" }).parent!.props.style.pointerEvents;
  step();
  expect(actions()).toBe("none");
  finish();
  expect(actions()).toBe("auto");
});

test("the sources open and close on request", () => {
  finish();
  expect(sourceList()).toMatchObject({ gridTemplateRows: "0fr", opacity: 0 });
  act(() => sources().props.onClick());
  expect(sources().props["aria-expanded"]).toBe(true);
  expect(sourceList()).toMatchObject({ gridTemplateRows: "1fr", opacity: 1 });
  act(() => sources().props.onClick());
  expect(sourceList()).toMatchObject({ gridTemplateRows: "0fr", opacity: 0 });
});

test("the finished answer stays to be read before it starts again, and nothing runs after it closes", () => {
  finish();
  act(() => vi.advanceTimersByTime(3_000));
  expect(answer()).toContain("same range.");
  act(() => vi.advanceTimersByTime(400));
  expect(answer()).toBe("");
  act(() => renderer.unmount());
  expect(vi.getTimerCount()).toBe(0);
});
