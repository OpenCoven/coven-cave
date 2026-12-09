/**
 * Row shaping and text for the runtime performance charts on the familiar
 * analytics page. Pure functions over the execution analytics a window already
 * carries: nothing here buckets on a clock, fills a gap or estimates a value.
 * No chart library, so the numbers a chart draws are cheap to test.
 */

import type { FamiliarExecutionDay, FamiliarExecutionSlice } from "@/lib/familiar-execution-analytics";

/** One slice's band in the slice chart: a text line, an 8px bar, a text line. */
export const SLICE_ROW_HEIGHT = 52;

/** Below this many attempts a success rate is too thin to compare rows on. */
export const LOW_SAMPLE_ATTEMPTS = 5;

export function formatRuntimePercent(value: number | null | undefined): string {
  return typeof value === "number" ? `${Math.round(value * 100)}%` : "Unreported";
}

export function formatRuntimeDuration(value: number | null | undefined): string {
  if (typeof value !== "number") return "Unreported";
  if (value < 1_000) return `${Math.round(value)} ms`;
  if (value < 60_000) return `${(value / 1_000).toFixed(value < 10_000 ? 1 : 0)} s`;
  return `${(value / 60_000).toFixed(1)} min`;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;

/**
 * "2026-12-07" as "Dec 7". The day series is keyed by UTC calendar day, so the
 * label is read off the key itself: formatting through a `Date` would move it
 * to the viewer's zone, and `Intl` spells short months differently by engine.
 */
export function formatUtcDay(date: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!match) return date;
  const month = MONTHS[Number(match[2]) - 1];
  return month ? `${month} ${Number(match[3])}` : date;
}

const plural = (count: number, noun: string) => `${count} ${noun}${count === 1 ? "" : "s"}`;

// ─── Runs per day ────────────────────────────────────────────────────────────

export type RunDayRow = {
  /** `YYYY-MM-DD`, in UTC. */
  date: string;
  label: string;
  completed: number;
  failed: number;
  cancelled: number;
  /** completed + failed + cancelled. */
  runs: number;
  /**
   * Whole percent of settled runs that completed, the window's own definition
   * applied to one day. Null on a day with no settled run: a day of nothing
   * but cancellations has no rate, and a day with no runs has none either.
   */
  successRate: number | null;
};

const count = (value: number) => (Number.isFinite(value) && value > 0 ? Math.round(value) : 0);

export function buildRunDayRows(days: readonly FamiliarExecutionDay[]): RunDayRow[] {
  return days.map((day) => {
    const completed = count(day.completed);
    const failed = count(day.failed);
    const cancelled = count(day.cancelled);
    const settled = completed + failed;
    return {
      date: day.date,
      label: formatUtcDay(day.date),
      completed,
      failed,
      cancelled,
      runs: completed + failed + cancelled,
      successRate: settled > 0 ? Math.round((completed / settled) * 100) : null,
    };
  });
}

export function runDayTotals(rows: readonly RunDayRow[]) {
  return rows.reduce(
    (total, row) => ({
      completed: total.completed + row.completed,
      failed: total.failed + row.failed,
      cancelled: total.cancelled + row.cancelled,
      runs: total.runs + row.runs,
    }),
    { completed: 0, failed: 0, cancelled: 0, runs: 0 },
  );
}

/** Which part of a day's stack is on top, so only that one takes the rounded end. */
export function topRunKey(row: Pick<RunDayRow, "completed" | "failed" | "cancelled">): "completed" | "failed" | "cancelled" | null {
  if (row.cancelled > 0) return "cancelled";
  if (row.failed > 0) return "failed";
  if (row.completed > 0) return "completed";
  return null;
}

/** The runs-per-day chart as one sentence for assistive technology. */
export function summarizeRunDays(rows: readonly RunDayRow[]): string {
  if (rows.length === 0) return "Runs per day: no days in this window.";
  const totals = runDayTotals(rows);
  const span = `${plural(rows.length, "day")}, ${rows[0].label} to ${rows[rows.length - 1].label} (UTC)`;
  if (totals.runs === 0) return `Stacked bar chart of runs per day for ${span}: no runs.`;
  const busiest = rows.reduce((best, row) => (row.runs > best.runs ? row : best));
  const quiet = rows.filter((row) => row.runs === 0).length;
  return (
    `Stacked bar chart of runs per day for ${span}: ${totals.completed} completed, ${totals.failed} failed, ${totals.cancelled} cancelled. ` +
    `Busiest day ${busiest.label} with ${plural(busiest.runs, "run")}.` +
    (quiet > 0 ? ` ${plural(quiet, "day")} had no runs.` : "")
  );
}

