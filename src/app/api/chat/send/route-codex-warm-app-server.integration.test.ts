// @ts-nocheck
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

const home = await mkdtemp(path.join(tmpdir(), "cave-route-codex-appserver-"));
const bin = path.join(home, "bin");
const primary = path.join(home, "project");
const log = path.join(home, "codex-launches.jsonl");
const crashMarker = path.join(home, "crash-appserver");
const alwaysCrashMarker = path.join(home, "always-crash-appserver");
for (const dir of [bin, primary]) await mkdir(dir, { recursive: true });
Object.assign(process.env, {
  HOME: home,
  COVEN_HOME: path.join(home, "coven"),
  COVEN_CAVE_HOME: path.join(home, "cave"),
  PATH: `${bin}${path.delimiter}${path.dirname(process.execPath)}`,
  SHELL: path.join(home, "no-shell"),
});
if (process.platform === "win32") {
  process.env.USERPROFILE = home;
  delete process.env.Path;
}
delete process.env.COVEN_SOCKET;
delete process.env.COVEN_CAVE_WARM_WORKERS;
delete process.env.COVEN_CAVE_CODEX_APP_SERVER;

const codexScript = `const fs = require("node:fs");
const readline = require("node:readline");
const args = process.argv.slice(2);
if (args.includes("--version")) { console.log("codex-cli 0.145.0"); process.exit(0); }
if (args[0] === "app-server" && args.includes("--help")) {
  console.log("Usage: codex app-server [OPTIONS]\\n  --stdio  Use stdio as the transport\\n");
  process.exit(0);
}
if (args[0] === "exec" && args[1] === "resume" && args.includes("--help")) {
  console.log("--json\\n--model\\n-c, --config\\n--skip-git-repo-check");
  process.exit(0);
}
if (args[0] === "exec" && args.includes("--help")) {
  console.log("--json\\nresume\\n--model\\n--sandbox\\n--add-dir\\n-c, --config\\n--skip-git-repo-check\\n--color");
  process.exit(0);
}
fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify({ pid: process.pid, argv: args }) + "\\n");

if (args.includes("app-server")) {
  if (fs.existsSync(${JSON.stringify(alwaysCrashMarker)})) {
    process.exit(1);
  }
  if (fs.existsSync(${JSON.stringify(crashMarker)})) {
    fs.unlinkSync(${JSON.stringify(crashMarker)});
    process.exit(1);
  }
  const rl = readline.createInterface({ input: process.stdin });
  let initCount = 0;
  let turn = 0;
  let threadId = null;
  const send = (obj) => process.stdout.write(JSON.stringify(obj) + "\\n");
  rl.on("line", (line) => {
    if (!line.trim()) return;
    const msg = JSON.parse(line);
    if (msg.method === "initialize") {
      initCount += 1;
      send({ id: msg.id, result: { userAgent: "mock-codex-app-server" } });
      return;
    }
    if (msg.method === "initialized") return;
    if (msg.method === "thread/start" || msg.method === "thread/resume") {
      threadId = msg.params?.threadId || ("019d0000-0000-7000-8000-" + String(process.pid).padStart(12, "0"));
      send({ id: msg.id, result: { thread: { id: threadId } } });
      return;
    }
    if (msg.method === "turn/start") {
      if (fs.existsSync(${JSON.stringify(alwaysCrashMarker)})) {
        process.exit(1);
      }
      if (fs.existsSync(${JSON.stringify(crashMarker)})) {
        fs.unlinkSync(${JSON.stringify(crashMarker)});
        process.exit(1);
      }
      turn += 1;
      const sandbox = msg.params?.sandboxPolicy?.type ?? "unknown";
      send({ id: msg.id, result: { turn: { id: "t-" + turn } } });
      send({ method: "item/agentMessage/delta", params: { itemId: "m-" + turn, delta: "appserver-pid=" + process.pid + ":" } });
      send({ method: "item/agentMessage/delta", params: { itemId: "m-" + turn, delta: "init=" + initCount + ":turn=" + turn + ":sandbox=" + sandbox } });
      send({ method: "turn/completed", params: { threadId, turn: { id: "t-" + turn, status: "completed", durationMs: 3 } } });
    }
  });
  rl.on("close", () => process.exit(0));
  return;
}

// Fallback codex exec --json path
const tid = "019d0000-0000-7000-8000-fallbackexec";
console.log(JSON.stringify({ type: "thread.started", thread_id: tid }));
console.log(JSON.stringify({ type: "item.completed", item: { id: "item_1", type: "agent_message", text: "exec-fallback-pid=" + process.pid } }));
console.log(JSON.stringify({ type: "turn.completed", usage: { input_tokens: 5, output_tokens: 2 } }));
process.exit(0);
`;

const covenScript = `const args = process.argv.slice(2);
if (args.includes("--help")) { console.log("--model --permission --add-dir --stream-json"); process.exit(0); }
if (args[0] === "adapter") { console.log("[]"); process.exit(0); }
process.exit(0);
`;

const codexJs = path.join(bin, "codex-fixture.cjs");
const covenJs = path.join(bin, "coven-fixture.cjs");
await writeFile(codexJs, codexScript);
await writeFile(covenJs, covenScript);
for (const [name, js] of [["codex", codexJs], ["coven", covenJs]]) {
  const file = path.join(bin, process.platform === "win32" ? `${name}.cmd` : name);
  await writeFile(
    file,
    process.platform === "win32"
      ? `@"${process.execPath}" "${js}" %*\r\n`
      : `#!/bin/sh\nexec "${process.execPath}" "${js}" "$@"\n`,
    { mode: 0o755 },
  );
  if (name === "coven") process.env.COVEN_BIN = file;
  if (name === "codex") process.env.CODEX_BIN = file;
}

