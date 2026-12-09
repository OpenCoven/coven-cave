"use client";

import { useMemo } from "react";
import { Area, ComposedChart, Line, ReferenceLine, XAxis, YAxis } from "recharts";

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

import type { TrendSeries } from "./trend-chart";

type Row = { x: number } & Record<string, number>;

/** Series are keyed by position: an id can hold characters a data key or a CSS name cannot. */
const keyOf = (index: number) => `s${index}`;

export default function TrendChartBody({
  series,
  height,
  threshold,
  yMax,
  fill,
  summary,
  formatX,
  formatY,
  legend,
  onActiveIndexChange,
}: {
  series: TrendSeries[];
  height: number;
  threshold?: number;
  yMax?: number;
  fill: boolean;
  summary: string;
  formatX?: (x: number) => string;
  formatY?: (y: number) => string;
  legend: boolean;
  onActiveIndexChange?: (index: number | null) => void;
}) {
  const motion = useChartMotion();

  const config = useMemo<ChartConfig>(
    () => Object.fromEntries(series.map((s, index) => [keyOf(index), { label: s.label, color: s.color }])),
    [series],
  );

  // One row per x, so a single tooltip reads every series at that position.
  const rows = useMemo<Row[]>(() => {
    const byX = new Map<number, Row>();
    series.forEach((s, index) => {
      for (const point of s.points) {
        const row = byX.get(point.x) ?? ({ x: point.x } as Row);
        row[keyOf(index)] = point.y;
        byX.set(point.x, row);
      }
    });
    return [...byX.values()].sort((a, b) => a.x - b.x);
  }, [series]);

  return (
    <ChartContainer config={config} height={height} className="cave-chart--trend">
      <ComposedChart
        data={rows}
        margin={{ top: 8, right: 8, bottom: 8, left: 8 }}
        onMouseMove={
          onActiveIndexChange
            ? (state) => {
                const index = state.isTooltipActive ? Number(state.activeTooltipIndex) : NaN;
                onActiveIndexChange(Number.isFinite(index) ? index : null);
              }
            : undefined
        }
        onMouseLeave={onActiveIndexChange ? () => onActiveIndexChange(null) : undefined}
        {...chartA11yProps(summary)}
      >
        <XAxis dataKey="x" type="number" domain={["dataMin", "dataMax"]} hide />
        <YAxis
          hide
          domain={[
            (dataMin: number) => Math.min(0, dataMin),
            (dataMax: number) => Math.max(dataMax, threshold ?? dataMax, yMax ?? dataMax) || 1,
          ]}
        />
        <ChartTooltip
          cursor
          content={
            <ChartTooltipContent
              indicator="line"
              hideLabel={!formatX}
              labelFormatter={(_, payload) => (formatX ? formatX(Number(payload[0]?.payload?.x)) : null)}
              valueFormatter={formatY ? (value) => formatY(Number(value)) : undefined}
            />
          }
        />
        {threshold != null ? (
          <ReferenceLine y={threshold} className="cave-chart__threshold" ifOverflow="extendDomain" />
        ) : null}
        {series.map((s, index) =>
          fill ? (
            <Area
              key={s.id}
              dataKey={keyOf(index)}
              type="monotone"
              stroke={chartColor(keyOf(index))}
              strokeWidth={2}
              fill={chartColor(keyOf(index))}
              fillOpacity={0.1}
              dot={false}
              activeDot={{ r: 4, strokeWidth: 2, stroke: "var(--bg-raised)" }}
              connectNulls
              {...motion}
            />
          ) : (
            <Line
              key={s.id}
              dataKey={keyOf(index)}
              type="monotone"
              stroke={chartColor(keyOf(index))}
              strokeWidth={2}
              dot={false}
              activeDot={{ r: 4, strokeWidth: 2, stroke: "var(--bg-raised)" }}
              connectNulls
              {...motion}
            />
          ),
        )}
        {legend ? <ChartLegend content={<ChartLegendContent />} /> : null}
      </ComposedChart>
    </ChartContainer>
  );
}
