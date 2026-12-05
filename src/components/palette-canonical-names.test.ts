// @ts-nocheck
// Canonical names in the command palette + shortcut help (issue #3283, bead
// cave-m4ih.6): the ⌘K launcher and the shortcuts sheet must speak the same
// vocabulary as the shared workspace destination policy. The policy itself
// now composes page-registry titles with the workspace navigation metadata, so
// this pins the cross-check plus the two hand-written spots that CAN drift:
// the "Tasks: …" board-view rows and the numbered shortcut help.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { SHORTCUT_GROUPS } from "../lib/keyboard-shortcuts.ts";
import { paletteDestinations } from "../lib/workspace-destination-policy.ts";
import { workspacePageDefinition } from "../lib/workspace-page-registry.ts";
import { WORKSPACE_NAV_ITEMS, WORKSPACE_SHORTCUT_ITEMS } from "../lib/workspace-navigation.ts";

const palette = readFileSync(new URL("./command-palette.tsx", import.meta.url), "utf8");
const workspace = readFileSync(new URL("./workspace.tsx", import.meta.url), "utf8");
const sheet = readFileSync(new URL("./shortcuts-sheet.tsx", import.meta.url), "utf8");

const labels = new Map(WORKSPACE_NAV_ITEMS.map((item) => [item.id, item.label]));
const destinations = paletteDestinations();
assert.ok(destinations.length > 0, "paletteDestinations() should stay populated");

for (const destination of destinations) {
  const navLabel = labels.get(destination.id);
  assert.ok(navLabel, `palette destination "${destination.id}" needs shared navigation metadata`);
  assert.equal(
    destination.title,
    navLabel,
    `palette destination "${destination.id}" must use the shared navigation label "${navLabel}"`,
  );
  const pageDefinition = workspacePageDefinition(destination.id);
  assert.ok(pageDefinition, `palette destination "${destination.id}" needs a page definition`);
  assert.equal(
    destination.title,
    pageDefinition.title,
    `palette destination "${destination.id}" must keep the page registry title in sync with navigation`,
  );
}

// ── "Go to <surface>" rows derive from the shared destination policy ─────────
assert.match(
  palette,
  /import \{ paletteDestinations \} from "@\/lib\/workspace-destination-policy"/,
  "the palette imports the shared destination policy rather than its own surface list",
);
assert.match(
  palette,
  /name: `Go to \$\{destination\.title\}`/,
  "Go-to rows interpolate the canonical destination title (renames flow through automatically)",
);

// ── Board-view rows carry the canonical Tasks label as their prefix ──────────
const boardDestination = destinations.find(({ id }) => id === "board");
assert.ok(boardDestination, "paletteDestinations() should include the board surface");
const boardViewsBlock = palette.match(/const BOARD_VIEWS[\s\S]*?\n\s*\];/)?.[0];
assert.ok(boardViewsBlock, "BOARD_VIEWS block should be extractable");
const boardViewLabels = [...boardViewsBlock.matchAll(/label: "([^"]+)"/g)].map((m) => m[1]);
assert.ok(boardViewLabels.length >= 3, "the palette offers the board's views");
for (const label of boardViewLabels) {
  assert.ok(
    label.startsWith(`${boardDestination.title}: `),
    `board-view row "${label}" must lead with the canonical "${boardDestination.title}" label`,
  );
}

// The shortcut help and key dispatch share the retained workspace destinations.
assert.match(workspace, /WORKSPACE_SHORTCUT_ITEMS\.find\(\(\{ kbd \}\) => kbd === `⌘\$\{e\.key\}`\)\?\.id/);
assert.deepEqual(
  WORKSPACE_SHORTCUT_ITEMS.map(({ id }) => id),
  ["chat", "board", "inbox", "browser"],
  "Chat starts the numbered shortcuts, followed by the retained destinations",
);
const panelShortcuts = SHORTCUT_GROUPS.find(({ id }) => id === "panels")?.entries ?? [];
for (const [index, { id, kbd, label }] of WORKSPACE_SHORTCUT_ITEMS.entries()) {
  assert.equal(kbd, `⌘${index + 1}`);
  assert.equal(destinations.find((destination) => destination.id === id)?.title, label);
  assert.equal(panelShortcuts.find(({ keys }) => keys === kbd)?.description, `Open ${label}`);
}
assert.ok(!panelShortcuts.some(({ keys }) => keys === "⌘5" || keys === "⌘1–⌘5"));

// ── The shortcuts sheet renders the shared catalog (no second copy) ──────────
assert.match(
  sheet,
  /import \{[^}]*SHORTCUT_GROUPS[^}]*\} from "@\/lib\/keyboard-shortcuts"/,
  "the shortcuts sheet renders SHORTCUT_GROUPS instead of hand-written rows",
);

console.log("palette-canonical-names: ok");
