// @ts-nocheck
// The chat session's context row (Chat.dc.html 2a ③) must state facts, never
// invent them: a stat with no value doesn't render.
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  chatContextDetails,
  chatContextStats,
  chatRunTotals,
  formatContextDuration,
  formatReplyDuration,
} from "./chat-session-context.ts";

test("detail cards count every call and elapsed time", () => {
  const details = chatContextDetails({
    turns: [
      {
        role: "assistant",
        durationMs: 23 * 60_000 + 10_000,
        reasoning: "considered options",
        tools: [
          { name: "Bash", input: "pnpm test", status: "ok", durationMs: 10 * 60_000 },
          { name: "Read", status: "ok", durationMs: 5 * 60_000 },
          { name: "Edit", status: "error", durationMs: 2 * 60_000 },
          { name: "Bash", input: "gh pr view 42", status: "ok", durationMs: 30_000 },
        ],
      },
    ],
    usage: {
      inputTokens: 8_700,
      outputTokens: 2_600,
      cacheReadTokens: 4_100,
      cacheCreationTokens: 1_700,
    },
    model: "anthropic/claude-haiku-4-5",
  });

  // Every call, whatever its outcome (#6927 item 5): the failed edit counts
  // and is named in the breakdown.
  assert.equal(details.calls?.heading, "Calls");
  assert.equal(details.calls?.value, "4");
  assert.deepEqual(details.calls?.rows.map((row) => [row.label, row.value]), [
    ["shell", "1 call"],
    ["read", "1 call"],
    ["edit", "1 call"],
    ["github", "1 call"],
    ["failed", "1 call"],
  ]);
  assert.equal(details.elapsed?.value, "23m 10s");
  assert.deepEqual(details.elapsed?.rows.map((row) => row.label), ["thinking", "tools"]);
  // Context fill has one home, the composer meter (#5944), so the header's
  // detail cards no longer carry a context card.
  assert.equal("context" in details, false);
});

test("run totals put the whole chat's calls and active time on one line", () => {
  const run = (status, durationMs) => ({ role: "assistant", durationMs, tools: [{ name: "Read", status, durationMs: 4_000 }] });
  const totals = chatRunTotals([run("ok", 38_000), { role: "user" }, run("unknown", 22_000)]);
  assert.equal(totals.line, "2 calls · 1m 00s", "every turn counts, not only the last run");
  assert.equal(totals.title, "This chat: 2 tool calls · 1 without a result · 1m 00s spent working");
  assert.equal(totals.details.calls.value, "2");
  // Only the parts that are real.
  assert.equal(chatRunTotals([{ role: "assistant", durationMs: 38_000 }]).line, "38s");
  assert.equal(chatRunTotals([{ role: "assistant", tools: [{ name: "Read", status: "ok" }] }]).line, "1 call");
  assert.equal(chatRunTotals([{ role: "assistant" }]), null);
  assert.equal(chatRunTotals([]), null);
});

test("stats carry the last run's tokens and cost — each only when real", () => {
  assert.deepEqual(chatContextStats({}), []);
  const stats = chatContextStats({
    usage: { inputTokens: 12_000, outputTokens: 400 },
    costUsd: 0.08,
    model: "claude-opus-5",
  });
  assert.deepEqual(stats.map((stat) => stat.id), ["tokens", "cost"]);
});

test("the header strip never repeats the composer's context meter", () => {
  // A Codex run that reported no model: its run total (10.9M) used to read
  // "context 10.9M / 200k" in red here while the composer read "≈100%".
  const stats = chatContextStats({
    usage: { inputTokens: 1_200_000, outputTokens: 40_000, cacheReadTokens: 9_700_000 },
  });
  assert.deepEqual(stats.map((stat) => stat.id), ["tokens"]);
  const fits = chatContextStats({
    usage: { inputTokens: 12_000, outputTokens: 400 },
    model: "claude-opus-5",
  });
  assert.deepEqual(fits.map((stat) => stat.id), ["tokens"]);
});

test("a zero-cost, zero-token run reports nothing rather than zeroes", () => {
  const stats = chatContextStats({
    usage: { inputTokens: 0, outputTokens: 0 },
    costUsd: 0,
    model: "claude-opus-5",
  });
  assert.deepEqual(stats.map((stat) => stat.id), []);
});

test("duration reads in the row's compact grammar", () => {
  assert.equal(formatContextDuration(undefined), null);
  assert.equal(formatContextDuration(0), null);
  assert.equal(formatContextDuration(38_000), "38s");
  assert.equal(formatContextDuration(252_000), "4m 12s");
  assert.equal(formatContextDuration(3_780_000), "1h 03m");
  // A reply that took any time never says "0s".
  assert.equal(formatReplyDuration(200), "1s");
  assert.equal(formatReplyDuration(65_000), "1m 05s");
  assert.equal(formatReplyDuration(0), null);
});
