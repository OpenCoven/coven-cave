import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { testWindow } from "../../../../tests/fixtures/memory-storage";
import { textContent } from "../../../../tests/fixtures/react-rendered-text";
import { SelectionActions } from "./SelectionActions";

vi.mock("@/lib/icon", () => ({ Icon: () => null }));
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
let renderer: ReactTestRenderer;
const removeEventListener = vi.fn();

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("window", testWindow({
    setTimeout: globalThis.setTimeout,
    clearTimeout: globalThis.clearTimeout,
    matchMedia: () => ({ matches: false }),
    addEventListener() {},
    removeEventListener,
  }));
  vi.stubGlobal("requestAnimationFrame", (draw: FrameRequestCallback) => { draw(0); return 1; });
  vi.stubGlobal("cancelAnimationFrame", () => {});
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  const box = { left: 0, top: 0, bottom: 20, width: 200 };
  const node = { getBoundingClientRect: () => box, getClientRects: () => [box], animate: () => ({ cancel() {} }) };
  act(() => { renderer = create(<SelectionActions />, { createNodeMock: () => node }); });
});
afterEach(() => {
  act(() => renderer.unmount());
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const shown = () => textContent(renderer.toJSON());
const wait = (ms: number) => act(() => vi.advanceTimersByTime(ms));
const press = (name: string) => act(() => {
  renderer.root.findAllByType("button").find((button) => (button.props["aria-label"] ?? textContent(button)) === name)?.props.onClick();
});
const type = (value: string) => act(() => renderer.root.findByType("input").props.onChange({ target: { value } }));
const submit = () => act(() => renderer.root.findByType("form").props.onSubmit({ preventDefault() {} }));

test("choosing an edit shows progress, then the rewrite with Keep and Discard", () => {
  expect(shown()).toContain("Churn it first thing Saturday");
  press("Improve");
  expect(shown()).toContain("Improving…");
  expect(renderer.root.findAllByType("button")).toHaveLength(0);
  wait(700);
  wait(42);
  expect(shown()).not.toContain("afternoon rush");
  wait(1_000);
  expect(shown()).toContain("Churn pistachio first thing Saturday so the batch has time to fully firm before the afternoon rush.");
  expect(shown()).toContain("KeepDiscard");
  press("Discard");
  expect(shown()).toContain("Churn it first thing Saturday");
});

test("Try again repeats the same edit", () => {
  press("Shorten");
  wait(700);
  wait(1_000);
  press("Try again");
  expect(shown()).toContain("Shortening…");
});

test("a typed instruction is sent, an empty one improves, and the box is clear the next time", () => {
  type("  Make it rhyme ");
  submit();
  expect(shown()).toContain("Editing…");
  wait(700);
  wait(1_000);
  press("Keep");
  expect(renderer.root.findByType("input").props.value).toBe("");
  type("   ");
  submit();
  expect(shown()).toContain("Improving…");
});

test("leaving midway stops its timers and listeners", () => {
  press("Improve");
  act(() => renderer.unmount());
  expect(vi.getTimerCount()).toBe(0);
  expect(removeEventListener).toHaveBeenCalledWith("resize", expect.any(Function));
});
