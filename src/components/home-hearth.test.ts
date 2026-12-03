// @ts-nocheck
// Chat revamp 1a + cards-only pass (2026-07-22) — the home hearth card. Pins:
//   (1) one centered card: kicker → heading → live-context subtitle →
//       composer → Continue cards. The Continue / Open work / Prompt
//       snippets sections and the Ask Salem doorway were pulled OFF home,
//       then Continue came back as the sole section (reference parity);
//   (2) the cold-start suggestion pills are REMOVED (cards-only home): the
//       hearth is the composer plus the centered Continue cards. Cards are
//       centered and follow the Appearance corner-radius token;
//   (3) the From-task row is prop-driven and explicitly unwired (no task→home
//       handoff exists yet).
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const composer = await readFile(new URL("./home-composer.tsx", import.meta.url), "utf8");
const fromTask = await readFile(new URL("./home/home-from-task.tsx", import.meta.url), "utf8");
const css = (
  await Promise.all([
    "landing-composer.css",
    "hearth-continuations.css",
  ].map((sheet) => readFile(new URL(`../styles/home-composer/${sheet}`, import.meta.url), "utf8")))
).join("\n");

const backdropCss = await readFile(new URL("../styles/backdrop.css", import.meta.url), "utf8");
assert.match(
  backdropCss,
  /html\[data-backdrop-on\] \.home-hearth-card \{\s*background: var\(--bg-base\);/,
  "the Home reading surface blocks image pixels behind the heading and composer",
);
assert.match(
  backdropCss,
  /@media \(prefers-reduced-transparency: reduce\) \{[\s\S]*?html\[data-backdrop-on\] \.home-hearth-card \{\s*background: var\(--bg-panel\);/,
  "the Home reading surface stays opaque in reduced transparency",
);

// ── (1) One hearth card, in order ────────────────────────────────────────
assert.match(
  composer,
  /home-hearth-card[\s\S]*?home-composer-eyebrow[\s\S]*?What are we casting today\?[\s\S]*?home-composer-card-wrap[\s\S]*?<HomeContinue/,
  "the hearth card stacks kicker → heading → composer → Continue cards",
);
assert.match(
  css,
  /\.home-hearth-card \{[\s\S]{0,600}?max-width: var\(--hc-content-max\)/,
  "the card fills the Home content width (borderless, transparent wrapper)",
);
assert.match(
  css,
  /\.home-hearth-card \{[\s\S]{0,700}?margin-block: auto/,
  "the card centers vertically (auto block margins; collapse to 0 when it overflows)",
);
// Flat ground (2026-07-22): the radial presence washes and the hearth-glow
// halo are retired — soft radial gradients read as out-of-focus color smears
// ("blurriness in the bg color") over the clean base.
assert.doesNotMatch(
  css,
  /\.home-composer-root \{[\s\S]{0,900}?radial-gradient\(/,
  "the base behind the card is flat — no radial washes",
);
assert.doesNotMatch(css, /home-halo/, "the hearth-glow halo CSS is removed");
// The subtitle derives from live state — no invented user-profile name.
assert.doesNotMatch(composer, /casting today, /, "no invented user name in the heading");
assert.doesNotMatch(composer, /home-composer-familiar-label|FamiliarQuickSwitch/);
assert.doesNotMatch(composer, /hc-dest-pills|role="radiogroup"/, "Home has one compact mode picker");

// ── Ultra-minimal pass: the stacked sections + Ask Salem are OFF home ───────
// Note: HomeContinue was re-added in the reference parity pass (2026-07-22).
// assert.doesNotMatch(composer, /<HomeContinue/, "Continue no longer renders on the minimal home");
assert.match(composer, /<HomeContinue/, "Continue cards render (reference parity pass 2026-07-22)");
assert.doesNotMatch(composer, /<HomeOpenWork/, "Open work no longer renders on the minimal home");
assert.doesNotMatch(composer, /<HomeSnippets/, "Prompt snippets no longer renders on the minimal home");
assert.doesNotMatch(composer, /home-ask-salem/, "the Ask Salem doorway no longer renders on the minimal home");
assert.doesNotMatch(composer, /<HomeDigestCarousel/, "the digest carousel no longer renders on home");

// ── (2) Cards-only home: pills removed; Continue cards centered ─────────────
assert.doesNotMatch(composer, /HomeSuggestionPills|useBoardCards\(\)/, "the cold-start pills (and their board snapshot) are gone from home");
assert.doesNotMatch(css, /home-suggest-pill/, "the pill CSS is removed with the component");
const continueTsx = await readFile(new URL("./home/home-continue.tsx", import.meta.url), "utf8");
assert.match(continueTsx, /aria-label="Continue where you left off"/, "the carousel keeps its accessible name");
assert.match(
  css,
  /\.home-continue__cards \{[^}]+grid-template-columns: minmax\(0, 1fr\)/,
  "recent chats stack when the available pane narrows",
);
assert.match(
  css,
  /\.home-continue__card \{[\s\S]{0,700}?border-radius: var\(--radius-card\);/,
  "cards use --radius-card so the Appearance corner-radius setting applies",
);

// ── (3) From-task row ─────────────────────────────────────────────────────
assert.match(fromTask, /if \(!origin\) return null/, "the row renders only with a task origin");
assert.match(fromTask, /\.slice\(0, 3\)/, "chips cap at three (uniform-row rule)");
assert.match(fromTask, /From task/, "the accent 'From task' label renders");
assert.match(
  composer,
  /taskOrigin \? \(\s*<HomeFromTaskRow origin=\{taskOrigin\} onPickSuggestion=\{insertPrompt\} \/>\s*\) : null\}/,
  "the From-task row is the only chip strip left under the composer",
);

// ── Shared plumbing ───────────────────────────────────────────────────
const boardFetches = composer.match(/fetch\("\/api\/board"/g) ?? [];
assert.equal(boardFetches.length, 1, "home-composer keeps exactly one /api/board call site (the Task-create POST)");

console.log("home-hearth.test.ts: ok");

const contextChips = await readFile(new URL("./composer-context-pill.tsx", import.meta.url), "utf8");
const runtimePicker = await readFile(new URL("./composer-runtime-chip.tsx", import.meta.url), "utf8");
const runtimeLogo = await readFile(new URL("./runtime-logo.tsx", import.meta.url), "utf8");
assert.match(composer, /<ComposerContextChips\s+neutralRuntimeIcon\b/, "Home opts in to the neutral runtime icon");
assert.match(contextChips, /<RuntimeLogo[^>]*neutral=\{props\.neutralRuntimeIcon\}/, "Home's runtime chip uses the neutral icon");
assert.match(contextChips, /<ComposerRuntimePopover[\s\S]*?neutralRuntimeIcon=\{context\.config\.neutralRuntimeIcon\}/, "the runtime picker receives the Home choice");
assert.match(runtimePicker, /<RuntimeLogo[^>]*neutral=\{neutralRuntimeIcon\}/, "all runtime options use the same icon convention");
assert.match(runtimeLogo, /if \(neutral\) return <Icon name="ph:terminal-window"/, "neutral runtime rendering bypasses provider marks");
