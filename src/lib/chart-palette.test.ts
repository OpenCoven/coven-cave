// The chart series tokens (--chart-1..5), recomputed from the shipped CSS.
//
// foundations.css says what these colours are for and what they were checked
// against. This test is that check, so the claim cannot drift from the values:
// it resolves each token for every palette and mode, then measures what a
// categorical palette has to hold.
//
//   - every slot reads on the surfaces a chart sits on (3:1, WCAG 1.4.11);
//   - every slot is a colour, not a grey, and sits in the mode's lightness band;
//   - neighbouring slots stay apart under protanopia and deuteranopia, and for
//     full colour vision. The fifth slot counts as a neighbour of the first,
//     because a ring puts them side by side;
//   - the first three stay apart in any pairing, for forms where any two marks
//     can touch.
//
// The thresholds and the colour-vision model (Machado, Oliveira and Fernandes
// 2009, severity 1.0, distance in OKLab x 100) are the dataviz palette check's.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { contrastRatio, resolveThemeColor, rgbToOklab, themeTokens, type Rgba } from "./theme-contrast.ts";
import { THEME_IDS } from "./theme-palettes.ts";

const read = (file: string) => readFileSync(new URL(file, import.meta.url), "utf8");
const foundations = read("../styles/globals/foundations.css");
const themes = read("../styles/globals/themes.css");
const css = `${foundations}\n${themes}`;

const SLOTS = ["--chart-1", "--chart-2", "--chart-3", "--chart-4", "--chart-5"] as const;
const SURFACES = ["--bg-base", "--bg-raised", "--bg-elevated"] as const;
const BAND = { dark: [0.48, 0.7], light: [0.43, 0.78] } as const;
const CHROMA_FLOOR = 0.1;
const CVD_TARGET = 8;
const NORMAL_FLOOR = 15;
const MARK_CONTRAST = 3;

const MACHADO = {
  protan: [
    [0.152286, 1.052583, -0.204868],
    [0.114503, 0.786281, 0.099216],
    [-0.003882, -0.048116, 1.051998],
  ],
  deutan: [
    [0.367322, 0.860646, -0.227968],
    [0.280085, 0.672501, 0.047413],
    [-0.01182, 0.04294, 0.968881],
  ],
} as const;

const toLinear = (channel: number) => (channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4);
const toSrgb = (channel: number) => (channel <= 0.0031308 ? channel * 12.92 : 1.055 * channel ** (1 / 2.4) - 0.055);
const clamp = (value: number) => Math.min(1, Math.max(0, value));

/** What a display shows: the resolved colour, clipped to sRGB and rounded to 8 bits. */
function displayed(color: Rgba): Rgba {
  const round = (channel: number) => Math.round(clamp(channel) * 255) / 255;
  return { r: round(color.r), g: round(color.g), b: round(color.b), alpha: 1 };
}

function simulate(color: Rgba, kind: keyof typeof MACHADO): Rgba {
  const linear = [toLinear(color.r), toLinear(color.g), toLinear(color.b)];
  const [r, g, b] = MACHADO[kind].map((row) => clamp(row[0] * linear[0] + row[1] * linear[1] + row[2] * linear[2]));
  return { r: toSrgb(r), g: toSrgb(g), b: toSrgb(b), alpha: 1 };
}

function distance(a: Rgba, b: Rgba, kind?: keyof typeof MACHADO): number {
  const la = rgbToOklab(kind ? simulate(a, kind) : a);
  const lb = rgbToOklab(kind ? simulate(b, kind) : b);
  return 100 * Math.hypot(la.L - lb.L, la.a - lb.a, la.b - lb.b);
}

const hex = (color: Rgba) =>
  `#${[color.r, color.g, color.b].map((channel) => Math.round(channel * 255).toString(16).padStart(2, "0")).join("")}`;

