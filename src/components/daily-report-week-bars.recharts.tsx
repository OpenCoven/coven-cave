"use client";

import { useMemo } from "react";
import { Bar, BarChart, Rectangle, XAxis, YAxis } from "recharts";

import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  chartA11yProps,
  chartColor,
  useChartMotion,
  type ChartConfig,
} from "@/components/ui/chart";
import { weekCount, type WeekBar, type WeekMeasure } from "@/lib/daily-report-day";

export const WEEK_BARS_HEIGHT = 58;

const SERIES: Record<WeekMeasure, { label: string; color: string }> = {
  merges: { label: "Merges", color: "var(--chart-1)" },
  sessions: { label: "Sessions", color: "var(--chart-2)" },
};

type Row = { day: string; label: string; count: number; text: string; gap: boolean; last: boolean };

type ShapeProps = { x?: number; y?: number; width?: number; height?: number; payload?: Row };

/** A counted day is a bar with a 4px rounded data end. A day with nothing to
 *  count is a dashed outline at the baseline: a gap that reads as a gap, never
 *  as a zero. */
function DayBar(props: ShapeProps) {
  const { x = 0, y = 0, width = 0, height = 0, payload } = props;
  if (payload?.gap) {
    const stub = 7;
    return (
      <rect
        className="drd-car-week-gap"
        x={x + 0.5}
        y={y + height - stub}
        width={Math.max(0, width - 1)}
        height={stub - 0.5}
        rx={2}
      />
    );
  }
  return <Rectangle {...props} radius={[4, 4, 0, 0]} />;
}

type TickProps = { x?: number; y?: number; payload?: { value?: string; index?: number }; lastIndex: number };

/** The report's own day is the last tick, set in the foreground ink. */
function DayTick({ x = 0, y = 0, payload, lastIndex }: TickProps) {
  return (
    <text
      className="drd-car-week-tick"
      data-current={payload?.index === lastIndex || undefined}
      x={x}
      y={y}
      dy={10}
      textAnchor="middle"
    >
      {payload?.value}
    </text>
  );
}

/** Seven days of one count from the trailing week's reports. */
export default function WeekBarsBody({
  bars,
  measure,
  summary,
}: {
  bars: WeekBar[];
  measure: WeekMeasure;
  summary: string;
}) {
  const motion = useChartMotion();
  const config = useMemo<ChartConfig>(() => ({ count: SERIES[measure] }), [measure]);
  const rows = useMemo<Row[]>(
    () =>
      bars.map((bar, index) => ({
        day: bar.day,
        label: bar.label,
        count: bar.value ?? 0,
        text: bar.value === null ? (bar.reason === "no merge count" ? "No merge count" : "No report") : weekCount(measure, bar.value),
        gap: bar.value === null,
        last: index === bars.length - 1,
      })),
    [bars, measure],
  );

  return (
    <ChartContainer config={config} height={WEEK_BARS_HEIGHT} className="drd-car-week-chart">
      <BarChart data={rows} margin={{ top: 4, right: 0, bottom: 0, left: 0 }} barCategoryGap="18%" {...chartA11yProps(summary)}>
        <XAxis
          dataKey="day"
          tickLine={false}
          axisLine={false}
          tickSize={0}
          tickMargin={0}
          height={14}
          interval={0}
          tick={<DayTick lastIndex={rows.length - 1} />}
        />
        <YAxis hide domain={[0, (dataMax: number) => dataMax || 1]} />
        <ChartTooltip
          cursor
          content={
            <ChartTooltipContent
              hideLabel
              hideIndicator
              formatter={(_value, _name, item) => {
                const row = item.payload as Row;
                return (
                  <div className="cave-chart-tooltip__item">
                    <div className="cave-chart-tooltip__name">
                      <span>{row.label}</span>
                    </div>
                    <span className="cave-chart-tooltip__value">{row.text}</span>
                  </div>
                );
              }}
            />
          }
        />
        <Bar dataKey="count" fill={chartColor("count")} maxBarSize={24} shape={<DayBar />} {...motion} />
      </BarChart>
    </ChartContainer>
  );
}
