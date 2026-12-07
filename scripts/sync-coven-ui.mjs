// Update only the default Coven palette and type roles. Packaged clients use the
// checked-in result, including when the desktop app starts without a connection.
import { readFile, writeFile } from "node:fs/promises";
import postcss from "postcss";

const root = new URL("../", import.meta.url);
const source = "https://raw.githubusercontent.com/OpenCoven/ui/main/apps/specimens/src/coven-theme.css";
let upstreamCss;
try {
  const response = await fetch(source, { signal: AbortSignal.timeout(5000) });
  if (!response.ok) throw new Error(`OpenCoven UI returned ${response.status}`);
  upstreamCss = await response.text();
} catch (error) {
  if (!process.argv.includes("--offline-ok")) throw error;
  console.warn("OpenCoven UI unavailable. Using the bundled Coven theme.");
  process.exit(0);
}

const upstream = postcss.parse(upstreamCss);

function findRule(sheet, selector) {
  const rule = sheet.nodes.find(node => node.selector === selector);
  if (!rule) throw new Error(`Missing theme selector ${selector}`);
  return rule;
}
function declaration(rule, name) {
  const decl = rule.nodes.find(node => node.prop === `--${name}`);
  if (!decl) throw new Error(`Missing theme token --${name}`);
  return decl;
}
const profiles = {
  light: findRule(upstream, ':root[data-presentation="coven"]'),
  dark: findRule(upstream, ':root[data-presentation="coven"].dark'),
};
function color(mode, name) {
  const value = declaration(profiles[mode], name).value;
  if (!/^(?:#[\da-f]{6}|oklch\([\d.% /]+\))$/i.test(value)) throw new Error(`Unsupported ${mode} --${name}: ${value}`);
  return value;
}
const surfaceSlots = {
  background: "oc-bg", foreground: "oc-text", card: "oc-surface-1", popover: "popover",
  secondary: "oc-surface-2", muted: "oc-surface-2", accent: "oc-surface-2",
  "bg-panel": "oc-surface-1", "bg-elevated": "oc-surface-2", "bg-hover": "oc-surface-3",
  "muted-foreground": "oc-text-muted", "accent-presence": "oc-presence",
  "card-foreground": "oc-text", "popover-foreground": "oc-text",
  "secondary-foreground": "oc-text", "accent-foreground": "oc-text",
};
const paths = ["src/styles/globals/foundations.css", "src/lib/theme-palettes.ts", "src/lib/font-catalog.ts"];
const originals = await Promise.all(paths.map(path => readFile(new URL(path, root), "utf8")));
const [foundation, palettes, catalog] = originals;
const css = postcss.parse(foundation);
for (const [mode, selector] of Object.entries({ dark: ":root", light: ':root[data-mode="light"]' })) {
  const rule = findRule(css, selector);
  for (const [slot, sourceSlot] of Object.entries(surfaceSlots)) declaration(rule, slot).value = color(mode, sourceSlot);
}

const swatches = palettes.replace(/  coven: \{[^}]+\}/, block =>
  block.replace(/(accentDark|accentLight|bgDark|bgLight): "[^"]+"/g, (_, key) =>
    `${key}: "${color(key.endsWith("Dark") ? "dark" : "light", key.startsWith("bg") ? "oc-bg" : "oc-presence")}"`));
const roles = css.nodes.find(node => node.type === "atrule" && node.name === "theme" && node.params === "inline");
const fontIds = {};
for (const [slot, sourceSlot] of Object.entries({ sans: "oc-font-reading", serif: "font-editorial", mono: "oc-font-mono" })) {
  const family = declaration(profiles.light, sourceSlot).value.split(",")[0].trim().replaceAll('"', "");
  const line = catalog.split("\n").find(entry => entry.includes(`label: "${family}"`) && entry.includes(`slot: "${slot}"`));
  const id = line?.match(/id: "([\w-]+)"/)?.[1];
  const variable = line?.match(/cssVar: "(--[\w-]+)"/)?.[1];
  if (!id || !variable) throw new Error(`Bundle ${family} for the Coven ${slot} role before syncing.`);
  declaration(roles, `font-${slot}`).value = `var(${variable})`;
  fontIds[slot] = id;
}
const fontCatalog = catalog.replace(/(export const DEFAULT_FONT_ID[^}]+)}/, block =>
  block.replace(/(serif|sans|mono): "[^"]+"/g, (_, slot) => `${slot}: "${fontIds[slot]}"`));
const updates = [css.toString(), swatches, fontCatalog];
const changed = paths.filter((_, index) => originals[index] !== updates[index]);
if (changed.length && process.argv.includes("--check")) throw new Error(`Theme drift in ${changed.join(", ")}. Run pnpm theme:sync.`);
for (const [index, path] of paths.entries()) {
  if (changed.includes(path)) await writeFile(new URL(path, root), updates[index]);
}
console.log(changed.length ? `Updated ${changed.join(", ")}.` : "Coven theme matches OpenCoven UI.");
