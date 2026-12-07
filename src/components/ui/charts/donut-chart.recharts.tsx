"use client";

import { useMemo } from "react";
import { Pie, PieChart } from "recharts";

import {
  ChartContainer,
  ChartLegend,
  ChartLegendContent,
  ChartTooltip,
  ChartTooltipContent,
  chartA11yProps,
  chartColor,
  useChartMotion,
  type ChartConfig,
} from "@/components/ui/chart";

import type { DonutDatum } from "./donut-chart";

/** Parts are keyed by position: a label can hold characters a CSS name cannot. */
const keyOf = (index: number) => `p${index}`;

export default function DonutChartBody({
  data,
  size,
  thickness,
  summary,
  formatValue,
  legend,
}: {
  data: DonutDatum[];
  size: number;
  thickness: number;
  summary: string;
  formatValue?: (value: number) => string;
  legend: boolean;
}) {
  const motion = useChartMotion();
  const total = data.reduce((sum, d) => sum + d.value, 0);

  const config = useMemo<ChartConfig>(
    () => Object.fromEntries(data.map((d, index) => [keyOf(index), { label: d.label, color: d.color }])),
    [data],
  );
  const rows = useMemo(
    () => data.map((d, index) => ({ key: keyOf(index), label: d.label, value: d.value, fill: chartColor(keyOf(index)) })),
    [data],
  );

  // The ring's thickness is fixed in pixels at full size; as a percentage it
  // keeps its proportion when a narrow column shrinks the chart.
  const radius = size / 2;
  const innerRadius = `${Math.max(0, ((radius - thickness) / radius) * 100)}%`;
  const format = formatValue ?? ((value: number) => value.toLocaleString());

  return (
    <ChartContainer config={config} className="cave-chart--donut" data-sized="">
      <PieChart margin={{ top: 2, right: 2, bottom: 2, left: 2 }} {...chartA11yProps(summary)}>
        <ChartTooltip
          content={
            <ChartTooltipContent
              hideLabel
              nameKey="key"
              valueFormatter={(value) => {
                const amount = Number(value);
                return `${format(amount)} (${Math.round((amount / total) * 100)}%)`;
              }}
            />
          }
        />
        {/* A 2-degree gap in the surface separates the parts; no stroke is drawn around them. */}
        <Pie
          data={rows}
          dataKey="value"
          nameKey="key"
          innerRadius={innerRadius}
          outerRadius="100%"
          // The first part starts at twelve o'clock and the rest follow clockwise.
          startAngle={90}
          endAngle={-270}
          paddingAngle={data.length > 1 ? 2 : 0}
          stroke="none"
          {...motion}
        />
        {legend ? <ChartLegend content={<ChartLegendContent nameKey="key" />} /> : null}
      </PieChart>
    </ChartContainer>
  );
}
