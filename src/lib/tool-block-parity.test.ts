import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { agyRefusedCall, parseAgyStreamEvents } from "./agy-chat.ts";
import { toolActivitySummary } from "./chat-tool-batches.ts";
import { flattenToolResultContent, formatToolInputValue, ToolCallTracker, toPersistedTools, type ToolStreamEvent } from "./chat-tool-events.ts";
import { mergeToolObservation, toolStatusLabel, type ToolOutcome, type ToolStatus } from "./chat-tool-state.ts";
import { parseClaudeMessageEnvelope } from "./claude-stream.ts";
import { CODEX_BOOTSTRAP_SCHEMAS, parseCodexStreamEvent } from "./codex-compatibility.ts";
import { COPILOT_EVENT_PROTOCOL_SCHEMAS, copilotToolActions, parseCopilotChatEvent } from "./copilot-stream.ts";
import { parseGrokCompatibilityEvent } from "./grok-compatibility.ts";
import { COMPATIBILITY_ADAPTERS } from "./harness-adapters.ts";
import { parseHermesResponsesEvent } from "./hermes-responses-stream.ts";
import { BUILTIN_OPENCLAW_TOOL_PROFILES, parseOpenClawToolEvent } from "./openclaw-compatibility.ts";
import { parseOpenCodeRunEvent } from "./opencode-stream.ts";
import { extractToolInfo } from "./server/codex-app-server-pool.ts";
import { CLAUDE_COMPATIBILITY_PROFILES } from "./runtime-compatibility.ts";
import { claudeRefusedCallIds } from "./server/classify-refusal.ts";
import { describeToolCall } from "./tool-action.ts";

// #7104 part 2: every runtime's tool events become the same block. Each case
// runs frames through that runtime's own parser and Cave's recorder, then
// checks the block a reader sees while it streams and after a reload.
//
// "capture" frames were recorded from the runtime. "source" frames follow its
// published source or contract because the repo holds no recording; they prove
// how Cave treats that shape, not that the runtime sent it.

type Call =
  | { op: "request"; id: string; name: string; input?: unknown }
  | { op: "start"; id: string; name: string; input?: unknown }
  | { op: "end"; id: string; output?: unknown; isError?: boolean; outcome?: ToolOutcome }
  | { op: "refused"; id: string };
type Block = { title: string; status: string; output: string | null; category: string };
type Case = { evidence: "capture" | "source"; calls: Call[]; blocks: Block[]; summary: string };

/** What the transcript shows for a call, live or saved. */
const block = (tool: { name: string; input?: string; output?: string; status: ToolStatus }): Block => {
  const action = describeToolCall(tool.name, tool.input);
  return { title: action.title, status: toolStatusLabel(tool.status), output: tool.output?.trim() || null, category: action.category };
};

function run(calls: Call[]) {
  let now = 1_000;
  const tracker = new ToolCallTracker(() => now);
  const live = new Map<string, ToolStreamEvent>();
  const push = (event: ToolStreamEvent | null) => {
    if (!event) return;
    const previous = live.get(event.id);
    live.set(event.id, previous ? mergeToolObservation(previous, event) : event);
  };
  for (const call of calls) {
    now += 400;
    if (call.op === "request") push(tracker.envelopeToolUse(call.id, call.name, formatToolInputValue(call.input), 0));
    else if (call.op === "start") push(tracker.envelopeToolStart(call.id, call.name, formatToolInputValue(call.input), 0));
    else if (call.op === "refused") push(tracker.envelopeToolRefused(call.id));
    else if (call.op === "end") push(tracker.envelopeToolResult(call.id, typeof call.output === "string" ? call.output : formatToolInputValue(call.output), call.isError ?? false, call.outcome));
  }
  return { live: [...live.values()], saved: toPersistedTools(tracker.snapshot(), 0) ?? [] };
}

const lines = async (path: string) => (await readFile(new URL(path, import.meta.url), "utf8")).split("\n").filter(Boolean).map((line) => JSON.parse(line) as unknown);

