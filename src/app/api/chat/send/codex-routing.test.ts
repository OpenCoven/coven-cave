// @ts-nocheck
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  CODEX_BOOTSTRAP_SCHEMAS,
  parseCodexStreamEvent,
  resolveCodexSchema,
} from "../../../../lib/codex-compatibility.ts";
import {
  buildCodexExecArgs,
  isSafeCodexResumeSessionId,
  prepareCodexChatRouting,
  resolveCodexChatRouting,
} from "./codex-routing.ts";

// ── Codex direct routing (cave-53iko.1) ─────────────────────────────────────
// `coven run codex --stream-json` remains the only transport for SSH, for
// unknown/prerelease/incapable CLIs, and for resumes the fresh CLI cannot
// honor over JSON. A verified local Codex selects the direct `exec --json`
// launch; routing NEVER blocks a chat.

const fullCapabilities = {
  jsonEvents: true,
  resume: true,
  model: true,
  sandbox: true,
  addDir: true,
  skipGitRepoCheck: true,
  color: true,
  resumeJson: true,
  resumeModel: true,
  resumeSkipGitRepoCheck: true,
  config: true,
  resumeConfig: true,
};

// SSH always keeps the remote Coven path — and never spends a probe on it.
let sshProbeCalls = 0;
const sshRouting = await prepareCodexChatRouting({
  harness: "codex",
  isSshRuntime: true,
  discover: async () => {
    sshProbeCalls += 1;
    return { report: { version: "0.145.0", capabilities: fullCapabilities }, sources: null };
  },
});
assert.equal(sshRouting.mode, "fallback", "SSH Codex keeps the remote Coven routing");
assert.equal(sshRouting.compatibilityDiagnostic, null, "the expected SSH fallback is not a compatibility notice");
assert.equal(sshProbeCalls, 0, "remote routing never starts a local capability probe");

// Non-Codex harnesses fall through silently.
const otherHarness = resolveCodexChatRouting({ harness: "claude", isSshRuntime: false, report: null });
assert.equal(otherHarness.mode, "fallback");
assert.equal(otherHarness.compatibilityDiagnostic, null);

// No probe result / null version → fallback with the probe-unavailable cause.
const unprobed = await prepareCodexChatRouting({
  harness: "codex",
  isSshRuntime: false,
  discover: async () => null,
});
assert.equal(unprobed.mode, "fallback");
assert.equal(unprobed.diagnosticCode, "probe-unavailable");
assert.match(unprobed.compatibilityDiagnostic, /Coven transport/);
const versionless = resolveCodexChatRouting({
  harness: "codex",
  isSshRuntime: false,
  report: { version: null, capabilities: { jsonEvents: false, resume: false } },
});
assert.equal(versionless.diagnosticCode, "probe-unavailable", "an unavailable runtime report stays a probe diagnostic");

// A prerelease build fails closed into the generic path until its protocol is
// conformance-tested.
const prerelease = resolveCodexChatRouting({
  harness: "codex",
  isSshRuntime: false,
  report: { version: "0.145.0-beta.1", capabilities: fullCapabilities },
});
assert.equal(prerelease.mode, "fallback");
assert.equal(prerelease.diagnosticCode, "unsupported-version");

// Unknown future versions have no verified schema.
const future = resolveCodexChatRouting({
  harness: "codex",
  isSshRuntime: false,
  report: { version: "9.9.9", capabilities: fullCapabilities },
});
assert.equal(future.mode, "fallback");
assert.equal(future.diagnosticCode, "unsupported-version");

// Missing --json support is a capability mismatch, never a blocked chat.
const noJson = resolveCodexChatRouting({
  harness: "codex",
  isSshRuntime: false,
  report: { version: "0.145.0", capabilities: { ...fullCapabilities, jsonEvents: false } },
});
assert.equal(noJson.mode, "fallback");
assert.equal(noJson.diagnosticCode, "capability-mismatch");

