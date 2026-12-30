// @ts-nocheck
import assert from "node:assert/strict";
import { readChatSse as readSse } from "../../../../lib/testing/chat-sse-response.ts";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

// Exercise the real chat route against a fake `agy` that replays the scrubbed
// 1.5.27 captures (src/lib/fixtures/agy). It covers what the parser tests
// cannot: the sign-in preflight, argv per access mode, persisted conversation
// ids, resume, the missing-conversation retry and fixed failure copy (#6852).
if (process.platform === "win32") {
  console.log("route-agy integration skipped on Windows (POSIX fake launcher)");
  process.exit(0);
}

const fixtures = path.join(path.dirname(fileURLToPath(import.meta.url)), "../../../../lib/fixtures/agy");
const home = await mkdtemp(path.join(homedir(), "cave-agy-route-"));
const bin = path.join(home, "bin");
const workspace = path.join(home, "familiars", "lyra");
const granted = path.join(home, "granted");
const argvLog = path.join(home, "argv.jsonl");
await mkdir(bin, { recursive: true });
await mkdir(workspace, { recursive: true });
await mkdir(granted, { recursive: true });

const previous = {
  COVEN_HOME: process.env.COVEN_HOME,
  COVEN_CAVE_HOME: process.env.COVEN_CAVE_HOME,
  AGY_BIN: process.env.AGY_BIN,
  AGY_TEST_MODE: process.env.AGY_TEST_MODE,
  AGY_ARGV_LOG: process.env.AGY_ARGV_LOG,
};
process.env.COVEN_HOME = home;
process.env.COVEN_CAVE_HOME = path.join(home, "cave");
process.env.AGY_ARGV_LOG = argvLog;

const launcher = `#!/usr/bin/env node
const fs = require("node:fs");
const path = require("node:path");
const args = process.argv.slice(2);
const dir = ${JSON.stringify(fixtures)};
const mode = process.env.AGY_TEST_MODE || "turn";
const read = (name) => fs.readFileSync(path.join(dir, "1.5.27-" + name), "utf8");
// The real CLI prints its help on stderr (1.5.32).
if (args[0] === "--help") { console.error(process.env.AGY_NO_OVERRIDE ? "--mode" : "--dangerously-skip-permissions"); process.exit(0); }
if (args[0] === "--version") { process.stdout.write(mode === "outdated" ? "1.5.2\\n" : "1.5.27\\n"); process.exit(0); }
if (args[0] === "usage") {
  if (mode === "signed-out") { process.stderr.write(read("usage-signed-out.stderr.txt")); process.exit(1); }
  process.stdout.write(read("usage.json")); process.exit(0);
}
if (args[0] === "models") {
  process.stderr.write(read("models.stderr.txt"));
  process.stdout.write(read("models.stdout.txt")); process.exit(0);
}
fs.appendFileSync(process.env.AGY_ARGV_LOG, JSON.stringify(args) + "\\n");
const resumed = args.includes("--conversation");
let stream = "turn-tools", exit = 0;
if (mode === "bad-model") { stream = "bad-model"; exit = 1; process.stderr.write(read("bad-model.stderr.txt")); }
else if (mode === "signed-out-turn") { stream = "signed-out"; exit = 1; process.stderr.write(read("signed-out.stderr.txt")); }
else if (mode === "print-timeout") { stream = "print-timeout"; exit = 1; process.stderr.write(read("print-timeout.stderr.txt")); }
else if (mode === "denied") stream = "accept-edits-command-denied";
else if (mode === "explore-denied") stream = "deny-rule-write";
else if (mode === "parallel-denied") stream = "parallel-tools-denied";
else if (mode === "quiet-write") stream = "turn-plan";
else if (mode === "missing-conversation" && resumed) { stream = "unknown-conversation"; exit = 1; }
else if (mode === "crash") { process.stderr.write("private agy stderr payload\\n"); process.exit(2); }
else if (resumed) stream = "turn-resume";
// The captures ran in /workspace; these modes replay them in the fixture's
// own registered folders, so Cave can place each refused path.
let out = read(stream + ".stream.jsonl");
if (mode === "explore-denied" || mode === "parallel-denied") {
  for (const [from, to] of ${JSON.stringify([["/workspace/project", workspace], ["/workspace/added", granted]])}) {
    out = out.split(from).join(to);
  }
}
process.stdout.write(out);
process.exit(exit);
`;
const launcherPath = path.join(bin, "agy");
await writeFile(launcherPath, launcher, { mode: 0o755 });
process.env.AGY_BIN = launcherPath;

