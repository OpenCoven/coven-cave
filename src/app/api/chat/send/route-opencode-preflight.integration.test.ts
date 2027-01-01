import assert from "node:assert/strict";
import { readChatSse as readSse } from "../../../../lib/testing/chat-sse-response.ts";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";

// OpenCode preflight (#3862), exercised through the real route:
//
//   1. A prompt larger than Windows' command-line limit, with multiline and
//      shell-hostile data, survives preflight and launch over stdin. The gate
//      never consults it, and argv remains option-only.
//   2. A CLI that starts and exits non-zero keeps its existing error
//      classification: it is never reported as a missing install, and its
//      diagnostic turn is persisted (unlike launch failures, which persist
//      nothing).
//
// Two route scenarios are deliberately absent, both for the same reason:
// OpenCode launches by BARE NAME inside openCodeSpawnEnv()'s augmented PATH
// (Homebrew, ~/.local/bin, …), so on any machine with OpenCode installed a
// fixture cannot make it disappear (missing) and execvp's PATH search skips a
// planted non-executable candidate and finds the real install (EACCES race).
// The missing classification and remediation copy are unit-covered in
// src/lib/opencode-bin.test.ts; the route's no-spawn mechanics for
// runtime_missing and the post-gate spawn-failure race fallback are proven
// behaviorally in route-runtime-availability.integration.test.ts (grok pins
// its launch to an absolute path, so both failures are deterministic there),
// and OpenCode's value-free launch-failure copy on that shared fallback is
// pinned by harness-routing-opencode.test.ts.
const home = await mkdtemp(path.join(homedir(), "cave-opencode-preflight-"));
const bin = path.join(home, "bin");
const familiarWorkspace = path.join(home, "familiars", "opal");
await mkdir(bin, { recursive: true });
await mkdir(familiarWorkspace, { recursive: true });

const previousHome = process.env.COVEN_HOME;
const previousCaveHome = process.env.COVEN_CAVE_HOME;
const previousPath = process.env.PATH;
process.env.COVEN_HOME = home;
process.env.COVEN_CAVE_HOME = path.join(home, "cave");
process.env.PATH = `${bin}${path.delimiter}${previousPath ?? ""}`;

// Exceed CreateProcess' 32,767-character command-line ceiling before Cave adds
// identity and runtime context. Newlines, Unicode, quotes, and backslashes must
// remain byte-for-byte data rather than being reinterpreted by a launcher.
const hostilePrompt = `${"x".repeat(40_000)}
review 😀
quotes: "double" 'single'
slashes: C:\\Program Files\\OpenCode\\bin
shell: ; rm -rf ~ | $(evil) && echo "%PATH%" > pwned <'quote\``;
assert.ok(
  Buffer.byteLength(hostilePrompt, "utf8") > 40_000,
  "the fixture must stay above Windows' command-line limit",
);
const signedOutPrompt = "FAIL_AUTH_EXIT";
const failPrompt = "FAIL_OTHER_EXIT";
const outcomeCallLog = path.join(home, "outcome-calls.log");

// The shim is a Node script behind the same launcher shape npm installs use
// (shell wrapper on POSIX, parsed `.cmd` on Windows), so it can reflect the
// exact stdin and argv it received back through OpenCode's JSON event protocol
// without any shell re-parsing.
const shimScript = path.join(bin, "opencode-shim.mjs");
await writeFile(shimScript, [
  "import { appendFileSync } from 'node:fs';",
  "const args = process.argv.slice(2);",
  "if (args[0] === \"--version\") { console.log(\"1.2.3\"); process.exit(0); }",
  "if (args[0] === \"run\" && args[1] === \"--help\") {",
  "  console.log(\"  --format <format>  Output format: text, json\");",
  "  console.log(\"  --session <id>     Session to continue\");",
  "  console.log(\"  --model <id>       Model to use\");",
  "  process.exit(0);",
  "}",
  "if (args[0] !== \"run\" || args[1] !== \"--format\" || args[2] !== \"json\") process.exit(9);",
  "let input = \"\";",
  "process.stdin.setEncoding(\"utf8\");",
  "for await (const chunk of process.stdin) input += chunk;",
  "if (input.includes(\"FAIL_AUTH_EXIT\")) {",
  "  console.error(\"opencode: authentication required for provider\");",
  "  process.exit(3);",
  "}",
  "if (input.includes(\"FAIL_OTHER_EXIT\")) {",
  "  console.error(\"opencode: provider closed the stream\");",
  "  process.exit(3);",
  "}",
  "if (input.includes('TOOL_OUTCOME_FIXTURE')) {",
  `  appendFileSync(${JSON.stringify(outcomeCallLog)}, 'turn\\n');`,
  "  const emit = (event) => console.log(JSON.stringify(event));",
  "  const tool = (id, status, output, sessionID = 'native_outcome_session') => emit({ type: 'tool_use', sessionID, part: { type: 'tool', id, tool: 'bash', state: { status, input: { command: 'pwd' }, output } } });",
  "  tool('finished', 'pending', 'PRIVATE_PENDING_PREVIEW');",
  "  tool('finished', 'running', 'PRIVATE_RUNNING_PREVIEW');",
  "  tool('finished', 'completed', 'safe outcome');",
  "  tool('unresolved', 'running', 'PRIVATE_RUNNING_PREVIEW');",
  "  tool('unresolved', 'future-state', 'PRIVATE_UNKNOWN_OUTCOME', 'forged_native_session');",
  "  tool('unresolved', 'completed', 'PRIVATE_QUARANTINED_RESULT');",
  "  emit({ type: 'text', sessionID: 'native_outcome_session', part: { type: 'text', text: 'Answer remains available.' } });",
  "  process.exit(0);",
  "}",
  "console.log(JSON.stringify({ type: \"text\", sessionID: \"native_preflight_session\", part: { type: \"text\", text: `STDIN:${input}@ARGC=${args.length}@ARGS=${JSON.stringify(args)}@` } }));",
].join("\n"));

