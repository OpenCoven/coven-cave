import assert from "node:assert/strict";
import type { CaveConfig } from "../../../../lib/cave-config.ts";
import type { ConversationFile } from "../../../../lib/cave-conversations-types.ts";
import type { ChatModelState } from "../../../../lib/chat-model-state.ts";
import {
  buildPromptWithResponseControls,
  modelIntentForSend,
  isModelOverrideScope,
  isValidModelOverrideIntent,
  modelRuntimeMismatchMessage,
  offlineQueuedModelIntent,
  persistedTurnControls,
  persistSendModelIntent,
  resolveSendModelMetadata,
  savedModelSelectionRejection,
  savedModelSelectionRequiresForwarding,
  turnRetryModel,
} from "./chat-send-models.ts";

const configWith = (model: string, familiars: CaveConfig["familiars"]): CaveConfig => ({
  version: 1,
  defaults: { harness: "codex", model },
  familiars,
  inferenceRoutes: {},
  roles: [],
  marketplace: { installed: {} },
  multiHost: { mode: "local", hubUrl: "", executorUrls: [] },
  omnigent: {
    enabled: false,
    baseUrl: "",
    defaultAgentId: "",
    defaultHostId: "",
    defaultWorkspace: "",
    hostMap: {},
    hostWorkspaceMap: {},
    exposeHostsInComposer: true,
  },
  remoteHosts: [],
});

for (const options of [undefined, {}, { origin: null }, { origin: "chat" }] as const) {
  const prompt = buildPromptWithResponseControls("hi", {}, options);
  for (const directive of ["next_paths", "coven_cards", "citations"]) {
    assert.ok(prompt.includes(`<${directive}>`), `${JSON.stringify(options)} keeps ${directive}`);
  }
  assert.ok(prompt.endsWith("\nhi"));
}

for (const origin of ["canvas", "enhance", "journal"] as const) {
  assert.equal(
    buildPromptWithResponseControls("hi", {}, { origin }),
    "hi",
    `${origin} leaves the generation prompt untouched without selected controls`,
  );
  assert.equal(
    buildPromptWithResponseControls("hi", { modelControls: { verbosity: "low" } }, { origin }),
    [
      "<response_controls>",
      "verbosity: low",
      "These are user-selected prompt guidance, not provider settings. Do not mention them unless asked.",
      "</response_controls>",
      "",
      "hi",
    ].join("\n"),
    `${origin} preserves explicitly selected controls without chat directives`,
  );
}

for (const scope of [undefined, "next-message", "session", "runtime-default"]) {
  assert.equal(isModelOverrideScope(scope), true, `${String(scope)} is a supported model scope`);
}
for (const scope of ["future-scope", "", 42, {}, []]) {
  assert.equal(isModelOverrideScope(scope), false, `${JSON.stringify(scope)} is rejected at launch`);
}

assert.equal(isValidModelOverrideIntent({}), true, "ordinary sends have no model intent");
assert.equal(
  isValidModelOverrideIntent({ modelOverride: "anthropic/claude-opus-4-6", modelOverrideScope: "session" }),
  true,
  "session-scoped model ids form a complete intent",
);
assert.equal(
  isValidModelOverrideIntent({ modelOverride: "", modelOverrideScope: "next-message" }),
  true,
  "one-turn runtime-default clears form a complete intent",
);
assert.equal(
  isValidModelOverrideIntent({ modelOverrideScope: "runtime-default" }),
  true,
  "runtime-owned defaults may omit the model argument entirely",
);
for (const invalidIntent of [
  { modelOverride: "anthropic/claude-opus-4-6" },
  { modelOverride: "", modelOverrideScope: "session" },
  { modelOverrideScope: "session" },
  { modelOverrideScope: "next-message" },
  { modelOverride: "", modelOverrideScope: undefined },
]) {
  assert.equal(
    isValidModelOverrideIntent(invalidIntent),
    false,
    `partial model intent is rejected: ${JSON.stringify(invalidIntent)}`,
  );
}

const sessionState: ChatModelState = {
  familiarId: "nyx",
  harness: "claude",
  runtime: null,
  effectiveModel: "anthropic/claude-opus-4-6",
  source: "session",
  familiarDefaultModel: null,
  applicationState: "saved",
  reason: "Saved for this chat.",
};

