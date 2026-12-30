import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  readLegacySurfacePreferences,
  readSurfacePreferences,
  SURFACE_PREFERENCES_STORAGE_KEY,
  writeSurfacePreferences,
} from "./surface-preferences.ts";
import { surfacePreferenceSpecs } from "./surface-preference-specs.ts";

function storage(seed: Record<string, string> = {}) {
  const values = new Map(Object.entries(seed));
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
  };
}

test("surface preferences round-trip valid values and reject malformed payloads", () => {
  const local = storage();
  writeSurfacePreferences(local, { "github.organization": "OpenCoven", "board.viewMode": "gantt" });
  assert.deepEqual(readSurfacePreferences(local), { "github.organization": "OpenCoven", "board.viewMode": "gantt" });
  local.setItem(SURFACE_PREFERENCES_STORAGE_KEY, "{not-json");
  assert.deepEqual(readSurfacePreferences(local), {});
  local.setItem(SURFACE_PREFERENCES_STORAGE_KEY, JSON.stringify({ version: 99, values: { "github.organization": "wrong" } }));
  assert.deepEqual(readSurfacePreferences(local), {});
});

test("legacy fields migrate without replacing a new preference", () => {
  const local = storage({
    "cave:board:viewMode": "table",
    "cave:agents.lastSelected": "familiar-1",
    "cave:automations:familiar-filter": JSON.stringify(["beta", "alpha", 7]),
  });
  const legacy = readLegacySurfacePreferences(local);
  assert.deepEqual(legacy, {
    "board.viewMode": "table",
    "familiars.selectedId": "familiar-1",
    "familiars.viewMode": "detail",
    "schedules.familiarFilter": "alpha,beta",
  });
  const newValues = { "board.viewMode": "gantt" };
  assert.equal({ ...legacy, ...newValues }["board.viewMode"], "gantt");
});

test("navigation written before hydration wins over an older stored preference", () => {
  const source = readFileSync(new URL("./surface-preferences.ts", import.meta.url), "utf8");
  assert.match(
    source,
    /setValues\(\(pending\) => \(\{ \.\.\.readLegacySurfacePreferences\(window\.localStorage\), \.\.\.current, \.\.\.pending \}\)\)/,
    "provider hydration merges pending navigation last instead of replacing it",
  );
});

test("specs normalize allowed values and discard stale enum values", () => {
  assert.equal(surfacePreferenceSpecs.github.sortDir.parse("asc"), "asc");
  assert.equal(surfacePreferenceSpecs.github.sortDir.parse("sideways"), undefined);
  assert.equal(surfacePreferenceSpecs.calendar.viewMode.parse("month"), "month");
  assert.equal(surfacePreferenceSpecs.calendar.viewMode.parse("year"), undefined);
  // Hidden Feed remains parseable so hydration cannot delete the rollback value (#6398).
  assert.equal(surfacePreferenceSpecs.familiars.detailTab.parse("feed"), "feed");
  assert.equal(surfacePreferenceSpecs.familiars.detailTab.defaultValue, "memory");
  assert.equal(surfacePreferenceSpecs.familiarMemory.staleOnly.parse(true), true);
  assert.equal(surfacePreferenceSpecs.familiarMemory.staleOnly.parse("true"), undefined);
  assert.deepEqual(
    surfacePreferenceSpecs.codeRail.selectedFile.parse({ root: "/repo", path: "/repo/src/a.ts" }),
    { root: "/repo", path: "/repo/src/a.ts" },
  );
  assert.equal(surfacePreferenceSpecs.codeRail.selectedFile.parse({ root: "", path: "/repo/src/a.ts" }), undefined);
  assert.equal(surfacePreferenceSpecs.codeRail.selectedFile.parse("stray-string"), undefined);
  assert.equal(surfacePreferenceSpecs.codeRail.selectedFile.parse(null), null);
});