const executable = process.platform === "win32" ? "opencode.cmd" : "opencode";
const shimPath = path.join(bin, executable);
const launcher = process.platform === "win32"
  ? '"%dp0%\\node.exe" "%dp0%\\opencode-shim.mjs" %*\r\n'
  : "#!/bin/sh\nexec node \"$(dirname \"$0\")/opencode-shim.mjs\" \"$@\"";
await writeFile(shimPath, launcher, { mode: 0o755 });


try {
  // Other route modules can initialize Cave's augmented PATH before this
  // fixture installs its shim. Reset that process-local cache so the gate and
  // the spawned turn resolve the same temporary OpenCode executable.
  const { refreshCovenBin } = await import("@/lib/coven-bin");
  refreshCovenBin();
  const { saveConfig } = await import("@/lib/cave-config");
  const { loadConversation } = await import("@/lib/cave-conversations");
  const { createProject } = await import("@/lib/cave-projects");
  const { grantProjectToFamiliar } = await import("@/lib/project-permissions");
  const { POST } = await import("./route.ts");
  const { subscribeRunStream } = await import("@/lib/server/chat-stream-buffer");
  await saveConfig({ familiars: { opal: { harness: "opencode" } } });
  const project = await createProject({ name: "Preflight fixture", root: familiarWorkspace });
  await grantProjectToFamiliar({ familiarId: "opal", projectId: project.id, source: "human", access: "write" });

  const send = (prompt: string, extra = {}) => POST(new Request("http://localhost/api/chat/send", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ familiarId: "opal", prompt, projectRoot: familiarWorkspace, ...extra }),
  }));

  // Scenario 1 — a large hostile prompt is stdin data through preflight AND
  // launch, while argv remains a small option-only command line.
  {
    const { events } = await readSse(await send(hostilePrompt));
    const chunks = events
      .filter((event) => event.kind === "assistant_chunk")
      .map((event) => event.text)
      .join("");
    assert.equal(
      chunks.includes(hostilePrompt),
      true,
      "the spawned CLI received the large multiline prompt verbatim over stdin",
    );
    assert.equal(
      chunks.includes("@ARGC=3@ARGS=[\"run\",\"--format\",\"json\"]@"),
      true,
      "the spawned CLI receives only OpenCode options in argv",
    );
    assert.ok(
      !events.some((event) => event.kind === "error"),
      "a ready runner with a hostile prompt launches without availability errors",
    );
  }

  {
    const { events } = await readSse(await send("identity fixture", { modelOverride: "openai/gpt-6.1-sol", modelOverrideScope: "next-message" }));
    const done = events.findLast((event) => event.kind === "done");
    assert.deepEqual(done.responseMetadata?.runtimeIdentity, { schemaVersion: 1, harness: "opencode", version: "1.2.3", model: null,
      activity: { schemaVersion: 1, path: "direct", tools: "supported", reasoning: "unsupported" } });
    assert.equal(done.responseMetadata?.confirmedModel, undefined, "OpenCode success cannot prove which model actually ran");
    assert.equal(done.responseMetadata?.modelApplicationState, "pending");
    const saved = await loadConversation(done.sessionId);
    assert.deepEqual(saved?.turns.at(-1)?.responseMetadata?.runtimeIdentity, done.responseMetadata.runtimeIdentity);
  }

  // Scenario 2 — a CLI that STARTS and fails keeps its existing
  // classification: a failure is never a missing install, and
  // its diagnostic assistant turn is persisted.
  {
    const { body, events } = await readSse(await send(failPrompt));
    assert.ok(
      !events.some((event) => typeof event.code === "string" && event.code.startsWith("runtime_")),
      "a started CLI that exits non-zero is not reclassified as an availability failure",
    );
    assert.doesNotMatch(body, /not found on PATH/, "a started CLI failure never blames the install");
    assert.doesNotMatch(
      body,
      /installed but not authenticated/i,
      "an errored run must not use the completed-but-silent auth hint",
    );
    assert.match(
      body,
      /OpenCode stopped with an error and sent no reply\./,
      "a non-zero exit with no reply keeps the errored-run diagnostic",
    );
    const done = events.findLast((event) => event.kind === "done");
    assert.ok(done, "the errored run still completes the SSE stream");
    assert.equal(done.isError, true, "the done event reports the errored outcome");
    const conversation = await loadConversation(done.sessionId);
    const lastAssistant = (conversation?.turns ?? []).filter((turn) => turn.role === "assistant").at(-1);
    assert.match(
      lastAssistant?.text ?? "",
      /^OpenCode stopped with an error and sent no reply\./,
      "a started CLI's failure diagnostic is persisted, unlike a launch failure",
    );
  }
  // A signed-out CLI gets its own sign-in card, never the vague diagnostic
  // above (#7104). OpenCode's own words stay private.
  {
    const { body, events } = await readSse(await send(signedOutPrompt));
    assert.deepEqual(events.filter((event) => event.kind === "error").map((event) => [event.code, event.harness]),
      [["harness_auth_required", "opencode"]]);
    assert.doesNotMatch(body, /not found on PATH|harness errored|for provider/);
    const done = events.findLast((event) => event.kind === "done");
    assert.equal(done.isError, true);
    const conversation = await loadConversation(done.sessionId);
    const lastAssistant = (conversation?.turns ?? []).filter((turn) => turn.role === "assistant").at(-1);
    assert.match(lastAssistant?.text ?? "", /^OpenCode needs sign-in\. Connect it, then retry\.$/, "the saved chat says so too");
  }
  // Explicit nonterminal/unknown states cannot be upgraded by preview text.
  // Keep this last: the incompatible frame quarantines the selected schema.
  {
    const { body, events } = await readSse(await send("TOOL_OUTCOME_FIXTURE", { runId: "opencode-outcome-run" }));
    assert.doesNotMatch(body, /PRIVATE_|forged_native_session/);
    const tools = events.filter((event) => event.kind === "tool_use");
    assert.deepEqual(tools.filter((tool) => tool.id === "finished").map((tool) => tool.status), ["requested", "running", "ok"]);
    assert.deepEqual(tools.filter((tool) => tool.id === "unresolved").map((tool) => tool.status), ["running", "unknown"]);
    assert.equal(tools.find((tool) => tool.status === "ok")?.output, "safe outcome");
    assert.equal(events.filter((event) => event.kind === "progress" && event.id === "opencode-compatibility").length, 1,
      "an unsupported status produces one compatibility notice");
    const done = events.findLast((event) => event.kind === "done");
    assert.notEqual(done.isError, true, "unknown tool detail does not suppress a valid assistant answer");
    assert.deepEqual(done.responseMetadata.runtimeIdentity.activity, { schemaVersion: 1, path: "direct", tools: "disabled", reasoning: "unsupported" });
    assert.equal(events.find((event) => event.kind === "response_metadata").responseMetadata.runtimeIdentity.activity.tools, "supported",
      "later quarantine must not mutate the initial retained capability report");
    const saved = await loadConversation(done.sessionId);
    assert.ok(saved);
    const turn = saved.turns.at(-1);
    assert.ok(turn);
    assert.equal(saved.harnessSessionId, "native_outcome_session");
    assert.deepEqual(turn.responseMetadata?.runtimeIdentity?.activity, done.responseMetadata.runtimeIdentity.activity);
    assert.equal(turn.text, "Answer remains available.");
    assert.deepEqual(turn.tools?.map((tool) => tool.status), ["ok", "unknown"]);
    assert.doesNotMatch(JSON.stringify(turn), /PRIVATE_|forged_native_session/);
    const replay = subscribeRunStream("opencode-outcome-run", 0, () => {}, () => {});
    assert.ok(replay?.done);
    assert.deepEqual(replay.replay.map((entry) => JSON.parse(entry.json)).filter((event) => event.kind === "tool_use"), tools);
    assert.deepEqual(replay.replay.map((entry) => JSON.parse(entry.json)).filter((event) => event.kind === "response_metadata"),
      events.filter((event) => event.kind === "response_metadata"), "replay retains availability transitions exactly");
    replay.unsubscribe();
    assert.equal(await readFile(outcomeCallLog, "utf8"), "turn\n", "replay never starts another native turn");
  }
} finally {
  if (previousHome === undefined) delete process.env.COVEN_HOME;
  else process.env.COVEN_HOME = previousHome;
  if (previousCaveHome === undefined) delete process.env.COVEN_CAVE_HOME;
  else process.env.COVEN_CAVE_HOME = previousCaveHome;
  if (previousPath === undefined) delete process.env.PATH;
  else process.env.PATH = previousPath;
  await rm(home, { recursive: true, force: true });
}

console.log("route-opencode-preflight.integration.test.ts: ok");
