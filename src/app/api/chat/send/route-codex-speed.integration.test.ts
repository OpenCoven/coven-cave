import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

const home = await mkdtemp(path.join(tmpdir(), "cave-route-codex-speed-"));
const bin = path.join(home, "bin");
const primary = path.join(home, "project");
const log = path.join(home, "codex-launches.jsonl");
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

// Speeds exactly as Codex 0.180's bundled catalogue names them. Codex itself
// runs GPT-6 Sol at Fast unless told otherwise.
const FAST = { id: "priority", name: "Fast", description: "2x speed, increased usage" };
const LEVELS = [{ reasoningEffort: "low" }, { reasoningEffort: "high" }];
const MODELS = [
  { model: "gpt-6.3-astra", displayName: "GPT-6.3 Astra", isDefault: true, supportedReasoningEfforts: LEVELS, serviceTiers: [FAST], defaultServiceTier: null },
  { model: "gpt-6-sol", displayName: "GPT-6 Sol", supportedReasoningEfforts: LEVELS, serviceTiers: [{ ...FAST, description: "1.5x speed" }], defaultServiceTier: "priority" },
  { model: "gpt-plain", displayName: "GPT Plain", supportedReasoningEfforts: LEVELS, serviceTiers: [], defaultServiceTier: null },
];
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
    if (msg.method === "model/list") {
      send({ id: msg.id, result: { data: ${JSON.stringify(MODELS)}, nextCursor: null } });
      return;
    }
    if (msg.method === "thread/start" || msg.method === "thread/resume") {
      threadId = msg.params?.threadId || ("019d0000-0000-7000-8000-" + String(process.pid).padStart(12, "0"));
      send({ id: msg.id, result: { thread: { id: threadId } } });
      return;
    }
    if (msg.method === "turn/start") {
      turn += 1;
      fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify({ turn: { model: msg.params.model ?? null, serviceTier: msg.params.serviceTier ?? null } }) + "\\n");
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
const { drainWarmCodexWorkers } = await import("@/lib/server/codex-app-server-pool");
const { POST } = await import("./route.ts");
const { GET } = await import("../model-state/route.ts");

await saveConfig({ familiars: { cody: { harness: "codex" } } });
const project = await createProject({ name: "Speed", root: primary });
await grantProjectToFamiliar({ familiarId: "cody", projectId: project.id, source: "human", access: "write" });

const modelState = async (model?: string) => {
  const query = new URLSearchParams({ familiarId: "cody", ...(model !== undefined ? { model } : {}) });
  return (await GET(new Request(`http://localhost/api/chat/model-state?${query}`))).json();
};
const send = async (extra = {}) => {
  const response = await POST(new Request("http://localhost/api/chat/send", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ familiarId: "cody", prompt: "hello codex", projectRoot: primary, permissionMode: "full", ...extra }),
  }));
  const body = await response.text();
  const events = body.split("\n").filter((line) => line.startsWith("data: ")).map((line) => JSON.parse(line.slice(6)));
  let json = null;
  try { json = JSON.parse(body); } catch { /* an event stream */ }
  return { status: response.status, body, json, done: events.findLast((event) => event.kind === "done") };
};
const logged = async () => {
  try { return (await readFile(log, "utf8")).trim().split("\n").filter(Boolean).map((line) => JSON.parse(line)); } catch { return []; }
};
const turns = async () => (await logged()).filter((entry) => entry.turn).map((entry) => entry.turn);
const execs = async () => (await logged()).filter((entry) => entry.argv?.[0] === "exec").map((entry) => entry.argv);
const tierOf = (argv: string[]) => argv.find((arg) => arg.startsWith("service_tier="))?.slice("service_tier=".length) ?? null;
const ASTRA = { modelOverride: "openai/gpt-6.3-astra", modelOverrideScope: "session" };

try {
  // 1. The chat is told the speeds Codex lists for its model, apart from the
  //    controls today's iPhone app would draw without their cost.
  const state = await modelState();
  assert.equal(state.ok, true, JSON.stringify(state));
  assert.deepEqual(state.speed, {
    label: "Speed",
    defaultValue: "standard",
    values: [
      { value: "standard", label: "Standard" },
      { value: "priority", label: "Fast", description: "2x speed, increased usage", mayCostMore: true },
    ],
  });
  assert.deepEqual(state.controls.map((control: { family: string }) => control.family), ["reasoning"]);
  assert.equal((await modelState("openai/gpt-plain")).speed, null, "no speed is offered for a model that lists none");
  assert.equal((await modelState("openai/unlisted")).speed, null);

  // 2. A speed the model doesn't list is refused before anything launches.
  const refused = await send({ modelOverride: "openai/gpt-plain", modelOverrideScope: "session", modelControls: { performance: "priority" } });
  assert.equal(refused.status, 400, refused.body);
  assert.equal(refused.json?.code, "model_control_unsupported");
  assert.deepEqual(await turns(), []);

  // 3. The picked speed reaches Codex, and the turn records it.
  const fast = await send({ ...ASTRA, modelControls: { performance: "priority", reasoning: "high" } });
  assert.ok(fast.done && !fast.done.isError, fast.body);
  assert.equal((await turns()).at(-1).serviceTier, "priority");
  assert.deepEqual(fast.done?.responseMetadata?.appliedControls, { reasoning: "high", performance: "priority" });

  // 4. Back to Standard in the same chat: Codex keeps a speed for later turns,
  //    so Standard is sent by name rather than left out.
  const standard = await send({ sessionId: fast.done.sessionId, prompt: "again" });
  assert.ok(standard.done && !standard.done.isError, standard.body);
  assert.equal((await turns()).at(-1).serviceTier, "default");
  assert.equal(standard.done?.responseMetadata?.appliedControls?.performance, undefined);

  // 5. Codex runs GPT-6 Sol at Fast by itself. Cave says Standard, so it asks for it.
  const sol = await send({ modelOverride: "openai/gpt-6-sol", modelOverrideScope: "session" });
  assert.ok(sol.done && !sol.done.isError, sol.body);
  assert.deepEqual((await turns()).at(-1), { model: "gpt-6-sol", serviceTier: "default" });

  // 6. A model with no speeds is sent none.
  const plain = await send({ modelOverride: "openai/gpt-plain", modelOverrideScope: "session" });
  assert.ok(plain.done && !plain.done.isError, plain.body);
  assert.deepEqual((await turns()).at(-1), { model: "gpt-plain", serviceTier: null });

  // 7. The one-shot launch carries the same choice, fresh and resumed.
  await drainWarmCodexWorkers(2_000);
  process.env.COVEN_CAVE_CODEX_APP_SERVER = "0";
  const execFast = await send({ ...ASTRA, modelControls: { performance: "priority" } });
  assert.ok(execFast.done && !execFast.done.isError, execFast.body);
  assert.equal(tierOf((await execs()).at(-1)), "priority");
  const execStandard = await send({ sessionId: execFast.done.sessionId, prompt: "again" });
  assert.ok(execStandard.done && !execStandard.done.isError, execStandard.body);
  assert.equal((await execs()).at(-1)[1], "resume");
  assert.equal(tierOf((await execs()).at(-1)), "default");
  const execPlain = await send({ modelOverride: "openai/gpt-plain", modelOverrideScope: "session" });
  assert.ok(execPlain.done && !execPlain.done.isError, execPlain.body);
  assert.equal(tierOf((await execs()).at(-1)), null);
} finally {
  await drainWarmCodexWorkers(2_000);
  await rm(home, { recursive: true, force: true });
}

console.log("route-codex-speed: ok");
process.exit(0);