test("every remounting surface opts into the registry while searches remain transient", () => {
  const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
  const sources = {
    github: read("../components/github-view.tsx"),
    board: read("../components/board-view.tsx"),
    schedules: read("../components/automations-view.tsx"),
    calendar: read("../components/calendar-view.tsx"),
    familiars: read("../components/familiars-view.tsx"),
    memory: read("../components/familiars-memory-view.tsx"),
    marketplace: read("../components/marketplace-view.tsx"),
    browser: read("../components/browser-pane.tsx"),
    grimoire: read("../components/grimoire-view.tsx"),
    codeRail: read("../components/rail-files-panel.tsx"),
    workspace: read("../components/workspace-app.tsx"),
    workspaceShell: read("../components/workspace.tsx"),
  };
  for (const [name, source] of Object.entries(sources)) {
    assert.match(source, /useSurfacePreference|WorkspaceSurfacePreferencesProvider/, `${name} participates in workspace preferences`);
  }
  assert.match(sources.github, /const \[query, setQuery\] = useState\(""\)/, "GitHub search stays transient");
  assert.match(sources.memory, /const \[query, setQuery\] = useState\(""\)/, "Memory search stays transient");
  assert.match(sources.marketplace, /const \[query, setQuery\] = useState\(""\)/, "Marketplace search stays transient");
  // Pins the precedence, not the formatting: deepLinkItem has to be the FIRST
  // branch of the selection chain, ahead of the restored target and the
  // fall-back to the first visible row.
  assert.match(
    sources.github,
    /const selectedItem = useMemo\(\s*\(\) =>\s*deepLinkItem\s*\?\?\s*sorted\.find\(sameSelectedTarget\)/,
    "an explicit GitHub deep link wins over restored selection",
  );
  assert.match(sources.board, /const activeTab = deepLinkTab \?\? storedActiveTab/, "an explicit Board deep link wins without replacing the saved tab");
  assert.match(sources.browser, /if \(transientNavigationUrlRef\.current \|\| returnedToPageRef\.current\) return;/, "a queued Browser URL wins when preferences hydrate after its navigation request");
  assert.match(sources.browser, /if \(restored\.restoredTabExists && restored\.address\)/, "Browser only restores an address when its saved tab still exists");
  assert.match(sources.browser, /tab\.url !== transientNavigationUrlRef\.current \? tab\s*: savedTabsRef\.current\.find\([\s\S]{0,80}savePinnedTabs\(savedTabsRef\.current\)/, "one-visit Browser navigation does not overwrite pinned-tab storage");
  assert.match(sources.marketplace, /initialSection === "roles" \|\| initialSection === "capabilities"\s*\? "browse"/, "Marketplace aliases override a saved section for the current visit");
  assert.match(sources.workspaceShell, /setBoardViewMode\(intent\.view\);[\s\S]{0,120}setMode\("board"\)/, "command-palette board view choices are saved before a fresh BoardView mounts");
  assert.match(sources.grimoire, /useSurfacePreference\(surfacePreferenceSpecs\.grimoire\.selected\)/, "Grimoire restores its durable selected document through the registry");
  assert.match(sources.grimoire, /writeStoredTabs\(/, "Grimoire retains its existing resilient open-tab persistence");
  assert.match(sources.grimoire, /if \(deepLinkActiveRef\.current\) \{\s*deepLinkActiveRef\.current = false;/, "a one-visit Grimoire deep link yields to later user selections");
  assert.match(sources.grimoire, /restoredSelectionPendingRef\.current = true;/, "Grimoire marks a restored selection before persistence runs");
  assert.match(sources.grimoire, /if \(restoredSelectionPendingRef\.current\)/, "Grimoire waits to persist until a restored selection has been applied");
  assert.match(sources.codeRail, /useSurfacePreference\(surfacePreferenceSpecs\.codeRail\.selectedFile\)/, "the code rail restores its open file through the registry");
  assert.match(sources.codeRail, /if \(path && projectRoot\) setStoredSelection\(\{ root: projectRoot, path \}\)/, "code-rail selections write through with their project root");
  assert.match(sources.codeRail, /storedSelection\.root !== projectRoot\) return;/, "a saved file from another project is never restored");
  assert.match(sources.codeRail, /setSelectedPathState\(\(current\) => current \?\? storedSelection\.path\)/, "a selection made before hydration (focus events) wins over the restored one");
});
