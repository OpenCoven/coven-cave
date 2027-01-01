import assert from "node:assert/strict";
import { readChatSse as readSse } from "../../../../lib/testing/chat-sse-response.ts";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";

// #7201: a signed-out Claude Code delivers "Not logged in · Please run /login"
// AS assistant text, in a `<synthetic>` envelope, then a `result` with is_error.
// Chat showed that line as the familiar's reply, and Cave has no such command.
// Shape captured from a signed-out Claude Code on 2026-12-22.
const home = await mkdtemp(path.join(homedir(), "cave-claude-signed-out-"));
const covenBinDir = path.join(home, "coven-bin");
const claudeBinDir = path.join(home, "claude-bin");
const familiarWorkspace = path.join(home, "familiars", "sage");
await mkdir(covenBinDir, { recursive: true });
await mkdir(claudeBinDir, { recursive: true });
await mkdir(familiarWorkspace, { recursive: true });

const vaultEnv = Object.fromEntries(["COVEN_VAULT_FILE", "COVEN_CAVE_LOCAL_VAULT_FILE", "COVEN_CAVE_LOCAL_VAULT_KEY_FILE"].map(name => [name, process.env[name]]));
for (const name of Object.keys(vaultEnv)) process.env[name] = path.join(home, name);

const previousHome = process.env.COVEN_HOME;
const previousCaveHome = process.env.COVEN_CAVE_HOME;
const previousOsHome = process.env.HOME;
const previousShell = process.env.SHELL;
const previousCovenBin = process.env.COVEN_BIN;
const previousPath = process.env.PATH;
const previousPathCase = process.env.Path;
const previousTestMode = process.env.CLAUDE_SIGNED_OUT_TEST_MODE;
process.env.COVEN_HOME = home;
process.env.COVEN_CAVE_HOME = path.join(home, "cave");
process.env.HOME = home;
process.env.SHELL = path.join(home, "missing-shell");
if (process.platform === "win32") delete process.env.Path;

const SESSION = "0be3db91-0d63-424c-898c-c1887b732052";
const NOTICE = "Not logged in · Please run /login";
const init = { type: "system", subtype: "init", cwd: familiarWorkspace, session_id: SESSION, tools: [], model: "claude-opus-5-6" };
const says = (model: string, text: string, extra: Record<string, unknown> = {}) => ({
  type: "assistant",
  message: { model, id: `msg_${model.length}_${text.length}`, type: "message", role: "assistant", content: [{ type: "text", text }], stop_reason: "stop_sequence", stop_sequence: "" },
  parent_tool_use_id: null,
  session_id: SESSION,
  ...extra,
});
const result = (is_error: boolean, text: string) => ({ type: "result", subtype: "success", duration_ms: 40, is_error, num_turns: 1, result: text, session_id: SESSION });
const notice = says("<synthetic>", NOTICE, { error: "authentication_failed" });
const FRAMES = {
  "signed-out": [init, notice, result(true, NOTICE)],
  // The sign-in ran out part way through a reply.
  "mid-reply": [init, says("claude-opus-5-6", "Here is the first half."), notice, result(true, NOTICE)],
  // The model itself writes the words: a reply, even when the turn then fails.
  quoted: [init, says("claude-opus-5-6", NOTICE), result(false, NOTICE)],
  "quoted-error": [init, says("claude-opus-5-6", NOTICE), result(true, NOTICE)],
};

