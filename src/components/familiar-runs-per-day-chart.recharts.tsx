"use client";

/**
 * Runs per day, and the success rate of those days, for the familiar analytics
 * page. Two plots on one day axis instead of one plot with two y-scales: a
 * count and a percentage share no scale, and lining them up on one would draw
 * a relationship the data does not have.
 *
 * A chart body: loaded with next/dynamic from familiar-runtime-charts.tsx.
 */

import { useId } from "react";
import { Bar, BarChart, CartesianGrid, ComposedChart, Line, Rectangle, XAxis, YAxis, type BarShapeProps } from "recharts";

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
import { topRunKey, type RunDayRow } from "@/lib/familiar-runtime-chart-data";

const RUNS_HEIGHT = 200;
const RATE_HEIGHT = 104;
/** Both plots reserve the same y-axis band, so a day sits at the same x in each. */
const AXIS_WIDTH = 40;
const MARGIN = { top: 8, right: 8, bottom: 0, left: 0 } as const;
/** The rate plot has no x-axis under it, so it keeps room for the 0% label and the lowest point. */
const RATE_MARGIN = { ...MARGIN, bottom: 8 } as const;
/** The surface between two parts of one day's stack. */
const SEGMENT_GAP = 2;

type RunKey = "completed" | "failed" | "cancelled";

// Failed is a state, so it takes the state colour. Completed is the volume the
// reader measures failures against, so it takes the first series colour, not
// success green: red beside green is the pair colour-blind readers lose.
const runsConfig = {
  completed: { label: "Completed", color: "var(--chart-1)" },
  failed: { label: "Failed", color: "var(--color-danger)" },
  cancelled: { label: "Cancelled", color: "var(--text-muted)" },
} satisfies ChartConfig;

const rateConfig = {
  successRate: { label: "Success rate", color: "var(--chart-1)" },
} satisfies ChartConfig;

const rowOf = (payload: unknown): RunDayRow | null => {
  const first = Array.isArray(payload) ? (payload[0] as { payload?: RunDayRow } | undefined) : undefined;
  return first?.payload ?? null;
};

/**
 * One part of a day's stack. The top part takes the rounded data end; every
 * part under it gives up two pixels at its top, so the parts are separated by
 * the surface and not by a stroke. Cancelled runs are hatched as well as grey:
 * grey beside the failure red is close for some readers, and the hatch is the
 * second signal.
 */
function segment(key: RunKey, hatchId: string) {
  return function Segment(props: BarShapeProps) {
    const { x, y, width, height, payload } = props;
    if (!(height > 0) || !(width > 0)) return <g />;
    const isTop = topRunKey(payload as RunDayRow) === key;
    const gap = isTop ? 0 : Math.min(SEGMENT_GAP, Math.max(0, height - 1));
    return (
      <Rectangle
        x={x}
        y={y + gap}
        width={width}
        height={height - gap}
        radius={isTop ? [4, 4, 0, 0] : 0}
        fill={key === "cancelled" ? `url(#${hatchId})` : chartColor(key)}
      />
    );
  };
}

export default function RunsPerDayChartBody({
  rows,
  runsSummary,
  rateSummary,
  showRate,
}: {
  rows: RunDayRow[];
  runsSummary: string;
  rateSummary: string;
  /** False when no day in the window has a settled run, so there is no rate to plot. */
  showRate: boolean;
}) {
  const motion = useChartMotion();
  const hatchId = `fa-run-hatch-${useId().replace(/:/g, "")}`;

  return (
    <div className="fa-run-days">
      <figure className="fa-run-days__plot" data-chart-part="runs">
        <figcaption>Completed, failed and cancelled runs, by UTC day</figcaption>
        <ChartContainer config={runsConfig} height={RUNS_HEIGHT}>
          <BarChart data={rows} margin={MARGIN} {...chartA11yProps(runsSummary)}>
            <defs>
              <pattern id={hatchId} width={6} height={6} patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
                <rect width={6} height={6} fill={chartColor("cancelled")} fillOpacity={0.3} />
                <rect width={2} height={6} fill={chartColor("cancelled")} />
              </pattern>
            </defs>
            <CartesianGrid vertical={false} />
            <XAxis dataKey="label" tickLine={false} axisLine={false} tickMargin={8} minTickGap={16} />
            <YAxis tickLine={false} axisLine={false} width={AXIS_WIDTH} tickCount={4} allowDecimals={false} />
            <ChartTooltip
              cursor
              content={
                <ChartTooltipContent
                  labelFormatter={(_, payload) => {
                    const row = rowOf(payload);
                    if (!row) return null;
                    const rate = row.successRate === null ? "no settled run" : `${row.successRate}% success`;
                    return `${row.label} · ${row.runs} ${row.runs === 1 ? "run" : "runs"} · ${rate}`;
                  }}
                />
              }
            />
            <ChartLegend verticalAlign="top" content={<ChartLegendContent />} />
            <Bar dataKey="completed" stackId="runs" fill={chartColor("completed")} maxBarSize={24} shape={segment("completed", hatchId)} {...motion} />
            <Bar dataKey="failed" stackId="runs" fill={chartColor("failed")} maxBarSize={24} shape={segment("failed", hatchId)} {...motion} />
            <Bar dataKey="cancelled" stackId="runs" fill={chartColor("cancelled")} maxBarSize={24} shape={segment("cancelled", hatchId)} {...motion} />
          </BarChart>
        </ChartContainer>
      </figure>

      {showRate ? (
        <figure className="fa-run-days__plot" data-chart-part="rate">
          <figcaption>Success rate per day, of runs that completed or failed</figcaption>
          <ChartContainer config={rateConfig} height={RATE_HEIGHT}>
            {/* The same band scale as the bars, so each point sits in the middle of its day, under that day's bar. */}
            <ComposedChart data={rows} margin={RATE_MARGIN} {...chartA11yProps(rateSummary)}>
              <CartesianGrid vertical={false} />
              <XAxis dataKey="label" scale="band" hide />
              <YAxis
                tickLine={false}
                axisLine={false}
                width={AXIS_WIDTH}
                domain={[0, 100]}
                ticks={[0, 50, 100]}
                interval={0}
                tickFormatter={(value: number) => `${value}%`}
              />
              <ChartTooltip
                cursor
                content={
                  <ChartTooltipContent
                    indicator="line"
                    labelFormatter={(_, payload) => rowOf(payload)?.label ?? null}
                    valueFormatter={(value) => `${value}%`}
                  />
                }
              />
              {/* A day with no settled run has no rate: the line breaks there and no point is drawn. */}
              <Line
                dataKey="successRate"
                type="linear"
                connectNulls={false}
                stroke={chartColor("successRate")}
                strokeWidth={2}
                // The base draws a point as a ring of the series colour around the surface.
                dot={{ r: 4, strokeWidth: 2 }}
                activeDot={{ r: 5, strokeWidth: 2 }}
                {...motion}
              />
            </ComposedChart>
          </ChartContainer>
        </figure>
      ) : (
        <p className="fa-run-days__note">No day in this window has a run that completed or failed, so there is no success rate to plot.</p>
      )}
    </div>
  );
}
