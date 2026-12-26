import assert from "node:assert/strict";
import { test } from "node:test";
import {
  CLAUDE_EFFORT_CONTROL_PARAMETER,
  CODEX_REASONING_CONTROL_PARAMETER,
  COPILOT_REASONING_CONTROL_PARAMETER,
  COVEN_SPEED_CONTROL_PARAMETER,
  covenSpeedForLevel,
  appliedModelControls,
  carryModelControlValues,
  modelControlCapabilities,
  modelControlInputWithLegacy,
  promptOnlyModelControls,
  validateModelControlValues,
  withForwardableRuntimeCliControls,
  type ModelControlCapability,
} from "./model-control-capabilities.ts";

test("OpenAI GPT-5 through Hermes declares only its documented native controls", () => {
  const capabilities = modelControlCapabilities("hermes", "openai/gpt-5.6-sol");
  assert.deepEqual(capabilities.map((capability) => [capability.family, capability.delivery, capability.parameter]), [
    ["reasoning", "native-provider", "reasoning.effort"],
    ["verbosity", "native-provider", "text.verbosity"],
  ]);
});

test("runtime aliases resolve through the same canonical capability identity", () => {
  assert.deepEqual(
    modelControlCapabilities("hermes-agent", "openai/gpt-5.6-sol").map((capability) => capability.family),
    ["reasoning", "verbosity"],
    "Hermes package aliases retain the selected model controls",
  );
  assert.deepEqual(
    modelControlCapabilities("claude-code", "anthropic/claude-sonnet-4-6").map((capability) => [capability.family, capability.delivery]),
    [["reasoning", "runtime-cli"]],
    "Claude binary aliases retain the same thinking levels",
  );
});

test("unknown models expose no invented global thinking or speed selector", () => {
  assert.deepEqual(modelControlCapabilities("grok", "grok-4.5"), []);
  assert.deepEqual(
    modelControlCapabilities("hermes", "openai/gpt-5-unverified"),
    [],
    "provider-looking custom Hermes ids must not manufacture native capabilities",
  );
  assert.deepEqual(
    withForwardableRuntimeCliControls(modelControlCapabilities("claude", "anthropic/claude-preview-foo"), new Set()),
    [],
    "custom Claude ids must not manufacture prompt guidance capabilities; the CLI-level flag is model-independent",
  );
  assert.deepEqual(
    modelControlCapabilities("hermes", "openai/codex-auto-review"),
    [],
    "catalog entries without verified GPT-5 Responses support must not expose native controls",
  );
});

test("controls are accepted only for the selected capability values", () => {
  const capabilities = modelControlCapabilities("hermes", "openai/gpt-5.6-sol");
  assert.deepEqual(
    validateModelControlValues(capabilities, { reasoning: "high", verbosity: "low" }),
    { values: { reasoning: "high", verbosity: "low" }, rejected: [] },
  );
  assert.deepEqual(
    validateModelControlValues(capabilities, { reasoning: "xhigh", performance: "fast" }),
    { values: {}, rejected: ["reasoning", "performance"] },
  );
  assert.deepEqual(
    validateModelControlValues(
      capabilities,
      modelControlInputWithLegacy(capabilities, { reasoningEffort: "medium", responseSpeed: "fast" }, undefined),
    ),
    { values: { reasoning: "medium" }, rejected: [] },
    "legacy reasoning migrates only through selected-model capabilities; legacy speed does not",
  );
  const claudeCapabilities = modelControlCapabilities("claude", "");
  assert.deepEqual(
    validateModelControlValues(
      claudeCapabilities,
      modelControlInputWithLegacy(claudeCapabilities, { responseSpeed: "fast" }, undefined),
    ),
    { values: {}, rejected: [] },
    "the legacy responseSpeed default never becomes a Speed pick: old clients send it on every turn and it would pin Claude to its lowest effort",
  );
  assert.deepEqual(
    modelControlInputWithLegacy(
      capabilities,
      { reasoningEffort: "low" },
      { reasoning: "high" },
    ),
    { reasoning: "high" },
    "explicit typed controls override legacy fields",
  );
  assert.deepEqual(
    validateModelControlValues(capabilities, ["reasoning"]),
    { values: {}, rejected: ["modelControls"] },
    "a present malformed payload fails closed instead of silently dropping controls",
  );
});

test("prompt-only controls remain distinct from native delivery", () => {
  const capabilities = withForwardableRuntimeCliControls(modelControlCapabilities("claude", "anthropic/claude-sonnet-4-6"), new Set());
  const validated = validateModelControlValues(capabilities, { reasoning: "medium" });
  assert.deepEqual(promptOnlyModelControls(capabilities, validated.values), { reasoning: "medium" });
  assert.deepEqual(
    appliedModelControls(capabilities, validated.values),
    {},
    "prompt guidance is never reported as provider-applied",
  );
});

