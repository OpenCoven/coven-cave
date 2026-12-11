// @ts-nocheck
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const notice = readFileSync(new URL("../styles/floating-notice.css", import.meta.url), "utf8");
const agenda = readFileSync(new URL("../styles/globals/calendar-agenda.css", import.meta.url), "utf8");

// The floating notice shares a stacking context with the page beneath it, so
// its anchor must outrank that page's sticky layers. On phones the chat list's
// header is sticky at z-index 45; at 30 the notice slid under it once the list
// loaded and its buttons could not be pressed.
const anchor = Number(notice.match(/\.floating-notice-anchor\s*\{[^}]*z-index:\s*(\d+);/)?.[1]);
const dossier = Number(agenda.match(/\.chat-list-dossier\s*\{[^}]*z-index:\s*(\d+);/)?.[1]);
assert.ok(Number.isFinite(anchor) && Number.isFinite(dossier), "both layers declare a z-index");
assert.ok(anchor > dossier, `the notice (${anchor}) floats over the chat list header (${dossier})`);
assert.ok(anchor < 50, "popovers and menus (50+) still open over the notice");
console.log("floating-notice-layer.test.ts: ok");