/** The success-rate strip as one sentence for assistive technology. */
export function summarizeSuccessRate(rows: readonly RunDayRow[]): string {
  const rated = rows.filter((row): row is RunDayRow & { successRate: number } => row.successRate !== null);
  if (rated.length === 0) return "Success rate per day: no day had a settled run.";
  const first = rated[0];
  const last = rated[rated.length - 1];
  const low = rated.reduce((best, row) => (row.successRate < best.successRate ? row : best));
  const days = `${plural(rated.length, "day")} with a settled run`;
  if (rated.length === 1) return `Success rate per day, ${days}: ${first.successRate}% on ${first.label}.`;
  return (
    `Line chart of success rate per day, ${days}: ${first.successRate}% on ${first.label} to ${last.successRate}% on ${last.label}, ` +
    `lowest ${low.successRate}% on ${low.label}.`
  );
}

// ─── Model and harness slices ────────────────────────────────────────────────

export type RuntimeSliceRow = {
  key: string;
  name: string;
  provider: string | null;
  attempts: number;
  /** Whole percent, or null when no attempt in the slice settled. */
  successRate: number | null;
  /** The bar's length: the rate, or 0 where there is none to draw. */
  bar: number;
  rateText: string;
  durationText: string;
  lowSample: boolean;
  /** The line under the bar: the facts a reader needs beside the rate. */
  meta: string[];
  /** How the slice was reported, for the tooltip and the table. */
  spellings: string;
  /** The whole row as one sentence. */
  sentence: string;
};

export function buildSliceRows(slices: readonly FamiliarExecutionSlice[]): RuntimeSliceRow[] {
  return slices.map((slice) => {
    const name = slice.label ?? slice.key;
    const provider = slice.providers?.length ? slice.providers.join(", ") : null;
    const lowSample = slice.attempts < LOW_SAMPLE_ATTEMPTS;
    const successRate = typeof slice.successRate === "number" ? Math.round(slice.successRate * 100) : null;
    const rateText = formatRuntimePercent(slice.successRate);
    const durationText = formatRuntimeDuration(slice.medianDurationMs);
    const attemptsText = plural(slice.attempts, "attempt");
    return {
      key: slice.key,
      name,
      provider,
      attempts: slice.attempts,
      successRate,
      bar: successRate ?? 0,
      rateText,
      durationText,
      lowSample,
      meta: [
        attemptsText,
        typeof slice.medianDurationMs === "number" ? `${durationText} median` : "duration unreported",
        ...(lowSample ? ["small sample"] : []),
        ...(provider ? [provider] : []),
      ],
      spellings: slice.rawIds && slice.rawIds.length > 0 ? slice.rawIds.join(", ") : slice.key,
      sentence:
        `${name}${provider ? ` via ${provider}` : ""}: ${attemptsText}, ${rateText} success, ` +
        `median duration ${durationText}${lowSample ? ", small sample" : ""}`,
    };
  });
}

/** The slice chart's short image label. The list beside it carries each row. */
export function summarizeSlices(subject: string, rows: readonly RuntimeSliceRow[]): string {
  const rated = rows.filter((row): row is RuntimeSliceRow & { successRate: number } => row.successRate !== null);
  if (rated.length === 0) return `Bar chart of success rate by ${subject}: ${plural(rows.length, "row")}, none with a settled attempt.`;
  const best = rated.reduce((top, row) => (row.successRate > top.successRate ? row : top));
  const worst = rated.reduce((low, row) => (row.successRate < low.successRate ? row : low));
  // A rate from a handful of attempts is named as one, so the summary does not
  // crown a slice the chart draws as too thin to compare.
  const say = (row: RuntimeSliceRow & { successRate: number }) =>
    `${row.name} ${row.successRate}%${row.lowSample ? " (small sample)" : ""}`;
  const range =
    rated.length === 1 || best.successRate === worst.successRate
      ? say(best)
      : `highest ${say(best)}, lowest ${say(worst)}`;
  return `Bar chart of success rate by ${subject}, ${plural(rows.length, "row")}: ${range}. Each row is listed after the chart.`;
}

// ─── Text that has to fit a drawn width ──────────────────────────────────────

/**
 * Cut `text` to what fits `width` pixels at `charWidth` pixels a character,
 * ending in an ellipsis. SVG text does not truncate itself, and a label that
 * runs past its row is worse than a shorter one: the full text stays in the
 * tooltip, the table and the list. Use with a fixed-pitch face, where the
 * width of a character is known.
 */
export function fitText(text: string, width: number, charWidth: number): string {
  if (!(charWidth > 0) || !(width > 0)) return "";
  const room = Math.floor(width / charWidth);
  if (text.length <= room) return text;
  if (room <= 1) return "";
  return `${text.slice(0, room - 1).trimEnd()}…`;
}

/** As many leading parts as fit `width`, joined with a middle dot. Never cuts a part in half. */
export function fitParts(parts: readonly string[], width: number, charWidth: number): string {
  const separator = " · ";
  let out = "";
  for (const part of parts) {
    const next = out ? `${out}${separator}${part}` : part;
    if (next.length * charWidth > width) break;
    out = next;
  }
  return out;
}
