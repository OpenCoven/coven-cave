// @ts-nocheck
// A read-only project grant bounds Build on every local harness, not only on
// Claude's scoped write (#6445). Before this, a Codex Build turn on a project
// the familiar could only read launched anyway, and with Codex's own
// sandbox_mode set to workspace-write it wrote into that project. This drives
// the real send route with a recording `coven` on PATH: Build on a read-only
// project is refused before any launch, while Explore there and Build on a
// writable project still launch. Cave never adds a wider sandbox (#3297).
import assert from "node:assert/strict";
import { mock } from "node:test";
import { access, mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

const home = await mkdtemp(path.join(tmpdir(), "cave-route-read-admit-"));
const bin = path.join(home, "bin");
const readRoot = path.join(home, "read-project");
const writeRoot = path.join(home, "write-project");
const log = path.join(home, "calls.jsonl");
for (const dir of [bin, readRoot, writeRoot]) await mkdir(dir, { recursive: true });
Object.assign(process.env, {
  HOME: home, COVEN_HOME: path.join(home, "coven"), COVEN_CAVE_HOME: path.join(home, "cave"),
  CAVE_PROJECT_PERMISSIONS_PATH_OVERRIDE: path.join(home, "permissions.json"),
  PATH: `${bin}${path.delimiter}${path.dirname(process.execPath)}`, SHELL: path.join(home, "no-shell"),
});
if (process.platform === "win32") { process.env.USERPROFILE = home; delete process.env.Path; }
delete process.env.COVEN_SOCKET;
const script = `const fs = require('node:fs');
const args = process.argv.slice(2);
if (args.includes('--version')) { console.log('coven 0.4.10'); process.exit(0); }
if (args.includes('--help')) { console.log('--model --permission --add-dir --output-format stream-json'); process.exit(0); }
if (args[0] === 'adapter' && args[1] === 'list') { console.log(JSON.stringify([{id:'codex',executable:'codex',available:true}])); process.exit(0); }
if (args[0] === 'adapter') { console.log('[]'); process.exit(0); }
if (args[0] !== 'run') process.exit(0);
fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify({argv:args,cwd:process.cwd()})+'\\n');
console.log(JSON.stringify({type:'thread.started',thread_id:'0199a213-81c0-7800-8aa1-bbab2a035a53'}));
console.log(JSON.stringify({type:'item.completed',item:{id:'item_0',type:'agent_message',text:'Synthetic route reply'}}));
console.log(JSON.stringify({type:'turn.completed',usage:{input_tokens:1,output_tokens:1}}));
`;
const js = path.join(bin, "coven-fixture.cjs");
await writeFile(js, script);
const covenBin = path.join(bin, process.platform === "win32" ? "coven.cmd" : "coven");
await writeFile(covenBin, process.platform === "win32" ? `@"${process.execPath}" "${js}" %*\r\n` : `#!/bin/sh\nexec "${process.execPath}" "${js}" "$@"\n`, { mode: 0o755 });
process.env.COVEN_BIN = covenBin;

const { saveConfig } = await import("@/lib/cave-config");
const { createProject } = await import("@/lib/cave-projects");
const { effectiveProjectAccess, loadProjectPermissions, listGrantProposals, GRANT_ACCEPT_UNDO_WINDOW_MS } = await import("@/lib/project-permissions");
const { POST } = await import("./route.ts");
await saveConfig({ familiars: { sage: { harness: "codex" } } });
const readProject = await createProject({ name: "research-fixture", root: readRoot });
const writeProject = await createProject({ name: "Writable", root: writeRoot });
const privateProject = await createProject({ name: "Private state", root: process.env.COVEN_CAVE_HOME });
// #6567: obtain Read through the real proposal routes, including undo and
// finalization, rather than seeding a direct grant that bypasses creation.
process.env.CAVE_SUPREME_FAMILIAR_ID = "supreme";
const { POST: propose } = await import("../../grant-proposals/route.ts");
const { PATCH: decide } = await import("../../grant-proposals/[id]/route.ts");
const { GET: proposals } = await import("../../grant-proposals/route.ts");
const request = (body) => new Request("http://localhost/api/grant-proposals", {
  method: "POST", headers: { "content-type": "application/json", host: "localhost" }, body: JSON.stringify(body),
});
const draft = async (extra = {}) => {
  const response = await propose(request({ proposedBy: "supreme", targetFamiliarId: "sage", projectId: readProject.id, ...extra }));
  return { status: response.status, body: await response.json() };
};
const decision = async (id, body) => {
  const response = await decide(request(body), { params: Promise.resolve({ id }) });
  return { status: response.status, body: await response.json() };
};
const read = await draft({ access: "read" });
assert.equal(read.status, 201);
assert.equal(read.body.proposal.access, "read", "explicit Read must survive proposal creation");
const count = (await listGrantProposals()).length;
const persistedBeforeInvalid = await readFile(process.env.CAVE_PROJECT_PERMISSIONS_PATH_OVERRIDE, "utf8");
for (const access of [null, "", "Read", "admin", false, 0, {}, []]) {
  assert.equal((await draft({ access })).status, 400, JSON.stringify(access));
}
assert.equal((await listGrantProposals()).length, count, "invalid input persists no proposal");
assert.equal(await readFile(process.env.CAVE_PROJECT_PERMISSIONS_PATH_OVERRIDE, "utf8"), persistedBeforeInvalid);
assert.equal((await draft({ targetFamiliarId: "supreme", access: "read" })).status, 403);
assert.equal((await draft({ claimedHumanApproval: true, access: "read" })).status, 403);
assert.equal((await draft({ proposedBy: "sage", access: "read" })).status, 403);
assert.equal((await draft({ projectId: privateProject.id, access: "write" })).status, 409);
assert.equal((await draft({ projectId: privateProject.id })).status, 409);
const privateRead = await draft({ projectId: privateProject.id, access: "read" });
assert.equal(privateRead.status, 201, "private state still permits Read proposals");
assert.equal((await decision(privateRead.body.proposal.id, { decision: "rejected" })).status, 200);
const legacy = await draft();
assert.equal(legacy.body.proposal.access, "write", "omitted request retains legacy Write default");
const write = await draft({ projectId: writeProject.id, access: "write" });
assert.equal(write.body.proposal.access, "write");
assert.equal((await decision(read.body.proposal.id, { decision: "accepted", familiarId: "supreme" })).status, 403);
// Existing records without access retain Write when accepted and finalized.
const stored = JSON.parse(await readFile(process.env.CAVE_PROJECT_PERMISSIONS_PATH_OVERRIDE, "utf8"));
stored.grantProposals.push({ id: "stored-legacy", proposedBy: "supreme", targetFamiliarId: "legacy-sage", projectId: writeProject.id, status: "pending", createdAt: new Date().toISOString() });
await writeFile(process.env.CAVE_PROJECT_PERMISSIONS_PATH_OVERRIDE, JSON.stringify(stored));
mock.timers.enable({ apis: ["Date"], now: Date.now() });
try {
  const accepted = await decision(read.body.proposal.id, { decision: "accepted" });
  assert.equal(accepted.body.proposal.status, "accepting");
  assert.equal((await loadProjectPermissions()).projectGrants.length, 0, "no grant during undo window");
  const undone = await decision(read.body.proposal.id, { decision: "undo" });
  assert.equal(undone.body.proposal.status, "pending");
  assert.equal(undone.body.proposal.access, "read");
  assert.equal((await loadProjectPermissions()).projectGrants.length, 0);
  const firstDeadline = Date.parse(accepted.body.proposal.finalizesAt);
  assert.ok(firstDeadline > Date.now(), "Undo occurred inside the first approval window");
  mock.timers.tick(firstDeadline - Date.now() + 1);

  const reloaded = await proposals();
  assert.equal(reloaded.status, 200);
  const pending = (await reloaded.json()).proposals.find((p) => p.id === read.body.proposal.id);
  assert.equal(pending?.status, "pending", "Undo survives the first finalization deadline");
  assert.equal(pending.access, "read");
  const permissions = await loadProjectPermissions();
  assert.equal(effectiveProjectAccess(permissions, "sage", readProject.id).level, null);

  const denied = await send({ projectRoot: readRoot, permissionMode: "read" });
  assert.equal(denied.status, 403, denied.body);
  assert.equal(JSON.parse(denied.body).code, "project_access_denied");
  await assert.rejects(access(log), { code: "ENOENT" });

  await decision(read.body.proposal.id, { decision: "accepted" });
  await decision(write.body.proposal.id, { decision: "accepted" });
  await decision("stored-legacy", { decision: "accepted" });
  mock.timers.tick(GRANT_ACCEPT_UNDO_WINDOW_MS + 1);
  const response = await proposals();
  const finalized = (await response.json()).proposals;
  assert.equal(finalized.find((p) => p.id === read.body.proposal.id).status, "accepted");
  const grants = (await loadProjectPermissions()).projectGrants;
  assert.equal(grants.find((g) => g.projectId === readProject.id).access, "read");
  assert.equal(grants.find((g) => g.projectId === writeProject.id).access, "write");
  assert.equal(grants.find((g) => g.familiarId === "legacy-sage").access, "write");
  assert.equal((await decision(read.body.proposal.id, { decision: "undo" })).status, 403);
  // Materialization is in-memory on reads; save it before restoring real time.
  assert.equal((await decision(legacy.body.proposal.id, { decision: "rejected" })).status, 200);
} finally {
  mock.timers.reset();
}

async function send(body) {
  const response = await POST(new Request("http://localhost/api/chat/send", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ familiarId: "sage", prompt: "Synthetic admission fixture", ...body }),
  }));
  return { status: response.status, body: await response.text() };
}
const calls = async () => {
  try { return (await readFile(log, "utf8")).trim().split("\n").filter(Boolean).map((line) => JSON.parse(line)); }
  catch { return []; }
};

