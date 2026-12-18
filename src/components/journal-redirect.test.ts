// @ts-nocheck
// The Journal lives in the Grimoire (Memories → Journal tab). Both prior homes
// — the top-level Journal page and the Settings → Familiars studio tab — are
// retired. These pins hold the redirect seams (mode remap, palette
// reachability, restore path) and the invariant that neither retired surface
// creeps back.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");

const ctx = read("../lib/familiar-studio-context.tsx");

// ── Studio context: journal is no longer a studio tab ────────────────────────
assert.doesNotMatch(ctx, /"journal"/, "FamiliarStudioTab union no longer includes journal");
assert.match(
  ctx,
  /\(STUDIO_TABS as readonly string\[\]\)\.includes\(stored \?\? ""\)/,
  "the persisted-tab restore guard checks against STUDIO_TABS (a stale stored \"journal\" falls back to the default tab)",
);
// One shared redirect helper: workspace surfaces and the redirecting provider
// both route through it, so the tab/familiar handoff keys can't drift.
assert.match(
  ctx,
  /export function openFamiliarStudioSettingsTab\(/,
  "context exports the settings-redirect helper",
);
assert.match(
  ctx,
  /openSettings = openFamiliarStudioSettingsTab,[\s\S]*openSettings\(tab, id\)/,
  "the redirecting provider reuses the helper unless a host (the detached Chat window) hands off elsewhere",
);

const settings = read("./familiar-tab-settings.tsx");
const sections = read("./settings-sections.ts");

// ── Familiar Settings and search: no journal tab wiring remains ────────────
assert.doesNotMatch(settings, /"journal"/, "the studio tab bar no longer includes Journal");
assert.doesNotMatch(settings, /FamiliarStudioJournalTab/, "the journal tab wrapper is gone");
assert.doesNotMatch(sections, /familiarTab: "journal"/, "settings search no longer indexes a journal studio tab");

const entriesSrc = read("./journal/journal-entries.tsx");

// ── Scope also gates the detail pane (not just the day rail) ─────────────────
assert.match(
  entriesSrc,
  /const scope = scopeFamiliarIds \?\? EMPTY_SCOPE;/,
  "the detail pane reads the same multiselect scope as the rail",
);
assert.match(
  entriesSrc,
  /const dayInScope = selectionInScope && \(!day\?\.entry\.reflectedBy \|\| familiarInScope\(scope, day\.entry\.reflectedBy\)\)/,
  "an out-of-scope reflection (or an out-of-scope familiar's day) reads as no-entry in the detail pane",
);
assert.match(
  entriesSrc,
  /&& dayInScope/,
  "hasEntry honors the familiar scope",
);

// The Settings host is gone, and its `standalone` fork went with it — the
// Grimoire (workspace) is the only journal host, so the workspace event bus is
// always available.
assert.doesNotMatch(entriesSrc, /standalone/, "journal-entries no longer carries the settings-host fork");

const ws = read("./workspace.tsx");
const sidebar = read("./sidebar-minimal.tsx");
const navigation = read("../lib/workspace-navigation.ts");
const pageDrag = read("../lib/page-drag.ts");
const pageRegistry = read("../lib/workspace-page-registry.ts");
const slash = read("../lib/slash-commands.ts");

// ── Workspace: "journal" is a redirect-only mode (like groupchat) ────────────
// It opens the Grimoire surface on its Journal tab.
assert.match(
  ws,
  /if \(next === "journal"\) \{[\s\S]{0,400}?setGrimoireView\("journal"\);\s*\n\s*commitMode\("grimoire", "journal"\)/,
  "setMode routes journal into the Grimoire Journal tab",
);
assert.doesNotMatch(ws, /import \{ JournalView \}/, "workspace no longer imports JournalView");
assert.doesNotMatch(ws, /mode === "journal" \?/, "no journal surface branch remains");
assert.doesNotMatch(ws, /cave:journal-set-tab/, "the journal tab event plumbing is gone");
assert.match(ws, /case "\/journal":\s*\n\s*setMode\("journal"\)/, "/journal routes through the redirect");

// ── Sidebar: the Journal mode stays reachable (⌘K palette + deep links via
// navHidden) even though its dedicated row is retired — it's a tab inside
// Memories now. ─────
assert.match(navigation, /id: "journal", label: "Journal", iconName: "ph:book-open"/, "the navigation registry keeps Journal reachable through the palette");
assert.doesNotMatch(navigation, /generated sketches/, "the Journal description no longer promises the canvas");
assert.match(
  sidebar,
  /sidebarDestinations\(\)/,
  "the sidebar consumes the shared destination policy",
);

// ── Journal is a registered Memories variant, so split requests preserve it ─
assert.match(
  pageRegistry,
  /journal: \{\s*id: "journal",\s*title: "Journal",\s*canonicalId: "grimoire",\s*variant: "journal",/,
  "journal is registered as the Memories Journal variant",
);
assert.match(
  pageDrag,
  /return workspacePageDefinition\(mode\) !== null;/,
  "drag-to-split accepts every registered page variant, including Journal",
);

// ── Slash palette copy matches the new home ───────────────────────────────────
assert.match(slash, /name: "\/journal"/, "the /journal slash command survives the redirect");
assert.doesNotMatch(slash, /Journal's Canvas tab/, "/canvas no longer advertises the Canvas page");

const artifactViewer = read("./chat-artifact-viewer.tsx");

// ── No surviving navigation into the retired Canvas page ─────────────────────
assert.doesNotMatch(artifactViewer, /cave:journal/, "artifact viewer no longer deep-links the Canvas page");
assert.match(artifactViewer, /Saved to Canvas/, "save-to-canvas confirms inline instead of navigating");
// Fresh launches are Chat-first; explicit journal deep links still flow through
// setMode, which owns the Grimoire Journal remap (cave-nwi8).
assert.match(
  ws,
  /const \[mode, setModeRaw\] = useState<CaveMode>\("chat"\)/,
  "fresh launches do not restore a familiar-owned journal surface",
);
assert.match(
  ws.match(/const target = readModeParam\(\);[\s\S]*?clearModeParam\(\);/)?.[0] ?? "",
  /if \(isWorkspaceMode\(target\) \|\| isRoleSurfaceMode\(target\)\) setMode\(target\)/,
  "explicit journal deep links still reach the setMode remap",
);
assert.doesNotMatch(ws, /last === "journal"/, "no journal-specific restore branch remains");
assert.match(
  ws,
  /if \(next === "journal"\) \{/,
  "setMode still owns the journal→grimoire remap the restore path depends on",
);

const ghReview = read("./gh-review-actions.tsx");
assert.doesNotMatch(ghReview, /cave:canvas:layer|mode: "canvas"/, "PR review export no longer jumps to the retired Canvas page");
assert.match(ghReview, /openArtifactHtml\(artifact\.code\)/, "exported review artifacts open directly in a browser tab");

// ── No silent cross-familiar overwrite ───────────────────────────────────────
// The store used to keep ONE entry per day, so a scoped surface had to refuse
// to generate over another familiar's reflection. Storage is now one entry per
// familiar per day (journal-store.ts): a generation writes only its own
// familiar's file, and the surface refuses to write for a familiar the scope
// hides.
assert.doesNotMatch(entriesSrc, /const outOfScopeBy =/, "the one-entry-per-day overwrite guard is retired with the shared file");
assert.match(entriesSrc, /if \(!selectionInScope\) return; \/\/ never write for a familiar the scope hides/, "generate refuses to write for an out-of-scope familiar");
assert.match(entriesSrc, /reflectedBy: familiarId,\s*\n\s*generatedAt:/, "a generation is attributed to the familiar it writes as");

console.log("journal-redirect.test.ts: ok");
