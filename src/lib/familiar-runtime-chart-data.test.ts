// The numbers and sentences the runtime performance charts draw. The charts
// plot exactly what the execution analytics window carries, so these checks
// hold the three places a chart could quietly invent something: a rate on a
// day that has none, a bar for a slice that never settled, and a label that
// outruns its row.
import assert from "node:assert/strict";

import {
  LOW_SAMPLE_ATTEMPTS,
  buildRunDayRows,
  buildSliceRows,
  fitParts,
  fitText,
  formatRuntimeDuration,
  formatRuntimePercent,
  formatUtcDay,
  runDayTotals,
  summarizeRunDays,
  summarizeSlices,
  summarizeSuccessRate,
  topRunKey,
} from "./familiar-runtime-chart-data.ts";
import { buildFamiliarExecutionAnalytics } from "./familiar-execution-analytics.ts";
import { runtimeAttemptSeries } from "./server/client-v1/testing/familiar-analytics-fixture.ts";

// ── Day labels come off the UTC key, never through a local Date ──
assert.equal(formatUtcDay("2026-12-07"), "Dec 7");
assert.equal(formatUtcDay("2026-09-30"), "Sep 30", "September is Sep in every engine");
assert.equal(formatUtcDay("2026-01-01"), "Jan 1");
assert.equal(formatUtcDay("not-a-date"), "not-a-date", "an unexpected key is shown as it came");
assert.equal(formatUtcDay("2026-13-01"), "2026-13-01", "a month that does not exist is not guessed");

// ── Runs per day ──
const days = [
  { date: "2026-12-01", completed: 4, failed: 1, cancelled: 0 },
  { date: "2026-12-02", completed: 0, failed: 0, cancelled: 0 },
  { date: "2026-12-03", completed: 0, failed: 0, cancelled: 2 },
  { date: "2026-12-04", completed: 1, failed: 1, cancelled: 1 },
  { date: "2026-12-05", completed: 6, failed: 0, cancelled: 0 },
];
const rows = buildRunDayRows(days);
assert.deepEqual(rows.map((row) => row.label), ["Dec 1", "Dec 2", "Dec 3", "Dec 4", "Dec 5"]);
assert.deepEqual(rows.map((row) => row.runs), [5, 0, 2, 3, 6], "a day's runs are its three parts added");
assert.deepEqual(
  rows.map((row) => row.successRate),
  [80, null, null, 50, 100],
  "the rate is completed over settled; a day with no run, or only cancellations, has none",
);
assert.deepEqual(runDayTotals(rows), { completed: 11, failed: 2, cancelled: 3, runs: 16 });
assert.equal(rows.length, days.length, "no day is added or dropped");

// A malformed count never becomes a negative or fractional bar.
const odd = buildRunDayRows([{ date: "2026-12-06", completed: -3, failed: Number.NaN, cancelled: 1.6 }]);
assert.deepEqual([odd[0].completed, odd[0].failed, odd[0].cancelled, odd[0].runs], [0, 0, 2, 2]);
assert.equal(odd[0].successRate, null);

assert.equal(topRunKey({ completed: 4, failed: 1, cancelled: 0 }), "failed");
assert.equal(topRunKey({ completed: 4, failed: 0, cancelled: 0 }), "completed");
assert.equal(topRunKey({ completed: 4, failed: 1, cancelled: 2 }), "cancelled");
assert.equal(topRunKey({ completed: 0, failed: 0, cancelled: 0 }), null);

assert.equal(
  summarizeRunDays(rows),
  "Stacked bar chart of runs per day for 5 days, Dec 1 to Dec 5 (UTC): 11 completed, 2 failed, 3 cancelled. Busiest day Dec 5 with 6 runs. 1 day had no runs.",
);
assert.equal(
  summarizeRunDays(buildRunDayRows([{ date: "2026-12-01", completed: 0, failed: 0, cancelled: 0 }])),
  "Stacked bar chart of runs per day for 1 day, Dec 1 to Dec 1 (UTC): no runs.",
);
assert.equal(summarizeRunDays([]), "Runs per day: no days in this window.");
assert.equal(
  summarizeRunDays(buildRunDayRows([{ date: "2026-12-01", completed: 1, failed: 0, cancelled: 0 }])),
  "Stacked bar chart of runs per day for 1 day, Dec 1 to Dec 1 (UTC): 1 completed, 0 failed, 0 cancelled. Busiest day Dec 1 with 1 run.",
  "one run is singular, and no quiet-day clause is added when there is none",
);

assert.equal(
  summarizeSuccessRate(rows),
  "Line chart of success rate per day, 3 days with a settled run: 80% on Dec 1 to 100% on Dec 5, lowest 50% on Dec 4.",
);
assert.equal(
  summarizeSuccessRate(rows.slice(0, 1)),
  "Success rate per day, 1 day with a settled run: 80% on Dec 1.",
);
assert.equal(
  summarizeSuccessRate(rows.slice(1, 3)),
  "Success rate per day: no day had a settled run.",
  "days without a settled run are said to have no rate, not a rate of zero",
);

// ── Slices ──
assert.equal(formatRuntimePercent(0.915), "92%");
assert.equal(formatRuntimePercent(null), "Unreported");
assert.equal(formatRuntimeDuration(840), "840 ms");
assert.equal(formatRuntimeDuration(2_140), "2.1 s");
assert.equal(formatRuntimeDuration(42_000), "42 s");
assert.equal(formatRuntimeDuration(90_000), "1.5 min");
assert.equal(formatRuntimeDuration(undefined), "Unreported");

