"use client";

/**
 * The four thread metrics over time, one line each on a shared 0 to 100 scale.
 * Every line has its own dash as well as its own colour, and the key shows
 * both. A point is drawn only where a period has a report; the line between
 * two points crosses the periods that have none.
 *
 * A chart body: loaded with next/dynamic from familiar-signal-charts.tsx.
 */

import { CartesianGrid, Line, LineChart, XAxis, YAxis } from "recharts";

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
import type { SignalTrendRow } from "@/lib/familiar-signal-chart-data";
import { THREAD_METRIC_LABELS, type ThreadMetricKey } from "@/lib/thread-confidence";

export const SIGNAL_TREND_HEIGHT = 148;

/** Fixed order, so a metric keeps its colour and dash wherever it is drawn. */
const SERIES: ReadonlyArray<{ key: ThreadMetricKey; color: string; dash?: string }> = [
  { key: "confidence", color: "var(--chart-1)" },
  { key: "toolReliability", color: "var(--chart-2)", dash: "7 3" },
  { key: "memoryRecall", color: "var(--chart-3)", dash: "2 3" },
  { key: "fileLocatability", color: "var(--chart-4)", dash: "9 3 2 3" },
];

/** The key's mark for a line: a short stroke in that line's colour and dash. */
function strokeSample(key: ThreadMetricKey, dash?: string) {
  return function StrokeSample() {
    return (
      <svg className="fa-signal-trend__sample" viewBox="0 0 22 8" aria-hidden>
        <line x1={1} y1={4} x2={21} y2={4} stroke={chartColor(key)} strokeWidth={2} strokeDasharray={dash} strokeLinecap="round" />
      </svg>
    );
  };
}

const config = Object.fromEntries(
  SERIES.map(({ key, color, dash }) => [key, { label: THREAD_METRIC_LABELS[key], color, icon: strokeSample(key, dash) }]),
) satisfies ChartConfig;

const rowOf = (payload: ReadonlyArray<{ payload?: unknown }> | undefined) =>
  payload?.[0]?.payload as SignalTrendRow | undefined;

export default function SignalTrendChartBody({ rows, summary }: { rows: SignalTrendRow[]; summary: string }) {
  const motion = useChartMotion();
  return (
    <ChartContainer config={config} height={SIGNAL_TREND_HEIGHT} className="fa-signal-trend">
      {/* The right margin holds half of the last period's label, which is centred on the last point. */}
      <LineChart data={rows} margin={{ top: 4, right: 28, bottom: 0, left: 0 }} {...chartA11yProps(summary)}>
        <CartesianGrid vertical={false} />
        <XAxis dataKey="label" tickLine={false} axisLine={false} tickMargin={8} minTickGap={24} interval="preserveStartEnd" />
        {/* Wide enough for "100" in a broader fallback font: SVG text does not clip itself. */}
        <YAxis tickLine={false} axisLine={false} width={38} domain={[0, 100]} ticks={[0, 50, 100]} interval={0} />
        <ChartTooltip
          cursor
          content={
            <ChartTooltipContent
              indicator="line"
              labelFormatter={(_, payload) => {
                const row = rowOf(payload);
                if (!row) return null;
                return `${row.label} · ${row.count} ${row.count === 1 ? "report" : "reports"} · score ${row.score}`;
              }}
            />
          }
        />
        <ChartLegend verticalAlign="top" content={<ChartLegendContent />} />
        {SERIES.map(({ key, dash }) => (
          <Line
            key={key}
            dataKey={key}
            type="linear"
            connectNulls
            stroke={chartColor(key)}
            strokeWidth={2}
            strokeDasharray={dash}
            // A point is a measured period; its ring is solid whatever the line's dash.
            dot={{ r: 3, strokeWidth: 2, strokeDasharray: "none" }}
            activeDot={{ r: 5, strokeWidth: 2, strokeDasharray: "none" }}
            {...motion}
          />
        ))}
      </LineChart>
    </ChartContainer>
  );
}
