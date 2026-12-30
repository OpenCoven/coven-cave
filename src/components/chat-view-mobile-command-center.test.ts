// @ts-nocheck
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const source = [
  readFileSync(new URL("./chat-view.tsx", import.meta.url), "utf8"),
  readFileSync(new URL("./chat-view/chat-header.tsx", import.meta.url), "utf8"),
  readFileSync(new URL("./chat-view/chat-composer-dock.tsx", import.meta.url), "utf8"),
  readFileSync(new URL("./chat-view-mobile-chrome.tsx", import.meta.url), "utf8"),
].join("\n");
const styles = [
  "../styles/cave-md/prose.css",
  "../styles/cave-composer.css",
  "../styles/chat-list.css",
  "../styles/calendar.css",
  "../styles/cave-chat/activity.css",
  "../styles/cave-chat/transcript.css",
]
  .map((sheet) => readFileSync(new URL(sheet, import.meta.url), "utf8"))
  .join("\n");

assert.match(
  source,
  /function MobileChatContextMenu[\s\S]*<DisclosurePanel className="cave-mobile-context"/,
  "Mobile chat should expose session/task/runtime context in a compact disclosure",
);

assert.match(
  source,
  /<MobileChatContextMenu[\s\S]*familiar=\{familiar\}[\s\S]*daemonRunning=\{daemonRunning\}[\s\S]*linkedContext=\{linkedContext\}/,
  "Chat header should mount the mobile context drawer with familiar, daemon, and linked task state",
);

assert.match(
  source,
  /<div className="cave-mobile-header-identity"[\s\S]*<FamiliarIcon familiar=\{familiar\} size="sm" \/>[\s\S]*familiar\.display_name/,
  "Mobile header should foreground the active familiar instead of only desktop metadata",
);

assert.match(
  source,
  /<div className="cave-mobile-action-strip"[\s\S]*Auto[\s\S]*Retry[\s\S]*Summarize[\s\S]*Attach/s,
  "Mobile composer should provide thumb-friendly Auto, retry, summarize, and attach actions",
);
assert.doesNotMatch(
  source,
  /<div className="cave-mobile-action-strip"[\s\S]*?cave-mobile-action-chip">\s*<Icon name="ph:x-bold"/,
  "Stop stays in the message box, once (#7312)",
);

assert.match(
  source,
  /aria-pressed=\{autoSelected\}[\s\S]*data-auto-running=\{autoRunning \? "true" : undefined\}/,
  "Mobile Auto should expose selected and running state without relying on color",
);

assert.match(
  source,
  /data-auto-mode=\{autoMissionActive \? "running" : autoModeSelected \? "selected" : undefined\}/,
  "The chat surface should expose Auto selection for its visual treatment",
);

assert.match(
  styles,
  /\.cave-chat-linear\[data-auto-mode\][\s\S]*var\(--accent-presence\)[\s\S]*\.cave-mobile-action-chip--auto\[data-auto-mode="true"\]/,
  "Auto mode should use the theme accent for the conversation aura and selected button",
);

