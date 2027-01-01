import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";

import {
  applyPreferencesPatch,
  createDefaultPreferences,
  legacyStorageToPreferencesPatch,
  normalizeCavePreferences,
  preferencesToLegacyStorage,
  PreferencesValidationError,
  validatePreferencesPatch,
  VOICE_PREFERENCE_ID_MAX_LENGTH,
} from "./preferences-schema.ts";

const defaults = createDefaultPreferences(false);
assert.equal(defaults.version, 1);
assert.equal(defaults.initialized, false);
assert.equal(defaults.appearance.theme.id, "coven");
assert.equal(defaults.appearance.fonts.sans, "inter");
assert.equal(defaults.appearance.datetime.clock, "12h");
assert.equal(defaults.general.celebrations, true, "progression celebrations default on");
assert.equal(defaults.phone.mobileMode, true);
assert.equal(defaults.appearance.splashCursor, false);
assert.equal(normalizeCavePreferences({ appearance: {} }).appearance.splashCursor, false);
assert.equal(applyPreferencesPatch(defaults, validatePreferencesPatch({ appearance: { splashCursor: true } })).appearance.splashCursor, true);
assert.throws(() => validatePreferencesPatch({ appearance: { splashCursor: "true" } }), PreferencesValidationError);

const fullPatch = validatePreferencesPatch({
  appearance: {
    theme: { id: "ember", modePreference: "light", resolvedMode: "light" },
    fonts: { serif: "eb-garamond", sans: "source-sans-3", mono: "source-code-pro" },
    screenScale: 125,
    reading: {
      leading: "relaxed",
      tracking: "wide",
      align: "justify",
      width: "narrow",
      weight: "light",
      hyphens: "on",
    },
    datetime: { clock: "24h", date: "ddmm", density: "verbose" },
    recentColors: ["#112233", "#aabbcc"],
    cornerRadius: "round",
    backdrop: {
      enabled: true,
      intensity: 64,
      matchAccent: false,
      accentSeed: { L: 0.6, a: 0.1, b: -0.08 },
    },
  },
  general: { celebrations: false },
  phone: { mobileMode: false },
});

const initialized = applyPreferencesPatch(
  defaults,
  fullPatch,
  new Date("2026-07-11T12:00:00.000Z"),
);
assert.equal(initialized.initialized, true);
assert.equal(initialized.revision, 1);
assert.equal(initialized.appearance.theme.selectionRevision, 1);
assert.equal(initialized.appearance.theme.id, "ember");
assert.equal(initialized.appearance.screenScale, 125);
assert.equal(initialized.appearance.reading.width, "narrow");
assert.equal(initialized.appearance.datetime.density, "verbose");
assert.equal(initialized.appearance.cornerRadius, "round");
assert.equal(initialized.appearance.backdrop.intensity, 64);
assert.equal(initialized.general.celebrations, false, "celebrations patch lands");
assert.equal(initialized.phone.mobileMode, false);

const tokensPublished = applyPreferencesPatch(
  initialized,
  validatePreferencesPatch({ appearance: { theme: { tokens: { "--bg-base": "#120d0a" } } } }),
  new Date("2026-07-11T12:01:00.000Z"),
);
assert.equal(tokensPublished.revision, 2);
assert.equal(
  tokensPublished.appearance.theme.selectionRevision,
  1,
  "resolved token publication must not advance the selection revision",
);

const selectedAgain = applyPreferencesPatch(
  tokensPublished,
  validatePreferencesPatch({ appearance: { theme: { id: "claymorphism", modePreference: "dark" } } }),
  new Date("2026-07-11T12:02:00.000Z"),
);
assert.equal(selectedAgain.appearance.theme.selectionRevision, 3);
assert.equal(selectedAgain.appearance.fonts.sans, "source-sans-3");
assert.equal(selectedAgain.appearance.reading.width, "narrow");
assert.equal(selectedAgain.appearance.cornerRadius, "round");
assert.equal(
  selectedAgain.appearance.backdrop.intensity,
  64,
  "selecting a preset must preserve independent appearance preferences",
);

