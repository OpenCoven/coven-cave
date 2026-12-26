// Three time views of one familiar's session activity, derived together so
// they can be read side by side.
//
// The analytics surface already had a 14-day pulse, but behind an overlay —
// one view at a time. The design this implements makes the point that paging
// between the year, the quarter and the fortnight is the problem: you cannot
// compare a quiet fortnight against its own year if only one is on screen. So
// all three are built from a single pass and rendered in one lattice.
//
// Pure and unit-tested; the rendering lives in familiar-activity-lattice.tsx.

import { buildSessionPulse, type PulseDay } from "./session-pulse.ts";
import type { SessionRow } from "./types.ts";

/** One day cell — the same shape the existing pulse uses. */
export type LatticeDay = PulseDay;

/** Seven consecutive days, oldest first. */
export type LatticeWeek = {
  /** Day key of the week's first day — stable for React keys. */
  key: string;
  days: LatticeDay[];
  total: number;
};

export type ActivityLattice = {
  /** 52 weeks (364 days), oldest first — the year at a glance. */
  year: LatticeWeek[];
  /** The trailing 8 weekly totals, oldest first — the quarter. */
  quarter: LatticeWeek[];
  /** The trailing 14 daily counts, oldest first — the fortnight. */
  fortnight: LatticeDay[];
  /** Busiest single day in the year window; 0 when nothing happened. Density
   *  shades scale against this so a quiet familiar's chart still reads. */
  peak: number;
  /** Every session counted in the year window. */
  total: number;
  /** Where each month starts along the year grid, by week index. */
  months: LatticeMonth[];
  /** Short weekday names for the grid's seven rows, top to bottom. */
  weekdays: string[];
};

export type LatticeMonth = { key: string; week: number; label: string };

/** A trailing run of days against the run of the same length before it. */
export type PeriodComparison = {
  days: number;
  current: number;
  previous: number;
  delta: number;
};

/** Weeks shown in the year grid. 52 × 7 = 364 days. */
export const LATTICE_WEEKS = 52;
/** Weeks shown in the quarter trend. */
export const QUARTER_WEEKS = 8;
/** Days shown in the fortnight pulse — matches the existing pulse window. */
export const FORTNIGHT_DAYS = 14;
const DAYS_PER_WEEK = 7;
const DAY_MS = 24 * 60 * 60_000;

/** Shade steps for the density grid, 0 (empty) through 4 (busiest). */
export const DENSITY_STEPS = 4;

/**
 * Bucket a day count into a 0-4 density step on a logarithmic curve against
 * the window peak. The curve keeps one extreme day from flattening ordinary
 * active days into one shade. Any non-zero day is still at least step 1.
 */
export function densityStep(count: number, peak: number): number {
  if (count <= 0) return 0;
  if (peak <= 0) return 0;
  const scaled = Math.ceil(
    (Math.log1p(count) / Math.log1p(peak)) * DENSITY_STEPS,
  );
  return Math.min(DENSITY_STEPS, Math.max(1, scaled));
}

function chunkIntoWeeks(days: LatticeDay[]): LatticeWeek[] {
  const weeks: LatticeWeek[] = [];
  for (let index = 0; index < days.length; index += DAYS_PER_WEEK) {
    const slice = days.slice(index, index + DAYS_PER_WEEK);
    if (slice.length === 0) continue;
    weeks.push({
      key: slice[0].key,
      days: slice,
      total: slice.reduce((sum, day) => sum + day.count, 0),
    });
  }
  return weeks;
}

/** Two month names need this many weeks between them to stay apart. */
const MONTH_LABEL_WEEKS = 3;

/**
 * The month names along the year grid: one at each week that contains the
 * first of a month. Dates step back from `now` the way buildSessionPulse steps
 * them, so a label and the days under it name the same month.
 */
function monthMarks(year: LatticeWeek[], now: number): LatticeMonth[] {
  const last = year.length * DAYS_PER_WEEK - 1;
  const marks: LatticeMonth[] = [];
  for (let index = 0; index <= last; index += 1) {
    const day = new Date(now - (last - index) * DAY_MS);
    if (day.getDate() !== 1) continue;
    const week = Math.floor(index / DAYS_PER_WEEK);
    // Too close to the right edge for the name to fit inside the grid.
    if (year.length - week < MONTH_LABEL_WEEKS) continue;
    marks.push({ key: year[week].key, week, label: day.toLocaleDateString(undefined, { month: "short" }) });
  }
  return marks;
}

/** Sessions in the last `days` days against the same number of days before. */
export function comparePeriods(lattice: ActivityLattice, days: number): PeriodComparison {
  const all = lattice.year.flatMap((week) => week.days);
  const sum = (slice: LatticeDay[]) => slice.reduce((total, day) => total + day.count, 0);
  const current = sum(all.slice(Math.max(0, all.length - days)));
  const previous = sum(all.slice(Math.max(0, all.length - days * 2), Math.max(0, all.length - days)));
  return { days, current, previous, delta: current - previous };
}

/** "12 more than the 14 days before", or null when there is nothing before to compare with. */
export function describeComparison({ previous, delta }: PeriodComparison, span: string): string | null {
  if (previous === 0) return null;
  if (delta === 0) return `Same as the ${span} before`;
  return `${Math.abs(delta).toLocaleString("en-US")} ${delta > 0 ? "more" : "fewer"} than the ${span} before`;
}

/**
 * Build all three time views from one 364-day pass over the sessions.
 *
 * Deriving the quarter and the fortnight from the same day series as the year
 * — rather than bucketing three times — is what makes them comparable: a day
 * carries the same count in all three views by construction, so the fortnight
 * can never disagree with the year that contains it.
 */
export function buildActivityLattice(
  sessions: SessionRow[],
  familiarId: string,
  now: number,
): ActivityLattice {
  const days = buildSessionPulse(sessions, familiarId, now, LATTICE_WEEKS * DAYS_PER_WEEK);
  const year = chunkIntoWeeks(days);
  return {
    year,
    quarter: year.slice(-QUARTER_WEEKS),
    fortnight: days.slice(-FORTNIGHT_DAYS),
    peak: days.reduce((max, day) => Math.max(max, day.count), 0),
    total: days.reduce((sum, day) => sum + day.count, 0),
    months: monthMarks(year, now),
    // The newest seven days are one of each weekday, in the grid's row order.
    weekdays: Array.from({ length: DAYS_PER_WEEK }, (_, row) =>
      new Date(now - (DAYS_PER_WEEK - 1 - row) * DAY_MS).toLocaleDateString(undefined, { weekday: "short" })),
  };
}
