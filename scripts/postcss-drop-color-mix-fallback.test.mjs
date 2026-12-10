import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const postcss = require("postcss");
const tailwind = require("@tailwindcss/postcss");
const dropColorMixFallback = require("./postcss-drop-color-mix-fallback.cjs");

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const QUERY = "@supports (color:color-mix(in lab, red, red))";
const FALLBACK_QUERY = /@supports \(color: ?color-mix\(in lab, red, red\)\)/g;

async function run(css) {
  const result = await postcss([dropColorMixFallback()]).process(css, { from: undefined });
  return result.css.replace(/\s+/g, " ").trim();
}

test("development shape: the nested query becomes the one declaration", async () => {
  const out = await run(`.tint {
    color: red;
    background: var(--accent);
    @supports (color: color-mix(in lab, red, red)) {
      background: color-mix(in oklch, var(--accent) 14%, transparent);
    }
    padding: 4px;
  }`);
  assert.equal(out, ".tint { color: red; background: color-mix(in oklch, var(--accent) 14%, transparent); padding: 4px; }");
});

test("production shape: the lifted query is folded back and the rule is whole again", async () => {
  const out = await run(
    `.t{color:red;border:1px solid var(--l)}${QUERY}{.t{border:1px solid color-mix(in oklch, var(--l) 45%, transparent)}}`
    + `.t{background:var(--a)}${QUERY}{.t{background:color-mix(in oklch, var(--a) 14%, transparent)}}.t{padding:4px}`,
  );
  assert.equal(
    out,
    ".t{color:red;border:1px solid color-mix(in oklch, var(--l) 45%, transparent);background:color-mix(in oklch, var(--a) 14%, transparent);padding:4px}",
  );
});

test("production shape: declarations the optimizer moved behind the fallback do not hide it", async () => {
  const out = await run(
    `.p{padding:7px;border:1px solid var(--a);flex:none;display:inline-flex}${QUERY}{.p{border:1px solid color-mix(in oklch, var(--a) 38%, var(--line))}}.p{color:var(--t)}`,
  );
  assert.equal(out, ".p{padding:7px;flex:none;display:inline-flex;border:1px solid color-mix(in oklch, var(--a) 38%, var(--line));color:var(--t)}");
});

test("production shape: vendor-prefixed copies are restored together", async () => {
  const out = await run(
    `.w{-webkit-text-decoration-color:var(--a);text-decoration-color:var(--a);padding:0}`
    + `${QUERY}{.w{-webkit-text-decoration-color:color-mix(in oklch, var(--a) 45%, transparent);text-decoration-color:color-mix(in oklch, var(--a) 45%, transparent)}}`,
  );
  assert.equal(out, ".w{padding:0;-webkit-text-decoration-color:color-mix(in oklch, var(--a) 45%, transparent);text-decoration-color:color-mix(in oklch, var(--a) 45%, transparent)}");
});

test("production shape: a fallback joined to its neighbour is separated, not lost", async () => {
  const out = await run(
    `.a,.a\\/30{border-color:var(--x)}${QUERY}{.a\\/30{border-color:color-mix(in oklab, var(--x) 30%, transparent)}}`,
  );
  assert.equal(out, ".a{border-color:var(--x)}.a\\/30{border-color:color-mix(in oklab, var(--x) 30%, transparent)}");
});

test("an important declaration stays important", async () => {
  const out = await run(`.t{box-shadow:0 1px var(--s)!important}${QUERY}{.t{box-shadow:0 1px color-mix(in oklch, var(--s) 40%, transparent)!important}}`);
  assert.equal(out, ".t{box-shadow:0 1px color-mix(in oklch, var(--s) 40%, transparent)!important}");
});

test("a rule inside a media query is restored in place", async () => {
  const out = await run(`@media (min-width:600px){.t{color:var(--c)}${QUERY}{.t{color:color-mix(in oklab, var(--c) 50%, transparent)}}}`);
  assert.equal(out, "@media (min-width:600px){.t{color:color-mix(in oklab, var(--c) 50%, transparent)}}");
});

