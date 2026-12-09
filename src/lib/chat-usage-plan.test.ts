import assert from "node:assert/strict";
import test from "node:test";
import {
  aggregateTurnUsage,
  buildChatUsagePlanSnapshot,
  formatChatUsagePlanSummary,
  makeUsageWindow,
  summarizeUsageDays,
  usageDays,
  usagePlanChipLabel,
  usagePlanMeters,
} from "./chat-usage-plan.ts";

test("makeUsageWindow clamps used percent and preserves reset metadata", () => {
  const window = makeUsageWindow({
    id: "monthly",
    title: "Monthly",
    used: 1250,
    limit: 1000,
    unit: "tokens",
    resetsAt: "2026-07-01T05:00:00.000Z",
  });

  assert.deepEqual(window, {
    id: "monthly",
    title: "Monthly",
    used: 1000,
    limit: 1000,
    unit: "tokens",
    usedPercent: 100,
    remainingPercent: 0,
    resetsAt: "2026-07-01T05:00:00.000Z",
    usageKnown: true,
    limitKnown: true,
  });
});

test("makeUsageWindow exposes active usage without fabricating a quota percent", () => {
  const window = makeUsageWindow({
    id: "monthly",
    title: "Monthly",
    used: 42_000,
    limit: undefined,
    unit: "tokens",
    resetDescription: "resets monthly",
  });

  assert.equal(window.used, 42_000);
  assert.equal(window.limit, undefined);
  assert.equal(window.usedPercent, undefined);
  assert.equal(window.remainingPercent, undefined);
  assert.equal(window.usageKnown, true);
  assert.equal(window.limitKnown, false);
  assert.equal(window.resetDescription, "resets monthly");
});

test("aggregateTurnUsage sums all reported token counters and cost", () => {
  const totals = aggregateTurnUsage([
    {
      usage: {
        inputTokens: 100,
        outputTokens: 50,
        cacheReadTokens: 25,
        cacheCreationTokens: 5,
      },
      costUsd: 0.02,
    },
    {
      usage: {
        inputTokens: 10,
        outputTokens: 5,
      },
      costUsd: 0.005,
    },
    {},
  ]);

  assert.deepEqual(totals, {
    inputTokens: 110,
    outputTokens: 55,
    cacheReadTokens: 25,
    cacheCreationTokens: 5,
    totalTokens: 195,
    costUsd: 0.025,
  });
});

test("buildChatUsagePlanSnapshot renders configured plan consumption", () => {
  const snapshot = buildChatUsagePlanSnapshot({
    model: "openai/gpt-5.5",
    planName: "Team",
    availability: "estimated",
    source: "local-conversations",
    updatedAt: "2026-06-24T12:00:00.000Z",
    period: {
      id: "monthly",
      label: "Monthly",
      startsAt: "2026-06-01T00:00:00.000Z",
      endsAt: "2026-07-01T00:00:00.000Z",
    },
    totals: {
      inputTokens: 600,
      outputTokens: 300,
      cacheReadTokens: 100,
      cacheCreationTokens: 0,
      totalTokens: 1000,
      costUsd: 4.2,
    },
    tokenLimit: 2000,
    costLimitUsd: 20,
  });

  assert.equal(snapshot.windows.tokens?.usedPercent, 50);
  assert.equal(snapshot.windows.cost?.usedPercent, 21);
  assert.equal(formatChatUsagePlanSummary(snapshot), "Team 50% · 1k/2k tok");
});

test("buildChatUsagePlanSnapshot is honest when plan limits are unconfigured", () => {
  const snapshot = buildChatUsagePlanSnapshot({
    model: "anthropic/claude-sonnet-4-6",
    availability: "unconfigured",
    source: "local-conversations",
    updatedAt: "2026-06-24T12:00:00.000Z",
    period: {
      id: "monthly",
      label: "Monthly",
      startsAt: "2026-06-01T00:00:00.000Z",
      endsAt: "2026-07-01T00:00:00.000Z",
    },
    totals: {
      inputTokens: 400,
      outputTokens: 100,
      cacheReadTokens: 0,
      cacheCreationTokens: 0,
      totalTokens: 500,
      costUsd: 0,
    },
  });

  assert.equal(snapshot.windows.tokens?.limitKnown, false);
  assert.equal(snapshot.windows.tokens?.usedPercent, undefined);
  assert.equal(formatChatUsagePlanSummary(snapshot), "Usage 500 tok used");
});

const JUNE = {
  id: "monthly" as const,
  label: "Monthly",
  startsAt: "2026-06-01T00:00:00.000Z",
  endsAt: "2026-07-01T00:00:00.000Z",
};
const turn = (createdAt: string | undefined, input: number, costUsd = 0) => ({
  createdAt,
  costUsd,
  usage: { inputTokens: input, outputTokens: 0 },
});
const totalsOf = (tokens: number, costUsd = 0) => ({
  inputTokens: tokens,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheCreationTokens: 0,
  totalTokens: tokens,
  costUsd,
});

