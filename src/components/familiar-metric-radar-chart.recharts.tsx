"use client";

/**
 * The four thread metrics as a shape: the latest period with reports, filled,
 * over the one before it, as a dashed outline. Each axis runs 0 to 100 from
 * the centre. The metric rows beside the chart carry the same numbers as text.
 *
 * A chart body: loaded with next/dynamic from familiar-signal-charts.tsx.
 */

import { useMemo } from "react";
import { PolarAngleAxis, PolarGrid, PolarRadiusAxis, Radar, RadarChart } from "recharts";

import {
  ChartContainer,
  ChartKey,
  ChartTooltip,
  ChartTooltipContent,
  chartA11yProps,
  chartColor,
  useChartMotion,
  type ChartConfig,
} from "@/components/ui/chart";
import type { MetricRadar } from "@/lib/familiar-signal-chart-data";

export const METRIC_RADAR_HEIGHT = 176;

const PREVIOUS_DASH = "4 3";

function LatestMark() {
  return (
    <svg className="fa-metric-radar__sample" viewBox="0 0 22 8" aria-hidden>
      <line x1={1} y1={4} x2={21} y2={4} stroke={chartColor("latest")} strokeWidth={2} strokeLinecap="round" />
    </svg>
  );
}

function PreviousMark() {
  return (
    <svg className="fa-metric-radar__sample" viewBox="0 0 22 8" aria-hidden>
      <line x1={1} y1={4} x2={21} y2={4} stroke={chartColor("previous")} strokeWidth={2} strokeDasharray={PREVIOUS_DASH} />
    </svg>
  );
}

type AxisTickProps = { x?: number | string; y?: number | string; textAnchor?: string; payload?: { value?: string } };

/** A metric's name on its axis, on two lines so the side labels fit a phone. */
function MetricTick({ x = 0, y = 0, textAnchor, payload }: AxisTickProps) {
  const name = payload?.value ?? "";
  // Break at the first space, or after the first hyphen ("File-" / "finding").
  const space = name.indexOf(" ");
  const hyphen = name.indexOf("-");
  const lines =
    space !== -1
      ? [name.slice(0, space), name.slice(space + 1)]
      : hyphen !== -1
        ? [name.slice(0, hyphen + 1), name.slice(hyphen + 1)]
        : [name];
  const anchor = textAnchor === "start" || textAnchor === "end" ? textAnchor : "middle";
  // Top and bottom labels grow away from the plot; side labels centre on their axis.
  const above = anchor === "middle" && Number(y) < METRIC_RADAR_HEIGHT / 2;
  const first = anchor !== "middle" ? -(lines.length - 1) * 6 + 4 : above ? -(lines.length - 1) * 12 : 10;
  return (
    <text x={x} y={Number(y) + first} textAnchor={anchor} className="fa-metric-radar__tick">
      {lines.map((line, index) => (
        <tspan key={line} x={x} dy={index === 0 ? 0 : 12}>
          {line}
        </tspan>
      ))}
    </text>
  );
}

export default function MetricRadarChartBody({ radar, summary }: { radar: MetricRadar; summary: string }) {
  const motion = useChartMotion();
  const compared = radar.previousLabel !== null;
  const config = useMemo<ChartConfig>(
    () => ({
      latest: { label: `Latest: ${radar.latestLabel}`, color: "var(--chart-1)", icon: LatestMark },
      ...(radar.previousLabel !== null
        ? { previous: { label: `Before: ${radar.previousLabel}`, color: "var(--text-muted)", icon: PreviousMark } }
        : {}),
    }),
    [radar.latestLabel, radar.previousLabel],
  );

  return (
    <div className="fa-metric-radar__body">
      <ChartContainer config={config} height={METRIC_RADAR_HEIGHT} className="fa-metric-radar__chart">
        <RadarChart data={radar.rows} outerRadius="64%" margin={{ top: 8, right: 8, bottom: 8, left: 8 }} {...chartA11yProps(summary)}>
          <PolarGrid />
          <PolarAngleAxis dataKey="metric" tick={<MetricTick />} />
          <PolarRadiusAxis domain={[0, 100]} tickCount={5} tick={false} axisLine={false} />
          <ChartTooltip cursor={false} content={<ChartTooltipContent indicator="line" />} />
          {compared ? (
            <Radar
              dataKey="previous"
              stroke={chartColor("previous")}
              strokeWidth={2}
              strokeDasharray={PREVIOUS_DASH}
              fill="none"
              {...motion}
            />
          ) : null}
          <Radar
            dataKey="latest"
            stroke={chartColor("latest")}
            strokeWidth={2}
            fill={chartColor("latest")}
            fillOpacity={0.18}
            dot={{ r: 3, strokeWidth: 2 }}
            {...motion}
          />
        </RadarChart>
      </ChartContainer>
      <ChartKey config={config} className="fa-metric-radar__key" />
    </div>
  );
}
