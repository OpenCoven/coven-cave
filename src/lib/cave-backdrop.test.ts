// Backdrop vibe (cave-bq7s): unit tests for the pure derivation math, plus
// source pins for the storage split, the one-var accent cascade, and the
// layer/settings wiring.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import {
  dominantVibrantOklab,
  fitAccentToBackground,
  isFamiliarBackdropOn,
  readFamiliarBackdropImage,
  writeFamiliarBackdropImage,
} from "./cave-backdrop.ts";
import { createBackdropImageState } from "./backdrop-image-state.ts";
import { createDefaultPreferences } from "./preferences-schema.ts";
import { parseThemeColor, contrastRatio } from "./theme-contrast.ts";

// Known-missing familiar bytes are fetched once during normal navigation, but
// an in-app mutation invalidates the bounded negative cache immediately.
{
  const originalFetch = globalThis.fetch;
  let reads = 0;
  globalThis.fetch = async (_input, init) => {
    if (init?.method === "DELETE") return new Response(null, { status: 204 });
    reads += 1;
    return new Response(null, { status: 204 });
  };
  try {
    assert.equal(await readFamiliarBackdropImage("missing-cache-test"), null);
    assert.equal(await readFamiliarBackdropImage("missing-cache-test"), null);
    assert.equal(reads, 1, "a known-missing familiar backdrop is not refetched on rerender");
    await writeFamiliarBackdropImage("missing-cache-test", null);
    assert.equal(await readFamiliarBackdropImage("missing-cache-test"), null);
    assert.equal(reads, 2, "a backdrop mutation invalidates the known-missing cache");
  } finally {
    globalThis.fetch = originalFetch;
  }
}

// ── isFamiliarBackdropOn: explicit entry wins, else image presence ───────────
// (cave-kf8p) The default preserves cave-j0dz behavior: an uploaded image means
// ON when the user has never touched the switch.
assert.equal(isFamiliarBackdropOn({ familiars: {} }, "fam-a", true), true, "unset + image = on (compat)");
assert.equal(isFamiliarBackdropOn({ familiars: {} }, "fam-a", false), false, "unset + no image = off");
assert.equal(isFamiliarBackdropOn({ familiars: { "fam-a": true } }, "fam-a", false), true, "explicit on needs no image");
assert.equal(isFamiliarBackdropOn({ familiars: { "fam-a": false } }, "fam-a", true), false, "explicit off keeps the image dormant");
assert.equal(isFamiliarBackdropOn({ familiars: { "fam-b": true } }, "fam-a", false), false, "other familiars' entries don't leak");
assert.equal(
  isFamiliarBackdropOn({ familiars: {} }, "constructor", false),
  false,
  "prototype members never count as entries (id 'constructor' is a real slug)",
);
assert.equal(
  isFamiliarBackdropOn({ familiars: { constructor: true } }, "constructor", false),
  true,
  "an explicit own entry for a prototype-named id still works",
);

// ── dominantVibrantOklab: picks the vibrant hue, ignores neutrals ────────────
function pixels(colors: Array<[number, number, number]>, repeat = 1): Uint8ClampedArray {
  const out = new Uint8ClampedArray(colors.length * repeat * 4);
  let i = 0;
  for (let r = 0; r < repeat; r++) {
    for (const [red, green, blue] of colors) {
      out[i++] = red;
      out[i++] = green;
      out[i++] = blue;
      out[i++] = 255;
    }
  }
  return out;
}

{
  // Mostly gray with a strong orange minority — the orange must win.
  const data = pixels([
    ...Array.from({ length: 30 }, (): [number, number, number] => [128, 128, 128]),
    ...Array.from({ length: 10 }, (): [number, number, number] => [255, 120, 40]),
  ]);
  const seed = dominantVibrantOklab(data);
  assert.ok(seed, "a vibrant minority against neutral majority still yields a seed");
  assert.ok(seed.a > 0.05, `orange seed should sit in the +a half (got a=${seed.a.toFixed(3)})`);
}

