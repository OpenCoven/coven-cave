import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { TrendChartProps } from "@/components/ui/charts/trend-chart";
import { textContent } from "../../../../tests/fixtures/react-rendered-text";
import { InsightCards } from "./InsightCards";

vi.mock("@/lib/icon", () => ({ Icon: () => null }));
vi.mock("@/components/ui/charts/trend-chart", () => ({
  TrendChart: ({ ariaLabel, onActiveIndexChange }: TrendChartProps) => <div role="img" aria-label={ariaLabel} data-point={onActiveIndexChange} />,
}));
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let renderer: ReactTestRenderer;
beforeEach(() => act(() => { renderer = create(<InsightCards />); }));
afterEach(() => act(() => renderer.unmount()));

const shown = () => textContent(renderer.toJSON());
const press = (name: string) => act(() => {
  renderer.root.findAll((node) => node.type === "button" && (node.props["aria-label"] ?? textContent(node)) === name)[0].props.onClick();
});
const chart = () => renderer.root.findByProps({ role: "img" }).props;

test("the arrows go round the three insights in both directions", () => {
  expect(shown()).toContain("The worst performer");
  press("Previous insight");
  expect(shown()).toContain("heavily invested");
  press("Next insight");
  expect(shown()).toContain("The worst performer");
  press("Next insight");
  expect(shown()).toContain("Unusually high freezer bill");
});

test("a fall and a rise are both signed, on the card and for a screen reader", () => {
  expect(shown()).toContain("Mint Chip-4.41%");
  expect(shown()).toContain("Pistachio+1.15%");
  expect(chart()["aria-label"]).toBe("Return comparison. Mint Chip -4.41%, Pistachio +1.15%.");
});

test("usage is read in kWh and spend in dollars, and pointing at the chart shows that point", () => {
  press("Next insight");
  expect(chart()["aria-label"]).toBe("Spend trend, currently $2,112 against a $2,112 threshold.");
  press("Usage");
  expect(chart()["aria-label"]).toBe("Usage trend, currently 96 kWh against a 82 kWh threshold.");
  expect(shown()).toContain("82 kWh threshold");
  act(() => chart()["data-point"](0));
  expect(shown()).toContain("18 kWh");
  expect(shown()).not.toContain("82 kWh threshold");
  act(() => chart()["data-point"](null));
  expect(shown()).toContain("82 kWh threshold");
});

test("the bar and the legend choose the same share", () => {
  press("Previous insight");
  expect(shown()).toContain("$51,785");
  press("Chocolate: 22.8%");
  expect(shown()).toContain("$16,278");
  press("MINT 4.7%");
  expect(shown()).toContain("$3,357");
  expect(renderer.root.findAll((node) => node.type === "button" && node.props["aria-pressed"] === true)
    .map((button) => button.props["aria-label"] ?? textContent(button))).toEqual(["Mint: 4.7%", "MINT 4.7%"]);
});
