import { act, create, type ReactTestInstance, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { textContent } from "../../../../tests/fixtures/react-rendered-text.ts";
import { ThinkingState } from "./ThinkingState";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let renderer: ReactTestRenderer;
beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => {
  act(() => renderer.unmount());
  vi.useRealTimers();
});

const show = (variant?: string) => act(() => { renderer = create(<ThinkingState variant={variant} />); });
const wait = (ms: number) => { for (let left = ms; left > 0; left -= 100) act(() => { vi.advanceTimersByTime(100); }); };
const header = () => renderer.root.findAllByType("button")[0];
const isOpen = () => header().props["aria-expanded"];
const shown = () => textContent(renderer.toJSON());

test("the trace opens by itself, fills in, and folds once the thinking is done", () => {
  show();
  expect([textContent(header()), isOpen()]).toEqual(["Thinking", false]);
  wait(1400);
  expect(isOpen()).toBe(true);
  expect(shown()).toContain("Scanning supplier lists");
  expect(shown()).not.toContain("Writing the scoop report");
  wait(1800);
  expect(textContent(header())).toBe("Thought for 4 seconds");
  expect(shown()).toContain("Writing the scoop report");
  wait(2600);
  expect(isOpen()).toBe(false);
  expect(vi.getTimerCount()).toBe(0);
});

test("a trace the person closed stays closed, and one they opened stays open", () => {
  show();
  wait(800);
  act(() => header().props.onClick());
  wait(600);
  expect(isOpen()).toBe(false);
  act(() => header().props.onClick());
  wait(4400);
  expect(isOpen()).toBe(true);
});

test("a search lists its query and sources, and only then how many more there were", () => {
  show("Search");
  expect(shown()).toContain("best waffle cone supplier");
  wait(1400);
  expect(shown()).not.toContain("+7 more");
  wait(1800);
  expect(shown()).toContain("+7 more");
  const links = renderer.root.findAllByType("a");
  expect(links).toHaveLength(3);
  for (const link of links) {
    expect(new URL(link.props.href).hostname).toContain(textContent(link.findAllByType("span").at(-1)));
    expect(link.props.rel).toContain("noreferrer");
  }
});

test("one tool is picked at a time, and pressing it again lets go", () => {
  show("Coding");
  wait(3200);
  const tools = () => renderer.root.findAllByType("button").slice(1);
  const picked = () => tools().map((tool) => tool.props["aria-pressed"]);
  act(() => tools()[0].props.onClick());
  act(() => tools()[1].props.onClick());
  expect(picked()).toEqual([false, true, false]);
  act(() => tools()[1].props.onClick());
  expect(picked()).toEqual([false, false, false]);
});

test("an unknown kind of trace falls back to plain steps", () => {
  show("Dreaming");
  wait(1400);
  expect(shown()).toContain("Reading flavor briefs");
});

test("the links of a folded trace can't be reached with Tab", () => {
  const folded = (node: ReactTestInstance | null): boolean => node !== null && (Boolean(node.props.inert) || folded(node.parent));
  show("Search");
  wait(3200);
  expect(renderer.root.findAllByType("a").map(folded)).toEqual([false, false, false]);
  wait(2600);
  expect(renderer.root.findAllByType("a").map(folded)).toEqual([true, true, true]);
});
