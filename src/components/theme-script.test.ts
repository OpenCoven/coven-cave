import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

import { createDefaultPreferences, type CavePreferences } from "../lib/preferences-schema.ts";

const component = readFileSync(new URL("./theme-script.tsx", import.meta.url), "utf8");
const layout = readFileSync(new URL("../app/layout.tsx", import.meta.url), "utf8");
const bootScript = readFileSync(new URL("../../public/scripts/theme-init.js", import.meta.url), "utf8");

assert.doesNotMatch(
  component,
  /import Script from "next\/script"/,
  "the pre-paint scripts must be plain server-rendered script elements",
);
assert.match(
  component,
  /authoritative = true[\s\S]*authoritative\?: boolean/,
  "ThemeScript should distinguish canonical snapshots from paint-only snapshots",
);
assert.match(
  component,
  /id="cave-preferences-bootstrap"[\s\S]*type="application\/json"[\s\S]*data-authoritative=[\s\S]*serializePreferencesBootstrap\(preferences\)[\s\S]*id="theme-init"/,
  "the inert, provenance-marked bootstrap must precede the synchronous appearance script",
);
assert.match(
  component,
  /JSON\.stringify\(preferences\)[\s\S]*replace\(\/<\/g, "\\\\u003c"\)[\s\S]*replace\(\/\\u2028\/g, "\\\\u2028"\)[\s\S]*replace\(\/\\u2029\/g, "\\\\u2029"\)/,
  "bootstrap JSON must escape script-breaking characters",
);
assert.match(
  component,
  /<script id="theme-init" src="\/scripts\/theme-init\.js" \/>/,
  "ThemeScript should load the external parser-blocking initializer",
);
// Keep the parser-blocking appearance order established in #5441.
assert.doesNotMatch(
  component,
  /from "next\/script"|<Script\b/,
  "ThemeScript must not route the initializer through next/script: beforeInteractive defers it past first paint (issue #5441)",
);

assert.match(
  layout,
  /export default function RootLayout/,
  "the root layout should render synchronously",
);
assert.doesNotMatch(
  layout,
  /loadPreferences|migrateCaveHomeOnce|await /,
  "first shell delivery must not enter preferences or reconciliation",
);
assert.match(
  layout,
  /<head>\s*<DocumentBootScripts>\s*<ThemeScript preferences=\{preferences\} authoritative=\{false\} \/>\s*<DevCacheResetScript \/>\s*<SidecarAuthBridge \/>\s*<\/DocumentBootScripts>\s*<\/head>/,
  "the server insertion boundary owns all parser-time scripts in boot order",
);
assert.match(
  layout,
  /<PreferencesBootstrapController \/>/,
  "post-hydration migration and write flushing should be mounted app-wide",
);

