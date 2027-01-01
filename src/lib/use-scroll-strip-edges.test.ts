import { createElement } from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { useScrollStripEdges } from "./use-scroll-strip-edges";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let renderer: ReactTestRenderer | null = null;
const ref: { current: HTMLElement | null } = { current: null };
const size = (now: { scrollLeft: number; scrollWidth: number; clientWidth: number }) => {
  ref.current = now as HTMLElement;
};
let edges: ReturnType<typeof useScrollStripEdges>;
let resized: () => void;
const disconnect = vi.fn();

function Strip({ cards }: { cards: number }) {
  edges = useScrollStripEdges(ref, [cards]);
  return null;
}
const render = (cards: number) => act(() => {
  if (renderer) renderer.update(createElement(Strip, { cards }));
  else renderer = create(createElement(Strip, { cards }));
});
const reached = () => ({ start: edges.atStart, end: edges.atEnd });

beforeEach(() => {
  disconnect.mockClear();
  size({ scrollLeft: 0, scrollWidth: 900, clientWidth: 300 });
  vi.stubGlobal("getComputedStyle", () => ({ paddingLeft: "16px" }));
  vi.stubGlobal("ResizeObserver", class {
    constructor(callback: () => void) { resized = callback; }
    observe() {}
    disconnect = disconnect;
  });
});
afterEach(() => {
  act(() => renderer?.unmount());
  renderer = null;
  vi.unstubAllGlobals();
});

test("the edges follow the strip as it scrolls", () => {
  render(6);
  expect(reached()).toEqual({ start: true, end: false });

  size({ scrollLeft: 300, scrollWidth: 900, clientWidth: 300 });
  act(() => edges.measure());
  expect(reached()).toEqual({ start: false, end: false });

  size({ scrollLeft: 599.5, scrollWidth: 900, clientWidth: 300 });
  act(() => edges.measure());
  expect(reached()).toEqual({ start: false, end: true });
});

test("a strip resting on its own padding is still at the start", () => {
  size({ scrollLeft: 16, scrollWidth: 900, clientWidth: 300 });
  render(6);
  expect(edges.atStart).toBe(true);
});

test("a strip with room for every card has nothing at either end", () => {
  size({ scrollLeft: 0, scrollWidth: 300, clientWidth: 300 });
  render(2);
  expect(reached()).toEqual({ start: true, end: true });
});

test("adding cards or resizing the strip measures it again", () => {
  size({ scrollLeft: 0, scrollWidth: 300, clientWidth: 300 });
  render(2);
  size({ scrollLeft: 0, scrollWidth: 900, clientWidth: 300 });
  render(6);
  expect(edges.atEnd).toBe(false);

  size({ scrollLeft: 0, scrollWidth: 900, clientWidth: 900 });
  act(() => resized());
  expect(edges.atEnd).toBe(true);
});

test("a strip that goes away is no longer watched", () => {
  render(6);
  act(() => renderer?.unmount());
  renderer = null;
  expect(disconnect).toHaveBeenCalledTimes(1);
});
