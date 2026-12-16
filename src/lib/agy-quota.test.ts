// `agy usage --json` quota parsing and its usage-chip copy (#6854).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { agyQuotaGroupFor, agyQuotaWindowTitle, parseAgyQuota } from "./agy-quota.ts";
import {
  buildChatUsagePlanSnapshot,
  chatUsagePlanTooltip,
  formatChatUsagePlanSummary,
  monthlyUsagePeriod,
  withProviderQuota,
} from "./chat-usage-plan.ts";

const fixtures = path.join(path.dirname(fileURLToPath(import.meta.url)), "fixtures", "agy");
const read = (name: string) => readFileSync(path.join(fixtures, `1.5.27-${name}`), "utf8");

test("the 1.5.27 report parses into groups, models and buckets", () => {
  const groups = parseAgyQuota(read("usage-partial.json"));
  assert.ok(groups);
  assert.deepEqual(groups.map((group) => group.name), ["Gemini Models", "Claude and GPT models"]);
  assert.deepEqual(groups[0]!.models, [
    "Gemini 4 Neon", "Gemini 4 Carbon", "Gemini 4 Hydrogen",
    "Orchestrator (Neon)", "Orchestrator (Carbon)", "Orchestrator (Argon)",
  ]);
  assert.deepEqual(groups[1]!.models, ["Claude Opus 5.5", "Claude Sonnet 5.5"]);
  const [weekly, fiveHour] = groups[0]!.buckets;
  assert.equal(weekly!.window, "weekly");
  assert.equal(weekly!.resetsAt, "2026-12-17T05:39:51.000Z");
  assert.ok(Math.abs(fiveHour!.remainingFraction - 0.9434619545936584) < 1e-12);
  // An unused bucket has no reset time.
  assert.equal(groups[1]!.buckets[0]!.resetsAt, undefined);
});

test("a missing group, an unknown window and bad values are tolerated", () => {
  const report = (groups: unknown) => JSON.stringify({ command: { name: "usage", data: { groups } } });
  const groups = parseAgyQuota(report([
    { name: "Gemini Models", buckets: [
      { id: "gemini-daily", name: "Daily Limit Remaining", window: "daily", remaining_fraction: 0.5, reset_time: "not a time" },
      { id: "broken", window: "weekly", remaining_fraction: "half" },
      { id: "over", window: "5h", remaining_fraction: 1.7 },
    ] },
    { name: "Empty group", buckets: [] },
    { buckets: [{ window: "weekly", remaining_fraction: 1 }] },
    "not a group",
  ]));
  assert.ok(groups);
  assert.equal(groups.length, 1, "groups without a name or buckets are dropped");
  const [daily, over] = groups[0]!.buckets;
  assert.equal(daily!.window, "daily");
  assert.equal(agyQuotaWindowTitle(daily!), "Daily Limit Remaining", "an unknown window keeps AGY's own name");
  assert.equal(daily!.resetsAt, undefined);
  assert.equal(over!.remainingFraction, 1, "fractions are clamped");
  assert.equal(groups[0]!.models.length, 0, "a group without a description lists no models");
  // Only the Gemini group reported: a Claude model falls back to it.
  assert.equal(agyQuotaGroupFor(groups, "Claude Opus 5.5")?.name, "Gemini Models");
});

test("anything that is not a usage report is null", () => {
  assert.equal(parseAgyQuota(""), null);
  assert.equal(parseAgyQuota(read("usage-signed-out.stderr.txt")), null);
  assert.equal(parseAgyQuota(read("models.stdout.txt")), null);
  assert.equal(parseAgyQuota(JSON.stringify({ command: { name: "models", data: { groups: [] } } })), null);
  assert.deepEqual(parseAgyQuota(JSON.stringify({ command: { name: "usage", data: { groups: [] } } })), []);
});

test("a model's group is found by its label, and the runtime default gets the first group", () => {
  const groups = parseAgyQuota(read("usage.json"))!;
  assert.equal(agyQuotaGroupFor(groups, "Claude Sonnet 5.5")?.name, "Claude and GPT models");
  assert.equal(agyQuotaGroupFor(groups, "gemini 4 carbon")?.name, "Gemini Models");
  assert.equal(agyQuotaGroupFor(groups, null)?.name, "Gemini Models");
  assert.equal(agyQuotaGroupFor(groups, "Unlisted Model")?.name, "Gemini Models");
  assert.equal(agyQuotaGroupFor([], "Gemini 4 Neon"), null);
});

test("the usage chip names the tightest bucket and the tooltip lists each one", () => {
  const groups = parseAgyQuota(read("usage-partial.json"))!;
  const period = monthlyUsagePeriod(new Date("2026-12-10T12:00:00Z"));
  const local = buildChatUsagePlanSnapshot({
    model: "gemini-4-neon",
    availability: "unconfigured",
    source: "local-conversations",
    updatedAt: "2026-12-10T12:00:00Z",
    period,
    totals: { inputTokens: 10, outputTokens: 5, cacheReadTokens: 0, cacheCreationTokens: 0, totalTokens: 15, costUsd: 0 },
  });
  assert.equal(formatChatUsagePlanSummary(local), "Usage 15 tok used");
  const group = groups[0]!;
  const snapshot = withProviderQuota(local, {
    provider: "Antigravity CLI",
    group: group.name,
    buckets: group.buckets.map((bucket) => ({
      id: bucket.id,
      title: agyQuotaWindowTitle(bucket),
      remainingFraction: bucket.remainingFraction,
      resetsAt: bucket.resetsAt,
    })),
  });
  assert.equal(snapshot.availability, "authoritative");
  assert.equal(snapshot.source, "provider");
  assert.deepEqual(snapshot.windows.quota?.map((window) => [window.title, window.remainingPercent]), [
    ["5-hour", 94],
    ["weekly", 97],
  ], "tightest first");
  assert.equal(formatChatUsagePlanSummary(snapshot), "Gemini Models 94% left (5-hour)");
  const tooltip = chatUsagePlanTooltip(snapshot)!;
  assert.match(tooltip, /^Gemini Models quota, reported by Antigravity CLI · 5-hour 94% left, resets .+ · weekly 97% left, resets .+ · model gemini-4-neon$/);
  // A report with no buckets leaves the local snapshot alone.
  assert.equal(withProviderQuota(local, { provider: "Antigravity CLI", group: "x", buckets: [] }), local);
});