const customTheme = {
  name: "Three-layer custom",
  cssVars: {
    theme: { "--font-sans": "Custom Sans", radius: "1rem" },
    light: { background: "#fafafa", "--accent-presence": "#3366ff" },
    dark: { background: "#101216", "--accent-presence": "#88aaff" },
  },
};
const customTokens = {
  "--bg-base": "#101216",
  "--text-primary": "#f4f6ff",
  "--accent-presence": "#88aaff",
};
const customPersisted = applyPreferencesPatch(
  createDefaultPreferences(false),
  validatePreferencesPatch({
    appearance: {
      theme: {
        id: "custom",
        modePreference: "system",
        resolvedMode: "dark",
        custom: customTheme,
        tokens: customTokens,
      },
    },
  }),
  new Date("2026-07-11T12:03:00.000Z"),
);
const customRoundTrip = normalizeCavePreferences(JSON.parse(JSON.stringify(customPersisted)));
assert.equal(customRoundTrip.appearance.theme.id, "custom");
assert.deepEqual(
  customRoundTrip.appearance.theme.custom,
  customTheme,
  "canonical JSON round-trip preserves theme-level and light/dark custom CSS groups",
);
assert.deepEqual(
  customRoundTrip.appearance.theme.tokens,
  customTokens,
  "canonical JSON round-trip preserves resolved native-client tokens",
);
const customLegacyRoundTrip = legacyStorageToPreferencesPatch(
  preferencesToLegacyStorage(customRoundTrip),
);
assert.deepEqual(
  customLegacyRoundTrip.appearance?.theme?.custom,
  customTheme,
  "the compatibility cache can seed all three custom CSS groups during one-time migration",
);

for (const invalid of [
  { authToken: "secret" },
  { appearance: { theme: { id: "not-a-theme" } } },
  { appearance: { fonts: { sans: "remote-font-url" } } },
  { appearance: { backdrop: { image: { mime: "image/svg+xml" } } } },
  { general: { newsHeadlines: false } },
  { general: { quickChatShortcut: "true" } },
  { phone: { mobileMode: "yes" } },
]) {
  assert.throws(
    () => validatePreferencesPatch(invalid),
    PreferencesValidationError,
    "the API patch validator should reject unknown, secret, and out-of-domain data",
  );
}

const recovered = normalizeCavePreferences({
  version: 999,
  initialized: true,
  revision: -4,
  authToken: "must-not-survive",
  appearance: {
    theme: { id: "<script>", tokens: { bad: "value", "--ok": "#123456" } },
    screenScale: 999,
    recentColors: ["#AABBCC", "bad", "#aabbcc"],
    backdrop: { intensity: 999, image: { mime: "image/svg+xml" } },
  },
});
assert.equal(recovered.version, 1);
assert.equal(recovered.revision, 0);
assert.equal(recovered.appearance.theme.id, "coven");
assert.deepEqual(recovered.appearance.theme.tokens, { "--ok": "#123456" });
assert.equal(recovered.appearance.screenScale, 100);
assert.deepEqual(recovered.appearance.recentColors, ["#aabbcc"]);
assert.equal(recovered.appearance.backdrop.intensity, 100);
assert.equal(recovered.appearance.backdrop.image.mime, null);
assert.equal(Object.hasOwn(recovered, "authToken"), false);

for (const removed of ["grove", "bloom", "dusk", "mist", "hex", "bane", "beacon", "trucker", "meatseeks"]) {
  const normalized = normalizeCavePreferences({ appearance: { theme: { id: removed } } });
  assert.equal(normalized.appearance.theme.id, "coven", `${removed} falls back to Coven after removal`);
  const patch = validatePreferencesPatch({ appearance: { theme: { id: removed } } });
  assert.equal(patch.appearance?.theme?.id, "coven", `${removed} API updates migrate to Coven before validation`);
}

const legacyPatch = legacyStorageToPreferencesPatch({
  "coven-theme": "orchid",
  "coven-mode": "light",
  "cave:font:sans": "source-sans-3",
  "cave:screen-scale": "150",
  "cave:reading-width": "medium",
  "cave:datetime-clock": "24h",
  "cave:corner-radius": "sharp",
  "cave:mobile-mode-enabled": "false",
  "cave:backdrop:v1": JSON.stringify({ enabled: true, intensity: 70 }),
  authToken: "ignored",
  "coven-access-token": "ignored",
});
assert.equal(legacyPatch.appearance?.theme?.id, "coven");
assert.equal(legacyPatch.appearance?.fonts?.sans, "source-sans-3");
assert.equal(legacyPatch.appearance?.screenScale, 150);
assert.equal(legacyPatch.appearance?.reading?.width, "medium");
assert.equal(legacyPatch.appearance?.datetime?.clock, "24h");
assert.equal(legacyPatch.appearance?.cornerRadius, "sharp");
assert.equal(legacyPatch.appearance?.backdrop?.enabled, true);
assert.equal(legacyPatch.phone?.mobileMode, false);
assert.equal(Object.hasOwn(legacyPatch, "authToken"), false);

