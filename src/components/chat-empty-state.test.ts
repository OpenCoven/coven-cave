// @ts-nocheck
// Source pins for the task-aware chat starting page (chat-empty-state.tsx)
// and its card-follows-chat counterpart in chat-view.tsx. These pin the
// contracts that make the page honest: the rail resumes through the board
// route, navigation rides the established open-session event, and "Start a
// task" really creates a linked card at the stream's session event.
import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";

const emptyState = readFileSync(new URL("./chat-empty-state.tsx", import.meta.url), "utf8");
const chatView = [
  readFileSync(new URL("./chat-view.tsx", import.meta.url), "utf8"),
  readFileSync(new URL("./chat-view/chat-send-controller.ts", import.meta.url), "utf8"),
  readFileSync(new URL("./chat-view/chat-stream-events.ts", import.meta.url), "utf8"),
].join("\n");
const styles = ["cave-md", "cave-composer", "chat-list", "calendar", "cave-chat"]
  .map((sheet) => readFileSync(new URL(`../styles/${sheet}.css`, import.meta.url), "utf8"))
  .join("\n");

test("open-work rail resumes through the board chat route and the open-session event", () => {
  assert.match(
    emptyState,
    /fetch\(`\/api\/board\/\$\{card\.id\}\/chat`, \{[\s\S]*?method: "POST"/,
    "rail rows resume via POST /api/board/[id]/chat (board-view contract)",
  );
  assert.match(
    emptyState,
    /new CustomEvent\("cave:agents-open-session"/,
    "navigation rides the established cross-tree open-session event",
  );
  assert.match(
    emptyState,
    /ariaLabel: `\$\{action\} '\$\{card\.title\}' — \$\{card\.status\}, \$\{card\.priority\} priority`/,
    "rail tiles carry a full-context accessible name",
  );
  assert.match(
    emptyState,
    /sub: startFromSub\(\[card\.status, card\.priority\]\)/,
    "status is rendered as a word — color never carries the meaning alone",
  );
});

test("board fetch is abort-guarded and refreshes on focus, without polling", () => {
  assert.match(emptyState, /new AbortController\(\)/, "board load allocates an abort controller");
  assert.match(
    emptyState,
    /controller\.signal\.aborted/,
    "aborted responses are ignored (useProjects loader pattern)",
  );
  assert.match(emptyState, /useRefreshOnFocus\(load/, "board snapshot refreshes on window refocus");
  assert.doesNotMatch(emptyState, /setInterval/, "the starting page must not poll");
  assert.match(
    emptyState,
    /arrayContentEqual\(prev, next\) \? prev : next/,
    "unchanged board snapshots keep the previous reference",
  );
});

test("'Start a task' arms card-follows-chat instead of creating upfront", () => {
  assert.match(
    emptyState,
    /className="cave-chat-empty-task-tile"/,
    "the task tile renders as a dashed invitation tile",
  );
  assert.match(
    emptyState,
    /linkedTasks\.length === 0 \?/,
    "the tile and rail are suppressed once the chat already has a linked task",
  );
  assert.match(
    chatView,
    /if \(taskArmedRef\.current\) \{[\s\S]{0,400}?void createLinkedTaskCard\(ev\.sessionId, request\.text\)/,
    "the stream 'session' event creates the linked card from the first prompt",
  );
  assert.match(
    chatView,
    /taskArmedRef\.current = false;[\s\S]{0,200}?setTaskArmed\(false\);[\s\S]{0,200}?void createLinkedTaskCard/,
    "the armed ref is one-shot: cleared before the async create fires",
  );
  assert.match(
    chatView,
    /sessionId: forSessionId,[\s\S]{0,60}?status: "running"/,
    "the created card is linked to the session and lands as running work",
  );
});

test("continue row and identity polish", () => {
  assert.match(emptyState, /deriveContinueThreads\(/, "recent threads derive from the sessions prop");
  assert.match(emptyState, /excludeSessionId: sessionId/, "an existing zero-turn thread never suggests itself");
  assert.match(emptyState, /cave-chat-empty-role/, "familiar role renders as a quiet identity line");
  assert.match(emptyState, /\{modelId \? <span>\{modelId\}<\/span> : null\}/, "effective model joins the meta row as muted text");
  assert.match(emptyState, /title=\{project\.root\}/, "the ellipsizing project path exposes its full value");
});

test("chat-first landing: mono eyebrow, serif hero, always-visible launcher", () => {
  // The retired home hero's time-of-day greeting still warms the chat landing,
  // sampled client-side so SSR never paints a mismatch.
  assert.match(
    emptyState,
    /greetingForHour\(new Date\(\)\.getHours\(\)\)/,
    "the landing samples a time-of-day greeting after mount",
  );
  assert.match(emptyState, /className=\{`cave-chat-empty-greeting/, "greeting renders as the landing eyebrow");

  // Chat.dc.html 2b replaced the collapsed "open work & recents" disclosure
  // with an always-visible "Start from" launcher: the work IS the page, so it
  // no longer hides behind a toggle. (Group headers, tiles and counts are
  // pinned in chat-session-chrome.test.ts.)
  assert.doesNotMatch(
    emptyState,
    /const \[showContext, setShowContext\]/,
    "the disclosure state is gone with the disclosure",
  );
  assert.match(
    readFileSync(new URL("./chat-start-from-bands.tsx", import.meta.url), "utf8"),
    /className="cave-sf" aria-label="Start from existing work"/,
    "the launcher is a labelled landmark rather than a collapsed panel",
  );

  // Ordering: eyebrow, then the serif hero, then the identity; suggestions
  // still paint ahead of the launcher.
  assert.ok(
    emptyState.indexOf("cave-chat-empty-greeting") < emptyState.indexOf("cave-chat-empty-hero"),
    "greeting eyebrow sits above the hero line",
  );
  assert.ok(
    emptyState.indexOf("cave-chat-empty-hero") < emptyState.indexOf("cave-chat-empty-familiar"),
    "the hero sits above the familiar identity",
  );
  assert.ok(
    emptyState.indexOf("cave-chat-empty-prompts") < emptyState.indexOf("<ChatStartFromBands"),
    "starter suggestions paint ahead of the launcher",
  );

  // The greeting eyebrow stays on semantic tokens.
  assert.match(styles, /\.cave-chat-empty-greeting-dot \{[\s\S]*?background: var\(--accent-presence\)/, "greeting dot uses the presence accent token");
});

test("starter pills resume unassigned + own board work, marked as tasks (cave-qvwu)", () => {
  // The pill card set is wider than the rail (unassigned cards are fair game —
  // clicking routes the work to THIS familiar) but never another familiar's.
  assert.match(
    emptyState,
    /\.filter\(\(card\) => !card\.familiarId \|\| card\.familiarId === familiar\.id\)/,
    "resumable pills include unassigned cards but exclude other familiars' work",
  );
  assert.match(
    emptyState,
    /cardMatchesProject\(card, \{/,
    "resumable pills reuse the shared project-scope filter (chat-open-tasks)",
  );
  assert.match(
    emptyState,
    /taskCards: resumableCards,/,
    "the pill card set feeds deriveStarterSuggestions as taskCards",
  );
  // Task pills are visually distinct: leading kanban glyph + tinted variant.
  assert.match(
    emptyState,
    /\{isTask && <Icon name="ph:kanban"/,
    "task pills carry a leading kanban glyph",
  );
  assert.match(
    emptyState,
    /cave-chat-empty-prompt--task/,
    "task pills opt into the tinted variant class",
  );
  assert.match(
    styles,
    /\.cave-chat-empty-prompt--task \{[\s\S]*?var\(--accent-presence\)/,
    "the task-pill tint stays on the presence accent token",
  );
});

test("task-aware styles use semantic tokens and respect reduced motion", () => {
  assert.match(
    styles,
    /\.cave-chat-empty-task-status \{[\s\S]*?border-radius: var\(--radius-pill\)/,
    "status chip is a pill",
  );
  assert.match(
    styles,
    /\.cave-chat-empty-task-tile \{[\s\S]*?border: 1px dashed color-mix\(in oklch, var\(--accent-presence\)/,
    "task tile uses the dashed-invitation treatment on the presence accent",
  );
  assert.match(
    styles,
    /@media \(prefers-reduced-motion: reduce\) \{[\s\S]*?\.cave-chat-empty-task-skeleton \{[\s\S]*?animation: none/,
    "skeleton pulse is disabled under reduced motion",
  );
  const taskRules = styles.match(/^[^{}\n]*\.cave-chat-empty-(?:task|work|retry)[^{}]*\{[^{}]*\}/gm) ?? [];
  assert.ok(taskRules.length > 0, "the linked task and task tile rules are loaded");
  assert.doesNotMatch(taskRules.join("\n"), /#[0-9a-fA-F]{3,8}\b/, "task styles use semantic colors");
});