assert.match(
  styles,
  /@media \(max-width: 767px\) \{[\s\S]*\.cave-chat-linear-header\s*\{[\s\S]*position\s*:\s*sticky[\s\S]*top\s*:\s*0[\s\S]*padding\s*:\s*var\(--space-2\) var\(--space-3\) 9px/,
  "Mobile chat header should stay compact under the shell-owned safe area",
);

assert.doesNotMatch(
  styles,
  /padding-top\s*:\s*calc\(var\(--sai-top\) \+ 8px\)/,
  "Mobile chat header should not apply the iOS safe-area inset a second time below the shell tabs",
);

assert.match(
  styles,
  /@media \(max-width: 767px\) \{[\s\S]*\.cave-chat-linear \.cave-chat-transcript\s*\{[\s\S]*padding-bottom\s*:\s*calc\(var\(--space-6\) \+ var\(--composer-kb-offset, 0px\) \+ var\(--sai-bottom\)\)[\s\S]*overscroll-behavior\s*:\s*contain[\s\S]*scroll-padding-bottom\s*:\s*calc\(var\(--space-8\) \+ var\(--composer-kb-offset, 0px\) \+ var\(--sai-bottom\)\)/,
  "Mobile transcript reserves breathing room plus the keyboard offset, not a fixed composer-height gap (#5527)",
);

assert.match(
  styles,
  /@media \(max-width: 767px\) \{[\s\S]*\.cave-chat-linear \.cave-composer-dock\s*\{[\s\S]*bottom\s*:\s*0/,
  "Mobile composer should dock only inside the chat surface; the shell already reserves bottom-tab space",
);

assert.match(
  styles,
  /@media \(max-width: 767px\) \{[\s\S]*\.cave-chat-linear \.cave-composer-dock\s*\{[\s\S]*linear-gradient\(to top, var\(--bg-base\) 0%, var\(--bg-base\) 74%, color-mix\(in oklch, var\(--bg-base\) 96%, var\(--bg-raised\)\) 100%\)[\s\S]*box-shadow:\s*0 -18px 32px var\(--bg-base\)[\s\S]*backdrop-filter:\s*blur\(18px\)/,
  "Mobile composer dock should be opaque enough that transcript content does not ghost through behind controls",
);

assert.match(
  styles,
  /\.cave-mobile-context\[data-expanded="true"\] \.cave-mobile-context-panel[\s\S]*max-height\s*:\s*min\(52vh, 360px\)/,
  "Mobile context drawer should expand to a bounded, scrollable panel",
);

assert.match(
  styles,
  /@media \(max-width: 767px\) \{[\s\S]*\.cave-linear-turn-content--with-avatar\s*\{[\s\S]*grid-template-columns\s*:\s*38px minmax\(0, 1fr\)[\s\S]*\.cave-chat-linear \.cave-bubble-user\s*\{[\s\S]*max-width\s*:\s*100%/,
  "Mobile avatar rows should keep user content inside the phone-width transcript column",
);

// The popover's vertical placement became conditional in 235c6b669d: the
// composer renders inline under the hero on a new session and docked
// otherwise, so the menu must open downward in the first case and upward in
// the second. This used to pin the literal `absolute bottom-full`, which the
// refactor broke while the behaviour it protects stayed intact.
//
// Pin the two things that actually matter — the class hook and the horizontal
// bounding that keeps the menu inside a phone-width column — plus the
// conditional itself, rather than one branch's literal.
assert.match(
  source,
  /className=\{`cave-composer-popover absolute left-0 right-0 \$\{composerAutocompletePosition\}/,
  "Composer slash and mention menus should expose a mobile-bounded popover hook",
);
assert.match(
  source,
  /const composerAutocompletePosition = inlineComposer \? "top-full mt-2" : "bottom-full mb-2";/,
  "the popover must open downward for the inline composer and upward when docked",
);

assert.match(
  source,
  /const composerAutocompletePosition = inlineComposer \? "top-full mt-2" : "bottom-full mb-2"/,
  "Composer popovers should retain their bounded above/below placement contract",
);

assert.match(
  source,
  /className="cave-composer-controls"/,
  "Composer controls should expose a mobile layout hook",
);

assert.match(
  styles,
  /@media \(max-width: 767px\) \{[\s\S]*\.cave-composer-panel\s*\{[\s\S]*display\s*:\s*flex[\s\S]*flex-direction\s*:\s*column[\s\S]*\.cave-composer-controls\s*\{[\s\S]*position\s*:\s*static[\s\S]*\.cave-composer-control-row\s*\{[\s\S]*grid-template-columns:\s*minmax\(0, 1fr\) auto/,
  "Mobile composer footer stays a single utility|submit row (controls collapsed into the Options menu)",
);

assert.match(
  source,
  /className="cave-new-response-content focus-ring"[\s\S]*updateFollowing\(true\);[\s\S]*schedulePin\(\);/,
  "The released-reader control should restore following and pin to the latest response",
);

assert.match(
  styles,
  /\.cave-new-response-content\s*\{[\s\S]*min-height\s*:\s*var\(--touch-target\)/,
  "The released-reader control should meet the 44px touch target",
);

assert.match(
  styles,
  /@media \(max-width: 767px\) \{[\s\S]*\.cave-composer-popover\s*\{[\s\S]*max-height\s*:\s*min\(42dvh, 300px\)/,
  "Mobile composer popovers should be bounded by the dynamic viewport",
);

assert.match(
  styles,
  /@media \(max-width: 767px\) \{[\s\S]*\.cave-composer-icon-button\s*\{[\s\S]*width\s*:\s*var\(--touch-target\)[\s\S]*height\s*:\s*var\(--touch-target\)/,
  "Mobile composer icon buttons should meet the 44px touch target",
);

assert.match(
  styles,
  /@media \(max-width: 767px\) \{[\s\S]*\.cave-composer-input\s*\{[\s\S]*min-height\s*:\s*84px[\s\S]*max-height\s*:\s*min\(28dvh, 148px\)/,
  "Mobile composer input should stay compact and scroll after roughly 4-5 rows",
);

assert.match(
  styles,
  /@media \(max-width: 767px\) \{[\s\S]*\.cave-new-response-content\s*\{[\s\S]*bottom\s*:\s*calc\(137px \+ var\(--sai-bottom\)\)/,
  "The released-reader control should clear the engaged two-line mobile composer (#5548)",
);

assert.match(
  styles,
  /\.cave-new-response-content\s*\{[\s\S]*position\s*:\s*sticky[\s\S]*margin-inline\s*:\s*auto/,
  "The released-reader control should remain sticky and centred without float (#6927 item 14)",
);
// The assertion above ends "without float" but only ever proved the sticky and
// margin halves; a `float` added beside them would have satisfied it while
// taking the control out of flow. Check the clause the message already claims,
// scoped to the rule body so an unrelated rule cannot answer for it.
assert.doesNotMatch(
  styles.match(/\.cave-new-response-content\s*\{[^}]*\}/)?.[0] ?? "",
  /float\s*:\s*(?!none)/,
  "The released-reader control must stay in flow — a float would pull it out and strand the sticky offset",
);

// The chat's linked task is surfaced directly in the mobile header (not just
// buried in the kebab drawer), so its affiliation is visible at a glance.
assert.match(
  source,
  /function MobileHeaderTask\(/,
  "Mobile header should have a dedicated linked-task chip component",
);

assert.match(
  source,
  /\{!taskTitle && linkedContext\?\.task \? \(\s*<MobileHeaderTask task=\{linkedContext\.task\} onOpenTask=\{onOpenTask\} \/>/,
  "Mobile chat shows its linked task unless the cockpit already provides the task title",
);

assert.match(
  source,
  /aria-label=\{`Open linked task: \$\{task\.title\}`\}/,
  "Linked-task header chip should be a labelled control that opens the task",
);

// The task lives in the header now, so it must not be duplicated in the kebab.
assert.doesNotMatch(
  source,
  /cave-mobile-context-link[\s\S]{0,80}Task: \$\{task\.title\}/,
  "Linked task should not be duplicated inside the mobile context drawer",
);

assert.match(
  styles,
  /@media \(max-width: 767px\) \{[\s\S]*\.cave-mobile-header-task\s*\{[\s\S]*width\s*:\s*100%[\s\S]*min-height\s*:\s*34px/,
  "Mobile linked-task chip should be a full-width, comfortably tappable header row",
);

assert.match(
  styles,
  /\.cave-mobile-header-identity,\s*\.cave-mobile-header-task,/,
  "Linked-task chip should be hidden on desktop alongside the other mobile-only header elements",
);
assert.doesNotMatch(
  styles,
  /\.cave-mobile-header-identity,\s*\.cave-chat-linked-context,\s*\.cave-mobile-header-task,/,
  "Desktop hide rules should no longer carry the removed linked-context strip",
);

// #5546: the phone composer rests only when nothing is staged (text,
// attachments, a reply target, an armed task, dictation, a drag) and the
// composer isn't engaged; focus kept in the dock keeps it engaged.
assert.match(
  source,
  /data-composer-rest=\{\s*keyboardOffset <= KEYBOARD_OPEN_THRESHOLD_PX && !hasStagedComposerInput && !busy && !composerEngaged/,
  "the rest state uses the canonical staged-input predicate and the engaged flag",
);
assert.match(source, /onFocus=\{engageComposer\}/, "focusing the input engages the composer");
assert.match(
  source,
  /const next = event\.relatedTarget as Node \| null;[\s\S]{0,400}if \(next instanceof Element && next\.closest\("\.ui-popover-portal"\)\) return;\s*if \(!dock\.contains\(next\)\) restComposerAfterPress\(dock\);/,
  "only focus leaving the composer dock disengages it; focus moving into a chip's portaled popover does not (#5958)",
);

console.log("chat-view-mobile-command-center.test.ts: ok");
