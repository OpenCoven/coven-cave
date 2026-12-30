import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  AGY_READ_ONLY_SETTINGS,
  addAgyUsage,
  agyAccessNote,
  agyActionOperation,
  agyFailureMessage,
  agyRefusalEndedTurnText,
  agyRefusedCall,
  agyIdentityPreamble,
  buildAgyChatArgs,
  classifyAgyFailure,
  isAgyConversationId,
  parseAgyStreamEvent,
  parseAgyStreamEvents,
  splitAgyModelEffort,
  type AgyStreamEvent,
} from "./agy-chat.ts";
import type { TurnUsage } from "./usage-format.ts";

const fixtures = path.join(path.dirname(fileURLToPath(import.meta.url)), "fixtures", "agy");

function replay(name: string): AgyStreamEvent[] {
  return readFileSync(path.join(fixtures, `1.5.27-${name}.stream.jsonl`), "utf8")
    .split("\n")
    .filter(Boolean)
    .flatMap((line) => parseAgyStreamEvents(JSON.parse(line)));
}

function summarize(events: AgyStreamEvent[]) {
  let text = "";
  let usage: TurnUsage | undefined;
  const tools: Array<{ id: string; name: string; input: Record<string, unknown>; isError?: boolean; output?: string | null }> = [];
  let result: Extract<AgyStreamEvent, { kind: "result" }> | undefined;
  let init: Extract<AgyStreamEvent, { kind: "init" }> | undefined;
  for (const event of events) {
    if (event.kind === "text") text += event.text;
    if (event.kind === "step_usage") usage = addAgyUsage(usage, event.usage);
    if (event.kind === "tool_start") tools.push({ id: event.id, name: event.name, input: event.input });
    if (event.kind === "tool_end") {
      const open = tools.find((tool) => tool.id === event.id);
      assert.ok(open, `tool ${event.id} ended before it started`);
      open.isError = event.isError;
      open.output = event.output;
    }
    if (event.kind === "result") result = event;
    if (event.kind === "init") init = event;
    assert.notEqual(event.kind, "unknown", `unexpected event shape: ${JSON.stringify(event)}`);
  }
  return { text, usage, tools, result, init };
}

// ---------------------------------------------------------------- argv

assert.deepEqual(
  buildAgyChatArgs({
    prompt: "-rf is not a flag",
    resumeConversationId: null,
    model: "gemini-4-neon",
    effort: "low",
    permissionMode: "full",
    writeGrantDirs: ["/work/a", " ", "/work/b"],
  }),
  [
    "--output-format", "stream-json", "--disable-slash-commands",
    "--model", "gemini-4-neon", "--effort", "low",
    "--mode", "accept-edits",
    "--add-dir", "/work/a", "--add-dir", "/work/b",
    "-p=-rf is not a flag",
  ],
  "Full access: accept-edits plus write grants; the prompt is bound to -p",
);

assert.deepEqual(
  buildAgyChatArgs({
    prompt: "/model",
    resumeConversationId: "00000000-0000-4000-8000-000000000040",
    model: null,
    effort: "high",
    permissionMode: "read",
    writeGrantDirs: [],
  }),
  [
    "--output-format", "stream-json", "--disable-slash-commands",
    "--conversation", "00000000-0000-4000-8000-000000000040",
    "--mode", "accept-edits",
    "--settings", AGY_READ_ONLY_SETTINGS,
    "-p=/model",
  ],
  "Read only adds deny rules; an effort without a model is dropped; slash text stays text",
);
assert.deepEqual(JSON.parse(AGY_READ_ONLY_SETTINGS), {
  permissions: { deny: ["write_file(*)", "command(*)"] },
});

const unsafeResume = buildAgyChatArgs({
  prompt: "hi",
  resumeConversationId: "--dangerously-skip-permissions",
  model: "gemini-4-neon",
  effort: "turbo",
  permissionMode: "full",
  writeGrantDirs: [],
});
assert.ok(!unsafeResume.includes("--conversation"), "a non-UUID resume id never reaches argv");
assert.ok(!unsafeResume.includes("--dangerously-skip-permissions"));
assert.ok(!unsafeResume.includes("--effort"), "an unknown effort is dropped");
assert.ok(!unsafeResume.includes("--sandbox"), "--sandbox escalates refused commands; never used");
assert.equal(unsafeResume.at(-1), "-p=hi", "-p is always last");

