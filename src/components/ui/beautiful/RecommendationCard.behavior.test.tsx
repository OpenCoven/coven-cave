import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, expect, test } from "vitest";
import { textContent } from "../../../../tests/fixtures/react-rendered-text.ts";
import { RecommendationCard } from "./RecommendationCard";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let renderer: ReactTestRenderer;
beforeEach(() => act(() => { renderer = create(<RecommendationCard />); }));
afterEach(() => act(() => renderer.unmount()));

const buttons = () => renderer.root.findAllByType("button");
const press = (words: string) => act(() => buttons().find((button) => textContent(button).includes(words))!.props.onClick());
const advice = () => textContent(renderer.root.findAllByType("p")[0]);
const names = () => buttons().map(textContent);
const open = () => buttons().find((button) => textContent(button) === "Alternatives")!.props["aria-expanded"];

test("picking an alternative makes it the advice, folds the list and offers the old one back", () => {
  expect(advice()).toContain("cone_king");
  press("Alternatives");
  expect(open()).toBe(true);
  press("Switch to vanilla_madagascar");
  expect(advice()).toContain("vanilla_madagascar");
  expect(open()).toBe(false);
  expect(names()).toEqual(["Reorder from cone_king · 7-day leadHigh confidence", "Full restock across every SKUNo signal", "Alternatives", "Configure"]);
});

test("accepting one option does not carry over to the next", () => {
  press("Accept");
  expect(names()).toContain("Accepted");
  press("Full restock across every SKU");
  expect(names()).not.toContain("Accepted");
  expect(names()).toContain("Accept full restock");
});
