import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import { readChatSseEvents as readSse } from "../../../../lib/testing/chat-sse-response.ts";

// #7104: writing in an archived chat makes it active again, so its reply does
// not arrive somewhere nobody is looking. Drives the real route against
// stand-in CLIs: a test must never start an installed one.
const home = await mkdtemp(path.join(homedir(), "cave-archived-send-"));
const bin = path.join(home, "bin");
const workspace = path.join(home, "workspace");
await mkdir(bin, { recursive: true });
await mkdir(workspace, { recursive: true });
await writeFile(path.join(home, "familiars.toml"), '[[familiar]]\nid = "sage"\n\n[[familiar]]\nid = "claw"\nopenclaw_agent = "claw"\n');
process.env.COVEN_HOME = home;
process.env.COVEN_CAVE_HOME = path.join(home, "cave");
process.env.COVEN_SOCKET = path.join(home, "none.sock");

async function shim(name: string, source: string) {
  const file = path.join(bin, name);
  await writeFile(file, `#!/usr/bin/env node\n${source}`, { mode: 0o755 });
  return file;
}
process.env.COVEN_BIN = await shim("coven", `
const args = process.argv.slice(2);
if (args[0] === "adapter") { console.log(${JSON.stringify(JSON.stringify(["claude", "openclaw"].map((id) => ({ id, executable: id, available: true }))))}); process.exit(0); }
if (args.includes("--help")) { console.log("--model --permission --add-dir --write-scope <FILE> --retain-final-reply --output-format stream-json"); process.exit(0); }
if (args[0] === "run") {
  for (const event of [
    { type: "system", subtype: "init", session_id: "native-session" },
    { type: "assistant", message: { content: [{ type: "text", text: "All done." }] }, session_id: "native-session" },
    { type: "result", subtype: "success", is_error: false, session_id: "native-session" },
  ]) console.log(JSON.stringify(event));
}
process.exit(0);
`);
process.env.OPENCLAW_BIN = await shim("openclaw", `
if (process.argv[2] !== "agent") process.exit(1);
console.log(JSON.stringify({ result: { payloads: [{ text: "All done." }] } }));
`);
const refused = await shim("refused", 'console.error("no real CLI in tests"); process.exit(97);');
await shim("claude", 'if (process.argv[2] !== "--version") process.exit(97); console.log("2.1.300 (Claude Code)");');
for (const name of ["CODEX_BIN", "COVEN_CODEX_BIN", "GROK_BIN", "HERMES_BIN", "AGY_BIN"]) process.env[name] = refused;
process.env.PATH = [bin, path.dirname(process.execPath)].join(path.delimiter);

after(() => rm(home, { recursive: true, force: true, maxRetries: 5 }));

const { archiveSessionLocal, loadState, saveConfig } = await import("@/lib/cave-config");
const { loadConversation, saveConversation } = await import("@/lib/cave-conversations");
const { createProject } = await import("@/lib/cave-projects");
const { grantProjectToFamiliar } = await import("@/lib/project-permissions");
const { POST, postChatForGeneration } = await import("./route.ts");

const HARNESS: Record<string, string> = { sage: "claude", claw: "openclaw" };
await saveConfig({ familiars: Object.fromEntries(Object.entries(HARNESS).map(([id, harness]) => [id, { harness, model: "" }])) });
const project = await createProject({ name: "Archived send", root: workspace });
for (const familiarId of Object.keys(HARNESS)) {
  await grantProjectToFamiliar({ familiarId, projectId: project.id, source: "human", access: "write" });
}

async function archivedChat(familiarId: string, sessionId: string, extra = {}) {
  const now = new Date().toISOString();
  await saveConversation({
    sessionId, familiarId, harness: HARNESS[familiarId], model: "", runtime: `local:${workspace}`,
    createdAt: now, updatedAt: now, activeLeafId: "a1", ...extra,
    turns: [
      { id: "u1", role: "user", text: "Fix the login page", createdAt: now, parentId: null },
      { id: "a1", role: "assistant", text: "Done.", createdAt: now, parentId: "u1" },
    ],
  });
  await archiveSessionLocal(sessionId);
}
const request = (body: { familiarId: string; sessionId: string }) => new Request("http://localhost/api/chat/send", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ projectRoot: workspace, prompt: "One more thing", ...body }),
});
const isArchived = async (id: string) => Boolean((await loadState()).sessionArchived[id]);

for (const familiarId of Object.keys(HARNESS)) {
  test(`${HARNESS[familiarId]}: a message brings an archived chat back before the reply ends`, async () => {
    const sessionId = `back-${familiarId}`;
    await archivedChat(familiarId, sessionId);
    const response = await POST(request({ familiarId, sessionId }));
    assert.equal(response.status, 200);
    assert.equal(await isArchived(sessionId), false);
    await readSse(response);
    assert.equal((await loadConversation(sessionId))?.turns.at(-1)?.text, "All done.");
    assert.equal(await isArchived(sessionId), false);
  });
}

test("archiving the chat while its reply is being written still sticks", async () => {
  await archivedChat("sage", "archived-again");
  const response = await POST(request({ familiarId: "sage", sessionId: "archived-again" }));
  await archiveSessionLocal("archived-again");
  await readSse(response);
  assert.equal(await isArchived("archived-again"), true);
});

test("a message Cave turns down leaves the chat archived", async () => {
  await archivedChat("sage", "turned-down");
  const response = await POST(request({ familiarId: "claw", sessionId: "turned-down" }));
  assert.equal(response.status, 404);
  assert.equal(await isArchived("turned-down"), true);
});

test("Cave's own hidden runs stay archived", async () => {
  await archivedChat("sage", "hidden-run", { origin: "enhance" });
  await readSse(await postChatForGeneration(request({ familiarId: "sage", sessionId: "hidden-run" }), "enhance"));
  assert.equal(await isArchived("hidden-run"), true);
});
