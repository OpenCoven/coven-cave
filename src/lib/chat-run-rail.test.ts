import assert from "node:assert/strict";
import {
  runRailModel,
  runRailCommand,
  runRailCommandPreview,
  runRailDuration,
  runRailSegmentLabel,
  runRailTickLabel,
  runRailTicks,
} from "./chat-run-rail.ts";
import type { InstrumentTurn } from "./chat-thread-instruments.ts";

const NOW = Date.parse("2026-08-09T12:00:00.000Z");

const turn = (id: string, tools: InstrumentTurn["tools"]): InstrumentTurn => ({
  id,
  role: "assistant",
  text: "",
  createdAt: "2026-08-09T11:00:00.000Z",
  tools,
});

// ── counts ──────────────────────────────────────────────────────────────────
{
  const model = runRailModel(
    [
      turn("t1", [
        { id: "a", name: "read_file", status: "ok", durationMs: 100 },
        { id: "b", name: "bash", status: "ok", durationMs: 300 },
      ]),
      turn("t2", [
        { id: "c", name: "str_replace", status: "error", durationMs: 100 },
        { id: "d", name: "grep", status: "running", durationMs: 0 },
      ]),
    ],
    { nowMs: NOW },
  );
  assert.equal(model.calls, 4, "every tool call across every turn is counted");
  assert.equal(model.done, 2, "ok calls are done");
  assert.equal(model.failed, 1, "error calls are failed");
  assert.equal(model.running, 1, "running calls are in flight");
  assert.equal(model.totalMs, 500, "total tool time sums durations");
}

// ── timeline proportions ────────────────────────────────────────────────────
{
  const model = runRailModel(
    [turn("t", [
      { id: "a", name: "bash", status: "ok", durationMs: 750 },
      { id: "b", name: "read_file", status: "ok", durationMs: 250 },
    ])],
    { nowMs: NOW },
  );
  assert.equal(model.segments.length, 2);
  assert.ok(Math.abs(model.segments[0].ratio - 0.75) < 1e-9, "a segment's width is its share of run time");
  assert.ok(Math.abs(model.segments[1].ratio - 0.25) < 1e-9);
  assert.equal(model.segments[0].category, "shell", "bash classifies as shell");
  assert.equal(model.segments[1].category, "read", "read_file classifies as read");
}
{
  // A zero-duration call must still be visible: dropping it would under-report
  // the run, and a 0-width segment is the same as not drawing it.
  const model = runRailModel(
    [turn("t", [
      { id: "a", name: "bash", status: "ok", durationMs: 1000 },
      { id: "b", name: "read_file", status: "ok", durationMs: 0 },
    ])],
    { nowMs: NOW },
  );
  assert.ok(model.segments[1].ratio > 0, "a zero-duration call still gets a visible share");
}
{
  // Every duration missing: fall back to equal shares rather than dividing by
  // zero and rendering NaN widths.
  const model = runRailModel(
    [turn("t", [
      { id: "a", name: "bash", status: "ok" },
      { id: "b", name: "bash", status: "ok" },
    ])],
    { nowMs: NOW },
  );
  assert.equal(model.totalMs, 0);
  for (const s of model.segments) assert.ok(Number.isFinite(s.ratio) && s.ratio > 0, "no NaN widths when nothing reported a duration");
}
{
  const repeatedTools = [
    turn("assistant-1", [
      { id: "create_5", name: "create", status: "ok", durationMs: 10 },
      { id: "view_5", name: "view", status: "ok", durationMs: 10 },
    ]),
    turn("assistant-2", [
      { id: "create_5", name: "create", status: "ok", durationMs: 10 },
      { id: "view_5", name: "view", status: "ok", durationMs: 10 },
    ]),
  ];
  const first = runRailModel(repeatedTools, { nowMs: NOW });
  const second = runRailModel(repeatedTools, { nowMs: NOW });
  assert.equal(
    new Set(first.segments.map((segment) => segment.id)).size,
    first.segments.length,
    "tool ids that repeat across turns still produce unique timeline identities",
  );
  assert.deepEqual(
    first.segments.map((segment) => segment.id),
    second.segments.map((segment) => segment.id),
    "timeline identities remain stable across equivalent renders",
  );
}

