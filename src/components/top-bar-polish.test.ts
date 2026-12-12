// @ts-nocheck
// Top-bar polish contracts (cave-gf5l): one-glyph badge caps, tooltips on the
// counter buttons, and one canonical brand string ("CovenCave").
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const topBar = readFileSync(new URL("./top-bar.tsx", import.meta.url), "utf8");

// ── Badge caps at 9+ ─────────────────────────────────────────────────────────
// Two adjacent three-glyph "99+" pills (Tasks + Schedules) read as duplicate
// noise; one glyph says "many" and the exact count lives in the tooltip.
assert.match(
  topBar,
  /\{taskCount > 9 \? "9\+" : taskCount\}/,
  "Mobile top-bar badge caps at 9+ (consistent with desktop)",
);
// The overflow-menu ROW keeps the exact count — a menu row has room for data.
assert.match(
  topBar,
  /`\$\{TASKS_LABEL\} — \$\{taskCount > 99 \? "99\+" : taskCount\} open`/,
  "The overflow-menu row keeps the exact open-task count",
);

// ── Brand string: user-visible chrome says "CovenCave" (the product name) ───
for (const [file, label] of [
  ["./workspace.tsx", "Workspace sr-only title fallback"],
  ["./settings-shell.tsx", "Settings pairing hint"],
  ["../lib/gh-review-html.ts", "GH review export footer"],
]) {
  const src = readFileSync(new URL(file, import.meta.url), "utf8");
  assert.doesNotMatch(
    src,
    /Coven Cave(?! Craft)/,
    `${label} uses the canonical one-word brand (productName: CovenCave)`,
  );
}

console.log("top-bar-polish.test.ts: ok");