function codexCalls(frames: unknown[], schemaId: string): Call[] {
  const schema = CODEX_BOOTSTRAP_SCHEMAS.find((candidate) => candidate.id === schemaId)!;
  return frames.flatMap((frame): Call[] => {
    const event = parseCodexStreamEvent(frame, schema);
    if (event?.kind === "tool_start") return [{ op: "start", id: event.id, name: event.name, input: event.input }];
    if (event?.kind === "tool_end") return [
      { op: "request", id: event.id, name: event.name, input: event.input },
      { op: "end", id: event.id, output: event.output, isError: event.isError, outcome: event.outcome },
    ];
    return [];
  });
}

function codexWarmCalls(items: Record<string, unknown>[]): Call[] {
  return items.flatMap((item): Call[] => {
    const info = extractToolInfo(item);
    return info ? [
      { op: "start", id: String(item.id), name: info.name, input: info.input },
      { op: "end", id: String(item.id), output: info.output, isError: info.isError, outcome: info.outcome },
    ] : [];
  });
}

function claudeCalls(frames: unknown[]): Call[] {
  return frames.flatMap((frame): Call[] => [
    ...parseClaudeMessageEnvelope(frame, CLAUDE_COMPATIBILITY_PROFILES[0]!).flatMap((event): Call[] =>
      event.kind === "tool-use" ? [{ op: "request", id: event.id, name: event.name, input: event.input }]
        : event.kind === "tool-result" ? [{ op: "end", id: event.toolUseId, output: flattenToolResultContent(event.content), isError: event.isError }]
          : []),
    ...claudeRefusedCallIds(frame).map((id): Call => ({ op: "refused", id })),
  ]);
}

function copilotCalls(frames: unknown[]): Call[] {
  return frames.flatMap((frame) => {
    const event = parseCopilotChatEvent(frame, COPILOT_EVENT_PROTOCOL_SCHEMAS[0]!);
    return event ? copilotToolActions(event).flatMap((action): Call[] =>
      action.op === "use" ? [{ op: "request", id: action.id, name: action.name, input: action.input }]
        : action.op === "start" ? [{ op: "start", id: action.id, name: action.name, input: action.input }]
          : action.op === "result" ? [{ op: "end", id: action.id, output: action.output, isError: action.isError }] : []) : [];
  });
}

function agyCalls(frames: unknown[]): Call[] {
  return frames.flatMap(parseAgyStreamEvents).flatMap((event): Call[] =>
    event.kind === "tool_start" ? [{ op: "start", id: event.id, name: event.name, input: event.input }]
      : event.kind === "tool_end" ? [{ op: "end", id: event.id, output: event.output ?? "", isError: event.isError, outcome: event.isError && agyRefusedCall(event.name, event.input, event.output) ? "rejected" : undefined }]
        : []);
}

function hermesCalls(frames: Array<[string, unknown]>): Call[] {
  return frames.flatMap(([name, payload]): Call[] => {
    const event = parseHermesResponsesEvent(name, payload);
    return event.kind === "tool_start" ? [{ op: "request", id: event.id, name: event.name, input: event.input }]
      : event.kind === "tool_end" ? [{ op: "end", id: event.id, output: flattenToolResultContent(event.output), isError: event.isError, outcome: event.outcome }]
        : [];
  });
}

const hermesCall = (id: string, name: string, args: unknown, result: unknown): Array<[string, unknown]> => [
  ["response.output_item.done", { item: { type: "function_call", call_id: id, name, arguments: JSON.stringify(args) } }],
  ["response.output_item.done", { item: { type: "function_call_output", call_id: id, status: "completed", output: [{ type: "input_text", text: JSON.stringify(result) }] } }],
];

function openCodeCalls(frames: unknown[]): Call[] {
  return frames.flatMap((frame): Call[] => {
    const event = parseOpenCodeRunEvent(frame);
    return event.kind === "tool" ? [
      { op: "request", id: event.id, name: event.name, input: event.input },
      { op: "end", id: event.id, output: event.output, isError: event.isError, outcome: event.outcome },
    ] : [];
  });
}