test("anything that is not Tailwind's fallback pair is left as written", async () => {
  const cases = [
    // A hand-written query with no fallback before it.
    `${QUERY}{.u{color:red}}`,
    // The rule before has a different selector.
    `.v{color:var(--c)}${QUERY}{.w{color:color-mix(in oklab, var(--c) 50%, transparent)}}`,
    // The declaration before is a different property.
    `.x{background:var(--c)}${QUERY}{.x{color:color-mix(in oklab, var(--c) 50%, transparent)}}`,
    // Another feature query.
    ".y{height:100vh}@supports (height:100dvh){.y{height:100dvh}}",
    // The joined rule carries more than the fallback, so the selector must stay.
    `.a,.a\\/30{border-color:var(--x);color:red}${QUERY}{.a\\/30{border-color:color-mix(in oklab, var(--x) 30%, transparent)}}`,
  ];
  for (const css of cases) assert.equal(await run(css), css);
});

for (const optimize of [false, true]) {
  test(`real Tailwind output (${optimize ? "production" : "development"}): no fallback pair survives`, async () => {
    const css = `@import "tailwindcss" source(none);
@source inline("bg-black/50 hover:bg-black/50 border-[var(--line)] border-[var(--line)]/30");
.tint {
  color: red;
  border: 1px solid color-mix(in oklch, var(--line) 45%, transparent);
  background: color-mix(in oklch, var(--accent) 14%, transparent);
  padding: 4px;
}
.field::placeholder { color: color-mix(in oklab, currentcolor 50%, transparent); }
@media (min-width: 600px) {
  .tint { box-shadow: 0 1px 2px color-mix(in oklch, var(--shadow) 40%, transparent) !important; }
}`;
    const from = join(repoRoot, "src/app/fallback-probe.css");
    const before = (await postcss([tailwind({ optimize })]).process(css, { from })).css;
    const after = (await postcss([tailwind({ optimize }), dropColorMixFallback()]).process(css, { from })).css;

    // Guard the premise: if Tailwind stops writing the pair, this plugin and
    // its line in postcss.config.mjs can go.
    assert.ok((before.match(FALLBACK_QUERY) ?? []).length >= 6, "Tailwind still writes the fallback pair");
    assert.equal((after.match(FALLBACK_QUERY) ?? []).length, 0, "no fallback query is left");

    const flat = after.replace(/\s+/g, " ");
    for (const value of [
      "1px solid color-mix(in oklch, var(--line) 45%, transparent)",
      "color-mix(in oklch, var(--accent) 14%, transparent)",
      "color-mix(in oklab, currentcolor 50%, transparent)",
      "color-mix(in oklab, var(--color-black) 50%, transparent)",
      "color-mix(in oklab, var(--line) 30%, transparent)",
    ]) {
      assert.ok(flat.toLowerCase().includes(value.replace(/\s+/g, " ").toLowerCase()) || flat.toLowerCase().includes(value.replace(/, /g, ",").toLowerCase()), `kept ${value}`);
    }
    // The fallbacks themselves are gone: no unmixed token is left on .tint.
    assert.doesNotMatch(flat, /\.tint\s*\{[^}]*background:\s*var\(--accent\)/);
    assert.doesNotMatch(flat, /\.bg-black\\\/50\s*\{[^}]*background-color:\s*(#0+80|var\(--color-black\))\s*[;}]/);
    assert.ok(after.length < before.length);
  });
}

test("the build runs the plugin after Tailwind", async () => {
  const { default: config } = await import("../postcss.config.mjs");
  const factories = config.plugins.map(([factory]) => factory);
  assert.deepEqual(factories, ["@tailwindcss/postcss", dropColorMixFallback]);
});
