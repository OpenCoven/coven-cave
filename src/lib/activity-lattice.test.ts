import assert from "node:assert/strict";
import test from "node:test";

import {
  buildActivityLattice,
  comparePeriods,
  describeComparison,
  densityStep,
  DENSITY_STEPS,
  FORTNIGHT_DAYS,
  LATTICE_WEEKS,
  QUARTER_WEEKS,
} from "./activity-lattice.ts";
import type { SessionRow } from "./types.ts";

const DAY_MS = 24 * 60 * 60_000;
// A fixed instant so the windows are deterministic — no Date.now() in tests.
const NOW = Date.parse("2026-08-03T12:00:00.000Z");

function session(daysBack: number, familiarId = "sage"): SessionRow {
  return {
    id: `s-${daysBack}-${Math.random()}`,
    familiarId,
    updated_at: new Date(NOW - daysBack * DAY_MS).toISOString(),
  } as SessionRow;
}

test("the three views cover their stated windows", () => {
  const lattice = buildActivityLattice([], "sage", NOW);
  assert.equal(lattice.year.length, LATTICE_WEEKS);
  assert.equal(lattice.quarter.length, QUARTER_WEEKS);
  assert.equal(lattice.fortnight.length, FORTNIGHT_DAYS);
  assert.equal(lattice.year.every((week) => week.days.length === 7), true);
});

test("an empty history still renders a full grid rather than nothing", () => {
  const lattice = buildActivityLattice([], "sage", NOW);
  assert.equal(lattice.total, 0);
  assert.equal(lattice.peak, 0);
  assert.equal(lattice.year.flatMap((w) => w.days).length, LATTICE_WEEKS * 7);
});

test("a day carries the same count in every view that contains it", () => {
  // The reason all three derive from one pass: the fortnight must never
  // disagree with the year that contains it.
  const sessions = [session(1), session(1), session(1)];
  const lattice = buildActivityLattice(sessions, "sage", NOW);
  const key = lattice.fortnight.at(-2)?.key;
  assert.ok(key);
  const inFortnight = lattice.fortnight.find((day) => day.key === key)?.count;
  const inYear = lattice.year.flatMap((w) => w.days).find((day) => day.count > 0);
  assert.equal(inFortnight, 3);
  assert.equal(inYear?.count, 3);
  assert.equal(inYear?.key, key);
});

test("only this familiar's sessions are counted", () => {
  const lattice = buildActivityLattice([session(1), session(1, "nyx")], "sage", NOW);
  assert.equal(lattice.total, 1);
});

test("sessions older than the year window are excluded", () => {
  const lattice = buildActivityLattice([session(400)], "sage", NOW);
  assert.equal(lattice.total, 0);
});

test("the quarter is the tail of the year, not a separate bucketing", () => {
  const sessions = [session(3), session(40)];
  const lattice = buildActivityLattice(sessions, "sage", NOW);
  assert.deepEqual(lattice.quarter, lattice.year.slice(-QUARTER_WEEKS));
  assert.equal(
    lattice.quarter.reduce((sum, week) => sum + week.total, 0),
    2,
    "both sessions fall inside the trailing 8 weeks",
  );
});

test("weekly totals sum their own days", () => {
  const lattice = buildActivityLattice([session(1), session(2), session(30)], "sage", NOW);
  for (const week of lattice.year) {
    assert.equal(week.total, week.days.reduce((sum, day) => sum + day.count, 0));
  }
});

test("peak is the busiest single day", () => {
  const lattice = buildActivityLattice([session(1), session(1), session(5)], "sage", NOW);
  assert.equal(lattice.peak, 2);
});

// MARK: - Density

test("any activity is visibly distinct from silence", () => {
  // A single session against a busy peak must not round down to the empty
  // shade — that is the one thing a density grid must never do.
  assert.equal(densityStep(0, 50), 0);
  assert.equal(densityStep(1, 50), 1);
});

test("density uses the full ramp when one day is an extreme outlier", () => {
  const counts = [0, 1, 4, 12, 24, 100];
  assert.deepEqual(
    counts.map((count) => densityStep(count, 100)),
    [0, 1, 2, 3, 3, 4],
  );
});

test("density remains monotonic across the full window", () => {
  const steps = Array.from({ length: 101 }, (_, count) =>
    densityStep(count, 100),
  );
  assert.equal(
    steps.every((step, index) => index === 0 || step >= steps[index - 1]),
    true,
  );
});

test("density saturates at the peak and never exceeds the step count", () => {
  assert.equal(densityStep(50, 50), DENSITY_STEPS);
  assert.equal(densityStep(99, 50), DENSITY_STEPS);
});

test("density with no peak reads as empty rather than dividing by zero", () => {
  assert.equal(densityStep(0, 0), 0);
  assert.equal(Number.isFinite(densityStep(3, 0)), true);
});

// MARK: - Labels and comparisons

test("each month is named once, over a week inside the grid", () => {
  const { months } = buildActivityLattice([], "sage", NOW);
  assert.ok(months.length >= 11 && months.length <= 13, `${months.length} months over a year`);
  assert.equal(new Set(months.map((month) => month.key)).size, months.length);
  assert.ok(months.every((month) => month.week >= 0 && month.week < LATTICE_WEEKS));
  assert.ok(months.every((month, index) => index === 0 || month.week > months[index - 1].week));
});

test("a row is named for the weekday its days fall on", () => {
  const { weekdays } = buildActivityLattice([], "sage", NOW);
  assert.equal(weekdays.length, 7);
  // The last row is today: 3 August 2026 is a Monday.
  assert.match(weekdays[6], /^Mon/);
});

test("a period is compared with the one of the same length before it", () => {
  const lattice = buildActivityLattice([session(1), session(2), session(3), session(15)], "sage", NOW);
  assert.deepEqual(comparePeriods(lattice, 14), { days: 14, current: 3, previous: 1, delta: 2 });
});

test("a comparison is said in words, and not at all without a before", () => {
  const at = (current: number, previous: number) =>
    describeComparison({ days: 14, current, previous, delta: current - previous }, "14 days");
  assert.equal(at(15, 3), "12 more than the 14 days before");
  assert.equal(at(3, 15), "12 fewer than the 14 days before");
  assert.equal(at(3, 3), "Same as the 14 days before");
  assert.equal(at(3, 0), null);
});
