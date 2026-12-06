// @ts-nocheck
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const source = await readFile(new URL("./board-view.tsx", import.meta.url), "utf8");

const kanban = await readFile(new URL("./board-kanban.tsx", import.meta.url), "utf8");
const stack = await readFile(new URL("./board-card-stack.tsx", import.meta.url), "utf8");
assert.match(kanban, /col.id === "done" && onClearDone && [\s\S]*?onClearDone\(rows\)/);
assert.match(stack, /id === "done" && onClearDone && [\s\S]*?onClearDone\(sectionCards\)/);
assert.match(source, /const snapshot = columnCards.filter\(card => card.status === "done"\)/);
assert.match(source, /approved = await confirm\(/);
assert.match(source, /if \(!approved\) return;/);
assert.doesNotMatch(source, /id: "clear-or-delete-tasks"/);

// handleClearDone: optimistic remove + per-card DELETE + failure resync.
const clearFn = source.match(/const handleClearDone = async[\s\S]*?\n {2}\};/)?.[0] ?? "";
assert.match(clearFn, /setCards\(\(prev\) => prev\.filter\(/, "optimistically removes the done cards");
assert.match(clearFn, /`\/api\/board\/\$\{[^}]+\}`, \{ method: "DELETE" \}/, "fires DELETE per done card");
assert.match(clearFn, /await load\(\{ force: true \}\)/, "failure path bypasses the cache to resync from the server");
assert.match(clearFn, /setActionError\(/, "failure path surfaces the action banner");
assert.match(clearFn, /setClearedBanner\(/, "success path shows the undo banner");

assert.match(
  source,
  /onClick=\{\(\) => void load\(\{ force: true \}\)\}>\s*Retry/,
  "Board retry actions bypass a fresh warm-cache entry",
);

// handleUndoClear: RESTORE the stored records, don't re-create them.
//
// These two assertions used to pin the opposite — "undo re-creates cards via
// POST /api/board" and "undo maps steps to {text}[] for POST". That was the
// defect written down as a contract: re-creating minted a new card id (breaking
// every GitHub reference to a completed mirror) and the {text}-only step
// mapping is precisely how step state was lost. cave-xddxs replaced it.
const undoFn = source.match(/const handleUndoClear = async[\s\S]*?\n {2}\};/)?.[0] ?? "";
assert.match(
  undoFn,
  /"\/api\/board\/restore", \{[\s\S]*?method: "POST"/,
  "undo restores through /api/board/restore",
);
assert.match(
  undoFn,
  /body: JSON\.stringify\(\{ cards: banner\.snapshot \}\)/,
  "undo sends the whole stored snapshot, not a rebuilt subset of fields",
);
assert.doesNotMatch(
  undoFn,
  /\.map\(\(s\) => \(\{ text: s\.text \}\)\)/,
  "undo no longer flattens steps to text, which dropped done/doneAt/dates",
);

// Undo banner with an Undo action.
assert.match(source, /clearedBanner &&/, "undo banner renders when a clear just happened");
assert.match(source, /onClick=\{\(\) => void handleUndoClear\(\)\}/, "undo banner has an Undo button");

console.log("board-clear-done source assertions passed");
