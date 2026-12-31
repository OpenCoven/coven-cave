import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

// Claude's fast mode, end to end (#7104): offered only for a model Claude Code
// lists it for and a Coven that has `--fast-mode`, sent only when picked, and
// recorded as applied only when Claude reports the reply ran at fast speed. The
// "credits" frames follow a real run of Claude Code 2.1.358 on an account out of
// usage credits: it reports fast mode on and replies at standard speed. The
// model rows and the other frames are constructed.
if (process.platform === "win32") {
  console.log("route-claude-fast-mode skipped on Windows (POSIX fake launcher)");
  process.exit(0);
}

const home = await mkdtemp(path.join(tmpdir(), "cave-route-fast-mode-"));
const bin = path.join(home, "bin");
const primary = path.join(home, "project");
const log = path.join(home, "runs.jsonl");
for (const dir of [bin, primary]) await mkdir(dir, { recursive: true });
Object.assign(process.env, {
  HOME: home, COVEN_HOME: path.join(home, "coven"), COVEN_CAVE_HOME: path.join(home, "cave"),
  PATH: `${bin}${path.delimiter}${path.dirname(process.execPath)}`, SHELL: path.join(home, "no-shell"),
});
delete process.env.COVEN_SOCKET;
delete process.env.CLAUDE_CODE_EFFORT_LEVEL;

const LEVELS = { supportsEffort: true, supportedEffortLevels: ["low", "medium", "high"] };
const MODELS = [
  { value: "default", resolvedModel: "claude-opus-5-5", displayName: "Default (recommended)", ...LEVELS, supportsFastMode: true },
  { value: "opus", resolvedModel: "claude-opus-5-5", displayName: "Opus 5.5", ...LEVELS, supportsFastMode: true },
  { value: "sonnet", resolvedModel: "claude-sonnet-5-6", displayName: "Sonnet 5.6", ...LEVELS },
];
const covenHelp = path.join(home, "coven-help.txt");
const reported = path.join(home, "fast-run.json");
const HELP = "--model --permission --add-dir --write-scope <FILE> --speed <LEVEL> --output-format stream-json";
await writeFile(covenHelp, `${HELP} --fast-mode`);
const claudeReports = (ran: { speed?: string; state?: string; credits?: boolean }) => writeFile(reported, JSON.stringify(ran));
await claudeReports({ speed: "fast", state: "on" });

const script = `const fs = require('node:fs');
const args = process.argv.slice(2);
if (args.includes('--version')) { console.log('2.1.346 (Claude Code)'); process.exit(0); }
if (args.includes('--help')) { console.log(fs.readFileSync(${JSON.stringify(covenHelp)}, 'utf8')); process.exit(0); }
if (args[0] === 'adapter') { console.log('[]'); process.exit(0); }
if (args.includes('--input-format')) {
  let buffer = '';
  process.stdin.on('data', (chunk) => {
    buffer += chunk;
    for (const line of buffer.split('\\n').slice(0, -1)) {
      const message = JSON.parse(line);
      if (message.type === 'control_request') {
        console.log(JSON.stringify({ type: 'control_response', response: { subtype: 'success', request_id: message.request_id, response: { models: ${JSON.stringify(MODELS)} } } }));
      }
    }
    buffer = buffer.slice(buffer.lastIndexOf('\\n') + 1);
  });
  process.stdin.on('end', () => process.exit(0));
  return;
}
if (args[0] !== 'run') process.exit(0);
fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify({ argv: args, effort: process.env.CLAUDE_CODE_EFFORT_LEVEL ?? null }) + '\\n');
console.log(JSON.stringify({type:'system',subtype:'init',session_id:'64c936fa-736e-4218-b279-e72dd318b2da'}));
const ran = JSON.parse(fs.readFileSync(${JSON.stringify(reported)}, 'utf8'));
const usage = {input_tokens:2,output_tokens:6,service_tier:'standard',...(ran.speed ? {speed:ran.speed} : {})};
if (ran.credits) console.log(JSON.stringify({type:'system',subtype:'notification',key:'fast-mode-overage-rejected',text:'Fast mode disabled · Out of usage credits',priority:'immediate',color:'error'}));
console.log(JSON.stringify({type:'assistant',message:{content:[{type:'text',text:'Synthetic reply'}],usage}}));
console.log(JSON.stringify({type:'result',is_error:false,usage,...(ran.state ? {fast_mode_state:ran.state} : {})}));
`;
const js = path.join(bin, "coven-fixture.cjs");
await writeFile(js, script);
for (const name of ["coven", "claude"]) {
  const file = path.join(bin, name);
  await writeFile(file, `#!/bin/sh\nexec "${process.execPath}" "${js}" "$@"\n`, { mode: 0o755 });
  if (name === "coven") process.env.COVEN_BIN = file;
}

const { saveConfig } = await import("@/lib/cave-config");
const { createProject } = await import("@/lib/cave-projects");
const { grantProjectToFamiliar } = await import("@/lib/project-permissions");
const { POST } = await import("./route.ts");
const { GET } = await import("../model-state/route.ts");
await saveConfig({ familiars: { sage: { harness: "claude", model: "" }, ivy: { harness: "claude", model: "" } } });
const project = await createProject({ name: "Thinking", root: primary });
for (const familiarId of ["sage", "ivy"]) {
  await grantProjectToFamiliar({ familiarId, projectId: project.id, source: "human", access: "write" });
}

