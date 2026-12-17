import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  buildMetricRadar,
  buildPressureRows,
  buildSignalTrendRows,
  hasSignalTrend,
  summarizeMetricRadar,
  summarizePressure,
  summarizeSignalTrend,
} from "./familiar-signal-chart-data.ts";
import { deriveSignalTrends, type ThreadMetricSnapshot } from "./signal-trends.ts";

// Fixed clock: Wednesday 2026-12-09T09:30Z.
const NOW = Date.parse("2026-12-09T09:30:00.000Z");
const DAY = 24 * 60 * 60 * 1000;

let seq = 0;
function snapshot(daysAgo: number, scores: [number, number, number, number]): ThreadMetricSnapshot {
  seq += 1;
  return {
    id: `snap-${seq}`,
    sessionId: `session-${seq}`,
    reportedAt: new Date(NOW - daysAgo * DAY).toISOString(),
    confidence: scores[0],
    toolReliability: scores[1],
    memoryRecall: scores[2],
    fileLocatability: scores[3],
    contextPressure: "adequate",
  };
}

const scope = { days: 14, label: "last 14 days" };
const THREE_DAYS = [
  snapshot(6, [60, 70, 50, 60]),
  snapshot(2, [70, 80, 60, 70]),
  snapshot(0, [80, 90, 70, 80]),
  snapshot(0, [90, 90, 80, 80]),
];

describe("signal trend rows", () => {
  const trends = deriveSignalTrends(THREE_DAYS, NOW, undefined, scope);
  const rows = buildSignalTrendRows(trends);

  it("keeps one row per period of the trend, in order, and leaves an empty period empty", () => {
    assert.equal(rows.length, trends.buckets.length);
    assert.deepEqual(rows.map((row) => row.key), trends.buckets.map((bucket) => bucket.key));
    const today = rows.at(-1)!;
    assert.equal(today.label, "Dec 9");
    assert.equal(today.count, 2);
    assert.deepEqual(
      [today.confidence, today.toolReliability, today.memoryRecall, today.fileLocatability],
      [85, 90, 75, 80],
    );
    const yesterday = rows.at(-2)!;
    assert.equal(yesterday.count, 0);
    assert.equal(yesterday.confidence, null, "a day with no report has no value, not a zero");
    assert.equal(yesterday.score, null);
  });

  it("says what the lines show, the latest values and the change", () => {
    assert.equal(hasSignalTrend(trends), true);
    assert.equal(
      summarizeSignalTrend(trends),
      "Line chart of four thread metrics per day, each out of 100. Last 14 days: 4 reports in 3 days. " +
        "Latest, Dec 9: Avg confidence 85, Tool reliability 90, Memory recall 75, File-finding 80. Weighted score 83. " +
        "Up 12 from Dec 7.",
    );
  });

  it("does not offer a trend until reports land in two periods", () => {
    const oneDay = deriveSignalTrends([snapshot(0, [80, 80, 80, 80])], NOW, undefined, scope);
    assert.equal(hasSignalTrend(oneDay), false);
    assert.equal(hasSignalTrend(deriveSignalTrends([], NOW, undefined, scope)), false);
  });
});

describe("metric radar", () => {
  it("compares the latest period with a report against the closest earlier one", () => {
    const radar = buildMetricRadar(deriveSignalTrends(THREE_DAYS, NOW, undefined, scope))!;
    assert.equal(radar.latestLabel, "Dec 9");
    assert.equal(radar.previousLabel, "Dec 7");
    assert.deepEqual(radar.rows.map((row) => [row.metric, row.latest, row.previous]), [
      ["Avg confidence", 85, 70],
      ["Tool reliability", 90, 80],
      ["Memory recall", 75, 60],
      ["File-finding", 80, 70],
    ]);
    assert.equal(
      summarizeMetricRadar(radar),
      "Radar chart of four thread metrics, each out of 100, for Dec 9 against Dec 7: " +
        "Avg confidence 85, was 70; Tool reliability 90, was 80; Memory recall 75, was 60; File-finding 80, was 70.",
    );
  });

  it("matches the deltas the trend derives, so the chart and the chips agree", () => {
    const trends = deriveSignalTrends(THREE_DAYS, NOW, undefined, scope);
    const radar = buildMetricRadar(trends)!;
    for (const metric of trends.metrics) {
      const row = radar.rows.find((entry) => entry.key === metric.key)!;
      assert.equal(row.latest, metric.latest);
      assert.equal(row.previous, metric.previous);
    }
  });

  it("draws one period alone when nothing earlier has a report, and says so", () => {
    const radar = buildMetricRadar(deriveSignalTrends([snapshot(0, [80, 85, 75, 80])], NOW, undefined, scope))!;
    assert.equal(radar.previousLabel, null);
    assert.ok(radar.rows.every((row) => row.previous === null));
    assert.equal(
      summarizeMetricRadar(radar),
      "Radar chart of four thread metrics, each out of 100, for Dec 9: " +
        "Avg confidence 80, Tool reliability 85, Memory recall 75, File-finding 80. No earlier day has a report to compare with.",
    );
  });

  it("is null when the window has no report", () => {
    assert.equal(buildMetricRadar(deriveSignalTrends([], NOW, undefined, scope)), null);
  });

  it("names week periods as weeks", () => {
    const weeks = deriveSignalTrends(
      [snapshot(30, [60, 60, 60, 60]), snapshot(0, [80, 80, 80, 80])],
      NOW,
      undefined,
      { days: 56, label: "last 8 weeks" },
    );
    const radar = buildMetricRadar(weeks)!;
    assert.equal(radar.unit, "week");
    assert.equal(radar.latestLabel, "wk Dec 7");
    assert.match(summarizeSignalTrend(weeks), /^Line chart of four thread metrics per week, each out of 100\. Last 8 weeks: 2 reports in 2 weeks\./);
  });
});

describe("context pressure rows", () => {
  it("keeps the four readings in order with their share of all reports", () => {
    const rows = buildPressureRows({ adequate: 5, tight: 2, excess: 0, critical: 1 });
    assert.deepEqual(rows.map((row) => [row.label, row.count, row.share]), [
      ["Adequate", 5, 63],
      ["Tight", 2, 25],
      ["Excess", 0, 0],
      ["Critical", 1, 13],
    ]);
    assert.equal(
      summarizePressure(rows),
      "Bar chart of context pressure across 8 thread reports: adequate 5, tight 2, excess 0, critical 1.",
    );
  });

  it("has no share to report without reports", () => {
    const rows = buildPressureRows({ adequate: 0, tight: 0, excess: 0, critical: 0 });
    assert.ok(rows.every((row) => row.share === 0));
    assert.equal(summarizePressure(rows), "Bar chart of context pressure across 0 thread reports: adequate 0, tight 0, excess 0, critical 0.");
  });
});