const openCodeTool = (callID: string, tool: string, state: unknown) => ({ type: "tool_use", sessionID: "ses_1", part: { id: `prt_${callID}`, type: "tool", callID, tool, state } });

function openClawCalls(frames: Array<{ event: string; payload: unknown }>): Call[] {
  return frames.flatMap(({ event: name, payload }): Call[] => {
    const event = parseOpenClawToolEvent(name, payload, BUILTIN_OPENCLAW_TOOL_PROFILES[0]!);
    return event.kind === "tool_start" ? [{ op: "start", id: event.id, name: event.name, input: event.input }]
      : event.kind === "tool_end" ? [
        { op: "request", id: event.id, name: event.name },
        { op: "end", id: event.id, output: event.output, isError: event.isError },
      ] : [];
  });
}

function grokCalls(frames: unknown[], schema: Parameters<typeof parseGrokCompatibilityEvent>[1]): Call[] {
  return frames.flatMap((frame): Call[] => {
    const event = parseGrokCompatibilityEvent(frame, schema);
    return event.kind === "tool_request" ? [{ op: "request", id: event.id, name: event.name, input: event.input }]
      : event.kind === "tool_start" ? [{ op: "start", id: event.id, name: event.name, input: event.input }]
        : event.kind === "tool_end" ? [{ op: "end", id: event.id, output: event.output, isError: event.isError }] : [];
  });
}

const shown = (title: string, status: string, category: string, output: string | null = null): Block => ({ title, status, output, category });

