import assert from "node:assert/strict";
import {
  modelSlashOptions,
  resolveModelArg,
  formatModelList,
  isRuntimeDefaultModelArg,
  runtimeDefaultModelUnavailableNote,
} from "./slash-model.ts";
import { catalogForRuntime } from "./runtime-models.ts";

// --- modelSlashOptions: only active in /model arg position -------------------
assert.equal(modelSlashOptions("/mod", "claude"), null, "not /model arg position until a space is typed");
assert.equal(modelSlashOptions("/familiar researcher", "claude"), null, "ignores other commands");

const all = modelSlashOptions("/model ", "claude");
assert.deepEqual(
  all,
  catalogForRuntime("claude")?.models,
  "‘/model ’ lists the complete generated Claude catalog",
);
assert.ok(
  all.some((model) => model.id === "anthropic/claude-fable-5-1"),
  "‘/model ’ includes Claude Fable 5.1",
);

assert.equal(modelSlashOptions("/m ", "claude")?.length, all.length, "the /m alias works too");

const opus = modelSlashOptions("/model opus", "claude");
assert.ok(opus);
assert.ok(opus.every((m) => /opus/i.test(m.label)), "filters by partial label");
assert.equal(opus.length, 2, "‘opus’ narrows to the two Opus models");

assert.equal(modelSlashOptions("/model haiku", "codex")?.length, 0, "codex catalog has no haiku");

const discovered = [
  { id: "openai/gpt-5.6", label: "OpenAI GPT 5.6" },
  { id: "opencode/big-pickle", label: "OpenCode Big Pickle" },
];
const dynamicClaude = [
  { id: "anthropic/claude-opus-5", label: "Claude Opus 5" },
  ...(all ?? []),
];
assert.equal(
  resolveModelArg("Claude Opus 5", "claude", dynamicClaude),
  "anthropic/claude-opus-5",
  "the dynamic Claude inventory participates in slash resolution",
);
assert.deepEqual(
  modelSlashOptions("/model ", "opencode", discovered),
  discovered,
  "a runtime can supply its configured model inventory without a static catalog",
);

// --- resolveModelArg: id / label / substring / custom -----------------------
assert.equal(resolveModelArg("Claude Sonnet 4.6", "claude"), "anthropic/claude-sonnet-4-6", "matches by label");
assert.equal(resolveModelArg("anthropic/claude-haiku-4-5", "claude"), "anthropic/claude-haiku-4-5", "matches by exact id");
assert.equal(resolveModelArg("sonnet", "claude"), "anthropic/claude-sonnet-5", "substring matches the newest Sonnet first");
assert.equal(resolveModelArg("openai/gpt-6", "claude"), "openai/gpt-6", "accepts a valid custom id");
assert.equal(
  resolveModelArg("openrouter/~anthropic/claude-opus-latest", "opencode"),
  "openrouter/~anthropic/claude-opus-latest",
  "OpenCode provider aliases with a tilde-prefixed path segment remain selectable",
);
assert.equal(resolveModelArg("  ", "claude"), null, "empty arg → null");
assert.equal(resolveModelArg("not a model!!", "claude"), null, "malformed custom id → null");
assert.equal(isRuntimeDefaultModelArg("default"), true, "default clears the model override");
assert.equal(isRuntimeDefaultModelArg(" runtime-default "), true, "runtime-default clears the model override");
assert.equal(isRuntimeDefaultModelArg("openai/gpt-5.6"), false, "model ids are not clear commands");
assert.equal(
  resolveModelArg("provider/not-offered", "claude", dynamicClaude, false),
  null,
  "a full inventory that forbids custom ids rejects unlisted slash input",
);
assert.equal(
  resolveModelArg("anthropic/claude-opus-5", "claude", dynamicClaude, false),
  "anthropic/claude-opus-5",
  "a no-custom inventory still accepts one of its listed ids",
);
assert.equal(
  resolveModelArg("pickle", "opencode", discovered),
  "opencode/big-pickle",
  "dynamic inventory participates in slash resolution",
);

// --- formatModelList --------------------------------------------------------
const list = formatModelList("claude", "anthropic/claude-opus-4-8");
assert.match(list, /Current model: anthropic\/claude-opus-4-8/, "shows the current model");
assert.match(list, /● Claude Opus 4\.8/, "marks the current model with ●");
assert.match(list, /○ Claude Sonnet 4\.6/, "marks others with ○");
assert.match(formatModelList("openclaw", null), /no model menu/, "free-text runtimes explain the lack of a menu");
assert.match(
  formatModelList("openclaw", null, [], false),
  /no selectable model ids/,
  "a no-custom empty inventory never tells the user to type an unsupported id",
);
assert.match(
  formatModelList("opencode", null, discovered),
  /OpenCode Big Pickle/,
  "dynamic inventory is listed by the /model command",
);
assert.match(
  formatModelList("claude", ""),
  /Current model: Runtime default[\s\S]*`\/model default`/,
  "the /model listing exposes the durable clear command and renders its sentinel honestly",
);

// --- Local Codex backends have no harness default (#6772) -------------------
// The composer chip hides "Harness default" for Ollama and LM Studio, so the
// slash command must neither offer `/model default` nor apply it there.
const localModels = [{ id: "qwen3:8b", label: "Qwen3 8B" }];
assert.equal(
  runtimeDefaultModelUnavailableNote("codex-ollama"),
  "Ollama has no default model. Choose one with `/model <id>`, or type `/model` to list them.",
  "`/model default` on Ollama explains that a model must be chosen",
);
assert.equal(
  runtimeDefaultModelUnavailableNote("codex-lmstudio"),
  "LM Studio has no default model. Choose one with `/model <id>`, or type `/model` to list them.",
  "`/model default` on LM Studio explains that a model must be chosen",
);
for (const harness of ["codex", "claude", "opencode", "openclaw", null, undefined]) {
  assert.equal(
    runtimeDefaultModelUnavailableNote(harness),
    null,
    `${harness} keeps its harness default, so \`/model default\` still applies`,
  );
}
const localList = formatModelList("codex-ollama", "", localModels, false);
assert.doesNotMatch(localList, /\/model default/, "a local backend's /model listing does not offer `/model default`");
assert.doesNotMatch(localList, /Runtime default/, "an unset local model is not reported as a runtime default");
assert.match(localList, /No model set yet\.[\s\S]*pick one of these ids/, "an unset local model asks for a choice");
assert.match(
  formatModelList("codex-lmstudio", null, localModels, true),
  /type `\/model <id>`, or pick from the menu/,
  "custom-id local listings keep the id guidance without the default",
);

console.log("slash-model.test.ts: ok");
