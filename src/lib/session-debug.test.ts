import assert from "node:assert/strict";
import {
  appendEvents,
  nextAfterSeq,
  isDebugSessionLive,
  shouldPollEvents,
  formatEventPayload,
  buildDebugBundle,
  debugFileName,
  type DebugStreamHealth,
  type DebugTurn,
} from "./session-debug.ts";
import { sessionRow } from "../../tests/fixtures/session-row.ts";

const ev = (seq: number, kind = "tool_use") => ({
  seq,
  id: `e${seq}`,
  session_id: "s1",
  kind,
  payload_json: "{}",
  created_at: "2026-06-10T00:00:00Z",
});

// appendEvents: appends, dedupes by seq, keeps ascending order
assert.deepEqual(appendEvents([], [ev(1), ev(2)]).map((e) => e.seq), [1, 2]);
assert.deepEqual(
  appendEvents([ev(1), ev(2)], [ev(2), ev(3)]).map((e) => e.seq),
  [1, 2, 3],
  "overlapping seqs are deduped",
);
const same = [ev(1)];
assert.equal(appendEvents(same, [ev(1)]), same, "pure-duplicate append returns the same array");
assert.equal(appendEvents(same, []), same, "empty append returns the same array");
assert.deepEqual(
  appendEvents([ev(2)], [ev(1)]).map((e) => e.seq),
  [1, 2],
  "out-of-order incoming gets sorted",
);

// nextAfterSeq: cursor for the next ?afterSeq= fetch
assert.equal(nextAfterSeq([]), 0);
assert.equal(nextAfterSeq([ev(1), ev(7)]), 7);

// isDebugSessionLive: any witness saying "live" wins — sessions-list status,
// client transport phase, or the server run buffer (done: false)
{
  const idle: Parameters<typeof isDebugSessionLive>[0] = { status: null, clientPhase: "idle", serverStatus: null };
  const buffer = (done: boolean) => ({
    done,
    oldestRetainedSeq: 1,
    latestSeq: 5,
    retainedEventCount: 5,
    retainedBytes: 100,
    hasEvictedEvents: false,
    liveTails: 0,
  });
  assert.equal(isDebugSessionLive(idle), false, "no witness => not live");
  assert.equal(isDebugSessionLive({ ...idle, status: "running" }), true, "sessions-list row wins");
  for (const clientPhase of ["connecting", "streaming", "resuming"] as const) {
    assert.equal(
      isDebugSessionLive({ ...idle, clientPhase }),
      true,
      `client ${clientPhase} phase wins without a sessions-list row (poll lag / missing row)`,
    );
  }
  for (const clientPhase of ["settled", "degraded", "stopped"] as const) {
    assert.equal(
      isDebugSessionLive({ ...idle, clientPhase }),
      false,
      `terminal client ${clientPhase} phase is not a live witness`,
    );
  }
  assert.equal(
    isDebugSessionLive({ ...idle, serverStatus: buffer(false) }),
    true,
    "an undone server run buffer self-detects runs this pane didn't start",
  );
  assert.equal(
    isDebugSessionLive({ ...idle, serverStatus: buffer(true) }),
    false,
    "a finished buffer is not a live witness",
  );
  assert.equal(
    isDebugSessionLive({ status: "completed", clientPhase: "settled", serverStatus: buffer(true) }),
    false,
    "all witnesses terminal => not live",
  );
}

// shouldPollEvents: only while live and visible
assert.equal(shouldPollEvents({ live: true, visible: true }), true);
assert.equal(shouldPollEvents({ live: true, visible: false }), false);
assert.equal(shouldPollEvents({ live: false, visible: true }), false);

// filterEvents: case-insensitive over kind + raw payload; reference-stable when blank
import { filterEvents } from "./session-debug.ts";
{
  const tail = [
    { ...ev(1, "tool_use"), payload_json: '{"name":"grep"}' },
    { ...ev(2, "output"), payload_json: '{"data":"Error: ENOENT /tmp/x"}' },
    { ...ev(3, "lifecycle"), payload_json: "{}" },
  ];
  assert.equal(filterEvents(tail, ""), tail, "blank query returns the same array (memo bail)");
  assert.equal(filterEvents(tail, "   "), tail, "whitespace-only query is blank");
  assert.deepEqual(
    filterEvents(tail, "TOOL").map((e) => e.seq),
    [1],
    "kind matches are case-insensitive",
  );
  assert.deepEqual(
    filterEvents(tail, "enoent").map((e) => e.seq),
    [2],
    "payload text matches without parsing the JSON",
  );
  assert.deepEqual(filterEvents(tail, "nope").map((e) => e.seq), [], "no match → empty");
}

