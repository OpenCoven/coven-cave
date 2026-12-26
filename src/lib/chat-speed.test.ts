import assert from "node:assert/strict";
import { test } from "node:test";
import { modelControlCapabilities, modelControlInputWithLegacy, validateModelControlValues } from "./model-control-capabilities.ts";
import {
  chatSpeedFrom,
  CLAUDE_FAST_COST_NOTE,
  cleanRuntimeSpeeds,
  markSpeedCostSeen,
  parseChatSpeed,
  readChatSpeed,
  sendSpeedControls,
  SPEED_COST_NOTE,
  speedCostSeen,
  speedDetail,
  speedPickFor,
  speedReset,
  writeChatSpeed,
} from "./chat-speed.ts";

// The names, ids and descriptions are the ones Codex 0.180's own
// `ModelServiceTier` schema allows; the values are constructed.
const FAST = { id: "priority", name: "Fast", description: "1.5x speed, more usage" };
const ULTRA = { id: "ultrafast", name: "Ultrafast", description: "The fastest available responses" };
const models = [
  { id: "openai/gpt-fast", label: "GPT Fast", efforts: ["low", "high"], speeds: [FAST, ULTRA], runtimeDefault: true },
  { id: "openai/gpt-plain", label: "GPT Plain", efforts: ["low", "high"] },
  { id: "openai/gpt-speed-only", label: "GPT Speed only", efforts: [], speeds: [FAST] },
];
const speedFor = (model: string, runtime = "codex") => chatSpeedFrom(modelControlCapabilities(runtime, model, { models }));

test("a model's own speeds are offered after Standard, and may cost more", () => {
  assert.deepEqual(speedFor("openai/gpt-fast"), {
    label: "Speed",
    defaultValue: "standard",
    values: [
      { value: "standard", label: "Standard" },
      { value: "priority", label: "Fast", description: "1.5x speed, more usage", mayCostMore: true },
      { value: "ultrafast", label: "Ultrafast", description: "The fastest available responses", mayCostMore: true },
    ],
  });
  assert.deepEqual(speedFor("")?.values.length, 3, "the harness default uses the model it runs");
  assert.equal(speedFor("openai/gpt-speed-only")?.values.length, 2, "a model with no thinking levels can still have a speed");
});

test("a speed the model doesn't list is never offered or accepted", () => {
  assert.equal(speedFor("openai/gpt-plain"), null);
  assert.equal(speedFor("openai/unlisted"), null);
  assert.equal(speedFor("anthropic/claude-sonnet-5", "claude"), null);
  assert.equal(speedFor("openai/gpt-fast", "codex-ollama"), null, "a local model has no service tier");
  const capabilities = modelControlCapabilities("codex", "openai/gpt-plain", { models });
  assert.deepEqual(validateModelControlValues(capabilities, { performance: "priority" }), { values: {}, rejected: ["performance"] });
});

test("Standard is what sending nothing means, so it is never refused", () => {
  for (const model of ["openai/gpt-fast", "openai/gpt-plain"]) {
    const capabilities = modelControlCapabilities("codex", model, { models });
    assert.deepEqual(
      validateModelControlValues(capabilities, modelControlInputWithLegacy(capabilities, {}, { performance: "standard" })),
      { values: {}, rejected: [] },
    );
  }
});

test("only well-formed speeds survive a runtime's list", () => {
  assert.deepEqual(cleanRuntimeSpeeds([
    FAST,
    FAST,
    { id: "default", name: "Standard", description: "" },
    { id: "standard", name: "Standard", description: "" },
    { id: "has space", name: "Bad" },
    { id: "-c", name: "Bad" },
    { id: "blank", name: " " },
    { id: "control", name: "Bad\u0007" },
    "fast",
    null,
  ]), [FAST]);
  assert.equal(cleanRuntimeSpeeds("fast"), undefined);
  assert.equal(cleanRuntimeSpeeds(undefined), undefined);
});

test("the client reads the route's speed, and nothing malformed", () => {
  const speed = speedFor("openai/gpt-fast");
  assert.deepEqual(parseChatSpeed({ speed }), speed);
  for (const bad of [null, {}, { speed: null }, { speed: { values: [] } }, { speed: { values: [{ value: "standard", label: "Standard" }] } }, { speed: { values: [{ value: 3 }] } }]) {
    assert.equal(parseChatSpeed(bad), null);
  }
});

test("a pick counts only while the model offers it", () => {
  const speed = speedFor("openai/gpt-fast");
  assert.equal(speedPickFor(speed, "priority")?.label, "Fast");
  assert.equal(speedPickFor(speed, "standard"), null);
  assert.equal(speedPickFor(speed, "turbo"), null);
  assert.equal(speedPickFor(null, "priority"), null);
});

test("a model that lacks the chosen speed goes back to Standard and says so", () => {
  const pick = { value: "priority", label: "Fast" };
  assert.equal(speedReset(undefined, pick), null, "nothing changes until the model's speeds are known");
  assert.equal(speedReset(speedFor("openai/gpt-fast"), pick), null);
  assert.equal(speedReset(null, null), null);
  assert.equal(speedReset(null, pick), "Speed is back to Standard. Fast isn’t available for this chat’s model right now.");
});