const shim = [
  "const frames = " + JSON.stringify(FRAMES) + ";",
  "if (process.argv[2] === 'run' && process.argv[3] === '--help') {",
  "  process.stdout.write('  --write-scope <file> --model <model>  Forward a provider model id\\n');",
  "  process.exit(0);",
  "}",
  "if (process.argv[2] === 'run' && process.argv[3] === 'claude') {",
  "  const mode = process.env.CLAUDE_SIGNED_OUT_TEST_MODE;",
  "  for (const frame of frames[mode]) process.stdout.write(JSON.stringify(frame) + '\\n');",
  "  process.exit(mode === 'quoted' ? 0 : 1);",
  "}",
  "process.exit(0);",
].join("\n");
const shimScript = path.join(covenBinDir, "coven.js");
await writeFile(shimScript, shim, { mode: 0o755 });
let covenShim;
if (process.platform === "win32") {
  covenShim = path.join(covenBinDir, "coven.cmd");
  await writeFile(covenShim, '"%~dp0\\coven.js" %*\r\n');
} else {
  covenShim = path.join(covenBinDir, "coven");
  await writeFile(covenShim, `#!/bin/sh\nexec "${process.execPath}" "${shimScript}" "$@"\n`, { mode: 0o755 });
}

// A chat on another computer: the transport prints the remote run's frames.
const sshScript = path.join(covenBinDir, "ssh.js");
await writeFile(sshScript, `for (const frame of ${JSON.stringify(FRAMES["signed-out"])}) console.log(JSON.stringify(frame)); process.exit(1);`);
if (process.platform !== "win32") {
  await writeFile(path.join(covenBinDir, "ssh"), `#!/bin/sh\nexec "${process.execPath}" "${sshScript}"\n`, { mode: 0o755 });
}

// Same documented-metadata probe answers as the rate-limit-frame fixture, so
// the profile-selected envelope decoder (the path that sees the synthetic
// model) is the one exercised.
const claudeShimScript = path.join(claudeBinDir, "claude.js");
await writeFile(
  claudeShimScript,
  [
    "if (process.argv[2] === '--version') { console.log('2.1.220 (Claude Code)'); process.exit(0); }",
    "if (process.argv[2] === '--help') {",
    "  console.log('Usage: claude [options]');",
    "  console.log('  --output-format <format>  Output format (only works with --print): \"text\", \"json\" or \"stream-json\"');",
    "  console.log('  --permission-mode <mode>  Permission mode to use');",
    "  process.exit(0);",
    "}",
    "process.exit(0);",
  ].join("\n"),
  { mode: 0o755 },
);
const claudeShim = path.join(claudeBinDir, process.platform === "win32" ? "claude.cmd" : "claude");
if (process.platform === "win32") {
  await writeFile(claudeShim, '@echo off\r\nnode "%~dp0\\claude.js" %*\r\n');
} else {
  await writeFile(claudeShim, `#!/bin/sh\nexec "${process.execPath}" "${claudeShimScript}" "$@"\n`, { mode: 0o755 });
}


