"use client";

import dynamic from "next/dynamic";

import { ChartLoading, chartStateFor, type ChartStateProps } from "./chart-states";
import { summarizeDonut } from "./chart-summary";

export type DonutDatum = { label: string; value: number; color: string };

export type DonutChartProps = {
  data: DonutDatum[];
  size?: number;
  thickness?: number;
  /** The chart's text summary for assistive technology. Derived from the data when omitted. */
  ariaLabel?: string;
  /** Formats a value in the tooltip and the derived summary. */
  formatValue?: (value: number) => string;
  /** Names the parts under the ring. Off by default: most callers print their own legend with values. */
  legend?: boolean;
} & ChartStateProps;

// The Recharts body loads on first render, so importing this file costs a
// route nothing until a donut is actually drawn.
const DonutChartBody = dynamic(() => import("./donut-chart.recharts"), {
  ssr: false,
  loading: () => <ChartLoading subject="donut chart" />,
});

/**
 * Donut chart (a Pie with an inner radius). Each slice color is supplied by the
 * caller (CSS custom properties recommended so it tracks the theme). Print the
 * part names and values beside it, or pass `legend`: a ring of colours alone
 * does not say what each part is.
 */
export function DonutChart({
  data,
  size = 160,
  thickness = 22,
  ariaLabel,
  formatValue,
  legend = false,
  ...state
}: DonutChartProps) {
  const total = data.reduce((sum, d) => sum + d.value, 0);
  const stateView = chartStateFor(total <= 0, state);
  return (
    <div className="cave-chart-frame cave-chart-frame--donut" style={{ height: size }}>
      {stateView ?? (
        <DonutChartBody
          data={data}
          size={size}
          thickness={thickness}
          summary={ariaLabel ?? summarizeDonut(data, formatValue)}
          formatValue={formatValue}
          legend={legend}
        />
      )}
    </div>
  );
}