// Single-theme rename: stored "openai" normalizes to "codex".
const codexRenamePatch = legacyStorageToPreferencesPatch({ "coven-theme": "openai" });
assert.equal(codexRenamePatch.appearance?.theme?.id, "codex");

// Retired themes (#6724): a saved pick, a stale client's patch and the legacy
// sky alias of Tide all land on the default instead of failing validation.
for (const retired of ["tide", "sky", "pastel-dreams", "snow", "contrast", "solstice"]) {
  assert.equal(
    legacyStorageToPreferencesPatch({ "coven-theme": retired }).appearance?.theme?.id,
    "coven",
    `stored ${retired} falls back to Coven`,
  );
  assert.equal(
    validatePreferencesPatch({ appearance: { theme: { id: retired } } }).appearance?.theme?.id,
    "coven",
    `a ${retired} patch falls back to Coven`,
  );
}

const compatibilityCache = preferencesToLegacyStorage(selectedAgain);
assert.equal(compatibilityCache["coven-theme"], "claymorphism");
assert.equal(compatibilityCache["cave:font:sans"], "source-sans-3");
assert.equal(compatibilityCache["cave:datetime-clock"], "24h");
assert.equal(Object.keys(compatibilityCache).some((key) => /token|secret|credential/i.test(key)), false);

// ── appearance.backdrop.familiars (cave-kf8p) ────────────────────────────────
// Per-familiar backdrop enablement: id → explicit boolean. Absent id = default
// rule (image presence) applied client-side; the schema only stores explicit
// choices.
assert.deepEqual(
  createDefaultPreferences(false).appearance.backdrop.familiars,
  {},
  "defaults carry an empty familiars map",
);

const familiarsNormalized = normalizeCavePreferences({
  appearance: {
    backdrop: {
      familiars: {
        "fam-a": true,
        "fam-b": false,
        "fam-junk": "yes",
        "": true,
      },
    },
  },
});
assert.deepEqual(
  familiarsNormalized.appearance.backdrop.familiars,
  { "fam-a": true, "fam-b": false },
  "normalize keeps boolean entries with non-empty ids and drops junk",
);
assert.deepEqual(
  normalizeCavePreferences({ appearance: { backdrop: { familiars: ["fam-a"] } } })
    .appearance.backdrop.familiars,
  {},
  "a non-record familiars value collapses to the empty map",
);

const familiarsPatch = validatePreferencesPatch({
  appearance: { backdrop: { familiars: { "fam-a": true, "fam-b": false } } },
});
assert.deepEqual(
  familiarsPatch.appearance?.backdrop?.familiars,
  { "fam-a": true, "fam-b": false },
  "the strict validator accepts an id → boolean map",
);
for (const invalidFamiliars of [
  { appearance: { backdrop: { familiars: { "fam-a": "yes" } } } },
  { appearance: { backdrop: { familiars: { "": true } } } },
  { appearance: { backdrop: { familiars: ["fam-a"] } } },
]) {
  assert.throws(
    () => validatePreferencesPatch(invalidFamiliars),
    PreferencesValidationError,
    "the strict validator rejects non-boolean entries, empty ids, and non-records",
  );
}

const familiarsApplied = applyPreferencesPatch(
  applyPreferencesPatch(createDefaultPreferences(true), {
    appearance: { backdrop: { familiars: { "fam-a": true, "fam-b": false } } },
  }),
  { appearance: { backdrop: { familiars: { "fam-a": false } } } },
);
assert.deepEqual(
  familiarsApplied.appearance.backdrop.familiars,
  { "fam-a": false },
  "a patch replaces the whole familiars map (writers always send the full map)",
);

const familiarsCleared = applyPreferencesPatch(familiarsApplied, {
  appearance: { backdrop: { familiars: {} } },
});
assert.deepEqual(
  familiarsCleared.appearance.backdrop.familiars,
  {},
  "an explicit empty map clears every per-familiar override",
);
assert.ok(
  familiarsCleared.revision > familiarsApplied.revision,
  "clearing the map is a real write (revision bumps)",
);

