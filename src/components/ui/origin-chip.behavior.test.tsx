import type { ComponentProps } from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, expect, test } from "vitest";
import { textContent } from "../../../tests/fixtures/react-rendered-text.ts";
import { OriginChip } from "./origin-chip";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let renderer: ReactTestRenderer;
afterEach(() => act(() => renderer.unmount()));

function show(props: ComponentProps<typeof OriginChip>) {
  act(() => { renderer = create(<OriginChip {...props} />); });
  return { text: textContent(renderer.root), tooltip: renderer.root.findByProps({ "data-origin": props.origin }).props.title };
}

test("a chip with no chain shows only where the chat came from", () => {
  expect(show({ origin: "board" })).toEqual({ text: "board", tooltip: "board" });
});

test("the chip names who handed the chat over and whom it is about", () => {
  const full = "call · from nova · about cody";
  expect(show({ origin: "call", from: "nova", about: "cody" })).toEqual({ text: full, tooltip: full });
});

test("an icon-only chip still says everything to a screen reader", () => {
  expect(show({ origin: "mention", about: "cody", iconOnly: true })).toEqual({ text: "mention · about cody", tooltip: "mention · about cody" });
});
