// The session pulse the stat band charts. It must be the lattice's own days:
// a point that disagreed with the year grid beside it would be an invented
// number, and so would a week offered as a day to filter on.
import assert from "node:assert/strict";
import test from "node:test";

import { buildActivityLattice } from "./activity-lattice.ts";
import { pulseSeriesForWindow, summarizePulse } from "./session-pulse-series.ts";
import type { SessionRow } from "./types.ts";

const DAY_MS = 24 * 60 * 60_000;
// A fixed instant, so the windows are the same on every run.
const NOW = Date.parse("2026-08-03T12:00:00.000Z");

let serial = 0;
function sessions(daysBack: number, count: number): SessionRow[] {
  return Array.from({ length: count }, () => ({
    id: `s-${++serial}`,
    familiarId: "sage",
    updated_at: new Date(NOW - daysBack * DAY_MS).toISOString(),
  }) as SessionRow);
}

const lattice = buildActivityLattice(
  [...sessions(0, 3), ...sessions(2, 1), ...sessions(9, 4), ...sessions(30, 2), ...sessions(200, 5)],
  "sage",
  NOW,
);

test("a fixed window is that many of the lattice's own days, oldest first", () => {
  for (const days of [7, 14, 56]) {
    const series = pulseSeriesForWindow(lattice, days);
    assert.equal(series.unit, "day");
    assert.equal(series.points.length, days);
    assert.equal(series.span, `last ${days} days`);
    const own = lattice.year.flatMap((week) => week.days).slice(-days);
    assert.deepEqual(series.points.map((point) => point.day), own, "each point is a lattice day, not a recount");
    assert.equal(series.points.at(-1)?.key, "2026-08-03", "today is last");
  }
  assert.equal(pulseSeriesForWindow(lattice, 7).total, 4);
  assert.equal(pulseSeriesForWindow(lattice, 14).total, 8);
  assert.equal(pulseSeriesForWindow(lattice, 56).total, 10);
  assert.deepEqual(pulseSeriesForWindow(lattice, 14).points.map((point) => point.count), lattice.fortnight.map((day) => day.count));
});

test("with no fixed window the points are the lattice's weeks, and no week is a day to filter on", () => {
  const series = pulseSeriesForWindow(lattice, null);
  assert.equal(series.unit, "week");
  assert.equal(series.points.length, lattice.year.length);
  assert.equal(series.span, "last 52 weeks", "the span is the year the lattice holds, not everything on record");
  assert.equal(series.total, lattice.total);
  assert.equal(series.points.every((point) => point.day === null), true);
  assert.deepEqual(series.points.map((point) => point.count), lattice.year.map((week) => week.total));
  assert.match(series.points.at(-1)?.label ?? "", / – /, "a week is labelled with its first and last day");
});

test("a window longer than the lattice is the whole lattice, and a zero window is empty", () => {
  assert.equal(pulseSeriesForWindow(lattice, 10_000).points.length, 364);
  assert.equal(pulseSeriesForWindow(lattice, 0).points.length, 0);
});

test("the summary carries the total, the busiest point and the empty ones", () => {
  const fortnight = pulseSeriesForWindow(lattice, 14);
  const busiest = fortnight.points.find((point) => point.count === 4)!;
  assert.equal(
    summarizePulse(fortnight, true),
    `Area chart of sessions per day for the last 14 days: 8 sessions, busiest ${busiest.label} with 4. 11 days had none. Press Enter on a day to filter recent sessions to it, or use the day buttons in the activity detail.`,
  );
  assert.doesNotMatch(summarizePulse(fortnight, false), /Press Enter/);
  assert.doesNotMatch(summarizePulse(pulseSeriesForWindow(lattice, null), true), /Press Enter/, "a week cannot be filtered on");
  assert.match(summarizePulse(pulseSeriesForWindow(lattice, null), true), /^Area chart of sessions per week for the last 52 weeks: 15 sessions, busiest .* with 5\. 48 weeks had none\.$/);
});

test("a silent window says so instead of naming a busiest day", () => {
  const silent = buildActivityLattice([], "sage", NOW);
  assert.equal(summarizePulse(pulseSeriesForWindow(silent, 7), true), "Area chart of sessions per day for the last 7 days: no sessions.");
  assert.equal(summarizePulse(pulseSeriesForWindow(silent, 0), true), "Area chart of sessions per day for the last 0 days: no sessions.");
});
