"use client";

/**
 * The runtime performance charts on the familiar analytics page: runs per day
 * with their success rate, and success rate by model and by harness.
 *
 * These are the light halves. Each chart's Recharts body loads on first
 * render, so opening the analytics page costs nothing until Runtime
 * performance is opened. Every chart here draws the execution analytics window
 * as it arrived: no day is bucketed on the client, and no rate is filled in.
 */

import dynamic from "next/dynamic";
import { useMemo } from "react";

import { Button } from "@/components/ui/button";
import { ChartEmpty, ChartLoading } from "@/components/ui/charts/chart-states";
import { Disclosure, DisclosureSection, disclosureCount } from "@/components/ui/disclosure";
import type { FamiliarExecutionDay, FamiliarExecutionSlice } from "@/lib/familiar-execution-analytics";
import {
  buildRunDayRows,
  buildSliceRows,
  runDayTotals,
  summarizeRunDays,
  summarizeSlices,
  summarizeSuccessRate,
} from "@/lib/familiar-runtime-chart-data";
import "@/styles/familiar-runtime-charts.css";

const RunsPerDayChartBody = dynamic(() => import("./familiar-runs-per-day-chart.recharts"), {
  ssr: false,
  loading: () => <ChartLoading subject="runs per day" />,
});

const RuntimeSlicesChartBody = dynamic(() => import("./familiar-runtime-slices-chart.recharts"), {
  ssr: false,
  loading: () => <ChartLoading subject="success rate by slice" />,
});

/**
 * Runs per UTC day as stacked bars, with the success rate of each day on its
 * own strip underneath.
 *
 * `days` is the window's own series. Only the 7-day and 14-day windows carry
 * one; for the others the chart says so and offers the 14-day window, instead
 * of bucketing a series the server did not send.
 */
export function RunsPerDayChart({
  days,
  windowTitle,
  onShowDaily,
}: {
  days: readonly FamiliarExecutionDay[] | undefined;
  /** The selected window in words: "Last 8 weeks". */
  windowTitle: string;
  /** Switches the page to a window that has a day series. */
  onShowDaily?: () => void;
}) {
  const rows = useMemo(() => (days ? buildRunDayRows(days) : []), [days]);
  const totals = useMemo(() => runDayTotals(rows), [rows]);
  const showRate = rows.some((row) => row.successRate !== null);

  if (!days) {
    return (
      <div className="fa-run-days__frame" data-testid="runs-per-day" data-state="no-series">
        <ChartEmpty
          headline="Runs per day covers 7 and 14 days"
          hint={`${windowTitle} is not split by day. Switch to the last 14 days to see runs per day.`}
          action={
            onShowDaily ? (
              <Button size="xs" onClick={onShowDaily}>
                Show last 14 days
              </Button>
            ) : undefined
          }
        />
      </div>
    );
  }

  if (totals.runs === 0) {
    return (
      <div className="fa-run-days__frame" data-testid="runs-per-day" data-state="empty">
        <ChartEmpty
          headline="No runs on these days"
          hint="Run this familiar in Chat or Board. Each run appears on the day it finished."
        />
      </div>
    );
  }

  return (
    <div className="fa-chart-block" data-testid="runs-per-day" data-state="ready">
      <div className="fa-run-days__frame">
        <RunsPerDayChartBody
          rows={rows}
          runsSummary={summarizeRunDays(rows)}
          rateSummary={summarizeSuccessRate(rows)}
          showRate={showRate}
        />
      </div>
      <Disclosure summary="Data table" preview={disclosureCount(rows.length, "day")}>
        <DisclosureSection>
          <table className="fa-chart-table">
            <thead>
              <tr>
                <th scope="col">Day (UTC)</th>
                <th scope="col">Completed</th>
                <th scope="col">Failed</th>
                <th scope="col">Cancelled</th>
                <th scope="col">Success rate</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.date}>
                  <th scope="row">{row.label}</th>
                  <td>{row.completed}</td>
                  <td>{row.failed}</td>
                  <td>{row.cancelled}</td>
                  <td>{row.successRate === null ? "No settled run" : `${row.successRate}%`}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </DisclosureSection>
      </Disclosure>
    </div>
  );
}

/**
 * Success rate for each model or harness in the window, one bar per slice.
 * Renders nothing when the window has no slice of this kind.
 */
export function RuntimeSlicesChart({
  label,
  subject,
  slices,
}: {
  /** The group's heading: "Models". */
  label: string;
  /** What one row is, in lower case, for the summary: "model". */
  subject: string;
  slices: readonly FamiliarExecutionSlice[];
}) {
  const rows = useMemo(() => buildSliceRows(slices), [slices]);
  if (rows.length === 0) return null;

  return (
    <div className="fa-feedback-group fa-chart-block" data-testid={`runtime-slices-${subject}`}>
      <h3 className="fa-feedback-group__label">{label}</h3>
      <RuntimeSlicesChartBody rows={rows} summary={summarizeSlices(subject, rows)} />
      {/* The chart is one image to assistive technology, so each row is also a list item. */}
      <ul className="sr-only">
        {rows.map((row) => (
          <li key={row.key}>{row.sentence}</li>
        ))}
      </ul>
      <Disclosure summary="Data table" preview={disclosureCount(rows.length, "row")}>
        <DisclosureSection>
          <table className="fa-chart-table">
            <thead>
              <tr>
                <th scope="col">{label}</th>
                <th scope="col">Success</th>
                <th scope="col">Attempts</th>
                <th scope="col">Median duration</th>
                <th scope="col">Provider</th>
                <th scope="col">Reported as</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.key}>
                  <th scope="row">{row.name}</th>
                  <td>{row.rateText}</td>
                  <td>{row.lowSample ? `${row.attempts} (small sample)` : row.attempts}</td>
                  <td>{row.durationText}</td>
                  <td>{row.provider ?? "Unreported"}</td>
                  <td>{row.spellings}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </DisclosureSection>
      </Disclosure>
    </div>
  );
}
