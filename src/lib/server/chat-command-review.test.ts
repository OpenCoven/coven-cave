// Which saved Bash blocks a phone may run (#6580). Uses the real chat,
// project, grant and config stores in a throwaway home.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test, { after } from "node:test";

const home = await realpath(await mkdtemp(path.join(tmpdir(), "chat-command-review-")));
after(() => rm(home, { recursive: true, force: true }));
const caveHome = path.join(home, "coven", "cave");
const root = path.join(home, "project");
await mkdir(caveHome, { recursive: true });
await mkdir(root, { recursive: true });
process.env.COVEN_HOME = path.join(home, "coven");
process.env.COVEN_CAVE_HOME = caveHome;
process.env.CAVE_PROJECTS_PATH_OVERRIDE = path.join(home, "projects.json");
process.env.CAVE_PROJECT_PERMISSIONS_PATH_OVERRIDE = path.join(home, "permissions.json");
process.env.CAVE_PERMISSION_CONFIG_PATH_OVERRIDE = path.join(home, "permission-config.json");

const projects = [
  { id: "p", name: "Project", root, rootRealpath: root },
  { id: "wide", name: "Everything", root: home, rootRealpath: home },
].map((project) => ({ ...project, createdAt: "2026-12-29T00:00:00.000Z", updatedAt: "2026-12-29T00:00:00.000Z" }));
await writeFile(process.env.CAVE_PROJECTS_PATH_OVERRIDE, JSON.stringify({ version: 1, projects }));

const { resolveCommandReview } = await import("./chat-command-review.ts");
const { saveConversation } = await import("../cave-conversations.ts");
const { grantProjectToFamiliar } = await import("../project-permissions.ts");
const { buildRuntimeAccessFingerprint } = await import("../chat-runtime-scope.ts");
type Saved = Parameters<typeof saveConversation>[0];

const script = "printf 'hello  '\n";
const at = "2026-12-29T00:00:00.000Z";
async function chat(sessionId: string, over: Record<string, unknown> = {}, cwd = root, permissionMode: "read" | "full" = "full") {
  await saveConversation({
    sessionId, familiarId: "cody", harness: "codex", title: "t", createdAt: at, updatedAt: at,
    runtime: `local:${cwd}`,
    runtimeAccessFingerprint: buildRuntimeAccessFingerprint({ primaryRoot: cwd, permissionMode, grantedProjectRoots: [cwd] }),
    turns: [
      { id: "u", parentId: null, role: "user", text: "```bash\nrm -rf mine\n```", createdAt: at },
      { id: "a", parentId: "u", role: "assistant", text: `Run this:\n\n\`\`\`bash\n${script}\`\`\`\n`, createdAt: at },
    ],
    activeLeafId: "a",
    ...over,
  } as unknown as Saved);
}
const select = (sessionId: string, over = {}) =>
  resolveCommandReview({ sessionId, familiarId: "cody", projectId: "p", script, ...over }, "darwin");

test("a familiar needs a write grant for the project", async () => {
  await chat("chat");
  await assert.rejects(select("chat"), { name: "ProjectAccessDeniedError" });
  await grantProjectToFamiliar({ familiarId: "cody", projectId: "p", source: "human", access: "read" });
  await assert.rejects(select("chat"), { name: "ProjectAccessDeniedError" });
  await grantProjectToFamiliar({ familiarId: "cody", projectId: "p", source: "human", access: "write" });
  const review = await select("chat");
  assert.equal(review.script, script);
  assert.equal(review.cwd, root);
  assert.equal(review.hostKind, "local");
});

test("a computer that can't confine a command says so before anyone approves it", async () => {
  for (const platform of ["win32", "linux"] as const) {
    await assert.rejects(resolveCommandReview({ sessionId: "chat", familiarId: "cody", projectId: "p", script }, platform),
      { status: 409, message: /on a Mac or over SSH/ });
  }
});

test("only a Bash block the familiar wrote in the open chat can run", async () => {
  await assert.rejects(select("chat", { script: "printf changed\n" }), { status: 409 });
  await assert.rejects(select("chat", { script: "rm -rf mine\n" }), { status: 409 }, "a block the person typed is not a reply");
  await assert.rejects(select("chat", { familiarId: "nova" }), { status: 409 });
  await assert.rejects(select("missing"), { status: 409 });
  await assert.rejects(select("../chat"), { status: 400 });
});

test("a read-only chat, a hidden run and a moved chat are refused", async () => {
  await chat("read-only", {}, root, "read");
  await assert.rejects(select("read-only"), { status: 403 });
  await chat("no-record", { runtimeAccessFingerprint: undefined });
  await assert.rejects(select("no-record"), { status: 403 });
  await chat("flow", { origin: "flow" });
  await assert.rejects(select("flow"), { status: 409 });
  await chat("elsewhere", {}, path.join(home, "coven"));
  await assert.rejects(select("elsewhere"), /folder/);
});

test("a project that contains Cave's own settings is refused", async () => {
  // Cave refuses this grant today, but one saved before that rule can remain.
  const store = JSON.parse(await readFile(process.env.CAVE_PROJECT_PERMISSIONS_PATH_OVERRIDE!, "utf8"));
  store.projectGrants.push({ ...store.projectGrants[0], projectId: "wide", access: "write" });
  await writeFile(process.env.CAVE_PROJECT_PERMISSIONS_PATH_OVERRIDE!, JSON.stringify(store));
  await chat("wide", {}, home);
  await assert.rejects(select("wide", { projectId: "wide" }), { status: 403, message: /Cave's own settings/ });
});
