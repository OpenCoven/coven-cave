import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import {
  clearCliRuntimeModelCache,
  listCliRuntimeModels,
  normalizeCliRuntimeModels,
} from "./cli-runtime-models.ts";

assert.deepEqual(normalizeCliRuntimeModels("codex", [
  { model: "gpt-6.2-sol", displayName: "GPT-6.2 Sol", hidden: false },
  { model: "gpt-6.2-astra", displayName: "GPT-6.2 Astra", hidden: false },
  { model: "gpt-6.1-terra", displayName: "GPT-6.1 Terra", hidden: false },
  { model: "gpt-6-luna", displayName: "GPT-6 Luna", hidden: false },
  { model: "hidden", hidden: true },
  { model: "old", upgrade: "gpt-6.1-sol" },
  { model: "retired", upgradeInfo: { retirementAt: 1 } },
  { model: "unsafe\nmodel" },
  { model: "gpt-6.1-sol" },
]), [
  { id: "openai/gpt-6.2-sol", label: "GPT-6.2 Sol" },
  { id: "openai/gpt-6.2-astra", label: "GPT-6.2 Astra" },
  { id: "openai/gpt-6.1-terra", label: "GPT-6.1 Terra" },
  { id: "openai/gpt-6-luna", label: "GPT-6 Luna" },
]);
assert.deepEqual(normalizeCliRuntimeModels("claude", [
  { value: "default", resolvedModel: "claude-opus-5-5", displayName: "Default (recommended)" },
  { value: "opus", resolvedModel: "claude-opus-5-5", displayName: "Opus 5.5" },
  { value: "haiku", resolvedModel: "claude-haiku-4-5-20251001", displayName: "Haiku 4.5" },
  { value: "unresolved-alias", displayName: "Alias" },
]), [
  { id: "anthropic/claude-opus-5-5", label: "Opus 5.5", runtimeDefault: true },
  { id: "anthropic/claude-haiku-4-5-20251001", label: "Haiku 4.5" },
]);

// Reported reasoning levels travel per model; a CLI whose list carries none
// leaves the field off (unknown), and the runtime's default row is marked.
assert.deepEqual(normalizeCliRuntimeModels("codex", [
  { model: "gpt-6.3-astra", displayName: "GPT-6.3 Astra", isDefault: true, defaultReasoningEffort: "medium",
    supportedReasoningEfforts: [{ reasoningEffort: "low" }, { reasoningEffort: "medium" }, { reasoningEffort: "ultra" }, { reasoningEffort: "bogus" }] },
  { model: "gpt-6-luna", displayName: "GPT-6 Luna", defaultReasoningEffort: "xhigh", supportedReasoningEfforts: ["low", "high"] },
]), [
  { id: "openai/gpt-6.3-astra", label: "GPT-6.3 Astra", efforts: ["low", "medium", "ultra"], defaultEffort: "medium", runtimeDefault: true },
  { id: "openai/gpt-6-luna", label: "GPT-6 Luna", efforts: ["low", "high"] },
]);
assert.deepEqual(normalizeCliRuntimeModels("claude", [
  { value: "default", resolvedModel: "claude-opus-5-5", displayName: "Default (recommended)", supportsEffort: true, supportedEffortLevels: ["low", "medium", "high", "xhigh", "max"] },
  { value: "opus", resolvedModel: "claude-opus-5-5", displayName: "Opus 5.5", supportsEffort: true, supportedEffortLevels: ["low", "medium", "high", "xhigh", "max"] },
  { value: "haiku", resolvedModel: "claude-haiku-4-5-20251001", displayName: "Haiku 4.5", supportsThinkingOff: true },
]), [
  { id: "anthropic/claude-opus-5-5", label: "Opus 5.5", efforts: ["low", "medium", "high", "xhigh", "max"], runtimeDefault: true },
  { id: "anthropic/claude-haiku-4-5-20251001", label: "Haiku 4.5", efforts: [] },
]);

// So do the speeds Codex lists (#7104). Standard is Cave's own entry, and a
// model that lists no other speed carries none.
assert.deepEqual(normalizeCliRuntimeModels("codex", [
  { model: "gpt-6.3-astra", displayName: "GPT-6.3 Astra", defaultServiceTier: null,
    serviceTiers: [{ id: "priority", name: "Fast", description: "2x speed, increased usage" }, { id: "default", name: "Standard", description: "" }, { id: "bad id", name: "Bad", description: "" }] },
  { model: "gpt-6-luna", displayName: "GPT-6 Luna", serviceTiers: [] },
]), [
  { id: "openai/gpt-6.3-astra", label: "GPT-6.3 Astra", speeds: [{ id: "priority", name: "Fast", description: "2x speed, increased usage" }] },
  { id: "openai/gpt-6-luna", label: "GPT-6 Luna" },
]);