assert.equal(
  turnRetryModel({
    requestedModel: undefined,
    confirmedModel: undefined,
    routedModel: undefined,
  }),
  undefined,
  "a dynamic CLI default stays unpinned",
);
assert.equal(
  turnRetryModel({
    requestedModel: "anthropic/claude-opus-4-6",
    confirmedModel: undefined,
    routedModel: undefined,
  }),
  "anthropic/claude-opus-4-6",
  "an explicit turn choice remains retryable",
);
assert.equal(
  turnRetryModel({
    requestedModel: "provider/alias",
    confirmedModel: "provider/resolved-model",
    routedModel: "provider/alias",
  }),
  "provider/resolved-model",
  "runtime confirmation is the strongest retry identity",
);
assert.deepEqual(
  persistedTurnControls(
    { modelControls: { reasoning: "medium" } },
    undefined,
  ),
  {
    modelControls: { reasoning: "medium" },
  },
  "persisted selected-model controls never invent a model for a dynamic default",
);
assert.deepEqual(
  persistedTurnControls(
    { modelOverrideScope: "runtime-default" },
    undefined,
  ),
  { modelOverrideScope: "runtime-default" },
  "runtime-default intent remains retryable even though it deliberately has no model id",
);
assert.deepEqual(
  persistedTurnControls(
    { modelOverride: "", modelOverrideScope: "next-message" },
    undefined,
  ),
  { modelOverrideScope: "runtime-default" },
  "a one-turn Runtime-default retry keeps its semantic intent for another retry without persisting a model id",
);
// A queued send carries the whole request body, not only its model fields.
const sageBody: Parameters<typeof resolveSendModelMetadata>[0]["body"] = { familiarId: "sage" };
assert.deepEqual(
  offlineQueuedModelIntent({
    body: sageBody,
    responseMetadata: {
      model: "openai/gpt-5.5",
      desiredModel: "openai/gpt-5.5",
      modelSource: "familiar-default",
    },
  }),
  { modelOverride: "openai/gpt-5.5", modelOverrideScope: undefined },
  "offline replay must carry a resolved Cave familiar/default model to the hub launch",
);
assert.deepEqual(
  offlineQueuedModelIntent({
    body: sageBody,
    responseMetadata: {
      model: "",
      modelSource: "runtime-default",
    },
  }),
  { modelOverride: "", modelOverrideScope: "runtime-default" },
  "offline replay must preserve runtime-owned default intent without pinning a model",
);
assert.deepEqual(
  offlineQueuedModelIntent({
    body: {
      ...sageBody,
      modelOverride: "anthropic/claude-opus-4-6",
      modelOverrideScope: "session",
    },
    responseMetadata: {
      model: "anthropic/claude-opus-4-6",
      modelSource: "session",
    },
  }),
  { modelOverride: "anthropic/claude-opus-4-6", modelOverrideScope: "session" },
  "offline replay must preserve an explicit per-session model selection",
);

const inheritedRuntimeDefault: ChatModelState = {
  familiarId: "hermes",
  harness: "hermes",
  runtime: null,
  effectiveModel: "",
  source: "runtime-default",
  familiarDefaultModel: null,
  applicationState: "saved",
  reason: "Using the runtime's configured default model.",
};
assert.equal(
  modelIntentForSend(
    {
      familiarId: "hermes",
      modelOverride: "",
      modelOverrideScope: "next-message",
    },
    inheritedRuntimeDefault,
  ),
  undefined,
  "an inherited runtime-owned default is retryable for one turn without pinning a new chat's durable model intent",
);
assert.equal(
  modelIntentForSend(
    {
      familiarId: "nyx",
      modelOverride: "anthropic/claude-opus-4-6",
      modelOverrideScope: "next-message",
    },
    { ...sessionState, source: "next-message" },
  ),
  undefined,
  "an immediate first send may race a familiar-default PATCH without pinning that choice into the new chat",
);

const conversation: ConversationFile = {
  sessionId: "session-1",
  familiarId: "nyx",
  harness: "claude",
  createdAt: "2026-07-26T00:00:00.000Z",
  updatedAt: "2026-07-26T00:00:00.000Z",
  turns: [],
  modelIntent: {
    model: "anthropic/claude-sonnet-4-5",
    source: "session",
  },
};
assert.equal(
  persistSendModelIntent(
    conversation,
    {
      familiarId: "nyx",
      modelOverride: "anthropic/claude-opus-4-6",
      modelOverrideScope: "session",
    },
    sessionState,
    "anthropic/claude-sonnet-4-5",
  ),
  true,
);
assert.equal(conversation.modelIntent?.model, "anthropic/claude-opus-4-6");

conversation.modelIntent = {
  model: "anthropic/claude-haiku-4-5",
  source: "session",
};
assert.equal(
  persistSendModelIntent(
    conversation,
    {
      familiarId: "nyx",
      modelOverride: "anthropic/claude-opus-4-6",
      modelOverrideScope: "session",
    },
    sessionState,
    "anthropic/claude-sonnet-4-5",
  ),
  false,
  "an end-of-stream save cannot overwrite a newer mid-stream model PATCH",
);
assert.equal(conversation.modelIntent?.model, "anthropic/claude-haiku-4-5");