// formatEventPayload: pretty-prints JSON, passes through non-JSON untouched
assert.equal(formatEventPayload('{"a":1}'), '{\n  "a": 1\n}');
assert.equal(formatEventPayload("not json"), "not json");
assert.equal(
  formatEventPayload('{"data":"\\u001b[31mError\\u001b[39m\\r\\nWorkspace: /tmp/project\\r\\n"}'),
  "Error\nWorkspace: /tmp/project",
  "output event data should be decoded, ANSI-stripped, and line-normalized",
);
assert.ok(
  !formatEventPayload('{"data":"\\u001b[31mError\\u001b[39m"}').includes("\\u001b"),
  "output event display should not expose JSON-escaped ANSI sequences",
);

// buildDebugBundle: shape + familiar narrowed to {id, harness, model}
const env = { appVersion: "0.1.2-test", exportedAt: "2026-07-17T12:00:00Z" };
const streamHealth: DebugStreamHealth = {
  client: {
    phase: "streaming",
    runId: "run-1",
    cursor: 7,
    resumeAttempts: 1,
    gapDetected: false,
    needsTranscriptResync: false,
    lastEventAt: "2026-07-17T11:59:59Z",
    lastErrorAt: null,
    lastError: null,
  },
  server: {
    done: false,
    oldestRetainedSeq: 2,
    latestSeq: 7,
    retainedEventCount: 6,
    retainedBytes: 4096,
    hasEvictedEvents: true,
    liveTails: 1,
  },
  serverStatusError: null,
};
const familiar = { id: "f1", display_name: "Nova", role: "dev", harness: "claude", model: "opus" };
const bundle = buildDebugBundle({
  session: sessionRow({ id: "s1" }),
  familiar,
  turns: [{ id: "t1", role: "user", text: "hi", createdAt: "2026-06-10T00:00:00Z" }],
  events: [ev(1)],
  streamHealth,
  environment: env,
});
assert.equal(bundle.session?.id, "s1");
assert.deepEqual(bundle.familiar, { id: "f1", harness: "claude", model: "opus" });
assert.equal(bundle.turns.length, 1);
assert.equal(bundle.events.length, 1);
assert.equal(bundle.streamHealth, streamHealth, "bundle carries the exact stream-health snapshot reference");
assert.deepEqual(bundle.environment, env, "bundle carries the repro environment block verbatim");
assert.equal(
  buildDebugBundle({ session: null, familiar: null, turns: [], events: [], streamHealth, environment: env })
    .familiar,
  null,
);
const turnsRef: DebugTurn[] = [{ id: "t1", role: "user", text: "hi", createdAt: "2026-06-10T00:00:00Z" }];
assert.equal(
  buildDebugBundle({
    session: null,
    familiar: null,
    turns: turnsRef,
    events: [],
    streamHealth,
    environment: env,
  }).turns,
  turnsRef,
  "attachment-free turns are passed by reference, not cloned",
);

// exportDebugTurn: preview-only attachment fields are stripped from exports
import { exportDebugTurn } from "./session-debug.ts";

const plainTurn: DebugTurn = { id: "t1", role: "user", text: "hi", createdAt: "2026-06-10T00:00:00Z" };
assert.equal(exportDebugTurn(plainTurn), plainTurn, "no attachments → same reference (no clone)");

