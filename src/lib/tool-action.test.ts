import assert from "node:assert/strict";
import test from "node:test";
import { capLiveToolPayload, LIVE_TOOL_INPUT_CAP, PERSIST_INPUT_CAP, ToolCallTracker, toPersistedTools } from "./chat-tool-events.ts";
import { describeToolCall, displayToolPath, plainCommand, toolInputRecord } from "./tool-action.ts";
import { diffStat } from "./tool-edit-stat.ts";
import { capToolInputJson } from "./tool-input-cap.ts";
import { toolInputAsDiff, toolTargetPath } from "./tool-input-diff.ts";
import { toolCategory } from "./tool-visual.ts";

// #7104 part 2: a tool call in plain words, whatever its runtime calls it.
const say = (name: string, input?: unknown, root?: string) =>
  describeToolCall(name, typeof input === "string" || input === undefined ? input : JSON.stringify(input), root).title;

test("a call reads as an action and its target", () => {
  assert.equal(say("Bash", { command: "pnpm   test\n--watch" }), "Run pnpm test --watch");
  assert.equal(say("Grep", { pattern: "TODO", path: "src" }), "Search for TODO");
  assert.equal(say("Glob", { pattern: "**/*.ts" }), "Search for **/*.ts");
  assert.equal(say("list_dir", { DirectoryPath: "/w/src" }, "/w"), "List src");
  assert.equal(say("Write", { file_path: "/w/a.md", content: "a" }, "/w"), "Write a.md");
  assert.equal(say("WebFetch", { url: "https://example.com/a" }), "Open example.com/a");
  assert.equal(say("WebSearch", { query: "news" }), "Search the web for news");
  assert.equal(say("Task", { description: "Review the diff", prompt: "long" }), "Start an agent: Review the diff");
  assert.equal(say("Skill", { skill: "docx" }), "Use the skill docx");
  assert.equal(say("mcp__github__list_runs", {}), "Use github: list runs");
  assert.equal(say("github.list_runs", {}), "Use github: list runs");
});

test("a call that names nothing still says what it is", () => {
  assert.equal(say("Bash"), "Run a command");
  assert.equal(say("Read", {}), "Read a file");
  assert.equal(say("file_change", { changes: [] }), "Edit a file");
  assert.equal(say("some_new_tool", { odd: { nested: 1 } }), "Use some new tool");
  assert.equal(say(""), "Use a tool");
});

test("wording never claims an outcome", () => {
  for (const name of ["Bash", "Read", "Edit", "Write", "Grep", "WebSearch", "Task", "delete_file", "custom"]) {
    const { verb, plural } = describeToolCall(name, "{}");
    for (const text of [verb, plural]) assert.doesNotMatch(text, /\b(ran|edited|wrote|deleted|searched|opened|started|succeeded|failed)\b/i);
  }
});

test("a login shell wrapper is removed, and nothing else", () => {
  assert.equal(plainCommand("/bin/zsh -lc 'cat marker.txt'"), "cat marker.txt");
  assert.equal(plainCommand("bash -lc \"echo \\\"hi\\\"\""), "echo \"hi\"");
  assert.equal(plainCommand("/bin/zsh -lc 'echo '\\''hi'\\'''"), "echo 'hi'");
  assert.equal(plainCommand("bash -c ls"), "ls");
  assert.equal(plainCommand("bash scripts/x.sh"), "bash scripts/x.sh");
  assert.equal(plainCommand("git commit -c 'x'"), "git commit -c 'x'");
});

test("a long path keeps its file name", () => {
  const long = `/Users/someone/${"folder/".repeat(20)}notes.md`;
  assert.match(displayToolPath(long), /^….*\/notes\.md$/);
  assert.ok(displayToolPath(long).length <= 80);
  assert.equal(displayToolPath("/w/a/b.md", "/w/"), "a/b.md");
  assert.equal(displayToolPath("/work/b.md", "/w"), "/work/b.md");
});

test("every runtime's edit is filed as an edit", () => {
  for (const name of ["Edit", "file_change", "patch", "create", "search_replace", "str_replace_editor", "replace_file_content", "write_file", "delete_file", "apply_patch", "functions.apply_patch"]) assert.equal(toolCategory(name), "edit", name);
  assert.equal(toolCategory("list"), "read");
  assert.equal(toolCategory("shell_command"), "shell");
  assert.equal(say("container.exec", { cmd: ["ls", "-la"] }), "Run ls -la", "a runtime's own namespace is not a connected server");
});

