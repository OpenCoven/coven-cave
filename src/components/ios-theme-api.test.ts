// @ts-nocheck
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const base = new URL("../../apps/ios/CovenCave/CovenCave/", import.meta.url);
const models = readFileSync(new URL("Models/Models.swift", base), "utf8");
const client = readFileSync(new URL("Networking/CaveClient.swift", base), "utf8");
const appModel = [
  readFileSync(new URL("State/AppModel.swift", base), "utf8"),
  readFileSync(new URL("State/AppModel+Connection.swift", base), "utf8"),
  readFileSync(new URL("State/AppModel+Sessions.swift", base), "utf8"),
].join("\n");
const theme = readFileSync(new URL("Theme/Theme.swift", base), "utf8");
const app = readFileSync(new URL("CovenCaveApp.swift", base), "utf8");
const root = readFileSync(new URL("Views/RootView.swift", base), "utf8");

assert.match(models, /struct ThemeSnapshot:\s*Codable[\s\S]*var tokens:\s*\[String:\s*String\]/, "iOS models decode the /api/theme snapshot tokens");
assert.match(models, /struct ThemeResponse:\s*Codable[\s\S]*let theme:\s*ThemeSnapshot/, "iOS models decode the /api/theme response envelope");

assert.match(client, /func fetchTheme\(\) async throws -> ThemeSnapshot[\s\S]*request\("api\/theme"\)/, "CaveClient fetches GET /api/theme");

assert.match(theme, /struct ChromePalette:\s*Equatable[\s\S]*var bgBase:\s*Color[\s\S]*var accent:\s*Color[\s\S]*var colorScheme:\s*ColorScheme/, "ChromePalette carries app chrome colors and color scheme");
assert.match(theme, /init\(snapshot:\s*ThemeSnapshot\)[\s\S]*--bg-base[\s\S]*--accent-presence[\s\S]*snapshot\.mode\.lowercased\(\) == "light"/, "ChromePalette maps desktop tokens and mode");
assert.match(theme, /extension EnvironmentValues[\s\S]*var chrome:\s*ChromePalette/, "ChromePalette is available through SwiftUI environment");

assert.match(appModel, /var chrome:\s*ChromePalette = \.fallback/, "AppModel owns the current chrome palette");
assert.match(appModel, /func loadTheme\(\) async[\s\S]*client\.fetchTheme\(\)[\s\S]*adopt\(snapshot\)/, "AppModel fetches and adopts the desktop palette");
// Cached chats no longer gate the shell on catalog loading. Stale chat access
// still refreshes through the core-resource entry point before dispatch.
assert.match(
  appModel,
  /let shouldLoadCoreBeforeDispatch = !chatAccessIsCurrent[\s\S]*if shouldLoadCoreBeforeDispatch \{[\s\S]*await (?:loadCoreResources|refreshLoadedSurfaces)\([\s\S]*guard refreshLeaseIsCurrent\([\s\S]*if case \.needsAuth = connectionState \{[\s\S]*return[\s\S]*connectionState = \.connected/,
  "AppModel refreshes stale chat access before connecting and preserves lease and authentication guards",
);
assert.match(
  appModel,
  /func loadCoreResources\([\s\S]*async let theme = Result\.capturing \{ try await client\.fetchTheme\(\) \}[\s\S]*await loadProjectContext\(using: client[\s\S]*if case \.success\(let snapshot\) = await theme,[\s\S]*connectionConfigurationLeaseIsCurrent\(configurationGeneration\)[\s\S]*adopt\(snapshot\)/,
  "core-resource bootstrap adopts the theme snapshot alongside project context while its connection lease remains current",
);
assert.match(appModel, /(?:private )?func adopt\(_ snapshot: ThemeSnapshot\)[\s\S]*ChromePalette\(snapshot: snapshot\)/, "adopt maps the snapshot into the chrome palette");

assert.match(app, /\.environment\(\\\.chrome,\s*resolved\.chrome\)[\s\S]*\.tint\(resolved\.chrome\.accent\)[\s\S]*\.preferredColorScheme\(resolved\.scheme\)/, "app scene injects and applies the resolved chrome + scheme");
// The appearance override (Match desktop / Light / Dark) resolves against the
// desktop chrome; "Match desktop" passes it through, a fixed mode forces it.
assert.match(app, /@AppStorage\(AppearanceMode\.storageKey\)/, "app scene reads the persisted appearance override");
assert.match(app, /mode\.resolve\(desktop:\s*app\.chrome\)/, "appearance mode resolves against the desktop chrome");
assert.match(root, /@Environment\(\\\.chrome\) private var chrome/, "RootView reads the chrome palette");
assert.match(root, /\.background\(chrome\.bgBase\.ignoresSafeArea\(\)\)[\s\S]*\.foregroundStyle\(chrome\.textPrimary\)/, "RootView applies desktop background and foreground");
assert.match(root, /\.glassNavigationBars\(\)/, "RootView applies frosted, theme-tinted navigation chrome without restoring a tab bar");
assert.match(root, /while !Task\.isCancelled[\s\S]*await app\.loadTheme\(\)[\s\S]*Task\.sleep\(for:\s*\.seconds\(20\)\)/, "MainShellView polls the desktop theme while connected");
// The poll is scenePhase-gated: keyed on scenePhase and guarded so it only runs
// while the app is active (backgrounding cancels it, foregrounding restarts it).
assert.match(root, /@Environment\(\\\.scenePhase\) private var scenePhase/, "MainShellView observes scenePhase");
assert.match(root, /\.task\(id: scenePhase\) \{\s*guard scenePhase == \.active else \{ return \}/, "the theme poll only runs while the scene is active");

console.log("ios-theme-api.test.ts: ok");