const familiarsClearedAgain = applyPreferencesPatch(familiarsCleared, {
  appearance: { backdrop: { familiars: {} } },
});
assert.equal(
  familiarsClearedAgain.revision,
  familiarsCleared.revision,
  "clearing an already-empty map is a no-op (no revision bump)",
);

const oversizedFamiliars: Record<string, boolean> = {};
for (let i = 0; i < 257; i += 1) oversizedFamiliars[`fam-${i}`] = true;
assert.throws(
  () => validatePreferencesPatch({ appearance: { backdrop: { familiars: oversizedFamiliars } } }),
  PreferencesValidationError,
  "the strict validator bounds the familiars map size",
);

// ── appearance.backdrop.style "off" (cave-kbh1) ──────────────────────────────
// The explicit no-backdrop choice: a persisted style, always disabled.
const offNormalized = normalizeCavePreferences({
  appearance: { backdrop: { style: "off", enabled: true } },
});
assert.equal(offNormalized.appearance.backdrop.style, "off", "off round-trips as a persisted style");
assert.equal(
  offNormalized.appearance.backdrop.enabled,
  false,
  "normalize coerces the off style to disabled — no empty-scrim contradiction can persist",
);
assert.equal(
  normalizeCavePreferences({ appearance: { backdrop: { style: "sparkles" } } })
    .appearance.backdrop.style,
  "image",
  "an unknown style still defaults to image",
);
assert.equal(
  normalizeCavePreferences({ appearance: { backdrop: { style: "waves", enabled: true } } })
    .appearance.backdrop.enabled,
  true,
  "the off coercion leaves the other styles' enablement alone",
);
assert.equal(
  validatePreferencesPatch({ appearance: { backdrop: { style: "off" } } })
    .appearance?.backdrop?.style,
  "off",
  "the strict validator accepts the off style",
);
const offApplied = applyPreferencesPatch(createDefaultPreferences(true), {
  appearance: { backdrop: { style: "off", enabled: false } },
});
assert.equal(offApplied.appearance.backdrop.style, "off");
assert.equal(offApplied.appearance.backdrop.enabled, false);
assert.throws(
  () => validatePreferencesPatch({
    appearance: { backdrop: { familiars: { ["f".repeat(129)]: true } } },
  }),
  PreferencesValidationError,
  "the strict validator bounds familiar id length",
);
assert.equal(
  Object.keys(
    normalizeCavePreferences({
      appearance: { backdrop: { familiars: { ...oversizedFamiliars } } },
    }).appearance.backdrop.familiars,
  ).length,
  256,
  "normalize caps the familiars map instead of growing unbounded",
);

// "__proto__" can never be a slugged familiar id; JSON.parse creates it as a
// real own key (an object literal would set the prototype instead).
const protoKeyed = JSON.parse('{"__proto__": true, "fam-a": true}') as Record<string, boolean>;
assert.deepEqual(
  normalizeCavePreferences({ appearance: { backdrop: { familiars: protoKeyed } } })
    .appearance.backdrop.familiars,
  { "fam-a": true },
  "normalize drops __proto__ keys instead of touching the prototype setter",
);
assert.throws(
  () => validatePreferencesPatch({
    appearance: { backdrop: { familiars: JSON.parse('{"__proto__": true}') } },
  }),
  PreferencesValidationError,
  "the strict validator rejects __proto__ familiar keys",
);

console.log("preferences-schema.test.ts: ok");

// ── Backdrop style option set (cave-99s9) ────────────────────────────────────
// "image" is the compatible default; unknown styles normalize back to it, the
// strict patch path rejects them, and the legacy mirror round-trips the choice.
assert.equal(defaults.appearance.backdrop.style, "off");
{
  const normalized = normalizeCavePreferences({ appearance: { backdrop: { style: "waves" } } });
  assert.equal(normalized.appearance.backdrop.style, "waves");
  const coerced = normalizeCavePreferences({ appearance: { backdrop: { style: "confetti" } } });
  assert.equal(coerced.appearance.backdrop.style, "image", "unknown styles fall back to image");
}
{
  const patch = validatePreferencesPatch({ appearance: { backdrop: { style: "waves" } } });
  assert.equal(patch.appearance?.backdrop?.style, "waves");
  assert.throws(
    () => validatePreferencesPatch({ appearance: { backdrop: { style: "confetti" } } }),
    PreferencesValidationError,
    "unknown backdrop styles are rejected",
  );
}
{
  const prefs = createDefaultPreferences(true);
  prefs.appearance.backdrop.style = "waves";
  const mirrored = preferencesToLegacyStorage(prefs);
  assert.equal(JSON.parse(mirrored["cave:backdrop:v1"]).style, "waves", "legacy mirror carries the style");
  const imported = legacyStorageToPreferencesPatch(mirrored);
  assert.equal(imported.appearance?.backdrop?.style, "waves", "legacy import restores the style");
}

