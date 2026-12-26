// @ts-nocheck
// The Projects page (#6811) is its own workspace page. These pins hold the
// wiring a refactor could silently undo: the page keeps its own stylesheet,
// stays lazy, stays off the phone tab bar, and never shares storage with the
// Familiar → Projects access console.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { isWorkspaceMode } from "../../lib/workspace-mode.ts";
import { PRIMARY_WORKSPACE_NAV_ITEMS, WORKSPACE_NAV_ITEMS } from "../../lib/workspace-navigation.ts";
import { paletteDestinations, sidebarDestinations } from "../../lib/workspace-destination-policy.ts";
import { INDEX_VIEW_STORAGE_KEY } from "../../lib/projects/projects-page-state.ts";

const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");
const page = read("./projects-page.tsx");
const workspace = read("../workspace.tsx");
const lazy = read("../lazy-surfaces.tsx");
const globals = read("../../app/globals.css");
const sheet = read("../../styles/projects-page.css");
const components = [
  "./projects-page.tsx",
  "./projects-index-views.tsx",
  "./project-detail.tsx",
  "./project-tabs.tsx",
  "./project-bits.tsx",
  "./new-project-dialog.tsx",
].map(read);

// A page of its own: a valid mode, in the sidebar and the palette.
assert.ok(isWorkspaceMode("projects"), "projects is a workspace mode");
assert.ok(sidebarDestinations().some(({ id }) => id === "projects"), "the sidebar lists Projects");
assert.ok(paletteDestinations().some(({ id }) => id === "projects"), "the palette lists Projects");
const sidebarIds = sidebarDestinations().map(({ id }) => id);
assert.equal(sidebarIds[sidebarIds.indexOf("familiar") + 1], "projects", "Projects sits right after Familiar");

// The phone tab bar is full: Projects is reached from the drawer there.
assert.equal(WORKSPACE_NAV_ITEMS.find(({ id }) => id === "projects")?.quiet, true);
assert.equal(PRIMARY_WORKSPACE_NAV_ITEMS.some(({ id }) => id === "projects"), false, "Projects is not a phone tab");

// Lazy, and rendered by the workspace under its own landmark.
assert.match(lazy, /export const ProjectsPage = dynamic\([\s\S]{0,160}import\("@\/components\/projects\/projects-page"\)/);
assert.match(workspace, /mode === "projects" \? \(\s*<section[^>]*aria-label="Projects">\s*<ProjectsPage /);
assert.doesNotMatch(workspace, /from "@\/components\/projects\/projects-page"/, "the workspace never imports the page eagerly");

// The stylesheet belongs to the page, not to every route.
assert.match(page, /import "@\/styles\/projects-page\.css";/);
assert.doesNotMatch(globals, /projects-page\.css/, "globals.css does not carry the page's styles");
assert.match(sheet, /container:\s*cave-projects \/ inline-size/, "layout answers the page's own width");
assert.match(sheet, /@media \(prefers-reduced-motion: reduce\)/, "motion has a reduced-motion path");
assert.doesNotMatch(sheet, /@container cave-projects[^{]*\{\s*\.cave-projects\s*\{/, "a container query cannot restyle its own container");

// The index view is stored apart from the access console's `cave:projects:view`.
assert.notEqual(INDEX_VIEW_STORAGE_KEY, "cave:projects:view");

for (const source of components) {
  assert.doesNotMatch(source, /style=\{\{/, "dynamic values go through a typed helper, not an inline object");
  assert.doesNotMatch(source, /Try again/, "the retry action reads Retry");
}

// Access changes are announced and published, so other surfaces refresh.
assert.match(page, /useAnnouncer\(\)/);
assert.match(page, /publishProjectAccessChanged\(/);
assert.match(page, /publishBoardChanged\(\)/);

console.log("projects-page.test.ts: ok");
