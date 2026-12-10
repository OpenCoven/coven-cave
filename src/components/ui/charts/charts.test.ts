// @ts-nocheck
// Source pins for the three ready-made charts. Each is two files: a light
// facade (types, states, next/dynamic) that any surface may import, and a
// Recharts body that loads only when a chart renders. The pins hold the
// contract every chart in Cave has to meet: one image with a summary for
// assistive technology, the keyboard layer, reduced motion, and a state with a
// next step when there is nothing to draw.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (f) => readFileSync(new URL(f, import.meta.url), "utf8");

const CHARTS = [
  { name: "TrendChart", file: "trend-chart", datum: "TrendSeries", element: "ComposedChart" },
  { name: "BarChart", file: "bar-chart", datum: "BarDatum", element: "RechartsBarChart" },
  { name: "DonutChart", file: "donut-chart", datum: "DonutDatum", element: "PieChart" },
];

for (const chart of CHARTS) {
  const facade = read(`./${chart.file}.tsx`);
  const body = read(`./${chart.file}.recharts.tsx`);

  // ── Facade ──
  assert.match(facade, /"use client"/, `${chart.name} is a client component`);
  assert.match(facade, new RegExp(`export function ${chart.name}\\b`), `exports ${chart.name}`);
  assert.match(facade, new RegExp(`export type ${chart.datum}\\b`), `exports the ${chart.datum} type`);
  assert.match(facade, /from "next\/dynamic"/, `${chart.name} loads its body with next/dynamic`);
  assert.match(
    facade,
    new RegExp(`dynamic\\(\\(\\) => import\\("\\./${chart.file}\\.recharts"\\), \\{[\\s\\S]{0,160}?ssr: false`),
    `${chart.name}'s Recharts body loads on the client, after first paint`,
  );
  assert.doesNotMatch(facade, /from "recharts"/, `${chart.name}'s facade does not import Recharts`);
  assert.doesNotMatch(facade, /@visx\//, `${chart.name} no longer uses visx`);
  assert.match(facade, /chartStateFor\(/, `${chart.name} shows an empty, loading or error state`);
  assert.match(facade, /ChartStateProps/, `${chart.name} takes the shared state props`);
  assert.match(facade, /ariaLabel/, `${chart.name} takes a caller-written summary`);
  assert.match(facade, /cave-chart-frame/, `${chart.name} holds its height while the body loads`);

  // ── Body ──
  assert.match(body, /from "recharts"/, `${chart.name}'s body draws with Recharts`);
  assert.match(body, /from "@\/components\/ui\/chart"/, `${chart.name} is built on the chart base`);
  assert.match(body, /<ChartContainer\b/, `${chart.name} renders inside ChartContainer`);
  assert.match(body, new RegExp(`<${chart.element}\\b`), `${chart.name} renders a Recharts ${chart.element}`);
  assert.match(body, /\{\.\.\.chartA11yProps\(/, `${chart.name} is one image with a summary, keyboard layer on`);
  assert.match(body, /useChartMotion\(\)/, `${chart.name} reads the reduced-motion preference`);
  assert.match(body, /\{\.\.\.motion\}/, `${chart.name} passes it to its series`);
  assert.match(body, /<ChartTooltip\b/, `${chart.name} has the shared tooltip`);
  assert.match(body, /<ChartTooltipContent\b/, `${chart.name} uses the shared tooltip content`);
  assert.doesNotMatch(body, /<Cell\b/, `${chart.name} colours rows by their fill, not the deprecated Cell`);
  assert.doesNotMatch(body, /#[0-9a-fA-F]{3,8}\b/, `${chart.name} carries no hex literal`);
}

// ── TrendChart ──
const trendFacade = read("./trend-chart.tsx");
const trend = read("./trend-chart.recharts.tsx");
assert.match(trendFacade, /threshold\?: number/, "TrendChart keeps its threshold prop");
assert.match(trendFacade, /fill\?: boolean/, "TrendChart keeps its fill prop");
assert.match(trend, /<Area\b/, "TrendChart can fill the area under the line");
assert.match(trend, /<Line\b/, "TrendChart draws a plain line when fill is off");
assert.match(trend, /<ReferenceLine\b[\s\S]{0,200}?className="cave-chart__threshold"/, "the threshold is a dashed reference line");
assert.match(trend, /strokeWidth=\{2\}/, "lines are 2px");
assert.match(trend, /fillOpacity=\{0\.1\}/, "the area is a 10% wash, so the line stays the mark");
assert.match(trend, /<ChartLegend\b/, "two or more series get a legend");
assert.match(trendFacade, /ariaLabel \?\? summarizeTrend\(/, "TrendChart writes its own summary when the caller gives none");
assert.match(trendFacade, /yMax\?: number/, "TrendChart takes a shared scale for charts read against each other");
assert.match(trend, /Math\.max\(dataMax, threshold \?\? dataMax, yMax \?\? dataMax\)/, "the shared scale only ever raises the y axis: data above it is never clipped");

// ── BarChart ──
const barFacade = read("./bar-chart.tsx");
const bar = read("./bar-chart.recharts.tsx");
assert.match(bar, /<span>\{\(item\.payload as \{ label: string \}\)\.label\}<\/span>/, "the bar tooltip names the bar by its label, never by the series key");
assert.match(barFacade, /defaultColor = "var\(--accent-presence\)"/, "BarChart keeps its default colour");
assert.match(bar, /radius=\{\[4, 4, 0, 0\]\}/, "bars round at the data end and stay square at the baseline");
assert.match(bar, /maxBarSize=\{24\}/, "bars are never thicker than 24px");
assert.match(barFacade, /ariaLabel \?\? summarizeBars\(/, "BarChart writes its own summary when the caller gives none");

// ── DonutChart ──
const donutFacade = read("./donut-chart.tsx");
const donut = read("./donut-chart.recharts.tsx");
assert.match(donutFacade, /thickness = 22/, "DonutChart keeps its ring thickness");
assert.match(donut, /<Pie\b/, "DonutChart renders a Recharts Pie");
assert.match(donut, /innerRadius/, "the Pie has an inner radius (the donut hole)");
assert.match(donut, /paddingAngle=/, "parts are separated by a gap in the surface");
assert.match(donut, /stroke="none"/, "no stroke is drawn around a part");
assert.match(donutFacade, /ariaLabel \?\? summarizeDonut\(/, "DonutChart writes its own summary when the caller gives none");

// ── States ──
const states = read("./chart-states.tsx");
assert.doesNotMatch(states, /from "recharts"/, "the states load without Recharts");
assert.match(states, /role="status"/, "empty and loading are announced politely");
assert.match(states, /role="alert"/, "an error is announced");
assert.match(states, /onRetry/, "an error offers Retry");
assert.match(states, /No data yet/, "the empty state says what is missing");
assert.match(states, /Check back after the next session\./, "the empty state ends with a next step");
assert.match(states, /props\.emptyHeadline \?\? emptyHeadline/, "a caller can say what is missing in its own words");

// ── Styles ──
const css = read("../../../styles/charts.css");
assert.match(css, /\.cave-chart \.recharts-surface:focus-visible[\s\S]{0,120}?outline: 2px solid var\(--ring-focus\)/, "the plot keeps a focus ring");
assert.match(css, /\.cave-chart-tooltip \{[\s\S]{0,700}?font-variant-numeric: tabular-nums/, "tooltip figures are tabular");
assert.match(css, /\.cave-chart \{[\s\S]{0,300}?font-variant-numeric: tabular-nums/, "axis figures are tabular");
assert.doesNotMatch(css, /#[0-9a-fA-F]{3,8}\b/, "the chart sheet names no colour of its own, not even to match a Recharts default");
const globals = readFileSync(new URL("../../../app/globals.css", import.meta.url), "utf8");
assert.doesNotMatch(globals, /charts\.css/, "the chart sheet is imported by the chart base, never globals.css");
assert.match(read("../chart.tsx"), /import "@\/styles\/charts\.css";/, "the chart base imports its own sheet");

console.log("charts.test.ts: ok");
