import assert from "node:assert/strict";
import { test } from "node:test";
import {
  CANONICAL_WORKSPACE_MODES,
  MODE_ALIASES,
  isAliasWorkspaceMode,
  isWorkspaceMode,
  resolveWorkspaceModeAlias,
} from "./workspace-mode.ts";

// The alias table is the single source of truth for where every compatibility
// mode lands (issue #3283, cave-m4ih.3). These tests pin its invariants;
// workspace-alias-modes.test.ts pins the Workspace wiring to it.

test("every alias resolves to a canonical mode or a Role Surface room, never another alias", () => {
  for (const [alias, target] of Object.entries(MODE_ALIASES)) {
    assert.ok(
      (CANONICAL_WORKSPACE_MODES as readonly string[]).includes(target) ||
        target.startsWith("surface:"),
      `alias "${alias}" must land on a canonical surface or a room, got "${target}"`,
    );
    assert.ok(!isAliasWorkspaceMode(target), `alias "${alias}" must not chain to another alias`);
  }
});

test("canonical and alias vocabularies are disjoint", () => {
  for (const mode of CANONICAL_WORKSPACE_MODES) {
    assert.ok(!isAliasWorkspaceMode(mode), `canonical mode "${mode}" must not also be an alias`);
  }
});

test("isWorkspaceMode accepts the full vocabulary and nothing else", () => {
  for (const mode of CANONICAL_WORKSPACE_MODES) {
    assert.ok(isWorkspaceMode(mode), `canonical "${mode}" is a workspace mode`);
  }
  for (const alias of Object.keys(MODE_ALIASES)) {
    assert.ok(isWorkspaceMode(alias), `alias "${alias}" stays a valid workspace mode`);
  }
  // Retired or foreign mode strings must be rejected (the persisted
  // last-surface restore and ?mode= deep links validate through this guard).
  // Note: "code" left this list when the Code surface returned (cave-k0ua),
  // and "projects" when the Projects page arrived (#6811).
  for (const retired of ["terminal", "evals", "retro", "workflows", "", "surface:threads", "__proto__", "constructor"]) {
    assert.ok(!isWorkspaceMode(retired), `"${retired}" must not validate as a workspace mode`);
  }
});

test("resolveWorkspaceModeAlias maps aliases through the table and canonical modes to themselves", () => {
  for (const mode of CANONICAL_WORKSPACE_MODES) {
    assert.equal(resolveWorkspaceModeAlias(mode), mode);
  }
  for (const [alias, target] of Object.entries(MODE_ALIASES)) {
    assert.equal(resolveWorkspaceModeAlias(alias as keyof typeof MODE_ALIASES), target);
  }
});

test("the documented alias landings hold", () => {
  assert.equal(MODE_ALIASES.groupchat, "chat", "Group Chat is a tab inside Chat");
  assert.equal(MODE_ALIASES.journal, "grimoire", "Journal is a tab inside Memories");
  assert.equal(MODE_ALIASES.flow, "inbox", "retired Flow lands on Routines");
  assert.equal(resolveWorkspaceModeAlias("calendar"), "calendar", "Calendar has its own destination");
  assert.equal(MODE_ALIASES["familiar-work-queue"], "board", "the Queue is a Tasks tab");
  assert.equal(MODE_ALIASES.roles, "marketplace", "Roles is a Marketplace hub section");
  assert.equal(MODE_ALIASES.capabilities, "marketplace", "Capabilities is a Marketplace hub section");
  assert.equal(MODE_ALIASES.code, "surface:code", "Code is the Coding familiar's room (cave-cc5r)");
  assert.equal(MODE_ALIASES.github, "surface:code", "GitHub is an Activity intent inside Coding Desk");
});

test("github remains valid only as a Coding Desk compatibility alias", () => {
  assert.ok(!(CANONICAL_WORKSPACE_MODES as readonly string[]).includes("github"));
  assert.ok(isAliasWorkspaceMode("github"));
  assert.equal(MODE_ALIASES.github, "surface:code");
  assert.equal(resolveWorkspaceModeAlias("github"), "surface:code");
});

test("salem is a canonical standalone surface, not an alias", () => {
  // Ask Salem renders its own full surface (navHidden in the sidebar). Deep
  // links (?mode=salem), cave:navigate-mode, and last-surface restore all
  // validate through this vocabulary.
  assert.ok((CANONICAL_WORKSPACE_MODES as readonly string[]).includes("salem"));
  assert.ok(!isAliasWorkspaceMode("salem"), "salem must not be remapped through MODE_ALIASES");
  assert.equal(resolveWorkspaceModeAlias("salem"), "salem");
});