test("capability declarations can reject incompatible control families", () => {
  const capabilities: ModelControlCapability[] = [
    {
      family: "reasoning",
      label: "Reasoning",
      delivery: "prompt-only",
      values: [{ value: "low", label: "Low" }],
      validation: { incompatibleWith: ["verbosity"] },
    },
    {
      family: "verbosity",
      label: "Verbosity",
      delivery: "prompt-only",
      values: [{ value: "low", label: "Low" }],
      validation: {},
    },
  ];
  assert.deepEqual(
    validateModelControlValues(capabilities, { reasoning: "low", verbosity: "low" }),
    { values: {}, rejected: ["reasoning", "verbosity"] },
  );
});

test("Claude's three words are thinking levels, delivered by coven run --speed and gated on the CLI probe", () => {
  const capabilities = modelControlCapabilities("claude", "");
  assert.deepEqual(
    capabilities.map((capability) => [capability.family, capability.label, capability.delivery, capability.parameter]),
    [["reasoning", "Reasoning", "runtime-cli", COVEN_SPEED_CONTROL_PARAMETER]],
    "they set how much Claude thinks, so they are one Thinking control and never a Speed",
  );
  assert.deepEqual(capabilities[0]?.values, [
    { value: "low", label: "Low" },
    { value: "medium", label: "Medium" },
    { value: "high", label: "High" },
  ]);
  assert.deepEqual(
    ["low", "medium", "high", "max", undefined].map((level) => covenSpeedForLevel(level)),
    ["fast", "balanced", "thorough", null, null],
    "coven run --speed's own vocabulary, which the daemon maps back onto Claude --effort",
  );
  assert.deepEqual(
    withForwardableRuntimeCliControls(capabilities, new Set()).map((capability) => [capability.family, capability.delivery]),
    [["reasoning", "prompt-only"]],
    "a CLI that does not advertise --speed keeps the prompt guidance instead of a level the send route would reject",
  );
  const forwardable = withForwardableRuntimeCliControls(capabilities, new Set([COVEN_SPEED_CONTROL_PARAMETER]));
  assert.ok(!("promptFallback" in forwardable[0]!), "the fallback never reaches a client");
  const validated = validateModelControlValues(forwardable, { reasoning: "high" });
  assert.deepEqual(validated, { values: { reasoning: "high" }, rejected: [] });
  assert.deepEqual(
    appliedModelControls(forwardable, validated.values),
    { reasoning: "high" },
    "a forwarded runtime flag is reported as applied, unlike prompt guidance",
  );
  assert.deepEqual(promptOnlyModelControls(forwardable, validated.values), {});
  // Saved turns keep working: a Speed word, or the guidance's lowest level.
  for (const [saved, level] of [[{ performance: "thorough" }, "high"], [{ performance: "fast" }, "low"], [{ reasoning: "minimal" }, "low"]] as const) {
    assert.deepEqual(
      validateModelControlValues(forwardable, modelControlInputWithLegacy(forwardable, {}, saved)),
      { values: { reasoning: level }, rejected: [] },
    );
  }
});

test("Codex and Copilot carry Thinking on their direct transports, gated per wire flag (#5905)", () => {
  const codex = modelControlCapabilities("codex", "openai/gpt-5.6-sol");
  assert.deepEqual(
    codex.map((capability) => [capability.family, capability.delivery, capability.parameter]),
    [["reasoning", "runtime-cli", CODEX_REASONING_CONTROL_PARAMETER]],
    "Codex reports a native reasoning level via -c model_reasoning_effort",
  );
  assert.deepEqual(
    codex[0]?.values.map((option) => option.value),
    ["minimal", "low", "medium", "high", "xhigh"],
    "Codex levels are its own documented set",
  );
  const copilot = modelControlCapabilities("copilot", "");
  assert.deepEqual(
    copilot.map((capability) => [capability.family, capability.delivery, capability.parameter]),
    [["reasoning", "runtime-cli", COPILOT_REASONING_CONTROL_PARAMETER]],
    "Copilot reports a native reasoning level via --reasoning-effort, for the runtime default too",
  );
  assert.deepEqual(
    copilot[0]?.values.map((option) => option.value),
    ["minimal", "low", "medium", "high", "xhigh", "max"],
    "Copilot levels follow its help; none is left to Auto",
  );
  assert.deepEqual(
    withForwardableRuntimeCliControls(codex, new Set([COPILOT_REASONING_CONTROL_PARAMETER])),
    [],
    "a gate for another runtime's flag never lets a control through",
  );
  assert.deepEqual(
    withForwardableRuntimeCliControls(codex, new Set([CODEX_REASONING_CONTROL_PARAMETER])).map((capability) => capability.family),
    ["reasoning"],
  );
  assert.deepEqual(
    appliedModelControls(codex, validateModelControlValues(codex, { reasoning: "xhigh" }).values),
    { reasoning: "xhigh" },
    "a forwarded runtime flag is reported as applied",
  );
  assert.deepEqual(validateModelControlValues(copilot, { reasoning: "none" }).rejected, ["reasoning"]);
});

