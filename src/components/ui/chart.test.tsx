//
// Behaviour of the chart base (src/components/ui/chart.tsx): what a
// ChartConfig turns into, and what the tooltip and legend render from a
// Recharts payload. The config can come from model or API data, so the
// generated <style> is checked against text that tries to leave its rule.
import type { ComponentProps, ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import {
  ChartContainer,
  ChartKey,
  ChartLegendContent,
  ChartStyle,
  ChartTooltipContent,
  chartA11yProps,
  chartColor,
  type ChartConfig,
} from "./chart";

const config = {
  commits: { label: "Commits", color: "var(--chart-1)" },
  reviews: { label: "Reviews", theme: { dark: "oklch(0.7 0.1 250)", light: "oklch(0.4 0.1 250)" } },
} satisfies ChartConfig;

describe("ChartStyle", () => {
  it("declares one --color-<key> per series, scoped to the chart and to each mode", () => {
    const css = renderToStaticMarkup(<ChartStyle id="chart-a" config={config} />);
    expect(css).toContain("[data-chart=chart-a] {");
    expect(css).toContain("--color-commits: var(--chart-1);");
    expect(css).toContain("--color-reviews: oklch(0.7 0.1 250);");
    // Light is a mode on <html>, not a `.dark` class.
    expect(css).toContain(':root[data-mode="light"] [data-chart=chart-a] {');
    expect(css).toContain("--color-reviews: oklch(0.4 0.1 250);");
    expect(css).not.toContain(".dark");
  });

  it("drops a key or colour that could close the rule and write its own CSS", () => {
    const hostile = {
      safe: { color: "var(--chart-2)" },
      "x} body{display:none": { color: "red" },
      breakout: { color: "red; } body { display: none" },
      url: { color: "url(https://example.com/x)" },
    } as ChartConfig;
    const css = renderToStaticMarkup(<ChartStyle id="chart-b" config={hostile} />);
    expect(css).toContain("--color-safe: var(--chart-2);");
    expect(css).not.toContain("display");
    expect(css).not.toContain("body");
    expect(css).not.toContain("--color-breakout");
    expect(css).not.toContain("example.com");
  });

  it("renders nothing for an unsafe chart id or a config with no colours", () => {
    expect(renderToStaticMarkup(<ChartStyle id={"a] *{"} config={config} />)).toBe("");
    expect(renderToStaticMarkup(<ChartStyle id="chart-c" config={{ plain: { label: "Plain" } }} />)).toBe("");
  });
});

describe("chart helpers", () => {
  it("names a series colour by its config key", () => {
    expect(chartColor("commits")).toBe("var(--color-commits)");
  });

  it("exposes a chart as one image with a summary, and keeps the keyboard layer on", () => {
    expect(chartA11yProps("Bar chart, 2 bars: A 1, B 2.")).toEqual({
      accessibilityLayer: true,
      role: "img",
      "aria-label": "Bar chart, 2 bars: A 1, B 2.",
    });
  });
});

describe("ChartContainer", () => {
  it("marks the chart for its styles and keeps a given height", () => {
    const sized = renderToStaticMarkup(
      <ChartContainer id="sized" config={config} height={180}>
        <svg />
      </ChartContainer>,
    );
    expect(sized).toContain('data-slot="chart"');
    expect(sized).toContain('data-chart="chart-sized"');
    expect(sized).toContain('class="cave-chart"');
    expect(sized).toContain('data-sized=""');
    expect(sized).toContain("height:180px");

    const fluid = renderToStaticMarkup(
      <ChartContainer id="fluid" config={config}>
        <svg />
      </ChartContainer>,
    );
    expect(fluid).not.toContain("data-sized");
  });
});

describe("ChartTooltipContent and ChartLegendContent", () => {
  const payload: ComponentProps<typeof ChartTooltipContent>["payload"] = [
    { graphicalItemId: "commits", dataKey: "commits", name: "commits", value: 72, color: "var(--color-commits)", payload: { week: "30 Nov", commits: 72 } },
    { graphicalItemId: "reviews", dataKey: "reviews", name: "reviews", value: 1234, color: "var(--color-reviews)", payload: { week: "30 Nov", reviews: 1234 } },
  ];
  const inChart = (node: ReactNode) =>
    renderToStaticMarkup(
      <ChartContainer id="tip" config={config} height={120}>
        {node}
      </ChartContainer>,
    );

  it("renders nothing until the tooltip is active", () => {
    expect(inChart(<ChartTooltipContent active={false} payload={payload} />)).not.toContain("cave-chart-tooltip");
  });

  it("reads every series with its config label, value last", () => {
    const html = inChart(<ChartTooltipContent active payload={payload} label="30 Nov" indicator="line" />);
    expect(html).toContain('class="cave-chart-tooltip"');
    expect(html).toContain("30 Nov");
    expect(html).toContain("Commits");
    expect(html).toContain("Reviews");
    expect(html).toContain('data-indicator="line"');
    expect(html).toContain("--cave-chart-indicator:var(--color-commits)");
    // Values are grouped for reading, not printed raw.
    expect(html).toContain("1,234");
    expect(html.indexOf("Commits")).toBeLessThan(html.indexOf("72"));
  });

  it("formats values through valueFormatter", () => {
    const html = inChart(<ChartTooltipContent active payload={payload} hideLabel valueFormatter={(value) => `${value} landed`} />);
    expect(html).toContain("72 landed");
    expect(html).not.toContain("30 Nov</div>");
  });

  it("names every series in the legend, and falls back to the payload value without a config label", () => {
    const html = inChart(
      <ChartLegendContent
        payload={[
          { dataKey: "commits", value: "commits", color: "var(--color-commits)" },
          { dataKey: "unlisted", value: "Unlisted series", color: "var(--chart-3)" },
        ]}
      />,
    );
    expect(html).toContain('class="cave-chart-legend"');
    expect(html).toContain("Commits");
    expect(html).toContain("Unlisted series");
  });
});

describe("ChartKey", () => {
  it("lists the config in order with its own colour scope, outside any plot", () => {
    const html = renderToStaticMarkup(<ChartKey id="budgets" config={config} />);
    expect(html).toContain('data-chart="key-budgets"');
    expect(html).toContain('role="list"');
    expect(html).toContain("[data-chart=key-budgets] {");
    expect(html).toContain("--cave-chart-indicator:var(--color-commits)");
    expect(html.indexOf("Commits")).toBeLessThan(html.indexOf("Reviews"));
    expect((html.match(/role="listitem"/g) ?? []).length).toBe(2);
  });

  it("renders nothing without a coloured series", () => {
    expect(renderToStaticMarkup(<ChartKey config={{ plain: { label: "Plain" } }} />)).toBe("");
  });
});