assert.equal(isAgyConversationId("00000000-0000-4000-8000-000000000002"), true);
assert.equal(isAgyConversationId(""), false);
assert.deepEqual(splitAgyModelEffort("gemini-4-neon-low"), { family: "gemini-4-neon", effort: "low" });
assert.deepEqual(splitAgyModelEffort("gemini-pro-orchestrator"), { family: "gemini-pro-orchestrator", effort: null });
assert.equal(
  agyIdentityPreamble("nova", "Nova", "Engineer"),
  "[Identity: You are Nova, a Engineer. Respond as Nova, not as the underlying Antigravity CLI.]",
);
assert.equal(agyIdentityPreamble(""), "");
assert.match(agyAccessNote("full"), /Shell commands are refused/);
assert.match(agyAccessNote("read"), /read only/);

// ---------------------------------------------------------------- stream

{
  const turn = summarize(replay("turn-tools"));
  assert.equal(turn.init?.conversationId, "00000000-0000-4000-8000-000000000040");
  assert.equal(turn.init?.model, "gemini-4-neon-low");
  assert.ok(turn.text.startsWith("Here are the files in the workspace:"));
  assert.ok(turn.text.endsWith(")\n"), "the final DONE delta is kept");
  assert.deepEqual(turn.tools.map((tool) => [tool.id, tool.name, tool.isError]), [
    ["agy-step-2", "run_command", false],
    ["agy-step-4", "run_command", false],
  ]);
  assert.match(turn.tools[0].output ?? "", /^Command exited with code 0\./);
  assert.equal(turn.result?.ok, true);
  assert.equal(turn.result?.failure, null);
  // Summed step usage equals the single-turn result usage.
  assert.deepEqual(turn.usage, turn.result?.usage);
  assert.deepEqual(turn.usage, { inputTokens: 14678, outputTokens: 400, cacheReadTokens: 15880 });
}

{
  // A resumed turn: result usage is conversation-cumulative, step usage is not.
  const resumed = summarize(replay("turn-resume"));
  assert.equal(resumed.result?.ok, true);
  assert.equal(resumed.text, "b.md\n");
  assert.ok(resumed.usage && resumed.result?.usage);
  assert.ok(resumed.usage.inputTokens < resumed.result.usage.inputTokens);
  assert.ok(resumed.tools.every((tool) => Number(tool.id.slice("agy-step-".length)) >= 6),
    "step indexes continue across turns, so tool ids stay unique in a conversation");
}

{
  const multi = summarize(replay("multi-turn"));
  assert.equal(multi.result?.ok, true);
}

for (const name of ["sigint", "sigterm"]) {
  const stopped = summarize(replay(name));
  assert.equal(stopped.result?.ok, false);
  assert.equal(stopped.result?.finishedReason, "interrupted");
  assert.equal(stopped.result?.failure, "interrupted");
  assert.ok(stopped.text.startsWith("1\n2\n3\n"), "streamed text before the stop is kept");
}

{
  const timeout = summarize(replay("print-timeout"));
  assert.equal(timeout.result?.failure, "timeout");
}

{
  const badModel = replay("bad-model");
  assert.equal(badModel.length, 1, "an unknown model fails before init");
  const result = badModel[0];
  assert.ok(result.kind === "result");
  assert.equal(result.failure, "model_rejected");
  assert.equal(result.conversationId, null);
}

{
  const signedOut = replay("signed-out").at(-1);
  assert.ok(signedOut?.kind === "result");
  assert.equal(signedOut.failure, "signed_out");
}

{
  const missing = replay("unknown-conversation");
  assert.equal(missing.length, 1);
  assert.ok(missing[0].kind === "result");
  assert.equal(missing[0].failure, "conversation_not_found");
}

{
  // accept-edits refuses every shell command; the refusal is a tool ERROR and
  // a denied action, and the result is still SUCCESS.
  const denied = summarize(replay("accept-edits-command-denied"));
  assert.deepEqual(denied.tools.map((tool) => [tool.name, tool.isError]), [["run_command", true]]);
  assert.match(denied.tools[0].output ?? "", /^permission check failed/);
  assert.equal(denied.result?.ok, true);
  assert.deepEqual(denied.result?.deniedActions, [{ action: "command", displayName: "Bash" }]);
  // Cave's card says why from the refusal record (#7104): the action names
  // a command, which AGY never runs in Cave.
  assert.equal(agyActionOperation(denied.result?.deniedActions[0].action ?? ""), "command");
}

for (const name of ["deny-rule-write", "deny-rule-command"]) {
  const denied = summarize(replay(name));
  assert.ok(denied.tools.some((tool) => tool.isError), `${name}: the deny rule ends the tool in ERROR`);
  assert.deepEqual(denied.result?.deniedActions, [], `${name}: deny rules are not denied_actions`);
}

