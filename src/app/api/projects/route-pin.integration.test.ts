import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import fs from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";

declare global {
  // How the stubbed OS prompt below answers.
  var __folderNativeApprove: boolean | "unavailable" | undefined;
}

// Real POST /api/projects and PUT /api/projects/[id] requests against a scratch
// registry: only a person's registration, root change, or confirm-folder action
// sets a project's folder pin (#6215).
const base = fs.realpathSync(await mkdtemp(path.join(tmpdir(), "cave-project-pin-")));
const projectsFile = path.join(base, "projects.json");
const previous = {
  COVEN_HOME: process.env.COVEN_HOME,
  COVEN_CAVE_HOME: process.env.COVEN_CAVE_HOME,
  CAVE_PROJECTS_PATH_OVERRIDE: process.env.CAVE_PROJECTS_PATH_OVERRIDE,
};
process.env.COVEN_HOME = path.join(base, "coven");
process.env.COVEN_CAVE_HOME = path.join(base, "cave");
process.env.CAVE_PROJECTS_PATH_OVERRIDE = projectsFile;

// Stub only the OS ceremony in this HTTP fixture. Native authentication and
// binding failures are tested separately; production has no bypass switch.
const nativeMock = registerHooks({
  load(url, context, nextLoad) {
    if (url.endsWith("/native-folder-authentication.ts")) {
      return { format: "module", shortCircuit: true, source: "export async function authenticateProjectFolder() { const v = globalThis.__folderNativeApprove; return v === undefined ? true : v; }" };
    }
    return nextLoad(url, context);
  },
});
try {
  const { loadProjects } = await import("@/lib/cave-projects");
  const { POST } = await import("./route.ts");
  const { GET, PUT, PATCH, DELETE } = await import("./[id]/route.ts");
  const { authorizeChatProjectLaunch, projectRootPinIn } = await import("@/lib/server/chat-project-launch");
  const { validateCaveProjectRoot } = await import("@/lib/server/project-paths");
  const { assertProjectAccess, grantProjectToFamiliar, revokeProjectFromFamiliar, ProjectAccessDeniedError } = await import("@/lib/project-permissions");
  const launch = async (projectId: string | null, familiarId = "folder-pin-holder") => {
    const projects = await loadProjects();
    const project = projects.find((entry) => entry.id === projectId);
    assert.ok(project, "the project is registered");
    return authorizeChatProjectLaunch({
      validateProjectRoot: validateCaveProjectRoot,
      resolveProjectId: () => projectId,
      isProjectRegistered: (id) => projects.some((entry) => entry.id === id),
      hasProjectAccess: async (familiar, id, surface) => {
        try { await assertProjectAccess({ familiarId: familiar }, id, surface); return true; }
        catch (error) { if (error instanceof ProjectAccessDeniedError) return false; throw error; }
      },
      projectRootPin: projectRootPinIn(projects),
    }, { familiarId, projectRoot: project.root, surface: "chat" });
  };

  const real = path.join(base, "real");
  const project = path.join(real, "app");
  const elsewhere = path.join(base, "elsewhere");
  fs.mkdirSync(project, { recursive: true });
  fs.mkdirSync(elsewhere);
  fs.symlinkSync(real, path.join(base, "alias"));

  const request = (url: string, method: string, body?: Record<string, unknown>, headers = {}) =>
    new Request(url, {
      method,
      headers: { "content-type": "application/json", host: "localhost", ...headers },
      body: JSON.stringify(body),
    });
  const register = (body: { name: string; root: string; rootRealpath?: string; }) => POST(request("http://localhost/api/projects", "POST", body));
  const put = (id: string, body: Record<string, unknown>, headers?: Record<string, string>) =>
    PUT(request(`http://localhost/api/projects/${id}`, "PUT", body, headers), {
      params: Promise.resolve({ id }),
    });
  const stored = async (id: string) => {
    const entry = (await loadProjects()).find((candidate) => candidate.id === id);
    assert.ok(entry, `${id} is registered`);
    return entry;
  };

  await test("registering through an alias pins the folder it resolves to", async () => {
    const response = await register({ name: "App", root: path.join(base, "alias", "app") });
    assert.equal(response.status, 201, JSON.stringify(await response.clone().json()));
    const { project: created } = await response.json();
    assert.equal(created.root, project);
    assert.equal(created.rootRealpath, fs.realpathSync.native(project));
    assert.equal((await stored(created.id)).rootRealpath, fs.realpathSync.native(project));
  });

  await test("a legacy record is confirmed once, and re-confirming follows a deliberate move", async () => {
    const legacyRoot = path.join(base, "legacy");
    fs.mkdirSync(legacyRoot);
    const { project: created } = await (await register({ name: "Legacy", root: legacyRoot })).json();
    // A record written before pinning has no rootRealpath.
    const file = JSON.parse(fs.readFileSync(projectsFile, "utf8"));
    for (const entry of file.projects) if (entry.id === created.id) delete entry.rootRealpath;
    await writeFile(projectsFile, JSON.stringify(file, null, 2));
    assert.equal((await stored(created.id)).rootRealpath, undefined);
    await grantProjectToFamiliar({ familiarId: "folder-pin-holder", projectId: created.id, source: "human", access: "write" });
    // #6560: the refusal names this project, so Chat can confirm it in place.
    await assert.rejects(() => launch(created.id), { code: "project_root_unconfirmed", status: 409, projectId: created.id });
    assert.equal((await stored(created.id)).rootRealpath, undefined, "launch never confirms implicitly");

    // #6562: a task refused for this folder waits on it, and only a person's
    // confirmation (not a declined prompt) clears that wait.
    const board = await import("@/lib/cave-board");
    const { projectFolderBlockerRef } = await import("@/lib/task-launch-blockers");
    const task = await board.createCard({ title: "Task in the legacy project" });
    await board.recordLaunchBlocker(task.id, { ref: projectFolderBlockerRef(created.id), kind: "human", label: "Confirm Legacy’s folder so this task can start" });
    const folderBlocker = async () => {
      const blocker = (await board.loadBoard()).cards.find((card) => card.id === task.id)
        ?.dependencies?.find((dependency) => dependency.ref === projectFolderBlockerRef(created.id));
      assert.ok(blocker, "the task has a folder blocker");
      return blocker;
    };
    globalThis.__folderNativeApprove = false;
    assert.equal((await put(created.id, { confirmRoot: true })).status, 403);
    globalThis.__folderNativeApprove = undefined;
    assert.equal((await folderBlocker()).state, "unresolved", "a declined prompt resolves nothing");

    const confirmed = await put(created.id, { confirmRoot: true });
    assert.equal(confirmed.status, 200, JSON.stringify(await confirmed.clone().json()));
    assert.equal((await folderBlocker()).state, "resolved", "confirming the folder resolves the task's wait on it");
    assert.match((await folderBlocker()).evidence ?? "", /^Legacy’s folder was confirmed at /);
    assert.equal((await confirmed.json()).project.rootRealpath, fs.realpathSync.native(legacyRoot));
    assert.equal((await launch(created.id)).root, fs.realpathSync.native(legacyRoot), "one confirmation admits the granted project");
    await assert.rejects(() => launch(created.id, "no-grant"), { code: "project_access_denied", status: 403 });
    await revokeProjectFromFamiliar({ familiarId: "folder-pin-holder", projectId: created.id });
    await assert.rejects(() => launch(created.id), { code: "project_access_denied", status: 403 });

    fs.renameSync(legacyRoot, path.join(base, "legacy-original"));
    fs.symlinkSync(elsewhere, legacyRoot);
    assert.equal(
      (await stored(created.id)).rootRealpath,
      path.join(base, "legacy"),
      "swapping the folder never moves the pin by itself",
    );
    const reconfirmed = await put(created.id, { confirmRoot: true });
    assert.equal(reconfirmed.status, 200);
    const { project: repinned } = await reconfirmed.json();
    assert.equal(repinned.rootRealpath, fs.realpathSync.native(elsewhere));
    assert.equal(repinned.root, legacyRoot, "confirming never rewrites the root key");
  });

  await test("a root change moves the pin with it", async () => {
    const source = path.join(base, "mover");
    fs.mkdirSync(source);
    const { project: created } = await (await register({ name: "Mover", root: source })).json();
    const moved = path.join(base, "moved");
    fs.mkdirSync(moved);
    // #6562: a task waiting on this project's folder stops waiting once a
    // person confirms the new root, not only through the confirm button.
    const board = await import("@/lib/cave-board");
    const { projectFolderBlockerRef } = await import("@/lib/task-launch-blockers");
    const ref = projectFolderBlockerRef(created.id);
    const task = await board.createCard({ title: "Task in the moving project" });
    await board.recordLaunchBlocker(task.id, { ref, kind: "human", label: "Confirm where Mover’s folder moved so this task can start" });
    const response = await PATCH(request(`http://localhost/api/projects/${created.id}`, "PATCH", { root: moved }), {
      params: Promise.resolve({ id: created.id }),
    });
    assert.equal(response.status, 200);
    assert.equal((await response.json()).project.rootRealpath, fs.realpathSync.native(moved));
    const blockerState = async (id: string) => (await board.loadBoard()).cards.find((card) => card.id === id)
      ?.dependencies?.find((dependency) => dependency.ref === ref)?.state;
    assert.equal(await blockerState(task.id), "resolved", "a confirmed root change settles the folder blocker");

    // Removing a project settles what its tasks waited on: it can never be confirmed.
    const other = await board.createCard({ title: "Another task in it" });
    await board.recordLaunchBlocker(other.id, { ref, kind: "human", label: "Confirm Mover’s folder so this task can start" });
    const removed = await DELETE(request(`http://localhost/api/projects/${created.id}`, "DELETE"), { params: Promise.resolve({ id: created.id }) });
    assert.equal(removed.status, 200);
    assert.equal(await blockerState(other.id), "resolved", "deleting the project settles its folder blocker");
  });

  await test("confirming a missing folder fails and keeps the previous pin", async () => {
    const gone = path.join(base, "gone");
    fs.mkdirSync(gone);
    const { project: created } = await (await register({ name: "Gone", root: gone })).json();
    fs.rmdirSync(gone);
    const response = await put(created.id, { confirmRoot: true });
    assert.equal(response.status, 400);
    assert.equal((await response.json()).error, "root does not exist");
    assert.equal((await stored(created.id)).rootRealpath, created.rootRealpath);
  });

  // #7130: settings checks the folder before offering to confirm it. The answer
  // is the one a chat would get, and asking never writes or prompts.
  await test("checking a folder reports what a chat would find, and changes nothing", async () => {
    const folder = path.join(base, "checked");
    fs.mkdirSync(folder);
    const { project: created } = await (await register({ name: "Checked", root: folder })).json();
    await grantProjectToFamiliar({ familiarId: "folder-pin-holder", projectId: created.id, source: "human", access: "write" });
    const check = async (id = created.id, headers = {}) => {
      const response = await GET(new Request(`http://localhost/api/projects/${id}`, { headers: { host: "localhost", ...headers } }), { params: Promise.resolve({ id }) });
      return { status: response.status, body: await response.json() };
    };
    globalThis.__folderNativeApprove = false; // a prompt here would refuse
    try {
      assert.deepEqual(await check(), { status: 200, body: { ok: true, folder: { state: "same", realpath: folder } } });
      await launch(created.id);

      fs.renameSync(folder, `${folder}-original`);
      assert.deepEqual((await check()).body.folder, { state: "missing", realpath: null });

      fs.symlinkSync(elsewhere, folder);
      const before = await stored(created.id);
      assert.deepEqual((await check()).body.folder, { state: "moved", realpath: elsewhere });
      await assert.rejects(() => launch(created.id), { code: "project_root_moved" });
      assert.deepEqual(await stored(created.id), before, "checking never re-pins");

      const file = JSON.parse(fs.readFileSync(projectsFile, "utf8"));
      for (const entry of file.projects) if (entry.id === created.id) delete entry.rootRealpath;
      await writeFile(projectsFile, JSON.stringify(file, null, 2));
      assert.equal((await check()).body.folder.state, "unconfirmed");

      assert.equal((await check("missing")).status, 404);
      assert.equal((await check(created.id, { origin: "https://example.com" })).status, 403, "a folder's real path stays on this Mac");
    } finally { delete globalThis.__folderNativeApprove; }
  });

  await test("confirming stands alone, needs a known project, and stays local-only", async () => {
    const solo = path.join(base, "solo");
    fs.mkdirSync(solo);
    const { project: created } = await (await register({ name: "Solo", root: solo })).json();
    const combined = await put(created.id, { confirmRoot: true, name: "Renamed" });
    assert.equal(combined.status, 400);
    assert.equal((await stored(created.id)).name, "Solo", "a combined request changes nothing");

    assert.equal((await put("missing", { confirmRoot: true })).status, 404);

    const remote = await put(created.id, { confirmRoot: true }, { origin: "https://example.com" });
    assert.equal(remote.status, 403, "a non-local caller cannot confirm a folder");
  });

  await test("localhost cannot confirm or re-pin through a root edit without OS approval", async () => {
    const folder = path.join(base, "native-deny");
    fs.mkdirSync(folder);
    const { project: created } = await (await register({ name: "Native denial", root: folder })).json();
    globalThis.__folderNativeApprove = false;
    try {
      assert.equal((await put(created.id, { confirmRoot: true })).status, 403);
      assert.equal((await put(created.id, { root: elsewhere })).status, 403);
      assert.equal((await stored(created.id)).root, folder);
      assert.equal((await stored(created.id)).rootRealpath, created.rootRealpath);
    } finally { delete globalThis.__folderNativeApprove; }
  });

  await test("a device that cannot show Touch ID gets a truthful unavailable result, not a retry prompt", async () => {
    const folder = path.join(base, "native-unavailable");
    fs.mkdirSync(folder);
    const { project: created } = await (await register({ name: "Native unavailable", root: folder })).json();
    globalThis.__folderNativeApprove = "unavailable";
    try {
      for (const body of [{ confirmRoot: true }, { root: elsewhere }]) {
        const response = await put(created.id, body);
        assert.equal(response.status, 409, JSON.stringify(body));
        const payload = await response.json();
        assert.equal(payload.code, "project_folder_authentication_unavailable");
        assert.match(payload.error, /Touch ID isn’t available on this device/);
        assert.doesNotMatch(payload.error, /then retry/);
      }
      assert.equal((await stored(created.id)).root, folder);
      assert.equal((await stored(created.id)).rootRealpath, created.rootRealpath);
    } finally { delete globalThis.__folderNativeApprove; }
  });

  await test("folder confirmation rejects familiar-relayed approval and mobile ingress", async () => {
    const folder = path.join(base, "human-only");
    fs.mkdirSync(folder);
    const { project: created } = await (await register({ name: "Human only", root: folder })).json();
    for (const fields of [{ familiarId: "milo" }, { proposedBy: "milo" }, { claimedHumanApproval: true }]) {
      const response = await put(created.id, { confirmRoot: true, ...fields });
      assert.equal(response.status, 403, JSON.stringify(fields));
    }
    const mobile = await put(created.id, { confirmRoot: true }, { "x-coven-cave-mobile-access": "1" });
    assert.equal(mobile.status, 403, "mobile ingress cannot confirm even with a loopback Host");
  });

  await test("a pin in the request body is never taken from the caller", async () => {
    const spoof = path.join(base, "spoof");
    fs.mkdirSync(spoof);
    const { project: created } = await (await register({
      name: "Spoof",
      root: spoof,
      rootRealpath: elsewhere,
    })).json();
    assert.equal(created.rootRealpath, fs.realpathSync.native(spoof));
    const response = await put(created.id, { name: "Spoofed", rootRealpath: elsewhere });
    assert.equal(response.status, 200);
    assert.equal((await response.json()).project.rootRealpath, fs.realpathSync.native(spoof));
  });
} finally {
  nativeMock.deregister();
  for (const [key, value] of Object.entries(previous)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  await rm(base, { recursive: true, force: true });
}