// ── The tokens exist on the default palette, as formulas over the state colours ──
const rootBlock = foundations.match(/(?:^|\n):root\s*\{([^}]+)\}/)?.[1] ?? "";
// The formulas read the state colours through --chart-from-*, which a palette
// whose state colours are inks points elsewhere. Follow :root's own inputs.
const chartInputs = new Map([...rootBlock.matchAll(/(--chart-from-[a-z]+):\s*([^;]+);/g)].map(([, name, value]) => [name, value]));
for (const slot of SLOTS) {
  const declaration = (rootBlock.match(new RegExp(`${slot}:\\s*([^;]+);`))?.[1] ?? "")
    .replace(/var\((--chart-from-[a-z]+)\)/g, (_, name) => chartInputs.get(name) ?? "");
  assert.ok(declaration, `${slot} is defined in :root, so the default palette has it`);
  assert.match(declaration, /^color-mix\(in oklch,/, `${slot} is mixed from tokens, not a literal`);
  assert.match(declaration, /var\(--color-(?:danger|success|warning)\)/, `${slot} derives from the state colours`);
  assert.doesNotMatch(declaration, /#[0-9a-f]{3,8}\b/i, `${slot} carries no hex literal`);
}

// ── Every palette takes the default series tokens and holds the categorical checks ──
// No palette defines its own --chart-*. Four imported themes once did (greys,
// one-hue ramps, a slot invisible on dark); none passed this check, so they
// were removed by owner decision on #6733. A palette that wants its own series
// colours has to bring a set that passes everything below, and this pin is the
// place to say so.
assert.doesNotMatch(themes, /--chart-\d\s*:/, "no palette overrides the series tokens: themes.css defines no --chart-*");

let measured = 0;
for (const id of THEME_IDS) {
  for (const mode of ["dark", "light"] as const) {
    const tokens = themeTokens(css, id, mode);
    const where = `${id}/${mode}`;
    const slots = SLOTS.map((slot) => {
      const color = resolveThemeColor(tokens, slot);
      assert.ok(color, `${where}: ${slot} resolves to a colour`);
      return displayed(color);
    });

    slots.forEach((color, index) => {
      const lab = rgbToOklab(color);
      const chroma = Math.hypot(lab.a, lab.b);
      const [low, high] = BAND[mode];
      assert.ok(chroma >= CHROMA_FLOOR, `${where}: ${SLOTS[index]} ${hex(color)} is a colour, not a grey (chroma ${chroma.toFixed(3)})`);
      assert.ok(lab.L >= low && lab.L <= high, `${where}: ${SLOTS[index]} ${hex(color)} lightness ${lab.L.toFixed(3)} sits in ${low}-${high}`);
    });

    // Every palette has to carry the series colours on the surfaces a chart
    // puts them on: the page, a raised card, and the elevated surface where
    // the tooltip's series key sits. Ember's dark elevated surface is the
    // lightest of these and sets the floor for --chart-2.
    for (const surfaceName of SURFACES) {
      const surface = resolveThemeColor(tokens, surfaceName);
      assert.ok(surface, `${where}: ${surfaceName} resolves`);
      slots.forEach((color, index) => {
        const ratio = contrastRatio(color, surface);
        assert.ok(ratio >= MARK_CONTRAST, `${where}: ${SLOTS[index]} ${hex(color)} on ${surfaceName} is ${ratio.toFixed(2)}:1, needs ${MARK_CONTRAST}:1`);
      });
    }

    const neighbours: Array<[number, number]> = [[0, 1], [1, 2], [2, 3], [3, 4], [4, 0]];
    const firstThree: Array<[number, number]> = [[0, 1], [0, 2], [1, 2]];
    for (const [a, b] of [...neighbours, ...firstThree]) {
      const pair = `${SLOTS[a]} ${hex(slots[a])} and ${SLOTS[b]} ${hex(slots[b])}`;
      for (const kind of ["protan", "deutan"] as const) {
        const d = distance(slots[a], slots[b], kind);
        assert.ok(d >= CVD_TARGET, `${where}: ${pair} are ${d.toFixed(1)} apart under ${kind}opia, need ${CVD_TARGET}`);
      }
      const normal = distance(slots[a], slots[b]);
      assert.ok(normal >= NORMAL_FLOOR, `${where}: ${pair} are ${normal.toFixed(1)} apart for full colour vision, need ${NORMAL_FLOOR}`);
    }
    measured += 1;
  }
}
assert.equal(measured, THEME_IDS.length * 2, "measured every palette in both modes");

// ── The measured values are the documented ones ──
// These are what Chromium resolves the formulas to. If a state colour moves,
// this fails first and says which slot moved.
const documented = { dark: ["#9190f7", "#dc6ba9", "#cd813f", "#009cc8", "#7ea355"], light: ["#5349b7", "#9c1e6d", "#933f00", "#005e8d", "#3c6400"] } as const;
for (const mode of ["dark", "light"] as const) {
  const tokens = themeTokens(css, "coven", mode);
  SLOTS.forEach((slot, index) => {
    const color = displayed(resolveThemeColor(tokens, slot)!);
    const want = documented[mode][index];
    const drift = Math.max(...[1, 3, 5].map((at, channel) => Math.abs(parseInt(want.slice(at, at + 2), 16) - Math.round([color.r, color.g, color.b][channel] * 255))));
    assert.ok(drift <= 2, `coven/${mode}: ${slot} resolves to ${hex(color)}, documented as ${want}`);
  });
}

console.log(`chart-palette.test.ts: ok (${measured} palette and mode combinations measured: ${THEME_IDS.join(", ")})`);