test("each runtime's edit shape shows as a diff", () => {
  const stat = (name: string, input: unknown) => diffStat(toolInputAsDiff(name, JSON.stringify(input)) ?? "");
  for (const [name, input] of [
    ["Edit", { file_path: "/w/a", old_string: "a", new_string: "b\nc" }],
    ["edit", { filePath: "/w/a", oldString: "a", newString: "b\nc" }],
    ["str_replace", { path: "/w/a", old_str: "a", new_str: "b\nc" }],
    ["replace_file_content", { TargetFile: "/w/a", TargetContent: "a", ReplacementContent: "b\nc" }],
    ["Edit", { changes: [{ path: "/w/a", kind: { type: "update" }, diff: "@@ -1 +1,2 @@\n-a\n+b\n+c\n" }] }],
    ["apply_patch", { input: "*** Begin Patch\n*** Update File: /w/a\n@@\n-a\n+b\n+c\n*** End Patch" }],
  ] as const) assert.deepEqual(stat(name, input), { insertions: 2, deletions: 1 }, name);
  assert.equal(toolInputAsDiff("file_change", JSON.stringify({ changes: [{ path: "/w/a", kind: "update" }] })), null, "paths alone are not a diff");
  assert.equal(toolInputAsDiff("Bash", JSON.stringify({ old_string: "a", new_string: "b" })), null);
  assert.equal(toolTargetPath("read_file", JSON.stringify({ target_file: "/w/a" })), "/w/a");
  assert.equal(toolTargetPath("list_dir", JSON.stringify({ DirectoryPath: "/w" })), null, "a folder does not open in the editor");
});

test("a long edit keeps its file, its diff and its counts, live and after a reload", () => {
  const added = Array.from({ length: 900 }, (_, index) => `line ${index} of the new text`).join("\n");
  const input = JSON.stringify({ file_path: "/w/a.md", old_string: "old", new_string: added }, null, 2);
  assert.ok(input.length > LIVE_TOOL_INPUT_CAP);
  const tracker = new ToolCallTracker(() => 1_000);
  const live = tracker.envelopeToolUse("e", "Edit", input)!;
  tracker.envelopeToolResult("e", "ok", false);
  const saved = toPersistedTools(tracker.snapshot(), 0)![0]!;
  assert.ok(Buffer.byteLength(live.input!) <= LIVE_TOOL_INPUT_CAP);
  assert.ok(saved.input!.length <= PERSIST_INPUT_CAP);
  for (const shown of [live.input!, saved.input!]) {
    assert.equal(describeToolCall("Edit", shown).title, "Edit /w/a.md");
    assert.deepEqual(diffStat(toolInputAsDiff("Edit", shown)!), { insertions: 900, deletions: 1 });
    assert.match(shown, /more lines not kept/);
  }
});

test("capping keeps JSON whole, short values untouched, and refuses what it can't cut", () => {
  const capped = JSON.parse(capToolInputJson(JSON.stringify({ command: "x".repeat(9_000), cwd: "/w" }), 2_000)!) as { command: string; cwd: string };
  assert.equal(capped.cwd, "/w");
  assert.match(capped.command, /^x+… [\d,]+ more characters not kept$/);
  const twice = JSON.parse(capToolInputJson(JSON.stringify(capped), 300)!) as { command: string };
  const kept = /^x+/.exec(twice.command)![0].length;
  assert.equal(Number(/… ([\d,]+) more/.exec(twice.command)![1]!.replaceAll(",", "")) + kept, 9_000);
  assert.equal(capToolInputJson("plain text", 5), null);
  assert.equal(capToolInputJson(JSON.stringify(Object.fromEntries(Array.from({ length: 900 }, (_, i) => [`key${i}`, i]))), 500), null);
  assert.ok(capLiveToolPayload("a".repeat(9_000), LIVE_TOOL_INPUT_CAP)!.length <= LIVE_TOOL_INPUT_CAP);
});

test("capping never cuts a file's path, so its card opens the right file", () => {
  const file_path = `/Users/someone/projects/${"nested-folder/".repeat(8)}notes.md`;
  const edits = Array.from({ length: 8 }, (_, i) => ({ old_string: `${i}`.repeat(200), new_string: "n".repeat(200) }));
  const edit = capToolInputJson(JSON.stringify({ file_path, edits }), 3_300)!;
  assert.match(edit, /not kept/, "the edits were cut");
  assert.equal(toolTargetPath("MultiEdit", edit), file_path);
  const changes = Array.from({ length: 4 }, (_, i) => ({ path: `${file_path}.${i}`, kind: "update", diff: "+x".repeat(400) }));
  assert.deepEqual(describeToolCall("file_change", capToolInputJson(JSON.stringify({ changes }), 1_400)).paths, changes.map(({ path }) => path));
});

test("a shortened diff counts changed lines, not the headers of hidden files", () => {
  const changes = Array.from({ length: 300 }, (_, i) => ({ path: `f${i}.md`, kind: "update", diff: "@@ -1 +1 @@\n-old\n+new" }));
  assert.deepEqual(diffStat(toolInputAsDiff("file_change", JSON.stringify({ changes }))!), { insertions: 300, deletions: 300 });
});

test("a chat saved before the fix still names its file and command", () => {
  const cut = JSON.stringify({ file_path: "/w/a.md", old_string: "x".repeat(3_000) }, null, 2).slice(0, 2_000);
  assert.equal(describeToolCall("Edit", cut).title, "Edit /w/a.md");
  assert.deepEqual(toolInputRecord(cut), { file_path: "/w/a.md" });
  assert.equal(toolInputRecord("{\"other\": \"x\", "), null);
});
