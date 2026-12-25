// Generate a TRIMMED Phosphor icon collection containing only the icons the
// app actually references (the `ICON_NAMES` whitelist in src/lib/icon.tsx).
//
// Why: src/lib/icon.tsx used to `import phCollection from
// "@iconify-json/ph/icons.json"` and `addCollection(...)` the WHOLE set —
// ~4.5 MB / 9000+ icons — into the client bundle, even though only ~240 are
// used. A static JSON data import can't be tree-shaken, so the full file
// shipped. This emits `src/lib/ph-icons-subset.json` (committed) holding just
// the used icons + the aliases they resolve through.
//
// Run: `node scripts/generate-icon-subset.mjs` (wired into `prebuild`).
// The committed output is kept in sync by src/lib/icon-subset.test.ts.

import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

import { isDirectRun } from "./direct-run.mjs";
import { computeInputFingerprint, isPrebuildStepCurrent, markPrebuildStepCurrent } from "./prebuild-cache.mjs";

const require = createRequire(import.meta.url);

export const ICON_TSX_URL = new URL("../src/lib/icon.tsx", import.meta.url);
export const SUBSET_URL = new URL("../src/lib/ph-icons-subset.json", import.meta.url);
export const CARET_MASK_URL = new URL("../public/icons/ph-caret-right.svg", import.meta.url);
export const GLYPH_URL = new URL("../src/lib/ph-glyph-catalog.json", import.meta.url);
export const FAMILIAR_GLYPH_TS_URL = new URL("../src/lib/familiar-glyph.ts", import.meta.url);
export const FAMILIAR_CORE_URL = new URL("../src/lib/ph-familiar-core.json", import.meta.url);

// Variant suffixes Phosphor uses; stripping them gives the base glyph name.
const GLYPH_VARIANT_RE = /-fill$|-bold$|-duotone$|-light$|-thin$/;

/** Load the full upstream Phosphor collection. */
export function loadPhosphorCollection() {
  return require("@iconify-json/ph/icons.json");
}

/** Extract the `ph:<name>` whitelist from icon.tsx without importing the
 *  (client-only) module. The array is a flat list of quoted literals. */
export function usedIconNames(iconTsxText) {
  const block = iconTsxText.match(/ICON_NAMES\s*=\s*\[([\s\S]*?)\]\s*as const;/);
  if (!block) throw new Error("Could not find the ICON_NAMES array in icon.tsx");
  const names = [...block[1].matchAll(/"ph:([^"]+)"/g)].map((m) => m[1]);
  return [...new Set(names)].sort();
}

/** Extract the deliberately-small always-loaded familiar glyph whitelist. */
export function familiarCoreGlyphNames(familiarGlyphText) {
  const block = familiarGlyphText.match(
    /FAMILIAR_CORE_GLYPH_NAMES\s*=\s*\[([\s\S]*?)\]\s*as const;/,
  );
  if (!block) throw new Error("Could not find FAMILIAR_CORE_GLYPH_NAMES in familiar-glyph.ts");
  const names = [...block[1].matchAll(/"ph:([^"]+)"/g)].map((m) => m[1]);
  return [...new Set(names)].sort();
}

/**
 * Build a minimal IconifyJSON collection for `names`. Resolves alias chains so
 * the parent glyph is included. Returns { subset, missing } — `missing` lists
 * any whitelisted name that doesn't exist in Phosphor (a typo to fix).
 */
export function buildSubset(collection, names) {
  const icons = {};
  const aliases = {};
  const missing = [];

  for (const name of names) {
    if (collection.icons?.[name]) {
      icons[name] = collection.icons[name];
      continue;
    }
    // Follow the alias chain to its concrete parent icon.
    let cursor = name;
    let resolved = false;
    const seen = new Set();
    while (collection.aliases?.[cursor] && !seen.has(cursor)) {
      seen.add(cursor);
      aliases[cursor] = collection.aliases[cursor];
      cursor = collection.aliases[cursor].parent;
      if (collection.icons?.[cursor]) {
        icons[cursor] = collection.icons[cursor];
        resolved = true;
        break;
      }
    }
    if (!resolved) missing.push(name);
  }

  // Deterministic key order so the committed file diffs cleanly.
  const sortedIcons = {};
  for (const k of Object.keys(icons).sort()) sortedIcons[k] = icons[k];
  const sortedAliases = {};
  for (const k of Object.keys(aliases).sort()) sortedAliases[k] = aliases[k];

  const subset = { prefix: collection.prefix, icons: sortedIcons };
  if (Object.keys(sortedAliases).length) subset.aliases = sortedAliases;
  if (typeof collection.width === "number") subset.width = collection.width;
  if (typeof collection.height === "number") subset.height = collection.height;
  return { subset, missing };
}

/**
 * Build the glyph-picker catalog subset: exactly the glyphs the familiar glyph
 * picker offers — ONE variant per base name, preferring `-fill` for visual
 * weight (mirrors the dedup in src/lib/glyph-catalog.ts). Shipping only these
 * ~1.5k glyphs instead of all ~9k icons keeps every picker choice while
 * dropping the unused weight/duotone/thin variants nobody can select.
 */
