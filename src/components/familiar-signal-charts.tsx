"use client";

/**
 * The Confidence panel's charts on the familiar analytics page: the four
 * thread metrics over time, the latest period against the one before it, and
 * context pressure across the window's reports.
 *
 * These are the light halves. Each chart's Recharts body loads on first
 * render. Every chart draws the trend buckets and confidence counts the page
 * already derived: no period is bucketed again, and none is filled in.
 */

import dynamic from "next/dynamic";
import { useMemo } from "react";

import { ChartLoading } from "@/components/ui/charts/chart-states";
import { Disclosure, DisclosureSection, disclosureCount } from "@/components/ui/disclosure";
import {
  SIGNAL_METRICS,
  buildMetricRadar,
  buildPressureRows,
  buildSignalTrendRows,
  hasSignalTrend,
  summarizeMetricRadar,
  summarizePressure,
  summarizeSignalTrend,
} from "@/lib/familiar-signal-chart-data";
import type { SignalTrends } from "@/lib/signal-trends";
import type { ContextPressure } from "@/lib/thread-self-report";
// The chart block and its data table are laid out by the runtime charts' sheet.
import "@/styles/familiar-runtime-charts.css";
import "@/styles/familiar-signal-charts.css";

const SignalTrendChartBody = dynamic(() => import("./familiar-signal-trend-chart.recharts"), {
  ssr: false,
  loading: () => <ChartLoading subject="thread metrics over time" />,
});

const MetricRadarChartBody = dynamic(() => import("./familiar-metric-radar-chart.recharts"), {
  ssr: false,
  loading: () => <ChartLoading subject="latest thread metrics" />,
});

const ContextPressureChartBody = dynamic(() => import("./familiar-context-pressure-chart.recharts"), {
  ssr: false,
  loading: () => <ChartLoading subject="context pressure" />,
});

/**
 * The four thread metrics per day or week of the window, one line each.
 * Renders nothing until reports land in two periods: the caller says so in
 * words instead, because one point is not a trend.
 */
export function SignalTrendChart({ trends }: { trends: SignalTrends }) {
  const rows = useMemo(() => buildSignalTrendRows(trends), [trends]);
  const measured = useMemo(() => rows.filter((row) => row.count > 0), [rows]);
  if (!hasSignalTrend(trends)) return null;
  const unit = trends.granularity;

  return (
    <div className="fa-chart-block fa-signal-trend-block" data-testid="signal-trend" data-unit={unit}>
      <figure className="fa-signal-trend__figure">
        <div className="fa-signal-trend__frame">
          <SignalTrendChartBody rows={rows} summary={summarizeSignalTrend(trends)} />
        </div>
        <figcaption>
          Each metric per {unit}, out of 100, oldest to newest. A point is a {unit} with reports.
        </figcaption>
      </figure>
      <Disclosure summary="Data table" preview={disclosureCount(measured.length, unit)}>
        <DisclosureSection>
          {/* Seven columns do not fit a phone, so the table scrolls inside its
              own region, which takes focus so the arrow keys can move it. */}
          <div
            className="fa-signal-trend__table"
            role="region"
            aria-label={`Thread metrics per ${unit}, as a table`}
            tabIndex={0}
          >
            <table className="fa-chart-table">
              <thead>
                <tr>
                  <th scope="col">{unit === "week" ? "Week (UTC)" : "Day (UTC)"}</th>
                  <th scope="col">Reports</th>
                  {SIGNAL_METRICS.map((metric) => (
                    <th key={metric.key} scope="col">
                      {metric.label}
                    </th>
                  ))}
                  <th scope="col">Weighted score</th>
                </tr>
              </thead>
              <tbody>
                {measured.map((row) => (
                  <tr key={row.key}>
                    <th scope="row">{row.label}</th>
                    <td>{row.count}</td>
                    {SIGNAL_METRICS.map((metric) => (
                      <td key={metric.key}>{row[metric.key]}</td>
                    ))}
                    <td>{row.score}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </DisclosureSection>
      </Disclosure>
    </div>
  );
}

/**
 * The latest period with reports against the one before it, as a radar. The
 * metric rows the caller renders beside it hold the same numbers as text.
 * Renders nothing when the window has no report.
 */
export function MetricRadarChart({ trends }: { trends: SignalTrends }) {
  const radar = useMemo(() => buildMetricRadar(trends), [trends]);
  if (!radar) return null;
  return (
    <figure
      className="fa-metric-radar"
      data-testid="metric-radar"
      data-compared={radar.previousLabel === null ? "false" : "true"}
    >
      <figcaption>
        {radar.previousLabel === null
          ? `Latest ${radar.unit} with reports. An earlier one appears here once it has reports.`
          : `Latest ${radar.unit} with reports against the one before it`}
      </figcaption>
      <div className="fa-metric-radar__frame">
        <MetricRadarChartBody radar={radar} summary={summarizeMetricRadar(radar)} />
      </div>
    </figure>
  );
}

/** Context pressure counts as bars, each against all the reports in the window. */
export function ContextPressureChart({ counts }: { counts: Record<ContextPressure, number> }) {
  const rows = useMemo(() => buildPressureRows(counts), [counts]);
  return (
    <div className="fa-pressure" data-testid="context-pressure">
      <ContextPressureChartBody rows={rows} summary={summarizePressure(rows)} />
    </div>
  );
}
