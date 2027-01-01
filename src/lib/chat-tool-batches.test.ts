// The tool-activity card's pure model (Chat.dc.html 2a ④): batches derived
// from the transcript's own textOffset, and the skill/MCP chips above them.
import assert from "node:assert/strict";
import test from "node:test";

import {
  batchLabel,
  LONG_RUNNING_BATCH_MS,
  formatBatchDuration,
  toolActivitySummary,
  toolBatches,
  turnSkills,
  type BatchTool,
} from "./chat-tool-batches.ts";

const tool = (over: Partial<BatchTool> & Pick<BatchTool, "id" | "name">): BatchTool => ({ status: "ok", ...over });

test("consecutive calls sharing a text offset are one batch", () => {
  const batches = toolBatches([
    tool({ id: "a", name: "Bash", textOffset: 0, durationMs: 400 }),
    tool({ id: "b", name: "Grep", textOffset: 0, durationMs: 200 }),
    tool({ id: "c", name: "Read", textOffset: 180, durationMs: 100 }),
    tool({ id: "d", name: "Edit", textOffset: 180, durationMs: 300 }),
  ]);

  assert.equal(batches.length, 2, "the offset moves once, so there are two blocks");
  assert.deepEqual(batches[0].toolIds, ["a", "b"]);
  assert.deepEqual(batches[1].toolIds, ["c", "d"]);
  assert.equal(batches[0].index, 1);
  assert.equal(batches[1].index, 2);
  assert.equal(batches[0].headToolId, "a", "the header renders above the batch's first row");
});

test("a batch names its distinct actions in plain words, in first-use order", () => {
  const [batch] = toolBatches([
    tool({ id: "a", name: "Bash", textOffset: 0 }),
    tool({ id: "b", name: "Grep", textOffset: 0 }),
    tool({ id: "c", name: "Bash", textOffset: 0 }),
  ]);
  assert.equal(batch.label, "Run commands · Search files", "a repeated action is named once");
});

test("a wide fan-out rolls its label up rather than wrapping", () => {
  const [batch] = toolBatches(
    ["Bash", "Grep", "Read", "Edit", "WebFetch"].map((name, i) =>
      tool({ id: `t${i}`, name, textOffset: 0 }),
    ),
  );
  assert.equal(batch.label, "Run a command · Search files · Read a file +2");
});

test("mode reports the shape the transcript can actually see", () => {
  const single = toolBatches([tool({ id: "a", name: "Bash", textOffset: 0, durationMs: 400 })]);
  assert.equal(single[0].mode, "single call");

  const several = toolBatches([
    tool({ id: "a", name: "Bash", textOffset: 0, durationMs: 400 }),
    tool({ id: "b", name: "Grep", textOffset: 0, durationMs: 200 }),
  ]);
  assert.equal(several[0].mode, "2 calls", "no start times means no parallelism claim");

  const slow = toolBatches([
    tool({ id: "a", name: "Bash", textOffset: 0, durationMs: LONG_RUNNING_BATCH_MS }),
  ]);
  assert.equal(slow[0].mode, "long-running", "a long wait is the headline, not the count");
});

test("a batch sums its calls' wall time, and stays silent without one", () => {
  const [timed] = toolBatches([
    tool({ id: "a", name: "Bash", textOffset: 0, durationMs: 400 }),
    tool({ id: "b", name: "Grep", textOffset: 0, durationMs: 250 }),
  ]);
  assert.equal(timed.durationMs, 650);

  const [untimed] = toolBatches([tool({ id: "a", name: "Bash", textOffset: 0 })]);
  assert.equal(untimed.durationMs, undefined, "no reported duration invents no number");
});

test("the batch tint follows the block's dominant register", () => {
  const [batch] = toolBatches([
    tool({ id: "a", name: "Read", textOffset: 0 }),
    tool({ id: "b", name: "Read", textOffset: 0 }),
    tool({ id: "c", name: "Edit", textOffset: 0 }),
  ]);
  assert.equal(batch.category, "read", "the majority wins, not the last call");
});

test("a legacy turn with no offsets is one batch, not one per call", () => {
  const batches = toolBatches([
    tool({ id: "a", name: "Bash" }),
    tool({ id: "b", name: "Grep" }),
    tool({ id: "c", name: "Read" }),
  ]);
  assert.equal(batches.length, 1, "transcripts persisted before textOffset render unbanded");
  assert.deepEqual(batches[0].toolIds, ["a", "b", "c"]);
});

test("an offsetless call joins the batch in progress", () => {
  const batches = toolBatches([
    tool({ id: "a", name: "Bash", textOffset: 0 }),
    tool({ id: "b", name: "Grep" }),
    tool({ id: "c", name: "Read", textOffset: 120 }),
  ]);
  assert.equal(batches.length, 2);
  assert.deepEqual(batches[0].toolIds, ["a", "b"]);
});

