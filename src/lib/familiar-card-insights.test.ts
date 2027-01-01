import assert from "node:assert/strict";
import type { FamiliarAnalyticsModel } from "../components/familiar-analytics-data.ts";
import { buildActivityLattice } from "./activity-lattice.ts";
import { deriveFamiliarCardInsights } from "./familiar-card-insights.ts";
import type { ContractReport } from "./familiar-contract.ts";
import type { FamiliarGrowthReport, GrowthSignal } from "./familiar-growth-signals.ts";
import type { SelfHealRequest } from "./familiar-heal-requests.ts";
import { deriveSignalTrends } from "./signal-trends.ts";
import { sessionRow } from "../../tests/fixtures/session-row.ts";

const NOW = Date.parse("2026-07-12T12:00:00.000Z");

const growthReport: FamiliarGrowthReport = {
  familiarId: "nova",
  healthLabel: "active",
  sessionsLast7d: 5,
  retroAcceptRate: null,
  lastActiveAt: new Date(NOW).toISOString(),
  signals: [],
  recentRuns: [],
  trackStats: {
    synthesis: { total: 0, accepted: 0 },
    prompt: { total: 0, accepted: 0 },
    memory: { total: 0, accepted: 0 },
  },
};

const healRequest = (id: string, resolved: boolean): SelfHealRequest => ({
  id,
  familiarId: "nova",
  source: "growth-signal",
  severity: "warn",
  title: "Memory stale",
  detail: "",
  suggestedAction: "Write a memory",
  actionKind: "write-memory",
  createdAt: new Date(NOW).toISOString(),
  resolved,
});

function baseModel(overrides: Partial<FamiliarAnalyticsModel> = {}): FamiliarAnalyticsModel {
  return {
    familiarId: "nova",
    familiar: { id: "nova", display_name: "Nova", role: "orchestrator" },
    contractReport: null,
    growthReport,
    confidence: {
      score: 82,
      label: "Trusted",
      hasData: true,
      reportCount: 3,
      metrics: [],
      contextCounts: { adequate: 3, tight: 0, excess: 0, critical: 0 },
    },
    signalTrends: deriveSignalTrends([], NOW),
    healRequests: [],
    threadReports: [],
    metricSnapshots: [],
    modelFeedback: { up: 0, down: 0, total: 0, models: [], runtimes: [] },
    executionAnalytics: null,
    outcomes: [],
    progression: null,
    sessionPulse: [],
    activityLattice: buildActivityLattice([], "nova", NOW),
    recentSessions: [],
    sessionCounts: { recent: 5, allTime: 5 },
    errors: [],
    ...overrides,
  };
}

// ── happy path: trusted, quiet card ─────────────────────────────────────────
{
  const out = deriveFamiliarCardInsights(baseModel());
  assert.equal(out.confidenceLabel, "Trusted");
  assert.equal(out.confidenceScore, 82);
  assert.equal(out.insight.tone, "good", "no concerns → good tone");
  assert.match(out.insight.text, /Trusted/, "insight leads with confidence label");
  assert.equal(out.topSignal, null, "no non-healthy signals");
  assert.equal(out.sessionsLast7d, 5);
  assert.deepEqual(out.runningSessions, []);
  assert.equal(out.feedback, null, "no votes → no feedback stat");
  assert.deepEqual(out.actions, [], "nothing urgent → no contextual actions");
}

// ── running sessions surface as workload + resume action ────────────────────
{
  const sessions = [
    sessionRow({ id: "s1", title: "Fix onboarding flake", status: "running", archived_at: null, updated_at: "2026-07-12T11:59:00.000Z" }),
    sessionRow({ id: "s2", title: "Docs pass", status: "done", archived_at: null, updated_at: "2026-07-12T11:00:00.000Z" }),
    sessionRow({ id: "s3", title: "Refactor tokens", status: "running", archived_at: null, updated_at: "2026-07-12T10:00:00.000Z" }),
    sessionRow({ id: "s4", title: "Old run", status: "running", archived_at: "2026-07-01T00:00:00.000Z", updated_at: "2026-07-01T00:00:00.000Z" }),
    sessionRow({ id: "s5", title: "Third live", status: "running", archived_at: null, updated_at: "2026-07-12T09:00:00.000Z" }),
  ];
  const out = deriveFamiliarCardInsights(baseModel({ recentSessions: sessions }));
  assert.deepEqual(
    out.runningSessions.map((s) => s.id),
    ["s1", "s3"],
    "running + unarchived only, capped at 2",
  );
  assert.equal(out.actions[0].kind, "resume-session");
  assert.equal(out.actions[0].sessionId, "s1", "resume targets the freshest running session");
}

