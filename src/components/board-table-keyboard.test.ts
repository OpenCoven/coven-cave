// @ts-nocheck
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const source = readFileSync(
  new URL("./board-table.tsx", import.meta.url),
  "utf8",
);

assert.match(
  source,
  /import\s+\{[^}]*useRovingTabIndex[^}]*\}\s+from\s+["']@\/lib\/use-roving-tabindex["']/,
  "imports useRovingTabIndex",
);
assert.match(source, /useRovingTabIndex\(/, "calls useRovingTabIndex");
assert.match(
  source,
  /orientation:\s*["']vertical["']/,
  "uses vertical orientation",
);

// Rows handle Enter and Escape.
assert.match(source, /key === "Enter"/, "handles Enter to open");
assert.match(source, /key === "Escape"/, "handles Escape to deselect");

// Card rows are marked with the data attribute.
assert.match(
  source,
  /data-board-row="true"/,
  "card rows are marked data-board-row=true",
);
assert.match(
  source,
  /data-card-id=/,
  "card rows expose data-card-id",
);
assert.doesNotMatch(
  source,
  /role=\{selectMode \? "checkbox" : "button"\}/,
  "card rows preserve native table-row semantics",
);

// Sortable headers: keyboard-operable <button> + aria-sort state announced.
assert.match(source, /aria-sort=\{sortKey === col\.key/, "th announces aria-sort");
assert.match(source, /board-table-sort-btn/, "header label is a real button");
// Group rows: keyboard collapse/expand.
assert.match(source, /board-table-group-row">\s*<td[^>]*>\s*<button type="button"/, "the group heading uses a native button");
assert.match(source, /aria-expanded=\{!collapsed\.has\(key\)\}/, "group row announces expanded state");
// Copilot review on #3601: keys bubbling from interactive children (selects,
// buttons) must not trigger the row-level Enter/Space handler.
assert.match(
  source,
  /if \(event\.target !== event\.currentTarget\) return;\s*if \(event\.key !== "Enter" && event\.key !== " "\) return;/,
  "row keydown ignores events bubbled from child controls",
);

console.log("board-table-keyboard.test.ts OK");