// ── GitHub organization scope (issue #3701) ──────────────────────────────────
{
  // Default is "all organizations" → an empty scope list.
  assert.deepEqual(createDefaultPreferences(false).github.orgScope, []);
}
{
  // Normalize trims, drops non-strings/blanks, and dedupes.
  const p = normalizeCavePreferences({ github: { orgScope: ["  Acme ", "Acme", "", 5, "Beta", null] } });
  assert.deepEqual(p.github.orgScope, ["Acme", "Beta"], "orgScope is trimmed, deduped, string-only");
  assert.deepEqual(normalizeCavePreferences({}).github.orgScope, [], "absent github → empty scope");
}
{
  // Patch validation accepts an orgScope array and rejects a non-array / bad keys.
  const patch = validatePreferencesPatch({ github: { orgScope: ["OpenCoven", "OpenCoven", " x "] } });
  assert.deepEqual(patch.github?.orgScope, ["OpenCoven", "x"]);
  assert.throws(
    () => validatePreferencesPatch({ github: { orgScope: "OpenCoven" } }),
    PreferencesValidationError,
    "orgScope must be an array",
  );
  assert.throws(
    () => validatePreferencesPatch({ github: { unknownKey: true } }),
    PreferencesValidationError,
    "unknown github keys are rejected",
  );
}
{
  // Applying a scope patch replaces the list; clearing returns to all.
  const scoped = applyPreferencesPatch(createDefaultPreferences(true), { github: { orgScope: ["OpenCoven"] } });
  assert.deepEqual(scoped.github.orgScope, ["OpenCoven"]);
  const cleared = applyPreferencesPatch(scoped, { github: { orgScope: [] } });
  assert.deepEqual(cleared.github.orgScope, [], "empty patch clears back to all");
}