// ── feedback rollup → approval stat with top model ──────────────────────────
{
  const out = deriveFamiliarCardInsights(
    baseModel({
      modelFeedback: {
        up: 9,
        down: 1,
        total: 10,
        models: [{ key: "gpt-6", up: 6, down: 1, total: 7, approval: 6 / 7 }],
        runtimes: [],
      },
    }),
  );
  assert.equal(out.feedback?.total, 10);
  assert.equal(out.feedback?.approval, 0.9);
  assert.equal(out.feedback?.topModel, "gpt-6");
}

// ── failing contract wins the health-action slot over heal review ───────────
{
  const contractReport: ContractReport = {
    specVersion: "0.1.0",
    pass: false,
    properties: [{ property: "Named Identity", pass: false }, { property: "Defined Purpose", pass: true }],
    violations: [],
    warnings: [],
  };
  const heals = [healRequest("h1", false)];
  const out = deriveFamiliarCardInsights(baseModel({ contractReport, healRequests: heals }));
  assert.ok(out.actions.some((a) => a.kind === "fix-contract"), "failing contract → fix action");
  assert.ok(!out.actions.some((a) => a.kind === "review-heals"), "contract action claims the slot");
  assert.equal(out.insight.tone, "bad", "failing contract → bad tone");
}

// ── open heals without contract failure → review action, warn tone ──────────
{
  const out = deriveFamiliarCardInsights(
    baseModel({ healRequests: [healRequest("h1", false), healRequest("h2", true)] }),
  );
  assert.ok(out.actions.some((a) => a.kind === "review-heals"));
  assert.equal(out.insight.tone, "warn");
  assert.match(out.insight.text, /1 self-heal request/, "resolved heals not counted");
}

// ── top signal: severity-sorted, healthy filtered; stale memory → action ────
{
  const signals: GrowthSignal[] = [
    { kind: "low-retro-volume", label: "Low retro volume", detail: "", severity: "info" },
    { kind: "stale-memory", label: "Memory stale", detail: "", severity: "warn" },
  ];
  const out = deriveFamiliarCardInsights(
    baseModel({ growthReport: { ...growthReport, signals } }),
  );
  assert.equal(out.topSignal?.kind, "stale-memory", "warn outranks info");
  assert.ok(out.actions.some((a) => a.kind === "refresh-memory"), "stale memory → refresh action");
}

// ── actions capped at 2, most urgent first ──────────────────────────────────
{
  const out = deriveFamiliarCardInsights(
    baseModel({
      recentSessions: [sessionRow({ id: "s1", title: "Live", status: "running", archived_at: null, updated_at: "2026-07-12T11:00:00.000Z" })],
      contractReport: { specVersion: "0.1.0", pass: false, properties: [{ property: "Named Identity", pass: false }], violations: [], warnings: [] },
      growthReport: {
        ...growthReport,
        signals: [{ kind: "stale-memory", label: "Memory stale", detail: "", severity: "warn" }],
      },
    }),
  );
  assert.equal(out.actions.length, 2, "capped at 2");
  assert.deepEqual(
    out.actions.map((a) => a.kind),
    ["resume-session", "fix-contract"],
    "resume + contract outrank memory refresh",
  );
}

// ── null growth report degrades gracefully ──────────────────────────────────
{
  const out = deriveFamiliarCardInsights(baseModel({ growthReport: null }));
  assert.equal(out.topSignal, null);
  assert.equal(out.sessionsLast7d, 0);
}

console.log("familiar-card-insights.test.ts: ok");
