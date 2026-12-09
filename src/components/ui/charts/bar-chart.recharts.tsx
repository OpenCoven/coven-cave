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
        {/* One series, so the row names the bar by its own label (the day, the
            category) beside its value. The series key would only say "value". */}
        <ChartTooltip
          cursor
          content={
            <ChartTooltipContent
              hideIndicator
              hideLabel
              formatter={(value, _name, item) => (
                <div className="cave-chart-tooltip__item">
                  <div className="cave-chart-tooltip__name">
                    <span>{(item.payload as { label: string }).label}</span>
                  </div>
                  <span className="cave-chart-tooltip__value">
                    {formatValue ? formatValue(Number(value)) : Number(value).toLocaleString()}
                  </span>
                </div>
              )}
            />
          }
        />
        {/* 4px rounded data end, square at the baseline, and never wider than 24px. */}
        <Bar dataKey="value" radius={[4, 4, 0, 0]} maxBarSize={24} {...motion} />
      </RechartsBarChart>
    </ChartContainer>
  );
}
