"use client";

import dynamic from "next/dynamic";

import {
  readWeekBars,
  weekBars,
  weekBarsSummary,
  type TrendPoint,
  type WeekMeasure,
} from "@/lib/daily-report-day";

// Recharts loads when the graphs view first opens, never with the page.
const WeekBarsBody = dynamic(() => import("./daily-report-week-bars.recharts"), {
  ssr: false,
  loading: () => null,
});

const TITLE: Record<WeekMeasure, string> = { merges: "MERGES", sessions: "SESSIONS" };

/**
 * One count across the trailing week, as seven bars under its own figures.
 * Merges and sessions get a chart each: they are different things on
 * different scales, so they never share an axis.
 */
export function WeekBars({ trend, measure }: { trend: TrendPoint[]; measure: WeekMeasure }) {
  const bars = weekBars(trend, measure);
  const reading = readWeekBars(bars);
  return (
    <div className="drd-car-week" data-measure={measure}>
      <div className="drd-car-week-head">
        <span className="drd-car-week-name">{TITLE[measure]}</span>
        <span className="drd-car-week-figures">
          {reading.counted === 0 ? (
            "no count"
          ) : (
            <>
              <b>{reading.peak.toLocaleString()}</b> peak · <b>{reading.today === null ? "—" : reading.today.toLocaleString()}</b> today
            </>
          )}
        </span>
      </div>
      <div className="drd-car-week-plot">
        <WeekBarsBody bars={bars} measure={measure} summary={weekBarsSummary(bars, measure)} />
      </div>
    </div>
  );
}

/** How many of the week's days have no count, in words; null when every day has one. */
export function weekGapNote(trend: TrendPoint[]): string | null {
  const noReport = trend.filter((point) => !point.hasReport).length;
  const noMerges = trend.filter((point) => point.hasReport && !point.mergesKnown).length;
  const parts: string[] = [];
  if (noReport > 0) parts.push(`${noReport} ${noReport === 1 ? "day" : "days"} without a report`);
  if (noMerges > 0) parts.push(`${noMerges} without a merge count`);
  return parts.length > 0 ? parts.join(" · ") : null;
}