conversation.modelIntent = {
  model: "",
  source: "session",
};
assert.equal(
  persistSendModelIntent(
    conversation,
    {
      familiarId: "nyx",
      modelOverride: "anthropic/claude-opus-4-6",
      modelOverrideScope: "session",
    },
    sessionState,
    null,
  ),
  false,
  "an end-of-stream save cannot collapse a newer Runtime-default sentinel into an absent prior intent",
);
assert.equal(
  conversation.modelIntent?.model,
  "",
  "the newer Runtime-default PATCH wins over the stale explicit-model completion",
);

const runtimeDefault = resolveSendModelMetadata({
  body: { familiarId: "nyx", modelOverrideScope: "runtime-default" },
  config: configWith("openai/gpt-5.6-sol", { nyx: { model: "anthropic/claude-opus-4-6" } }),
  binding: { harness: "claude", model: "anthropic/claude-opus-4-6" },
  existingConversation: conversation,
  modelForwardingEnabled: true,
});
assert.equal(runtimeDefault.desiredModel, "", "an immediate clear send must not forward the old session or familiar model");

const oneTurnRuntimeDefault = resolveSendModelMetadata({
  body: {
    familiarId: "nyx",
    modelOverride: "",
    modelOverrideScope: "next-message",
  },
  config: configWith("openai/gpt-5.6-sol", { nyx: { model: "anthropic/claude-opus-4-6" } }),
  binding: { harness: "claude", model: "anthropic/claude-opus-4-6" },
  existingConversation: {
    ...conversation,
    modelIntent: {
      model: "anthropic/claude-haiku-4-5",
      source: "session",
    },
  },
  modelForwardingEnabled: true,
});
assert.equal(oneTurnRuntimeDefault.desiredModel, "");
assert.equal(oneTurnRuntimeDefault.modelState.source, "runtime-default");
assert.equal(
  modelIntentForSend(
    { familiarId: "nyx", modelOverride: "", modelOverrideScope: "next-message" },
    oneTurnRuntimeDefault.modelState,
  ),
  undefined,
  "one-turn Runtime default does not mutate the durable session model intent",
);

assert.equal(
  savedModelSelectionRequiresForwarding({
    desiredModel: sessionState.effectiveModel,
    modelState: sessionState,
    modelForwardingEnabled: false,
  }),
  true,
  "a saved model must fail closed instead of silently running the runtime default",
);
assert.equal(
  savedModelSelectionRequiresForwarding({
    desiredModel: sessionState.effectiveModel,
    modelState: sessionState,
    modelForwardingEnabled: true,
  }),
  false,
  "a saved model may launch when the runtime confirms model forwarding",
);
assert.equal(
  savedModelSelectionRequiresForwarding({
    desiredModel: "",
    modelState: inheritedRuntimeDefault,
    modelForwardingEnabled: false,
  }),
  false,
  "runtime-owned defaults remain launchable without a model argument",
);
assert.equal(
  savedModelSelectionRejection({
    desiredModel: "provider/custom",
    modelState: { ...sessionState, harness: "future-unknown" },
    harness: "future-unknown",
    modelForwardingEnabled: true,
  }),
  "unsupported",
  "a saved safe id is rejected when the selected runtime has no custom-id policy",
);
const malformedSavedModel = resolveSendModelMetadata({
  body: { familiarId: "nyx" },
  config: configWith("openai/gpt-5.5", { nyx: { model: "--flag" } }),
  binding: { harness: "codex", model: "--flag" },
  existingConversation: null,
  modelForwardingEnabled: true,
});
assert.equal(malformedSavedModel.desiredModel, "", "a malformed persisted selection never reaches launch");
assert.deepEqual(malformedSavedModel.modelState.replacedModel, { model: null }, "and its replacement is reported, not silent");

// #7192: a chat keeps its runtime when its familiar moves to another one. The
// message box shows a model that fits, so the send has to run that one.
const movedFamiliar = resolveSendModelMetadata({
  body: { familiarId: "nova" },
  config: configWith("openai/gpt-5.5", { nova: { model: "anthropic/claude-opus-5-6" } }),
  binding: { harness: "codex", model: "anthropic/claude-opus-5-6" },
  existingConversation: { ...conversation, harness: "codex", modelIntent: undefined },
  modelForwardingEnabled: true,
});
assert.equal(movedFamiliar.desiredModel, "", "Codex runs its own current default, not the Claude model or a stale Cave default");
assert.deepEqual(movedFamiliar.modelState.replacedModel, { model: "anthropic/claude-opus-5-6" });
assert.equal(savedModelSelectionRejection({
  desiredModel: movedFamiliar.desiredModel,
  modelState: movedFamiliar.modelState,
  harness: "codex",
  modelForwardingEnabled: true,
}), null, "the message is sent instead of refused");