const modelState = async (familiarId: string, model?: string) => {
  const query = new URLSearchParams({ familiarId, ...(model !== undefined ? { model } : {}) });
  const response = await GET(new Request(`http://localhost/api/chat/model-state?${query}`));
  return response.json();
};
const send = async (extra = {}) => {
  const response = await POST(new Request("http://localhost/api/chat/send", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ familiarId: "sage", prompt: "Synthetic thinking fixture", projectRoot: primary, permissionMode: "full", ...extra }),
  }));
  const body = await response.text();
  const events = body.split("\n").filter((line) => line.startsWith("data: ")).map((line) => JSON.parse(line.slice(6)));
  let json = null;
  try { json = JSON.parse(body); } catch { /* an event stream */ }
  return { status: response.status, body, json, events, done: events.findLast((event) => event.kind === "done") };
};
const runs = async () => {
  try {
    return (await readFile(log, "utf8")).trim().split("\n").filter(Boolean).map((line) => JSON.parse(line));
  } catch {
    return [];
  }
};

const fastRuns = async () => (await runs()).map((run) => run.argv.includes("--fast-mode"));
const SONNET = { modelOverride: "anthropic/claude-sonnet-5-6", modelOverrideScope: "session" };

// 1. Fast is offered with its cost, apart from the plain controls.
const state = await modelState("sage");
assert.equal(state.ok, true, JSON.stringify(state));
assert.deepEqual(state.speed?.values.map((option: { value: string; label: string; mayCostMore?: boolean }) => [option.value, option.label, option.mayCostMore ?? false]), [["standard", "Standard", false], ["fast-mode", "Fast", true]]);
assert.match(state.speed.values[1].cost, /usage credits/);
assert.deepEqual(state.controls.map((control: { family: string }) => control.family), ["reasoning"]);
assert.equal((await modelState("sage", "anthropic/claude-sonnet-5-6")).speed, null, "a model Claude doesn't list it for has no Fast");

// 2. Asking for it on such a model is refused before anything launches.
const refused = await send({ ...SONNET, modelControls: { performance: "fast-mode" } });
assert.equal(refused.status, 400, refused.body);
assert.equal(refused.json?.code, "model_control_unsupported");
assert.deepEqual(await fastRuns(), []);

// 3. A pick reaches Coven beside the thinking level, before the prompt.
const fast = await send({ modelControls: { performance: "fast-mode", reasoning: "high" } });
assert.equal(fast.done?.isError, false, fast.body);
const run = (await runs()).at(-1);
assert.equal(run.argv.filter((arg: string) => arg === "--fast-mode").length, 1);
assert.ok(run.argv.indexOf("--fast-mode") < run.argv.indexOf("--"), "the flag is an option, not part of the prompt");
assert.equal(run.effort, "high");
assert.deepEqual(fast.done?.responseMetadata?.appliedControls, { reasoning: "high", performance: "fast-mode" });
assert.deepEqual(fast.done?.responseMetadata?.claudeFast, { served: "fast" });

// 4. Without a pick, and for the word older chats saved for a thinking level,
//    nothing asks for it.
for (const modelControls of [undefined, { performance: "standard" }, { performance: "fast" }]) {
  const standard = await send({ sessionId: fast.done.sessionId, modelControls });
  assert.equal(standard.done?.isError, false, standard.body);
  assert.equal((await fastRuns()).at(-1), false, JSON.stringify(modelControls));
  assert.equal(standard.done?.responseMetadata?.claudeFast, undefined, "a turn that didn't ask has nothing to report");
}

// 5. Applied means the reply ran fast. Fast mode being "on" is not enough.
for (const [ran, claudeFast] of [
  [{ speed: "standard", state: "on", credits: true }, { served: "standard", reason: "credits" }],
  [{ speed: "standard", state: "cooldown" }, { served: "standard", reason: "cooldown" }],
  [{ speed: "standard", state: "off" }, { served: "standard", reason: "off" }],
  [{ state: "on" }, undefined],
] as [Parameters<typeof claudeReports>[0], unknown][]) {
  await claudeReports(ran);
  const turn = await send({ sessionId: fast.done.sessionId, modelControls: { performance: "fast-mode" } });
  assert.equal(turn.done?.isError, false, turn.body);
  assert.ok(turn.events.some((event) => event.kind === "assistant_chunk" && /Synthetic reply/.test(event.text)), "the reply still arrives");
  assert.equal((await fastRuns()).at(-1), true);
  assert.equal(turn.done?.responseMetadata?.appliedControls?.performance, undefined, JSON.stringify(ran));
  assert.deepEqual(turn.done?.responseMetadata?.claudeFast, claudeFast, JSON.stringify(ran));
}

// 6. A saved chat keeps what Claude reported.
await claudeReports({ speed: "standard", state: "on", credits: true });
const paused = await send({ modelControls: { performance: "fast-mode" } });
const { GET: readConversation } = await import("../conversation/[id]/route.ts");
const saved = await (await readConversation(new Request("http://localhost/api/chat/conversation/x"), { params: Promise.resolve({ id: paused.done.sessionId }) })).json();
assert.deepEqual(saved.conversation?.turns.at(-1)?.responseMetadata?.claudeFast, { served: "standard", reason: "credits" }, JSON.stringify(saved).slice(0, 400));

// 7. A Coven without the option: Fast isn't offered, and isn't sent.
await writeFile(covenHelp, HELP);
const oldCoven = path.join(bin, "coven");
await writeFile(oldCoven, `${await readFile(oldCoven, "utf8")}# an older Coven\n`, { mode: 0o755 });
assert.equal((await modelState("sage")).speed, null);
const unsupported = await send({ modelControls: { performance: "fast-mode" } });
assert.equal(unsupported.status, 400, unsupported.body);

console.log("route-claude-fast-mode: ok");
process.exit(0);
