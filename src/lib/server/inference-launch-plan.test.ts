import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { createCodexKeyLauncher, codexKeyConfigArgs } from "./codex-key-launcher.ts";
import { claudeApiKeyEnvironment } from "./claude-api-key-environment.ts";
import { normalizeInferenceRoute, type InferenceRoute } from "../inference-routes.ts";
import { resolveInferenceLaunchPlan } from "./inference-launch-plan.ts";

const gateway = normalizeInferenceRoute({
  id: "codex-claude",
  label: "Claude through Codex gateway",
  harness: "codex",
  provider: "anthropic",
  protocol: "openai-responses",
  supportTier: "compatible-gateway",
  endpoint: "https://gateway.example.com/v1",
  credentialRef: "vault:codex-claude",
  gatewayKind: "litellm",
  enabled: true,
});
assert.ok(gateway);

const configured = resolveInferenceLaunchPlan({
  routes: { "codex-claude": gateway },
  binding: {
    harness: "codex",
    inferenceRouteId: "codex-claude",
  },
  requestedModel: "anthropic/claude-sonnet-4-6",
});
assert.equal(configured.ok, true);
assert.equal(configured.plan.route.id, "codex-claude");
assert.deepEqual(configured.plan.requestedModel, {
  routeId: "codex-claude",
  id: "anthropic/claude-sonnet-4-6",
});
assert.equal(configured.plan.launchModel, "anthropic/claude-sonnet-4-6");
assert.equal(configured.plan.resumeSafe, true);

const legacyNative = resolveInferenceLaunchPlan({
  routes: {},
  binding: { harness: "claude-code" },
  requestedModel: null,
  existingConversation: {
    harness: "claude",
  },
});
assert.equal(legacyNative.ok, true);
assert.equal(legacyNative.plan.route.id, "native:claude");
assert.equal(
  legacyNative.plan.resumeSafe,
  true,
  "legacy conversations derive the same implicit native route",
);

const unresolvedPreviousRoute = resolveInferenceLaunchPlan({
  routes: {},
  binding: { harness: "codex" },
  requestedModel: "openai/gpt-5.6-sol",
  existingConversation: {
    harness: "codex",
    inferenceRouteId: "removed-route",
  },
});
assert.equal(unresolvedPreviousRoute.ok, true);
assert.equal(
  unresolvedPreviousRoute.plan.resumeSafe,
  false,
  "an unresolved previous route fails closed instead of reusing its native session",
);

const switchedRoute = resolveInferenceLaunchPlan({
  routes: { "codex-claude": gateway },
  binding: {
    harness: "codex",
    inferenceRouteId: "codex-claude",
  },
  requestedModel: "anthropic/claude-sonnet-4-6",
  existingConversation: {
    harness: "codex",
    inferenceRouteId: "native:codex",
  },
});
assert.equal(switchedRoute.ok, true);
assert.equal(switchedRoute.plan.resumeSafe, false);
assert.equal(switchedRoute.plan.resumeReason, "inference-route-changed");

const changedTranslation = resolveInferenceLaunchPlan({
  routes: { "codex-claude": gateway },
  binding: {
    harness: "codex",
    inferenceRouteId: "codex-claude",
  },
  requestedModel: "anthropic/claude-sonnet-4-6",
  existingConversation: {
    harness: "codex",
    inferenceRouteId: "codex-claude",
    inferenceRouteFingerprint: configured.plan.fingerprint,
  },
  translationMode: "provider-alias",
});
assert.equal(changedTranslation.ok, true);
assert.equal(
  changedTranslation.plan.resumeSafe,
  false,
  "a changed model translation contract invalidates native resume",
);

const invalid = resolveInferenceLaunchPlan({
  routes: {},
  binding: {
    harness: "copilot",
    inferenceRouteId: "missing",
    hasInvalidInferenceRouteBinding: true,
  },
  requestedModel: "anthropic/claude-sonnet-4-6",
});
assert.deepEqual(invalid, {
  ok: false,
  code: "route-not-found",
  message: "The selected inference route is unavailable.",
});

