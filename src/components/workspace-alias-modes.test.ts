// @ts-nocheck
// Alias-mode wiring pins (issue #3283, cave-m4ih.3): the Workspace must route
// every compatibility mode exactly where MODE_ALIASES says it lands. setMode's
// rewrite branches and the render branches are hand-written (they carry side
// effects and per-surface tab props), so this test cross-checks each one
// against the table — if the table and the wiring ever disagree, this fails
// before a deep link can strand a user on the wrong surface.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { MODE_ALIASES } from "../lib/workspace-mode.ts";

const workspace = readFileSync(new URL("./workspace.tsx", import.meta.url), "utf8");
const urlState = readFileSync(new URL("../lib/workspace-url-state.ts", import.meta.url), "utf8");
const navState = readFileSync(new URL("../lib/sidebar-nav-state.ts", import.meta.url), "utf8");
const sidebar = readFileSync(new URL("./sidebar-minimal.tsx", import.meta.url), "utf8");
const navigation = readFileSync(new URL("../lib/workspace-navigation.ts", import.meta.url), "utf8");

// ── Rewrite aliases: setMode replaces them, so `mode` never holds them ───────

function branchTarget(alias) {
  const m = workspace.match(
    new RegExp(`if \\(next === "${alias}"\\) \\{[\\s\\S]{0,700}?commitMode\\("([a-z-]+)"(?:,\\s*"[^"]+")?\\)`),
  );
  assert.ok(m, `setMode should have a rewrite branch for the "${alias}" alias`);
  return m[1];
}

for (const alias of ["groupchat", "journal", "flow"]) {
  assert.equal(
    branchTarget(alias),
    MODE_ALIASES[alias],
    `setMode's "${alias}" branch must land on MODE_ALIASES.${alias} ("${MODE_ALIASES[alias]}")`,
  );
}

// ── Tab aliases: kept in state; the render branch mounts the canonical
//    surface on the matching tab, keyed by the alias so deep links land ──────

assert.equal(MODE_ALIASES["familiar-work-queue"], "board");
assert.match(
  workspace,
  /mode === "board" \|\| mode === "familiar-work-queue"[\s\S]{0,400}?<BoardView\s+key=\{mode\}\s+initialTab=\{mode === "familiar-work-queue" \|\| variant === "queue" \? "queue" : "tasks"\}/,
  "the familiar-work-queue alias or queue page variant renders the Tasks surface on its Queue tab (keyed remount)",
);
assert.match(
  workspace,
  /<BoardView[\s\S]*daemonRunning=\{daemonRunning\}[\s\S]*onSessionsChanged=\{loadSessions\}[\s\S]*onSessionsDeleted=\{handleSessionsDeleted\}[\s\S]*onSlashFromChat=\{handleSlashIntent\}[\s\S]*onOpenOnboarding=\{openOnboarding\}/,
  "Tasks should receive the existing ChatView lifecycle callbacks for the embedded task cockpit",
);

assert.equal(MODE_ALIASES.calendar, "inbox");
assert.match(
  workspace,
  /mode === "inbox" \|\| mode === "calendar"[\s\S]{0,400}?key=\{mode\}\s+initialTab=\{mode === "calendar" \|\| variant === "calendar" \? "calendar" : "overview"\}/,
  "the calendar alias or page variant renders the Rituals surface on its Calendar tab (keyed remount)",
);

assert.equal(MODE_ALIASES.roles, "marketplace");
assert.equal(MODE_ALIASES.capabilities, "marketplace");
assert.match(
  workspace,
  /mode === "marketplace" \|\| mode === "roles" \|\| mode === "capabilities"[\s\S]{0,700}?key=\{mode\}[\s\S]*?mode === "roles" \|\| variant === "roles"[\s\S]*?\? "roles"[\s\S]*?mode === "capabilities" \|\| variant === "capabilities"[\s\S]*?\? "capabilities"[\s\S]*?: "browse"/,
  "the roles/capabilities aliases or page variants render the Marketplace hub on their sections (keyed remount)",
);