async function argvCalls(): Promise<string[][]> {
  try {
    return (await readFile(argvLog, "utf8")).split("\n").filter(Boolean).map((line) => JSON.parse(line));
  } catch {
    return [];
  }
}

try {
  const { saveConfig } = await import("@/lib/cave-config");
  const { loadConversation } = await import("@/lib/cave-conversations");
  const { createProject } = await import("@/lib/cave-projects");
  const { grantProjectToFamiliar } = await import("@/lib/project-permissions");
  const { resetAgyPreflightCache } = await import("@/lib/agy-bin");
  const { POST } = await import("./route.ts");
  await saveConfig({ familiars: { lyra: { harness: "agy", display_name: "Lyra" } } });
  const project = await createProject({ name: "AGY route fixture", root: workspace });
  await grantProjectToFamiliar({ familiarId: "lyra", projectId: project.id, source: "human", access: "write" });
  const extra = await createProject({ name: "AGY granted folder", root: granted });
  await grantProjectToFamiliar({ familiarId: "lyra", projectId: extra.id, source: "human", access: "write" });

  const send = (body: Record<string, unknown>, headers = {}) => POST(new Request("http://localhost/api/chat/send", {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify({ familiarId: "lyra", projectRoot: workspace, ...body }),
  }));

  // Signed out: refused before any model turn, with fixed copy.
  process.env.AGY_TEST_MODE = "signed-out";
  resetAgyPreflightCache();
  const signedOut = await send({ prompt: "hello" });
  assert.equal(signedOut.status, 409);
  const signedOutBody = await signedOut.json();
  assert.equal(signedOutBody.code, "runtime_signed_out");
  assert.equal(signedOutBody.harness, "agy", "the card signs in to the runtime that refused (#7104)");
  assert.match(signedOutBody.error, /Run `agy` in a terminal to sign in/);
  assert.equal((await argvCalls()).length, 0, "a signed-out preflight never starts a turn");

  // Signed out after the check passed: the same sign-in card, not a bare
  // process failure (#7104).
  process.env.AGY_TEST_MODE = "signed-out-turn";
  resetAgyPreflightCache();
  const midTurn = await readSse(await send({ prompt: "hello" }));
  assert.deepEqual(midTurn.events.filter((event) => event.kind === "error").map((event) => [event.code, event.harness]),
    [["harness_auth_required", "agy"]], midTurn.body);

  // Out of time says so, and is not titled as a crash (#7104).
  process.env.AGY_TEST_MODE = "print-timeout";
  resetAgyPreflightCache();
  const timedOut = await readSse(await send({ prompt: "hello" }));
  const timeoutErrors = timedOut.events.filter((event) => event.kind === "error");
  assert.deepEqual(timeoutErrors.map((event) => [event.code, event.harness]), [["runtime_timed_out", "agy"]], timedOut.body);
  assert.match(String(timeoutErrors[0]?.message), /ran out of time/);
  // What it wrote before the limit survives a reload, and so does the reason.
  const timedOutChat = await loadConversation(timedOut.events.findLast((event) => event.kind === "done")?.sessionId ?? "");
  const cutShort = timedOutChat?.turns.at(-1);
  assert.equal(cutShort?.role, "assistant");
  assert.equal(cutShort?.isError, true);
  assert.match(cutShort?.text ?? "", /^1\n2\n3/);
  assert.match(cutShort?.progress?.find((step) => step.id === "harness-stopped")?.label ?? "", /ran out of time/);
  await writeFile(argvLog, "");

  // Too old: refused before any model turn, naming the runtime so Chat can
  // offer its update (#7104).
  process.env.AGY_TEST_MODE = "outdated";
  resetAgyPreflightCache();
  const outdated = await send({ prompt: "hello" });
  assert.equal(outdated.status, 409);
  const outdatedBody = await outdated.json();
  assert.equal(outdatedBody.code, "runtime_outdated");
  assert.equal(outdatedBody.harness, "agy");
  assert.match(outdatedBody.error, /older than/);
  assert.equal((await argvCalls()).length, 0, "an outdated preflight never starts a turn");

  // A first turn in Full access.
  process.env.AGY_TEST_MODE = "turn";
  resetAgyPreflightCache();
  const first = await readSse(await send({ prompt: "-list the files" }));
  assert.match(first.body, /"kind":"assistant_chunk","text":"Here are t"/, "text deltas stream as they arrive");
  const tools = first.events.filter((event) => event.kind === "tool_use" && event.name === "run_command");
  assert.ok(tools.some((event) => event.status === "running"), "a tool step starts as running activity");
  assert.ok(tools.some((event) => event.status === "ok" && /Command exited with code 0/.test(event.output ?? "")),
    "its DONE event completes it with AGY's output");
  const firstDone = first.events.findLast((event) => event.kind === "done");
  assert.equal(typeof firstDone?.sessionId, "string");
  const firstArgs = (await argvCalls()).at(-1);
  assert.deepEqual(firstArgs.slice(0, 3), ["--output-format", "stream-json", "--disable-slash-commands"]);
  assert.ok(!firstArgs.includes("--model"), "a familiar on Cave's global default lets AGY pick its model");
  assert.deepEqual(firstArgs.slice(firstArgs.indexOf("--mode"), firstArgs.indexOf("--mode") + 2), ["--mode", "accept-edits"]);
  assert.ok(!firstArgs.includes("--settings"), "Full access has no deny rules");
  assert.ok(!firstArgs.includes("--sandbox") && !firstArgs.includes("--dangerously-skip-permissions"));
  assert.ok(firstArgs.includes(granted), "a write grant becomes --add-dir");
  const prompt = firstArgs.at(-1);
  assert.ok(prompt.startsWith("-p=[Identity: You are Lyra."), "the identity rides the prompt, bound to -p");
  assert.ok(prompt.includes("-list the files"));
  assert.match(prompt, /\[Access: [^\]]*Shell commands are refused/, "the familiar is told AGY runs no shell in Cave");
  assert.deepEqual(firstDone.responseMetadata?.runtimeIdentity?.activity, {
    schemaVersion: 1, path: "direct", tools: "supported", reasoning: "unsupported",
  });
  assert.equal(firstDone.responseMetadata?.runtimeIdentity?.version, "1.5.27");
  const conversation = await loadConversation(firstDone.sessionId);
  assert.equal(conversation?.harnessSessionId, "00000000-0000-4000-8000-000000000040",
    "AGY's conversation id is saved for the next --conversation");

  // A resumed turn reports this turn's usage, not the conversation total.
  const second = await readSse(await send({ prompt: "which is markdown?", sessionId: firstDone.sessionId }));
  const secondArgs = (await argvCalls()).at(-1);
  assert.deepEqual(secondArgs.slice(secondArgs.indexOf("--conversation"), secondArgs.indexOf("--conversation") + 2),
    ["--conversation", "00000000-0000-4000-8000-000000000040"]);
  assert.match(second.body, /b\.md/);
  const secondDone = second.events.findLast((event) => event.kind === "done");
  const resumedConversation = await loadConversation(secondDone.sessionId);
  const usage = resumedConversation?.turns.at(-1)?.usage ?? secondDone.usage;
  if (usage) assert.ok(usage.inputTokens < 17122, "resumed usage is per turn, not cumulative");

  // Read only adds AGY's deny rules for this session only.
  await readSse(await send({ prompt: "read only please", permissionMode: "read" }));
  const readArgs = (await argvCalls()).at(-1);
  const settings = readArgs[readArgs.indexOf("--settings") + 1];
  assert.deepEqual(JSON.parse(settings), { permissions: { deny: ["write_file(*)", "command(*)"] } });

  // A model pick launches as family plus --effort; AGY's rejection is fixed copy.
  process.env.AGY_TEST_MODE = "bad-model";
  const badModel = await readSse(await send({ prompt: "x", modelOverride: "gemini-4-neon-low", modelOverrideScope: "next-message" }));
  const badArgs = (await argvCalls()).at(-1);
  assert.deepEqual(badArgs.slice(badArgs.indexOf("--model"), badArgs.indexOf("--model") + 4),
    ["--model", "gemini-4-neon", "--effort", "low"]);
  assert.match(badModel.body, /rejected the selected model or effort/);
  assert.doesNotMatch(badModel.body, /Available models|Gemini 4 Neon \(High\)/, "AGY's own error text is never relayed");

  // A family's effort comes from its own `agy models` entries (#6851): an
  // effort it lists is forwarded, and one it lacks is refused before a turn.
  process.env.AGY_TEST_MODE = "turn";
  await readSse(await send({
    prompt: "x",
    modelOverride: "gemini-4-neon",
    modelOverrideScope: "next-message",
    modelControls: { reasoning: "xhigh" },
  }));
  const effortArgs = (await argvCalls()).at(-1);
  assert.deepEqual(effortArgs.slice(effortArgs.indexOf("--model"), effortArgs.indexOf("--model") + 4),
    ["--model", "gemini-4-neon", "--effort", "xhigh"]);
  const callsBeforeRefusal = (await argvCalls()).length;
  const refused = await send({
    prompt: "x",
    modelOverride: "gemini-4-carbon",
    modelOverrideScope: "next-message",
    modelControls: { reasoning: "xhigh" },
  });
  assert.equal(refused.status, 400);
  assert.equal((await refused.json()).code, "model_control_unsupported");
  assert.equal((await argvCalls()).length, callsBeforeRefusal, "an unlisted effort never starts a turn");

  // A refused command names what was refused and why, from what Cave knows,
  // and the card offers the ways on (#7104).
  process.env.AGY_TEST_MODE = "denied";
  const denied = await readSse(await send({ prompt: "touch a file" }));
  assert.ok(denied.events.some((event) => event.kind === "tool_use" && event.name === "run_command" && event.status === "rejected"),
    "the refused command shows as refused, not as a crash");
  assert.ok(!denied.events.some((event) => event.kind === "tool_use" && (event.status === "error" || event.status === "ok")), denied.body);
  const deniedErrors = denied.events.filter((event) => event.kind === "error");
  assert.equal(deniedErrors.length, 1, "the refusal is the only error: not a setup failure");
  assert.equal(deniedErrors[0].code, "action_refused");
  assert.deepEqual(deniedErrors[0].refusal, {
    runtime: "Antigravity CLI", ended: true, actions: [{ operation: "command", reason: "no-commands" }],
  });
  assert.equal(deniedErrors[0].message,
    "Antigravity CLI couldn’t run a command. Antigravity CLI doesn’t run commands in Cave. Continue without it, or ask for something else.");
  assert.ok(denied.events.some((event) => event.kind === "progress" && event.id === "agy-permission"
    && event.label === "Antigravity CLI couldn’t run a command"), denied.body);
  // AGY ended the turn with no reply. Cave's reply says what happened on its
  // own, without pointing at a notice or offering setup recovery.
  assert.ok(denied.events.some((event) => event.kind === "assistant_chunk"
    && event.text === "_Antigravity CLI couldn’t run a command, so it stopped without a reply._"), denied.body);
  assert.doesNotMatch(denied.body, /produced no output|\/doctor|notice above|Grant the folder/);
  // The command line is a tool input and stays out of the refusal (#6356).
  assert.doesNotMatch(JSON.stringify(deniedErrors[0]), /touch/);

  // Explore: AGY's deny rules refuse every write but never reach
  // denied_actions, so Cave reads the refused call itself (#7104).
  process.env.AGY_TEST_MODE = "explore-denied";
  const explore = await readSse(await send({ prompt: "write f", permissionMode: "read", startNewConversation: true }));
  const exploreError = explore.events.find((event) => event.kind === "error");
  assert.deepEqual(exploreError?.refusal, {
    runtime: "Antigravity CLI", ended: false,
    actions: [{ operation: "change", reason: "explore", projectId: project.id, projectName: "AGY route fixture" }],
  }, explore.body);
  assert.equal(exploreError.code, "action_refused");

  // One refusal in a parallel batch: AGY reports the other calls DONE, but
  // none of them ran. Cave doesn't call them succeeded (#7104).
  process.env.AGY_TEST_MODE = "parallel-denied";
  const batch = await readSse(await send({ prompt: "write three files", startNewConversation: true }));
  const lastStatus = new Map();
  for (const event of batch.events) if (event.kind === "tool_use") lastStatus.set(event.id, event);
  const finals = [...lastStatus.values()];
  assert.deepEqual(finals.map((tool) => tool.status).sort(), ["rejected", "unknown", "unknown", "unknown", "unknown"], batch.body);
  for (const tool of finals.filter((entry) => entry.status === "unknown")) {
    assert.match(tool.output ?? "", /may not have run/);
  }
  assert.deepEqual(batch.events.find((event) => event.kind === "error")?.refusal, {
    runtime: "Antigravity CLI", ended: true, actions: [{ operation: "change", reason: "outside-projects" }],
  });

  // A finished write with no output, followed by AGY's next step, did run.
  process.env.AGY_TEST_MODE = "quiet-write";
  const quiet = await readSse(await send({ prompt: "plan it", startNewConversation: true }));
  const quietWrite = quiet.events.findLast((event) => event.kind === "tool_use" && event.name === "write_file");
  assert.equal(quietWrite?.status, "ok", quiet.body);
  assert.ok(!quiet.events.some((event) => event.kind === "error"), quiet.body);

  // A conversation AGY no longer has is retried fresh with recent context.
  // (A new Full-access conversation: an access change already starts fresh.)
  process.env.AGY_TEST_MODE = "turn";
  const base = await readSse(await send({ prompt: "base", startNewConversation: true }));
  const baseDone = base.events.findLast((event) => event.kind === "done");
  process.env.AGY_TEST_MODE = "missing-conversation";
  const before = (await argvCalls()).length;
  const retried = await readSse(await send({ prompt: "continue", sessionId: baseDone.sessionId }));
  const retryCalls = (await argvCalls()).slice(before);
  assert.equal(retryCalls.length, 2, "one resumed attempt and one fresh retry");
  assert.ok(retryCalls[0].includes("--conversation"));
  assert.ok(!retryCalls[1].includes("--conversation"));
  assert.match(retried.body, /Here are t/);
  assert.doesNotMatch(retried.body, /did not finish the turn/);

  // Switching a chat from another runtime onto AGY (#6855) starts a fresh AGY
  // conversation with the history replayed. The old runtime's thread id is a
  // UUID too, and must never reach AGY as --conversation.
  {
    const { saveConversation } = await import("@/lib/cave-conversations");
    const { PATCH: patchModelState } = await import("../model-state/route.ts");
    const now = new Date().toISOString();
    await saveConversation({
      sessionId: "switched-chat",
      familiarId: "lyra",
      harness: "codex",
      harnessSessionId: "00000000-0000-4000-8000-0000000000c0",
      createdAt: now,
      updatedAt: now,
      turns: [
        { id: "u1", role: "user", text: "remember the word heliotrope", createdAt: now },
        { id: "a1", parentId: "u1", role: "assistant", text: "Noted: heliotrope.", createdAt: now },
      ],
    });
    const switched = await patchModelState(new Request("http://localhost/api/chat/model-state", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ familiarId: "lyra", sessionId: "switched-chat", scope: "runtime-handoff", runtime: "agy" }),
    }));
    assert.equal(switched.status, 200, JSON.stringify(await switched.clone().json()));
    process.env.AGY_TEST_MODE = "turn";
    const handoffTurn = await readSse(await send({ prompt: "which word?", sessionId: "switched-chat" }));
    const handoffArgs = (await argvCalls()).at(-1);
    assert.ok(!handoffArgs.includes("--conversation"), "the first AGY turn after a switch starts fresh");
    assert.ok(!handoffArgs.join(" ").includes("0000000000c0"), "the old runtime's thread id never reaches AGY");
    assert.match(handoffArgs.at(-1), /heliotrope/, "the earlier history is replayed into the fresh conversation");
    assert.ok(handoffTurn.events.some((event) => event.kind === "done"));
    const afterSwitch = await loadConversation("switched-chat");
    assert.equal(afterSwitch?.harness, "agy");
    assert.equal(afterSwitch?.pendingRuntimeHandoff, undefined, "a completed AGY turn settles the switch");
    assert.equal(afterSwitch?.harnessSessionId, "00000000-0000-4000-8000-000000000040", "the AGY conversation is saved for resume");
  }

  process.env.AGY_TEST_MODE = "normal";
  const elevated = { prompt: "confirmed chat", sessionId: firstDone.sessionId, permissionMode: "unrestricted" };
  const desktop = { host: "localhost", "x-cave-unrestricted": "agy" };
  const count = (await argvCalls()).length;
  assert.equal((await send(elevated, { host: "localhost" })).status, 403);
  assert.equal((await send(elevated, { ...desktop, host: "remote.example" })).status, 403);
  assert.equal((await send({ ...elevated, groupRoomId: "room" }, desktop)).status, 403);
  assert.equal((await argvCalls()).length, count);
  process.env.AGY_NO_OVERRIDE = "1";
  assert.equal((await send(elevated, desktop)).status, 409);
  delete process.env.AGY_NO_OVERRIDE;
  assert.equal((await argvCalls()).length, count);
  const enabled = await readSse(await send(elevated, desktop));
  const elevatedArgs = (await argvCalls()).at(-1);
  assert.ok(elevatedArgs.includes("--dangerously-skip-permissions"), enabled.body);
  assert.ok(!elevatedArgs.includes("--conversation"));
  assert.match(elevatedArgs.at(-1), /Unrestricted \(YOLO\)/);
  await readSse(await send({ prompt: "back to full", sessionId: firstDone.sessionId }));
  const restored = (await argvCalls()).at(-1);
  assert.ok(restored.includes("accept-edits"));
  assert.ok(!restored.includes("--conversation"));

  // A crash before any event is a generic process failure; stderr stays private.
  process.env.AGY_TEST_MODE = "crash";
  const crashed = await readSse(await send({ prompt: "crash" }));
  assert.match(crashed.body, /Antigravity CLI exited with an error/);
  assert.doesNotMatch(crashed.body, /private agy stderr payload/);

  console.log("route-agy integration tests passed");
} finally {
  for (const [key, value] of Object.entries(previous)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  await rm(home, { recursive: true, force: true });
}
