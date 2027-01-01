import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, expect, test } from "vitest";
import { textContent } from "../../tests/fixtures/react-rendered-text.ts";
import { RichText } from "./rich-text";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let renderer: ReactTestRenderer;
afterEach(() => act(() => renderer.unmount()));

function show(text: string) {
  act(() => { renderer = create(<RichText text={text} />); });
  return { text: textContent(renderer.toJSON()), code: renderer.root.findAllByType("code").map((node) => textContent(node)) };
}

test("text between backticks becomes code, and the rest keeps its words and line breaks", () => {
  expect(show("`pnpm test` runs\n  `vitest`/`node` too")).toEqual({
    text: "pnpm test runs\n  vitest/node too",
    code: ["pnpm test", "vitest", "node"],
  });
});

test("a backtick that never closes is shown as typed, with nothing lost", () => {
  expect(show("run `ls` then `rm")).toEqual({ text: "run ls then `rm", code: ["ls"] });
  act(() => renderer.unmount());
  expect(show("ends with `")).toEqual({ text: "ends with `", code: [] });
});

test("markup in the text stays text", () => {
  expect(show("<b>hi</b> `<script>`")).toEqual({ text: "<b>hi</b> <script>", code: ["<script>"] });
});

test("empty text draws nothing", () => {
  show("");
  expect(renderer.toJSON()).toBeNull();
});
