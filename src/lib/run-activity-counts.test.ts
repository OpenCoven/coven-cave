// #6927 item 5: one fixture, one count, on every surface that reports calls.
import assert from "node:assert/strict";
import { test } from "node:test";

import { callCounts, callOutcomeNotes, callsLabel } from "./run-activity-counts.ts";
import { chatContextDetails, chatRunTotals } from "./chat-session-context.ts";
import { runRailModel } from "./chat-run-rail.ts";
import type { InstrumentTurn } from "./chat-thread-instruments.ts";

// The #6927 screenshots' run: three shell calls succeeded, one without a result.
const TOOLS: NonNullable<InstrumentTurn["tools"]> = [
  { id: "a", name: "Bash", input: "ls", status: "ok", durationMs: 10_000 },
  { id: "b", name: "Bash", input: "pwd", status: "ok", durationMs: 20_000 },
  { id: "c", name: "Bash", input: "cat notes.md", status: "ok", durationMs: 26_000 },
  { id: "d", name: "Bash", input: "make", status: "unknown" },
];
const TURNS: InstrumentTurn[] = [
  { id: "t1", role: "assistant", text: "Done.", createdAt: "2026-10-18T11:55:00Z", durationMs: 256_000, tools: TOOLS },
];

test("the shared model counts every call and names each outcome once", () => {
  const counts = callCounts(TOOLS.map((tool) => tool.status));
  assert.deepEqual(counts, { calls: 4, done: 3, running: 0, failed: 0, requested: 0, rejected: 0, cancelled: 0, unknown: 1 });
  assert.deepEqual(callOutcomeNotes(counts).map((note) => note.text), ["1 without a result"]);
  assert.equal(callsLabel(1), "1 call");
  assert.equal(callsLabel(4), "4 calls");
});

test("the header and the run rail report the same calls as the shared model", () => {
  const counts = callCounts(TOOLS.map((tool) => tool.status));
  const details = chatContextDetails({ turns: TURNS });
  assert.equal(details.calls?.heading, "Calls");
  assert.equal(details.calls?.value, String(counts.calls), "the header counts every call, not only the successes");
  assert.ok(
    details.calls?.rows.some((row) => row.label === "without a result" && row.value === callsLabel(counts.unknown)),
    "the header's breakdown shows the unknown outcome",
  );
  const totals = chatRunTotals(TURNS);
  assert.equal(totals?.line, "4 calls · 4m 16s", "D3: the header says calls, not steps");
  assert.equal(totals?.title, "This chat: 4 tool calls · 1 without a result · 4m 16s spent working");

  const rail = runRailModel(TURNS, { nowMs: Date.parse("2026-10-18T12:00:00Z") });
  assert.equal(rail.calls, counts.calls);
  assert.equal(rail.done, counts.done);
  assert.equal(rail.unknown, counts.unknown);
});
