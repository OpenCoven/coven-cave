import assert from "node:assert/strict";
import { mkdtemp, mkdir, realpath, rm, symlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { tmpdir } from "node:os";
import { test } from "node:test";
import { familiarWorkspaceProjects } from "./familiar-workspace-projects.ts";
import { listAccessibleProjects, revokeProjectFromFamiliar } from "../project-permissions.ts";
import { createProject } from "../cave-projects.ts";
import { defaultFamiliarProject } from "../cave-projects-types.ts";

test("workspace registration is idempotent, scoped to each familiar and respects existing permissions", async t => {
  const home = await realpath(await mkdtemp(path.join(tmpdir(), "cave-familiar-projects-")));
  t.after(() => rm(home, { recursive: true, force: true }));
  for (const [key, value] of Object.entries({
    COVEN_HOME: home, COVEN_CAVE_HOME: path.join(home, "cave"), COVEN_WORKSPACES_ROOT: path.join(home, "workspaces"),
    CAVE_PROJECTS_PATH_OVERRIDE: path.join(home, "projects.json"), CAVE_PROJECT_PERMISSIONS_PATH_OVERRIDE: path.join(home, "permissions.json"),
  })) {
    const previous = process.env[key];
    process.env[key] = value;
    t.after(() => { if (previous === undefined) delete process.env[key]; else process.env[key] = previous; });
  }
  const custom = path.join(home, "custom-root");
  const manual = path.join(home, "manual");
  await Promise.all([mkdir(custom), mkdir(manual), mkdir(path.join(home, "workspaces/familiars"), { recursive: true })]);
  await symlink(custom, path.join(home, "workspaces/familiars/linked"));
  const existing = await createProject({ name: "Registered project", root: manual });
  await writeFile(path.join(home, "familiars.toml"), [
    '[[familiar]]', 'id = "nova"', 'display_name = "Nova"',
    '[[familiar]]', 'id = "sage"', 'workspace = ' + JSON.stringify(custom),
    '[[familiar]]', 'id = "prior"', 'workspace = ' + JSON.stringify(manual),
    '[[familiar]]', 'id = "other"', 'workspace = ' + JSON.stringify(custom),
    '[[familiar]]', 'id = "linked"',
  ].join("\n"));
  const [first, second] = await Promise.all([familiarWorkspaceProjects(), familiarWorkspaceProjects()]);
  assert.deepEqual(first.map(p => p.id).sort(), second.map(p => p.id).sort());
  assert.equal(first.length, 3);
  const nova = defaultFamiliarProject(first, "nova")!;
  const sage = defaultFamiliarProject(first, "sage")!;
  assert.equal(nova.root, path.join(home, "workspaces/familiars/nova"));
  assert.equal(sage.root, custom);
  assert.equal(defaultFamiliarProject(first, "other")?.id, sage.id);
  assert.deepEqual((await listAccessibleProjects(first, "other")).map(entry => entry.project.id), [sage.id]);
  assert.equal(defaultFamiliarProject(first, "prior")?.id, existing.id);
  assert.equal(defaultFamiliarProject(first, "linked"), undefined);
  assert.deepEqual((await listAccessibleProjects(first, "nova")).map(entry => entry.project.id), [nova.id]);
  assert.deepEqual(await listAccessibleProjects(first, "prior"), []);
  assert.equal(defaultFamiliarProject(first, "nova", existing.id)?.id, existing.id);
  await revokeProjectFromFamiliar({ familiarId: "nova", projectId: nova.id, actor: "loopback" });
  assert.deepEqual(await listAccessibleProjects(await familiarWorkspaceProjects(), "nova"), []);
});