async function cases(): Promise<Record<string, Case[]>> {
  const grokSchema = JSON.parse(await readFile(new URL("./fixtures/grok/1.0.46-unsigned-proposal.json", import.meta.url), "utf8")).schemas[0];
  const grokFrames = JSON.parse(await readFile(new URL("./fixtures/grok/1.0.46-tool-read.json", import.meta.url), "utf8")) as unknown[];
  const openClaw = JSON.parse(await readFile(new URL("./openclaw-fixtures/tool-lifecycle-v1.json", import.meta.url), "utf8")) as { frames: Array<{ event: string; payload: unknown }> };
  const agyShell = agyCalls(await lines("./fixtures/agy/1.5.27-turn-tools.stream.jsonl"));
  const agyRefused = agyCalls(await lines("./fixtures/agy/1.5.27-deny-rule-write.stream.jsonl"));
  const agyOutput = agyShell.filter((call) => call.op === "end").map((call) => String((call as { output: unknown }).output).trim());
  const agyRefusal = String((agyRefused.find((call) => call.op === "end") as { output: unknown }).output);
  const codex: Case[] = [
    { evidence: "capture", calls: codexCalls(await lines("./fixtures/codex/0.160.0-tool-lifecycle.jsonl"), "codex-jsonl-v1"),
      blocks: [shown("Run cat marker.txt", "Succeeded", "shell", "CAVE_ACTIVITY_CANARY")], summary: "1 call · ran 1 command" },
    { evidence: "capture", calls: codexCalls(await lines("./fixtures/codex/0.179.0-tool-lifecycle.jsonl"), "codex-jsonl-0.179-v1"),
      blocks: [shown("Run a command", "Succeeded", "shell")], summary: "1 call · ran 1 command" },
    // exec_events.rs at rust-v0.160.0: file_change carries paths only, and a
    // command may end "declined".
    { evidence: "source", calls: codexCalls([
      { type: "item.completed", item: { id: "f", type: "file_change", changes: [{ path: "/w/a.md", kind: "update" }, { path: "/w/b.md", kind: "add" }], status: "completed" } },
      { type: "item.completed", item: { id: "g", type: "file_change", changes: [{ path: "/w/c.md", kind: "delete" }], status: "completed" } },
      { type: "item.completed", item: { id: "n", type: "command_execution", command: "/bin/zsh -lc 'rm x'", aggregated_output: "", status: "declined" } },
      { type: "item.completed", item: { id: "m", type: "mcp_tool_call", server: "github", tool: "list_runs", arguments: { repo: "a" }, status: "completed" } },
    ], "codex-jsonl-v1"),
      blocks: [shown("Edit 2 files", "Succeeded", "edit"), shown("Delete /w/c.md", "Succeeded", "edit"), shown("Run rm x", "Rejected", "shell"), shown("Use github: list runs", "Succeeded", "mcp")],
      summary: "4 calls · changed 3 files, made 1 other call" },
    { evidence: "source", calls: codexWarmCalls([
      { type: "fileChange", id: "f", changes: [{ path: "/w/a.md", kind: { type: "update" }, diff: "@@ -1 +1 @@\n-a\n+b\n" }], status: "completed" },
      { type: "commandExecution", id: "n", command: "/bin/zsh -lc 'rm x'", status: "declined" },
    ]),
      blocks: [shown("Edit /w/a.md", "Succeeded", "edit"), shown("Run rm x", "Rejected", "shell")], summary: "2 calls · changed 1 file" },
  ];
  return {
    codex, "codex-ollama": codex, "codex-lmstudio": codex,
    claude: [
      // Bash pair recorded from Claude Code 2.1.220 (route-claude-rate-limit-frame).
      { evidence: "capture", calls: claudeCalls([
        { type: "assistant", message: { role: "assistant", content: [{ type: "tool_use", id: "toolu_1", name: "Bash", input: { command: "echo hi", description: "Print hi" } }] } },
        { type: "user", message: { role: "user", content: [{ tool_use_id: "toolu_1", type: "tool_result", content: "hi", is_error: false }] } },
      ]), blocks: [shown("Run echo hi", "Succeeded", "shell", "hi")], summary: "1 call · ran 1 command" },
      { evidence: "source", calls: claudeCalls([
        { type: "assistant", message: { role: "assistant", content: [{ type: "tool_use", id: "toolu_2", name: "Write", input: { file_path: "/w/a.md", content: "a" } }] } },
        { type: "user", message: { role: "user", content: [{ tool_use_id: "toolu_2", type: "tool_result", content: "permission needed", is_error: true }] } },
        { type: "result", permission_denials: [{ tool_name: "Write", tool_use_id: "toolu_2", tool_input: {} }] },
      ]), blocks: [shown("Write /w/a.md", "Rejected", "edit", "permission needed")], summary: "1 call" },
    ],
    copilot: [{ evidence: "capture", calls: copilotCalls(await lines("./fixtures/copilot/1.0.70-tool-lifecycle.jsonl")),
      blocks: [shown("Run pwd", "Succeeded", "shell", "/workspace")], summary: "1 call · ran 1 command" }],
    grok: [{ evidence: "capture", calls: grokCalls(grokFrames, grokSchema),
      blocks: [shown("Read marker.txt", "Succeeded", "read", formatToolInputValue((grokFrames[2] as { rawOutput: unknown }).rawOutput)!)], summary: "1 call · read 1 file" }],
    agy: [
      { evidence: "capture", calls: agyShell, blocks: [shown("Run ls -la", "Succeeded", "shell", agyOutput[0]!), shown("Run ls -la sub", "Succeeded", "shell", agyOutput[1]!)], summary: "2 calls · ran 2 commands" },
      { evidence: "capture", calls: agyRefused, blocks: [shown("Write /workspace/project/f.txt", "Rejected", "edit", agyRefusal)], summary: "1 call" },
    ],
    hermes: [{ evidence: "source", calls: hermesCalls([
      ...hermesCall("h1", "read_file", { path: "/w/a.md" }, { content: "a", total_lines: 1 }),
      ...hermesCall("h2", "terminal", { command: "rm x" }, { output: "", exit_code: -1, error: "Command denied", status: "blocked" }),
      ...hermesCall("h3", "patch", { mode: "replace", path: "/w/a.md", old_string: "a", new_string: "b" }, { success: true }),
    ]), blocks: [
      shown("Read /w/a.md", "Succeeded", "read", JSON.stringify({ content: "a", total_lines: 1 })),
      shown("Run rm x", "Rejected", "shell", JSON.stringify({ output: "", exit_code: -1, error: "Command denied", status: "blocked" })),
      shown("Edit /w/a.md", "Succeeded", "edit", JSON.stringify({ success: true })),
    ], summary: "3 calls · read 1 file, changed 1 file" }],
    openclaw: [{ evidence: "source", calls: openClawCalls(openClaw.frames), blocks: [
      shown("Run echo hi", "Succeeded", "shell", formatToolInputValue({ text: "hi", exitCode: 0 })!),
      shown("Edit a file", "Failed", "edit", formatToolInputValue({ status: "failed", text: "validation failed" })!),
    ], summary: "2 calls · ran 1 command" }],
    opencode: [{ evidence: "source", calls: openCodeCalls([
      openCodeTool("o1", "read", { status: "completed", input: { filePath: "/w/a.md" }, output: "a" }),
      openCodeTool("o2", "edit", { status: "error", input: { filePath: "/w/a.md", oldString: "a", newString: "b" }, error: "The user rejected permission to use this specific tool call." }),
      openCodeTool("o3", "bash", { status: "completed", input: { command: "ls" }, output: "a.md" }),
    ]), blocks: [
      shown("Read /w/a.md", "Succeeded", "read", "a"),
      shown("Edit /w/a.md", "Rejected", "edit", "The user rejected permission to use this specific tool call."),
      shown("Run ls", "Succeeded", "shell", "a.md"),
    ], summary: "3 calls · read 1 file, ran 1 command" }],
  };
}

