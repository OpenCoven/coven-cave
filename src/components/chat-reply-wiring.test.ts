// @ts-nocheck
// Reply to Chat — UI wiring guards. The reply action must be reachable from
// both roles' settled action rows, staged through a dismissible composer chip,
// and folded into the outgoing prompt (not dropped) at send time.
import { readChatViewSource } from "./chat-view/chat-view-source.ts";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const bubble = readFileSync(new URL("./message-bubble.tsx", import.meta.url), "utf8");
const view = [
  readChatViewSource(),
  readFileSync(new URL("./chat-view/chat-composer-dock.tsx", import.meta.url), "utf8"),
  readFileSync(new URL("./chat-view/chat-view-helpers.ts", import.meta.url), "utf8"),
  readFileSync(new URL("./chat-view/chat-transcript.tsx", import.meta.url), "utf8"),
].join("\n");

// ── MessageBubble exposes an onReply action in BOTH role action rows ───────
assert.match(bubble, /onReply\?:\s*\(\)\s*=>\s*void/, "MessageBubbleProps declares an optional onReply");
assert.match(
  bubble,
  /onReply,\s*onOpenUrl/,
  "onReply is destructured in the MessageBubble signature",
);
assert.match(
  bubble,
  /aria-label="Reply to message"/,
  "Reply remains directly available on user messages",
);
assert.match(
  bubble,
  /<PopoverItem icon="ph:arrow-bend-up-left" onSelect=\{onReply\}>[\s\S]*?Reply[\s\S]*?<\/PopoverItem>/,
  "Reply remains available for assistant responses under More",
);
// The reply buttons live INSIDE the !pending action rows so they never show
// on a streaming turn.
assert.match(bubble, /onClick=\{onReply\}/, "the Reply button invokes onReply");
assert.match(bubble, /onSelect=\{onReply\}/, "the assistant Reply menu item invokes onReply");

// ── chat-view stages, shows, and sends the reply ──────────────────────────
assert.match(view, /from "@\/lib\/chat-reply"/, "chat-view imports the quote-reply helpers");
assert.match(view, /const \[replyTarget, setReplyTarget\] = useState<ReplyTarget \| null>/, "reply target state exists");
// The optional `quote` is the reader's "Ask about this": a passage selected
// inside the Expand reader becomes the reply target instead of the whole turn.
// Omitted, the handler behaves exactly as the Reply action always has, which
// the snippet assertion below pins.
assert.match(
  view,
  /function replyToTurn\(turn: Turn, quote\?: string\)/,
  "a handler stages a turn — or a selected passage of it — as the reply target",
);
assert.match(
  view,
  /const snippet = buildReplySnippet\(quote \?\? source\);/,
  "with no quote the whole turn is still the subject",
);
assert.match(view, /function replyFor\(turn: Turn\)/, "a gate builds the per-turn Reply action");
// Pending turns can't be replied to; empty turns produce no action.
assert.match(view, /if \(turn\.pending\) return (?:undefined|false);/, "replyFor hides on pending turns");

// The outgoing prompt is built through buildQuotedPrompt (model sees the quote
// and it persists) — NOT silently discarded.
assert.match(
  view,
  /const quotedText = buildQuotedPrompt\(replyTarget, text\);\s*const outgoingText = planning \? planningPrompt\(quotedText\) : quotedText;/,
  "send() folds the reply target into the outgoing prompt",
);
assert.match(view, /setReplyTarget\(null\);/, "the reply target clears after sending");
assert.match(view, /await sendRaw\(outgoingText,/, "the quoted prompt is what gets sent");

// ── composer chip is present, labelled, and dismissible ───────────────────
assert.match(view, /cave-composer-reply/, "a reply chip renders above the composer input");
assert.match(view, /Replying to \{replyTarget\.author\}/, "the chip names the quoted author");
assert.match(view, /aria-label="Cancel reply"/, "the chip has a dismiss control");

// The shared row reads the latest reply callback for both transcript layouts.
const rowStart = view.indexOf("const renderTurn = (");
const rowEnd = view.indexOf("const rows = renderGroups.map", rowStart);
assert.ok(rowStart >= 0 && rowEnd > rowStart);
assert.match(
  view.slice(rowStart, rowEnd),
  /onReply=\{(?:readOnly \? undefined : handlers\(\)\.replyFor\(t\)|replyable \? \(\) => handlersRef\.current\.replyFor\(t\)\?\.\(\) : undefined)\}/,
);
assert.match(view, /const row = renderTurn\(t, groupIndex, prev\)/);
assert.match(view, /g\.turns\.map\(\(turn\) => renderTurn\(turn, groupIndex, previousTurn\(turn\)\)\)/);

console.log("chat-reply-wiring.test.ts passed");
