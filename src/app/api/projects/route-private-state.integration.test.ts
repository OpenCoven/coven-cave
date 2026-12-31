import assert from "node:assert/strict";
import fs from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";

// A familiar's project list says which projects hold Cave's private state, so
// Chat never offers to give a familiar Write there (#6451, #7104).
const base = fs.realpathSync(await mkdtemp(path.join(tmpdir(), "cave-project-private-")));
const previous = {
  COVEN_HOME: process.env.COVEN_HOME,
  COVEN_CAVE_HOME: process.env.COVEN_CAVE_HOME,
  CAVE_PROJECTS_PATH_OVERRIDE: process.env.CAVE_PROJECTS_PATH_OVERRIDE,
};
process.env.COVEN_HOME = path.join(base, "coven");
process.env.COVEN_CAVE_HOME = path.join(base, "coven", "cave");
process.env.CAVE_PROJECTS_PATH_OVERRIDE = path.join(base, "projects.json");

try {
  const { createProject } = await import("@/lib/cave-projects");
  const { grantProjectToFamiliar } = await import("@/lib/project-permissions");
  const { GET } = await import("./route.ts");

  const holder = path.join(base, "coven");
  const elsewhere = path.join(base, "elsewhere");
  fs.mkdirSync(path.join(holder, "cave", "claude-authority"), { recursive: true });
  fs.mkdirSync(elsewhere);

  test("a familiar's list marks only the projects that hold Cave's private state", async () => {
    const home = await createProject({ name: "Coven home", root: holder });
    const app = await createProject({ name: "App", root: elsewhere });
    for (const project of [home, app]) {
      await grantProjectToFamiliar({ familiarId: "private-reader", projectId: project.id, source: "human", access: "read" });
    }

    const res = await GET(new Request("http://127.0.0.1/api/projects?familiarId=private-reader"));
    assert.equal(res.status, 200);
    const body = await res.json();
    const listed = new Map<string, { privateState?: boolean; access?: string }>(body.projects.map((project: { id: string }) => [project.id, project]));
    assert.equal(listed.get(home.id)?.privateState, true, "the folder holding Cave's private state is marked");
    assert.equal(listed.get(app.id)?.privateState, undefined, "other folders carry no mark");
    assert.equal(listed.get(home.id)?.access, "read");
  });
} finally {
  test.after(async () => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await rm(base, { recursive: true, force: true });
  });
}
