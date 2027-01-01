import assert from "node:assert/strict";
import { waitForFixtureMarker } from "../../../../lib/testing/chat-cli-fixture-files.ts";
import { readChatSse as readSse } from "../../../../lib/testing/chat-sse-response.ts";
import { mkdtemp, mkdir, readFile, rm, unlink, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";

// Exercise the Codex gate through the real route. The temporary Coven shim
// reports an unavailable Codex adapter and records every invocation, proving
// that a failed adapter probe cannot fall through to `coven run codex`.
const home = await mkdtemp(path.join(homedir(), "cave-codex-availability-"));
const bin = path.join(home, "bin");
const familiarWorkspace = path.join(home, "familiars", "opal");
const log = path.join(home, "coven-calls.jsonl");
await mkdir(bin, { recursive: true });
await mkdir(familiarWorkspace, { recursive: true });

const vaultEnv = Object.fromEntries(["COVEN_VAULT_FILE", "COVEN_CAVE_LOCAL_VAULT_FILE", "COVEN_CAVE_LOCAL_VAULT_KEY_FILE"].map(name => [name, process.env[name]]));
for (const name of Object.keys(vaultEnv)) process.env[name] = path.join(home, name);

const previousHome = process.env.COVEN_HOME;
const previousCaveHome = process.env.COVEN_CAVE_HOME;
const previousCovenBin = process.env.COVEN_BIN;
const previousCovenTestLog = process.env.COVEN_TEST_LOG;
const previousCovenTestMode = process.env.COVEN_TEST_MODE;
const previousCovenCancelReady = process.env.COVEN_TEST_CANCEL_READY;
const previousCodexBin = process.env.CODEX_BIN;
process.env.COVEN_HOME = home;
process.env.COVEN_CAVE_HOME = path.join(home, "cave");
process.env.COVEN_TEST_LOG = log;

// Every scenario in this file exercises the GENERIC `coven run codex`
// transport through the shim above. On a machine with a real Codex CLI on
// the discovered spawn PATH, direct codex routing can engage instead —
// bypassing the adapter gate entirely and spawning the real CLI on the test
// prompt (cave-evrsr: order/timing-dependent, since the capability probes
// race their timeout). Pin CODEX_BIN to an existing but unlaunchable fixture
// (mode-0644 file on POSIX, unconvertible .cmd on Windows — the same shape
// as cave-g3qar's fix in the sibling route-runtime-availability test) so the
// passive availability gate keeps the direct path off deterministically. A
// nonexistent override would not do: codexBin() falls back to PATH search.
const pinnedCodex = path.join(
  bin,
  process.platform === "win32" ? "codex-no-exec.cmd" : "codex-no-exec",
);
await writeFile(
  pinnedCodex,
  process.platform === "win32" ? "@echo off\r\nexit /b 0\r\n" : "#!/bin/sh\nexit 0\n",
  { mode: 0o644 },
);
process.env.CODEX_BIN = pinnedCodex;

const shimScript = path.join(bin, "coven.js");
const shim = [
  "const { appendFileSync } = require('node:fs');",
  "appendFileSync(process.env.COVEN_TEST_LOG, `${JSON.stringify(process.argv.slice(2))}\\n`);",
  "if (process.argv[2] === 'adapter' && process.argv[3] === 'list' && process.argv[4] === '--json') {",
  "  process.stdout.write(JSON.stringify([{ id: 'codex', executable: 'codex', available: ['key-wrapper', 'post-start', 'silent-exit', 'silent-stderr', 'auth-stderr', 'auth-key', 'result-auth-login', 'result-auth-key', 'result-error', 'result-config', 'result-cli-arguments', 'result-unknown', 'result-context-exit-0', 'result-error-exit-0', 'result-bare-exit', 'result-model-rejected', 'result-usage-limit', 'assistant-envelope', 'assistant-envelope-exit-1', 'assistant-envelope-multi', 'assistant-envelope-reasoning', 'cancel', 'cancel-partial-attention'].includes(process.env.COVEN_TEST_MODE) }]));",
  "  process.exit(0);",
  "}",
  "if (process.argv[2] === 'run' && process.argv[3] === '--help') {",
  "  process.stdout.write('  --model <model>  Forward a provider model id\\n');",
  "  process.exit(0);",
  "}",
  "if (process.argv[2] === 'run' && process.argv[3] === 'codex') {",
  "  if (process.env.COVEN_TEST_MODE === 'key-wrapper') {",
  "    const args = process.argv.includes('--continue') ? ['exec','resume','fixture'] : ['exec','fixture'];",
  "    const text = require('node:child_process').execFileSync('codex', args, { encoding:'utf8' }).trim();",
  "    const session_id = 'cave-key-wrapper-session';",
  "    for (const frame of [{type:'system',subtype:'init',session_id},{type:'assistant',message:{content:[{type:'text',text}]},session_id},{type:'result',subtype:'success',is_error:false,session_id}]) console.log(JSON.stringify(frame));",
  "    process.exit(0);",
  "  }",
  "  if (process.env.COVEN_TEST_MODE === 'silent-exit') process.exit(1);",
  "  if (process.env.COVEN_TEST_MODE === 'silent-stderr') { console.error('model gpt-5.6-sol is unsupported at /private/fixture/secret SYNTHETIC_PRIVATE_DIAGNOSTIC_SENTINEL'); process.exit(1); }",
  // Coven relays Codex's own failure reason in the result frame's `error`
  // and writes nothing to stderr. These match its real stream-json shape.
  "  const resultErrors = {",
  "    'result-auth-login': 'Not logged in. Run codex login. /private/fixture/secret',",
  "    'result-auth-key': 'Invalid API key: /private/fixture/secret',",
  "    'result-error': \"Codex ran out of room in the model's context window at /private/fixture/secret\",",
  "    'result-config': 'Codex exited with 1: Error loading configuration: TOML parse error at /private/fixture/secret SYNTHETIC_PRIVATE_DIAGNOSTIC_SENTINEL',",
  "    'result-cli-arguments': \"Codex exited with 2: error: unexpected argument '--private-fixture-option' found at /private/fixture/secret\",",
  "    'result-unknown': 'Codex exited with 1: failed reading /private/fixture/secret SYNTHETIC_PRIVATE_DIAGNOSTIC_SENTINEL',",
  "    'result-context-exit-0': \"Codex ran out of room in the model's context window at /private/fixture/secret\",",
  "    'result-error-exit-0': 'Codex failed reading /private/fixture/secret with ' + ['ghp', '1234567890abcdefghijklmnopqrstuv'].join('_'),",
  "    'result-bare-exit': 'Codex exited with 1',",
  "    'result-model-rejected': \"Codex exited with 1: The 'gpt-5.6-sol' model is not supported when using Codex with a ChatGPT account.\",",
  "    'result-usage-limit': \"Codex exited with 1: You've hit your usage limit. Upgrade to Pro or try again in 2 hours. /private/fixture/secret\",",
  "  };",
  "  if (Object.hasOwn(resultErrors, process.env.COVEN_TEST_MODE)) {",
  "    const session = `${process.env.COVEN_TEST_MODE}-session`;",
  "    const events = [",
  "      { type: 'system', subtype: 'init', model: 'gpt-5.6-sol', session_id: session },",
  "      { type: 'result', subtype: 'error_during_execution', is_error: true, num_turns: 1, session_id: session, harness_session_id: null, error: resultErrors[process.env.COVEN_TEST_MODE] },",
  "    ];",
  "    process.stdout.write(events.map((event) => JSON.stringify(event)).join('\\n') + '\\n');",
  "    process.exit(['result-error-exit-0','result-context-exit-0'].includes(process.env.COVEN_TEST_MODE) ? 0 : 1);",
  "  }",
  "  if (process.env.COVEN_TEST_MODE === 'auth-stderr') { console.error('Not logged in. Run `codex login` to continue. secret SYNTHETIC_PRIVATE_DIAGNOSTIC_SENTINEL'); process.exit(1); }",
  "  if (process.env.COVEN_TEST_MODE === 'auth-key') { console.error('Invalid API key for this familiar. secret SYNTHETIC_PRIVATE_DIAGNOSTIC_SENTINEL'); process.exit(1); }",
  "  if (process.env.COVEN_TEST_MODE === 'cancel') {",
  "    appendFileSync(process.env.COVEN_TEST_CANCEL_READY, 'started');",
  "    setInterval(() => {}, 1000);",
  "    return;",
  "  }",
  "  if (process.env.COVEN_TEST_MODE === 'cancel-partial-attention') {",
  "    process.stdout.write(JSON.stringify({ type: 'system', subtype: 'init', model: 'gpt-5.6-sol', session_id: 'cancelled-partial-attention-session' }) + '\\n');",
  "    process.stdout.write(JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text: 'Visible answer.\\n<coven:attent' }] }, session_id: 'cancelled-partial-attention-session' }) + '\\n');",
  "    appendFileSync(process.env.COVEN_TEST_CANCEL_READY, 'started');",
  "    setInterval(() => {}, 1000);",
  "    return;",
  "  }",
  "  if (process.env.COVEN_TEST_MODE === 'assistant-envelope' || process.env.COVEN_TEST_MODE === 'assistant-envelope-exit-1') {",
  "    const cleanupExit = process.env.COVEN_TEST_MODE === 'assistant-envelope-exit-1';",
  "    const events = [",
  "      { type: 'system', subtype: 'init', model: 'gpt-5.6-sol', session_id: cleanupExit ? 'coven-envelope-cleanup-session' : 'coven-envelope-session' },",
  "      { type: 'assistant', message: { content: [{ type: 'text', text: cleanupExit ? 'Coven envelope survives cleanup exit' : 'Coven envelope response' }] }, session_id: cleanupExit ? 'coven-envelope-cleanup-session' : 'coven-envelope-session' },",
  "      { type: 'result', subtype: 'success', is_error: false, session_id: cleanupExit ? 'coven-envelope-cleanup-session' : 'coven-envelope-session' },",
  "    ];",
  "    process.stdout.write(events.map((event) => JSON.stringify(event)).join('\\n') + '\\n');",
  "    process.exit(cleanupExit ? 1 : 0);",
  "  }",
  "  if (process.env.COVEN_TEST_MODE === 'assistant-envelope-multi') {",
  "    const events = [",
  "      { type: 'system', subtype: 'init', model: 'gpt-5.6-sol', session_id: 'coven-envelope-multi-session' },",
  "      { type: 'assistant', message: { content: [{ type: 'text', text: 'I saved the exact differences.' }] }, session_id: 'coven-envelope-multi-session' },",
  "      { type: 'assistant', message: { content: [{ type: 'text', text: 'I loaded the local skill.' }] }, session_id: 'coven-envelope-multi-session' },",
  "      { type: 'assistant', message: { content: [{ type: 'text', text: 'The comparison is blocked.' }] }, session_id: 'coven-envelope-multi-session' },",
  "      { type: 'result', subtype: 'success', is_error: false, session_id: 'coven-envelope-multi-session' },",
  "    ];",
  "    process.stdout.write(events.map((event) => JSON.stringify(event)).join('\\n') + '\\n');",
  "    process.exit(0);",
  "  }",
  "  if (process.env.COVEN_TEST_MODE === 'assistant-envelope-reasoning') {",
  "    const events = [",
  "      { type: 'system', subtype: 'init', model: 'gpt-5.6-sol', session_id: 'coven-envelope-reasoning-session' },",
  "      { type: 'assistant', message: { content: [{ type: 'text', text: '<reasoning>private notes <coven:attention reason=\"decision\" /></reasoning>\\nVisible answer.\\n<coven:attention reason=\"approval\" />' }] }, session_id: 'coven-envelope-reasoning-session' },",
  "      { type: 'result', subtype: 'success', is_error: false, session_id: 'coven-envelope-reasoning-session' },",
  "    ];",
  "    process.stdout.write(events.map((event) => JSON.stringify(event)).join('\\n') + '\\n');",
  "    process.exit(0);",
  "  }",
  "  process.stdout.write('unsupported harness `codex`');",
  "  process.exit(1);",
  "}",
  "process.exit(0);",
].join("\n");
await writeFile(shimScript, shim, { mode: 0o755 });

if (process.platform === "win32") {
  const shimBatch = path.join(bin, "coven.cmd");
  // covenLaunchCommand() resolves npm-style batch shims to `node <target>`.
  await writeFile(shimBatch, '"%~dp0\\coven.js" %*\r\n');
  process.env.COVEN_BIN = shimBatch;
} else {
  const shimExecutable = path.join(bin, "coven");
  await writeFile(shimExecutable, `#!/usr/bin/env node\n${shim}`, { mode: 0o755 });
  process.env.COVEN_BIN = shimExecutable;
}


async function clearFile(file: string) {
  await unlink(file).catch(() => undefined);
}

try {
  const { refreshCovenBin } = await import("@/lib/coven-bin");
  refreshCovenBin();
  const { saveConfig } = await import("@/lib/cave-config");
  const { loadConversation, saveConversation } = await import("@/lib/cave-conversations");
  const { createProject } = await import("@/lib/cave-projects");
  const { grantProjectToFamiliar } = await import("@/lib/project-permissions");
  const { requestChatStop } = await import("@/lib/server/chat-stop-registry");
  const { POST } = await import("./route.ts");
  await saveConfig({ familiars: { opal: { harness: "codex" } } });
  const project = await createProject({ name: "Codex availability fixture", root: familiarWorkspace });
  await grantProjectToFamiliar({ familiarId: "opal", projectId: project.id, source: "human", access: "write" });

  const response = await POST(new Request("http://localhost/api/chat/send", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ familiarId: "opal", prompt: "hello", projectRoot: familiarWorkspace }),
  }));
  const { body, events } = await readSse(response);
  const error = events.find((event) => event.kind === "error");
  assert.ok(error, "the unavailable adapter produces a structured error event");
  assert.equal(error.code, "runtime_missing");
  assert.match(error.message, /Codex CLI is unavailable to Coven/);
  assert.doesNotMatch(body, /installed but not authenticated|produced no output/i);
  assert.ok(!events.some((event) => event.kind === "assistant_chunk"));

  const calls = (await readFile(log, "utf8"))
    .trim()
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line));
  assert.ok(calls.some((args) => args.join(" ") === "adapter list --json"));
  assert.ok(
    !calls.some((args) => args[0] === "run" && args[1] === "codex" && args.includes("--stream-json")),
    "an unavailable Codex adapter must never start a model process",
  );

  const done = events.findLast((event) => event.kind === "done");
  assert.ok(done, "the no-spawn path still completes the stream");
  assert.equal(done.isError, true);
  if (done.sessionId) {
    const conversation = await loadConversation(done.sessionId);
    assert.equal((conversation?.turns ?? []).filter((turn) => turn.role === "assistant").length, 0);
  }

  // A successful probe cannot promise that Coven will keep its adapter
  // available forever. When the started process emits adapter evidence, the
  // route maps that evidence to the same actionable Codex state instead of
  // calling it an authentication or empty-output failure.
  process.env.COVEN_TEST_MODE = "post-start";
  const postStartResponse = await POST(new Request("http://localhost/api/chat/send", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ familiarId: "opal", prompt: "hello after probe", projectRoot: familiarWorkspace }),
  }));
  const { body: postStartBody, events: postStartEvents } = await readSse(postStartResponse);
  const postStartError = postStartEvents.find((event) => event.kind === "error");
  assert.ok(postStartError, "a started Coven adapter failure produces a structured error event");
  assert.equal(postStartError.code, "runtime_unlaunchable");
  assert.match(postStartError.message, /Codex adapter is unavailable or misconfigured in Coven/);
  assert.doesNotMatch(postStartBody, /installed but not authenticated|produced no output/i);
  assert.ok(!postStartEvents.some((event) => event.kind === "assistant_chunk"));

  const callsAfterStart = (await readFile(log, "utf8"))
    .trim()
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line));
  assert.ok(
    callsAfterStart.some((args) => args[0] === "run" && args[1] === "codex" && args.includes("--stream-json")),
    "the post-start fixture exercises a real Coven run after the availability probe passed",
  );

  // Coven's current Codex adapter emits its completed reply as a normal
  // stream-json assistant envelope.  The route must emit that text directly;
  // it is already structured assistant data and must not enter Codex's raw
  // transcript filter, which expects an interactive marker line first.
  process.env.COVEN_TEST_MODE = "assistant-envelope";
  const envelopeResponse = await POST(new Request("http://localhost/api/chat/send", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ familiarId: "opal", prompt: "decode Coven envelope", projectRoot: familiarWorkspace }),
  }));
  const { events: envelopeEvents } = await readSse(envelopeResponse);
  const envelopeChunks = envelopeEvents.filter((event) => event.kind === "assistant_chunk");
  assert.deepEqual(
    envelopeChunks.map((event) => event.text),
    ["Coven envelope response"],
    "a successful Coven Codex assistant envelope reaches the chat stream",
  );
  assert.equal(envelopeEvents.find((event) => event.kind === "error"), undefined);
  assert.equal(envelopeEvents.findLast((event) => event.kind === "done")?.isError, false);

  // The wrapper just proved it can answer an account-backed turn. A key
  // selection must refuse this fallback before another harness invocation.
  const countHarnessRuns = async () => (await readFile(log, "utf8"))
    .trim().split("\n").map(line => JSON.parse(line))
    .filter(args => args[0] === "run" && args[1] === "codex").length;
  const priorRuns = await countHarnessRuns();
  const keyFallback = await POST(new Request("http://localhost/api/chat/send", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ familiarId: "opal", prompt: "key mode", credentialMode: "api-key", projectRoot: familiarWorkspace }),
  }));
  assert.equal(keyFallback.status, 409);
  assert.equal((await keyFallback.json()).code, "inference_route_unavailable");
  assert.equal(await countHarnessRuns(), priorRuns);

  // Coven is only the outer launch vehicle. A post-response cleanup failure
  // cannot rewrite a completed assistant/result pair into a failed turn.
  process.env.COVEN_TEST_MODE = "assistant-envelope-exit-1";
  const cleanupExitResponse = await POST(new Request("http://localhost/api/chat/send", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ familiarId: "opal", prompt: "preserve completed envelope", projectRoot: familiarWorkspace }),
  }));
  const { events: cleanupExitEvents } = await readSse(cleanupExitResponse);
  assert.deepEqual(
    cleanupExitEvents.filter((event) => event.kind === "assistant_chunk").map((event) => event.text),
    ["Coven envelope survives cleanup exit"],
    "the complete assistant response survives a later non-zero Coven exit",
  );
  assert.equal(cleanupExitEvents.find((event) => event.kind === "error"), undefined);
  assert.equal(cleanupExitEvents.findLast((event) => event.kind === "done")?.isError, false);
  const cleanupExitConversation = await loadConversation("coven-envelope-cleanup-session");
  assert.equal(cleanupExitConversation?.turns.at(-1)?.text, "Coven envelope survives cleanup exit");
  assert.equal(cleanupExitConversation?.turns.at(-1)?.isError, false, "the persisted turn remains successful");

  // Coven emits each Codex agent_message as its own assistant envelope, with
  // no trailing newline. Joining them bare ran sentences together on screen
  // and in the saved turn ("differences.I loaded", #5945). The direct
  // `codex exec --json` path already ends each message with a newline.
  process.env.COVEN_TEST_MODE = "assistant-envelope-multi";
  {
    const { events } = await readSse(await POST(new Request("http://localhost/api/chat/send", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ familiarId: "opal", prompt: "keep message boundaries", projectRoot: familiarWorkspace }),
    })));
    assert.equal(events.findLast((event) => event.kind === "done")?.isError, false);
    const streamed = events.filter((event) => event.kind === "assistant_chunk").map((event) => event.text).join("");
    assert.equal(
      streamed,
      "I saved the exact differences.\nI loaded the local skill.\nThe comparison is blocked.",
      "consecutive Coven assistant envelopes stream with a newline between them",
    );
    const multiConversation = await loadConversation("coven-envelope-multi-session");
    assert.equal(
      multiConversation?.turns.at(-1)?.text,
      "I saved the exact differences.\nI loaded the local skill.\nThe comparison is blocked.",
      "the saved turn keeps the boundary between Codex messages",
    );
  }

  // A process can start successfully and still exit before Coven emits any
  // JSONL. That is neither an adapter-discovery failure nor evidence that
  // Codex is signed out. It must remain a structured runtime-process error
  // instead of fabricating the completed-but-empty authentication hint.
  process.env.COVEN_TEST_MODE = "assistant-envelope-reasoning";
  {
    const { events } = await readSse(await POST(new Request("http://localhost/api/chat/send", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        familiarId: "opal",
        prompt: "preserve reasoning on reload",
        projectRoot: familiarWorkspace,
        sessionId: "coven-envelope-reasoning-session",
        runId: "coven-envelope-reasoning-run",
      }),
    })));
    assert.equal(events.findLast((event) => event.kind === "done")?.isError, false);
    const reasoningConversation = await loadConversation("coven-envelope-reasoning-session");
    const reasoningTurn = reasoningConversation?.turns.at(-1);
    assert.equal(reasoningTurn?.text.trim(), "Visible answer.");
    assert.equal(reasoningTurn?.reasoning, undefined, "legacy tags do not designate a display-safe provider summary");
    assert.doesNotMatch(JSON.stringify(events), /private notes/, "unclassified content never crosses the SSE boundary");
    assert.equal(
      reasoningTurn?.responseMetadata?.attentionRequest?.reason,
      "approval",
      "only the visible attention marker should create a human attention request",
    );
    assert.doesNotMatch(reasoningTurn?.text ?? "", /<(?:thinking|reasoning)>|<coven:attention/);
    assert.doesNotMatch(reasoningTurn?.reasoning ?? "", /<(?:thinking|reasoning)>|<coven:attention/);
  }

  process.env.COVEN_TEST_MODE = "silent-exit";
  const silentExitSessionId = "silent-codex-session";
  const silentExitResponse = await POST(new Request("http://localhost/api/chat/send", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      familiarId: "opal",
      prompt: "silent child",
      modelOverride: "openai/gpt-5.6-sol",
      modelOverrideScope: "next-message",
      projectRoot: familiarWorkspace,
      sessionId: silentExitSessionId,
    }),
  }));
  const { body: silentExitBody, events: silentExitEvents } = await readSse(silentExitResponse);
  const silentExitError = silentExitEvents.find((event) => event.kind === "error");
  assert.ok(silentExitError, "a silent non-zero Codex exit produces a structured error event");
  assert.equal(silentExitError.code, "runtime_process_failed");
  assert.match(silentExitError.message, /Codex CLI exited with an error \(exit code 1\)/);
  assert.match(silentExitError.message, /did not emit an error message/);
  assert.doesNotMatch(silentExitBody, /installed but not authenticated|produced no output/i);
  assert.ok(!silentExitEvents.some((event) => event.kind === "assistant_chunk"));
  assert.deepEqual(
    silentExitEvents.find((event) => event.kind === "progress" && event.id === "runtime-process"),
    {
      kind: "progress",
      id: "runtime-process",
      label: "codex process failure",
      status: "error",
      detail: "Exit code 1; the runtime did not emit an error message.",
    },
    "silent exits retain a safe, concrete diagnostic without guessing at authentication",
  );
  const silentDone = silentExitEvents.findLast((event) => event.kind === "done");
  assert.equal(silentDone?.isError, true);
  assert.equal(silentDone?.responseMetadata?.confirmedModel, undefined);
  assert.equal(silentDone?.responseMetadata?.modelApplicationState, "pending");
  const silentConversation = await loadConversation(silentExitSessionId);
  const silentTurn = silentConversation?.turns.at(-1);
  assert.equal(silentTurn?.isError, true, "an existing conversation retains the failed run");
  assert.match(silentTurn?.text ?? "", /exit code 1/);
  assert.deepEqual(silentTurn?.progress?.find((step) => step.id === "runtime-process"), {
    id: "runtime-process",
    label: "codex process failure",
    status: "error",
    detail: "Exit code 1; the runtime did not emit an error message.",
    createdAt: silentTurn?.progress?.find((step) => step.id === "runtime-process")?.createdAt,
  });

  // Stderr may name a rejected model or contain local credentials and paths.
  // Cave persists only the fixed diagnostic shape rather than copying the
  // provider payload into chat, and treats the forwarded model as unverified.
  process.env.COVEN_TEST_MODE = "silent-stderr";
  const stderrExitResponse = await POST(new Request("http://localhost/api/chat/send", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      familiarId: "opal",
      prompt: "silent stderr",
      modelOverride: "openai/gpt-5.6-sol",
      modelOverrideScope: "next-message",
      projectRoot: familiarWorkspace,
    }),
  }));
  const { body: stderrExitBody, events: stderrExitEvents } = await readSse(stderrExitResponse);
  const stderrExitError = stderrExitEvents.find((event) => event.kind === "error");
  assert.match(stderrExitError?.message ?? "", /exit code 1/);
  assert.match(stderrExitError?.message ?? "", /diagnostic output, which Cave withheld/);
  assert.doesNotMatch(stderrExitBody, /SYNTHETIC_PRIVATE_DIAGNOSTIC_SENTINEL|ghp_|\/private\/fixture|unsupported at/i);
  assert.equal(stderrExitEvents.findLast((event) => event.kind === "done")?.responseMetadata?.confirmedModel, undefined);
  assert.equal(stderrExitEvents.findLast((event) => event.kind === "done")?.responseMetadata?.modelApplicationState, "pending");

  // A model from a provider Codex cannot route is refused at the boundary,
  // before Coven or Codex starts. Forwarding it used to launch the runtime and
  // report the provider's rejection as an opaque exit-1 process failure.
  process.env.COVEN_TEST_MODE = "assistant-envelope";
  {
    const callsBefore = (await readFile(log, "utf8")).trim().split("\n").filter(Boolean).length;
    const response = await POST(new Request("http://localhost/api/chat/send", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        familiarId: "opal",
        prompt: "claude model on a codex chat",
        modelOverride: "anthropic/claude-opus-5-5",
        modelOverrideScope: "next-message",
        projectRoot: familiarWorkspace,
      }),
    }));
    assert.equal(response.status, 400);
    const payload = await response.json();
    assert.equal(payload.code, "model_runtime_mismatch");
    assert.match(payload.error, /This chat runs on Codex, which only serves OpenAI models, so it cannot run anthropic\/claude-opus-5-5/);
    assert.equal(payload.modelApplicationState, "rejected");
    const callsAfter = (await readFile(log, "utf8")).trim().split("\n").filter(Boolean)
      .slice(callsBefore)
      .map((line) => JSON.parse(line));
    assert.ok(
      !callsAfter.some((args) => args[0] === "run"),
      `a provider mismatch must never start a Coven run: ${JSON.stringify(callsAfter)}`,
    );
  }

  // #7192: a chat keeps running on Codex after its familiar moves to Claude.
  // The familiar's Claude model can't run there, so Codex's own model answers,
  // and the turn says so, live and after a reload.
  {
    await saveConversation({
      sessionId: "moved-familiar-session", familiarId: "opal", harness: "codex", title: "Older Codex chat",
      createdAt: "2026-12-01T10:00:00.000Z", updatedAt: "2026-12-01T10:00:00.000Z", turns: [],
    });
    await saveConfig({ defaults: { model: "openai/gpt-5.5" }, familiars: { opal: { harness: "claude", model: "anthropic/claude-opus-5-6" } } });
    const callsBefore = (await readFile(log, "utf8")).trim().split("\n").filter(Boolean).length;
    const response = await POST(new Request("http://localhost/api/chat/send", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ familiarId: "opal", sessionId: "moved-familiar-session", prompt: "still there?", projectRoot: familiarWorkspace }),
    }));
    assert.equal(response.status, 200, "the message is sent, not refused");
    const { events } = await readSse(response);
    assert.ok(events.some((event) => event.kind === "assistant_chunk"), "Codex answers");
    const notice = events.find((event) => event.kind === "progress" && event.id === "model-replaced");
    assert.equal(notice?.status, "notice");
    assert.match(notice?.detail ?? "", /^Opus 5\.6 can’t run on Codex, so this chat now uses /);
    const run = (await readFile(log, "utf8")).trim().split("\n").filter(Boolean).slice(callsBefore)
      .map((line) => JSON.parse(line)).find((args) => args[0] === "run" && args[1] === "codex" && args.includes("--stream-json"));
    assert.ok(run, "Codex was started");
    assert.doesNotMatch(run.join(" "), /claude-opus|gpt-5\.5/, "neither the Claude model nor the stale Cave default is forwarded");
    const saved = await loadConversation(events.findLast((event) => event.kind === "done").sessionId);
    assert.ok(saved?.turns.some((turn) => turn.progress?.some((step) => step.id === "model-replaced")), "the saved chat keeps the notice");
    await saveConfig({ familiars: { opal: { harness: "codex", model: "" } } });
  }

  // Coven relays Codex's own failure reason in the result frame, not on
  // stderr. Cave must count it as runtime output (so the copy no longer
  // claims Codex was silent) while still withholding its contents.
  const postResultFailure = async (mode: string, prompt: string) => {
    process.env.COVEN_TEST_MODE = mode;
    return readSse(await POST(new Request("http://localhost/api/chat/send", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        familiarId: "opal",
        prompt,
        modelOverride: "openai/gpt-5.6-sol",
        modelOverrideScope: "next-message",
        projectRoot: familiarWorkspace,
      }),
    })));
  };
  const progressDetail = (events: Awaited<ReturnType<typeof readSse>>["events"], id: string) =>
    events.find((event) => event.kind === "progress" && event.id === id)?.detail;
  {
    const { body, events } = await postResultFailure("result-error", "relayed failure");
    const error = events.find((event) => event.kind === "error");
    assert.equal(error?.code, "runtime_process_failed");
    assert.equal(JSON.parse(progressDetail(events,"runtime-launch-diagnostics")).failure.exitCode,1);
    assert.match(error?.message ?? "", /reached its context limit/);
    assert.doesNotMatch(error?.message ?? "", /did not emit an error message/);
    assert.equal(
      progressDetail(events, "runtime-process"),
      "Exit code 1; runtime diagnostic output was withheld to protect local data.",
    );
    assert.equal(
      JSON.parse(progressDetail(events, "runtime-launch-diagnostics")).failure.emittedDiagnostic,
      true,
      "the support record no longer says Codex emitted nothing",
    );
    assert.doesNotMatch(body, /\/private\/fixture|context window/i, "the relayed reason is never rendered");
    assert.equal(JSON.parse(progressDetail(events,"runtime-launch-diagnostics")).failure.reason,"context_exhausted");
    assert.equal(events.findLast((event) => event.kind === "done")?.isError, true);
    assert.equal(events.findLast((event) => event.kind === "done")?.responseMetadata?.modelApplicationState, "pending");
  }
  const startupFailures: Array<[mode: string, reason: string, copy: RegExp]> = [
    ["result-config","configuration",/configuration could not be loaded/],
    ["result-cli-arguments","cli_arguments",/rejected its launch arguments/],
    ["result-unknown","unknown",/diagnostic output, which Cave withheld/],
    ["result-context-exit-0","context_exhausted",/reached its context limit/],
  ];
  for (const [mode,reason,copy] of startupFailures) {
    const {body,events} = await postResultFailure(mode,"controlled startup failure");
    const error = events.find(event=>event.kind==="error");
    assert.equal(error?.code,"runtime_process_failed");
    assert.match(error?.message??"",copy);
    assert.equal(JSON.parse(progressDetail(events,"runtime-launch-diagnostics")).failure.reason,reason);
    assert.doesNotMatch(body,/SYNTHETIC_PRIVATE_DIAGNOSTIC_SENTINEL|private-fixture-option|\/private\/fixture|TOML parse error/);
    const done=events.findLast(event=>event.kind==="done");
    assert.equal(done?.isError,true);
    const saved=await loadConversation(done.sessionId);
    assert.doesNotMatch(JSON.stringify(saved),/SYNTHETIC_PRIVATE_DIAGNOSTIC_SENTINEL|private-fixture-option|\/private\/fixture|TOML parse error/);
    assert.equal(saved?.turns.findLast(turn=>turn.role==="assistant")?.isError,true);
    if (mode === "result-config") {
      process.env.COVEN_TEST_MODE = "assistant-envelope";
      const retry = await readSse(await POST(new Request("http://localhost/api/chat/send", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          familiarId: "opal",
          sessionId: done.sessionId,
          prompt: "retry the controlled startup failure",
          modelOverride: "openai/gpt-5.6-sol",
          modelOverrideScope: "next-message",
          projectRoot: familiarWorkspace,
        }),
      })));
      const retryDone = retry.events.findLast((event) => event.kind === "done");
      assert.equal(retryDone?.isError, false);
      assert.equal(retryDone?.sessionId, done.sessionId, "retry retains the conversation identity");
      const retried = await loadConversation(done.sessionId);
      assert.ok(retried);
      const assistantTurns = retried.turns.filter((turn) => turn.role === "assistant");
      assert.deepEqual(assistantTurns.map((turn) => turn.isError), [true, false]);
      assert.match(assistantTurns[0].text, /configuration could not be loaded/);
      assert.equal(assistantTurns[1].text, "Coven envelope response");
      assert.equal(assistantTurns[1].responseMetadata?.forwardedModel, "openai/gpt-5.6-sol");
      assert.equal(progressDetail(retry.events, "runtime-launch-diagnostics"), undefined,
        "a successful retry does not inherit the first attempt's diagnostic");
    }
  }
  {
    // A relayed error that exits 0 (as an SSH run also does) skips the
    // process-failure path and reaches the empty-response diagnostic.
    // Only the fixed diagnostic-presence message may be streamed or saved,
    // never the relayed payload or any renderable-tail copy.
    const { body, events } = await postResultFailure("result-error-exit-0", "relayed failure, exit 0");
    assert.equal(events.find((event) => event.kind === "error")?.code, "harness_empty_response", "an empty reply offers setup recovery without misclassifying the process exit");
    assert.doesNotMatch(body, /\/private\/fixture|ghp_|failed reading/i, "the relayed reason is never rendered or persisted");
    const answer = events.filter((event) => event.kind === "assistant_chunk").map((event) => event.text).join("");
    assert.match(answer, /It reported a problem, but Cave keeps that text private/, "chat reports diagnostic presence without repeating its contents");
    const done = events.findLast((event) => event.kind === "done");
    assert.equal(done?.isError, true);
    const saved = await loadConversation(done.sessionId);
    assert.equal(saved?.turns.findLast((turn) => turn.role === "assistant")?.text, answer, "history retains the same fixed diagnostic as the live stream");
  }
  {
    // Coven's bare wrapper restates the exit code; it is not Codex output.
    const { events } = await postResultFailure("result-bare-exit", "bare wrapper");
    assert.match(events.find((event) => event.kind === "error")?.message ?? "", /did not emit an error message/);
    assert.equal(
      progressDetail(events, "runtime-process"),
      "Exit code 1; the runtime did not emit an error message.",
    );
  }
  {
    // A relayed model rejection must reach the model-state classifier
    // instead of leaving the selection "pending" with no explanation.
    const { body, events } = await postResultFailure("result-model-rejected", "relayed model rejection");
    assert.equal(events.find((event) => event.kind === "error")?.code, "runtime_process_failed");
    assert.equal(events.findLast((event) => event.kind === "done")?.responseMetadata?.modelApplicationState, "failed");
    assert.doesNotMatch(body, /ChatGPT account/, "the provider payload is not copied into chat");
  }
  {
    // #5938: a spent plan allowance is a model-switch recovery, not a process
    // failure and not a model rejection. The error names the model the send
    // asked for so Chat can exclude it; the provider's notice stays out.
    const { body, events } = await postResultFailure("result-usage-limit", "relayed usage limit");
    const errors = events.filter((event) => event.kind === "error");
    assert.equal(errors[0]?.code, "harness_usage_limit");
    assert.equal(errors[0]?.harness, "codex");
    assert.equal(errors[0]?.model, "openai/gpt-5.6-sol");
    assert.match(errors[0]?.message ?? "", /^Codex usage limit reached for openai\/gpt-5\.6-sol\.$/);
    assert.equal(errors.some((event) => event.code === "runtime_process_failed"), false, "the process-failure block does not also fire");
    assert.doesNotMatch(body, /Upgrade to Pro|2 hours|\/private\/fixture/, "the provider notice is not copied into chat");
    const done = events.findLast((event) => event.kind === "done");
    assert.equal(done?.isError, true);
    assert.equal(done?.responseMetadata?.modelApplicationState, "pending", "a quota is not a model rejection");
    assert.equal(done?.responseMetadata?.modelApplicationReason, "Usage limit reached for the selected model.");
  }
  for (const [mode, code] of [
    ["result-auth-login", "harness_auth_required"],
    ["result-auth-key", "harness_auth_configuration_required"],
  ]) {
    const { body, events } = await postResultFailure(mode, "relayed auth failure");
    const error = events.find((event) => event.kind === "error");
    assert.equal(error?.code, code, "relayed diagnostics produce the same recovery as stderr");
    assert.equal(error?.harness, "codex");
    assert.doesNotMatch(body, /\/private\/fixture|secret|Not logged in|Invalid API key/);
    assert.equal(events.findLast((event) => event.kind === "done")?.isError, true);
  }

  process.env.COVEN_TEST_MODE = "auth-stderr";
  const authResponse = await POST(new Request("http://localhost/api/chat/send", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ familiarId: "opal", prompt: "needs sign-in", projectRoot: familiarWorkspace }),
  }));
  const { body: authBody, events: authEvents } = await readSse(authResponse);
  assert.equal(authEvents.find((event) => event.kind === "error")?.code, "harness_auth_required");
  assert.equal(authEvents.find((event) => event.kind === "error")?.harness, "codex");
  assert.match(authEvents.find((event) => event.kind === "error")?.message ?? "", /Codex needs sign-in/);
  assert.doesNotMatch(authBody, /SYNTHETIC_PRIVATE_DIAGNOSTIC_SENTINEL|ghp_|secret|Not logged in/);
  assert.equal(authEvents.findLast((event) => event.kind === "done")?.isError, true);

  // A resumed conversation keeps its bound Codex runtime even if the familiar
  // default changes before the retry. The SSE recovery target must match it.
  const authSessionId = envelopeEvents.findLast((event) => event.kind === "done")?.sessionId;
  assert.ok(authSessionId && await loadConversation(authSessionId));
  await saveConfig({ familiars: { opal: { harness: "claude" } } });
  const resumedAuth = await POST(new Request("http://localhost/api/chat/send", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ familiarId: "opal", sessionId: authSessionId, prompt: "retry sign-in" }),
  }));
  const { events: resumedEvents } = await readSse(resumedAuth);
  assert.equal(resumedEvents.find((event) => event.kind === "error")?.code, "harness_auth_required");
  assert.equal(resumedEvents.find((event) => event.kind === "error")?.harness, "codex");
  await saveConfig({ familiars: { opal: { harness: "codex" } } });

  process.env.COVEN_TEST_MODE = "auth-key";
  const keyResponse = await POST(new Request("http://localhost/api/chat/send", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ familiarId: "opal", prompt: "key needs repair", projectRoot: familiarWorkspace }),
  }));
  const { body: keyBody, events: keyEvents } = await readSse(keyResponse);
  const keyError = keyEvents.find((event) => event.kind === "error");
  assert.equal(keyError?.code, "harness_auth_configuration_required");
  assert.equal(keyError?.harness, "codex");
  assert.match(keyError?.message ?? "", /familiar's Vault/);
  assert.doesNotMatch(keyBody, /SYNTHETIC_PRIVATE_DIAGNOSTIC_SENTINEL|ghp_|secret|Invalid API key/);

  // Stop is an expected interruption, not evidence that Coven or Codex
  // failed. Its child commonly closes with a null exit code after SIGTERM;
  // the route must preserve the user's cancelled turn without emitting a
  // runtime-process failure or failed progress state.
  const cancelReady = path.join(home, "cancel-ready");
  process.env.COVEN_TEST_MODE = "cancel";
  process.env.COVEN_TEST_CANCEL_READY = cancelReady;
  await clearFile(cancelReady);
  const cancelledSessionId = "cancelled-codex-session";
  const cancelledRunId = "cancelled-codex-run";
  const cancelResponse = await POST(new Request("http://localhost/api/chat/send", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      familiarId: "opal",
      prompt: "stop this silent Codex run",
      projectRoot: familiarWorkspace,
      sessionId: cancelledSessionId,
      runId: cancelledRunId,
    }),
  }));
  await waitForFixtureMarker(cancelReady);
  assert.equal(requestChatStop(cancelledRunId), true, "the explicit Stop registry signal reaches the live run");
  const { events: cancelledEvents } = await readSse(cancelResponse);
  assert.equal(
    cancelledEvents.find((event) => event.kind === "error"),
    undefined,
    "an explicit stop never emits an error event",
  );
  assert.equal(
    cancelledEvents.find((event) => event.kind === "progress" && event.status === "error"),
    undefined,
    `an explicit stop never creates failed progress state: ${JSON.stringify(cancelledEvents)}`,
  );
  const cancelledDone = cancelledEvents.findLast((event) => event.kind === "done");
  assert.equal(cancelledDone?.isError, false);
  const cancelledConversation = await loadConversation(cancelledSessionId);
  const cancelledTurn = cancelledConversation?.turns.at(-1);
  assert.equal(cancelledTurn?.role, "assistant");
  assert.equal(cancelledTurn?.text, "(cancelled)");
  assert.equal(cancelledTurn?.cancelled, true);
  assert.equal(cancelledTurn?.isError, false);

  // A cancelled streamed reply keeps the visible text that already reached the
  // user, but must hide any incomplete `<coven:attention` tail before it is
  // persisted and reloaded.
  process.env.COVEN_TEST_MODE = "cancel-partial-attention";
  await clearFile(cancelReady);
  const cancelledPartialRunId = "cancelled-partial-attention-run";
  const cancelPartialResponse = await POST(new Request("http://localhost/api/chat/send", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      familiarId: "opal",
      prompt: "stop after partial attention prefix",
      projectRoot: familiarWorkspace,
      sessionId: "cancelled-partial-attention-session",
      runId: cancelledPartialRunId,
    }),
  }));
  await waitForFixtureMarker(cancelReady);
  assert.equal(requestChatStop(cancelledPartialRunId), true);
  const { events: cancelledPartialEvents } = await readSse(cancelPartialResponse);
  const cancelledPartialDone = cancelledPartialEvents.findLast((event) => event.kind === "done");
  assert.equal(cancelledPartialDone?.isError, false);
  const cancelledPartialConversation = await loadConversation("cancelled-partial-attention-session");
  const cancelledPartialTurn = cancelledPartialConversation?.turns.at(-1);
  assert.equal(cancelledPartialTurn?.text, "Visible answer.\n");
  assert.equal(cancelledPartialTurn?.cancelled, true);
  assert.equal(cancelledPartialTurn?.isError, false);
  assert.doesNotMatch(cancelledPartialTurn?.text ?? "", /<coven:attention/);
  if (process.platform === "darwin") {
    const { setLocalEncryptedSecret, deleteLocalEncryptedSecret } = await import("@/lib/local-encrypted-vault");
    const { saveVaultMap } = await import("@/lib/vault");
    const detected = path.join(bin, "codex-detected");
    await writeFile(detected, [
      "#!" + process.execPath,
      "const args = process.argv.slice(2);",
      "if (args.includes('--version')) { console.log('codex-cli 0.177.0'); process.exit(0); }",
      "if (args.includes('--help')) { console.log('exec resume --json --sandbox --config --model'); process.exit(0); }",
      "if (!args.includes('model_provider=\"openai\"') || !args.includes('openai_base_url=\"https://api.openai.com/v1\"')) process.exit(2);",
      "const value = process.env.CODEX_API_KEY;",
      "if (args.some(arg => arg.includes(value))) process.exit(3);",
      "console.log(value === 'synthetic-provider-one' ? 'first receipt' : value === 'synthetic-provider-two' ? 'rotated receipt' : 'unexpected credential');",
    ].join("\n"), { mode: 0o700 });
    process.env.CODEX_BIN = detected;
    process.env.COVEN_TEST_MODE = "key-wrapper";
    saveVaultMap({ OPENAI_API_KEY: { storage: "encrypted", scope: ["opal"] } });
    const sendKey = async (selection: { credentialMode?: string; sessionId?: string }) => readSse(await POST(new Request("http://localhost/api/chat/send", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ familiarId: "opal", projectRoot: familiarWorkspace, prompt: "fixture", ...selection }),
    })));
    setLocalEncryptedSecret("OPENAI_API_KEY", "synthetic-provider-one");
    const first = await sendKey({ credentialMode: "api-key" });
    assert.match(first.body, /first receipt/);
    const sessionId = first.events.findLast(event => event.kind === "done").sessionId;
    setLocalEncryptedSecret("OPENAI_API_KEY", "synthetic-provider-two");
    const resumed = await sendKey({ sessionId });
    assert.match(resumed.body, /rotated receipt/);
    const saved = await loadConversation(sessionId);
    assert.equal(saved?.inferenceRouteId, "chat-key:codex");
    assert.doesNotMatch(JSON.stringify(saved) + first.body + resumed.body, /synthetic-provider-(one|two)/);
    deleteLocalEncryptedSecret("OPENAI_API_KEY");
    const removed = await sendKey({ sessionId });
    assert.equal(removed.events.find(event => event.kind === "error")?.code, "harness_auth_configuration_required");
  }
} finally {
  for (const [name, value] of Object.entries(vaultEnv)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  if (previousHome === undefined) delete process.env.COVEN_HOME;
  else process.env.COVEN_HOME = previousHome;
  if (previousCaveHome === undefined) delete process.env.COVEN_CAVE_HOME;
  else process.env.COVEN_CAVE_HOME = previousCaveHome;
  if (previousCovenBin === undefined) delete process.env.COVEN_BIN;
  else process.env.COVEN_BIN = previousCovenBin;
  if (previousCovenTestLog === undefined) delete process.env.COVEN_TEST_LOG;
  else process.env.COVEN_TEST_LOG = previousCovenTestLog;
  if (previousCovenTestMode === undefined) delete process.env.COVEN_TEST_MODE;
  else process.env.COVEN_TEST_MODE = previousCovenTestMode;
  if (previousCovenCancelReady === undefined) delete process.env.COVEN_TEST_CANCEL_READY;
  else process.env.COVEN_TEST_CANCEL_READY = previousCovenCancelReady;
  if (previousCodexBin === undefined) delete process.env.CODEX_BIN;
  else process.env.CODEX_BIN = previousCodexBin;
  await rm(home, { recursive: true, force: true });
}

console.log("route-codex-runtime-availability.integration.test.ts: ok");