test("every chat harness has a tool fixture", async () => {
  const supported = COMPATIBILITY_ADAPTERS.filter((adapter) => adapter.chatSupported).map((adapter) => adapter.id).sort();
  const covered = await cases();
  assert.deepEqual(Object.keys(covered).sort(), supported, "a new harness needs its own tool case here");
  for (const [harness, list] of Object.entries(covered)) for (const entry of list) assert.ok(entry.calls.length, `${harness}: its frames reached the recorder`);
});

test("each harness's calls show the same block live and after a reload, with the right status", async () => {
  for (const [harness, list] of Object.entries(await cases())) for (const { calls, blocks, summary } of list) {
    const { live, saved } = run(calls);
    assert.deepEqual(live.map(block), blocks, `${harness} live`);
    assert.deepEqual(saved.map(block), blocks, `${harness} reloaded`);
    assert.equal(toolActivitySummary(live), summary, `${harness} summary`);
    assert.equal(toolActivitySummary(saved), summary, `${harness} saved summary`);
    assert.deepEqual(saved.map((tool) => tool.durationMs), live.map((tool) => tool.durationMs), `${harness} duration`);
  }
});

test("one action reads the same in every harness's own vocabulary", () => {
  const same = (expected: string, calls: Array<[string, unknown]>) => {
    for (const [name, input] of calls) assert.equal(describeToolCall(name, JSON.stringify(input)).title, expected, `${name} ${JSON.stringify(input)}`);
  };
  same("Read /w/a.md", [["Read", { file_path: "/w/a.md" }], ["read", { filePath: "/w/a.md" }], ["read_file", { target_file: "/w/a.md" }], ["read_file", { path: "/w/a.md" }], ["view_file", { AbsolutePath: "/w/a.md" }], ["view", { path: "/w/a.md" }]]);
  same("Run git status", [["Bash", { command: "git status" }], ["Bash", { command: "/bin/zsh -lc 'git status'" }], ["run_command", { CommandLine: "git status" }], ["shell", { command: "git status" }], ["terminal", { command: "git status" }], ["exec", { command: "git status" }], ["bash", { command: "git status" }]]);
  same("Edit /w/a.md", [["Edit", { file_path: "/w/a.md" }], ["edit", { filePath: "/w/a.md" }], ["file_change", { changes: [{ path: "/w/a.md", kind: "update" }] }], ["patch", { path: "/w/a.md" }], ["search_replace", { file_path: "/w/a.md" }], ["replace_file_content", { TargetFile: "/w/a.md" }]]);
});
