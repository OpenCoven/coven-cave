import type { Page } from "@playwright/test";

import {
  buildFamiliarExecutionAnalytics,
  type FamiliarExecutionAnalytics,
} from "../../src/lib/familiar-execution-analytics";
import type { FamiliarOutcome } from "../../src/lib/familiar-outcomes";
import { runtimeAttemptSeries } from "../../src/lib/server/client-v1/testing/familiar-analytics-fixture";
import { snapshotFromReport } from "../../src/lib/signal-trends";
import type { ThreadSelfReport } from "../../src/lib/thread-self-report";

/**
 * Daemon-less routes for the familiar analytics page
 * (/dashboard/familiars/nova/analytics). Every request the page makes is
 * answered here or refused with a named 503, so a spec never reaches a real
 * daemon and an unexpected request shows up as a failure, not as a hang.
 */

const DAY_MS = 86_400_000;
const NO_ATTENTION = { state: "none", since: null, reason: null } as const;

export const NOVA = {
  id: "nova",
  display_name: "Nova",
  role: "Orchestrator",
  status: "active",
  icon: "ph:sparkle-fill",
  autoSelfReport: true,
};

const CONTRACT_REPORT = {
  specVersion: "0.1.0",
  pass: true,
  properties: [
    { property: "Named Identity", pass: true },
    { property: "Defined Purpose", pass: true },
    { property: "Bounded Authority", pass: true },
    { property: "Persistent Memory", pass: true },
    { property: "Human Belonging", pass: true },
  ],
  violations: [],
  warnings: [],
};

function retroSnapshot(now: number) {
  return {
    generatedAt: new Date(now).toISOString(),
    summary: {
      totalRuns: 0,
      accepted: 0,
      reverted: 0,
      runningFamiliars: 0,
      familiarsWithData: 0,
      trackCounts: { synthesis: 0, prompt: 0, memory: 0 },
      lastRun: null,
    },
    familiars: [],
    runs: [],
  };
}

let sequence = 0;

/** `count` Nova sessions last updated `daysAgo` days before `now`. */
export function novaSessionsForDay(now: number, daysAgo: number, count: number) {
  return Array.from({ length: count }, (_, index) => {
    const iso = new Date(now - daysAgo * DAY_MS).toISOString();
    const id = `nova-session-${++sequence}`;
    return {
      id,
      project_root: "/repo/nova",
      harness: "claude",
      model: "claude-sonnet-4.6",
      runtime: "local",
      title: `Nova session ${id}`,
      status: index % 5 === 0 ? "completed" : "running",
      exit_code: 0,
      archived_at: null,
      created_at: iso,
      updated_at: iso,
      attention: NO_ATTENTION,
      familiarId: "nova",
      origin: "chat",
    };
  });
}

/**
 * Nova's execution analytics, built by the route's own aggregation from the
 * shared run-history series: 33 runs in the last 14 days (24 completed, 5
 * failed, 4 cancelled), 28 of them in the last 7, and 5 older ones that only
 * the longer windows count.
 */
export function novaExecutionAnalytics(now: number): FamiliarExecutionAnalytics {
  const at = new Date(now);
  return buildFamiliarExecutionAnalytics({
    familiarId: NOVA.id,
    attempts: runtimeAttemptSeries({ familiarId: NOVA.id, now: at }),
    now: at,
  });
}

/**
 * One thread self-report from Nova, `daysAgo` days before `now`. The four
 * scores default to a steady, reliable thread; pass the ones a test is about.
 */
export function novaSelfReport(
  now: number,
  daysAgo: number,
  scores: Partial<{ confidence: number; tools: number; memory: number; files: number; pressure: ThreadSelfReport["contextPressure"] }> = {},
): ThreadSelfReport {
  const id = `nova-report-${++sequence}`;
  return {
    id,
    familiarId: NOVA.id,
    sessionId: `nova-report-session-${sequence}`,
    threadTitle: `Nova thread ${sequence}`,
    reportedAt: new Date(now - daysAgo * DAY_MS - 60_000).toISOString(),
    overallConfidence: scores.confidence ?? 80,
    toolReliability: { score: scores.tools ?? 85, failedTools: [], unreliableTools: [] },
    contextPressure: scores.pressure ?? "adequate",
    skillsUsed: [],
    skillsNeedingClarity: [],
    skillsNeedingAccess: [],
    capabilitiesLacking: [],
    capabilitiesVital: [],
    memoryRecallScore: scores.memory ?? 75,
    fileLocatabilityScore: scores.files ?? 80,
    persistentBlockers: [],
  };
}