const { saveConfig } = await import("@/lib/cave-config");
const { createProject } = await import("@/lib/cave-projects");
const { grantProjectToFamiliar } = await import("@/lib/project-permissions");
const { drainWarmCodexWorkers, getSharedCodexAppServerPool } = await import("@/lib/server/codex-app-server-pool");
const { POST } = await import("./route.ts");

await saveConfig({ familiars: { cody: { harness: "codex" } } });
const project = await createProject({ name: "Codex Warm Project", root: primary });
await grantProjectToFamiliar({ familiarId: "cody", projectId: project.id, source: "human", access: "write" });

const send = async (extra = {}) => {
  const response = await POST(
    new Request("http://localhost/api/chat/send", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        familiarId: "cody",
        prompt: "hello codex",
        projectRoot: primary,
        permissionMode: "full",
        ...extra,
      }),
    }),
  );
  const body = await response.text();
  const events = body.split("\n").filter((line) => line.startsWith("data: ")).map((line) => JSON.parse(line.slice(6)));
  const text = events.filter((e) => e.kind === "assistant_chunk").map((e) => e.text).join("");
  return { status: response.status, body, events, text, done: events.findLast((e) => e.kind === "done") };
};
const launches = async () => (await readFile(log, "utf8")).trim().split("\n").map((line) => JSON.parse(line));

try {
  // Turn 1: spawns 1 codex app-server --stdio worker, streams deltas, parks it.
  const turn1 = await send({ prompt: "turn 1" });
  assert.equal(turn1.status, 200, turn1.body);
  assert.ok(turn1.done && !turn1.done.isError, turn1.body);
  let all = await launches();
  assert.equal(all.length, 1, "Turn 1 spawns one codex app-server worker");
  assert.ok(all[0].argv.includes("app-server") && all[0].argv.includes("--stdio"));
  const pid1 = all[0].pid;
  assert.ok(turn1.text.includes(`appserver-pid=${pid1}:init=1:turn=1:sandbox=workspaceWrite`), `unexpected turn1 text: ${turn1.text}`);
  assert.equal(getSharedCodexAppServerPool().stats().idle, 1);

  // Turn 2: same conversation + same policy -> ZERO new spawns, same PID, init=1, turn=2!
  const turn2 = await send({ sessionId: turn1.done.sessionId, prompt: "turn 2" });
  assert.equal(turn2.status, 200, turn2.body);
  assert.ok(turn2.done && !turn2.done.isError, turn2.body);
  all = await launches();
  assert.equal(all.length, 1, "Turn 2 must reuse parked app-server with 0 new spawns");
  assert.ok(turn2.text.includes(`appserver-pid=${pid1}:init=1:turn=2:sandbox=workspaceWrite`), `expected warm reuse, got: ${turn2.text}`);

  // Turn 3: permission change (full -> read) MUST evict PID 1 and spawn PID 2 with readOnly sandbox!
  const turn3 = await send({ sessionId: turn1.done.sessionId, prompt: "turn 3", permissionMode: "read" });
  assert.equal(turn3.status, 200, turn3.body);
  assert.ok(turn3.done && !turn3.done.isError, turn3.body);
  all = await launches();
  assert.equal(all.length, 2, "permission change must spawn a fresh read-only app-server");
  const pid2 = all[1].pid;
  assert.notEqual(pid2, pid1);
  assert.ok(turn3.text.includes(`appserver-pid=${pid2}:init=1:turn=1:sandbox=readOnly`), `unexpected turn3 text: ${turn3.text}`);

  // Turn 4: dead parked app-server transparently respawns a fresh app-server and succeeds.
  await writeFile(crashMarker, "1");
  const turn4 = await send({ sessionId: turn1.done.sessionId, prompt: "turn 4", permissionMode: "read" });
  assert.equal(turn4.status, 200, turn4.body);
  assert.ok(turn4.done && !turn4.done.isError, turn4.body);
  all = await launches();
  assert.equal(all.length, 3, "dead parked app-server transparently respawns and succeeds");
  assert.ok(turn4.text.includes(`appserver-pid=${all[2].pid}:init=1:turn=1:sandbox=readOnly`), `unexpected turn4 text: ${turn4.text}`);

  // Turn 5: when app-server fails before emitting any output, transparently falls back to `codex exec --json`.
  await writeFile(alwaysCrashMarker, "1");
  const turn5 = await send({ sessionId: turn1.done.sessionId, prompt: "turn 5", permissionMode: "read" });
  assert.equal(turn5.status, 200, turn5.body);
  assert.ok(turn5.done && !turn5.done.isError, turn5.body);
  all = await launches();
  const lastLaunch = all.at(-1);
  assert.ok(lastLaunch.argv.includes("exec") && lastLaunch.argv.includes("--json"), `expected codex exec --json fallback, got: ${JSON.stringify(lastLaunch.argv)}`);
  assert.ok(turn5.text.includes(`exec-fallback-pid=${lastLaunch.pid}`), `unexpected turn5 fallback text: ${turn5.text}`);
} finally {
  await drainWarmCodexWorkers(2_000);
  assert.equal(getSharedCodexAppServerPool().stats().total, 0);
  await rm(home, { recursive: true, force: true });
}

console.log("route-codex-warm-app-server.integration.test.ts: ok");