const attachedTurn = {
  ...plainTurn,
  attachments: [
    { name: "shot.png", mimeType: "image/png", size: 12, dataUrl: "data:image/png;base64,AAAA" },
  ],
};
const exported = exportDebugTurn(attachedTurn);
assert.deepEqual(
  exported.attachments,
  [{ name: "shot.png", size: 12 }],
  "preview-only fields (dataUrl, mimeType) are stripped; metadata survives",
);
assert.deepEqual(
  attachedTurn.attachments[0].dataUrl,
  "data:image/png;base64,AAAA",
  "the live turn is not mutated by exporting",
);
const strippedBundle = buildDebugBundle({
  session: null,
  familiar: null,
  turns: [attachedTurn],
  events: [],
  streamHealth,
  environment: env,
});
const strippedAttachment = strippedBundle.turns[0].attachments?.[0];
assert.ok(strippedAttachment);
assert.equal(
  strippedAttachment.dataUrl,
  undefined,
  "bundle turns go through exportDebugTurn — no base64 previews in Copy all / Download",
);

// debugFileName
assert.equal(debugFileName("s1"), "debug-s1.json");
assert.equal(debugFileName(null), "debug-session.json");

// ── per-session debug events cache: reopen restores the drained tail (A2) ───
import {
  clearDebugEventsCacheForTest,
  readDebugEventsCache,
  writeDebugEventsCache,
} from "./session-debug.ts";

{
  clearDebugEventsCacheForTest();
  assert.equal(readDebugEventsCache("s1"), null, "cold cache → null (pane starts from seq 0)");

  const tail = { events: [ev(1), ev(2)], cursor: 2, tailCapped: false };
  writeDebugEventsCache("s1", tail);
  assert.equal(readDebugEventsCache("s1"), tail, "hit returns the exact stored snapshot");

  const capped = { events: [ev(1), ev(2), ev(3)], cursor: 3, tailCapped: true };
  writeDebugEventsCache("s1", capped);
  assert.equal(readDebugEventsCache("s1"), capped, "rewrite replaces the snapshot for the key");
  assert.equal(
    readDebugEventsCache("s1")?.tailCapped,
    true,
    "tailCapped survives the round-trip so the Load-more notice reappears on reopen",
  );

  // LRU bound: writing beyond the cap evicts the least recently touched key.
  clearDebugEventsCacheForTest();
  for (let i = 0; i < 8; i++) {
    writeDebugEventsCache(`s${i}`, { events: [ev(1)], cursor: 1, tailCapped: false });
  }
  readDebugEventsCache("s0"); // touch s0 so s1 is now the oldest
  writeDebugEventsCache("s8", { events: [ev(1)], cursor: 1, tailCapped: false });
  assert.notEqual(readDebugEventsCache("s0"), null, "recently read key survives eviction");
  assert.equal(readDebugEventsCache("s1"), null, "least recently touched key is evicted at the cap");
  assert.notEqual(readDebugEventsCache("s8"), null, "newest write is retained");

  clearDebugEventsCacheForTest();
  assert.equal(readDebugEventsCache("s8"), null, "test hook clears the cache");
}

// ── turnActualModel / turnMetaSummary: native identity + usage meta ───────
import { turnActualModel, turnMetaSummary } from "./session-debug.ts";

const baseTurn: DebugTurn = { id: "t1", role: "assistant", text: "hi", createdAt: "2026-07-17T00:00:00Z" };
const reported = { schemaVersion: 1, harness: "copilot", version: "1.0.82", model: "claude-sonnet-5" };
const reportedMetadata = { harness: "copilot", model: "saved-intent", confirmedModel: "legacy-inferred", runtimeIdentity: reported };

assert.equal(turnActualModel(baseTurn), null, "no responseMetadata means no native model");
for (const responseMetadata of [
  { model: "opus-4" },
  { model: "opus-4", confirmedModel: "sonnet-4.6" },
  { ...reportedMetadata, runtimeIdentity: { ...reported, schemaVersion: 99 } },
  { ...reportedMetadata, harness: "codex" },
  { ...reportedMetadata, runtimeIdentity: { ...reported, model: null } },
]) {
  assert.equal(turnActualModel({ ...baseTurn, responseMetadata }), null,
    "legacy intent, invalid reports and unreported models stay unavailable");
}
assert.equal(turnActualModel({ ...baseTurn, responseMetadata: reportedMetadata }), "claude-sonnet-5");
assert.equal(turnActualModel({ ...baseTurn, role: "user", responseMetadata: reportedMetadata }), null,
  "user-authored metadata cannot supply native identity");