try {
  const { refreshCovenBin, refreshCovenSpawnEnv } = await import("@/lib/coven-bin");
  const { resetClaudeCompatibilityCacheForTest, resolveInstalledClaudeCompatibility } =
    await import("@/lib/server/claude-runtime-compatibility");
  const { saveConfig } = await import("@/lib/cave-config");
  const { createProject } = await import("@/lib/cave-projects");
  const { grantProjectToFamiliar } = await import("@/lib/project-permissions");
  const { POST } = await import("./route.ts");

  process.env.COVEN_BIN = covenShim;
  process.env.PATH = `${claudeBinDir}${path.delimiter}${covenBinDir}`;
  refreshCovenBin();
  refreshCovenSpawnEnv();
  resetClaudeCompatibilityCacheForTest();

  await saveConfig({ familiars: {
    sage: { harness: "claude" },
    remote: { harness: "claude", model: "", runtime: { kind: "ssh", host: "fixture-host", cwd: "/remote/project", command: "coven" } },
  } });
  const project = await createProject({ name: "Claude signed-out fixture", root: familiarWorkspace });
  for (const familiarId of ["sage", "remote"]) await grantProjectToFamiliar({ familiarId, projectId: project.id, source: "human", access: "write" });

  const resolution = await resolveInstalledClaudeCompatibility();
  assert.equal(resolution.kind, "compatible", JSON.stringify(resolution));
  assert.equal(resolution.stale, false);

  const { loadConversation } = await import("@/lib/cave-conversations");
  const run = async (mode: string | undefined, familiarId = "sage") => {
    process.env.CLAUDE_SIGNED_OUT_TEST_MODE = mode;
    const { body, events } = await readSse(await POST(new Request("http://localhost/api/chat/send", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ familiarId, prompt: `hello ${mode}`, projectRoot: familiarWorkspace }),
    })));
    const done = events.findLast((event) => event.kind === "done");
    const saved = done?.sessionId ? await loadConversation(done.sessionId) : null;
    return {
      body, done,
      errors: events.filter((event) => event.kind === "error"),
      text: events.filter((event) => event.kind === "assistant_chunk").map((event) => event.text).join(""),
      reply: saved?.turns.findLast((turn) => turn.role === "assistant"),
      asked: saved?.turns.findLast((turn) => turn.role === "user"),
    };
  };

  const out = await run("signed-out");
  assert.deepEqual(out.errors.map((error) => [error.code, error.harness]), [["harness_auth_required", "claude"]], out.body);
  assert.equal(out.errors[0].message, "Claude Code needs sign-in. Connect it, then retry.");
  assert.doesNotMatch(out.body, /\/login/, "the CLI's own instruction never reaches Chat");
  assert.equal(out.text, "", "the notice is not a reply");
  assert.equal(out.done?.isError, true);
  assert.equal(out.asked?.text, "hello signed-out", "the question survives a reload");
  assert.equal(out.reply?.text, "Claude Code needs sign-in. Connect it, then retry.");
  assert.equal(out.reply?.isError, true);

  const half = await run("mid-reply");
  assert.deepEqual(half.errors.map((error) => error.code), ["harness_auth_required"], half.body);
  assert.equal(half.text, "Here is the first half.", "what the familiar wrote is kept");
  assert.equal(half.reply?.text, "Here is the first half.");

  const quoted = await run("quoted");
  assert.deepEqual(quoted.errors, [], quoted.body);
  assert.equal(quoted.text, NOTICE);
  assert.equal(quoted.done?.isError, false);
  const quotedError = await run("quoted-error");
  assert.equal(quotedError.errors.some((error) => /^harness_auth/.test(error.code)), false, "a model's words are never a sign-in verdict");
  assert.equal(quotedError.text, NOTICE);

  // Cave's sign-in window would sign in this computer, not the remote one.
  if (process.platform !== "win32") {
    const remote = await run("signed-out", "remote");
    assert.deepEqual(remote.errors.map((error) => error.code), ["harness_auth_remote_required"], remote.body);
    assert.match(remote.errors[0].message, /signed out on this chat's remote computer\. Run `claude auth login` there/);
    assert.doesNotMatch(remote.body, /\/login/);
    assert.equal(remote.asked?.text, "hello signed-out", "the question survives a reload");
  }

  console.log("route-claude-signed-out.integration.test.ts OK");
} finally {
  for (const [name, value] of Object.entries(vaultEnv)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  if (previousTestMode === undefined) delete process.env.CLAUDE_SIGNED_OUT_TEST_MODE;
  else process.env.CLAUDE_SIGNED_OUT_TEST_MODE = previousTestMode;
  process.env.COVEN_HOME = previousHome;
  process.env.COVEN_CAVE_HOME = previousCaveHome;
  process.env.HOME = previousOsHome;
  process.env.SHELL = previousShell;
  if (previousCovenBin === undefined) delete process.env.COVEN_BIN;
  else process.env.COVEN_BIN = previousCovenBin;
  process.env.PATH = previousPath;
  if (previousPathCase !== undefined) process.env.Path = previousPathCase;
  const { refreshCovenBin } = await import("@/lib/coven-bin");
  refreshCovenBin();
  await rm(home, { recursive: true, force: true });
}