// Claude Code marks each model that supports fast mode (`supportsFastMode`,
// "Whether this model supports fast mode", 2.1.358). Anything but true is no.
assert.deepEqual(normalizeCliRuntimeModels("claude", [
  { value: "opus", resolvedModel: "claude-opus-5-5", displayName: "Opus 5.5", supportsFastMode: true },
  { value: "sonnet", resolvedModel: "claude-sonnet-5-6", displayName: "Sonnet 5.6", supportsFastMode: false },
  { value: "haiku", resolvedModel: "claude-haiku-5-5", displayName: "Haiku 5.5", supportsFastMode: "yes" },
]), [
  { id: "anthropic/claude-opus-5-5", label: "Opus 5.5", speeds: [{ id: "fast-mode", name: "Fast" }] },
  { id: "anthropic/claude-sonnet-5-6", label: "Sonnet 5.6" },
  { id: "anthropic/claude-haiku-5-5", label: "Haiku 5.5" },
]);

const methods: string[] = [];
const signals: string[] = [];
let spawns = 0;
let primaryModel = "gpt-6.1-sol";
let emptyList = false;
const spawnImpl = ((_command: string, _args: string[], options: { env: NodeJS.ProcessEnv }) => {
  spawns++;
  assert.equal(options.env.TEST_SCOPE, "a");
  const child = Object.assign(new EventEmitter(), {
    stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(),
    kill(signal: string) { signals.push(signal); queueMicrotask(() => child.emit("close", 0)); return true; },
  });
  child.stdin.on("data", (bytes) => {
    const request = JSON.parse(String(bytes));
    methods.push(request.method ?? request.request.subtype);
    let response;
    if (request.method === "initialized") return;
    if (request.method === "initialize") response = { id: request.id, result: {} };
    else if (request.method === "model/list") response = {
      id: request.id,
      result: {
        data: emptyList ? [] : [{ model: request.params.cursor ? "gpt-6-astra" : primaryModel }],
        nextCursor: emptyList || request.params.cursor ? null : "page-2",
      },
    };
    else response = { type: "control_response", response: {
      subtype: "success", request_id: request.request_id,
      response: { models: [{ value: "opus", resolvedModel: "claude-opus-5-5" }] },
    } };
    queueMicrotask(() => {
      const frame = Buffer.from(JSON.stringify(response) + "\n");
      child.stdout.write(frame.subarray(0, 13));
      child.stdout.write(frame.subarray(13));
    });
  });
  return child;
}) as unknown as typeof import("node:child_process").spawn;
const dependencies = { spawnImpl, scopedEnv: () => ({ TEST_SCOPE: "a", NODE_ENV: "test" as const }),
  launch: () => ({ command: "fixture", args: [] }) };
clearCliRuntimeModelCache();
const [first, joined] = await Promise.all([
  listCliRuntimeModels("codex", "sage", dependencies),
  listCliRuntimeModels("codex", "sage", dependencies),
]);
assert.equal(spawns, 1, "same-scope concurrent requests share one probe");
assert.deepEqual(first.models.map((m) => m.id), ["openai/gpt-6.1-sol", "openai/gpt-6-astra"]);
assert.deepEqual(joined, first);
assert.deepEqual(methods, ["initialize", "initialized", "model/list", "model/list"]);
assert.equal((await listCliRuntimeModels("codex", "sage", dependencies)).provenance, "cached");
await listCliRuntimeModels("codex", "nova", dependencies);
assert.equal(spawns, 2, "familiar scopes do not share cached inventories");
assert.deepEqual((await listCliRuntimeModels("claude", "sage", dependencies)).models,
  [{ id: "anthropic/claude-opus-5-5", label: "claude-opus-5-5" }]);