const unavailableIdentity = "Runtime not recorded · Model not reported";
assert.equal(turnMetaSummary(baseTurn), unavailableIdentity);
assert.equal(turnMetaSummary({ ...baseTurn, responseMetadata: { model: "opus-4" } }), unavailableIdentity);
assert.equal(turnMetaSummary({ ...baseTurn, role: "user" }), null, "user rows have no runtime identity to report");
assert.equal(
  turnMetaSummary({ ...baseTurn, responseMetadata: reportedMetadata }),
  "copilot 1.0.82 · claude-sonnet-5",
  "the exact runtime version and model remain visible together",
);
assert.equal(
  turnMetaSummary({ ...baseTurn, responseMetadata: { ...reportedMetadata, runtimeIdentity: { ...reported, version: null, model: null } } }),
  "copilot · Version not reported · Model not reported",
);
assert.equal(
  turnMetaSummary({ ...baseTurn, usage: { inputTokens: 1000, outputTokens: 234 }, costUsd: 0.08 }),
  `${unavailableIdentity} · 1.2k tok · $0.08`,
  "usage does not fill missing model provenance",
);
assert.equal(
  turnMetaSummary({ ...baseTurn, responseMetadata: reportedMetadata, usage: { inputTokens: 1000, outputTokens: 234 }, costUsd: 0.08 }),
  "copilot 1.0.82 · claude-sonnet-5 · 1.2k tok · $0.08",
);
assert.equal(turnMetaSummary({ ...baseTurn, usage: { inputTokens: 0, outputTokens: 0 } }), unavailableIdentity);

console.log("session-debug core assertions passed");

// ═══════════════════════════════════════════════════════════════════════════
// CHAT-D4-01 — interleaved tool segments (src/lib/turn-segments.ts).
// Lives here because test:app is an explicit script list (no package.json
// edits) and this is the non-contended lib test file in it.
// ═══════════════════════════════════════════════════════════════════════════

import { readFileSync } from "node:fs";
import { groupConsecutiveTools, segmentTurn, type TurnSegment } from "./turn-segments.ts";

type TestTool = { id: string; textOffset?: number };

function segmented(text: string, tools: TestTool[]): TurnSegment<TestTool>[] {
  const segs = segmentTurn(text, tools);
  assert.ok(segs, "the turn is segmented");
  return segs;
}

function textAt(segs: TurnSegment<TestTool>[], index: number): string {
  const seg = segs[index];
  assert.ok(seg?.kind === "text", `segment ${index} is prose`);
  return seg.text;
}

// ── Legacy passthrough: turns without offsets render exactly as today ──────
assert.equal(segmentTurn("some text", undefined), null, "no tools → null (legacy)");
assert.equal(segmentTurn("some text", []), null, "empty tools → null (legacy)");
assert.equal(
  segmentTurn<TestTool>("some text", [{ id: "a" }]),
  null,
  "tools without textOffset (stored transcripts) → null (legacy trailing rollup)",
);
assert.equal(
  segmentTurn("some text", [{ id: "a", textOffset: 0 }, { id: "b" }]),
  null,
  "ANY tool missing an offset disables segmentation — never a half-interleaved turn",
);

// ── Basic interleave: tool between paragraphs, in chronological order ──────
{
  const text = "Intro para.\n\nSecond para.\n\nThird para.";
  // Tool arrived mid-first-paragraph (offset 4): snaps FORWARD to the start
  // of the next paragraph, never splitting a paragraph in half.
  const segs = segmented(text, [{ id: "t1", textOffset: 4 }]);
  assert.deepEqual(
    segs.map((s) => s.kind),
    ["text", "tools", "text"],
    "tool renders between prose spans",
  );
  assert.equal(textAt(segs, 0), "Intro para.\n\n", "first span is a verbatim slice");
  assert.equal(textAt(segs, 2), "Second para.\n\nThird para.");
  assert.equal(
    segs.filter((s) => s.kind === "text").map((s) => s.text).join(""),
    text,
    "text spans reassemble the full text verbatim",
  );
}

// ── Offset 0: tool that ran before any prose renders FIRST ─────────────────
{
  const segs = segmented("Answer prose.", [{ id: "t1", textOffset: 0 }]);
  assert.deepEqual(segs.map((s) => s.kind), ["tools", "text"], "pre-prose tool leads the turn");
}