// ── tool mix ────────────────────────────────────────────────────────────────
{
  const model = runRailModel(
    [turn("t", [
      { id: "a", name: "read_file", status: "ok", durationMs: 1 },
      { id: "b", name: "read_file", status: "ok", durationMs: 1 },
      { id: "c", name: "bash", status: "ok", durationMs: 1 },
    ])],
    { nowMs: NOW },
  );
  assert.deepEqual(
    model.mix.map((m) => [m.category, m.count]),
    [["read", 2], ["shell", 1]],
    "mix counts by category, in the shared legend order",
  );
  assert.ok(Math.abs(model.mix[0].ratio - 2 / 3) < 1e-9, "mix ratios are shares of total calls");
  assert.ok(
    model.mix.every((m) => m.count > 0),
    "categories that never occurred are absent — an empty legend row is noise",
  );
}

// ── doing now / stopped at / last step ──────────────────────────────────────
{
  const live = runRailModel(
    [turn("t", [
      { id: "a", name: "bash", status: "ok", durationMs: 10 },
      { id: "b", name: "bash", status: "running", input: '{"command":"git status --short"}', durationMs: 3400 },
    ])],
    { nowMs: NOW },
  );
  assert.equal(live.now?.heading, "Doing now", "a running call reads as live");
  assert.equal(live.now?.command, "git status --short", "the command is pulled out of the tool input");

  const stopped = runRailModel(
    [turn("t", [{ id: "a", name: "bash", status: "error", input: '{"command":"git worktree prune"}' }])],
    { nowMs: NOW },
  );
  assert.equal(stopped.now?.heading, "Stopped at", "a failed last call reads as a stop");

  const finished = runRailModel(
    [turn("t", [{ id: "a", name: "read_file", status: "ok", input: '{"path":"src/app.ts"}' }])],
    { nowMs: NOW },
  );
  assert.equal(finished.now?.heading, "Last step", "a clean finish is neither live nor stopped");
  assert.equal(finished.now?.command, "src/app.ts", "a read call falls back to its path");

  assert.equal(runRailModel([], { nowMs: NOW }).now, null, "no calls means no now-panel at all");
}

// ── command extraction ──────────────────────────────────────────────────────
assert.equal(runRailCommand(undefined), null);
assert.equal(runRailCommand("   "), null);
assert.equal(runRailCommand("ls -la"), "ls -la", "a bare string input is the command");
assert.equal(runRailCommand('{"command":"echo hi"}'), "echo hi");
assert.equal(runRailCommand('{"pattern":"TODO"}'), "TODO", "a search call shows its pattern");
assert.equal(
  runRailCommand('{"path":"a.ts","command":"cat a.ts"}'),
  "cat a.ts",
  "a command outranks a bare path when both are present",
);
assert.equal(runRailCommand('{"other":1}'), null, "an object with nothing readable renders nothing, never [object Object]");
// Streaming tool input is frequently truncated mid-JSON; show the raw text
// rather than blanking the panel while a call is in flight.
assert.equal(runRailCommand('{"command":"npm ins'), '{"command":"npm ins');

// ── durations ───────────────────────────────────────────────────────────────
assert.equal(runRailDuration(820), "820ms");
assert.equal(runRailDuration(3400), "3.4s");
assert.equal(runRailDuration(55600), "56s");
assert.equal(runRailDuration(260000), "4m 20s");
assert.equal(runRailDuration(59600), "1m", "59.6s rounds to a minute, never '1m 60s'");
assert.equal(runRailDuration(44280000), "12h 18m", "the frame's OPEN readout");
assert.equal(runRailDuration(null), null);
assert.equal(runRailDuration(-1), null, "a negative duration is not rendered as a number");

// ── open time ───────────────────────────────────────────────────────────────
{
  const model = runRailModel([], { nowMs: NOW, conversationCreatedAt: "2026-08-08T23:42:00.000Z" });
  assert.equal(model.openMs, NOW - Date.parse("2026-08-08T23:42:00.000Z"));
  assert.equal(runRailModel([], { nowMs: NOW }).openMs, null, "no createdAt means no OPEN readout");
  assert.equal(
    runRailModel([], { nowMs: NOW, conversationCreatedAt: "not-a-date" }).openMs,
    null,
    "an unparseable createdAt yields null rather than NaN",
  );
  assert.equal(
    runRailModel([], { nowMs: NOW, conversationCreatedAt: "2099-01-01T00:00:00.000Z" }).openMs,
    null,
    "a future createdAt (clock skew) yields null rather than a negative age",
  );
}