// A compatible local CLI selects the version-matched bootstrap schema.
const direct = await prepareCodexChatRouting({
  harness: "codex",
  isSshRuntime: false,
  discover: async () => ({
    report: { version: "0.145.0", capabilities: fullCapabilities },
    sources: [{ source: "builtin", schemas: CODEX_BOOTSTRAP_SCHEMAS }],
  }),
});
assert.equal(direct.mode, "direct");
assert.equal(direct.schema.id, "codex-jsonl-v1");
assert.equal(direct.compatibilityDiagnostic, null);
assert.equal(direct.selfChecked, false, "a shipped entry isn't Cave's own check");
const legacyDirect = resolveCodexChatRouting({
  harness: "codex",
  isSshRuntime: false,
  report: { version: "0.144.2", capabilities: fullCapabilities },
});
assert.equal(legacyDirect.mode, "direct");
assert.equal(legacyDirect.schema.id, "codex-jsonl-legacy-v1");

// A version Cave checked itself is used directly, and says so.
const checked = resolveCodexChatRouting({
  harness: "codex",
  isSshRuntime: false,
  report: { version: "0.180.0", capabilities: fullCapabilities },
  sources: [
    { source: "builtin", schemas: CODEX_BOOTSTRAP_SCHEMAS },
    { source: "self-check", schemas: [{ ...CODEX_BOOTSTRAP_SCHEMAS[0], maxVersionExclusive: undefined, minVersion: "0.180.0", maxVersion: "0.180.0" }] },
  ],
});
assert.equal(checked.mode, "direct");
assert.equal(checked.selfChecked, true);

// A crash while finding the CLI never blocks the chat.
const crashed = await prepareCodexChatRouting({
  harness: "codex",
  isSshRuntime: false,
  discover: async () => { throw new Error("no"); },
});
assert.equal(crashed.diagnosticCode, "probe-unavailable");

// Missing sources degrade to the shipped bootstrap schemas instead of losing
// the direct path.
const sourcelessDirect = await prepareCodexChatRouting({
  harness: "codex",
  isSshRuntime: false,
  discover: async () => ({ report: { version: "0.145.0", capabilities: fullCapabilities }, sources: null }),
});
assert.equal(sourcelessDirect.mode, "direct", "bootstrap schemas remain usable without sources");

// Resume gating: `codex exec resume` is a distinct argv contract.
const resumeCapable = resolveCodexChatRouting({
  harness: "codex",
  isSshRuntime: false,
  report: { version: "0.145.0", capabilities: fullCapabilities },
  resumeSessionId: "thread-abc123",
});
assert.equal(resumeCapable.mode, "direct", "a JSON-resume-capable CLI keeps the direct path on resumed turns");
const resumeIncapable = resolveCodexChatRouting({
  harness: "codex",
  isSshRuntime: false,
  report: { version: "0.145.0", capabilities: { ...fullCapabilities, resumeJson: false } },
  resumeSessionId: "thread-abc123",
});
assert.equal(resumeIncapable.mode, "fallback", "resuming without resume --json keeps this turn on the Coven path");
assert.equal(resumeIncapable.diagnosticCode, "resume-unsupported");
const unsafeResume = resolveCodexChatRouting({
  harness: "codex",
  isSshRuntime: false,
  report: { version: "0.145.0", capabilities: fullCapabilities },
  resumeSessionId: "--rm -rf",
});
assert.equal(unsafeResume.mode, "fallback", "an option-shaped resume token never becomes direct positional argv");
assert.equal(isSafeCodexResumeSessionId("thread-abc123"), true);
assert.equal(isSafeCodexResumeSessionId("-starts-with-dash"), false);
assert.equal(isSafeCodexResumeSessionId("has space"), false);
assert.equal(isSafeCodexResumeSessionId(""), false);

// ── Direct argv contract ─────────────────────────────────────────────────────

assert.deepEqual(
  buildCodexExecArgs({
    prompt: "--model evil positional prompt",
    resumeSessionId: null,
    capabilities: fullCapabilities,
    model: "gpt-5.6-sol",
    readOnly: true,
    addDirs: ["/granted/a", "/granted/b"],
  }),
  [
    "exec",
    "--json",
    "--model",
    "gpt-5.6-sol",
    "--sandbox",
    "read-only",
    "--add-dir",
    "/granted/a",
    "--add-dir",
    "/granted/b",
    "--skip-git-repo-check",
    "--color",
    "never",
    "--",
    "--model evil positional prompt",
  ],
  "fresh exec argv is capability-complete and the prompt stays positional behind --",
);

