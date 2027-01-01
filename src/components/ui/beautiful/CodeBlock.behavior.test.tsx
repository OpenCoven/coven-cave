import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { textContent } from "../../../../tests/fixtures/react-rendered-text.ts";
import { CodeBlock } from "./CodeBlock";

vi.mock("@/lib/icon", () => ({ Icon: () => null }));
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let renderer: ReactTestRenderer;
const writeText = vi.fn(async (_text: string) => {});
beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("navigator", { clipboard: { writeText } });
  act(() => { renderer = create(<CodeBlock />); });
});
afterEach(() => {
  act(() => renderer.unmount());
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** The code on screen, without its line numbers. */
const shown = () => renderer.root.findByType("pre").findAllByType("div").map((line) => textContent(line.children.slice(1)));
const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const copy = () => renderer.root.findByProps({ "aria-label": "Copy code" });

test("copying midway takes the whole snippet, and it matches what finishes on screen", async () => {
  await wait(400);
  expect(shown()).toHaveLength(1);
  await act(async () => copy().props.onClick());
  for (let line = 1; line < 6; line += 1) await wait(240);
  expect(writeText).toHaveBeenCalledExactlyOnceWith(shown().join("\n"));
});

test("the button says Copied, then offers Copy again", async () => {
  await act(async () => copy().props.onClick());
  expect(textContent(copy())).toBe("Copied");
  await wait(1500);
  expect(textContent(copy())).toBe("Copy");
});

test("the finished code holds, then starts over, and stops when it leaves the page", async () => {
  await wait(400);
  for (let line = 1; line < 6; line += 1) await wait(240);
  await wait(3199);
  expect(shown()).toHaveLength(6);
  await wait(1);
  expect(shown()).toHaveLength(0);
  act(() => renderer.unmount());
  expect(vi.getTimerCount()).toBe(0);
});