// ── ticks ───────────────────────────────────────────────────────────────────
assert.deepEqual(runRailTicks(56000), [0, 14000, 28000, 42000, 56000], "five evenly spaced axis ticks");
assert.deepEqual(runRailTicks(0), [], "no ticks for a run with no measured time");

// ── #6927 item 9: the axis starts at 0s, and each segment names itself ─────
assert.equal(runRailTickLabel(0), "0s", "the axis origin reads 0s, not 0ms");
assert.equal(runRailTickLabel(14000), "14s", "later ticks use the rail's duration format");
assert.equal(
  runRailSegmentLabel({ id: "a", category: "shell", ratio: 1, durationMs: 10_000, status: "ok" }),
  "shell · 10s · Succeeded",
  "a segment's label names its category, duration and outcome",
);
assert.equal(
  runRailSegmentLabel({ id: "b", category: "edit", ratio: 0.01, durationMs: Number.NaN, status: "unknown" }),
  "edit · no measured time · No result reported",
  "an unmeasured segment says so instead of printing a dash",
);

// ── #6927 item 10: the last step previews its first line ────────────────────
assert.deepEqual(
  runRailCommandPreview("cat <<'EOF' > notes.md\nline one\nline two\nEOF"),
  { preview: "cat <<'EOF' > notes.md", truncated: true },
  "a multi-line command previews its first line and offers the rest",
);
assert.deepEqual(
  runRailCommandPreview("\n\n  pnpm test  \n"),
  { preview: "pnpm test", truncated: false },
  "blank lines around a one-line command are not more to show",
);
assert.deepEqual(runRailCommandPreview("pnpm test"), { preview: "pnpm test", truncated: false });
{
  const long = "x".repeat(200);
  const { preview, truncated } = runRailCommandPreview(long);
  assert.equal(truncated, true, "an over-long single line is truncated");
  assert.equal(preview.length, 121, "120 characters plus an ellipsis");
  assert.ok(preview.endsWith("…"));
}

console.log("chat-run-rail.test.ts: ok");

const unresolved = runRailModel([turn("uncertain", [
  { id: "request", name: "read", status: "requested" },
  { id: "lost", name: "write", status: "unknown" },
])], { nowMs: NOW });
assert.equal(unresolved.done, 0);
assert.equal(unresolved.failed, 0);
assert.equal(unresolved.running, 0);
assert.equal(unresolved.requested, 1);
assert.equal(unresolved.unknown, 1);
assert.equal(unresolved.now?.heading, "No result reported");

const rejection = runRailModel([turn("denied", [{ id: "a", name: "Bash", status: "rejected" }])], { nowMs: 0 });
assert.equal(rejection.rejected, 1);
assert.equal(rejection.done + rejection.failed + rejection.running + rejection.unknown, 0);
assert.equal(rejection.now?.heading, "Rejected");

const declined = runRailModel([turn("declined", [
  { id: "policy", name: "Bash", status: "policy-rejected" },
  { id: "user", name: "Edit", status: "user-rejected" },
  { id: "approval", name: "Write", status: "approval-requested" },
  { id: "stopped", name: "Read", status: "cancelled" },
])], { nowMs: NOW });
assert.equal(declined.rejected, 2, "policy and user rejections are rejections, not unknown outcomes");
assert.equal(declined.requested, 1, "an approval request has not executed");
assert.equal(declined.cancelled, 1);
assert.equal(declined.done + declined.failed + declined.running + declined.unknown, 0);
assert.equal(declined.now?.heading, "Cancelled");
const policyLast = runRailModel([turn("policy", [{ id: "p", name: "Bash", status: "policy-rejected" }])], { nowMs: NOW });
assert.equal(policyLast.now?.heading, "Rejected");
const cancelling = runRailModel([turn("cancelling", [{ id: "c", name: "Bash", status: "cancel-requested" }])], { nowMs: NOW });
assert.equal(cancelling.running, 1, "a requested cancellation may still be executing");
assert.equal(cancelling.now?.heading, "Doing now");
