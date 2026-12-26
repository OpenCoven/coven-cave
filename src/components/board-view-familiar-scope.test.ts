// @ts-nocheck
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const source = await readFile(new URL("./board-view.tsx", import.meta.url), "utf8");

// The filtered memo must hard-scope to the active familiar — switching
// familiars should re-scope the board the same way ChatList does for chats.
assert.match(
  source,
  /activeFamiliarId === null \|\| c\.familiarId === activeFamiliarId/,
  "BoardView must filter cards by activeFamiliarId (null allowed as a defensive escape hatch)",
);

assert.match(
  source,
  /\[cards, scopeFamiliarIds, activeFamiliarId\]/,
  "the scoped cards re-filter on a familiar switch or multiselect change",
);
assert.match(
  source,
  /\[scopedCards, familiarsById, searchQuery, deletePending, excludedStatus, shownProjects\]/,
  "the shown cards build on the scoped cards, and re-filter on search, undo, status and project changes",
);

// Multiselect: when a scope set is supplied, the board filters to the union via
// the shared familiarInScope predicate (empty set = All).
assert.match(
  source,
  /scopeFamiliarIds\s*\?\s*familiarInScope\(scopeFamiliarIds, c\.familiarId\)/,
  "BoardView filters by the multiselect scope set when provided",
);

// The header stats object these pins guarded was dead code (computed every
// render, rendered nowhere — its board-header-stats CSS was orphaned too) and
// was removed in the 2026-07-02 board audit. Keep it gone.
assert.doesNotMatch(
  source,
  /const stats = useMemo/,
  "the unused BoardView stats memo must not return",
);

console.log("board-view-familiar-scope.test.ts: ok");