{
  // One denial in a parallel batch: the other calls show DONE but never ran.
  const batch = summarize(replay("parallel-tools-denied"));
  assert.equal(batch.tools.length, 5);
  assert.equal(batch.tools.filter((tool) => tool.isError).length, 1);
  assert.equal(batch.text, "");
  assert.deepEqual(batch.result?.deniedActions, [{ action: "write_file", displayName: "Edit" }]);
  assert.equal(agyActionOperation(batch.result?.deniedActions[0].action ?? ""), "change");
  // The calls AGY reported DONE carry no output: nothing shows they ran.
  assert.ok(batch.tools.filter((tool) => !tool.isError).every((tool) => tool.output == null));
}

{
  // #7104: a refused call gives Cave the kind of action and its target, so
  // Cave can say why from its own grants. Every captured refusal starts
  // "permission check failed", whether a headless denial or a deny rule.
  for (const name of ["write-outside-denied", "deny-rule-write"]) {
    const [tool] = summarize(replay(name)).tools;
    assert.deepEqual(agyRefusedCall(tool.name, tool.input, tool.output), {
      operation: "change", path: tool.input.Path,
    }, name);
  }
  for (const name of ["accept-edits-command-denied", "deny-rule-command", "turn-plan-command-denied"]) {
    const [tool] = summarize(replay(name)).tools;
    // A command line is a tool input; it never travels further (#6356).
    assert.deepEqual(agyRefusedCall(tool.name, tool.input, tool.output), { operation: "command" }, name);
  }
  assert.deepEqual(agyRefusedCall("view_file", { AbsolutePath: "/w/a.md" }, "permission check failed for view_file"), { operation: "read", path: "/w/a.md" });
  assert.deepEqual(agyRefusedCall("read_url_content", { Url: "https://example.com" }, "permission check failed for read_url_content"), { operation: "web" });
  assert.deepEqual(agyRefusedCall("ask_question", {}, "permission check failed for ask_question"), { operation: "tool" });
  // An ordinary failure is not a refusal.
  assert.equal(agyRefusedCall("run_command", { CommandLine: "false" }, "Command exited with code 1."), null);
  assert.equal(agyRefusedCall("write_file", { Path: "/w/a" }, null), null);
  // The reply Cave writes when the refusal ended the turn stands on its own,
  // in a reloaded transcript as much as under the live card.
  assert.equal(
    agyRefusalEndedTurnText("Antigravity CLI couldn’t run a command"),
    "_Antigravity CLI couldn’t run a command, so it stopped without a reply._",
  );
}

for (const name of [
  "turn-plan", "turn-plan-command-denied", "json-schema", "write-outside-denied",
  "skip-permissions-write-outside", "sandbox-escalation",
]) {
  const turn = summarize(replay(name));
  assert.ok(turn.result, `${name}: has a result`);
}

assert.deepEqual(parseAgyStreamEvent({ event: "telemetry", telemetry: { a: 1 } }), {
  kind: "unknown",
  fingerprint: "telemetry:a",
});
assert.deepEqual(parseAgyStreamEvent([1]), { kind: "unknown", fingerprint: "array" });

// ---------------------------------------------------------------- failures

assert.equal(classifyAgyFailure("authentication failed or timed out", "error"), "signed_out");
assert.equal(classifyAgyFailure("Please sign in", null), "signed_out");
assert.equal(classifyAgyFailure("model gemini-4-neon-low conflicts with --effort high", null), "model_rejected");
assert.equal(classifyAgyFailure("something else", "error"), "other");
for (const kind of ["signed_out", "model_rejected", "conversation_not_found", "interrupted", "timeout", "other"] as const) {
  const message = agyFailureMessage(kind);
  assert.ok(message && !/\/workspace|@|conversation_id/.test(message), `${kind}: fixed copy`);
}
// A timeout says so (#7104): "stopped" reads like the person's own Stop.
assert.match(agyFailureMessage("timeout"), /ran out of time/);

console.log("agy-chat tests passed");

const unrestrictedArgs = buildAgyChatArgs({
  prompt: "hello", permissionMode: "unrestricted", writeGrantDirs: [],
  resumeConversationId: null, model: null, effort: null,
});
assert.ok(unrestrictedArgs.includes("--dangerously-skip-permissions"));
assert.ok(!unrestrictedArgs.includes("accept-edits"));
assert.match(agyAccessNote("unrestricted"), /shell enabled/);
