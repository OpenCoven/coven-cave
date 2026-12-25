// @ts-nocheck
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

const home = await mkdtemp(path.join(tmpdir(), "cave-route-warm-worker-"));
const bin = path.join(home, "bin");
const primary = path.join(home, "project");
const log = path.join(home, "launches.jsonl");
const crashMarker = path.join(home, "crash-next-turn");
for (const dir of [bin, primary, path.join(home, ".claude/skills")]) await mkdir(dir, { recursive: true });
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

const fixtureScript = `const fs = require("node:fs");
const readline = require("node:readline");
const args = process.argv.slice(2);
if (args.includes("--version")) { console.log("2.1.318 (Claude Code)"); process.exit(0); }
if (args.includes("--help")) {
  console.log("--model --permission --add-dir --write-scope <FILE> --stream-json --stream-json-input --output-format stream-json");
  process.exit(0);
}
if (args[0] === "adapter") { console.log("[]"); process.exit(0); }
if (args[0] !== "run") process.exit(0);

fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify({ pid: process.pid, argv: args }) + "\\n");
const sessionId = "64c936fa-736e-4218-b279-e72dd318b2da";
console.log(JSON.stringify({ type: "system", subtype: "init", session_id: sessionId }));

if (!args.includes("--stream-json-input")) {
  console.log(JSON.stringify({ type: "assistant", session_id: sessionId, message: { content: [{ type: "text", text: "cold-oneshot:" + process.pid }] } }));
  console.log(JSON.stringify({ type: "result", subtype: "success", session_id: sessionId, is_error: false, duration_ms: 2 }));
  process.exit(0);
}

let turn = 0;
const rl = readline.createInterface({ input: process.stdin });
rl.on("line", (line) => {
  if (fs.existsSync(${JSON.stringify(crashMarker)})) {
    fs.unlinkSync(${JSON.stringify(crashMarker)});
    process.exit(1);
  }
  turn += 1;
  console.log(JSON.stringify({
    type: "assistant",
    session_id: sessionId,
    message: { content: [{ type: "text", text: "warm-pid=" + process.pid + ":turn=" + turn }] },
  }));
  console.log(JSON.stringify({
    type: "result",
    subtype: "success",
    session_id: sessionId,
    is_error: false,
    duration_ms: 2,
  }));
});
rl.on("close", () => process.exit(0));
`;

const js = path.join(bin, "coven-warm-fixture.cjs");
await writeFile(js, fixtureScript);
for (const name of ["coven", "claude"]) {
  const file = path.join(bin, process.platform === "win32" ? `${name}.cmd` : name);
  await writeFile(
    file,
    process.platform === "win32"
      ? `@"${process.execPath}" "${js}" %*\r\n`
      : `#!/bin/sh\nexec "${process.execPath}" "${js}" "$@"\n`,
    { mode: 0o755 },
  );
  if (name === "coven") process.env.COVEN_BIN = file;
}

const { saveConfig } = await import("@/lib/cave-config");
const { createProject } = await import("@/lib/cave-projects");
const { grantProjectToFamiliar } = await import("@/lib/project-permissions");
const { drainWarmHarnessWorkers, getSharedHarnessWorkerPool } = await import("@/lib/server/harness-worker-pool");
const { POST } = await import("./route.ts");

await saveConfig({ familiars: { sage: { harness: "claude" } } });
const project = await createProject({ name: "Warm Worker Project", root: primary });
await grantProjectToFamiliar({ familiarId: "sage", projectId: project.id, source: "human", access: "write" });

const send = async (extra = {}) => {
  const response = await POST(
    new Request("http://localhost/api/chat/send", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        familiarId: "sage",
        prompt: "hello",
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
  // Turn 1: cold spawn with --stream-json-input, parks worker after result.
  const turn1 = await send({ prompt: "turn 1" });
  assert.equal(turn1.status, 200, turn1.body);
  assert.equal(turn1.done?.isError, false, turn1.body);
  let allLaunches = await launches();
  assert.equal(allLaunches.length, 1, "Turn 1 spawns one warm-capable worker");
  assert.ok(allLaunches[0].argv.includes("--stream-json-input"), "Turn 1 passes --stream-json-input");
  const pid1 = allLaunches[0].pid;
  assert.ok(turn1.text.includes(`warm-pid=${pid1}:turn=1`), `unexpected turn1 text: ${turn1.text}`);
  assert.equal(getSharedHarnessWorkerPool().stats().idle, 1, "worker is parked idle after Turn 1");

  // Turn 2: same conversation + same policy -> ZERO new spawns, exact same PID!
  const turn2 = await send({ sessionId: turn1.done.sessionId, prompt: "turn 2" });
  assert.equal(turn2.status, 200, turn2.body);
  assert.equal(turn2.done?.isError, false, turn2.body);
  allLaunches = await launches();
  assert.equal(allLaunches.length, 1, "Turn 2 must reuse parked worker with 0 new spawns");
  assert.ok(turn2.text.includes(`warm-pid=${pid1}:turn=2`), `expected warm reuse of PID ${pid1}, got: ${turn2.text}`);

  // Turn 3: policy change (full -> read) MUST evict PID 1 and spawn a fresh read-only worker!
  const turn3 = await send({ sessionId: turn1.done.sessionId, prompt: "turn 3", permissionMode: "read" });
  assert.equal(turn3.status, 200, turn3.body);
  assert.equal(turn3.done?.isError, false, turn3.body);
  allLaunches = await launches();
  assert.equal(allLaunches.length, 2, "permission change must spawn a new worker");
  assert.ok(allLaunches[1].argv.includes("--permission"), "new read-only worker passes --permission");
  const pid2 = allLaunches[1].pid;
  assert.notEqual(pid2, pid1, "new worker must have a fresh PID");
  assert.ok(turn3.text.includes(`warm-pid=${pid2}:turn=1`), `unexpected turn3 text: ${turn3.text}`);

  // Turn 4: simulate unexpected worker crash before output -> transparent fallback to cold spawn!
  await writeFile(crashMarker, "1");
  const turn4 = await send({ sessionId: turn1.done.sessionId, prompt: "turn 4", permissionMode: "read" });
  assert.equal(turn4.status, 200, turn4.body);
  assert.equal(turn4.done?.isError, false, turn4.body);
  allLaunches = await launches();
  assert.equal(allLaunches.length, 3, "dead parked worker must transparently fall back to a cold spawn");
  const pid3 = allLaunches[2].pid;
  assert.ok(turn4.text.includes(`warm-pid=${pid3}:turn=1`), `expected transparent fallback reply, got: ${turn4.text}`);
} finally {
  await drainWarmHarnessWorkers(2_000);
  assert.equal(getSharedHarnessWorkerPool().stats().total, 0, "drain retires all warm workers");
  await rm(home, { recursive: true, force: true });
}

console.log("route-claude-warm-worker.integration.test.ts: ok");