// â”€â”€ durable image state: live replacement, migration, and retry semantics â”€â”€
{
  const oldImage = new Blob(["old"], { type: "image/jpeg" });
  const replacement = new Blob(["replacement"], { type: "image/jpeg" });
  const laterCentralImage = new Blob(["later"], { type: "image/jpeg" });
  let central: Blob | null = oldImage;
  let legacy: Blob | null = oldImage;
  let tombstoned = false;
  let revisions = 0;

  const state = createBackdropImageState({
    async readCentral() {
      return central ? { kind: "found", blob: central } : { kind: "missing" };
    },
    async readLegacy() {
      return legacy;
    },
    async persistCentral(blob) {
      central = blob;
      tombstoned = blob === null;
    },
    async mirrorLegacy(blob) {
      legacy = blob;
    },
    migrationBlocked() {
      return tombstoned;
    },
  });
  state.subscribe(() => {
    revisions += 1;
  });

  assert.equal(await state.read(), oldImage, "the initial central image is read");
  await state.write(replacement);
  assert.equal(revisions, 1, "replacing bytes publishes a live image revision");
  assert.equal(await state.read(), replacement, "the replacement is immediately readable from the live cache");

  await state.write(null);
  assert.equal(legacy, replacement, "an explicit clear leaves legacy IndexedDB bytes intact");
  assert.equal(await state.read(), null, "the canonical tombstone prevents legacy resurrection");

  // A missing/null result is never cached forever. If a different process
  // writes an image, the very next read can recover even before metadata sync.
  central = laterCentralImage;
  tombstoned = false;
  assert.equal(await state.read(), laterCentralImage, "a later central image replaces a prior null result");
}

{
  const legacy = new Blob(["legacy"], { type: "image/jpeg" });
  let central: Blob | null = null;
  let uploadAttempts = 0;
  let failFirstUpload = true;
  const state = createBackdropImageState({
    async readCentral() {
      return central ? { kind: "found", blob: central } : { kind: "missing" };
    },
    async readLegacy() {
      return legacy;
    },
    async persistCentral(blob) {
      uploadAttempts += 1;
      if (failFirstUpload) {
        failFirstUpload = false;
        throw new Error("sidecar temporarily unavailable");
      }
      central = blob;
    },
    async mirrorLegacy() {
      throw new Error("migration must not rewrite or delete the legacy source");
    },
    migrationBlocked() {
      return false;
    },
  });

  await assert.rejects(state.migrateLegacy(), /temporarily unavailable/);
  assert.equal(
    await state.migrateLegacy(),
    "uploaded",
    "a transient migration failure remains retryable",
  );
  assert.equal(uploadAttempts, 2);
  assert.equal(central, legacy, "the second migration attempt imports the legacy bytes");
  assert.equal(await state.migrateLegacy(), "already-complete", "a successful import is one-time");
}

{
  const fallback = new Blob(["fallback"], { type: "image/jpeg" });
  const recovered = new Blob(["central"], { type: "image/jpeg" });
  let reads = 0;
  const state = createBackdropImageState({
    async readCentral() {
      reads += 1;
      if (reads === 1) throw new Error("401 is not absence");
      return { kind: "found", blob: recovered };
    },
    async readLegacy() {
      return fallback;
    },
    async persistCentral() {},
    async mirrorLegacy() {},
    migrationBlocked() {
      return false;
    },
  });

  assert.equal(await state.read(), fallback, "legacy bytes can render during a transient/auth failure");
  assert.equal(await state.read(), recovered, "the next read retries instead of caching the fallback/null result");
  assert.equal(reads, 2);
}

{
  // Pure grayscale → no seed; the theme accent must stay.
  const data = pixels(Array.from({ length: 40 }, (_, i) => [i * 6, i * 6, i * 6]));
  assert.equal(dominantVibrantOklab(data), null, "a grayscale image has no vibe seed");
}

{
  // Transparent pixels are ignored entirely.
  const data = pixels([[255, 0, 0]]);
  data[3] = 0;
  assert.equal(dominantVibrantOklab(data), null, "fully transparent pixels carry no vibe");
}

