// @ts-nocheck
// The same handoff is never delivered twice (#6630). Before this, only the
// sending device remembered a delivery, and it only warned: a second device, a
// cleared browser or two sends at once each started another chat and another
// run. This drives the real send route with a recording `coven` on PATH.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

const home = await mkdtemp(path.join(tmpdir(), "cave-route-handoff-"));
const bin = path.join(home, "bin");
const root = path.join(home, "project");
const otherRoot = path.join(home, "other-project");
const readRoot = path.join(home, "read-project");
const log = path.join(home, "calls.jsonl");
for (const dir of [bin, root, otherRoot, readRoot]) await mkdir(dir, { recursive: true });
Object.assign(process.env, {
  HOME: home, COVEN_HOME: path.join(home, "coven"), COVEN_CAVE_HOME: path.join(home, "cave"),
  CAVE_PROJECT_PERMISSIONS_PATH_OVERRIDE: path.join(home, "permissions.json"),
  // The shared lock identifies its owner with the system's own process tools.
  PATH: [bin, path.dirname(process.execPath), ...(process.platform === "win32"
    ? [path.join(process.env.SystemRoot ?? "C:\\Windows", "System32"), path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "WindowsPowerShell", "v1.0")]
    : ["/usr/bin", "/bin"])].join(path.delimiter),
  SHELL: path.join(home, "no-shell"),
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
fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify({argv:args})+'\\n');
const session = require('node:crypto').randomUUID();
console.log(JSON.stringify({type:'system',subtype:'init',session_id:session}));
console.log(JSON.stringify({type:'assistant',message:{content:[{type:'text',text:'Picking it up'}]},session_id:session}));
console.log(JSON.stringify({type:'result',subtype:'success',is_error:false,session_id:session}));
`;
const js = path.join(bin, "coven-fixture.cjs");
await writeFile(js, script);
const covenBin = path.join(bin, process.platform === "win32" ? "coven.cmd" : "coven");
await writeFile(covenBin, process.platform === "win32" ? `@"${process.execPath}" "${js}" %*\r\n` : `#!/bin/sh\nexec "${process.execPath}" "${js}" "$@"\n`, { mode: 0o755 });
process.env.COVEN_BIN = covenBin;

const { saveConfig } = await import("@/lib/cave-config");
const { createProject } = await import("@/lib/cave-projects");
const { grantProjectToFamiliar } = await import("@/lib/project-permissions");
const { loadConversation } = await import("@/lib/cave-conversations");
const { POST } = await import("./route.ts");
const { GET: deliveries } = await import("../handoffs/route.ts");
const { DELETE: removeChat } = await import("../conversation/[id]/route.ts");
await saveConfig({ familiars: { sage: { harness: "codex" }, echo: { harness: "codex" } } });
const grant = async (familiarId, name, projectRoot, access) => {
  const project = await createProject({ name, root: projectRoot });
  await grantProjectToFamiliar({ familiarId, projectId: project.id, source: "human", access });
  return project;
};
const project = await grant("sage", "Main", root, "write");
await grantProjectToFamiliar({ familiarId: "echo", projectId: project.id, source: "human", access: "write" });
await grant("sage", "Other", otherRoot, "write");
const readProject = await grant("sage", "Read only", readRoot, "read");

const BRIEF = "You're receiving a handoff.\n\n````handoff title=\"Auth\"\n# Auth\n\n## Next action\nRun the tests.\n````";
let sends = 0;
async function send(body) {
  const response = await POST(new Request("http://localhost/api/chat/send", {
    method: "POST", headers: { "content-type": "application/json", host: "localhost" },
    body: JSON.stringify({
      familiarId: "sage", prompt: BRIEF, projectRoot: root, permissionMode: "full",
      runId: `run-handoff-${++sends}`, ...body,
    }),
  }));
  const text = await response.text();
  const events = response.status === 200
    ? text.split("\n").filter((line) => line.startsWith("data:")).map((line) => JSON.parse(line.slice(5)))
    : [];
  return {
    status: response.status, text,
    json: response.status === 200 ? null : JSON.parse(text),
    sessionId: events.find((event) => event.kind === "session")?.sessionId ?? null,
  };
}
const launches = async () => {
  try { return (await readFile(log, "utf8")).trim().split("\n").filter(Boolean).length; }
  catch { return 0; }
};
const listed = async (digest) => {
  const response = await deliveries(new Request(`http://localhost/api/chat/handoffs?digest=${digest}`, { headers: { host: "localhost" } }));
  return { status: response.status, body: await response.json() };
};