assert.equal(MODE_ALIASES.code, "surface:code");
assert.match(
  workspace,
  /if \(next === "code"\) \{[\s\S]{0,700}?commitMode\(roleSurfaceMode\(CODE_SURFACE_ID\)\)/,
  'setMode\'s "code" branch must land on the Coding familiar\'s room (MODE_ALIASES.code = "surface:code", cave-cc5r)',
);
assert.equal(MODE_ALIASES.github, "surface:code");
assert.match(
  workspace,
  /if \(next === "github"\) \{[\s\S]{0,500}?enqueuePendingCodeNavigation\(\{\s*kind: "tab",\s*topTab: "activity",\s*nonce: Date\.now\(\),?\s*\}\);[\s\S]{0,300}?commitMode\(roleSurfaceMode\(CODE_SURFACE_ID\), "github"\)/,
  'setMode migrates legacy "github" requests to Coding Desk Activity',
);
assert.doesNotMatch(
  workspace,
  /mode === "github" \?/,
  "github is compatibility intent, never a standalone render branch",
);
assert.doesNotMatch(
  workspace,
  /mode === "code" \|\| mode === "github"/,
  "the old combined Code/GitHub render branch is gone — Code renders inside the Role Surface room",
);

// ── Every mode-string entry point validates/routes through the shared
//    vocabulary instead of ad-hoc special cases ──────────────────────────────

assert.match(
  urlState,
  /function readWorkspacePageParam\(name: string\): WorkspacePageId \| null \{[\s\S]{0,350}?return isWorkspacePageId\(raw\) \? raw === "home" \? MODE_ALIASES\.home : raw : null;[\s\S]*?function readModeParam\(\): WorkspacePageId \| null \{\s*return readWorkspacePageParam\("mode"\);/,
  "?mode= deep links validate built-in, supplemental, and role-surface pages through the shared registry",
);
assert.match(
  workspace,
  /const \[mode, setModeRaw\] = useState<CaveMode>\("chat"\)/,
  "fresh workspace launches start on Chat instead of restoring a familiar-owned surface",
);
assert.match(
  workspace,
  /const target = readModeParam\(\);[\s\S]{0,500}?if \(isWorkspaceMode\(target\) \|\| isRoleSurfaceMode\(target\)\) setMode\(target\)/,
  "deep-link restoration validates through the shared mode vocabulary and lets setMode route aliases",
);
assert.match(
  workspace,
  /useEffect\(\(\) => \{\s*if \(!activeId\) return;\s*if \(!isRoleSurfaceMode\(mode\)\) \{\s*setLastSurface\(activeId, mode\);\s*return;\s*\}\s*const roleSurfaceId = parseRoleSurfaceMode\(mode\);\s*if \(!roleSurfaceId\) return;\s*if \(!roleSurfaceSession\.rolesLoaded\) return;\s*if \(!roleSurfaceSession\.rolesLoadedSuccessfully\) return;\s*if \(!roleSurfaceSession\.visibleSurfaces\.some\(\(surface\) => surface\.id === roleSurfaceId\)\) return;\s*setLastSurface\(activeId, mode\);\s*\}, \[\s*activeId,\s*mode,\s*roleSurfaceSession\.rolesLoaded,\s*roleSurfaceSession\.rolesLoadedSuccessfully,\s*roleSurfaceSession\.visibleSurfaces,\s*\]\);/,
  "role rooms persist only after successful role resolution confirms the exact room is visible for the active familiar",
);
assert.doesNotMatch(
  workspace,
  /last === "flow"|targetMode === "flow"/,
  "no ad-hoc flow special-casing outside setMode's alias funnel",
);

// ── Row highlighting and the sidebar vocabulary derive from the same table ───

assert.match(
  navState,
  /import \{ MODE_ALIASES, isAliasWorkspaceMode \} from "\.\/workspace-mode\.ts"/,
  "sidebar-nav-state derives row highlighting from the shared MODE_ALIASES table",
);
assert.match(
  navigation,
  /export type WorkspaceNavMode = WorkspaceMode/,
  "the shared navigation registry reuses the WorkspaceMode union instead of a drifting copy",
);
assert.match(
  sidebar,
  /import \{\s*type WorkspaceNavMode\s*\} from "@\/lib\/workspace-navigation";/,
  "the sidebar type-imports the registry's navigation mode instead of declaring a component-local alias",
);
assert.match(
  sidebar,
  /const MODE_BADGES: Partial<Record<WorkspaceNavMode, \(/,
  "the sidebar uses the shared navigation mode type in its badge registry",
);
assert.match(
  sidebar,
  /const handleModeSelect = \(id: WorkspaceNavMode\) =>/,
  "the sidebar uses the shared navigation mode type in its selection handler",
);

console.log("workspace-alias-modes: ok");
