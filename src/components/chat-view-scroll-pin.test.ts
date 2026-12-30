// @ts-nocheck
// Transcript follow-pin (CHAT-D10-01/-D10-04): the chat never scrolls without
// clear user intent. While `following`, the scroller stays glued to the bottom
// through EVERY height change — turns mutations AND late async layout
// (MarkdownBlock's mdToHtml promise, SyntaxBlock's shiki swap, mermaid,
// images) — via a ResizeObserver feeding the same coalesced instant-rAF pin.
// Release happens only on user input: wheel up, touch drag, PageUp/Home/
// ArrowUp, or a scrollbar grab that actually moves up. These source-text
// assertions guard that wiring (the behavior is exercised live; this catches
// accidental removal).
import { readChatViewSource } from "./chat-view/chat-view-source.ts";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const src = readChatViewSource();

const scrollRelease = readFileSync(new URL("../lib/use-stick-to-bottom.ts", import.meta.url), "utf8");

// --- The pin executor: instant, coalesced, shared -------------------------

assert.match(
  src,
  /const schedulePin = useCoalescedScrollPin\(scrollRef, followingRef\)/,
  "Main Chat uses the shared pin scheduler",
);

assert.match(
  scrollRelease,
  /pinFrameRef\.current = null;\s*const el = scrollRef\.current;\s*if \(!el \|\| !followingRef\.current\) return;\s*el\.scrollTop = el\.scrollHeight;/,
  "the pin is an instant scrollTop assignment — never a queued smooth scrollTo (CHAT-D10-01)",
);

assert.match(
  src,
  /useEffect\(\(\) => \{\s*schedulePin\(\);\s*\}, \[turns, schedulePin\]\);/,
  "every turns mutation schedules a pin",
);

// The wedge that broke pinning entirely: StrictMode/Suspense re-run effects
// while refs persist, so a cancel that leaves the stale rAF id in place makes
// schedulePin's coalescing guard skip every future pin. Cancel MUST null.
assert.match(
  scrollRelease,
  /cancelAnimationFrame\(pinFrameRef\.current\);[\s\S]{0,400}?pinFrameRef\.current = null;/,
  "the pin cleanup nulls pinFrameRef after cancelAnimationFrame (StrictMode/Suspense re-mount safety)",
);

// --- CHAT-D10-04: late async layout must not strand the viewport ----------

assert.match(
  src,
  /new ResizeObserver\(\(\) => \{\s*if \(followingRef\.current\) \{\s*schedulePin\(\);\s*return;\s*\}\s*restoreReleasedScrollAnchor\(\);\s*\}\)/,
  "a ResizeObserver re-pins while following and restores the released scroll anchor otherwise",
);

assert.match(
  src,
  /ro\.observe\(scroller\);\s*const thread = threadRef\.current;\s*if \(thread\) ro\.observe\(thread\);/,
  "the observer watches both the scroller (composer/window resizes) and the thread (content growth)",
);

assert.match(
  src,
  /const releasedScrollAnchorRef = useRef<\{ turnId: string \| null; node: HTMLElement \| null; top: number \} \| null>\(null\);/,
  "released readers keep a DOM anchor so late layout above the viewport can be corrected",
);

assert.match(
  src,
  /const captureReleasedScrollAnchor = useCallback\(\(\) => \{[\s\S]*?querySelectorAll<HTMLElement>\("\[data-turn-id\]"\)[\s\S]*?getBoundingClientRect\(\)[\s\S]*?releasedScrollAnchorRef\.current = candidate/,
  "released anchor capture records the first visible turn before async content changes height",
);

assert.match(
  src,
  /const restoreReleasedScrollAnchor = useCallback\(\(\) => \{[\s\S]*?scroller\.scrollTop \+= delta;[\s\S]*?captureReleasedScrollAnchor\(\);/,
  "released anchor restore offsets scrollTop by the anchor delta and refreshes the anchor",
);

assert.match(
  src,
  /ref=\{threadRef\}\s*className="cave-chat-thread"/,
  "threadRef is attached to the thread element the observer watches",
);

// --- Release on intent only ------------------------------------------------

assert.match(src, /observeScrollRelease\(el, followingRef, \(\) => updateFollowing\(false\)\)/);


assert.match(
  scrollRelease,
  /const scrollable = \(\) => el\.scrollHeight - el\.clientHeight > 1;/,
  "release is gated on an actually-scrollable transcript (no stranded FAB on short chats)",
);

assert.match(
  scrollRelease,
  /if \(e\.deltaY < 0 && followingRef\.current && scrollable\(\)\) release\(\);/,
  "wheel up releases the pin",
);

assert.match(
  scrollRelease,
  /if \(e\.target === el && e\.offsetX >= el\.clientWidth\) scrollbarGrab = true;/,
  "a mousedown in the scrollbar gutter arms scrollbar-release (drags emit no wheel/touch/key events)",
);

assert.match(
  scrollRelease,
  /if \(followingRef\.current\) \{\s*if \(scrollbarGrab && el\.scrollHeight - el\.scrollTop - el\.clientHeight > 4\) release\(\);/,
  "only an actual upward move during a scrollbar grab releases — programmatic pins never do",
);

// --- Released-reader unseen response state ---------------------------------

assert.match(
  src,
  /const \[newResponseContent, setNewResponseContent\] = useState\(false\);/,
  "released response updates use one boolean state",
);
assert.match(
  src,
  /const observedAssistantTurnIdRef = useRef<string \| null>\(null\);\s*const observedAssistantSourceRef = useRef\(""\);/,
  "the visible assistant turn and projected source are observed independently",
);
assert.match(
  src,
  /activePath\.findLast\(\(turn\) => turn\.role === "assistant"\)[\s\S]*?JSON\.stringify\(\s*extractChatRenderedText\(/,
  "unseen state observes only the latest visible assistant response projection, including rendered result/card content",
);
assert.match(
  src,
  /if \(following\) \{[\s\S]*?setNewResponseContent\(false\);[\s\S]*?return;[\s\S]*?if \(activeAssistantTurnId !== null && \(turnChanged \|\| sourceChanged\)\) \{[\s\S]*?setNewResponseContent\(true\);/,
  "following synchronizes the observation while released assistant changes set one boolean notification",
);
assert.doesNotMatch(
  src,
  /newTurnsCount|setNewTurnsCount|setNewResponseContent\(\(.*\+|const appendTurn/,
  "chunks and generic user/system appends never increment an unseen-content count",
);
assert.match(
  src,
  /className="cave-new-response-content focus-ring"[\s\S]*?updateFollowing\(true\);\s*schedulePin\(\);[\s\S]*?\{newResponseContent \? "New response content" : "Latest"\}/,
  "the released reader always gets one focused latest-response control",
);

console.log("chat-view-scroll-pin.test.ts: ok");