primaryModel = "gpt-7-sol";
const updated = await listCliRuntimeModels("codex", "sage", { ...dependencies, forceRefresh: true });
assert.equal(updated.provenance, "live");
assert.deepEqual(updated.models.map(model => model.id), ["openai/gpt-7-sol", "openai/gpt-6-astra"]);
assert.deepEqual((await listCliRuntimeModels("codex", "sage", dependencies)).models, updated.models);
assert.ok(signals.every((signal) => signal === "SIGTERM"));

clearCliRuntimeModelCache();
const unavailable = await listCliRuntimeModels("codex", null, {
  ...dependencies,
  spawnImpl: (() => { throw new Error("missing CLI"); }) as never,
});
assert.deepEqual(unavailable, { models: [], provenance: "unavailable" }, "failure never restores stale models");

// A probe that succeeds and lists nothing is live and empty, which the route
// reports as "no models". It must stay distinct from a failed probe above.
clearCliRuntimeModelCache();
emptyList = true;
const empty = await listCliRuntimeModels("codex", "sage", dependencies);
assert.deepEqual(empty, { models: [], provenance: "live" }, "an empty model/list is a live answer, not a failure");
const spawnsAfterEmpty = spawns;
await listCliRuntimeModels("codex", "sage", dependencies);
assert.equal(spawns, spawnsAfterEmpty + 1, "an empty list is never cached");
emptyList = false;

for (const mode of ["timeout", "malformed", "oversized", "repeated-cursor", "broken-stdin"] as const) {
  clearCliRuntimeModelCache();
  let killed = false;
  const brokenSpawn = (() => {
    const child = Object.assign(new EventEmitter(), {
      stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(),
      kill() { killed = true; queueMicrotask(() => child.emit("close", 0)); return true; },
    });
    child.stdin.on("data", (bytes) => {
      const request = JSON.parse(String(bytes));
      queueMicrotask(() => {
        if (mode === "malformed") child.stdout.write("not json\n");
        if (mode === "oversized") child.stdout.write("x".repeat(2049));
        if (mode === "broken-stdin") child.stdin.emit("error", new Error("EPIPE"));
        if (mode === "repeated-cursor" && request.id) child.stdout.write(JSON.stringify({
          id: request.id, result: request.method === "initialize" ? {} : { data: [], nextCursor: "same" },
        }) + "\n");
      });
    });
    return child;
  }) as unknown as typeof import("node:child_process").spawn;
  const result = await listCliRuntimeModels("codex", null, {
    ...dependencies, spawnImpl: brokenSpawn, timeoutMs: 50, maxBytes: 2048,
  });
  assert.deepEqual(result, unavailable, `${mode} fails closed with no partial inventory`);
  assert.equal(killed, true, `${mode} terminates its probe`);
}
// A successful protocol response may contain no selectable models. It must
// remain retryable immediately after runtime setup or sign-in changes.
for (const runtime of ["codex", "claude"] as const) {
  for (const firstRows of [[], [{ model: "hidden", hidden: true, value: "unresolved-alias" }]]) {
    clearCliRuntimeModelCache();
    let attempts = 0;
    const recoverySpawn = (() => {
      const attempt = ++attempts;
      const child = Object.assign(new EventEmitter(), {
        stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(),
        kill() { queueMicrotask(() => child.emit("close", 0)); return true; },
      });
      child.stdin.on("data", (bytes) => {
        const request = JSON.parse(String(bytes));
        if (request.method === "initialized") return;
        const models = attempt === 1 ? firstRows : runtime === "codex"
          ? [{ model: "gpt-6-astra" }]
          : [{ value: "opus", resolvedModel: "claude-opus-5-5" }];
        const frame = runtime === "codex"
          ? { id: request.id, result: request.method === "initialize" ? {} : { data: models, nextCursor: null } }
          : { type: "control_response", response: { subtype: "success", request_id: request.request_id, response: { models } } };
        queueMicrotask(() => child.stdout.write(JSON.stringify(frame) + "\n"));
      });
      return child;
    }) as unknown as typeof import("node:child_process").spawn;
    const recoveryDeps = { ...dependencies, spawnImpl: recoverySpawn };
    assert.deepEqual((await listCliRuntimeModels(runtime, "retry", recoveryDeps)).models, []);
    const retry = await listCliRuntimeModels(runtime, "retry", recoveryDeps);
    assert.equal(attempts, 2, `${runtime} retries an empty or filtered catalog immediately`);
    assert.equal(retry.provenance, "live");
    assert.equal(retry.models.length, 1);
  }
}
console.log("cli-runtime-models.test.ts: ok");
