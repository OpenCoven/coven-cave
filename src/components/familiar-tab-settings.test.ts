// @ts-nocheck
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const surface = readFileSync(new URL("./chat-familiar-capabilities.tsx", import.meta.url), "utf8");
const settings = readFileSync(new URL("./familiar-tab-settings.tsx", import.meta.url), "utf8");
const identity = readFileSync(new URL("./familiar-studio-identity-tab.tsx", import.meta.url), "utf8");
const styles = readFileSync(new URL("../styles/familiar-settings-navigation.css", import.meta.url), "utf8");

assert.match(surface, /import \{ FamiliarSettingsSection \} from "@\/components\/familiar-tab-settings"/);
assert.match(surface, /type FamiliarSectionId = "identity" \| "skills" \| "mcp" \| "projects" \| "settings"/);
assert.match(surface, /\{ id: "settings", label: "Studio" \}/);
assert.match(surface, /section === "settings" \? \([\s\S]{0,120}?<FamiliarSettingsSection/);
assert.match(surface, /<FamiliarSettingsSection[\s\S]{0,500}?familiar=\{familiar\}/);
assert.match(surface, /consumeFamiliarSettingsPending/);
assert.match(surface, /setSection\("settings"\)/);
assert.match(surface, /initialTab=\{settingsTab\}/);

assert.match(settings, /export function FamiliarSettingsSection\(/);
assert.match(settings, /FamiliarStudioIdentityTab/);
assert.match(settings, /FamiliarStudioBrainTab/);
assert.match(settings, /FamiliarStudioMemoryTab/);
// Projects is its own section of the Familiar page (cave-2tmly, #6731): no
// grant matrix, no access-groups section, and a `projects` target switches to
// that section.
assert.doesNotMatch(settings, /FamiliarStudioProjectsTab/);
assert.doesNotMatch(settings, /AccessGroupsSection/);
assert.match(settings, /if \(initialTab === "projects"\) onOpenProjects\?\.\(\);/);
assert.doesNotMatch(settings, /PROJECTS_EVENT|ProjectsTabPending|ProjectsPending/, "Settings does not navigate for Projects: the page switches sections");
assert.match(settings, /ChatSettingsView/);
assert.doesNotMatch(
  settings,
  /from "@\/components\/lazy-surfaces"/,
  "Familiar settings should not pull the all-surfaces lazy registry into Chat's client graph",
);
assert.match(settings, /import type \{ FamiliarSettingsTab \} from "@\/lib\/chat-tab-events"/);
assert.match(settings, /\{ id: "chat", label: "Chat",/);
assert.match(settings, /item.id === "chat" \? <ChatSettingsView \/>/);
assert.match(settings, /<VaultPanel[\s\S]{0,100}familiarId=\{familiar\.id\} familiarName=\{familiar\.display_name\}/);
assert.match(settings, /familiar\.id/);
assert.match(settings, /allFamiliars/);
assert.match(settings, /<Tabs<FamiliarSettingsTab>/);
assert.match(settings, /initialTab\?: FamiliarSettingsTab/);
assert.match(settings, /const displayedTab: VisibleTab = tab === "contract" \|\| tab === "projects" \? "identity" : tab;/);
assert.match(settings, /focusContract=\{tab === "contract"\}/);
assert.match(identity, /if \(!focusContract\) return;[\s\S]*?grimoire\?\.focus\(\{ preventScroll: true \}\)/,
  "the loaded Identity editor owns contract focus, after its lazy chunk mounts");
assert.match(settings, /useSurfaceHistory<FamiliarSettingsTab>/);
assert.match(settings, /initial: initialTab && initialTab !== "projects" \? initialTab : "identity"/);
assert.match(settings, /identityVisited \|\| displayedTab === "identity"/,
  "explicit-save identity drafts survive section navigation");
assert.doesNotMatch(settings, /<Activity/,
  "hiding Identity must not run undoable lifecycle transaction cleanup");
// #7112: one slim section bar in the heading row, not a side list plus a
// separate phone picker. The same tabs serve every width.
assert.doesNotMatch(settings, /orientation="vertical"|<select\b/);
assert.match(settings, /variant="segment" indicator="slide"[\s\S]{0,160}ariaLabel="Studio sections"/);
assert.match(settings, /<h3>\{current\.label\}<\/h3>/, "one heading names the open section");
assert.match(surface, /<CovenMark className="familiar-studio-crown" \/>/, "the crown rests behind every section");
assert.doesNotMatch(settings, /<CovenMark/, "Studio does not draw a second crown over the page's");
for (const editor of ["FamiliarStudioIdentityTab", "FamiliarStudioBrainTab", "FamiliarStudioMemoryTab", "VaultPanel", "ChatSettingsView"]) {
  assert.match(settings, new RegExp(`const ${editor} = dynamic\\(`), `${editor} loads on demand`);
}
assert.match(surface, /!settingsOpen \? <FamiliarBindingControls/,
  "Settings does not mount a duplicate runtime/model/voice editor and inventory poll");
assert.match(
  styles,
  /\.familiar-tab__settings\s*\{[^}]*min-height:\s*0;[^}]*flex:\s*1;/,
  "the nested settings section fills the Familiar panel",
);
assert.match(
  styles,
  /\.familiar-tab__settings-body\s*\{[^}]*flex:\s*1;\s*min-width:\s*0;\s*min-height:\s*0;/,
  "the nested settings body owns the remaining scrollable height",
);
const mark = readFileSync(new URL("./coven-mark.tsx", import.meta.url), "utf8");
assert.match(mark, /aria-hidden/, "the crown is decoration");
assert.match(mark, /fill="currentColor"/, "the crown takes the text color, never the accent");
assert.match(styles, /\.familiar-studio-crown\s*\{[^}]*pointer-events:\s*none;/, "the crown never takes a click");
console.log("familiar-tab-settings.test.ts: ok");
