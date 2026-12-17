// @ts-nocheck
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

// useWireCopyButtons must re-wire on DOM mutations so code-block Copy / collapse
// / expand buttons get listeners even when the highlighter populates them after
// the first render. Without this, single-render surfaces (the comux file /
// markdown preview's SyntaxBlock & MarkdownBlock) left those buttons inert,
// while the chat's repeatedly-rendering MarkdownContent happened to wire them.

const bubble = await readFile(new URL("./message-bubble.tsx", import.meta.url), "utf8");
const wiring = await readFile(new URL("./message-dom-wiring.ts", import.meta.url), "utf8");

assert.match(wiring, /const observer = new MutationObserver\(\(\) => wireAll\(\)\)/, "a MutationObserver re-runs the wiring");
assert.match(wiring, /observer\.observe\(el, \{ childList: true, subtree: true \}\)/, "it observes added nodes in the container subtree");
const cleanup = wiring.match(/observer\.observe\(el,[^;]*;\s*return \(\) => \{([^}]*)\}/)?.[1] ?? "";
assert.match(cleanup, /observer\.disconnect\(\)/, "unmount disconnects the DOM observer");
assert.match(cleanup, /cleanupMarkdownLinks\(el\)/, "unmount removes Markdown link listeners");
assert.match(cleanup, /removeEventListener\("focusin", rememberOpener\)/, "unmount releases the focus listener");
assert.match(cleanup, /removeEventListener\("focusout", forgetOnBlur\)/, "unmount releases the blur listener");
assert.match(wiring, /const wireAll = \(\) => \{[\s\S]*?wireCopyButtons\(el\)[\s\S]*?\};[\s\S]*?wireAll\(\);/, "initial pass wires immediately, then the observer re-wires");
assert.match(wiring, /if \(marker\.textContent !== label\) marker\.textContent = label;/, "markStaleness guards textContent writes to prevent MutationObserver spin loops");
assert.match(wiring, /stalenessChecked\.get\(wrap\)/, "markStaleness caches checks per wrap and disk cache entry");
assert.match(wiring, /activeObserver\?\.takeRecords\(\)/, "wireAll drains its own synchronous DOM mutations");

assert.match(bubble, /ph:thumbs-up/, "assistant action row has thumbs-up");
assert.match(bubble, /ph:thumbs-down/, "assistant action row has thumbs-down");
assert.doesNotMatch(bubble, /ph:share-network/, "share action removed from assistant row");
assert.match(bubble, /recordFeedbackAnalytics\(/, "thumbs votes are mirrored to the analytics store");
// A fresh thumbs-down asks once what missed, with fixed one-tap reasons.
assert.match(bubble, /setReasonStep\(next === "down" \? "asking" : "idle"\)/, "only a thumbs-down (not a toggle-off) opens the reason row");
assert.match(bubble, /reasonStep === "asking" && vote === "down"/, "the reason row shows only while the vote is down");
assert.match(bubble, /FEEDBACK_REASONS\.map\(/, "reasons come from the shared fixed list, never free text");
assert.match(bubble, /recordFeedbackAnalytics\(messageId, "down", false, feedbackContext, reason\)/, "a chosen reason is recorded with the down vote");
assert.match(bubble, /aria-label="Skip reason"/, "the reason is skippable");
assert.match(bubble, /import "@\/styles\/cave-feedback-reason\.css";/, "the row imports its own stylesheet, not globals");

console.log("message-bubble-rewire.test.ts: ok");