test("activity summary counts calls and says what was read, changed and run", () => {
  const tools = [
    tool({ id: "a", name: "Grep", textOffset: 0 }),
    tool({ id: "b", name: "Read", textOffset: 0 }),
    tool({ id: "c", name: "Glob", textOffset: 0 }),
    tool({ id: "d", name: "Bash", textOffset: 0 }),
  ];
  assert.equal(
    toolActivitySummary(tools),
    "4 calls · read 1 file, made 2 searches, ran 1 command",
    "says what the calls did, in plain words",
  );
  const edit = (id: string, status: BatchTool["status"], path: string) => ({ ...tool({ id, name: "Edit", textOffset: 0 }), status, input: JSON.stringify({ file_path: path }) });
  assert.equal(toolActivitySummary([edit("a", "ok", "/w/a"), edit("b", "ok", "/w/a"), edit("c", "ok", "/w/b")]), "3 calls · changed 2 files", "one file edited twice is one file");
  for (const status of ["rejected", "policy-rejected", "user-rejected", "cancelled", "unknown", "requested", "running", "error"] as const) {
    assert.equal(toolActivitySummary([edit("a", status, "/w/a")]), "1 call", `a ${status} edit never counts as a change`);
  }
  const failed = tool({ id: "f", name: "Bash", textOffset: 0, status: "error" });
  assert.equal(toolActivitySummary([failed]), "1 call · ran 1 command", "a command that exited with an error still ran");
  assert.equal(toolActivitySummary([{ ...failed, status: "rejected" }]), "1 call", "a refused command did not");
});

test("activity summary shows singular 'call' for one tool", () => {
  const tools = [tool({ id: "a", name: "UnknownTool", textOffset: 0 })];
  assert.equal(toolActivitySummary(tools), "1 call");
});

test("activity summary returns empty string for empty array", () => {
  assert.equal(toolActivitySummary([]), "");
});

test("a band's duration keeps the precision the number deserves", () => {
  assert.equal(formatBatchDuration(400), "0.4s", "a fast batch never reads as taking no time");
  assert.equal(formatBatchDuration(20), "0.1s", "work that happened is never rounded away to zero");
  assert.equal(formatBatchDuration(1600), "2s");
  assert.equal(formatBatchDuration(19 * 60_000 + 4000), "19m 4s");
  assert.equal(formatBatchDuration(2 * 3_600_000), "2h");
  assert.equal(formatBatchDuration(undefined), "", "no reported time renders no time");
});

test("skills are the capabilities the turn actually reached for", () => {
  const skills = turnSkills([
    tool({ id: "a", name: "Skill", input: '{"skill":"release-audit"}' }),
    tool({ id: "b", name: "Bash" }),
    tool({ id: "c", name: "Skill", input: '{"skill":"release-audit"}' }),
    tool({ id: "d", name: "mcp__github__list_runs" }),
    tool({ id: "e", name: "mcp__github__get_release" }),
  ]);

  assert.deepEqual(
    skills.map((s) => [s.id, s.name, s.source, s.calls]),
    [
      ["skill:release-audit", "release-audit", "skill", 2],
      ["mcp:github", "GitHub", "mcp", 2],
    ],
    "first-use order, one chip per capability, counted",
  );
});

test("a skill names itself from whichever key the harness used", () => {
  const skills = turnSkills([
    tool({ id: "a", name: "Skill", input: '{"command":"/branch-to-merge extra args"}' }),
    tool({ id: "b", name: "Skill", input: "deep-research" }),
  ]);
  assert.deepEqual(
    skills.map((s) => s.name),
    ["branch-to-merge", "deep-research"],
  );
});

test("an unnamed skill yields no chip", () => {
  assert.deepEqual(
    turnSkills([
      tool({ id: "a", name: "Skill" }),
      tool({ id: "b", name: "Skill", input: "{not json" }),
      tool({ id: "c", name: "Skill", input: '{"args":"nothing useful"}' }),
    ]),
    [],
    "a capability the payload cannot name is worse than none",
  );
});

test("ordinary tools are not mistaken for capabilities", () => {
  assert.deepEqual(turnSkills([tool({ id: "a", name: "Bash" }), tool({ id: "b", name: "Read" })]), []);
});

test("a group of one tool names each thing it did", () => {
  const change = (kind: string) => tool({ id: kind, name: "file_change", input: JSON.stringify({ changes: [{ path: "/w/a.md", kind }] }) });
  assert.equal(batchLabel([change("delete"), change("update")]), "Delete a file · Edit a file");
  assert.equal(batchLabel([change("delete"), change("delete")]), "Delete files");
});

test("status checks and clicks are not counted as commands or web pages (#7104)", () => {
  const ok = (name: string, input: unknown = {}) => ({ id: name, name, status: "ok" as const, input: JSON.stringify(input) });
  assert.equal(toolActivitySummary([ok("run_command", { CommandLine: "pnpm test" }), ok("command_status", { CommandId: "1" }), ok("command_status", { CommandId: "1" })]),
    "3 calls · ran 1 command, made 2 other calls");
  assert.equal(toolActivitySummary([ok("open_browser_url", { Url: "https://example.com" }), ok("browser_scroll"), ok("click_browser_pixel")]),
    "3 calls · opened 1 web page, made 2 other calls");
});
