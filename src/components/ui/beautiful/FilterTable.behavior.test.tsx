import { act, create, type ReactTestInstance, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, expect, test } from "vitest";
import { textContent } from "../../../../tests/fixtures/react-rendered-text.ts";
import { FilterTable } from "./FilterTable";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let renderer: ReactTestRenderer;
beforeEach(() => act(() => { renderer = create(<FilterTable />); }));
afterEach(() => act(() => renderer.unmount()));

const table = () => renderer.root.findByProps({ role: "region" });
const chips = () => renderer.root.findAllByType("button");
const rows = (): ReactTestInstance[] => table().findAll((node) => node.type === "div" && node.props.style?.opacity === 1);

test("each filter shows as many tasks as it says, all with its own status", () => {
  for (const chip of chips()) {
    act(() => chip.props.onClick());
    const [, label, count] = /^(.*?)(\d+)$/.exec(textContent(chip))!;
    expect(rows()).toHaveLength(Number(count));
    if (label !== "All") for (const row of rows()) expect(textContent(row)).toContain(label);
    expect(chips().filter((other) => other.props["aria-pressed"])).toEqual([chip]);
  }
});

test("every task is listed to begin with, and again after All", () => {
  const names = rows().map((row) => textContent(row));
  expect(names).toHaveLength(5);
  act(() => chips()[3].props.onClick());
  expect(rows().map((row) => textContent(row))).toEqual(names.filter((name) => name.includes("Order waffle cones")));
  act(() => chips()[0].props.onClick());
  expect(rows().map((row) => textContent(row))).toEqual(names);
});

test("a screen reader skips the tasks that were filtered out", () => {
  const skipped = () => table().findAll((node) => node.type === "div" && node.props.inert === true).map((row) => textContent(row));
  expect(skipped()).toEqual([]);
  act(() => chips()[3].props.onClick());
  expect(skipped()).toHaveLength(4);
  expect(skipped().join()).not.toContain("Order waffle cones");
});
