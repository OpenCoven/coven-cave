/**
 * A stand-in Codex for tests of Cave's own version check (#7388). Like the real
 * CLI, it reads its model address from `$CODEX_HOME/config.toml`, asks that
 * model what to do and prints what happened. `FAKE_CODEX_MODE`, or the file
 * named by `FAKE_CODEX_MODE_FILE`, picks a way for it to go wrong.
 *
 * Returned as source because tests run it as a separate program.
 */
export function fakeCodexCliSource(options: { version?: string; modeFile?: string; logFile?: string } = {}): string {
  return `
const fs = require("node:fs");
const path = require("node:path");
const args = process.argv.slice(2);
const checking = Boolean(process.env.CAVE_SELF_CHECK_KEY);
let mode = process.env.FAKE_CODEX_MODE || "ok";
try { mode = fs.readFileSync(${JSON.stringify(options.modeFile ?? "")}, "utf8").trim() || mode; } catch {}
const has = (value) => args.includes(value);
if (has("--version")) { console.log("codex-cli ${options.version ?? "0.180.0"}"); process.exit(0); }
if (has("--help")) {
  if (has("app-server")) console.log("Usage: codex app-server [OPTIONS]\\n      --stdio  Use stdio");
  else if (has("resume")) console.log("      --json\\n  -m, --model <MODEL>\\n  -c, --config <key=value>\\n      --effort <LEVEL>\\n      --skip-git-repo-check");
  else console.log("  resume  Resume a session\\n      --json\\n  -m, --model <MODEL>\\n  -s, --sandbox <MODE>\\n      --add-dir <DIR>\\n  -c, --config <key=value>\\n      --effort <LEVEL>\\n      --service-tier <TIER>\\n      --skip-git-repo-check\\n      --color <COLOR>");
  process.exit(0);
}
if (${JSON.stringify(options.logFile ?? "")}) {
  fs.appendFileSync(${JSON.stringify(options.logFile ?? "")}, JSON.stringify({ args, checking, env: Object.keys(process.env) }) + "\\n");
}
const out = (value) => process.stdout.write(JSON.stringify(value) + "\\n");
const session = "019d0000-0000-7000-8000-000000000180";
const only = (name) => mode === name;

async function ask(input, effort) {
  const config = fs.readFileSync(path.join(process.env.CODEX_HOME, "config.toml"), "utf8");
  const base = /base_url = "([^"]+)"/.exec(config)[1];
  const response = await fetch(base + "/responses", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      input,
      ...(only("drops-effort") ? {} : { reasoning: { effort } }),
      tools: [{ type: "function", name: "exec_command", parameters: { type: "object", properties: { cmd: { type: "string" } } } }],
    }),
  });
  return (await response.text()).split("\\n").filter((line) => line.startsWith("data: ")).map((line) => JSON.parse(line.slice(6)));
}

// One model turn: thinking and a command, then the reply.
async function work(effort) {
  const user = { type: "message", role: "user", content: [] };
  const first = (await ask([user], effort)).filter((event) => event.type === "response.output_item.done").map((event) => event.item);
  const call = first.find((item) => item.type === "function_call");
  const thinking = first.find((item) => item.type === "reasoning");
  const second = await ask([user, { type: "function_call_output", call_id: call.call_id, output: "ok" }], effort);
  return {
    command: JSON.parse(call.arguments).cmd,
    thinking: only("raw-thinking") ? thinking.content[0].text : thinking.summary[0].text,
    deltas: second.filter((event) => event.type === "response.output_text.delta").map((event) => event.delta),
  };
}

async function exec() {
  if (only("hang")) { setInterval(() => {}, 1000); return; }
  if (only("crash-early")) process.exit(3);
  const resuming = args[1] === "resume";
  const effortAt = args.indexOf("--effort");
  const turn = checking
    ? await work(effortAt >= 0 ? args[effortAt + 1] : undefined)
    : { command: "true", thinking: "A short plan", deltas: ["direct reply"] };
  if (only("crash")) process.exit(3);
  const reply = only("no-reply") ? "" : turn.deltas.join("");
  const renamed = only("renamed") || (only("renamed-live") && !checking) || (only("resume-broken") && resuming);
  const item = (phase, value) => out(renamed ? { type: "step." + phase, step: value } : { type: "item." + phase, item: value });
  out({ type: "thread.started", thread_id: only("bad-session") ? "--not safe" : session });
  out({ type: "turn.started" });
  if (only("extra-events")) { out({ type: "turn.mood", mood: "calm" }); item("completed", { id: "x", type: "a_new_kind", secret: "no" }); }
  item("completed", { id: "item_0", type: "reasoning", text: turn.thinking });
  if (!only("no-tool")) {
    item("started", { id: "item_1", type: "command_execution", command: turn.command, status: "in_progress" });
    item("completed", { id: "item_1", type: "command_execution", command: turn.command, aggregated_output: "ok", exit_code: 0, status: "completed" });
  }
  if (reply) item("completed", { id: "item_2", type: "agent_message", text: reply });
  out({ type: "turn.completed", ...(only("no-usage") ? {} : { usage: { input_tokens: 22, output_tokens: 10 } }) });
}

function serve() {
  const send = (method, params) => out({ method, params });
  require("node:readline").createInterface({ input: process.stdin }).on("line", async (line) => {
    const message = JSON.parse(line);
    if (message.method === "initialize") return out({ id: message.id, result: {} });
    if (message.method === "thread/start" || message.method === "thread/resume") return out({ id: message.id, result: { thread: { id: session } } });
    if (message.method !== "turn/start") return;
    if (only("warm-broken") || (only("renamed-live") && !checking)) process.exit(1);
    out({ id: message.id, result: { turn: { id: "t1" } } });
    const turn = checking ? await work(message.params.effort) : { command: "true", thinking: "A short plan", deltas: ["warm ", "reply"] };
    send("item/completed", { item: { id: "r1", type: "reasoning", summary: [turn.thinking] } });
    send("item/started", { item: { id: "c1", type: "commandExecution", command: turn.command, status: "inProgress" } });
    send("item/completed", { item: { id: "c1", type: "commandExecution", command: turn.command, aggregatedOutput: "ok", exitCode: 0, status: "completed" } });
    if (only("warm-not-live")) send("item/completed", { item: { id: "m1", type: "agentMessage", text: turn.deltas.join("") } });
    else for (const delta of turn.deltas) send("item/agentMessage/delta", { itemId: "m1", delta });
    send("thread/tokenUsage/updated", { tokenUsage: { last: { inputTokens: 22, outputTokens: 10 } } });
    send("turn/completed", { turn: { id: "t1", status: "completed" } });
  }).on("close", () => process.exit(0));
}

if (args.includes("app-server")) serve();
else exec();
`;
}