/** One recorded outcome for Nova's work, `daysAgo` days before `now`. */
export function novaOutcome(
  now: number,
  daysAgo: number,
  kind: FamiliarOutcome["kind"],
  source: FamiliarOutcome["source"] = "board",
): FamiliarOutcome {
  const id = `nova-outcome-${++sequence}`;
  return {
    id,
    familiarId: NOVA.id,
    sessionId: null,
    kind,
    evidence: "strong",
    source,
    refs: [],
    at: new Date(now - daysAgo * DAY_MS - 60_000).toISOString(),
  };
}

export type FamiliarAnalyticsRoutes = {
  now: number;
  sessions?: unknown[];
  /** Thread self-reports, newest first. Omitted: none, so trust is unmeasured. */
  reports?: ThreadSelfReport[];
  /**
   * The execution analytics response. Omit it to leave the route unmocked (a
   * 503, which the page reports as telemetry it could not load).
   */
  execution?: FamiliarExecutionAnalytics;
  /** The outcomes response. Omit it to leave the route unmocked. */
  outcomes?: FamiliarOutcome[];
};

export async function installFamiliarAnalyticsRoutes(page: Page, routes: FamiliarAnalyticsRoutes) {
  const sessions = routes.sessions ?? [];
  await page.addInitScript(() => {
    window.localStorage.setItem("cave:onboarding:dismissed", "1");
  });

  await page.route("**/api/**", async (route) => {
    const url = new URL(route.request().url());
    const { pathname, searchParams } = url;

    if (pathname === "/api/familiars") {
      await route.fulfill({ json: { ok: true, familiars: [NOVA] } });
      return;
    }
    if (pathname === "/api/familiars/nova/contract") {
      await route.fulfill({ json: { ok: true, report: CONTRACT_REPORT } });
      return;
    }
    if (pathname === "/api/familiars/nova/self-reports/snapshots") {
      // The server keeps one metric snapshot per report, so the fixture does too.
      const snapshots = (routes.reports ?? []).map(snapshotFromReport);
      await route.fulfill({ json: { ok: true, snapshots, total: snapshots.length } });
      return;
    }
    if (pathname === "/api/familiars/nova/self-reports") {
      const reports = routes.reports ?? [];
      await route.fulfill({ json: { ok: true, reports, total: reports.length } });
      return;
    }
    if (pathname === "/api/familiars/nova/execution-analytics" && routes.execution) {
      await route.fulfill({ json: { ok: true, analytics: routes.execution } });
      return;
    }
    if (pathname === "/api/familiars/nova/outcomes" && routes.outcomes) {
      await route.fulfill({ json: { ok: true, outcomes: routes.outcomes } });
      return;
    }
    if (pathname === "/api/sessions/list") {
      if (searchParams.get("familiarId") !== "nova" || searchParams.get("includeArchived") !== "1") {
        await route.fulfill({ status: 503, json: { ok: false, error: `unexpected sessions query: ${url.search}` } });
        return;
      }
      await route.fulfill({ json: { ok: true, sessions } });
      return;
    }
    if (pathname === "/api/retro-runs") {
      await route.fulfill({ json: { ok: true, snapshot: retroSnapshot(routes.now) } });
      return;
    }
    if (pathname === "/api/feedback/message") {
      if (searchParams.get("familiarId") !== "nova") {
        await route.fulfill({ status: 503, json: { ok: false, error: `unexpected feedback query: ${url.search}` } });
        return;
      }
      await route.fulfill({ json: { ok: true, rollup: { up: 0, down: 0, total: 0, models: [], runtimes: [] } } });
      return;
    }

    await route.fulfill({
      status: 503,
      json: { ok: false, error: `unmocked api request: ${pathname}${url.search}` },
    });
  });
}
