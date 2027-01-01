import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { textContent } from "../../../../tests/fixtures/react-rendered-text.ts";
import { PromptBar } from "./PromptBar";

vi.mock("@/lib/icon", () => ({ Icon: () => null }));
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const box = { focus: vi.fn() };
let renderer: ReactTestRenderer;
beforeEach(() => {
  vi.useFakeTimers();
  act(() => { renderer = create(<PromptBar />, { createNodeMock: ({ type }) => (type === "textarea" ? box : null) }); });
});
afterEach(() => {
  act(() => renderer.unmount());
  vi.useRealTimers();
});

const wait = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });
const field = () => renderer.root.findByType("textarea");
const words = () => textContent(renderer.toJSON());
const button = (name: string) => renderer.root.findAllByType("button").find((entry) => (entry.props["aria-label"] ?? textContent(entry)).startsWith(name));
const shown = (name: string) => button(name) !== undefined;
const press = (name: string) => act(() => button(name)?.props.onClick({}));
const takeOver = (target: unknown = {}) => act(() => renderer.root.findAllByType("div")[0].props.onPointerDownCapture({ target }));
const type = (value: string) => act(() => field().props.onChange({ target: { value } }));
const key = (name: string, over: { shiftKey?: boolean; composing?: boolean } = {}) => act(() => field().props.onKeyDown({
  key: name, shiftKey: over.shiftKey ?? false, nativeEvent: { isComposing: over.composing ?? false }, preventDefault() {},
}));

test("the demo plays by itself until someone reaches for the box, which is then empty and stays theirs", () => {
  wait(1_100);
  expect(field().props.value).toBe("@");
  expect(shown("Slack")).toBe(true);
  takeOver(box);
  expect(field().props.value).toBe("");
  wait(30_000);
  expect(field().props.value).toBe("");
});

test("@ narrows the sources, the arrows go round, and Enter puts the choice after the words before it", () => {
  takeOver();
  type("Ask @r");
  expect(shown("Web search")).toBe(true);
  expect(shown("Flavor records")).toBe(true);
  expect(shown("Figma")).toBe(false);
  key("ArrowDown");
  key("ArrowDown");
  key("ArrowUp");
  key("Enter");
  expect(field().props.value).toBe("Ask @Web search ");
  type("/");
  key("ArrowUp");
  key("Tab");
  expect(field().props.value).toBe("/summarize ");
});

test("a search with no match says so, and an address is not a search", () => {
  takeOver();
  type("@zzz");
  expect(words()).toContain("No matches for “zzz”");
  type("me@work");
  expect(words()).not.toContain("No matches");
});

test("Enter sends; a new line, an unfinished character and an empty box do not", () => {
  takeOver();
  type("   ");
  expect(button("Send")?.props.disabled).toBe(true);
  type("Hello");
  key("Enter", { shiftKey: true });
  key("Enter", { composing: true });
  expect(field().props.value).toBe("Hello");
  key("Enter");
  expect(field().props.value).toBe("");
});

test("Escape closes the list until the next letter, so Enter then sends the text as typed", () => {
  takeOver();
  type("/");
  key("Escape");
  expect(shown("/compare")).toBe(false);
  type("/c");
  expect(shown("/compare")).toBe(true);
  key("Escape");
  key("Enter");
  expect(field().props.value).toBe("");
});

test("a file alone can be sent, and each can be taken back", () => {
  takeOver();
  for (let count = 0; count < 2; count += 1) {
    press("Add attachments and sources");
    press("Add photos & files");
  }
  expect(button("Send")?.props.disabled).toBe(false);
  press("Remove flavor-chart.png");
  expect(shown("Remove flavor-chart.png")).toBe(false);
  expect(shown("Remove summer-menu.pdf")).toBe(true);
  press("Send");
  expect(shown("Remove")).toBe(false);
  expect(button("Send")?.props.disabled).toBe(true);
});

test("dictation adds to what is written, and stopping it early adds nothing", () => {
  takeOver();
  type("First ");
  press("Start dictation");
  press("Stop dictation");
  wait(5_000);
  expect(field().props.value).toBe("First ");
  press("Start dictation");
  wait(2_200);
  expect(field().props.value).toBe("First Compare pistachio weekends to last summer");
  expect(shown("Start dictation")).toBe(true);
});

test("a source added with the plus button is kept apart from the word before it", () => {
  takeOver();
  for (const written of ["Check", "Check "]) {
    type(written);
    press("Add attachments and sources");
    press("Slack");
    expect(field().props.value).toBe("Check @Slack ");
  }
});