// ── Your own pull requests in Reviews (#5930) ───────────────────────────────
{
  // "Include my pull requests in Reviews" defaults ON, normalized `!== false`:
  // only an explicit false turns it off.
  assert.equal(createDefaultPreferences(false).github.reviewOwnPrs, true);
  assert.equal(normalizeCavePreferences({}).github.reviewOwnPrs, true, "absent → own PRs included");
  assert.equal(normalizeCavePreferences({ github: { reviewOwnPrs: "no" } }).github.reviewOwnPrs, true);
  assert.equal(normalizeCavePreferences({ github: { reviewOwnPrs: false } }).github.reviewOwnPrs, false);
}
{
  // Patch validation: a boolean only; the automatic-review keys do not exist
  // until the watcher can ship (#5930 part 2 is blocked), so they are refused.
  assert.deepEqual(validatePreferencesPatch({ github: { reviewOwnPrs: false } }).github, { reviewOwnPrs: false });
  assert.throws(() => validatePreferencesPatch({ github: { reviewOwnPrs: "true" } }), PreferencesValidationError);
  assert.throws(() => validatePreferencesPatch({ github: { autoReviewOwnPrs: true } }), PreferencesValidationError);
}
{
  // A partial github patch leaves the other github keys alone.
  const off = applyPreferencesPatch(createDefaultPreferences(true), { github: { reviewOwnPrs: false } });
  assert.equal(off.github.reviewOwnPrs, false);
  assert.deepEqual(off.github.orgScope, [], "untouched keys keep their values");
  const scoped = applyPreferencesPatch(off, { github: { orgScope: ["OpenCoven"] } });
  assert.equal(scoped.github.reviewOwnPrs, false, "an orgScope patch keeps reviewOwnPrs");
}
{
  // ── Daemon automation (cave-bqywj) ──────────────────────────────────────
  // These two restart processes and install binaries on the user's machine.
  // Every assertion below exists because the failure mode is "the cave did
  // something unattended that the user never asked for", which no amount of
  // later UI polish undoes.
  const daemon = createDefaultPreferences(false).daemon;
  assert.equal(daemon.autoRestart, false, "auto-restart is opt-in");
  assert.equal(daemon.autoUpgradeCli, false, "CLI auto-upgrade is opt-in");
  assert.deepEqual(
    Object.keys(daemon).sort(),
    ["autoRestart", "autoUpgradeCli"],
    "no daemon automation ships without a default asserted here",
  );
}
{
  // Absent section, and a file written by a build that never had one.
  assert.equal(normalizeCavePreferences({}).daemon.autoUpgradeCli, false, "absent daemon → off");
  assert.equal(
    normalizeCavePreferences({ daemon: {} }).daemon.autoRestart,
    false,
    "empty daemon section → off",
  );
}
{
  // Fails CLOSED. The rest of the schema uses `!== false` for default-on
  // booleans; a value that merely looks truthy must NOT switch these on.
  for (const truthy of ["true", 1, "yes", {}, [], "on"]) {
    const p = normalizeCavePreferences({
      daemon: { autoRestart: truthy, autoUpgradeCli: truthy },
    });
    assert.equal(p.daemon.autoRestart, false, `truthy ${JSON.stringify(truthy)} is not consent`);
    assert.equal(p.daemon.autoUpgradeCli, false, `truthy ${JSON.stringify(truthy)} is not consent`);
  }
  const on = normalizeCavePreferences({ daemon: { autoRestart: true } });
  assert.equal(on.daemon.autoRestart, true, "an explicit true still turns it on");
}
{
  // Patch validation: booleans only, known keys only.
  const patch = validatePreferencesPatch({ daemon: { autoUpgradeCli: true } });
  assert.equal(patch.daemon?.autoUpgradeCli, true);
  assert.equal(
    Object.hasOwn(patch.daemon ?? {}, "autoRestart"),
    false,
    "a patch touches only the keys it names",
  );
  for (const bad of ["true", 1, null]) {
    assert.throws(
      () => validatePreferencesPatch({ daemon: { autoRestart: bad } }),
      PreferencesValidationError,
      `daemon.autoRestart rejects ${JSON.stringify(bad)}`,
    );
  }
  assert.throws(
    () => validatePreferencesPatch({ daemon: { autoUpgradeEverything: true } }),
    PreferencesValidationError,
    "unknown daemon keys are rejected rather than silently stored",
  );
}
{
  // Toggling one flag leaves the others alone, and off is reachable again.
  const base = createDefaultPreferences(true);
  const on = applyPreferencesPatch(base, { daemon: { autoRestart: true } });
  assert.equal(on.daemon.autoRestart, true);
  assert.equal(on.daemon.autoUpgradeCli, false, "one toggle does not enable its neighbours");
  const off = applyPreferencesPatch(on, { daemon: { autoRestart: false } });
  assert.equal(off.daemon.autoRestart, false, "the user can always turn it back off");
}

