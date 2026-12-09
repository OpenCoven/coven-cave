"use client";

/**
 * The session pulse in the analytics stat band: sessions across the page's
 * time window as an area chart. This is the light half; the Recharts body
 * loads on first render.
 *
 * The series is read off the activity lattice (src/lib/session-pulse-series.ts),
 * so the pulse and the year grid in the activity detail cannot disagree.
 */

import dynamic from "next/dynamic";

import { ChartLoading } from "@/components/ui/charts/chart-states";
import type { PulseDay } from "@/lib/session-pulse";
import { summarizePulse, type PulseSeries } from "@/lib/session-pulse-series";
import "@/styles/familiar-pulse-chart.css";

/** Sized to the stat tile: a little taller than the bars it replaces. */
const PULSE_CHART_HEIGHT = 48;

const PulseChartBody = dynamic(() => import("./familiar-pulse-chart.recharts"), {
  ssr: false,
  loading: () => <ChartLoading subject="session pulse" />,
});

export function PulseChart({
  series,
  onSelectDay,
  selectedDayKey = null,
}: {
  series: PulseSeries;
  /** Filters the recent sessions to a day. Only offered when the points are days. */
  onSelectDay?: (day: PulseDay) => void;
  selectedDayKey?: string | null;
}) {
  const selectable = Boolean(onSelectDay) && series.unit === "day";

  if (series.total === 0) {
    return (
      <p className="fa-pulse-chart__empty" role="status" data-testid="pulse-chart" data-state="empty">
        No sessions in the {series.span}. Start a chat with this familiar and it appears here.
      </p>
    );
  }

  return (
    <div className="fa-pulse-chart" data-testid="pulse-chart" data-state="ready" data-unit={series.unit}>
      <PulseChartBody
        points={series.points}
        height={PULSE_CHART_HEIGHT}
        summary={summarizePulse(series, selectable)}
        selectedKey={selectedDayKey}
        onSelect={selectable ? (point) => { if (point.day) onSelectDay?.(point.day); } : undefined}
      />
    </div>
  );
}