assert.deepEqual(
  buildCodexExecArgs({
    prompt: "hello",
    resumeSessionId: null,
    capabilities: { jsonEvents: true, resume: false },
    model: "gpt-5.6-sol",
    readOnly: true,
    addDirs: ["/granted/a"],
  }),
  ["exec", "--json", "--", "hello"],
  "flags the probed help contract never advertised are omitted entirely",
);

assert.deepEqual(
  buildCodexExecArgs({
    prompt: "continue please",
    resumeSessionId: "thread-abc123",
    capabilities: fullCapabilities,
    model: "gpt-5.6-sol",
    readOnly: true,
    addDirs: ["/granted/a"],
  }),
  [
    "exec",
    "resume",
    "thread-abc123",
    "--json",
    "--model",
    "gpt-5.6-sol",
    "--skip-git-repo-check",
    "--",
    "continue please",
  ],
  "resume argv uses only the resume-specific probed capabilities",
);

assert.deepEqual(
  buildCodexExecArgs({
    prompt: "continue please",
    resumeSessionId: "thread-abc123",
    capabilities: { ...fullCapabilities, resumeModel: false, resumeSkipGitRepoCheck: false },
    model: "gpt-5.6-sol",
    readOnly: false,
    addDirs: [],
  }),
  ["exec", "resume", "thread-abc123", "--json", "--", "continue please"],
  "a resume help contract without --model / --skip-git-repo-check omits both",
);

// ── Speed (#7104): `-c service_tier=<id>` ───────────────────────────────────
for (const [name, input, expected] of [
  ["a fresh launch", { resumeSessionId: null, serviceTier: "priority" }, ["service_tier=priority"]],
  ["a resumed launch", { resumeSessionId: "thread-abc123", serviceTier: "priority" }, ["service_tier=priority"]],
  ["Standard, by name", { resumeSessionId: null, serviceTier: "default" }, ["service_tier=default"]],
  ["a model with no speeds", { resumeSessionId: null, serviceTier: null }, []],
  ["a help contract without --config", { resumeSessionId: null, serviceTier: "priority", capabilities: { ...fullCapabilities, config: false } }, []],
  ["a value that isn't an id", { resumeSessionId: null, serviceTier: "fast; rm -rf /" }, []],
] as const) {
  assert.deepEqual(
    buildCodexExecArgs({ prompt: "go", capabilities: fullCapabilities, model: null, readOnly: false, addDirs: [], ...input })
      .filter((arg) => arg.includes("service_tier")),
    expected,
    name,
  );
}

// ── Thinking control (#5905): `-c model_reasoning_effort=<level>` ───────────
assert.deepEqual(
  buildCodexExecArgs({
    prompt: "think hard",
    resumeSessionId: null,
    capabilities: fullCapabilities,
    model: "gpt-5.6-sol",
    readOnly: false,
    addDirs: [],
    reasoningEffort: "xhigh",
  }),
  ["exec", "--json", "--model", "gpt-5.6-sol", "-c", "model_reasoning_effort=xhigh", "--skip-git-repo-check", "--color", "never", "--", "think hard"],
  "a validated Thinking pick rides a fresh launch as a config override",
);
assert.deepEqual(
  buildCodexExecArgs({
    prompt: "continue",
    resumeSessionId: "thread-abc123",
    capabilities: fullCapabilities,
    model: null,
    readOnly: false,
    addDirs: [],
    reasoningEffort: "low",
  }),
  ["exec", "resume", "thread-abc123", "--json", "-c", "model_reasoning_effort=low", "--skip-git-repo-check", "--", "continue"],
  "a resume launch carries the same override when its own help advertises --config",
);
assert.ok(
  !buildCodexExecArgs({
    prompt: "hello",
    resumeSessionId: null,
    capabilities: { ...fullCapabilities, config: false },
    model: null,
    readOnly: false,
    addDirs: [],
    reasoningEffort: "high",
  }).includes("-c"),
  "a help contract without --config omits the override entirely",
);
assert.ok(
  !buildCodexExecArgs({
    prompt: "hello",
    resumeSessionId: null,
    capabilities: fullCapabilities,
    model: null,
    readOnly: false,
    addDirs: [],
    reasoningEffort: "high; rm -rf /",
  }).some((arg) => arg.includes("model_reasoning_effort")),
  "the builder refuses a level that is not a bare lowercase word",
);

