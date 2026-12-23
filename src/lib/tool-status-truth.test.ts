import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { ToolCallTracker, toPersistedTools } from "./chat-tool-events.ts";
import { mergeToolObservation, retainToolStatus, type ToolStatus } from "./chat-tool-state.ts";
import { verificationEvidenceFromTool } from "./chat-tool-verification.ts";
import { createStreamingTurnViewModel } from "./streaming-turn-view-model.ts";
import { parseHermesResponsesEvent } from "./hermes-responses-stream.ts";
import { parseOpenCodeRunEvent } from "./opencode-stream.ts";
import { extractToolInfo } from "./server/codex-app-server-pool.ts";
import { claudeRefusedCallIds } from "./server/classify-refusal.ts";

// #7104 part 2: a tool's status says what really happened. A refused,
// cancelled or never-run action is neither a success nor a crash.

test("a runtime's own refusal record turns a reported error into a refusal, and nothing else", () => {
  assert.equal(retainToolStatus("error", "rejected"), "rejected");
  assert.equal(retainToolStatus("ok", "rejected"), "ok");
  assert.equal(retainToolStatus("error", "ok"), "error");
  assert.equal(retainToolStatus("rejected", "error"), "rejected");
  assert.equal(retainToolStatus("cancelled", "rejected"), "cancelled");
});

test("Claude's refused call is recorded, streamed and saved as refused, keeping its first output and duration", () => {
  let now = 1_000;
  const context = { runId: "11111111-1111-4111-8111-111111111111", harness: "claude", version: null, protocol: null };
  const tracker = new ToolCallTracker(() => now, "", context);
  tracker.envelopeToolUse("toolu_a", "Write", '{"file_path":"/w/a.md"}');
  tracker.envelopeToolUse("toolu_b", "Bash", '{"command":"exit 1"}');
  now = 1_200;
  const failed = tracker.envelopeToolResult("toolu_a", "permission needed", true)!;
  tracker.envelopeToolResult("toolu_b", "exit 1", true);
  now = 9_000;
  const refused = tracker.envelopeToolRefused("toolu_a")!;
  assert.equal(refused.status, "rejected");
  assert.equal(refused.activity?.phase, "rejected");
  assert.equal(tracker.envelopeToolRefused("toolu_a"), null, "a repeated record changes nothing");
  assert.equal(tracker.envelopeToolRefused("toolu_missing"), null, "an unknown id never creates a call");
  const live = mergeToolObservation(failed, refused);
  assert.equal(live.status, "rejected");
  assert.equal(live.output, "permission needed");
  assert.equal(live.durationMs, 200);
  assert.equal(live.activity?.phase, "rejected");
  const saved = toPersistedTools(tracker.snapshot(), 0)!;
  assert.deepEqual(saved.map((tool) => [tool.id, tool.status, tool.output, tool.durationMs]), [
    ["toolu_a", "rejected", "permission needed", 200],
    ["toolu_b", "error", "exit 1", 200],
  ]);
});

test("a refusal settles a call that never got a result, but never a finished one", () => {
  const tracker = new ToolCallTracker(() => 1_000);
  tracker.envelopeToolUse("open", "Write");
  assert.equal(tracker.envelopeToolRefused("open")?.status, "rejected");
  assert.equal(tracker.envelopeToolResult("open", "late", false), null);
  tracker.envelopeToolUse("done", "Write");
  tracker.envelopeToolResult("done", "wrote it", false);
  assert.equal(tracker.envelopeToolRefused("done"), null);
  assert.deepEqual(tracker.snapshot().map((tool) => tool.status), ["rejected", "ok"]);
});

test("Claude's denial list names the calls by id", () => {
  assert.deepEqual(claudeRefusedCallIds({ permission_denials: [
    { tool_name: "Write", tool_use_id: "toolu_a", tool_input: {} },
    { tool_name: "Bash", tool_input: {} }, { tool_use_id: 7 }, null, { tool_use_id: "" },
  ] }), ["toolu_a"]);
  assert.deepEqual(claudeRefusedCallIds({ permission_denials: "malformed" }), []);
  assert.deepEqual(claudeRefusedCallIds(null), []);
});

test("Codex's warm server reports a declined action as refused, like its exec stream", () => {
  for (const item of [
    { type: "commandExecution", id: "1", command: "rm x", status: "declined" },
    { type: "fileChange", id: "2", changes: [], status: "declined" },
  ]) assert.equal(extractToolInfo(item)?.outcome, "rejected", item.type);
  assert.equal(extractToolInfo({ type: "fileChange", id: "3", status: "failed" })?.outcome, undefined);
  assert.equal(extractToolInfo({ type: "commandExecution", id: "4", status: "completed", exitCode: 2 })?.isError, true);
});

