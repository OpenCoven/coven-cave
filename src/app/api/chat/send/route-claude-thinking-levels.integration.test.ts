import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

// The Thinking level, end to end for Claude: the model-state route offers
// exactly the levels Claude Code's own model list reports for the selected
// model, and the send route delivers a pick as CLAUDE_CODE_EFFORT_LEVEL on the
// `coven run` launch, which Claude Code reads ahead of `--effort`. The fake
// CLI below answers the same control-protocol `initialize` the real 2.1.346
// does (its model rows are trimmed from a real response) and records the
// environment each run receives.
if (process.platform === "win32") {
  console.log("route-claude-thinking-levels skipped on Windows (POSIX fake launcher)");
  process.exit(0);
}

const home = await mkdtemp(path.join(tmpdir(), "cave-route-thinking-"));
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

const MODELS = [
  { value: "default", resolvedModel: "claude-opus-5-5", displayName: "Default (recommended)", supportsEffort: true, supportedEffortLevels: ["low", "medium", "high", "xhigh", "max"] },
  { value: "opus", resolvedModel: "claude-opus-5-5", displayName: "Opus 5.5", supportsEffort: true, supportedEffortLevels: ["low", "medium", "high", "xhigh", "max"] },
  { value: "sonnet", resolvedModel: "claude-sonnet-5-5", displayName: "Sonnet 5.5", supportsEffort: true, supportedEffortLevels: ["low", "medium", "high", "xhigh", "max"] },
  { value: "claude-sonnet-4-6", resolvedModel: "claude-sonnet-4-6", displayName: "Sonnet 4.6", supportsEffort: true, supportedEffortLevels: ["low", "medium", "high", "max"] },
  { value: "claude-haiku-4-5-20251001", resolvedModel: "claude-haiku-4-5-20251001", displayName: "Haiku 4.5", supportsThinkingOff: true },
];

const script = `const fs = require('node:fs');
const args = process.argv.slice(2);
if (args.includes('--version')) { console.log('2.1.346 (Claude Code)'); process.exit(0); }
if (args.includes('--help')) { console.log('--model --permission --add-dir --write-scope <FILE> --speed <LEVEL> --output-format stream-json'); process.exit(0); }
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
console.log(JSON.stringify({type:'assistant',message:{content:[{type:'text',text:'Synthetic reply'}]}}));
console.log(JSON.stringify({type:'result',is_error:false}));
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

// 1. The composer is offered Claude's own levels for the runtime default,
//    applied by the runtime, and Speed no longer competes for the same setting.
const state = await modelState("sage");
assert.equal(state.ok, true, JSON.stringify(state));
assert.deepEqual(state.controls.map((control: { family: string; delivery: string }) => [control.family, control.delivery]), [["reasoning", "runtime-cli"]]);
assert.deepEqual(state.controls[0].values.map((option: { value: string }) => option.value), ["low", "medium", "high", "xhigh", "max"]);
assert.deepEqual(state.controls[0].values.map((option: { label: string }) => option.label), ["Low", "Medium", "High", "Extra high", "Max"]);
assert.equal(state.controls[0].parameter, "CLAUDE_CODE_EFFORT_LEVEL");
assert.ok(!("promptFallback" in state.controls[0]), "the prompt fallback stays on the server");

// 2. A model one of the listed rows describes uses that row's levels; one with
//    no level offers no Thinking control at all. An older family the menu
//    folds away (Sonnet 4.6 beside Sonnet 5.5) gets the three levels coven run
//    can carry, called thinking and not speed (#7104), never a guessed list.
const sonnet = await modelState("sage", "anthropic/claude-sonnet-5-5");
assert.deepEqual(sonnet.controls[0].values.map((option: { value: string }) => option.value), ["low", "medium", "high", "xhigh", "max"]);
const sonnet46 = await modelState("sage", "anthropic/claude-sonnet-4-6");
assert.deepEqual(sonnet46.controls.map((control: { family: string; delivery: string; parameter: string }) => [control.family, control.delivery, control.parameter]), [["reasoning", "runtime-cli", "speed"]]);
assert.deepEqual(sonnet46.controls[0].values, [{ value: "low", label: "Low" }, { value: "medium", label: "Medium" }, { value: "high", label: "High" }]);
assert.equal(sonnet46.speed, null, "Claude has no speed to offer here");
const haiku = await modelState("sage", "anthropic/claude-haiku-4-5-20251001");
assert.deepEqual(haiku.controls, [], "a model that takes no effort level shows no Thinking control");

// 3. A pick rides the launch environment, not Coven's argv.
const max = await send({ modelControls: { reasoning: "max" } });
assert.equal(max.status, 200, max.body);
assert.equal(max.done?.isError, false, max.body);
let launched = await runs();
assert.equal(launched.at(-1).effort, "max", "Claude Code receives CLAUDE_CODE_EFFORT_LEVEL=max");
assert.ok(!launched.at(-1).argv.includes("--speed"), "no coarser --speed rides along");
assert.deepEqual(max.done?.responseMetadata?.appliedControls, { reasoning: "max" }, "the turn records the applied level");

// 4. Auto sends nothing: Claude Code keeps its own setting.
const auto = await send({ sessionId: max.done.sessionId });
assert.equal(auto.done?.isError, false, auto.body);
launched = await runs();
assert.equal(launched.at(-1).effort, null, "Auto leaves the variable unset");

// 5. A saved Speed pick (a retry from before this change) becomes the level
//    Speed always meant, instead of failing the turn.
const legacy = await send({ sessionId: max.done.sessionId, modelControls: { performance: "thorough" } });
assert.equal(legacy.done?.isError, false, legacy.body);
launched = await runs();
assert.equal(launched.at(-1).effort, "high", "Thorough was Claude's high effort");

//    Where coven run carries the level, both the level and the old word do.
const older = { modelOverride: "anthropic/claude-sonnet-4-6", modelOverrideScope: "session" };
for (const [modelControls, speed] of [[{ reasoning: "medium" }, "balanced"], [{ performance: "thorough" }, "thorough"]]) {
  const relayed = await send({ ...older, modelControls });
  assert.equal(relayed.done?.isError, false, relayed.body);
  launched = await runs();
  assert.equal(launched.at(-1).argv[launched.at(-1).argv.indexOf("--speed") + 1], speed);
  assert.equal(launched.at(-1).effort, null, "one route carries the level, not both");
}

// 6. A level the model does not offer is refused before anything launches.
const before = (await runs()).length;
const refused = await send({ modelControls: { reasoning: "ultra" } });
assert.equal(refused.status, 400, refused.body);
assert.equal(refused.json?.code, "model_control_unsupported");
assert.equal((await runs()).length, before, "a refused level never launches Claude");

// 7. A familiar whose model list was never read still validates against the
//    real list: the send route runs discovery once for a turn that asks.
const cold = await send({ familiarId: "ivy", modelControls: { reasoning: "xhigh" } });
assert.equal(cold.done?.isError, false, cold.body);
assert.equal((await runs()).at(-1).effort, "xhigh");

console.log("route-claude-thinking-levels: ok");
process.exit(0);