// ── Canonical non-secret voice preferences ──────────────────────────────────
{
  const voiceDefaults = createDefaultPreferences(false).voice;
  assert.deepEqual(
    voiceDefaults,
    { defaultProvider: "", defaultModel: "", defaultVoice: "" },
    "voice defaults are explicit and empty",
  );
  assert.doesNotMatch(
    JSON.stringify(createDefaultPreferences(false)),
    /API_KEY/,
    "serialized preferences never contain provider credential fields",
  );
}
{
  const oldVersionOne = normalizeCavePreferences({
    version: 1,
    initialized: true,
    revision: 4,
  });
  assert.deepEqual(
    oldVersionOne.voice,
    { defaultProvider: "", defaultModel: "", defaultVoice: "" },
    "existing version-1 files without voice upgrade safely through normalization",
  );
}
{
  const normalized = normalizeCavePreferences({
    voice: {
      defaultProvider: "elevenlabs",
      defaultModel: "  eleven_turbo_v2_5  ",
      defaultVoice: "  21m00Tcm4TlvDq8ikWAM  ",
    },
  });
  assert.deepEqual(normalized.voice, {
    defaultProvider: "elevenlabs",
    defaultModel: "eleven_turbo_v2_5",
    defaultVoice: "21m00Tcm4TlvDq8ikWAM",
  });

  const overlong = "x".repeat(VOICE_PREFERENCE_ID_MAX_LENGTH + 20);
  const capped = normalizeCavePreferences({
    voice: {
      defaultProvider: "openai",
      defaultModel: `  ${overlong}  `,
      defaultVoice: overlong,
    },
  });
  assert.equal(capped.voice.defaultModel.length, VOICE_PREFERENCE_ID_MAX_LENGTH);
  assert.equal(capped.voice.defaultVoice.length, VOICE_PREFERENCE_ID_MAX_LENGTH);
}
{
  for (const defaultProvider of ["gemini", "unknown", 42, null]) {
    const normalized = normalizeCavePreferences({
      voice: { defaultProvider, defaultModel: "stale-model", defaultVoice: "stale-voice" },
    });
    assert.deepEqual(
      normalized.voice,
      { defaultProvider: "", defaultModel: "", defaultVoice: "" },
      `${JSON.stringify(defaultProvider)} cannot persist as a default provider`,
    );
  }
}
{
  assert.deepEqual(
    validatePreferencesPatch({
      voice: {
        defaultProvider: "elevenlabs",
        defaultModel: "  eleven_turbo_v2_5  ",
        defaultVoice: "  21m00Tcm4TlvDq8ikWAM  ",
      },
    }).voice,
    {
      defaultProvider: "elevenlabs",
      defaultModel: "eleven_turbo_v2_5",
      defaultVoice: "21m00Tcm4TlvDq8ikWAM",
    },
    "strict voice patches accept selectable providers and trim identifier strings",
  );
  assert.deepEqual(
    validatePreferencesPatch({ voice: { defaultProvider: "" } }).voice,
    { defaultProvider: "" },
    "the empty provider is a valid explicit patch",
  );
  for (const invalid of [
    { voice: { defaultProvider: "gemini" } },
    { voice: { defaultProvider: "unknown" } },
    { voice: { defaultProvider: 42 } },
    { voice: { apiKey: "secret" } },
    { voice: { defaultModel: 42 } },
    { voice: { defaultVoice: null } },
    { voice: { defaultModel: ` ${"m".repeat(VOICE_PREFERENCE_ID_MAX_LENGTH + 1)} ` } },
    { voice: { defaultVoice: ` ${"v".repeat(VOICE_PREFERENCE_ID_MAX_LENGTH + 1)} ` } },
  ]) {
    assert.throws(
      () => validatePreferencesPatch(invalid),
      PreferencesValidationError,
      `strict voice validation rejects ${JSON.stringify(invalid)}`,
    );
  }
}
{
  const elevenLabs = applyPreferencesPatch(
    createDefaultPreferences(true),
    validatePreferencesPatch({
      voice: {
        defaultProvider: "elevenlabs",
        defaultModel: "eleven_turbo_v2_5",
        defaultVoice: "21m00Tcm4TlvDq8ikWAM",
      },
    }),
  );
  const switched = applyPreferencesPatch(
    elevenLabs,
    validatePreferencesPatch({ voice: { defaultProvider: "openai" } }),
  );
  assert.deepEqual(
    switched.voice,
    { defaultProvider: "openai", defaultModel: "", defaultVoice: "" },
    "changing providers clears stale model and voice ids when replacements are omitted",
  );

  const switchedWithIds = applyPreferencesPatch(
    elevenLabs,
    validatePreferencesPatch({
      voice: { defaultProvider: "openai", defaultModel: "gpt-realtime", defaultVoice: "marin" },
    }),
  );
  assert.deepEqual(switchedWithIds.voice, {
    defaultProvider: "openai",
    defaultModel: "gpt-realtime",
    defaultVoice: "marin",
  });

  const sameProvider = applyPreferencesPatch(
    elevenLabs,
    validatePreferencesPatch({ voice: { defaultProvider: "elevenlabs" } }),
  );
  assert.deepEqual(
    sameProvider.voice,
    elevenLabs.voice,
    "reasserting the same provider preserves its model and voice ids",
  );
  assert.equal(sameProvider.revision, elevenLabs.revision, "reasserting the same provider is a no-op");

  const cleared = applyPreferencesPatch(
    elevenLabs,
    validatePreferencesPatch({
      voice: { defaultProvider: "", defaultModel: "ignored", defaultVoice: "ignored" },
    }),
  );
  assert.deepEqual(
    cleared.voice,
    { defaultProvider: "", defaultModel: "", defaultVoice: "" },
    "switching to the empty provider clears every voice preference",
  );

  const modelOnly = applyPreferencesPatch(
    elevenLabs,
    validatePreferencesPatch({ voice: { defaultModel: "eleven_multilingual_v2" } }),
  );
  assert.equal(modelOnly.voice.defaultProvider, "elevenlabs", "partial voice patches merge");
  assert.equal(modelOnly.voice.defaultVoice, "21m00Tcm4TlvDq8ikWAM", "unpatched voice id survives");
  assert.equal(modelOnly.revision, elevenLabs.revision + 1, "a semantic voice change bumps revision");

  const noOp = applyPreferencesPatch(
    modelOnly,
    validatePreferencesPatch({ voice: { defaultModel: "eleven_multilingual_v2" } }),
  );
  assert.equal(noOp.revision, modelOnly.revision, "a no-op voice patch does not bump revision");
}