// Build on the read-only project: refused with the code Chat answers with
// "Give write access" or "Use Explore", and nothing launches.
const refused = await send({ projectRoot: readRoot, permissionMode: "full" });
assert.equal(refused.status, 403, refused.body);
assert.equal(JSON.parse(refused.body).code, "project_write_access_required", refused.body);
await assert.rejects(access(log), "a Build turn on a read-only project must never launch the harness");

// A caller that omits permissionMode asks for Build too; it is refused the same way.
const implicit = await send({ projectRoot: readRoot });
assert.equal(implicit.status, 403, implicit.body);
assert.equal((await calls()).length, 0);

// Explore on the same project still runs, with Codex held read-only.
const explore = await send({ projectRoot: readRoot, permissionMode: "read" });
assert.equal(explore.status, 200, explore.body);
let launches = await calls();
assert.equal(launches.length, 1, explore.body);
assert.equal(launches[0].argv[launches[0].argv.indexOf("--permission") + 1], "read-only");

// Build on a writable project still launches, and Cave adds no wider sandbox:
// no --permission flag, so Codex keeps its own sandbox_mode (#3297, #6096).
const afterExplore = await send({ projectRoot: readRoot, permissionMode: "full" });
assert.equal(afterExplore.status, 403, afterExplore.body);
assert.equal((await calls()).length, 1, "Build adds zero launches after the Read grant takes effect");
const build = await send({ projectRoot: writeRoot, permissionMode: "full" });
assert.equal(build.status, 200, build.body);
launches = await calls();
assert.equal(launches.length, 2, build.body);
assert.ok(!launches[1].argv.includes("--permission"), JSON.stringify(launches[1].argv));
assert.ok(!launches[1].argv.some((arg) => /danger-full-access/.test(arg)), JSON.stringify(launches[1].argv));

console.log(`#6567 recording fixture: ${home}`);
console.log(JSON.stringify(launches.map(({ cwd, argv }) => ({ cwd, argv: argv.slice(0, argv.indexOf("--")) }))));
console.log("#6567: Read/Write creation, invalid no-persist, omitted request/stored legacy, approval guards, undo, finalization: ok");
console.log("#6567: Explore launches=1; Read Build additional launches=0; Write Build total launches=2");
console.log("route-read-project-admission.integration.test.ts: ok");
