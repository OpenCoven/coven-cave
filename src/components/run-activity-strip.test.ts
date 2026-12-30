// @ts-nocheck
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// RunActivityStrip: a persistent, compact "what's the agent doing now" strip
// on the title row, with the chat's totals and the last run's status after settle.
const src = [
  readFileSync(new URL("./chat-view/chat-view-activity.tsx", import.meta.url), "utf8"),
  readFileSync(new URL("./chat-view/chat-header.tsx", import.meta.url), "utf8"),
  readFileSync(new URL("./chat-view.tsx", import.meta.url), "utf8"),
].join("\n");

// currentProgress is extracted from ProgressGroup and shared with the strip.
assert.match(src, /function currentProgress\(progress: ProgressEvent\[\]\)/, "currentProgress helper is extracted");
assert.match(src, /const current = currentProgress\(progress\)/, "ProgressGroup reuses currentProgress");

assert.match(src, /function RunActivityStrip\(/, "RunActivityStrip component exists");
assert.match(src, /const live = !!activeTurn/, "strip is live while a turn is pending");
assert.match(src, /const turn = activeTurn \?\? lastTurn/, "falls back to the last settled turn after settle");
// #6927 D2: the × hid the only way into the last run's details, with no way back.
assert.doesNotMatch(src, /Dismiss last run summary|dismissedId/, "the run summary cannot be dismissed");
// #6927 D7: the settled line is the whole chat's; the status is the last run's.
assert.match(src, /const totals = chatRunTotals\(turns\)/, "totals come from every turn");
assert.match(src, /\{!live && totals \? <span className="cave-run-activity__totals">\{totals\.line\}<\/span> : null\}/, "a live run keeps its running headline instead");
assert.match(src, /headline = describeToolCall\(runningTool\.name, runningTool\.input\)\.title/, "headline says what the running call does and to what, in plain words");

// Reads live turn data directly (not via segmentTurn) so it works for legacy
// non-segmented turns too.
assert.match(src, /const tools = turn\?\.tools \?\? \[\]/, "reads turn.tools directly");
assert.match(src, /const progress = turn\?\.progress \?\? \[\]/, "reads turn.progress directly");

// Mounted on the title row beside the run stats (#5953), fed by the active +
// last-settled turns. It is no longer its own band above the transcript: the
// trigger is a compact chip and the details open in a popover.
assert.match(
  src,
  /<div className="cave-chat-header-status">[\s\S]*?<RunActivityStrip\s+activeTurn=\{activePendingTurn\}\s+lastTurn=\{lastSettledAssistantTurn\}/,
  "RunActivityStrip sits in the title row's status cluster",
);
assert.equal(src.match(/<RunActivityStrip\b/g)?.length, 1, "one run summary, not a band and a chip");
const strip = src.slice(src.indexOf("function RunActivityStrip("), src.indexOf("\n}\n", src.indexOf("function RunActivityStrip(")));
assert.match(strip, /<Popover[\s\S]*?anchorRef=\{triggerRef\}[\s\S]*?<ProgressGroup[\s\S]*?<ToolGroup/, "the run details open in an anchored popover");
assert.doesNotMatch(strip, /border-b border-\[var\(--border-hairline\)\]/, "the strip no longer draws its own band");

console.log("run-activity-strip.test.ts: ok");