const base = { completed: 0, failed: 0, cancelled: 0, toolCalls: 0, toolFailures: 0 };
const slices = buildSliceRows([
  {
    ...base,
    key: "claude-sonnet-4-6",
    label: "Claude Sonnet 4.6",
    attempts: 24,
    successRate: 22 / 24,
    medianDurationMs: 2_140,
    providers: ["anthropic"],
    rawIds: ["claude-sonnet-4-6", "claude-sonnet-4.6"],
  },
  { ...base, key: "gpt-5.2-codex", attempts: 3, successRate: 1 / 3 },
  { ...base, key: "local-model", attempts: 2, successRate: null, medianDurationMs: 900 },
]);

assert.equal(slices[0].name, "Claude Sonnet 4.6", "the label wins over the key");
assert.equal(slices[0].successRate, 92);
assert.equal(slices[0].bar, 92);
assert.equal(slices[0].rateText, "92%");
assert.equal(slices[0].lowSample, false);
assert.deepEqual(slices[0].meta, ["24 attempts", "2.1 s median", "anthropic"]);
assert.equal(slices[0].spellings, "claude-sonnet-4-6, claude-sonnet-4.6");
assert.equal(
  slices[0].sentence,
  "Claude Sonnet 4.6 via anthropic: 24 attempts, 92% success, median duration 2.1 s",
);

assert.equal(slices[1].name, "gpt-5.2-codex", "a slice without a label shows its key");
assert.equal(slices[1].lowSample, true, `fewer than ${LOW_SAMPLE_ATTEMPTS} attempts is a small sample`);
assert.deepEqual(slices[1].meta, ["3 attempts", "duration unreported", "small sample"]);
assert.equal(slices[1].spellings, "gpt-5.2-codex");
assert.equal(slices[1].sentence, "gpt-5.2-codex: 3 attempts, 33% success, median duration Unreported, small sample");

// A slice with no settled attempt has no rate. It draws no bar and says so.
assert.equal(slices[2].successRate, null);
assert.equal(slices[2].bar, 0);
assert.equal(slices[2].rateText, "Unreported");

assert.equal(
  summarizeSlices("model", slices),
  "Bar chart of success rate by model, 3 rows: highest Claude Sonnet 4.6 92%, lowest gpt-5.2-codex 33% (small sample). Each row is listed after the chart.",
  "a rate from a small sample is named as one",
);
assert.equal(
  summarizeSlices("model", slices.slice(0, 1)),
  "Bar chart of success rate by model, 1 row: Claude Sonnet 4.6 92%. Each row is listed after the chart.",
);
assert.equal(
  summarizeSlices("harness", slices.slice(2)),
  "Bar chart of success rate by harness: 1 row, none with a settled attempt.",
);

// ── Text that has to fit a drawn width ──
assert.equal(fitText("claude-sonnet-4-6", 200, 7), "claude-sonnet-4-6", "text that fits is left alone");
assert.equal(fitText("claude-sonnet-4-6", 70, 7), "claude-so…", "ten characters of room: nine and an ellipsis");
assert.equal(fitText("claude sonnet", 49, 7), "claude…", "no space is left hanging before the ellipsis");
assert.equal(fitText("abc", 7, 7), "", "one character of room is not enough for a letter and an ellipsis");
assert.equal(fitText("abc", 0, 7), "");
assert.equal(fitText("abc", 100, 0), "");

const meta = ["24 attempts", "2.1 s median", "small sample", "anthropic"];
assert.equal(fitParts(meta, 1_000, 6), "24 attempts · 2.1 s median · small sample · anthropic");
assert.equal(fitParts(meta, 160, 6), "24 attempts · 2.1 s median", "parts that do not fit are dropped whole, from the end");
assert.equal(fitParts(meta, 30, 6), "", "nothing is cut in half to make it fit");

// ── From the route's own aggregation to the sentences a reader hears ──
// The shared run history goes through the builder the route uses, so the
// charts are checked against the shape a real window carries, not a hand-made one.
{
  const now = new Date("2026-12-09T09:30:00.000Z");
  const analytics = buildFamiliarExecutionAnalytics({
    familiarId: "nova",
    attempts: runtimeAttemptSeries({ familiarId: "nova", now }),
    now,
  });
  const fortnight = analytics.windows["14d"];
  const rows = buildRunDayRows(fortnight.days ?? []);
  assert.equal(rows.length, 14);
  assert.deepEqual(runDayTotals(rows), {
    completed: fortnight.completed,
    failed: fortnight.failed,
    cancelled: fortnight.cancelled,
    runs: fortnight.attempts,
  }, "the day series adds up to the window's own totals");
  assert.equal(
    summarizeRunDays(rows),
    "Stacked bar chart of runs per day for 14 days, Nov 26 to Dec 9 (UTC): 24 completed, 5 failed, 4 cancelled. Busiest day Dec 3 with 6 runs. 6 days had no runs.",
  );
  assert.equal(
    summarizeSuccessRate(rows),
    "Line chart of success rate per day, 7 days with a settled run: 50% on Nov 27 to 83% on Dec 9, lowest 50% on Nov 27.",
  );
  const cancelledOnly = rows.find((row) => row.date === "2026-12-06");
  assert.equal(cancelledOnly?.runs, 2);
  assert.equal(cancelledOnly?.successRate, null, "a day of cancellations has runs but no success rate");
  assert.equal(
    summarizeSlices("model", buildSliceRows(fortnight.models)),
    "Bar chart of success rate by model, 3 rows: highest claude-opus-4-7 100% (small sample), lowest gpt-5-2-codex 56%. Each row is listed after the chart.",
  );
  assert.equal("days" in analytics.windows["8w"], false, "the longer windows carry no day series to chart");
}

console.log("familiar-runtime-chart-data.test.ts: ok");