// ── Past-end offsets clamp to a trailing group (graceful degradation) ──────
{
  const segs = segmented("Short.", [{ id: "t1", textOffset: 9999 }]);
  assert.deepEqual(segs.map((s) => s.kind), ["text", "tools"]);
}

// ── Fence safety: blank lines INSIDE a code fence are not boundaries ───────
{
  const text = "Before.\n\n```ts\nconst a = 1;\n\nconst b = 2;\n```\n\nAfter.";
  // Offset lands inside the fence (after "const a = 1;") — must snap past
  // the fence to the paragraph after it, never splitting the fence open.
  const inFence = text.indexOf("const b") - 1;
  const segs = segmented(text, [{ id: "t1", textOffset: inFence }]);
  assert.deepEqual(segs.map((s) => s.kind), ["text", "tools", "text"]);
  assert.ok(textAt(segs, 0).includes("```\n"), "the whole fence stays in the span before the tool");
  assert.equal(textAt(segs, 2), "After.");
  const fenceCount = (textAt(segs, 0).match(/```/g) ?? []).length;
  assert.equal(fenceCount % 2, 0, "no span ends inside an unterminated fence");
}

// ── Same-offset tools group consecutively, preserving arrival order ────────
{
  const text = "Para one.\n\nPara two.";
  const segs = segmented(text, [
    { id: "first", textOffset: 3 },
    { id: "second", textOffset: 3 },
  ]);
  assert.deepEqual(segs.map((s) => s.kind), ["text", "tools", "text"]);
  const group = segs[1];
  assert.ok(group.kind === "tools");
  assert.deepEqual(
    group.tools.map((t) => t.id),
    ["first", "second"],
    "same-offset tools render as one consecutive group in arrival order",
  );
}

// ── Streaming stability: appended text lands AFTER the tool ────────────────
{
  // Tool arrived when the text was exactly "First para." (offset = length).
  const tools = [{ id: "t1", textOffset: "First para.".length }];
  const before = segmented("First para.", tools);
  assert.deepEqual(before.map((s) => s.kind), ["text", "tools"], "mid-stream: tool trails current text");
  // More text streams in: it belongs to the NEXT span; the prose before the
  // tool is unchanged — settled spans never move retroactively.
  const after = segmented("First para.\n\nSecond para.", tools);
  assert.deepEqual(after.map((s) => s.kind), ["text", "tools", "text"]);
  assert.equal(textAt(after, 0).trim(), textAt(before, 0).trim(), "span before the tool is stable across appends");
  assert.equal(textAt(after, 2), "Second para.", "appended text falls into the following span");
}

// ── Tool-only turn (no prose yet): pure tool segments ──────────────────────
{
  const segs = segmented("", [{ id: "t1", textOffset: 0 }]);
  assert.deepEqual(segs.map((s) => s.kind), ["tools"]);
}

// ── Consecutive repeated tool runs stay bounded by a different tool ───────
{
  const runs = groupConsecutiveTools([
    { id: "read-1", name: "Read" },
    { id: "read-2", name: " read " },
    { id: "grep-1", name: "Grep" },
    { id: "read-3", name: "Read" },
  ]);
  assert.deepEqual(
    runs.map((run) => run.tools.map((tool) => tool.id)),
    [["read-1", "read-2"], ["grep-1"], ["read-3"]],
    "only adjacent calls with the same normalized name roll up",
  );
  assert.deepEqual(
    runs.map((run) => run.name),
    ["Read", "Grep", "Read"],
    "each run retains the first call's display name",
  );

  const separatedByProse = groupConsecutiveTools([
    { id: "read-before", name: "Read", textOffset: 0 },
    { id: "read-after", name: "Read", textOffset: 24 },
  ]);
  assert.deepEqual(
    separatedByProse.map((run) => run.tools.map((tool) => tool.id)),
    [["read-before"], ["read-after"]],
    "same-name calls captured on opposite sides of prose never roll up",
  );
}

// ── Source pins ─────────────────────────────────────────────────────────────
const chatViewSource = [
  readFileSync(new URL("../components/chat-view.tsx", import.meta.url), "utf8"),
  readFileSync(new URL("../components/chat-view/chat-transcript.tsx", import.meta.url), "utf8"),
  readFileSync(new URL("../components/chat-view/chat-stream-events.ts", import.meta.url), "utf8"),
].join("\n");
const bubbleSource = readFileSync(new URL("../components/message-bubble.tsx", import.meta.url), "utf8");
const turnSegmentsSource = readFileSync(new URL("./turn-segments.ts", import.meta.url), "utf8");
const convRouteSource = readFileSync(
  new URL("../app/api/chat/conversation/[id]/route.ts", import.meta.url),
  "utf8",
);

// The tool_use SSE handler captures the offset at the tool's FIRST event —
// the length of the text accumulated so far — and settle events preserve it.
assert.match(
  chatViewSource,
  /\[\.\.\.tools, \{ \.\.\.incoming, textOffset: t\.text\.length \}\]/,
  "CHAT-D4-01: new tool events record the accumulated text length as textOffset",
);
assert.match(
  chatViewSource,
  /textOffset: x\.textOffset,/,
  "CHAT-D4-01: settle/update events keep the offset captured at first arrival",
);
assert.doesNotMatch(
  turnSegmentsSource,
  /always lands in the span FOLLOWING that tool/,
  "CHAT-D4-01: turn-segments comments must not overstate mid-paragraph snap behavior",
);
assert.match(
  turnSegmentsSource,
  /later text in that same paragraph[\s\S]*?can remain before the tool/,
  "CHAT-D4-01: turn-segments comments should document mid-paragraph streaming behavior",
);

// TurnRow uses the persisted offset model to keep live tools chronological,
// then settles non-edit activity and edit cards into their durable sections.
assert.match(
  chatViewSource,
  /segmentTurn\(\s*presentedProjection\.visible,\s*turn\.tools,\s*\)[\s\S]*?node: <ToolRuns tools=\{segment\.tools\} \/>/,
  "assistant turns preserve live tool chronology through text-offset segments",
);
assert.match(
  chatViewSource,
  /const settledTools = !turn\.pending && turn\.tools\?\.length \? turn\.tools : \[\];[\s\S]*const editCards = settledTools\.filter\(isEditCard\);[\s\S]*const otherTools = settledTools\.filter/,
  "settled turns partition edit cards from grouped non-edit activity",
);
assert.doesNotMatch(
  chatViewSource.match(/function TurnRowImpl[\s\S]*?\n}\n\n(?:export )?type TurnRowProps/)?.[0] ?? "",
  /<ChatToolActivityLayout/,
  "TurnRow no longer routes the shared response through the obsolete fixed-slot layout",
);
// Exclusivity, not just existence. The segment assertion above pins that ONE
// <ToolRuns> renders inside the chronology map; it says nothing about a second
// one elsewhere in the same turn, which is exactly what renders every tool
// twice. The predecessor guard was a flat `doesNotMatch(/<ToolRuns/)` — correct
// while the component was banned outright, and unusable once it became the
// legitimate path. Counting keeps the protection without the ban.
assert.equal(
  (chatViewSource.match(/function TurnRowImpl[\s\S]*?\n}\n\n(?:export )?type TurnRowProps/)?.[0] ?? "")
    .match(/<ToolRuns\b/g)?.length ?? 0,
  1,
  "TurnRow renders <ToolRuns> exactly once — a second call site double-renders every tool",
);

// MessageBubble: only the LAST text span streams (progressive markdown);
// settled spans render with pending=false. The cursor this once also gated
// was removed in cave-1yslk; `pending` still drives progressive rendering.
assert.match(
  bubbleSource,
  /pending=\{pending && i === lastTextIdx\}/,
  "CHAT-D4-01: progressive render applies only to the last text span",
);
assert.match(
  bubbleSource,
  /<MarkdownContent text=\{content\} pending=\{pending\} onOpenUrl=\{onOpenUrl\} \/>/,
  "CHAT-D4-01: segment-less bubbles keep the single MarkdownContent render",
);

// Round-trip: the conversation write route passes tool arrays through whole,
// so textOffset on persisted tools survives serialization without migration.
assert.match(
  convRouteSource,
  /\.\.\.\(Array\.isArray\(value\.tools\) \? \{ tools: value\.tools \} : \{\}\)/,
  "CHAT-D4-01: conversation route round-trips whole tool objects (textOffset survives)",
);

console.log("turn-segments (CHAT-D4-01) tests passed");
