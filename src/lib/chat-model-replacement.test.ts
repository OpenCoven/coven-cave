import assert from "node:assert/strict";
import { modelReplacementMessage } from "./chat-model-replacement.ts";

const claudeOnCodex = { harness: "codex", replacedModel: { model: "anthropic/claude-opus-5-6" }, effectiveModel: "openai/gpt-6.3-astra" };
const models = [{ id: "openai/gpt-6.3-astra", label: "GPT-6.3 Astra (new)" }];

assert.equal(modelReplacementMessage(claudeOnCodex), "Opus 5.6 can’t run on Codex, so this chat now uses GPT-6.3 Astra.");
assert.equal(
  modelReplacementMessage(claudeOnCodex, models),
  "Opus 5.6 can’t run on Codex, so this chat now uses GPT-6.3 Astra (new).",
  "the runtime's own label wins, so the message matches the model menu",
);
assert.equal(
  modelReplacementMessage({ ...claudeOnCodex, effectiveModel: "" }),
  "Opus 5.6 can’t run on Codex, so this chat now uses Codex’s default model.",
  "an unknown default is never guessed",
);
assert.equal(
  modelReplacementMessage({ ...claudeOnCodex, replacedModel: { model: null } }),
  "The saved model can’t run on Codex, so this chat now uses GPT-6.3 Astra.",
);
assert.equal(modelReplacementMessage({ harness: "codex", effectiveModel: "" }), null);
