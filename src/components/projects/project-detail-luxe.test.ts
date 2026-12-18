// @ts-nocheck
// The project page's calm, progressive layout (#6835): pins for the choices a
// refactor could quietly undo. Behaviour is covered in tests/projects-page.spec.ts.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");
const detail = read("./project-detail.tsx");
const bits = read("./project-bits.tsx");
const tabs = read("./project-tabs.tsx");
const firstChat = read("./project-first-chat.tsx");
const sheet = read("../../styles/projects-page.css");
const tabsPrimitive = read("../ui/tabs.tsx");
const tabsSheet = read("../../styles/page-tabs.css");

// #6836: no zero tiles; the strip renders only non-zero states and its idle
// state is one line with an action.
assert.doesNotMatch(detail, /cave-projects__lifecycle/, "the five boxed tiles are gone");
assert.match(bits, /taskStripSegments\(tasks\)/);
assert.match(bits, /No tasks yet\.[\s\S]*Start one/);
assert.match(bits, /role="group" aria-label="Tasks by state"/);

// #6837: the page has a reading width, centred, and two columns that grow.
assert.match(sheet, /--cave-projects-inline: max\(var\(--cave-projects-gutter\), calc\(\(100% - var\(--cave-projects-read\)\) \/ 2\)\)/);
assert.match(sheet, /grid-template-columns: minmax\(0, 2fr\) minmax\(280px, 1fr\)/);
assert.doesNotMatch(sheet, /max-width: 1160px/);

// #6838: one primary action; path and repo live behind Details.
assert.equal((detail.match(/variant="primary"/g) ?? []).length, 1, "New task");
// The empty Chats tab's card brings its own (issue 7128): the start or the fix,
// never both, and never primary in the Overview's row.
assert.equal((firstChat.match(/variant=\{compact \? "secondary" : "primary"\}/g) ?? []).length, 2);
assert.doesNotMatch(firstChat, /variant="primary"/);
assert.match(detail, /aria-haspopup="dialog"/);
assert.doesNotMatch(detail, /className="cave-projects__root"/, "no path in the header at rest");
assert.match(detail, /aria-pressed=\{row\.pinned\}/);

// #6839: zero counts never render; the underline slides, and stays put under reduced motion.
assert.match(detail, /const nonZero = \(value: number \| undefined\) => \(value \? value : undefined\)/);
assert.match(detail, /indicator="slide"/);
assert.match(tabsPrimitive, /indicator\?: "static" \| "slide"/);
assert.match(tabsSheet, /prefers-reduced-motion: reduce\) \{ \.cv-tab-slider\[data-glide\] \{ transition: none; \}/);

// #6840: chats show faces, real states, and actions on hover and focus.
assert.match(detail, /cave-projects__chat-face" role="img" aria-label=\{familiar\.display_name\}/);
assert.match(detail, /cave-projects__chat-actions reveal-on-hover/);
assert.match(detail, /<li className="cave-projects__chat-row reveal-scope">/);
assert.doesNotMatch(detail, /cave-projects__chat-dot/);

// #6841: day bars, not a sparkline; fewer than three active days is the sentence alone.
assert.doesNotMatch(detail, /Sparkline/);
assert.match(detail, /activeDays\(stats\.chatBuckets\) >= ACTIVITY_BARS_MIN_DAYS/);
assert.match(bits, /role="img"[\s\S]*tabIndex=\{0\}[\s\S]*onKeyDown=\{move\}/);

// #6847: one section header; no uppercase tracked labels; serif for page titles only.
assert.doesNotMatch(detail + bits + tabs, /Eyebrow/);
assert.doesNotMatch(sheet, /text-transform: uppercase/);
assert.equal((sheet.match(/font-family: var\(--font-serif\)/g) ?? []).length, 1, "only .cave-projects__title");
assert.doesNotMatch(detail + tabs, /LifecycleBadge/);
