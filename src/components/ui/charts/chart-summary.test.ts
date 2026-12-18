// The sentence a chart hands to assistive technology. A chart is one image, so
// this sentence is the only way its data reaches a screen reader.
import assert from "node:assert/strict";

import { SUMMARY_ENTRY_LIMIT, summarizeBars, summarizeDonut, summarizeTrend } from "./chart-summary.ts";

// ── Bars ──
assert.equal(
  summarizeBars([{ label: "Mon", value: 116 }, { label: "Tue", value: 86 }]),
  "Bar chart, 2 bars: Mon 116, Tue 86.",
);
assert.equal(summarizeBars([{ label: "Only", value: 3 }]), "Bar chart, 1 bar: Only 3.");
assert.equal(
  summarizeBars([{ label: "Spend", value: 1200 }], (value) => `$${value.toLocaleString("en-US")}`),
  "Bar chart, 1 bar: Spend $1,200.",
  "the caller's format is used for every value",
);
assert.equal(summarizeBars([{ label: "Rate", value: 0.5 }]), "Bar chart, 1 bar: Rate 0.5.", "fractions keep their digits without padding");

// Past the limit, the summary names the largest and counts the rest instead of reading a list aloud.
const many = Array.from({ length: SUMMARY_ENTRY_LIMIT + 3 }, (_, index) => ({ label: `L${index}`, value: index }));
const long = summarizeBars(many);
assert.match(long, new RegExp(`^Bar chart, ${many.length} bars: largest L${many.length - 1} ${many.length - 1}, `));
assert.match(long, /, and 3 more\.$/);
assert.ok(!long.includes("L0 0"), "the smallest entries are counted, not listed");

// ── Donut ──
assert.equal(
  summarizeDonut([{ label: "Cody", value: 9 }, { label: "Nova", value: 6 }, { label: "Val", value: 3 }]),
  "Donut chart, 3 parts, total 18: Cody 9 (50%), Nova 6 (33%), Val 3 (17%).",
);
assert.equal(summarizeDonut([{ label: "All", value: 4 }]), "Donut chart, 1 part, total 4: All 4 (100%).");
assert.equal(summarizeDonut([{ label: "None", value: 0 }]), "Donut chart, 1 part, total 0: None 0.", "no share is claimed of an empty whole");

// ── Trend ──
assert.equal(
  summarizeTrend([{ label: "Commits", points: [{ x: 0, y: 68 }, { x: 1, y: 89 }, { x: 2, y: 12 }, { x: 3, y: 72 }] }]),
  "Trend chart, 1 series: Commits from 68 to 72, low 12, high 89.",
);
assert.equal(
  summarizeTrend(
    [
      { label: "Web", points: [{ x: 0, y: 54 }, { x: 1, y: 40 }] },
      { label: "Native", points: [{ x: 0, y: 6 }, { x: 1, y: 11 }] },
    ],
    { threshold: 30, format: (value) => `${value}%` },
  ),
  "Trend chart, 2 series: Web from 54% to 40%, low 40%, high 54%; Native from 6% to 11%, low 6%, high 11%. Threshold 30%.",
);
assert.equal(
  summarizeTrend([{ label: "A", points: [{ x: 0, y: 1 }, { x: 1, y: 2 }] }, { label: "Empty", points: [] }]),
  "Trend chart, 2 series: A from 1 to 2, low 1, high 2.",
  "a series with no points is counted but not described",
);

console.log("chart-summary.test.ts: ok");