for (const [harness, provider, protocol, endpoint] of [
  ["claude", "anthropic", "anthropic-messages", "https://api.anthropic.com"],
  ["codex", "openai", "openai-responses", "https://api.openai.com/v1"],
] as const) {
  const route: InferenceRoute = { id: "selected", label: "Selected key", harness, provider, protocol, endpoint,
    supportTier: "native-byok", credentialRef: "vault:chat-key", enabled: true };
  const plan = (overrides: Partial<InferenceRoute>) => resolveInferenceLaunchPlan({
    routes: { selected: { ...route, ...overrides } },
    binding: { harness, inferenceRouteId: "selected" }, requestedModel: null,
  });
  assert.equal(plan({}).ok, true);
  const mismatches: Partial<InferenceRoute>[] = [{ endpoint: "https://example.org" }, { provider: "other" },
    { protocol: "runtime-managed" }, { credentialRef: undefined }, { runtimeProfile: "other" }];
  for (const overrides of mismatches) {
    const refused = plan(overrides);
    assert.equal(refused.ok, false);
    assert.equal(refused.code, "invalid-key-route");
  }
}

for (const [harness, ref] of [["codex", "vault:OPENAI_API_KEY"], ["claude", "vault:ANTHROPIC_API_KEY"]]) {
  const binding = { harness, inferenceRouteId: `chat-key:${harness}` };
  const first = resolveInferenceLaunchPlan({ routes: {}, binding, requestedModel: null });
  assert.equal(first.ok, true);
  assert.equal(first.plan.route.credentialRef, ref);
  const resumed = resolveInferenceLaunchPlan({
    routes: {}, binding, requestedModel: null,
    existingConversation: { ...binding, inferenceRouteFingerprint: first.plan.fingerprint },
  });
  assert.equal(resumed.ok, true);
  assert.equal(resumed.plan.resumeSafe, true);
}

const accountBinding = { harness: "codex", inferenceRouteId: "native:pinned:codex" };
const accountPlan = resolveInferenceLaunchPlan({ routes: {}, binding: accountBinding, requestedModel: null });
assert.equal(accountPlan.ok, true);
assert.equal(accountPlan.plan.route.supportTier, "native-account");
assert.equal(accountPlan.plan.route.id, accountBinding.inferenceRouteId);

if (process.platform === "darwin") {
  const argument = "fixture's argument";
  const launcher = createCodexKeyLauncher(process.execPath, [
    "-e", "console.log(JSON.stringify(process.argv.slice(1)))", "--", argument,
  ]);
  try {
    for (const turn of [["exec", "--json"], ["exec", "resume", "fixture-session"]]) {
      const argv = JSON.parse(execFileSync(launcher.directory + "/codex", turn, { encoding: "utf8" }));
      assert.deepEqual(argv, [argument, ...codexKeyConfigArgs, ...turn]);
    }
  } finally {
    launcher.cleanup();
  }
  assert.equal(existsSync(launcher.directory), false);
}

const inherited: NodeJS.ProcessEnv = {
  NODE_ENV: "test",
  PATH: "/fixture",
  ANTHROPIC_AUTH_TOKEN: "fixture-token",
  ANTHROPIC_CUSTOM_HEADERS: "fixture-headers",
  CLAUDE_CODE_OAUTH_TOKEN: "fixture-oauth",
  CLAUDE_CODE_USE_BEDROCK: "1",
  ANTHROPIC_BASE_URL: "http://localhost",
};
assert.deepEqual(claudeApiKeyEnvironment(inherited, "fixture-selected"), {
  NODE_ENV: "test",
  PATH: "/fixture",
  ANTHROPIC_BASE_URL: "https://api.anthropic.com",
  ANTHROPIC_API_KEY: "fixture-selected",
});
assert.equal(inherited.ANTHROPIC_AUTH_TOKEN, "fixture-token", "other launches keep their own environment");

console.log("inference-launch-plan.test.ts: ok");