const defensiveResume = buildCodexExecArgs({
  prompt: "hello",
  resumeSessionId: "--rm",
  capabilities: fullCapabilities,
  model: null,
  readOnly: false,
  addDirs: [],
});
assert.equal(defensiveResume.includes("--rm"), false, "the builder itself refuses an option-shaped resume token");
assert.equal(defensiveResume[0], "exec");
assert.notEqual(defensiveResume[1], "resume");

// ── Fixture conformance: both checked-in Codex protocol fixtures map onto the
// exact event sequence the route renders (session → tools → text). ──────────

const expectedSequences = {
  "0.179.0": [
    { kind: "session", sessionId: "00000000-0000-4000-8000-000000000179" },
    { kind: "tool_end", id: "item_0", name: "shell_command", isError: false },
    { kind: "text", text: "CAVE_0179_CANARY" },
    { kind: "usage" },
  ],
  "0.145.0": [
    { kind: "session", sessionId: "thread-current" },
    { kind: "text", text: "Fixture assistant response." },
    { kind: "tool_start", id: "call-current", name: "Bash" },
    { kind: "tool_end", id: "call-current", name: "Bash", isError: false },
    { kind: "tool_start", id: "call-failed", name: "example.lookup" },
    { kind: "tool_end", id: "call-failed", name: "example.lookup", isError: true },
  ],
  "0.144.2": [
    { kind: "session", sessionId: "thread-legacy" },
    { kind: "tool_start", id: "call-legacy", name: "Bash" },
    { kind: "tool_end", id: "call-legacy", name: "Bash", isError: false },
  ],
};
for (const [version, expected] of Object.entries(expectedSequences)) {
  const resolution = resolveCodexSchema({ version, capabilities: fullCapabilities });
  assert.ok(resolution.ok, `${version} selects a schema for the fixture replay`);
  const fixture = await readFile(
    new URL(`../../../../lib/fixtures/codex/${version}-tool-lifecycle.jsonl`, import.meta.url),
    "utf8",
  );
  const events = fixture
    .split("\n")
    .filter(Boolean)
    .map((line) => parseCodexStreamEvent(JSON.parse(line), resolution.schema))
    .filter((event) => event && event.kind !== "ignored");
  assert.equal(events.length, expected.length, `${version} fixture yields ${expected.length} route-visible events`);
  expected.forEach((want, index) => {
    const got = events[index];
    for (const [key, value] of Object.entries(want)) {
      assert.deepEqual(got[key], value, `${version} fixture event ${index} ${key}`);
    }
  });
  assert.equal(events.some((event) => event.kind === "unknown"), false, `${version} fixture has no unknown shapes`);
}

console.log("codex-routing tests passed");