export function buildGlyphSubset(collection) {
  const names = Object.keys(collection.icons ?? {});
  const byBase = new Map();
  for (const n of names) {
    const base = n.replace(GLYPH_VARIANT_RE, "");
    if (n.endsWith("-fill")) byBase.set(base, n);
    else if (!byBase.has(base)) byBase.set(base, n);
  }
  const chosen = [...byBase.values()];
  const icons = {};
  for (const n of chosen.sort()) icons[n] = collection.icons[n];
  const subset = { prefix: collection.prefix, icons };
  if (typeof collection.width === "number") subset.width = collection.width;
  if (typeof collection.height === "number") subset.height = collection.height;
  return subset;
}

/** Canonical serialization shared by the generator and the freshness test. */
export function serializeSubset(subset) {
  return JSON.stringify(subset) + "\n";
}

export function serializeCaretMask(subset) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${subset.width} ${subset.height}">${subset.icons["caret-right"].body}</svg>\n`;
}

/** Full pipeline: read icon.tsx + Phosphor, return both subsets. */
export function generate() {
  const iconTsx = readFileSync(ICON_TSX_URL, "utf8");
  const familiarGlyphTs = readFileSync(FAMILIAR_GLYPH_TS_URL, "utf8");
  const names = usedIconNames(iconTsx);
  const familiarCoreNames = familiarCoreGlyphNames(familiarGlyphTs);
  const collection = loadPhosphorCollection();
  const { subset, missing } = buildSubset(collection, names);
  const { subset: familiarCore, missing: missingFamiliarCore } = buildSubset(
    collection,
    familiarCoreNames,
  );
  const glyphs = buildGlyphSubset(collection);
  return {
    subset,
    missing,
    names,
    glyphs,
    familiarCore,
    familiarCoreNames,
    missingFamiliarCore,
  };
}

function iconSubsetFingerprint() {
  return computeInputFingerprint([
    fileURLToPath(ICON_TSX_URL),
    fileURLToPath(FAMILIAR_GLYPH_TS_URL),
    fileURLToPath(import.meta.url),
    require.resolve("@iconify-json/ph/package.json"),
  ]);
}

function writeIfChanged(url, content) {
  try {
    if (readFileSync(url, "utf8") === content) return false;
  } catch {
    // Missing file — write below.
  }
  writeFileSync(url, content);
  return true;
}

// CLI entry — write all generated collections (and hard-fail on unknown names).
if (isDirectRun(import.meta.url)) {
  const checkOnly = process.argv.includes("--check");
  const force = process.argv.includes("--force");
  const outputPaths = [SUBSET_URL, CARET_MASK_URL, GLYPH_URL, FAMILIAR_CORE_URL].map(fileURLToPath);
  const fingerprint = !checkOnly ? iconSubsetFingerprint() : "";
  if (!checkOnly && !force && isPrebuildStepCurrent("icon-subset", fingerprint, outputPaths)) {
    console.log("✓ icon subsets already current");
    process.exit(0);
  }
  const {
    subset,
    missing,
    names,
    glyphs,
    familiarCore,
    familiarCoreNames,
    missingFamiliarCore,
  } = generate();
  const allMissing = [...missing, ...missingFamiliarCore];
  if (allMissing.length) {
    console.error(`✗ ${allMissing.length} icon name(s) not found in Phosphor: ${allMissing.join(", ")}`);
    process.exit(1);
  }
  const subsetText = serializeSubset(subset);
  const caretText = serializeCaretMask(subset);
  const glyphsText = serializeSubset(glyphs);
  const familiarCoreText = serializeSubset(familiarCore);
  if (checkOnly) {
    const checks = [
      [SUBSET_URL, subsetText, "src/lib/ph-icons-subset.json"],
      [CARET_MASK_URL, caretText, "public/icons/ph-caret-right.svg"],
      [GLYPH_URL, glyphsText, "src/lib/ph-glyph-catalog.json"],
      [FAMILIAR_CORE_URL, familiarCoreText, "src/lib/ph-familiar-core.json"],
    ];
    for (const [url, expected, label] of checks) {
      let actual = "";
      try { actual = readFileSync(url, "utf8"); } catch { /* missing */ }
      if (actual !== expected) {
        console.error(`✗ ${label} is stale; run node scripts/generate-icon-subset.mjs --force`);
        process.exit(1);
      }
    }
    console.log(`✓ icon subsets verified (${names.length} chrome, ${familiarCoreNames.length} startup, ${Object.keys(glyphs.icons).length} picker)`);
    process.exit(0);
  }
  writeIfChanged(SUBSET_URL, subsetText);
  // CSS masks cannot mount the React Icon component.
  writeIfChanged(CARET_MASK_URL, caretText);
  writeIfChanged(GLYPH_URL, glyphsText);
  writeIfChanged(FAMILIAR_CORE_URL, familiarCoreText);
  markPrebuildStepCurrent("icon-subset", fingerprint);
  const kb = (s) => (Buffer.byteLength(s) / 1024).toFixed(1);
  console.log(`✓ ph-icons-subset.json:  ${names.length} chrome icons, ${kb(subsetText)} KB`);
  console.log(`✓ ph-familiar-core.json: ${familiarCoreNames.length} startup glyphs, ${kb(familiarCoreText)} KB`);
  console.log(`✓ ph-glyph-catalog.json: ${Object.keys(glyphs.icons).length} picker glyphs, ${kb(glyphsText)} KB`);
}
