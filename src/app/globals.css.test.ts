// @ts-nocheck
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// globals.css is an import facade; include the modules that own the contracts
// asserted below so this guard tests the shipped CSS rather than import lines.
const css = [
  "./globals.css",
  "../styles/globals/foundations.css",
  "../styles/globals/themes.css",
  "../styles/globals/shell-navigation.css",
  "../styles/globals/surface-compact-calendar.css",
].map((path) => readFileSync(new URL(path, import.meta.url), "utf8")).join("\n");

// 1. :root[data-mode="light"] block exists with foreground/background.
const lightBlock = css.match(/:root\[data-mode="light"\]\s*\{([\s\S]*?)\}/)?.[1] ?? "";
assert.ok(lightBlock.length > 0, ":root[data-mode=light] block exists");
assert.match(lightBlock, /--background\s*:/, "light overrides --background");
assert.match(lightBlock, /--foreground\s*:/, "light overrides --foreground");
assert.match(lightBlock, /--accent-presence-foreground\s*:/, "light defines --accent-presence-foreground");

// 2. Border vars derive from --foreground via color-mix.
assert.match(
  css,
  /--border\s*:\s*color-mix\(in oklch, var\(--foreground\)/,
  "--border derives from --foreground",
);
assert.match(
  css,
  /--border-strong\s*:\s*color-mix\(in oklch, var\(--text-secondary\) \d+%, var\(--bg-elevated\)\)/,
  "the dark interactive boundary derives from theme ink and elevation",
);

// 3. The old "the app runs dark-only" assumption comment is gone or rephrased.
assert.doesNotMatch(
  css,
  /the app runs dark-only/i,
  "removed the dark-only assertion",
);

// 4. data-theme="midnight" / "orchid" / "sky" blocks are removed
//    (replaced by new theme ids in a later task — Task 4).
//    For this task we just verify the default Coven structure is intact.
//    Anchored to the first :root { … } block (no attribute selector) so the
//    assertion can't drift into another theme's background.
const covenRootBlock = css.match(/:root\s*\{([\s\S]*?)\n\}/)?.[1] ?? "";
assert.match(covenRootBlock, /--background\s*:\s*#121212/, "coven dark background");
assert.match(
  covenRootBlock,
  /--accent-presence-foreground\s*:\s*var\(--primary-foreground\)/,
  "coven dark defines a filled-accent foreground token",
);

console.log("globals.css.test.ts (task 3) OK");

// Task 4 assertions: every non-default theme has dark + light blocks.
const otherThemes = [
  "ember", "slate", "ghosty", "claymorphism", "claude", "codex",
];
for (const id of otherThemes) {
  const darkRe = new RegExp(`\\[data-theme="${id}"\\]\\s*\\{`);
  const lightRe = new RegExp(`\\[data-theme="${id}"\\]\\[data-mode="light"\\]\\s*\\{`);
  assert.match(css, darkRe, `${id} dark block exists`);
  assert.match(css, lightRe, `${id} light block exists`);
}

// Old preset ids no longer present as CSS selectors.
for (const old of ["midnight", "orchid", "sky", "openai"]) {
  const re = new RegExp(`\\[data-theme="${old}"\\]`);
  assert.doesNotMatch(css, re, `old preset ${old} removed`);
}
for (const removed of ["grove", "bloom", "dusk", "mist", "hex", "bane", "beacon", "trucker", "meatseeks", "tide", "pastel-dreams", "snow", "contrast", "solstice"]) {
  assert.doesNotMatch(css, new RegExp(`\\[data-theme="${removed}"\\]`), `${removed} theme blocks are removed`);
}

console.log("globals.css.test.ts (task 4) OK");

// --- Foundations PR tokens ------------------------------------------------

// (a) Light-mode --ring-focus derives from --accent-presence, not a hex literal.
const lightBlockRaw = css.match(/:root\[data-mode="light"\]\s*\{([\s\S]*?)\}/)?.[1] ?? "";
assert.match(
  lightBlockRaw,
  /--ring-focus\s*:\s*color-mix\(in oklch,\s*var\(--accent-presence\)/,
  "light --ring-focus must derive from --accent-presence (no hex)",
);
assert.doesNotMatch(
  lightBlockRaw,
  /--ring-focus\s*:\s*color-mix\(in oklch,\s*#/,
  "light --ring-focus must not hardcode a hex literal",
);

// (b) Disabled opacity token exists on :root.
assert.match(
  css,
  /--opacity-disabled\s*:\s*0\.4/,
  "--opacity-disabled token defined on :root",
);

// (c) Scrollbar tokens exist on :root.
assert.match(css, /--scrollbar-thumb\s*:/, "--scrollbar-thumb token defined on :root");
assert.match(css, /--scrollbar-track\s*:/, "--scrollbar-track token defined on :root");

// (d) Scrollbars must not reintroduce the old hardcoded purple value.
assert.doesNotMatch(
  css,
  /scrollbar-color:\s*rgba\(124,\s*77,\s*255,\s*0\.3\)/,
  "scrollbars must not use the hardcoded purple rgba value (use var(--scrollbar-thumb))",
);

// (e) Global ::selection rule exists and uses --accent-presence.
assert.match(
  css,
  /::selection\s*\{[\s\S]*?background:\s*color-mix\(in oklch,\s*var\(--accent-presence\)/,
  "::selection rule must exist and derive from --accent-presence",
);

console.log("globals.css.test.ts (foundations) OK");

// Built-in Salem is retired (#6399). Its exclusive selectors and animation
// stay out of the shipped CSS; the inert notice uses shared UI primitives.
assert.doesNotMatch(
  css,
  /\.(?:salem-|ask-salem|home-ask-salem)|@keyframes\s+salem-dots\b/,
  "retired Salem assistant styles must stay absent from the global bundle",
);

console.log("globals.css.test.ts (salem retirement) OK");

// The mode wrapper stays continuously visible. Animating the full pane from
// opacity 0 caused every mode change to flash blank, while an animated
// transform also turned the wrapper into a containing block for fixed
// descendants (#537, #1984, github-view card, cave-nv3). Bead cave-cco.
assert.doesNotMatch(
  css,
  /@keyframes\s+cave-mode-in|\.cave-mode-fade\s*\{[\s\S]*?(?:animation|opacity|transform)\s*:/,
  ".cave-mode-fade must stay continuously visible and must not become a containing block",
);

// The chat/code sidebar responds to its own panel width, not the viewport —
// at narrow drag widths the per-row project tile yields its slot to the title.
assert.match(
  css,
  /\.cnav\s*\{[\s\S]*?container-type:\s*inline-size;[\s\S]*?container-name:\s*cnav;/,
  ".cnav is an inline-size query container",
);
assert.match(
  css,
  /@container cnav \(max-width: 212px\)\s*\{[\s\S]*?\.cnav__thread-proj\s*\{\s*display:\s*none;/,
  "narrow cnav panels drop the per-row project tile so titles keep room",
);

console.log("globals.css.test.ts (mode-fade containing block) OK");

// OpenCoven UI draws its accents with Tailwind's `success`, `warning` and
// `information` colours. A colour the theme block leaves out makes no CSS at
// all, so the accent is missing instead of wrong (#7377).
{
  const { createRequire } = await import("node:module");
  const load = createRequire(import.meta.url);
  const accents = { success: "--color-success", warning: "--color-warning", information: "--color-info" };
  const theme = [...css.matchAll(/^@theme[^{]*\{[^}]*\}/gm)].map((block) => block[0]).join("\n");
  const classes = Object.keys(accents).flatMap((name) => [`bg-${name}`, `text-${name}`]).join(" ");
  const source = `@import "tailwindcss/theme.css" layer(theme);\n@import "tailwindcss/utilities.css" source(none);\n@source inline("${classes}");\n${theme}`;
  const from = new URL("./globals.css", import.meta.url).pathname;
  const built = (await load("postcss")([load("@tailwindcss/postcss")({ optimize: false })]).process(source, { from })).css;
  const flat = built.replace(/\s+/g, " ");
  for (const [name, token] of Object.entries(accents)) {
    assert.ok(flat.includes(`.bg-${name} { background-color: var(${token}); }`), `bg-${name} paints ${token}`);
    assert.ok(flat.includes(`.text-${name} { color: var(${token}); }`), `text-${name} paints ${token}`);
    assert.ok(!flat.includes(`${token}: var(${token})`), `the theme block never redefines ${token} as itself`);
  }
}

console.log("globals.css.test.ts (library accent colours) OK");
