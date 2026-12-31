import assert from "node:assert/strict";
import test from "node:test";
import { fetchProjectFolderCheck, projectFolderFailure } from "./project-folder-check.ts";

async function check(answer: () => Response | Promise<Response>, id = "p1") {
  const real = globalThis.fetch;
  const asked: string[] = [];
  globalThis.fetch = async (url) => { asked.push(String(url)); return answer(); };
  try { return { asked, result: await fetchProjectFolderCheck(id) }; } finally { globalThis.fetch = real; }
}

test("a folder answer comes back as it is, and the id is escaped", async () => {
  const folder = { state: "moved", realpath: "/new/place" };
  const { asked, result } = await check(() => Response.json({ ok: true, folder }), "a/b c");
  assert.deepEqual(result, folder);
  assert.deepEqual(asked, ["/api/projects/a%2Fb%20c"]);
});

test("a phone that may not ask is told apart from a failed check", async () => {
  assert.deepEqual((await check(() => new Response("no", { status: 403 }))).result, { state: "unavailable" });
  assert.deepEqual((await check(() => Response.json({ ok: false }, { status: 500 }))).result, { state: "failed" });
  assert.deepEqual((await check(() => Response.json({ ok: true }))).result, { state: "failed" });
  assert.deepEqual((await check(() => new Response("<html>"))).result, { state: "failed" });
  assert.deepEqual((await check(() => { throw new TypeError("Failed to fetch"); })).result, { state: "failed" });
});

test("a failed confirmation reads as one plain sentence", () => {
  assert.match(projectFolderFailure({ error: "x", code: "project_folder_authentication_required" }), /Touch ID/);
  assert.match(projectFolderFailure({ error: "root does not exist" }), /no folder at this path/);
  assert.match(projectFolderFailure({ error: "x", code: "project_root_unavailable" }), /no folder at this path/);
  for (const error of ["", "Failed to fetch", "Load failed", "request failed: 500"]) {
    assert.equal(projectFolderFailure({ error }), "Cave couldn’t confirm the folder. Try again.");
  }
  assert.equal(projectFolderFailure({ error: "The folder is on a locked disk." }), "The folder is on a locked disk.");
});