// ── Codex local mode (#6049) ────────────────────────────────────────────────
// `codex-ollama` and `codex-lmstudio` share the direct transport. They reach
// their server only through `-c` overrides, so a CLI that cannot take them on
// this turn's launch shape is a mismatch (the route then refuses the turn
// rather than falling back to the cloud Coven path).
{
  const report = { version: "0.145.0", capabilities: fullCapabilities };
  for (const harness of ["codex-ollama", "codex-lmstudio"]) {
    const direct = resolveCodexChatRouting({ harness, isSshRuntime: false, report });
    assert.equal(direct.mode, "direct", `${harness} uses the direct Codex transport`);
    const resumed = resolveCodexChatRouting({ harness, isSshRuntime: false, report, resumeSessionId: "01a15036-ed83-7243-9196-365e85754a1a" });
    assert.equal(resumed.mode, "direct", `${harness} resumes over the direct transport`);
  }
  const noConfig = resolveCodexChatRouting({
    harness: "codex-ollama", isSshRuntime: false, report: { version: "0.145.0", capabilities: { ...fullCapabilities, config: false } },
  });
  assert.equal(noConfig.mode, "fallback");
  assert.equal(noConfig.diagnosticCode, "capability-mismatch", "local mode needs `-c` on a fresh launch");
  const noResumeConfig = resolveCodexChatRouting({
    harness: "codex-lmstudio", isSshRuntime: false, report: { version: "0.145.0", capabilities: { ...fullCapabilities, resumeConfig: false } },
    resumeSessionId: "01a15036-ed83-7243-9196-365e85754a1a",
  });
  assert.equal(noResumeConfig.diagnosticCode, "capability-mismatch", "a local resume needs `-c` on `exec resume`");
  const cloudWithoutConfig = resolveCodexChatRouting({
    harness: "codex", isSshRuntime: false, report: { version: "0.145.0", capabilities: { ...fullCapabilities, config: false } },
  });
  assert.equal(cloudWithoutConfig.mode, "direct", "cloud Codex does not depend on `-c`");
  const sshLocal = resolveCodexChatRouting({ harness: "codex-ollama", isSshRuntime: true, report });
  assert.equal(sshLocal.mode, "fallback", "local mode never routes over SSH");

  const local = ["-c", 'web_search="disabled"', "-c", 'model_provider="ollama"'];
  assert.deepEqual(
    buildCodexExecArgs({ prompt: "hi", resumeSessionId: null, capabilities: fullCapabilities, model: "qwen3:8b", readOnly: false, addDirs: [], localConfigArgs: local }),
    ["exec", "--json", "--model", "qwen3:8b", ...local, "--skip-git-repo-check", "--color", "never", "--", "hi"],
    "a fresh local turn carries the provider and web-search overrides",
  );
  assert.deepEqual(
    buildCodexExecArgs({ prompt: "again", resumeSessionId: "01a15036-ed83-7243-9196-365e85754a1a", capabilities: fullCapabilities, model: "qwen3:8b", readOnly: true, addDirs: [], localConfigArgs: local }),
    ["exec", "resume", "01a15036-ed83-7243-9196-365e85754a1a", "--json", "--model", "qwen3:8b", ...local, "--skip-git-repo-check", "--", "again"],
    "a resumed local turn stays on the same provider",
  );
}

// Codex 0.180 lists its own options and calls `-c` deprecated. Resume has no
// speed option there, so that one value still goes through `-c`.
const listedOptions = { ...fullCapabilities, effort: true, serviceTier: true, resumeEffort: true, resumeServiceTier: false };
const controls = { prompt: "go", model: null, readOnly: false, addDirs: [], reasoningEffort: "high", serviceTier: "priority" };
const freshControls = buildCodexExecArgs({ ...controls, resumeSessionId: null, capabilities: listedOptions });
assert.deepEqual(freshControls.slice(2, 6), ["--effort", "high", "--service-tier", "priority"]);
assert.ok(!freshControls.includes("-c"), "no deprecated option when Codex lists its own");
assert.deepEqual(
  buildCodexExecArgs({ ...controls, resumeSessionId: "thread-abc123", capabilities: listedOptions }).slice(4, 8),
  ["--effort", "high", "-c", "service_tier=priority"],
);
const withoutConfig = { ...listedOptions, config: false, resumeConfig: false };
assert.deepEqual(
  buildCodexExecArgs({ ...controls, resumeSessionId: null, capabilities: withoutConfig }).slice(2, 6),
  ["--effort", "high", "--service-tier", "priority"],
  "both still work if Codex removes `-c`",
);
assert.ok(
  !buildCodexExecArgs({ ...controls, resumeSessionId: "thread-abc123", capabilities: withoutConfig }).join(" ").includes("priority"),
  "a speed Codex can't take is never sent",
);
