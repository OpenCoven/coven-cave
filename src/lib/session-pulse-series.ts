/**
 * The session pulse as a series for the page's time window.
 *
 * Every point is read off the activity lattice, which is the one 52-week day
 * series the page already builds from the familiar's sessions. Nothing is
 * bucketed a second time, so a day in the pulse carries the count the lattice
 * shows for it. No chart library is imported here.
 */

import type { ActivityLattice, LatticeDay, LatticeWeek } from "./activity-lattice.ts";

export type PulsePoint = {
  /** Day key, or the key of a week's first day. Unique in a series. */
  key: string;
  /** "Dec 3", or "Dec 3 – Dec 9" for a week. */
  label: string;
  count: number;
  /** The day this point is, when it is one day. A week is not a filterable unit. */
  day: LatticeDay | null;
};

export type PulseSeries = {
  unit: "day" | "week";
  /** The span in words, for a caption or a summary: "last 14 days". */
  span: string;
  points: PulsePoint[];
  total: number;
};

function weekLabel(week: LatticeWeek): string {
  const first = week.days[0];
  const last = week.days[week.days.length - 1];
  if (!first || !last) return "";
  return first.label === last.label ? first.label : `${first.label} – ${last.label}`;
}

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;

/**
 * The pulse for a window of `windowDays` days, one point per day. With no
 * fixed length (the page's ALL window) the lattice's weeks are the points: a
 * year of single days is more points than a small chart can show, and the
 * lattice holds a year, so the span is named as that year and not as "all".
 */
export function pulseSeriesForWindow(lattice: ActivityLattice, windowDays: number | null): PulseSeries {
  if (windowDays === null) {
    const points = lattice.year.map((week) => ({ key: week.key, label: weekLabel(week), count: week.total, day: null }));
    return {
      unit: "week",
      span: `last ${plural(points.length, "week")}`,
      points,
      total: points.reduce((sum, point) => sum + point.count, 0),
    };
  }
  const days = lattice.year.flatMap((week) => week.days);
  const length = Math.max(0, Math.min(Math.floor(windowDays), days.length));
  // slice(-0) is the whole array, so an empty window is taken from the end by index.
  const points = days
    .slice(days.length - length)
    .map((day) => ({ key: day.key, label: day.label, count: day.count, day }));
  return {
    unit: "day",
    span: `last ${plural(points.length, "day")}`,
    points,
    total: points.reduce((sum, point) => sum + point.count, 0),
  };
}

/** The sentence a screen reader hears in place of the plot. */
export function summarizePulse(series: PulseSeries, selectable: boolean): string {
  const lead = `Area chart of sessions per ${series.unit} for the ${series.span}`;
  if (series.points.length === 0 || series.total === 0) return `${lead}: no sessions.`;
  const busiest = series.points.reduce((best, point) => (point.count > best.count ? point : best));
  const empty = series.points.filter((point) => point.count === 0).length;
  const parts = [
    `${lead}: ${plural(series.total, "session")}, busiest ${busiest.label} with ${busiest.count}.`,
    empty > 0 ? `${plural(empty, series.unit)} had none.` : "",
    selectable && series.unit === "day"
      ? "Press Enter on a day to filter recent sessions to it, or use the day buttons in the activity detail."
      : "",
  ];
  return parts.filter(Boolean).join(" ");
}
