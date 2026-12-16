// @ts-nocheck
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const source = readFileSync(
  new URL("./command-palette.tsx", import.meta.url),
  "utf8",
);
const globalPrimitives = readFileSync(
  new URL("../styles/globals/primitives.css", import.meta.url),
  "utf8",
);
const paletteStyles = readFileSync(
  new URL("../styles/command-palette.css", import.meta.url),
  "utf8",
);
const workspace = readFileSync(
  new URL("./workspace.tsx", import.meta.url),
  "utf8",
);
const boardView = readFileSync(
  new URL("./board-view.tsx", import.meta.url),
  "utf8",
);

// Input is labelled.
assert.match(
  source,
  /<Input[\s\S]*?(aria-label|aria-labelledby)=/,
  "command palette input has an accessible name",
);

// Results container is a listbox.
assert.match(source, /role="listbox"/, "results container has role=listbox");

// Items have role=option.
assert.match(source, /role="option"/, "each result item has role=option");
assert.match(source, /command-palette-row/, "command palette rows expose a mobile hit-area hook");
assert.match(
  globalPrimitives,
  /@media \(max-width: 767px\) \{[\s\S]*\.command-palette-row,[\s\S]*min-height:\s*var\(--touch-target\)/,
  "command palette mobile rows should meet the shared touch target",
);

// Input is linked to listbox via aria-controls.
assert.match(source, /aria-controls=/, "input is linked to results via aria-controls");

// Active item announced via aria-activedescendant on input.
assert.match(source, /aria-activedescendant=/, "input uses aria-activedescendant for selection");

assert.match(
  source,
  /initialQuery\?: string/,
  "CommandPalette accepts an initial query from the top-bar search",
);

assert.match(
  source,
  /onQueryChange\?: \(query: string\) => void/,
  "CommandPalette reports query edits back to the top-bar search",
);

assert.match(source, /SETTINGS_INDEX/, "the palette reuses the canonical Settings search index");
assert.match(source, /kind:\s*"open-setting"/, "Settings results dispatch an exact navigation intent");
assert.match(source, /aria-label="Filter search results"/, "result categories expose an accessible filter toolbar");
assert.match(source, /paletteResultSummary/, "query and category changes produce a result summary");
assert.match(source, /aria-live="polite"/, "result summaries are announced without interrupting the user");
assert.match(source, /recentSearches\.map/, "empty-query browse mode exposes recent searches");
assert.match(source, /Clear recent searches/, "recent search history is explicitly clearable");
assert.match(source, /aria-label="Clear search query"/, "the palette offers a visible clear-query action");
assert.match(source, /placeholder="Search Cave or assign a task…"/, "the palette uses concise search-first placeholder copy");
assert.match(
  source,
  /ph:magnifying-glass[\s\S]*?<Input/,
  "the compact search beam leads with a stable search icon",
);
assert.match(
  source,
  /className="command-palette__filter focus-ring"/,
  "category filters use the compact palette control instead of oversized pills",
);
assert.match(
  source,
  /data-active=\{active\}[\s\S]*?className="command-palette-row focus-ring-inset"/,
  "result selection is exposed to the compact row styling without weakening listbox semantics",
);
assert.doesNotMatch(
  source,
  /@familiar scopes results/,
  "the footer does not repeat scope syntax as persistent visual noise",
);
assert.match(
  paletteStyles,
  /@supports \(height: 100dvh\) \{[\s\S]*?\.command-palette \{[\s\S]*?100dvh/,
  "the palette progressively uses the dynamic viewport height on supported browsers",
);
assert.match(
  paletteStyles,
  /@supports \(height: 100dvh\) \{[\s\S]*?\.command-palette__results \{[\s\S]*?dvh/,
  "the result region stays bounded by the dynamic viewport",
);

// (cave-lzk2) Archived chats never resurface in the browse-mode "Recent chats"
// jump list; only an explicit typed query can find them.
assert.match(
  source,
  /if \(!q && s\.archived_at\) return false;/,
  "empty-query Recent chats excludes archived sessions",
);

assert.doesNotMatch(source, /salem-answer|askSalem|\/api\/salem/, "retired Salem cannot turn palette searches into assistant requests");
assert.match(source, /return localRows;/, "typed search returns local matches without an AI fallback");

// The non-standard aria-current="true" pattern on result items is gone.
const optionBlocks = source.match(/role="option"[\s\S]{0,300}/g) ?? [];
for (const block of optionBlocks) {
  assert.doesNotMatch(
    block,
    /aria-current="true"/,
    "result items no longer use aria-current=true (use aria-selected via activedescendant)",
  );
}

// Cmd+K can create a board task from the current query.
assert.match(
  source,
  /kind:\s*"create-task";\s*title:\s*string/,
  "PaletteIntent includes a `create-task` variant",
);
assert.match(
  source,
  /kind:\s*"create-task"[\s\S]{0,200}title:\s*assignmentTitle/,
  "a create-task row is appended when the query has a non-empty trimmed title",
);
assert.match(
  source,
  /onIntent\(\{\s*kind:\s*"create-task"[\s\S]{0,80}title:\s*row\.title/,
  "selecting the create-task row dispatches the create-task intent",
);

// A leading "/task" slash command is stripped from the created card's title.
const stripMatch = source.match(/trimmedTitle = .*\.replace\((\/.*?\/[a-z]*),/);
assert.ok(stripMatch, "create-task title strips a leading /task prefix via replace()");
{
  const re = new Function(`return ${stripMatch[1]}`)();
  const strip = (s) => s.trim().replace(re, "").trim();
  assert.equal(strip("/task fix login"), "fix login", "strips '/task ' prefix");
  assert.equal(strip("/TASK fix login"), "fix login", "strip is case-insensitive");
  assert.equal(strip("/task"), "", "bare '/task' yields empty title (no create row)");
  assert.equal(strip("fix /task login"), "fix /task login", "mid-string '/task' untouched");
  assert.equal(strip("/taskforce roster"), "/taskforce roster", "'/taskforce' is not stripped");
}

// ── Settings is a route, not a workspace destination (#6872) ──
// Typing "settings" used to offer only "Go to Familiar"; the palette now has
// its own row for the Settings route, and a query that starts its name puts
// it first so Enter reaches it.
assert.match(source, /id: "surface:settings"/, "the palette has a Settings row");
assert.match(source, /intent: \{ kind: "open-href", href: "\/settings" \}/, "the Settings row opens the Settings route");
assert.match(
  source,
  /const settingsLeads = Boolean\(q\) && SETTINGS_ROW\.title\.toLowerCase\(\)\.startsWith\(q\);/,
  "a query that starts 'Settings' puts the row first",
);
assert.match(
  source,
  /\.\.\.\(settingsLeads \? settingsRow : \[\]\),[\s\S]*\.\.\.\(settingsLeads \? \[\] : settingsRow\),/,
  "otherwise the Settings row follows the workspace destinations",
);

// ── Surface navigation ("Go to <surface>") makes ⌘K a launcher ──
assert.match(
  source,
  /kind:\s*"go-to-surface";\s*mode:\s*WorkspaceNavMode/,
  "palette exposes a go-to-surface intent",
);
assert.match(
  source,
  /import \{ paletteDestinations \} from "@\/lib\/workspace-destination-policy"/,
  "surface rows are built from the shared destination policy",
);
assert.match(
  source,
  /name:\s*`Go to \$\{destination\.title\}`/,
  "each navigable surface renders a 'Go to <label>' row",
);
assert.match(
  source,
  /paletteDestinations\(\)/,
  "surface rows iterate the shared palette destination selector",
);
assert.match(
  source,
  /destination\.description\.toLowerCase\(\)\.includes\(q\)/,
  "surface rows fuzzy-match the shared long-form destination descriptions",
);
assert.match(
  source,
  /destination\.kbd \? `\$\{destination\.description\} · \$\{destination\.kbd\}` : destination\.description/,
  "surface rows build hints from the shared destination metadata",
);
assert.doesNotMatch(
  source,
  /addons\?\.github|addons\?\.browser|addons\?\.flow|addons\?\.journal|addons\?: AddonsConfig/,
  "surface rows are no longer hidden behind add-on config",
);
assert.doesNotMatch(
  source,
  /WORKSPACE_NAV_ITEMS[\s\S]*Go to \$\{fm\.label\}/,
  "surface rows no longer rebuild their visible destinations from a private nav array",
);
assert.doesNotMatch(
  source,
  /if \(!metadata\) return false;/,
  "surface rows do not silently filter out destinations when metadata is missing",
);
assert.match(
  source,
  /\(scoped \|\| slashToken\)\s*\n?\s*\?\s*\[\]/,
  "surface rows are hidden while typing a familiar scope or a slash command",
);
// Consumer: workspace switches surfaces on the intent.
assert.match(
  workspace,
  /intent\.kind === "go-to-surface"[\s\S]{0,80}?setMode\(intent\.mode as WorkspaceMode\)/,
  "workspace navigates to the chosen surface on a go-to-surface intent",
);

// ── "Open project" navigation ──
assert.match(
  source,
  /kind:\s*"open-project";\s*root:\s*string/,
  "palette exposes an open-project intent",
);
assert.match(
  source,
  /const \{ projects \} = useProjects\(\{ familiarId: activeFamiliarId, enabled: open \}\)/,
  "palette scopes project navigation to the active familiar's granted projects and only fetches while open",
);
assert.match(
  source,
  /name:\s*`Open project \$\{p\.name\}`/,
  "each project renders an 'Open project <name>' row",
);
assert.match(
  source,
  /intent:\s*\{ kind: "open-project", root: p\.root \}/,
  "an open-project row carries the project root",
);
// Consumer: the workspace opens Familiar → Projects on the chosen project
// through the one helper every Projects entry point shares (#6731). The helper
// latches the section (fresh-mount race, cave-c2zf) AND the project to focus
// within it before the mode flips; the events still serve the already-mounted
// case.
assert.match(
  workspace,
  /intent\.kind === "open-project"[\s\S]{0,520}?openFamiliarProjects\(\{ root: intent\.root \}\);/,
  "workspace opens Familiar → Projects on the chosen project",
);
// The focus latch must be set synchronously, not inside the timeout that
// dispatches the event — a latch set on the same tick as the event it backs up
// would inherit the race it exists to lose gracefully.
const projectsEvents = readFileSync(new URL("../lib/familiar-projects-events.ts", import.meta.url), "utf8");
assert.match(
  projectsEvents,
  /markFamiliarProjectsPending\(familiarId\);\s*if \(root\) markProjectFocusPending\(root, familiarId\);\s*window\.dispatchEvent\(new CustomEvent\("cave:navigate-mode", \{ detail: \{ mode: "familiar" \} \}\)\);\s*window\.setTimeout\(/,
  "both latches are set before the mode flip, not alongside the events",
);

// Tasks view-switch: the palette offers "Tasks: Kanban/Table/Gantt" rows that
// jump to the Tasks board and set its view; the board honors the live switch.
assert.match(source, /kind: "set-board-view"; view: "kanban" \| "table" \| "gantt"/, "a set-board-view intent exists");
assert.match(source, /label: "Tasks: Gantt timeline"/, "a Gantt board-view row is offered");
assert.match(source, /intent: \{ kind: "set-board-view", view: v\.view \}/, "board-view rows carry the set-board-view intent");
assert.match(source, /\.\.\.boardViewRows/, "board-view rows are included in the result list");
assert.match(
  workspace,
  /intent\.kind === "set-board-view"[\s\S]{0,500}cave:board:set-view/,
  "workspace handles set-board-view by dispatching the live switch event",
);
assert.match(boardView, /addEventListener\("cave:board:set-view"/, "board-view listens for the set-view event");
assert.match(boardView, /=== "gantt"\) setViewMode\(v\)/, "the set-view handler applies the requested view");
// Recent tasks: empty-query task rows lead with the most-recently-updated.
assert.match(
  source,
  /q \? 0 : new Date\(b\.updatedAt \?\? 0\)\.getTime\(\) - new Date\(a\.updatedAt \?\? 0\)\.getTime\(\)/,
  "task rows sort by recency when the query is empty",
);

// The canonical vault was an opaque-ID palette destination, deliberately kept
// distinct from the path-bearing file-memory intent so a memory result could
// never be downgraded into a file path. The vault now lives in the dedicated
// memory application, so the destination is retired — and the separation it
// protected is asserted here in its surviving form: file-memory rows still
// carry the Grimoire file intent, and nothing reintroduces a vault row.
assert.doesNotMatch(
  source,
  /open-coven-memory|loadCanonicalMemoryList|canonicalMemoryState/,
  "the retired vault destination, corpus and state are all gone",
);
assert.doesNotMatch(
  source,
  /fetch\(\s*["'`]\/api\/coven-memory["'`]/,
  "nothing reaches for the removed vault route",
);
assert.match(
  source,
  /row\.kind === "fs-memory"[\s\S]{0,180}kind:\s*"open-memory-file"[\s\S]{0,100}row\.entry\.fullPath/,
  "file-memory rows retain the Grimoire file intent",
);

console.log("command-palette.test.ts OK");
