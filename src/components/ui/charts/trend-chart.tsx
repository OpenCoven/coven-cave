"use client";

import dynamic from "next/dynamic";

import { ChartLoading, chartStateFor, type ChartStateProps } from "./chart-states";
import { summarizeTrend } from "./chart-summary";

export type TrendPoint = { x: number; y: number };
export type TrendSeries = { id: string; label: string; color: string; points: TrendPoint[] };

export type TrendChartProps = {
  series: TrendSeries[];
  height?: number;
  threshold?: number;
  /**
   * The least the y scale reaches. Charts that are read against each other,
   * such as the slides of one carousel, pass the same value so equal heights
   * mean equal counts.
   */
  yMax?: number;
  fill?: boolean;
  /** The chart's text summary for assistive technology. Derived from the data when omitted. */
  ariaLabel?: string;
  /** Formats an x value for the tooltip heading. Without it the tooltip has no heading. */
  formatX?: (x: number) => string;
  /** Formats a y value in the tooltip and the derived summary. */
  formatY?: (y: number) => string;
  /** Names the series under the plot. On by default for two or more series. */
  legend?: boolean;
  /** Reports the hovered point's index, or null when the pointer leaves. */
  onActiveIndexChange?: (index: number | null) => void;
} & ChartStateProps;

// The Recharts body loads on first render, so importing this file costs a
// route nothing until a trend is actually drawn.
const TrendChartBody = dynamic(() => import("./trend-chart.recharts"), {
  ssr: false,
  loading: () => <ChartLoading subject="trend" />,
});

/**
 * Multi-series trend: a line per series, an optional area wash under each, and
 * an optional horizontal threshold (an SLA floor, a spend limit). Colours come
 * from the caller as CSS custom properties, so the chart repaints with the
 * theme.
 */
export function TrendChart({
  series,
  height = 160,
  threshold,
  yMax,
  fill = true,
  ariaLabel,
  formatX,
  formatY,
  legend,
  onActiveIndexChange,
  ...state
}: TrendChartProps) {
  const pointCount = series.reduce((sum, s) => sum + s.points.length, 0);
  const stateView = chartStateFor(pointCount < 2, state, "No trend data yet");
  return (
    <div className="cave-chart-frame cave-chart-frame--trend" style={{ height }}>
      {stateView ?? (
        <TrendChartBody
          series={series}
          height={height}
          threshold={threshold}
          yMax={yMax}
          fill={fill}
          summary={ariaLabel ?? summarizeTrend(series, { threshold, format: formatY })}
          formatX={formatX}
          formatY={formatY}
          legend={legend ?? series.length >= 2}
          onActiveIndexChange={onActiveIndexChange}
        />
      )}
    </div>
  );
}
