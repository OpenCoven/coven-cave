import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { crownTokensCss, trimPalette } from "../../scripts/generate-crown-tokens.mjs";

const read = (file: string) => readFileSync(file, "utf8");
const palette = JSON.parse(read("src/lib/crown-colors.json"));
const css = read("src/styles/board-mission-tokens.css");

assert.equal(css, crownTokensCss(palette), "run: node scripts/generate-crown-tokens.mjs");

// Every colour exists in both modes and matches the palette (spec §9.8).
const [dark, light] = [/:root \{([^}]+)\}/, /\[data-mode="light"\] \{([^}]+)\}/].map((block) =>
  Object.fromEntries([...css.match(block)![1].matchAll(/(--[a-z-]+): (#[0-9a-f]{6});/g)].map((m) => [m[1], m[2]])),
);
assert.deepEqual(Object.keys(dark), Object.keys(light));
assert.equal(Object.keys(dark).length, 4 + palette.crowns.length * 2);
for (const crown of palette.crowns) {
  assert.equal(dark[`--crown-${crown.familiar}`], crown.light);
  assert.equal(dark[`--crown-${crown.familiar}-clash`], crown.deep);
  assert.equal(light[`--crown-${crown.familiar}`], crown.onLight);
  assert.equal(light[`--crown-${crown.familiar}-clash`], crown.onLightDeep);
}
assert.deepEqual([dark["--psyche"], light["--psyche"]], ["#9a8ecd", "#655797"]);

assert.throws(
  () => trimPalette({ ...palette, crowns: [{ ...palette.crowns[0], light: "red; } body { display:none" }] }),
  /not a six-digit hex colour/,
);

// Mission colours stay on Mission surfaces (spec §9.9).
const allowed = new Set([
  "src/components/board-mission-card.tsx",
  "src/styles/board-mission-card.css",
  "src/styles/board-mission-tokens.css",
]);
const strays = readdirSync("src", { recursive: true, encoding: "utf8" })
  .map((file) => path.posix.join("src", file.split(path.sep).join("/")))
  .filter((file) => /\.(css|tsx?)$/.test(file) && !/\.test\.tsx?$/.test(file) && !allowed.has(file))
  .filter((file) => /--(?:crown-|psyche\b|mission-(?:sand|amber|ember)\b)|board-mission-tokens\.css/.test(read(file)));
assert.deepEqual(strays, []);

// Amber and ember are not the priority colours, and are never text colours.
const sheet = read("src/styles/board-mission-card.css");
const component = read("src/components/board-mission-card.tsx");
assert.doesNotMatch(sheet + component, /--color-(?:warning|danger)|--border-strong/);
assert.doesNotMatch(sheet, /--mission-(?:amber|ember)/);

// Only a settling brick moves, and not under reduced motion.
assert.match(sheet, /animation: board-mission-settle 160ms var\(--ease-decelerate\)/);
assert.match(sheet, /prefers-reduced-motion: reduce\) \{\s*\.board-mission-brick--fresh \{\s*animation: none;/);

// The phone card stays an ordinary card for now.
assert.doesNotMatch(read("src/components/board-card-stack.tsx"), /mission/i);

console.log("board-mission-tokens.test.ts: ok");
