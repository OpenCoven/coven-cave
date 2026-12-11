/**
 * Chart data for the Confidence panel on the familiar analytics page: the four
 * thread metrics over time, the latest period against the one before it, and
 * the context-pressure counts.
 *
 * Pure: every row is read off the trend buckets and confidence counts the
 * page already derived. Nothing is bucketed again here, and a period with no
 * report stays empty; no value is filled in for it.
 */

import type { SignalTrends, TrendBucket } from "@/lib/signal-trends";
import { THREAD_METRIC_KEYS, THREAD_METRIC_LABELS, type ThreadMetricKey } from "@/lib/thread-confidence";
import type { ContextPressure } from "@/lib/thread-self-report";

/** One period on the trend chart. A metric is null when the period has no report. */
export type SignalTrendRow = {
  key: string;
  label: string;
  /** Reports that landed in the period. */
  count: number;
  /** Weighted score for the period; null when it has no report. */
  score: number | null;
} & Record<ThreadMetricKey, number | null>;

export const SIGNAL_METRICS: ReadonlyArray<{ key: ThreadMetricKey; label: string }> = THREAD_METRIC_KEYS.map(
  (key) => ({ key, label: THREAD_METRIC_LABELS[key] }),
);

const plural = (count: number, noun: string) => `${count} ${noun}${count === 1 ? "" : "s"}`;

export function buildSignalTrendRows(trends: SignalTrends): SignalTrendRow[] {
  return trends.buckets.map((bucket) => ({
    key: bucket.key,
    label: bucket.label,
    count: bucket.count,
    score: bucket.score,
    confidence: bucket.averages.confidence,
    toolReliability: bucket.averages.toolReliability,
    memoryRecall: bucket.averages.memoryRecall,
    fileLocatability: bucket.averages.fileLocatability,
  }));
}

/** Periods that have at least one report, oldest first. */
function measured(buckets: readonly TrendBucket[]): TrendBucket[] {
  return buckets.filter((bucket) => bucket.count > 0 && bucket.score !== null);
}

/** True when the trend can be drawn as lines: reports in two periods or more. */
export function hasSignalTrend(trends: SignalTrends): boolean {
  return measured(trends.buckets).length >= 2;
}

const metricList = (bucket: TrendBucket) =>
  SIGNAL_METRICS.map(({ key, label }) => `${label} ${bucket.averages[key]}`).join(", ");

/** The trend chart in one paragraph, for assistive technology. */
export function summarizeSignalTrend(trends: SignalTrends): string {
  const unit = trends.granularity;
  const periods = measured(trends.buckets);
  // The scope arrives as a title ("Last 8 weeks", "Everything on record"), so it leads its own sentence.
  const scope = trends.scopeLabel.charAt(0).toUpperCase() + trends.scopeLabel.slice(1);
  const head = `Line chart of four thread metrics per ${unit}, each out of 100. ${scope}: ${plural(
    trends.snapshotCount,
    "report",
  )} in ${plural(periods.length, unit)}.`;
  const latest = periods.at(-1);
  if (!latest) return head;
  const parts = [head, `Latest, ${latest.label}: ${metricList(latest)}. Weighted score ${latest.score}.`];
  const previous = periods.at(-2);
  if (previous && latest.score !== null && previous.score !== null) {
    const delta = latest.score - previous.score;
    parts.push(
      delta === 0
        ? `Unchanged from ${previous.label}.`
        : `${delta > 0 ? "Up" : "Down"} ${Math.abs(delta)} from ${previous.label}.`,
    );
  }
  return parts.join(" ");
}

/** One axis of the radar: a metric in the latest period and in the one before it. */
export type MetricRadarRow = {
  key: ThreadMetricKey;
  metric: string;
  latest: number;
  /** Null when no earlier period has a report. */
  previous: number | null;
};

export type MetricRadar = {
  rows: MetricRadarRow[];
  /** The latest period with a report: "Dec 9" or "wk Dec 7". */
  latestLabel: string;
  /** The closest earlier period with a report; null when there is none. */
  previousLabel: string | null;
  unit: SignalTrends["granularity"];
};

/**
 * The latest period with reports against the closest earlier one: the same
 * two periods the trend verdict and each metric's delta chip compare. Null
 * when no period in the window has a report.
 */
export function buildMetricRadar(trends: SignalTrends): MetricRadar | null {
  const periods = measured(trends.buckets);
  const latest = periods.at(-1);
  if (!latest) return null;
  const previous = periods.at(-2) ?? null;
  return {
    rows: SIGNAL_METRICS.map(({ key, label }) => ({
      key,
      metric: label,
      latest: latest.averages[key] ?? 0,
      previous: previous ? previous.averages[key] : null,
    })),
    latestLabel: latest.label,
    previousLabel: previous?.label ?? null,
    unit: trends.granularity,
  };
}

export function summarizeMetricRadar(radar: MetricRadar): string {
  const head = "Radar chart of four thread metrics, each out of 100,";
  if (radar.previousLabel === null) {
    const values = radar.rows.map((row) => `${row.metric} ${row.latest}`).join(", ");
    return `${head} for ${radar.latestLabel}: ${values}. No earlier ${radar.unit} has a report to compare with.`;
  }
  const values = radar.rows
    .map((row) => `${row.metric} ${row.latest}${row.previous === null ? "" : `, was ${row.previous}`}`)
    .join("; ");
  return `${head} for ${radar.latestLabel} against ${radar.previousLabel}: ${values}.`;
}

export const CONTEXT_PRESSURE_ORDER: readonly ContextPressure[] = ["adequate", "tight", "excess", "critical"];

/** What each context-pressure reading means, in plain words. */
export const CONTEXT_PRESSURE_MEANING: Record<ContextPressure, string> = {
  adequate: "Comfortable context headroom.",
  tight: "Context was near the limit.",
  excess: "More context than needed: wasted budget.",
  critical: "Ran out of context.",
};

export type PressureRow = {
  key: ContextPressure;
  /** "Adequate". */
  label: string;
  count: number;
  /** Share of all reports, 0 to 100, rounded. */
  share: number;
  meaning: string;
};

const capital = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);

export function buildPressureRows(counts: Record<ContextPressure, number>): PressureRow[] {
  const total = CONTEXT_PRESSURE_ORDER.reduce((sum, key) => sum + counts[key], 0);
  return CONTEXT_PRESSURE_ORDER.map((key) => ({
    key,
    label: capital(key),
    count: counts[key],
    share: total > 0 ? Math.round((counts[key] / total) * 100) : 0,
    meaning: CONTEXT_PRESSURE_MEANING[key],
  }));
}

export function summarizePressure(rows: readonly PressureRow[]): string {
  const total = rows.reduce((sum, row) => sum + row.count, 0);
  const values = rows.map((row) => `${row.label.toLowerCase()} ${row.count}`).join(", ");
  return `Bar chart of context pressure across ${plural(total, "thread report")}: ${values}.`;
}
