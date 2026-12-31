// @ts-nocheck
/**
 * Tests for CHAT-D3-07 (P3) render performance optimizations:
 * 1. Turn index map (O(1) vs O(n²) indexOf)
 * 2. regenerateFor stays outside the per-row index lookup path
 */

import { readChatViewSource } from "./chat-view/chat-view-source.ts";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const chatViewSource = [
  readChatViewSource(),
  readFileSync(new URL("./chat-view/chat-view-helpers.ts", import.meta.url), "utf8"),
  readFileSync(new URL("./chat-view/chat-view-activity.tsx", import.meta.url), "utf8"),
  readFileSync(new URL("./chat-view/chat-transcript.tsx", import.meta.url), "utf8"),
  readFileSync(new URL("./chat-view/chat-stream-events.ts", import.meta.url), "utf8"),
].join("\n");
const transcriptGroupsSource = readFileSync(
  new URL("../lib/chat-transcript-groups.ts", import.meta.url),
  "utf8",
);

const caveChatCss = ["cave-md", "cave-composer", "chat-list", "calendar", "cave-chat", "cave-chat/transcript"]
  .map((sheet) => readFileSync(new URL(`../styles/${sheet}.css`, import.meta.url), "utf8"))
  .join("\n");

// ─────────────────────────────────────────────────────────────────────────────
// Turn index map for O(1) lookup (CHAT-D10-02 fix)
// ─────────────────────────────────────────────────────────────────────────────

assert.match(
  transcriptGroupsSource,
  /turnIndexMap: new Map\(activePath\.map\(/,
  "creates a turnIndexMap Map",
);

assert.match(
  transcriptGroupsSource,
  /activePath\.map\(\(turn, index\) => \[turn\.id, index\]\)/,
  "populates turnIndexMap with turn ids and numeric indexes",
);

assert.match(
  chatViewSource,
  /const previousTurn = \(turn: Turn\) => allTurns\[\(turnIndexMap\.get\(turn\.id\) \?\? -1\) - 1\]/,
  "the shared previous-turn lookup uses the index map",
);
assert.match(chatViewSource, /const prev = previousTurn\(t\)/, "linear turns use the shared indexed lookup");
assert.match(chatViewSource, /renderTurn\(turn, groupIndex, previousTurn\(turn\)\)/, "voice turns use the shared indexed lookup");

// Verify that old indexOf calls are gone from the render path
const indexOfMatches = chatViewSource.match(/allTurns\.indexOf\(/g);
assert.equal(
  indexOfMatches,
  null,
  "removes all allTurns.indexOf() calls from render path",
);

// ─────────────────────────────────────────────────────────────────────────────
// Main optimization is the turn index map (CHAT-D10-02 core fix)
// ─────────────────────────────────────────────────────────────────────────────

assert.match(
  chatViewSource,
  /function regenerateFor\(turn: Turn\)/,
  "regenerateFor maintains original signature for test compatibility",
);

// The main optimization is the turnIndexMap that removes indexOf from the hot path.
// regenerateFor's findIndex call is O(n) but happens only when regenerating, not
// during normal render; the main win is replacing the per-row indexOf(t) in the
// render loop (lines 2570, 2601) which is called for every turn on every render.

// ─────────────────────────────────────────────────────────────────────────────
// TurnRow is memoized (CHAT-D3-07) so a streamed token re-renders only
// the streaming row, not every settled row in the thread.
// ─────────────────────────────────────────────────────────────────────────────

assert.match(
  chatViewSource,
  /const TurnRow = memo\(TurnRowImpl, areTurnRowPropsEqual\);/,
  "TurnRow wraps TurnRowImpl in React.memo with a custom comparator",
);

// The comparator must ignore callback identity (those closures are recreated on
// every parent render) and instead track the stable turn ref + action presence,
// or memoization would never bail out during streaming.
assert.match(
  chatViewSource,
  /function areTurnRowPropsEqual\(prev: TurnRowProps, next: TurnRowProps\): boolean \{[\s\S]*?prev\.turn === next\.turn[\s\S]*?Boolean\(prev\.onRegenerate\) === Boolean\(next\.onRegenerate\)/,
  "memo comparator compares the stable turn ref and action availability, not callback identity",
);

// ─────────────────────────────────────────────────────────────────────────────
// replyFor caches its parse by the stable turn ref (CHAT-D3-07) so the
// per-row Reply decision isn't recomputed for the whole transcript each token.
// ─────────────────────────────────────────────────────────────────────────────

assert.match(
  chatViewSource,
  /const replyableTurnCache = new WeakMap<Turn, boolean>\(\);/,
  "replyFor's parse decision is cached in a turn-keyed WeakMap",
);

assert.match(
  chatViewSource,
  /function (?:replyFor|isTurnReplyable)\(turn: Turn\)[\s\S]*?replyableTurnCache\.get\(turn\)[\s\S]*?replyableTurnCache\.set\(turn, canReply\)/,
  "replyFor reads then populates the WeakMap cache instead of re-parsing every render",
);

// ─────────────────────────────────────────────────────────────────────────────
// mounted turns still skip offscreen layout/paint (CHAT-D3-07).
// This complements, but does not replace, the hard transcript window budget.
// ─────────────────────────────────────────────────────────────────────────────

assert.match(
  caveChatCss,
  /\.cave-linear-turn \{[\s\S]*?content-visibility:\s*auto;[\s\S]*?contain-intrinsic-size:\s*auto 160px;[\s\S]*?\}/,
  "the turn row sets content-visibility:auto with a contain-intrinsic-size estimate",
);

// #6009: content-visibility:auto turns remember their last rendered width
// (browsers apply contain-intrinsic-size: auto to them), which becomes the
// transcript's min-content. The overlay host is a flex item in the
// transcript/inspector row, so it needs min-w-0 or it holds the transcript at
// its old width when the pane narrows and the conversation is clipped.
assert.match(
  chatViewSource,
  /<div className="cave-chat-overlay-host relative min-h-0 min-w-0 flex-1">/,
  "the transcript's flex host can shrink below its turns' remembered width",
);

// ── 2026-07-03 chat perf/a11y batch ──────────────────────────────────────────
assert.match(chatViewSource, /const siblingIndex = useMemo\(\(\) => buildSiblingIndex\(turns\), \[turns\]\)/, "branch-nav siblings are precomputed once per turns change, not scanned per row");
assert.doesNotMatch(chatViewSource, /siblingsOf\(turns/, "no per-row siblingsOf(turns) scans remain in render");
assert.match(
  chatViewSource,
  /const canonicalText = liveGeneration\.responseText\.append\(text\);[\s\S]*?text: canonicalText/,
  "streaming append publishes the incrementally normalized canonical buffer",
);
assert.match(chatViewSource, /role="log"[\s\S]{0,80}aria-busy=\{busy \|\| undefined\}/, "the transcript log is aria-busy while streaming so AT doesn't re-announce the growing message");
assert.match(chatViewSource, /aria-controls=\{panelId\}/, "RunActivityStrip's disclosure references its panel");

// Thumbs votes carry the thread id so a vote joins its thread's self-report
// (familiar outcome calibration). The memo comparator must compare it too, or a
// row reused across a thread switch would stamp votes with the old thread.
assert.match(chatViewSource, /runtime: modelHarness,\s*\.\.\.\(sessionId \? \{ sessionId \} : \{\}\),/, "feedback context stamps the current thread id");
assert.match(chatViewSource, /prev\.feedbackContext\?\.sessionId === next\.feedbackContext\?\.sessionId/, "memo comparator compares the feedback thread id");

console.log("✓ All render optimization tests pass");