// ── fitAccentToBackground: keeps ≥3:1 against the live background ───────────
{
  const seed = { L: 0.3, a: 0.12, b: 0.02 }; // dark red — too dark for a dark bg
  const css = fitAccentToBackground(seed, "oklch(0.13 0.022 293)");
  assert.match(css, /^oklch\(/, "fit emits an oklch() color");
  const rgb = parseThemeColor(css);
  const bg = parseThemeColor("oklch(0.13 0.022 293)");
  assert.ok(rgb && bg, "both colors parse");
  assert.ok(
    contrastRatio(rgb, bg) >= 3,
    `derived accent must reach 3:1 on the dark base (got ${contrastRatio(rgb, bg).toFixed(2)})`,
  );
}

{
  const seed = { L: 0.9, a: 0.1, b: 0.05 }; // near-white — too light for a light bg
  const css = fitAccentToBackground(seed, "oklch(0.97 0.005 293)");
  const rgb = parseThemeColor(css);
  const bg = parseThemeColor("oklch(0.97 0.005 293)");
  assert.ok(rgb && bg, "both colors parse");
  assert.ok(
    contrastRatio(rgb, bg) >= 3,
    `derived accent must reach 3:1 on the light base (got ${contrastRatio(rgb, bg).toFixed(2)})`,
  );
}

// ── source pins ──────────────────────────────────────────────────────────────
const lib = await readFile(new URL("./cave-backdrop.ts", import.meta.url), "utf8");
const layer = await readFile(new URL("../components/cave-backdrop-layer.tsx", import.meta.url), "utf8");
const css = await readFile(new URL("../styles/backdrop.css", import.meta.url), "utf8");
const settings = await readFile(new URL("../components/settings-appearance.tsx", import.meta.url), "utf8");
const workspace = await readFile(new URL("../components/workspace.tsx", import.meta.url), "utf8");
const backdropSettings = await readFile(new URL("../components/backdrop-settings.tsx", import.meta.url), "utf8");
const bootstrapController = await readFile(
  new URL("../components/preferences-bootstrap-controller.tsx", import.meta.url),
  "utf8",
);
const bootScript = await readFile(new URL("../../public/scripts/theme-init.js", import.meta.url), "utf8");

// The central API is canonical; old origin stores remain migration/mirror data.
assert.match(lib, /indexedDB\.open\(DB_NAME, DB_VERSION\)/, "legacy image bytes remain available for migration");
assert.match(lib, /PREFS_KEY = "cave:backdrop:v1"/, "legacy prefs remain a stable compatibility mirror");
assert.match(lib, /response\.status === 204 \|\| response\.status === 404/, "clean 204 and legacy 404 both classify a missing central image");
assert.match(lib, /FAMILIAR_BACKDROP_MISSING_TTL_MS = 5 \* 60_000/, "known-missing familiar backdrops are bounded-cached across normal navigation");
assert.match(lib, /familiarBackdropMissingUntil\.delete\(familiarId\)/, "familiar writes immediately invalidate the negative cache");
assert.doesNotMatch(lib, /\.delete\(IMAGE_KEY\)/, "legacy backdrop bytes are never deleted during migration or clear");

// Per-familiar enablement (cave-kf8p): the setter merges into the full map so
// sibling familiars' choices survive, and persists via the central prefs pipe.
assert.match(
  lib,
  /\{ \.\.\.readBackdropPrefs\(\)\.familiars, \[familiarId\]: enabled \}/,
  "setFamiliarBackdropEnabled preserves sibling familiar entries",
);
assert.match(
  lib,
  /while \(Object\.keys\(familiars\)\.length > MAX_FAMILIAR_BACKDROPS\)/,
  "the setter evicts before writing — an over-cap PATCH would terminally halt the prefs pipe",
);
assert.match(lib, /familiars: \{ \.\.\.central\.familiars \}/, "readBackdropPrefs copies the central familiars map");

// The vibe rides exactly one custom property, so clearing restores the theme.
assert.match(
  lib,
  /root\.style\.setProperty\("--accent-presence", fitAccentToBackground/,
  "the derived accent overrides --accent-presence inline (ring/tints cascade)",
);
assert.match(
  lib,
  /root\.style\.removeProperty\("--accent-presence"\)/,
  "disabling the match restores the theme accent untouched",
);
// Custom themes carry their accent as an inline property (no preset CSS
// behind them), so the restore path must hand the token back to the theme
// instead of blind-removing it — removal reverted user-edited accents the
// moment the layer re-applied (issue #3672).
assert.match(
  lib,
  /const themeAccent = customThemeAccent\(\);\s*if \(themeAccent\) root\.style\.setProperty\("--accent-presence", themeAccent\);\s*else root\.style\.removeProperty\("--accent-presence"\);/,
  "the restore path re-installs a custom theme's own accent (#3672)",
);
assert.match(
  lib,
  /if \(theme\.id !== "custom" \|\| !theme\.custom\) return null;/,
  "presets keep plain removal — their accent lives in theme CSS",
);
assert.match(
  lib,
  /activeCustomThemeVariables\(theme\.custom, mode\)\["--accent-presence"\]/,
  "the restored accent resolves through the same mode-group logic as applyThemeToRoot",
);

// The layer stays mounted and crossfades; only home/chat lift the opaque panes.
assert.match(layer, /data-on=\{active \? "true" : "false"\}/, "the layer crossfades via data-on");
assert.match(layer, /useBackdropImageRevision\(\)/, "the mounted layer subscribes to image replacements");
assert.match(
  layer,
  /useBackdropObjectUrl\(\{ scope: "app", enabled: wantsAppImage \}, imageRevision\)/,
  "the app image loads when app-enabled OR a familiar explicitly opted in (fallback), and reloads on byte replacement",
);
// Per-familiar switch semantics (cave-kf8p): explicit entry wins, image
// presence is the compat default, and the switch only ADDS enablement.
assert.match(
  layer,
  /familiarOn = familiarId\s*\?\s*isFamiliarBackdropOn\(prefs, familiarId, familiarUrl !== null\)\s*:\s*false/,
  "the layer derives familiar enablement through the shared default rule",
);
assert.match(
  layer,
  /effectiveEnabled = prefs\.enabled \|\| familiarOn/,
  "a familiar can enable the backdrop, never suppress the app-wide one",
);
assert.match(
  layer,
  /familiarImageShowing \? familiarUrl : imageUrl/,
  "a dormant familiar image never shows — the app image is the fallback",
);

{
  const preferences = createDefaultPreferences(true);
  const seed = { L: 0.3, a: 0.12, b: 0.02 };
  const background = "#15121b";
  preferences.appearance.backdrop = {
    ...preferences.appearance.backdrop,
    style: "image",
    enabled: true,
    matchAccent: true,
    accentSeed: seed,
  };
  preferences.appearance.theme.tokens = { "--bg-base": background };
  const inline = new Map<string, string>();
  const html = {
    style: {
      setProperty(name: string, value: string) { inline.set(name, String(value)); },
      removeProperty(name: string) { inline.delete(name); },
    },
    setAttribute() {},
    removeAttribute() {},
  };
  const storage = new Map<string, string>();
  vm.runInNewContext(bootScript, {
    document: {
      documentElement: html,
      getElementById: (id: string) => id === "cave-preferences-bootstrap"
        ? { textContent: JSON.stringify(preferences), getAttribute: () => "true" }
        : null,
    },
    localStorage: {
      getItem(key: string) { return storage.get(key) ?? null; },
      setItem(key: string, value: string) { storage.set(key, String(value)); },
      removeItem(key: string) { storage.delete(key); },
    },
    window: { matchMedia: () => ({ matches: true }) },
  });
  assert.equal(
    inline.get("--accent-presence"),
    fitAccentToBackground(seed, background),
    "pre-paint and hydrated backdrop accent fitting produce the same CSS value",
  );
}
assert.match(
  lib,
  /if \(urlRef\.current\) URL\.revokeObjectURL\(urlRef\.current\);\s*urlRef\.current = blob \? URL\.createObjectURL\(blob\)/,
  "the backdrop URL owner revokes the previous object URL before replacing or clearing it",
);
assert.match(layer, /root\.dataset\.backdropOn = "1"/, "the frontmost-surface flag rides <html>");
// Asserts the two scoping props, not the element's full shape. The trailing
// `/>` used to be part of this pattern, which made any ADDED prop fail a pin
// about scoping — the accent wash prop tripped it without changing either
// contract below.
assert.match(
  workspace,
  /<CaveBackdropLayer\s+active=\{mode === "chat"\}\s+familiarId=\{mode === "chat" \? activeId : null\}/,
  "the workspace scopes the backdrop to Chat, with the active chat familiar as the override scope",
);
// The accent seed follows the SAME scope as familiarId. Unscoped, Home (which
// has no single active familiar) would wash the room in whichever familiar was
// last selected in chat.
assert.match(
  workspace,
  /accent=\{\s*mode === "chat"\s*\?\s*resolvedFamiliars\.find\(\(f\) => f\.id === activeId\)\?\.color \?\? null\s*:\s*null\s*\}/,
  "the accent wash is seeded only from the active chat familiar, never on Home",
);
assert.match(css, /html\[data-backdrop-on\] \.shell-root,/, "shell panes go translucent only while a backdrop surface is frontmost");
assert.match(
  css,
  /@media \(prefers-reduced-transparency: reduce\)[\s\S]*display: none/,
  "reduced-transparency users get their solid surfaces back",
);
assert.doesNotMatch(css, /#[0-9a-fA-F]{3,8}\b/, "backdrop.css is tokens-only");

// One frosted surface over the image (#5956): the pane tabs, the chat title
// row and the composer dock used three different treatments (a 72% fill, bare
// blur, an opaque gradient), which read as stripes over the photo. They share
// the top bar's scrim + blur on desktop, with the same opaque fallbacks.
{
  const bands = "html\\[data-backdrop-on\\] \\.chat-scope-tabs,\\s*html\\[data-backdrop-on\\] \\.cave-chat-linear-header,\\s*html\\[data-backdrop-on\\] \\.cave-chat-linear \\.cave-composer-dock";
  assert.match(
    css,
    new RegExp(`@media \\(min-width: 768px\\) \\{\\s*${bands} \\{\\s*background: color-mix\\(in oklch, var\\(--bg-base\\) 46%, transparent\\);\\s*backdrop-filter: blur\\(var\\(--glass-blur\\)\\) saturate\\(var\\(--glass-saturate\\)\\);`),
    "the chat bands share one frosted surface on desktop",
  );
  assert.match(css, new RegExp(`@supports not[^{]*\\{\\s*@media \\(min-width: 768px\\) \\{\\s*${bands} \\{\\s*background: var\\(--bg-base\\);`), "no blur: the bands fall back to opaque");
  assert.match(css, new RegExp(`@media \\(prefers-reduced-transparency: reduce\\) and \\(min-width: 768px\\) \\{\\s*${bands} \\{\\s*background: var\\(--bg-base\\);\\s*backdrop-filter: none;`), "reduced transparency: opaque bands");
  assert.doesNotMatch(css, /74%-raised wash/, "the stale comment about a wash that no longer exists is gone");
}

// Readability over the image (cave-5oeu): the transcript flattens bubbles to
// bare text, so the reading column (and the group-chat shell) gets real glass
// — scrim + blur — and the quiet text lifts one contrast step. Engines
// without backdrop-filter fall back to a near-opaque fill instead of
// see-through text.
assert.match(
  css,
  /html\[data-backdrop-on\] \.cave-chat-linear \.cave-chat-thread,\s*html\[data-backdrop-on\] \.cave-group-chat-shell \{[^}]*backdrop-filter: blur\(var\(--glass-blur\)\)/,
  "the chat reading column sits on glass while the image is frontmost",
);
assert.match(
  css,
  /html\[data-backdrop-on\] \.cave-chat-linear,\s*html\[data-backdrop-on\] \.cave-group-chat-shell \{[^}]*--text-muted: var\(--text-secondary\)/,
  "quiet transcript text lifts to secondary strength over the image",
);
assert.match(
  css,
  /@supports not \(\(backdrop-filter: blur\(1px\)\)[\s\S]*?92%, transparent\)/,
  "no-blur engines get a near-opaque fill instead of see-through text",
);

assert.match(
  layer,
  /prefs\.style === "image" &&\n\s*\(prefs\.enabled \|\|/,
  "the workspace image loads only with Image selected",
);

assert.match(
  lib,
  /if \(active && prefs\.style === "image" && prefs\.matchAccent && prefs\.accentSeed\) \{/,
  "an image-sampled accent only drives the document for Image",
);

// Settings wiring: the Appearance section owns the controls.
assert.match(settings, /<BackdropSettings \/>/, "Appearance renders the backdrop controls");
assert.match(backdropSettings, /prepareBackdropImage\(file\)/, "picking an image downscales + derives the seed");
assert.match(backdropSettings, /accent matched to the image/i, "the pick announces the vibe match to AT");
assert.match(backdropSettings, /writeBackdropImage\(null\)/, "Clear removes the stored image");
assert.match(
  bootstrapController,
  /await initializeAppPreferences\(\)[\s\S]*migrateLegacyBackdropImage\(\)/,
  "legacy image migration runs after authenticated preference bootstrap even when Appearance is never opened",
);
assert.match(
  backdropSettings,
  /accept="image\/png,image\/jpeg,image\/webp,image\/avif,image\/heic,image\/heif"/,
  "the picker accepts HEIC/HEIF photos (cave-cjpb)",
);
assert.match(
  backdropSettings,
  /convert it to JPEG first/,
  "an undecodable HEIC gets an actionable announce, not the engine's decode error",
);

// ── Backdrop style plumbing (cave-99s9) ──────────────────────────────────────
// The client store starts still and mirrors the saved style after hydration.
{
  const src = await readFile(new URL("./cave-backdrop.ts", import.meta.url), "utf8");
  assert.match(src, /style: CaveBackdropStyle;/, "BackdropPrefs carries the style choice");
  assert.match(src, /style: "off",\n  familiars: \{\},/, "a fresh workspace starts with a static backdrop");
  assert.match(src, /style: central\.style,/, "readBackdropPrefs mirrors the central style");
}

assert.match(backdropSettings, /ariaLabel="Backdrop style"/, "the style picker is a labeled segmented control");
assert.match(
  backdropSettings,
  /writeBackdropPrefs\(\{ style, enabled: true \}\);/,
  "choosing an animation turns the backdrop on without needing an image",
);
assert.match(
  backdropSettings,
  /if \(prefs\.style === style && prefs\.enabled\) return;/,
  "choosing the current animation again restores enablement after a concurrent clear",
);
assert.match(
  backdropSettings,
  /const imagePresent = readAppPreferences\(\)\.appearance\.backdrop\.image\.present;/,
  "the Image selection uses the stored image-presence flag",
);
assert.match(
  backdropSettings,
  /writeBackdropPrefs\(\{ style, enabled: imagePresent \}\);/,
  "switching to Image stays on only when a stored image exists",
);
assert.match(
  backdropSettings,
  /\{prefs\.style === "image" \? \(/,
  "the image chooser and accent-match rows are image-style-only",
);

assert.match(
  backdropSettings,
  /if \(prefs\.style === "off" && !prefs\.enabled\) return;\n\s+writeBackdropPrefs\(\{ style, enabled: false \}\);/,
  "choosing Off disables the backdrop without discarding the stored image or accent seed",
);
assert.match(
  backdropSettings,
  /announce\("Backdrop off\."\);/,
  "turning the backdrop off is announced",
);

assert.match(lib, /if \(next\.style === "off"\) next\.enabled = false;/, "the backdrop write path keeps Off disabled");
assert.match(
  bootScript,
  /backdropEnabled && backdropStyle === "image" && backdropPrefs\.matchAccent !== false/,
  "the pre-paint sampled-accent branch is image-style-only, matching applyBackdropToDocument's guard",
);

// Familiar Look only promises the workspace image when Image is selected.
const lookTab = await readFile(
  new URL("../components/familiar-studio-look-tab.tsx", import.meta.url),
  "utf8",
);
assert.match(
  lookTab,
  /: prefs\.style === "image" && appImagePresent/,
  "the 'app backdrop image is used' note requires the image style — an app set to Off shows tint-only copy",
);

console.log("cave-backdrop.test.ts: ok");
