"use client";

import { useMemo } from "react";
import { Bar, BarChart as RechartsBarChart, XAxis, YAxis } from "recharts";

import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  chartA11yProps,
  chartColor,
  useChartMotion,
  type ChartConfig,
} from "@/components/ui/chart";

import type { BarDatum } from "./bar-chart";

export default function BarChartBody({
  data,
  height,
  defaultColor,
  summary,
  formatValue,
}: {
  data: BarDatum[];
  height: number;
  defaultColor: string;
  summary: string;
  formatValue?: (value: number) => string;
}) {
  const motion = useChartMotion();
  const config = useMemo<ChartConfig>(() => ({ value: { label: "Value", color: defaultColor } }), [defaultColor]);
  // A datum's own colour rides on the row as `fill`, which Recharts applies to that bar.
  const rows = useMemo(
    () => data.map((d) => ({ label: d.label, value: d.value, fill: d.color ?? chartColor("value") })),
    [data],
  );

  return (
    <ChartContainer config={config} height={height} className="cave-chart--bar">
      <RechartsBarChart data={rows} margin={{ top: 8, right: 4, bottom: 0, left: 4 }} {...chartA11yProps(summary)}>
        <XAxis dataKey="label" tickLine={false} axisLine={false} tickMargin={4} height={18} tick={{ fontSize: 10 }} />
        <YAxis hide domain={[0, (dataMax: number) => dataMax || 1]} />
        <ChartTooltip
          cursor
          content={
            <ChartTooltipContent
              hideIndicator
              nameKey="label"
              labelKey="label"
              hideLabel
              valueFormatter={formatValue ? (value) => formatValue(Number(value)) : undefined}
            />
          }
        />
        {/* 4px rounded data end, square at the baseline, and never wider than 24px. */}
        <Bar dataKey="value" radius={[4, 4, 0, 0]} maxBarSize={24} {...motion} />
      </RechartsBarChart>
    </ChartContainer>
  );
}