const staleGrokModel = resolveSendModelMetadata({
  body: { familiarId: "nyx" },
  config: configWith("openai/gpt-5.6-sol", { nyx: { model: "openai/gpt-5.6-sol" } }),
  binding: { harness: "grok", model: "" },
  existingConversation: null,
  modelForwardingEnabled: true,
});
assert.equal(staleGrokModel.modelState.source, "runtime-default");
assert.equal(
  savedModelSelectionRejection({
    desiredModel: staleGrokModel.desiredModel,
    modelState: staleGrokModel.modelState,
    harness: "grok",
    modelForwardingEnabled: true,
  }),
  null,
  "a provider-qualified model from a switched runtime no longer blocks the message",
);
assert.deepEqual(staleGrokModel.modelState.replacedModel, { model: "openai/gpt-5.6-sol" }, "it is named as replaced instead");

// A Claude model saved on a Codex chat used to be forwarded and fail seconds
// after launch as an opaque exit-1. It is refused before any process starts,
// for a saved selection and for a fresh pick alike.
assert.equal(
  savedModelSelectionRejection({
    desiredModel: "anthropic/claude-opus-5-5",
    modelState: { ...sessionState, harness: "codex", effectiveModel: "anthropic/claude-opus-5-5" },
    harness: "codex",
    modelForwardingEnabled: true,
  }),
  "provider-mismatch",
  "a saved Claude model on a Codex chat is a provider mismatch",
);
assert.equal(
  savedModelSelectionRejection({
    desiredModel: "anthropic/claude-opus-5-5",
    modelState: { ...sessionState, harness: "codex", effectiveModel: "anthropic/claude-opus-5-5", source: "next-message" },
    harness: "codex",
    modelForwardingEnabled: true,
  }),
  "provider-mismatch",
  "a next-message pick cannot bypass the provider check",
);
assert.equal(
  savedModelSelectionRejection({
    desiredModel: "openai/gpt-6-astra",
    modelState: { ...sessionState, harness: "codex", effectiveModel: "openai/gpt-6-astra" },
    harness: "codex",
    modelForwardingEnabled: true,
  }),
  null,
  "the runtime's own provider stays launchable",
);
assert.equal(
  savedModelSelectionRejection({
    desiredModel: "anthropic/claude-opus-5-5",
    modelState: { ...sessionState, harness: "opencode", effectiveModel: "anthropic/claude-opus-5-5" },
    harness: "opencode",
    modelForwardingEnabled: true,
  }),
  null,
  "a multi-provider runtime keeps its full-id selections",
);
assert.equal(
  modelRuntimeMismatchMessage({ harness: "codex", desiredModel: "anthropic/claude-opus-5-5" }),
  "This chat runs on Codex, which only serves OpenAI models, so it cannot run anthropic/claude-opus-5-5. " +
    "Pick an OpenAI model for this chat, or move the chat to a runtime that serves Anthropic models.",
);
assert.equal(
  modelRuntimeMismatchMessage({ harness: "claude", desiredModel: "openai/gpt-6-astra" }),
  "This chat runs on Claude Code, which only serves Anthropic models, so it cannot run openai/gpt-6-astra. " +
    "Pick an Anthropic model for this chat, or move the chat to a runtime that serves OpenAI models.",
);

{
  const plain = buildPromptWithResponseControls("hello", {});
  assert.doesNotMatch(plain, /<connectors>/, "no connectors block unless one is on");

  const withGitHub = buildPromptWithResponseControls("hello", {
    connectors: [{ id: "github", available: true }],
  });
  assert.match(
    withGitHub,
    /^<connectors>\n[\s\S]*GitHub — on\.[\s\S]*<\/connectors>\n\n<next_paths>/,
    "the connectors block leads the per-turn directives",
  );
  assert.match(withGitHub, /\nhello$/, "the user prompt still closes the block");
}

// The workflow builder directive (#6821) rides only on a chat attached to the
// builder, and never on projectless generation surfaces.
{
  const workflowBuilder = {
    flowId: "draft-1",
    name: "Digest",
    revision: 2,
    status: "draft" as const,
    nodes: [{ id: "manual", type: "trigger.manual", name: "Manual Trigger", params: {} }],
    edges: [],
    humanEdits: [],
  };
  assert.doesNotMatch(buildPromptWithResponseControls("hello", {}), /<workflow_builder>|coven:flow-ops/);
  const attached = buildPromptWithResponseControls("hello", { workflowBuilder });
  assert.match(attached, /<workflow_builder>[\s\S]*coven:flow-ops[\s\S]*<\/workflow_builder>\n\n<next_paths>/);
  assert.match(attached, /\nhello$/);
  assert.equal(buildPromptWithResponseControls("hi", { workflowBuilder }, { origin: "canvas" }), "hi");
}

console.log("chat-send-models.test.ts: ok");