test("usageDays buckets turns by UTC day, zero-filled through today", () => {
  const days = usageDays(
    [
      turn("2026-06-01T00:00:00.000Z", 100, 0.5),
      turn("2026-06-01T23:59:59.999Z", 50),
      turn("2026-06-03T12:00:00.000Z", 20),
      turn("2026-05-31T23:59:59.999Z", 999), // before the period
      turn("2026-07-01T00:00:00.000Z", 999), // after it
      turn(undefined, 999), // unplaceable
      turn("not a date", 999),
    ],
    JUNE,
    new Date("2026-06-04T08:00:00.000Z"),
  );
  assert.deepEqual(
    days.map((day) => [day.date, day.totalTokens, day.costUsd]),
    [
      ["2026-06-01", 150, 0.5],
      ["2026-06-02", 0, 0],
      ["2026-06-03", 20, 0],
      ["2026-06-04", 0, 0],
    ],
  );
});

test("usageDays counts a turn stamped after now on the last day, so days add up to the totals", () => {
  const turns = [turn("2026-06-02T10:00:00.000Z", 10), turn("2026-06-09T10:00:00.000Z", 5)];
  const days = usageDays(turns, JUNE, new Date("2026-06-02T12:00:00.000Z"));
  assert.equal(days.length, 2);
  assert.equal(days[1].totalTokens, 15);
  assert.equal(days.reduce((sum, day) => sum + day.totalTokens, 0), aggregateTurnUsage(turns).totalTokens);
});

test("usageDays stops at the period's last day and is empty for a broken period", () => {
  assert.equal(usageDays([], JUNE, new Date("2026-08-15T00:00:00.000Z")).length, 30);
  assert.equal(usageDays([], JUNE, new Date("2026-05-15T00:00:00.000Z")).length, 1);
  assert.deepEqual(usageDays([], { ...JUNE, endsAt: JUNE.startsAt }), []);
});

test("the snapshot carries days only when the route passes them", () => {
  const base = { model: "m", availability: "unconfigured" as const, source: "local-conversations" as const, updatedAt: JUNE.startsAt, period: JUNE, totals: totalsOf(0) };
  assert.equal("days" in buildChatUsagePlanSnapshot(base), false);
  const days = [{ date: "2026-06-01", totalTokens: 0, costUsd: 0 }];
  assert.deepEqual(buildChatUsagePlanSnapshot({ ...base, days }).days, days);
});

test("the chip shows whenever the month has usage, with or without limits", () => {
  const base = { model: "m", source: "local-conversations" as const, updatedAt: JUNE.startsAt, period: JUNE };
  assert.equal(usagePlanChipLabel(null), null);
  assert.equal(usagePlanChipLabel(buildChatUsagePlanSnapshot({ ...base, availability: "unconfigured", totals: totalsOf(0) })), null);
  assert.equal(usagePlanChipLabel(buildChatUsagePlanSnapshot({ ...base, availability: "unconfigured", totals: totalsOf(1_200_000) })), "1.2M tok this month");
  assert.equal(usagePlanChipLabel(buildChatUsagePlanSnapshot({ ...base, availability: "unconfigured", totals: totalsOf(0, 4.2) })), "$4.20 this month");
  const limited = buildChatUsagePlanSnapshot({ ...base, availability: "estimated", planName: "Team", totals: totalsOf(500), tokenLimit: 1000 });
  assert.equal(usagePlanChipLabel(limited), formatChatUsagePlanSummary(limited));
});

test("meters appear only for windows with a configured limit, tokens first", () => {
  const base = { model: "m", source: "local-conversations" as const, updatedAt: JUNE.startsAt, period: JUNE };
  assert.deepEqual(usagePlanMeters(buildChatUsagePlanSnapshot({ ...base, availability: "unconfigured", totals: totalsOf(500) })), []);
  const meters = usagePlanMeters(buildChatUsagePlanSnapshot({ ...base, availability: "estimated", totals: totalsOf(400_000, 4.2), tokenLimit: 1_000_000, costLimitUsd: 10 }));
  assert.deepEqual(meters.map((meter) => [meter.title, meter.used, meter.limit, meter.percent]), [["Tokens", 400_000, 1_000_000, 40], ["Spend", 4.2, 10, 42]]);
  assert.equal(meters[1].text, "$4.20 of $10.00 · 42%");
});

test("summarizeUsageDays names the span, the days used, the total and the peak", () => {
  assert.equal(summarizeUsageDays([]), "Tokens per day this month: no days yet.");
  const summary = summarizeUsageDays([
    { date: "2026-06-01", totalTokens: 1500, costUsd: 0 },
    { date: "2026-06-02", totalTokens: 0, costUsd: 0 },
    { date: "2026-06-03", totalTokens: 3000, costUsd: 0 },
  ]);
  assert.equal(summary, "Area chart, tokens per day this month, 3 days, 2 with use, total 4.5k tokens, most on June 3 with 3k tokens.");
});

console.log("chat-usage-plan.test.ts: ok");