test("the panel says what a speed does and what it can cost", () => {
  const speed = speedFor("openai/gpt-fast")!;
  assert.equal(speedDetail(speed.values[0]!), "Replies at the usual speed.");
  assert.equal(speedDetail(speed.values[1]!), `Codex describes Fast as “1.5x speed, more usage”. ${SPEED_COST_NOTE}`);
  assert.equal(speedDetail({ value: "priority", label: "Fast", mayCostMore: true }), `Replies at Fast speed. ${SPEED_COST_NOTE}`);
});

test("retrying an old message uses the speed the chat has now", () => {
  assert.deepEqual(sendSpeedControls({ reasoning: "high", performance: "priority" }, null, "codex"), { reasoning: "high" });
  assert.deepEqual(sendSpeedControls({ reasoning: "high" }, "priority", "codex"), { reasoning: "high", performance: "priority" });
  assert.deepEqual(sendSpeedControls({ performance: "thorough" }, null, "claude"), { performance: "thorough" }, "Claude's old word still maps to its thinking level");
  assert.deepEqual(sendSpeedControls({ reasoning: "low", performance: "priority" }, null, "claude"), { reasoning: "low" }, "a Codex speed never follows the chat to Claude");
});

const FAST_MODE = { id: "fast-mode", name: "Fast" };
const claudeModels = [
  { id: "anthropic/claude-opus-5-5", label: "Opus 5.5", efforts: ["low", "high"], speeds: [FAST_MODE], runtimeDefault: true },
  { id: "anthropic/claude-sonnet-5-6", label: "Sonnet 5.6", efforts: ["low", "high"] },
  { id: "anthropic/claude-haiku-5-5", label: "Haiku 5.5", efforts: [], speeds: [FAST_MODE] },
  { id: "anthropic/claude-older", label: "Older", speeds: [FAST_MODE] },
];
const claudeCapabilities = (model: string) => modelControlCapabilities("claude", model, { models: claudeModels });

test("Claude offers Fast only on a model Claude lists it for, with what it costs", () => {
  assert.deepEqual(chatSpeedFrom(claudeCapabilities("")), {
    label: "Speed",
    defaultValue: "standard",
    values: [
      { value: "standard", label: "Standard" },
      { value: "fast-mode", label: "Fast", mayCostMore: true, cost: CLAUDE_FAST_COST_NOTE },
    ],
  });
  assert.equal(chatSpeedFrom(claudeCapabilities("anthropic/claude-sonnet-5-6")), null);
  assert.equal(chatSpeedFrom(claudeCapabilities("anthropic/unlisted")), null);
  for (const model of ["anthropic/claude-haiku-5-5", "anthropic/claude-older"]) {
    assert.equal(chatSpeedFrom(claudeCapabilities(model))?.values.length, 2, `${model}: fast mode doesn't depend on thinking levels`);
  }
  const fast = chatSpeedFrom(claudeCapabilities(""))!.values[1]!;
  assert.equal(speedDetail(fast), `Replies at Fast speed. ${CLAUDE_FAST_COST_NOTE}`);
  assert.match(CLAUDE_FAST_COST_NOTE, /usage credits/);
  assert.match(CLAUDE_FAST_COST_NOTE, /conversation so far/);
});

test("the word fast in an older Claude chat stays a thinking level, and never buys fast mode", () => {
  const capabilities = claudeCapabilities("");
  const resolve = (values: object) => validateModelControlValues(capabilities, modelControlInputWithLegacy(capabilities, {}, values));
  assert.deepEqual(resolve({ performance: "fast" }), { values: { reasoning: "low" }, rejected: [] });
  assert.deepEqual(resolve({ performance: "fast-mode", reasoning: "high" }), { values: { performance: "fast-mode", reasoning: "high" }, rejected: [] });
  assert.deepEqual(resolve({ performance: "priority" }), { values: {}, rejected: ["performance"] });
  assert.deepEqual(sendSpeedControls({ performance: "fast-mode" }, null, "claude"), {}, "a retry doesn't spend after Fast is turned off");
});

function memoryStorage(entries: Record<string, string> = {}) {
  const map = new Map(Object.entries(entries));
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => void map.set(key, value),
    removeItem: (key: string) => void map.delete(key),
  };
}

test("each chat keeps its own speed, and a new chat has none", () => {
  const storage = memoryStorage();
  writeChatSpeed(storage, "one", { value: "priority", label: "Fast" });
  assert.deepEqual(readChatSpeed(storage, "one"), { value: "priority", label: "Fast" });
  assert.equal(readChatSpeed(storage, "two"), null);
  assert.equal(readChatSpeed(storage, null), null);
  writeChatSpeed(storage, "one", null);
  assert.equal(readChatSpeed(storage, "one"), null);
  for (const bad of ["{", "3", '{"value":"priority"}', '{"value":"","label":"Fast"}']) {
    assert.equal(readChatSpeed(memoryStorage({ "cave:chat-speed:one": bad }), "one"), null);
  }
});

test("agreeing to one speed's cost doesn't agree to another's", () => {
  const storage = memoryStorage();
  assert.equal(speedCostSeen(storage, "priority"), false);
  markSpeedCostSeen(storage, "priority");
  markSpeedCostSeen(storage, "priority");
  assert.equal(speedCostSeen(storage, "priority"), true);
  assert.equal(speedCostSeen(storage, "ultrafast"), false);
  assert.equal(speedCostSeen(memoryStorage({ "cave:speed-cost-seen": "{" }), "priority"), false);
});
