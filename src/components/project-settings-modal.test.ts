// @ts-nocheck
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// Source contracts for the per-project settings sheet (Familiar → Projects rows):
// it ties a project to a GitHub repository through the shared repo-link
// normalizer, persisting only the canonical https link via the caller's
// updateRepoUrl (PUT /api/projects/[id]). The normalizer itself is
// behaviorally tested in src/lib/github-repo-link.test.ts.

const modal = readFileSync(new URL("./project-settings-modal.tsx", import.meta.url), "utf8");

test("the sheet is the shared Modal, named for the project", () => {
  assert.match(modal, /import \{ Modal \} from "@\/components\/ui\/modal"/, "uses the focus-trapping Modal primitive");
  assert.match(modal, /breadcrumb=\{\["Projects", project\.name\]\}/, "breadcrumb names the project being edited");
  assert.match(modal, /if \(!project\) return null;/, "renders nothing while closed");
});

test("input normalizes before save and rejects non-GitHub links client-side", () => {
  assert.match(
    modal,
    /import \{ gitHubRepoSlug, normalizeGitHubRepoUrl \} from "@\/lib\/github-repo-link"/,
    "validation goes through the shared normalizer — the same one the API enforces",
  );
  assert.match(modal, /const normalizedRepo = trimmedRepo \? normalizeGitHubRepoUrl\(trimmedRepo\) : null;/, "normalizes the draft");
  assert.match(modal, /const repoError = validateRepoDraft\(repoDraft\);/, "the shared validator judges the draft");
  assert.match(
    modal,
    /if \(repoError\) \{\s*repoRef\.current\?\.focus\(\);\s*return;/,
    "invalid input errors locally, at its field, instead of round-tripping a doomed PUT",
  );
  assert.match(
    modal,
    /await onSaveRepoUrl\(project\.id, normalizedRepo\)/,
    "saves the canonical link — an emptied field unlinks with null",
  );
  assert.match(modal, /placeholder="owner\/repo or https:\/\/github\.com\/owner\/repo"/, "placeholder teaches both spellings");
  assert.match(modal, /<form id=\{SAVE_FORM_ID\}[^>]*onSubmit=/, "Enter submits from either field");
  assert.match(modal, /type="submit"\s*form=\{SAVE_FORM_ID\}/, "the footer button submits the same form");
});

test("the linked repository is visible and opens safely", () => {
  assert.match(modal, /gitHubRepoSlug\(project\.repoUrl\)/, "shows the owner/repo slug, not the raw URL");
  assert.match(modal, /target="_blank"[\s\S]{0,40}rel="noreferrer"/, "external link carries rel=noreferrer");
  assert.match(modal, /ph:github-logo/, "GitHub glyph marks the link");
});

test("edit state re-seeds per project and failures announce themselves", () => {
  assert.match(modal, /useEffect\(\(\) => \{[\s\S]{0,160}setRepoDraft\(projectRepoUrl\);[\s\S]{0,700}\}, \[projectId\]\);/, "a different project reseeds the fields; a save that renames this one must not");
  assert.match(modal, /Couldn’t save the repository link\. Is the desktop reachable\?/, "server failures surface in the sheet");
  assert.match(modal, /role="alert"/, "errors are announced");
  assert.match(modal, /loading=\{saving\}/, "the save button reflects the in-flight PUT");
});

test("registry management: rename and remove (with confirm) when handlers are given", () => {
  // Rename field — only shown when onRename is wired.
  assert.match(modal, /onRename\?: \(id: string, name: string\) => Promise<boolean>;/, "optional rename handler");
  assert.match(modal, /if \(onRename && nameChanged\) \{[\s\S]{0,120}await onRename\(project\.id, trimmedName\)/, "save renames only when the name changed");
  assert.match(modal, /const nameError = onRename \? validateProjectName\(nameDraft\) : null;/, "blocks an empty rename");
  // Remove — danger action behind a two-step confirm.
  assert.match(modal, /onDelete\?: \(id: string\) => Promise<boolean>;/, "optional delete handler");
  assert.match(modal, /if \(!confirmingDelete\) \{[\s\S]{0,80}setConfirmingDelete\(true\)/, "first click arms the confirm");
  assert.match(modal, /await onDelete\(project\.id\)/, "second click removes the project");
  assert.match(modal, /Unregisters the project and revokes its access grants\./, "copy is honest about the grant cascade + that the folder is untouched");
  assert.match(modal, /variant="danger"/, "the confirmed remove is a danger action");
});

test("project icons generate, regenerate, and remove through the shared image store", () => {
  assert.match(modal, /generateProjectIcon/, "uses the tested icon action helper");
  assert.match(modal, /saveImage: setProjectImage/, "persists generated images through the shared store");
  assert.match(modal, /clearProjectImage\(project\.root\)/, "offers removal for an existing icon");
  assert.match(modal, /<ProjectAvatar name=\{project\.name\} root=\{project\.root\} size="xl" expandable \/>/, "previews the result at a legible size, expandable to a full-size peek");
  assert.match(modal, /hasIcon \? "Regenerate icon" : "Generate icon"/, "names the action for the current state");
});

test("icon mutations expose progress, errors, and screen-reader feedback", () => {
  assert.match(modal, /useAnnouncer\(\)/, "uses the shared live-region announcer");
  assert.match(modal, /loading=\{generatingIcon\}/, "generation has an in-flight state");
  assert.match(modal, /loading=\{removingIcon\}/, "removal has an in-flight state");
  assert.match(modal, /announce\(hasIcon \? "Project icon regenerated\." : "Project icon generated\."\)/, "successful generation is announced");
  assert.match(modal, /announce\(result\.message, "assertive"\)/, "generation failures are announced assertively");
  assert.match(modal, /announce\(result\.reason, "assertive"\)/, "removal failures are announced assertively");
  assert.match(modal, /announce\("Project icon removed\."\)/, "removal is announced");
});

console.log("project-settings-modal.test.ts: ok");