test("Hermes marks every call completed, so its result decides", () => {
  // Result shapes from Hermes's source: tools/terminal_tool.py `_error_json`,
  // agent/display.py `_detect_tool_failure` and tools/results.py.
  const status = (result: unknown) => {
    const event = parseHermesResponsesEvent("response.output_item.done", { item: {
      type: "function_call_output", call_id: "c", status: "completed",
      output: [{ type: "input_text", text: typeof result === "string" ? result : JSON.stringify(result) }],
    } });
    assert.equal(event.kind, "tool_end");
    return event.kind === "tool_end" ? event.outcome ?? (event.isError ? "error" : "ok") : null;
  };
  assert.equal(status({ output: "hi", exit_code: 0, error: null }), "ok");
  assert.equal(status({ output: "", exit_code: 2, error: null }), "error");
  assert.equal(status({ output: "", exit_code: -1, error: "Command denied: recursive delete.", status: "blocked" }), "rejected");
  assert.equal(status({ declined: true, message: "The user declined." }), "rejected");
  assert.equal(status({ error: "Already read.", guardrail_refusal: true }), "rejected");
  assert.equal(status({ success: false, error: "No such file" }), "error");
  assert.equal(status({ error: "No such file" }), "error");
  assert.equal(status({ status: "failed" }), "error");
  assert.equal(status({ success: true, results: [{ error: "one page failed" }, { error: null }] }), "ok");
  assert.equal(status({ result: { error: "a page's own validation text" } }), "ok");
  assert.equal(status({ status: "yielded_to_background", exit_code: null, error: null }), "ok");
  assert.equal(status("plain text that mentions \"error\": a problem"), "ok");
});

test("OpenCode's refused and aborted calls are not failures", () => {
  // Frame shape and messages from OpenCode v1.18.3: cli/cmd/run.ts,
  // core/src/v1/permission.ts and session/processor.ts.
  const status = (state: Record<string, unknown>) => {
    const event = parseOpenCodeRunEvent({ type: "tool_use", sessionID: "ses_1", part: {
      id: "prt_1", type: "tool", callID: "call_1", tool: "bash", state: { input: { command: "ls" }, ...state },
    } });
    assert.equal(event.kind, "tool");
    return event.kind === "tool" ? event.outcome ?? (event.isError ? "error" : "ok") : null;
  };
  assert.equal(status({ status: "completed", output: "a.md" }), "ok");
  assert.equal(status({ status: "error", error: "ENOENT" }), "error");
  assert.equal(status({ status: "error", error: "The user rejected permission to use this specific tool call." }), "rejected");
  assert.equal(status({ status: "error", error: "The user has specified a rule which prevents you from using this specific tool call. Here are some of the relevant rules []" }), "rejected");
  assert.equal(status({ status: "error", error: "Tool execution aborted", metadata: { interrupted: true } }), "cancelled");
  assert.equal(status({ status: "cancelled" }), "cancelled");
  assert.equal(status({ status: "timeout" }), "error");
});

test("a reloaded OpenClaw transcript never invents a result", async () => {
  const home = await mkdtemp(path.join(tmpdir(), "openclaw-truth-"));
  const previous = process.env.OPENCLAW_HOME;
  process.env.OPENCLAW_HOME = home;
  try {
    const { loadConversationFromJsonl } = await import("./openclaw-conversation.ts");
    const dir = path.join(home, "agents", "nova", "sessions");
    await mkdir(dir, { recursive: true });
    const tool = (id: string, status?: string) => ({ type: "message", id, parentId: "a", timestamp: "2026-06-08T06:00:03.000Z",
      message: { role: "tool", name: "exec", content: "text", ...(status ? { status } : {}) } });
    await writeFile(path.join(dir, "s.jsonl"), [
      { type: "message", id: "a", parentId: null, timestamp: "2026-06-08T06:00:02.000Z", message: { role: "assistant", content: "Hi" } },
      tool("none"), tool("done", "completed"), tool("bad", "failed"), tool("no", "rejected"), tool("stop", "cancelled"), tool("new", "future-state"),
    ].map((row) => JSON.stringify(row)).join("\n"));
    const conversation = await loadConversationFromJsonl("s", "nova");
    assert.deepEqual(conversation?.turns[0]?.tools?.map((entry) => entry.status),
      ["unknown", "ok", "error", "rejected", "cancelled", "unknown"]);
  } finally {
    if (previous === undefined) delete process.env.OPENCLAW_HOME;
    else process.env.OPENCLAW_HOME = previous;
    await rm(home, { recursive: true, force: true });
  }
});

const NOT_A_RESULT: ToolStatus[] = ["requested", "approval-requested", "cancel-requested", "rejected", "policy-rejected", "user-rejected", "cancelled", "unknown"];

test("a test command that never finished is no evidence that tests failed", () => {
  for (const status of NOT_A_RESULT) {
    assert.equal(verificationEvidenceFromTool({ id: "1", name: "Bash", input: '{"command":"pnpm test:app"}', status }), null, status);
  }
});

test("the live status line never calls a refused, waiting or cancelled action failed", () => {
  const line = (status: ToolStatus) => createStreamingTurnViewModel({
    turnId: "t", visibleText: "", pending: true, tools: [{ id: "1", name: "Bash", status }],
  }).activity[0]!;
  for (const status of NOT_A_RESULT) assert.notEqual(line(status).state, "failed", status);
  assert.deepEqual(["approval-requested", "cancel-requested"].map((status) => line(status as ToolStatus).state), ["running", "running"]);
  assert.deepEqual(["policy-rejected", "user-rejected", "cancelled"].map((status) => line(status as ToolStatus).state), ["notice", "notice", "notice"]);
  assert.equal(line("approval-requested").label, "Tool call waiting for approval");
  assert.equal(line("cancel-requested").label, "Cancelling a tool call");
  assert.equal(line("policy-rejected").label, "Tool request rejected");
  assert.equal(line("cancelled").label, "Tool call cancelled");
  assert.equal(line("error").state, "failed");
});