// The first send starts one chat with the reviewed words, exactly.
assert.deepEqual((await listed("d1")).body, { ok: true, deliveries: [] });
const first = await send({ handoffDigest: "d1" });
assert.equal(first.status, 200, first.text);
assert.ok(first.sessionId, first.text);
assert.equal(await launches(), 1);
const original = await loadConversation(first.sessionId);
assert.equal(original.turns.find((turn) => turn.role === "user").text, BRIEF);

// Sending it again gives back the original chat. Nothing runs, nothing is added.
const again = await send({ handoffDigest: "d1" });
assert.equal(again.status, 409, again.text);
assert.equal(again.json.code, "handoff_already_delivered");
assert.equal(again.json.sessionId, first.sessionId);
assert.ok(!Number.isNaN(Date.parse(again.json.sentAt)));
assert.equal(await launches(), 1, "a repeated handoff must not run");
assert.equal((await loadConversation(first.sessionId)).turns.length, original.turns.length);

// Any device can ask where a handoff went.
const known = await listed("d1");
assert.equal(known.status, 200);
assert.deepEqual(known.body.deliveries, [
  { familiarId: "sage", projectRoot: root, sessionId: first.sessionId, sentAt: again.json.sentAt },
]);

// Two devices sending at the same moment: one chat, and both are told which.
const pair = await Promise.all([send({ handoffDigest: "d2" }), send({ handoffDigest: "d2" })]);
assert.deepEqual(pair.map((entry) => entry.status).sort(), [200, 409], pair.map((entry) => entry.text).join("\n"));
assert.equal(pair.find((entry) => entry.status === 409).json.sessionId, pair.find((entry) => entry.status === 200).sessionId);
assert.equal(await launches(), 2);

// Another familiar, or another project, is a different delivery.
assert.equal((await send({ handoffDigest: "d1", familiarId: "echo" })).status, 200);
assert.equal((await send({ handoffDigest: "d1", projectRoot: otherRoot })).status, 200);
assert.equal(await launches(), 4);

// A send that was refused before it started delivered nothing, so it is free
// to be sent once the reason is fixed.
const refused = await send({ handoffDigest: "d3", projectRoot: readRoot });
assert.equal(refused.status, 403, refused.text);
assert.deepEqual((await listed("d3")).body.deliveries, []);
await grantProjectToFamiliar({ familiarId: "sage", projectId: readProject.id, source: "human", access: "write" });
assert.equal((await send({ handoffDigest: "d3", projectRoot: readRoot })).status, 200);
assert.equal(await launches(), 5);

// Deleting the receiving chat doesn't make the handoff deliverable again.
const removed = await removeChat(
  new Request(`http://localhost/api/chat/conversation/${first.sessionId}`, { method: "DELETE", headers: { host: "localhost" } }),
  { params: Promise.resolve({ id: first.sessionId }) },
);
assert.equal(removed.status, 200);
const afterDelete = await send({ handoffDigest: "d1" });
assert.equal(afterDelete.status, 409, afterDelete.text);
assert.equal(afterDelete.json.code, "handoff_already_delivered");
assert.equal(afterDelete.json.sessionId, null);
assert.match(afterDelete.json.error, /deleted/);
assert.equal(await launches(), 5);

// The marker is checked, and only ever starts a new chat.
for (const handoffDigest of ["", "../x", "UPPER", 7, "a".repeat(33)]) {
  assert.equal((await send({ handoffDigest })).status, 400, JSON.stringify(handoffDigest));
}
assert.equal((await send({ handoffDigest: "d9", sessionId: "some-chat" })).status, 400);
assert.equal((await listed("../x")).status, 400);
assert.equal(await launches(), 5);

// Ordinary messages with the same words are still separate chats.
assert.equal((await send({})).status, 200);
assert.equal((await send({})).status, 200);
assert.equal(await launches(), 7);

console.log("route-handoff-deliver-once.integration.test.ts: ok");
