import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { readIosAppModelSource } from "./lib/read-ios-app-model.mjs";

const read = (p) => readFile(new URL(`../${p}`, import.meta.url), "utf8");

const base = "apps/ios/CovenCave/CovenCave";
const models = await read(`${base}/Models/Models.swift`);
const theme = await read(`${base}/Theme/Theme.swift`);
const client = await read(`${base}/Networking/CaveClient.swift`);
const model = readIosAppModelSource();
const app = await read(`${base}/CovenCaveApp.swift`);
const root = await read(`${base}/Views/RootView.swift`);
const appearance = await read(`${base}/Theme/AppearanceMode.swift`);

// --- Contract types decode GET /api/theme -----------------------------------

assert.match(
  models,
  /struct ThemeSnapshot: Codable \{[\s\S]*var themeId: String[\s\S]*var mode: String[\s\S]*var tokens: \[String: String\][\s\S]*var updatedAt: String/,
  "Models should define ThemeSnapshot mirroring the /api/theme payload",
);
assert.match(
  models,
  /struct ThemeResponse: Codable \{[\s\S]*let theme: ThemeSnapshot/,
  "Models should define the { ok, theme } envelope as ThemeResponse",
);

// --- ChromePalette resolves token hexes with fallbacks ----------------------

assert.match(theme, /struct ChromePalette: Equatable/, "Theme should define ChromePalette");
assert.match(
  theme,
  /static let fallback = ChromePalette\(\)/,
  "ChromePalette should expose a built-in fallback palette",
);
assert.match(
  theme,
  /init\(snapshot: ThemeSnapshot\)/,
  "ChromePalette should build from a ThemeSnapshot",
);
for (const token of [
  "--bg-base",
  "--bg-raised",
  "--bg-elevated",
  "--text-primary",
  "--text-secondary",
  "--text-muted",
  "--border-hairline",
  "--accent-presence",
]) {
  assert.match(
    theme,
    new RegExp(`Color\\(hex: t\\["${token}"\\]\\)`),
    `ChromePalette should read the ${token} token`,
  );
}
assert.match(
  theme,
  /colorScheme = snapshot\.mode\.lowercased\(\) == "light" \? \.light : \.dark/,
  "ChromePalette should derive light/dark from the theme mode",
);
// Exposed through the environment for incremental per-view adoption.
assert.match(
  theme,
  /extension EnvironmentValues \{[\s\S]*var chrome: ChromePalette/,
  "ChromePalette should be reachable via @Environment(\\.chrome)",
);

// --- Client fetches the theme -----------------------------------------------

assert.match(
  client,
  /func fetchTheme\(\) async throws -> ThemeSnapshot \{[\s\S]*request\("api\/theme"\)[\s\S]*decode\(ThemeResponse\.self/,
  "CaveClient.fetchTheme should GET api/theme and decode ThemeResponse",
);

// --- AppModel holds + loads the palette, on connect -------------------------

assert.match(model, /var chrome: ChromePalette = \.fallback/, "AppModel should hold a chrome palette");
assert.match(
  model,
  /func loadTheme\(\) async \{[\s\S]*client\.fetchTheme\(\)[\s\S]*ChromePalette\(snapshot: snapshot\)/,
  "AppModel.loadTheme should fetch and adopt the desktop palette",
);
assert.match(
  model,
  /func loadTheme\(\) async \{[\s\S]{0,180}let configurationGeneration = connectionConfigurationGeneration[\s\S]{0,180}client\.fetchTheme\(\)[\s\S]{0,180}guard connectionConfigurationLeaseIsCurrent\(configurationGeneration\) else \{ return \}[\s\S]{0,80}adopt\(snapshot\)/,
  "an old endpoint's theme poll must not overwrite chrome after re-pairing",
);
assert.match(
  model,
  /func setDesktopTheme[\s\S]*?let configurationGeneration = connectionConfigurationGeneration[\s\S]*?client\.publishTheme[\s\S]{0,220}guard connectionConfigurationLeaseIsCurrent\(configurationGeneration\) else \{ return false \}[\s\S]{0,80}adopt\(snapshot\)/,
  "a theme publish response must retain endpoint ownership before adoption",
);
// Connect no longer sequences loadFamiliars() → loadTheme(); the concurrent
// bootstrap fetches familiars + theme + profile together and adopts the theme.
assert.match(
  model,
  /private func loadCoreResources\([\s\S]*mirroringProjectContextFailuresTo mirroredSurfaces: ProjectContextFailureSurfaces = \[\][\s\S]*configurationGeneration: UInt64[\s\S]*async let theme = Result\.capturing \{ try await client\.fetchTheme\(\) \}[\s\S]*await loadProjectContext\(using: client, mirrorFailuresTo: mirroredSurfaces\)[\s\S]*if case \.success\(let snapshot\) = await theme,[\s\S]{0,160}connectionConfigurationLeaseIsCurrent\(configurationGeneration\)[\s\S]{0,80}adopt\(snapshot\)/,
  "connect bootstrap should fetch and adopt the desktop theme",
);
// Anchored inside the refreshConnection body (start of the func declaration to
// its member-indent closing brace) so the pin fails if the bootstrap call moves
// out of the connect path rather than matching a stray call anywhere in the file.
{
  const start = model.indexOf("func refreshConnection(");
  assert.ok(start >= 0, "AppModel should define refreshConnection");
  const end = model.indexOf("\n    }", start);
  assert.ok(end > start, "refreshConnection body should close at member indent");
  assert.match(
    model.slice(start, end),
    /await loadCoreResources\([\s\S]{0,120}configurationGeneration: configurationGeneration/,
    "refreshConnection should run the core-resource bootstrap on connect",
  );
}

// --- App chrome applies accent, mode, and propagates the palette ------------

// Chrome + scheme are resolved through the appearance override (Match desktop /
// Light / Dark) before being applied.
assert.match(app, /\.environment\(\\\.chrome, resolved\.chrome\)/, "App should inject the resolved chrome palette");
assert.match(app, /\.tint\(resolved\.chrome\.accent\)/, "App should tint controls with the resolved accent");
assert.match(
  app,
  /\.preferredColorScheme\(resolved\.scheme\)/,
  "App should apply the resolved light/dark mode (not a hardcoded scheme)",
);
assert.match(app, /mode\.resolve\(desktop: app\.chrome\)/, "App resolves the appearance override against the desktop chrome");
assert.doesNotMatch(
  app,
  /\.preferredColorScheme\(\.dark\)/,
  "App should no longer hardcode the dark color scheme",
);

// --- Theme is kept fresh while connected ------------------------------------

assert.match(
  root,
  /connectionState == \.connected \{ await app\.loadTheme\(\) \}/,
  "MainTabView should poll the theme while connected",
);

// Appearance override offers a System option that follows the device's own
// light/dark setting (resolve returns a nil scheme so SwiftUI follows the OS).
assert.match(appearance, /case desktop, system, light, dark/, "AppearanceMode includes a System option");
assert.match(appearance, /case \.system: return "System"/, "System has a label");
assert.match(
  appearance,
  /func resolve\(desktop: ChromePalette\) -> \(chrome: ChromePalette, scheme: ColorScheme\?\)/,
  "resolve returns an optional scheme so System can mean follow-the-OS",
);
assert.match(appearance, /case \.system:\s*return \(\.fallback, nil\)/, "System resolves to the adaptive palette + nil scheme (follow OS)");

console.log("ios-theme: ok");
