import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import { readChatSseEvents as readSse } from "../../../../lib/testing/chat-sse-response.ts";
import { COMPATIBILITY_ADAPTERS } from "../../../../lib/harness-adapters.ts";
import type { ChatTurn } from "../../../../lib/cave-conversations-types.ts";

// #7104: a chat's automatic name is refreshed on every fourth reply, whichever
// harness wrote it, and a name a person chose never is.
//
// Three layers, because a chat harness may launch its own CLI and a test must
// never start a real one: every harness's saved chat goes through the real
// refresh; the real route is driven end to end where a stand-in replaces the
// only binary involved (Claude through Coven, and OpenClaw); and the source
// shows that every place a finished reply is saved runs the same refresh.
const home = await mkdtemp(path.join(homedir(), "cave-title-refresh-"));
const bin = path.join(home, "bin");
const workspace = path.join(home, "workspace");
await mkdir(bin, { recursive: true });
await mkdir(workspace, { recursive: true });

const HARNESSES = COMPATIBILITY_ADAPTERS.filter((adapter) => adapter.chatSupported).map((adapter) => adapter.id);

await writeFile(
  path.join(home, "familiars.toml"),
  HARNESSES.map((id) => `[[familiar]]\nid = "f-${id}"\n${id === "openclaw" ? `openclaw_agent = "f-${id}"\n` : ""}`).join("\n"),
);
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
if (args[0] === "adapter") { console.log(${JSON.stringify(JSON.stringify(HARNESSES.map((id) => ({ id, executable: id, available: true }))))}); process.exit(0); }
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

// Nothing here may reach an installed CLI, even if routing changes.
const refused = await shim("refused", 'console.error("no real CLI in tests"); process.exit(97);');
await shim("claude", 'if (process.argv[2] !== "--version") process.exit(97); console.log("2.1.300 (Claude Code)");');
for (const name of ["CODEX_BIN", "COVEN_CODEX_BIN", "GROK_BIN", "HERMES_BIN", "AGY_BIN"]) process.env[name] = refused;
process.env.PATH = [bin, path.dirname(process.execPath)].join(path.delimiter);
const ROUTED = ["claude", "openclaw"];

after(() => rm(home, { recursive: true, force: true, maxRetries: 5 }));

const { loadState, saveConfig, setSessionTitle, setSessionTitleAuto } = await import("@/lib/cave-config");
const { loadConversation, saveConversation } = await import("@/lib/cave-conversations");
const { createProject } = await import("@/lib/cave-projects");
const { grantProjectToFamiliar } = await import("@/lib/project-permissions");
const { POST } = await import("./route.ts");

await saveConfig({ familiars: Object.fromEntries(HARNESSES.map((id) => [`f-${id}`, { harness: id, model: "" }])) });
const project = await createProject({ name: "Title refresh", root: workspace });

async function fourthReply(harness: string, sessionId: string, prompt: string) {
  const familiarId = `f-${harness}`;
  const now = new Date().toISOString();
  const turns = Array.from({ length: 6 }, (_, index): ChatTurn => ({
    id: `${sessionId}-${index}`,
    role: index % 2 ? "assistant" : "user",
    text: index % 2 ? "Done." : "Fix the login page",
    createdAt: now,
    parentId: index ? `${sessionId}-${index - 1}` : null,
  }));
  await saveConversation({
    sessionId, familiarId, harness, model: "", runtime: `local:${workspace}`,
    createdAt: now, updatedAt: now, turns, activeLeafId: turns[turns.length - 1].id,
  });
  return async () => {
    const events = await readSse(await POST(new Request("http://localhost/api/chat/send", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ familiarId, sessionId, projectRoot: workspace, prompt }),
    })));
    const saved = await loadConversation(sessionId);
    assert.ok(saved);
    const replies = saved.turns.filter((turn) => turn.role === "assistant" && !turn.isError);
    assert.equal(replies.length, 4, `${harness} saved its fourth reply: ${JSON.stringify(events.filter((e) => e.kind === "error" || e.kind === "done")).slice(0, 600)}`);
  };
}

const { maybeAutoRenameFromContext } = await import("./chat-send-helpers.ts");
const NEW_TOPIC = "Now write release notes for the desktop update";

for (const harness of HARNESSES) {
  async function savedFourthReply(id: string) {
    await fourthReply(harness, id, NEW_TOPIC);
    const conversation = await loadConversation(id);
    assert.ok(conversation?.createdAt);
    const { activeLeafId: leaf, createdAt } = conversation;
    conversation.turns.push(
      { id: `${id}-u4`, role: "user", text: NEW_TOPIC, createdAt, parentId: leaf },
      { id: `${id}-a4`, role: "assistant", text: "All done.", createdAt, parentId: `${id}-u4` },
    );
    conversation.activeLeafId = `${id}-a4`;
    await saveConversation(conversation);
  }

  test(`${harness}: the fourth reply refreshes an automatic name and leaves a chosen one`, async () => {
    const auto = `saved-auto-${harness}`;
    await savedFourthReply(auto);
    await setSessionTitleAuto(auto, "Fix login page");
    await maybeAutoRenameFromContext(auto, "Fix the login page");
    assert.equal((await loadState()).sessionTitles[auto], "Write desktop update notes");

    const manual = `saved-manual-${harness}`;
    await savedFourthReply(manual);
    await setSessionTitle(manual, "Fix login page");
    await maybeAutoRenameFromContext(manual, "Fix the login page");
    const state = await loadState();
    assert.equal(state.sessionTitles[manual], "Fix login page");
    assert.equal(state.sessionTitleManual[manual], true);
  });
}

for (const harness of ROUTED) {
  await grantProjectToFamiliar({ familiarId: `f-${harness}`, projectId: project.id, source: "human", access: "write" });

  test(`${harness}, through the route: the fourth reply refreshes the name`, async () => {
    const auto = `sent-auto-${harness}`;
    const send = await fourthReply(harness, auto, NEW_TOPIC);
    await setSessionTitleAuto(auto, "Fix login page");
    await send();
    assert.equal((await loadState()).sessionTitles[auto], "Write desktop update notes");
  });

  test(`${harness}, through the route: a name a person chose stays`, async () => {
    const manual = `sent-manual-${harness}`;
    const send = await fourthReply(harness, manual, NEW_TOPIC);
    await setSessionTitle(manual, "Fix login page");
    await send();
    assert.equal((await loadState()).sessionTitles[manual], "Fix login page");
  });
}

test("every place a finished reply is saved runs the refresh, whatever the harness", async () => {
  let saves = 0;
  for (const file of ["route.ts", "chat-send-post-turn.ts", "openclaw-chat-response.ts"]) {
    const source = await readFile(new URL(`./${file}`, import.meta.url), "utf8");
    const sites = source.split("await saveConversation(conv);").slice(1);
    saves += sites.length;
    for (const site of sites) {
      const settled = site.slice(0, site.indexOf("} catch {"));
      const refresh = settled.match(/if \(([^)]*)\) (?:\{\s*)?await maybeAutoRenameFromContext\(/);
      assert.ok(refresh, `${file}: a saved reply is not followed by the refresh`);
      assert.match(refresh[1], /^!(?:result\.is_error && !cancelledByUser|isError)$/, "only an error or a stop skips it");
    }
  }
  assert.equal(saves, 3, "one for every harness but OpenClaw, and OpenClaw's two");
});