// ── Per-model levels, every harness (Thinking slider) ──────────────────────
// Rows below are trimmed from real discovery on 2026-12-13: Claude Code
// 2.1.346 `initialize`, Codex 0.177.4 `model/list`, Copilot 1.0.125
// `models.list`, AGY 1.5.30 `agy models`.

const claudeModels = [
  { id: "anthropic/claude-opus-5-5", label: "Opus 5.5", efforts: ["low", "medium", "high", "xhigh", "max"], runtimeDefault: true },
  { id: "anthropic/claude-haiku-4-5-20251001", label: "Haiku 4.5", efforts: [] },
];
const codexModels = [
  { id: "openai/gpt-6.3-astra", label: "GPT-6.3 Astra", efforts: ["low", "medium", "high", "xhigh", "max", "ultra", "persistent"], defaultEffort: "medium", runtimeDefault: true },
  { id: "openai/gpt-6-luna", label: "GPT-6 Luna", efforts: ["low", "medium", "high", "xhigh", "max"], defaultEffort: "medium" },
];
const copilotModels = [
  { id: "github/auto", label: "Auto (Copilot picks)" },
  { id: "github/gpt-6-sol", label: "GPT-6 Sol", efforts: ["none", "low", "medium", "high", "xhigh", "max"], defaultEffort: "medium" },
  { id: "github/gpt-5.3-codex", label: "GPT-5.3 Codex", efforts: ["low", "medium", "high", "xhigh"], defaultEffort: "medium" },
  { id: "github/claude-haiku-4.5", label: "Claude Haiku 4.5", efforts: [] },
];
const agyModels = [{ id: "gemini-4-neon", label: "Gemini 4 Neon", efforts: ["low", "medium", "high", "xhigh"] }];

const offered = (runtime: string, model: string, models?: readonly { id: string; label: string }[]) =>
  modelControlCapabilities(runtime, model, { models: models as never })
    .map((capability) => [capability.family, capability.delivery, capability.parameter ?? null, capability.values.map((option) => option.value).join(",")]);

test("the harness × model matrix offers exactly what each runtime reports", () => {
  const matrix: Array<[string, string, readonly { id: string; label: string }[] | undefined, unknown[]]> = [
    // Claude: reported levels become a real setting; no level, no control.
    ["claude", "", claudeModels, [["reasoning", "runtime-cli", CLAUDE_EFFORT_CONTROL_PARAMETER, "low,medium,high,xhigh,max"]]],
    ["claude", "anthropic/claude-opus-5-5", claudeModels, [["reasoning", "runtime-cli", CLAUDE_EFFORT_CONTROL_PARAMETER, "low,medium,high,xhigh,max"]]],
    ["claude", "anthropic/claude-haiku-4-5-20251001", claudeModels, []],
    // Claude without a reporting list: the three levels coven run can carry.
    ["claude", "", undefined, [["reasoning", "runtime-cli", COVEN_SPEED_CONTROL_PARAMETER, "low,medium,high"]]],
    // Codex: the model's own list, including levels the fixed list never had.
    ["codex", "openai/gpt-6.3-astra", codexModels, [["reasoning", "runtime-cli", CODEX_REASONING_CONTROL_PARAMETER, "low,medium,high,xhigh,max,ultra,persistent"]]],
    ["codex", "", codexModels, [["reasoning", "runtime-cli", CODEX_REASONING_CONTROL_PARAMETER, "low,medium,high,xhigh,max,ultra,persistent"]]],
    ["codex", "openai/gpt-6-luna", codexModels, [["reasoning", "runtime-cli", CODEX_REASONING_CONTROL_PARAMETER, "low,medium,high,xhigh,max"]]],
    ["codex", "openai/custom-deployment", codexModels, [["reasoning", "runtime-cli", CODEX_REASONING_CONTROL_PARAMETER, "minimal,low,medium,high,xhigh"]]],
    // Copilot: per model; Auto and unknown ids keep the fixed list.
    ["copilot", "github/gpt-6-sol", copilotModels, [["reasoning", "runtime-cli", COPILOT_REASONING_CONTROL_PARAMETER, "none,low,medium,high,xhigh,max"]]],
    ["copilot", "github/gpt-5.3-codex", copilotModels, [["reasoning", "runtime-cli", COPILOT_REASONING_CONTROL_PARAMETER, "low,medium,high,xhigh"]]],
    ["copilot", "github/claude-haiku-4.5", copilotModels, []],
    ["copilot", "github/auto", copilotModels, [["reasoning", "runtime-cli", COPILOT_REASONING_CONTROL_PARAMETER, "minimal,low,medium,high,xhigh,max"]]],
    // AGY and Hermes are unchanged; runtimes with no verified control offer none.
    ["agy", "google/gemini-4-neon", agyModels, [["reasoning", "runtime-cli", "--effort", "low,medium,high,xhigh"]]],
    ["agy", "", agyModels, []],
    ["hermes", "openai/gpt-5.6-sol", undefined, [["reasoning", "native-provider", "reasoning.effort", "minimal,low,medium,high"], ["verbosity", "native-provider", "text.verbosity", "low,medium,high"]]],
    ["grok", "grok-4.5", undefined, []],
    ["opencode", "anthropic/claude-sonnet-5", undefined, []],
    ["openclaw", "", undefined, []],
  ];
  for (const [runtime, model, models, expected] of matrix) {
    assert.deepEqual(offered(runtime, model, models), expected, `${runtime} · ${model || "runtime default"}`);
  }
});