{
  // The Quick Chat global shortcut takes its key from every other app, so it
  // stays off unless the person explicitly turns it on (#5980).
  assert.equal(normalizeCavePreferences({}).general.quickChatShortcut, false, "off by default");
  assert.equal(
    normalizeCavePreferences({ general: { quickChatShortcut: "true" } }).general.quickChatShortcut,
    false,
    "only a literal true turns it on",
  );
  const on = applyPreferencesPatch(
    normalizeCavePreferences({}),
    validatePreferencesPatch({ general: { quickChatShortcut: true } }),
  );
  assert.equal(on.general.quickChatShortcut, true, "the Settings toggle can turn it on");
  assert.equal(on.general.celebrations, true, "turning it on leaves other general preferences alone");
  const off = applyPreferencesPatch(on, validatePreferencesPatch({ general: { quickChatShortcut: false } }));
  assert.equal(off.general.quickChatShortcut, false, "and back off");
}

{
  // The workflow builder studio is an explicit opt-in while #6396 keeps new
  // surfaces out of the default product (#6821).
  assert.equal(normalizeCavePreferences({}).general.workflowBuilder, false, "off by default");
  assert.equal(
    normalizeCavePreferences({ general: { workflowBuilder: 1 } }).general.workflowBuilder,
    false,
    "only a literal true turns it on",
  );
  const on = applyPreferencesPatch(
    normalizeCavePreferences({}),
    validatePreferencesPatch({ general: { workflowBuilder: true } }),
  );
  assert.equal(on.general.workflowBuilder, true);
  assert.equal(on.general.quickChatShortcut, false, "other general preferences stay put");
  assert.throws(() => validatePreferencesPatch({ general: { workflowBuilder: "yes" } }));
}

for (const style of ["waves", "letter-glitch"]) {
  const patch = validatePreferencesPatch({ appearance: { backdrop: { style, enabled: true } } });
  const saved = applyPreferencesPatch(defaults, patch);
  assert.equal(normalizeCavePreferences(saved).appearance.backdrop.style, style);
  const legacy = legacyStorageToPreferencesPatch(preferencesToLegacyStorage(saved));
  assert.ok(legacy.appearance?.backdrop);
  assert.equal(legacy.appearance.backdrop.style, style);
}

for (const style of ["blaze", "galaxy", "ripple"]) {
  const saved = { style, enabled: true };
  const normalized = normalizeCavePreferences({ appearance: { backdrop: saved } }).appearance.backdrop;
  assert.equal(normalized.style, "off");
  assert.equal(normalized.enabled, false);
  assert.deepEqual(legacyStorageToPreferencesPatch({ "cave:backdrop:v1": JSON.stringify(saved) }).appearance?.backdrop, { style: "off", enabled: false });
}

{
  // The packaged-runtime smoke restarts the sidecar and compares `general` as a
  // whole, so it must patch every general preference. Only release validation
  // builds that runtime: v0.5.25-rc.1's smoke failed on workflowBuilder, which
  // landed without it. Catch the gap here, in ordinary PR CI.
  const smoke = readFileSync(
    path.join(process.cwd(), "scripts", "sidecar-runtime-smoke.mjs"),
    "utf8",
  );
  const patchLine = smoke.match(/^\s*general: \{([^}]*)\},$/m);
  assert.ok(patchLine, "the sidecar smoke patches general preferences on one line");
  const patched = [...patchLine[1].matchAll(/(\w+):/g)].map((match) => match[1]).sort();
  assert.deepEqual(
    patched,
    Object.keys(normalizeCavePreferences({}).general).sort(),
    "scripts/sidecar-runtime-smoke.mjs must patch every general preference",
  );
}
