// Regression coverage for cave-8e7q: a project display name containing spaces
// must survive registration, picker selection, and chat root resolution.
//
// Nothing here is a new guarantee — spaces already survive, but only because no
// code along the path happens to transform the name. Identity is id + root and
// the name is presentation text, so a future slugify/tokenize/encode step could
// silently turn `My Project Two` into an identifier again and every existing
// test would still pass. These pins make that regression fail loudly instead.
//
// The end-to-end regression fixture deliberately pairs a spaced NAME with an
// ordinary ROOT so a failure identifies the name path. A separate assertion
// below preserves the already-supported spaced-root name derivation.
import assert from "node:assert/strict";

import { addChatProject, projectNameForRoot, type CreateProjectOptions } from "./chat-add-project.ts";
import { chatProjectById, projectIdForRoot, resolveChatProjectSelection } from "./chat-projects.ts";
import type { CaveProject } from "./cave-projects-types.ts";
import { resetProjectRegistryListenersForTests } from "./project-registry-events.ts";

const SPACED_NAME = "My Project Two";
const ROOT = "/w/app";

const project = (id: string, name: string, root: string): CaveProject => ({
  id,
  name,
  root,
  createdAt: "2026-07-01T00:00:00.000Z",
  updatedAt: "2026-07-01T00:00:00.000Z",
});

// Registration: the name reaches createProject exactly as typed.
{
  resetProjectRegistryListenersForTests();
  const calls: [kind: string, target: unknown, detail: unknown, options?: CreateProjectOptions][] = [];
  const createProject = async (name: string, root: string, options?: CreateProjectOptions) => {
    calls.push(["create", name, root, options]);
    return project("p-spaced", name, root);
  };
  const fetchImpl = async (url: RequestInfo | URL, init?: RequestInit) => {
    calls.push(["fetch", url, JSON.parse(String(init?.body))]);
    return Response.json({ ok: true });
  };

  const result = await addChatProject({
    root: ROOT,
    name: SPACED_NAME,
    familiarId: "sage",
    createProject,
    fetchImpl,
  });

  assert.deepEqual(result, { ok: true, projectId: "p-spaced" });
  assert.equal(calls[0][0], "create");
  assert.equal(calls[0][1], SPACED_NAME, "the spaced display name is registered verbatim");
  assert.equal(calls[0][2], ROOT, "the root is passed unchanged");
  assert.equal(calls[0][3]?.emitMutation, false, "the bundled grant owns the registry notification");
  // The grant travels by id. A display name appearing in this payload would
  // make it a de-facto connection identifier, which is the bug this bead is about.
  assert.deepEqual(calls[1][2], { targetFamiliarId: "sage", projectId: "p-spaced" });
  assert.doesNotMatch(
    JSON.stringify(calls[1][2]),
    /My Project Two/,
    "the grant identifies the project by id, never by display name",
  );
}

// A root whose leaf folder contains spaces keeps them in the derived name.
assert.equal(projectNameForRoot("/w/My App With Spaces"), "My App With Spaces");

// Picker selection and chat root resolution both key off id, and hand back the
// unchanged root for a project whose name has spaces.
{
  const projects = [
    project("p-spaced", SPACED_NAME, ROOT),
    project("p-other", "Other", "/w/other"),
  ];

  assert.equal(chatProjectById("p-spaced", projects)?.root, ROOT);
  assert.equal(chatProjectById("p-spaced", projects)?.name, SPACED_NAME);
  assert.equal(projectIdForRoot(ROOT, projects), "p-spaced");

  // The picker emits an id; chat resolves that id back to the canonical root.
  const selection = resolveChatProjectSelection({
    draftId: "p-spaced",
    hasSession: false,
    sessionProjectRoot: null,
    fallbackProjectRoot: null,
    projects,
  });
  assert.equal(selection.projectId, "p-spaced");
  assert.equal(selection.project?.root, ROOT, "chat resolves the selection to the unchanged root");
  assert.equal(selection.project?.name, SPACED_NAME);
}

// A failed registration surfaces the API's own error and issues no grant.
{
  resetProjectRegistryListenersForTests();
  let granted = false;
  const createProject = async () => {
    throw new Error("project root is outside the allowed workspace");
  };
  const fetchImpl = async () => {
    granted = true;
    return Response.json({ ok: true });
  };

  const result = await addChatProject({
    root: ROOT,
    name: SPACED_NAME,
    familiarId: "sage",
    createProject,
    fetchImpl,
  });

  assert.equal(result.ok, false);
  assert.equal(
    result.error,
    "project root is outside the allowed workspace",
    "the specific API error reaches the caller instead of a generic 'could not register project'",
  );
  assert.equal(granted, false, "registration failure must not go on to attempt a grant");
}
