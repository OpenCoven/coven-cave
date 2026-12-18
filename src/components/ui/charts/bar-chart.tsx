"use client";

import dynamic from "next/dynamic";

import { ChartLoading, chartStateFor, type ChartStateProps } from "./chart-states";
import { summarizeBars } from "./chart-summary";

export type BarDatum = { label: string; value: number; color?: string };

export type BarChartProps = {
  data: BarDatum[];
  height?: number;
  defaultColor?: string;
  /** The chart's text summary for assistive technology. Derived from the data when omitted. */
  ariaLabel?: string;
  /** Formats a value in the tooltip and the derived summary. */
  formatValue?: (value: number) => string;
} & ChartStateProps;

// The Recharts body loads on first render, so importing this file costs a
// route nothing until a bar chart is actually drawn.
const BarChartBody = dynamic(() => import("./bar-chart.recharts"), {
  ssr: false,
  loading: () => <ChartLoading subject="bar chart" />,
});

/**
 * Categorical bar chart. Each datum may carry its own color; otherwise the
 * shared `defaultColor` (a CSS custom property) is used.
 */
export function BarChart({
  data,
  height = 160,
  defaultColor = "var(--accent-presence)",
  ariaLabel,
  formatValue,
  ...state
}: BarChartProps) {
  const stateView = chartStateFor(data.length === 0, state);
  return (
    <div className="cave-chart-frame cave-chart-frame--bar" style={{ height }}>
      {stateView ?? (
        <BarChartBody
          data={data}
          height={height}
          defaultColor={defaultColor}
          summary={ariaLabel ?? summarizeBars(data, formatValue)}
          formatValue={formatValue}
        />
      )}
    </div>
  );
}