test("a reported default level travels with the control", () => {
  const [codex] = modelControlCapabilities("codex", "openai/gpt-6-luna", { models: codexModels });
  assert.equal(codex?.defaultValue, "medium");
  const [claude] = modelControlCapabilities("claude", "", { models: claudeModels });
  assert.equal(claude?.defaultValue, undefined, "Claude Code does not report one, so none is invented");
});

test("Claude's native level falls back to prompt guidance where the launch cannot carry it", () => {
  const capabilities = modelControlCapabilities("claude", "", { models: claudeModels });
  const local = withForwardableRuntimeCliControls(capabilities, new Set([CLAUDE_EFFORT_CONTROL_PARAMETER]));
  assert.deepEqual(local.map((capability) => [capability.delivery, capability.parameter]), [["runtime-cli", CLAUDE_EFFORT_CONTROL_PARAMETER]]);
  assert.ok(!("promptFallback" in local[0]!), "the fallback never reaches a client");
  const ssh = withForwardableRuntimeCliControls(capabilities, new Set());
  assert.deepEqual(ssh.map((capability) => [capability.family, capability.delivery]), [["reasoning", "prompt-only"]]);
});

test("a saved Claude Speed pick maps onto the native level it always meant", () => {
  const capabilities = withForwardableRuntimeCliControls(
    modelControlCapabilities("claude", "", { models: claudeModels }),
    new Set([CLAUDE_EFFORT_CONTROL_PARAMETER]),
  );
  for (const [speed, level] of [["fast", "low"], ["balanced", "medium"], ["thorough", "high"]]) {
    assert.deepEqual(
      validateModelControlValues(capabilities, modelControlInputWithLegacy(capabilities, {}, { performance: speed })),
      { values: { reasoning: level }, rejected: [] },
      speed,
    );
  }
  assert.deepEqual(
    validateModelControlValues(capabilities, modelControlInputWithLegacy(capabilities, {}, { performance: "fast", reasoning: "max" })),
    { values: { reasoning: "max" }, rejected: [] },
    "an explicit level wins over the saved Speed",
  );
});

test("picks carry to the next model's nearest level and say what moved", () => {
  const luna = modelControlCapabilities("codex", "openai/gpt-6-luna", { models: codexModels });
  assert.deepEqual(carryModelControlValues(luna, { reasoning: "ultra" }), {
    values: { reasoning: "max" },
    moved: { reasoning: { from: "ultra", to: "max" } },
  });
  assert.deepEqual(carryModelControlValues(luna, { reasoning: "high" }), { values: { reasoning: "high" }, moved: {} });
  const codexToCopilot = modelControlCapabilities("copilot", "github/gpt-5.3-codex", { models: copilotModels });
  assert.deepEqual(carryModelControlValues(codexToCopilot, { reasoning: "max" }).values, { reasoning: "xhigh" });
  assert.deepEqual(carryModelControlValues([], { reasoning: "high" }).values, {}, "no control, nothing carried");
  const claudeFallback = modelControlCapabilities("claude", "");
  assert.deepEqual(
    carryModelControlValues(claudeFallback, { performance: "turbo" }).values,
    {},
    "a non-scale family keeps only values the new report offers",
  );
});