assert.match(
  bootScript,
  /getElementById\("cave-preferences-bootstrap"\)[\s\S]*JSON\.parse\(node\.textContent\)/,
  "the initializer should consume the server bootstrap instead of treating origin storage as authoritative",
);
assert.match(
  bootScript,
  /bootstrap\.version !== 1[\s\S]*data-authoritative[\s\S]*__COVEN_CAVE_PREFERENCES_AUTHORITATIVE__/,
  "the supported preference schema and its provenance should be exposed to the client store",
);
assert.match(bootScript, /cave:paint-bootstrap-applied/, "paint bootstrap timing is observable");
assert.match(
  bootScript,
  /function stored\(key, fallback\) \{\s*if \(initialized\) return fallback;/,
  "an initialized canonical snapshot must win over stale localStorage from any loopback origin",
);
assert.match(
  bootScript,
  /if \(initialized\) \{[\s\S]*safeSet\("coven-theme"[\s\S]*safeSet\("cave:mobile-mode-enabled"/,
  "legacy origin keys may be mirrored only as a compatibility cache",
);
assert.match(
  bootScript,
  /var theme = String\(stored\("coven-theme", themePrefs\.id \|\| "coven"\)\)/,
  "an uninitialized store may still seed the one-time current-origin migration path",
);

assert.match(bootScript, /setAttribute\("data-theme", theme\)/, "bootstrap applies data-theme");
assert.match(bootScript, /setAttribute\("data-mode", mode\)/, "bootstrap applies data-mode");
assert.match(bootScript, /appearance\.screenScale[\s\S]*data-screen-scale/, "bootstrap applies screen scale");
assert.match(bootScript, /reading\.leading[\s\S]*--cave-reading-leading/, "bootstrap applies reading settings");
assert.match(bootScript, /appearance\.cornerRadius[\s\S]*--radius-control/, "bootstrap applies corner radius");
assert.match(bootScript, /appearance\.backdrop[\s\S]*data-backdrop/, "bootstrap applies backdrop settings");

for (const legacy of ["mood-c", "sky", "orchid", "midnight", "openai"]) {
  assert.ok(bootScript.includes(`"${legacy}"`), `legacy theme migration contains ${legacy}`);
}
// The allowlist itself, not just a mention anywhere: the retired ids still
// appear in the rename map, so an includes() check could not tell them apart.
assert.deepEqual(
  JSON.parse(bootScript.match(/var valid = (\[[^\]]*\]);/)?.[1] ?? "null"),
  ["coven", "ember", "slate", "ghosty", "claymorphism", "claude", "codex", "custom"],
  "pre-paint theme allowlist is exactly the current roster",
);
// Retired themes (#6724) and Tide's legacy sky alias paint as Coven.
for (const retired of ["sky", "tide", "pastel-dreams", "snow", "contrast", "solstice"]) {
  assert.match(bootScript, new RegExp(`"${retired}": "coven"`), `pre-paint maps retired ${retired} to Coven`);
}
for (const removed of ["grove", "bloom", "dusk", "mist", "hex", "bane", "beacon", "trucker", "meatseeks"]) {
  assert.doesNotMatch(bootScript, new RegExp(`"${removed}"`), `pre-paint theme allowlist omits ${removed}`);
}

function executeBootstrap(preferences: CavePreferences) {
  const inline = new Map<string, string>();
  const attributes = new Map<string, string>();
  const storage = new Map<string, string>();
  const html = {
    style: {
      setProperty(name: string, value: unknown) { inline.set(name, String(value)); },
      removeProperty(name: string) { inline.delete(name); },
    },
    setAttribute(name: string, value: unknown) { attributes.set(name, String(value)); },
    removeAttribute(name: string) { attributes.delete(name); },
  };
  const localStorage = {
    getItem(key: string) { return storage.has(key) ? storage.get(key) : null; },
    setItem(key: string, value: unknown) { storage.set(key, String(value)); },
    removeItem(key: string) { storage.delete(key); },
  };
  const window = { matchMedia: () => ({ matches: true }) };
  vm.runInNewContext(bootScript, {
    document: {
      documentElement: html,
      getElementById: (id: string) => id === "cave-preferences-bootstrap"
        ? { textContent: JSON.stringify(preferences), getAttribute: () => "true" }
        : null,
    },
    localStorage,
    window,
  });
  return { inline, attributes };
}

const defaultBoot = executeBootstrap(createDefaultPreferences(true));
for (const property of [
  "--font-serif", "--font-sans", "--font-mono",
  "--cave-reading-leading", "--cave-reading-tracking", "--cave-reading-align",
  "--cave-reading-width", "--cave-reading-weight", "--cave-reading-hyphens",
  "--radius", "--radius-control", "--radius-card", "--radius-panel", "--radius-pill",
]) {
  assert.equal(
    defaultBoot.inline.has(property),
    false,
    `default ${property} should reveal the preset/custom stylesheet instead of becoming an inline override`,
  );
}

const explicitPreferences = createDefaultPreferences(true);
explicitPreferences.appearance.fonts = {
  serif: "eb-garamond",
  sans: "source-sans-3",
  mono: "source-code-pro",
};
explicitPreferences.appearance.reading = {
  size: 1,
  leading: "relaxed",
  tracking: "wider",
  align: "justify",
  width: "narrow",
  weight: "medium",
  hyphens: "on",
};
explicitPreferences.appearance.cornerRadius = "round";
const explicitBoot = executeBootstrap(explicitPreferences);
for (const property of [
  "--font-sans", "--font-mono",
  "--cave-reading-leading", "--cave-reading-tracking", "--cave-reading-align",
  "--cave-reading-width", "--cave-reading-weight", "--cave-reading-hyphens",
  "--radius", "--radius-control", "--radius-card", "--radius-panel", "--radius-pill",
]) {
  assert.equal(
    explicitBoot.inline.has(property),
    true,
    `explicit non-default ${property} should be restored before paint`,
  );
}
assert.equal(
  explicitBoot.inline.has("--font-serif"),
  false,
  "a default slot in an otherwise non-default approved font pair should still reveal theme CSS",
);

// Radius ladder parity (cave-uvwhh / #4350). These literals are duplicated from
// CORNER_RADIUS_VALUES in src/lib/appearance-corner-radius.ts, which the boot
// script cannot import — it runs before any module resolves. Asserting the same
// numbers on both sides is what makes that duplication safe: change one without
// the other and one of the two suites fails.
//
// --radius-panel is the one this pins hardest. It was missing from both paths,
// so "Sharp" left every modal and panel at the :root 16px while the cards inside
// them dropped to 4px.
for (const [property, expected] of [
  ["--radius", "0.875rem"],
  ["--radius-control", "12px"],
  ["--radius-card", "16px"],
  ["--radius-panel", "20px"],
  ["--radius-pill", "999px"],
]) {
  assert.equal(
    explicitBoot.inline.get(property),
    expected,
    `boot script must apply ${property}: ${expected} at corner radius "round" ` +
      "(keep in sync with CORNER_RADIUS_VALUES in src/lib/appearance-corner-radius.ts)",
  );
}

{
  const px = (property: string) => {
    const value = explicitBoot.inline.get(property);
    assert.ok(value, `boot script must set ${property}`);
    return Number.parseFloat(value);
  };
  const control = px("--radius-control");
  const card = px("--radius-card");
  const panel = px("--radius-panel");
  assert.ok(
    control < card && card < panel,
    `the pre-paint radius ladder must stay ordered control < card < panel, got ${control} / ${card} / ${panel}`,
  );
}

console.log("theme-script.test.ts OK");
