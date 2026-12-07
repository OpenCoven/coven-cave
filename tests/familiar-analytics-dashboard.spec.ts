import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";

const now = new Date('2026-12-03T19:00:00Z');

function before(days: number, index = 0) {
  return new Date(+now - days * 86_400_000 - (index + 1) * 60_000).toISOString();
}

const detailedTitle = 'Review the deployment handoff and reconcile the long title at a narrow viewport';
const sessions = [[0, 2], [2, 7], [13, 1], [40, 1]].flatMap(([days, count]) =>
  Array.from({ length: count }, (_, index) => ({
    id: `sample-${days}-${index}`,
    title: days === 2 && index === 0 ? detailedTitle : `Sample day ${days}, session ${index + 1}`,
    familiarId: 'nova', origin: 'chat', harness: 'codex', model: 'fixture-model', runtime: 'local',
    status: index === 1 ? 'failed' : 'completed', project_root: '/fixture/cave',
    archived_at: null, exit_code: index === 1 ? 1 : 0,
    created_at: before(days, index), updated_at: before(days, index),
    attention: { state: 'none', since: null, reason: null }, diff: { additions: 12, deletions: 3 },
  })),
);

function evidence(days: number, score: number) {
  const id = `report-${days}`;
  const reportedAt = before(days);
  return {
    report: {
      id, familiarId: 'nova', sessionId: `sample-${days}-0`, threadTitle: `Evidence from ${days} days ago`,
      reportedAt, overallConfidence: score, toolReliability: { score, failedTools: [], unreliableTools: [] },
      contextPressure: 'adequate', skillsUsed: [], skillsNeedingClarity: [], skillsNeedingAccess: [],
      capabilitiesLacking: [], capabilitiesVital: [], memoryRecallScore: score, fileLocatabilityScore: score,
      persistentBlockers: [],
    },
    snapshot: {
      id, sessionId: `sample-${days}-0`, reportedAt, confidence: score, toolReliability: score,
      memoryRecall: score, fileLocatability: score, contextPressure: 'adequate',
    },
  };
}

async function fixture(page: Page, variant: "populated" | "sparse" | "pending" | "disabled") {
  const records = variant === 'populated' ? [evidence(13, 40), evidence(2, 90)]
    : variant === 'sparse' ? [evidence(2, 90)] : [];
  const base = '/api/familiars/nova';
  const payloads: Record<string, object> = {
    '/api/familiars': { familiars: [{ id: 'nova', display_name: 'Nova', role: 'Fixture', status: 'active', icon: 'ph:sparkle-fill', autoSelfReport: variant !== 'disabled' }] },
    [`${base}/contract`]: {
      report: {
        specVersion: "0.1.0",
        pass: variant !== "populated",
        properties: [],
        violations: variant === "populated"
          ? [{ file: "ward.toml", field: "fixture", message: "Review the fixture contract." }]
          : [],
        warnings: [],
      },
    },
    [`${base}/self-reports`]: { total: records.length, reports: records.map(({ report }) => report) },
    [`${base}/self-reports/snapshots`]: { total: records.length, snapshots: records.map(({ snapshot }) => snapshot) },
    [`${base}/outcomes`]: { outcomes: [] }, [`${base}/execution-analytics`]: { analytics: null },
    '/api/sessions/list': { sessions: records.length ? sessions : [] },
    '/api/memory': { entries: [] },
    '/api/retro-runs': { snapshot: { generatedAt: now.toISOString(), summary: { totalRuns: 0, accepted: 0, reverted: 0, runningFamiliars: 0, familiarsWithData: 0, trackCounts: { synthesis: 0, prompt: 0, memory: 0 } }, familiars: [], runs: [] } },
    '/api/feedback/message': { rollup: { up: 0, down: 0, total: 0, models: [], runtimes: [] } },
  };
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.clock.setFixedTime(now);
  await page.addInitScript(() => localStorage.setItem('cave:onboarding:dismissed', '1'));
  await page.route('**/api/**', async (route) => {
    const { pathname } = new URL(route.request().url());
    if (route.request().method() !== 'GET') throw new Error(`Unexpected write ${pathname}`);
    if (pathname.startsWith('/api/sessions/') && pathname.endsWith('/events')) {
      await route.fulfill({ json: { ok: true, events: [] } });
      return;
    }
    const payload = payloads[pathname];
    await route.fulfill(payload ? { json: { ok: true, ...payload } } : { status: 503, json: { ok: false, error: `Unmocked request ${pathname}` } });
  });
  await page.goto("/dashboard/familiars/nova/analytics", { waitUntil: "domcontentloaded" });
  await page.getByRole('heading', { name: 'Confidence from thread analysis', exact: true }).waitFor({ timeout: 12000 });
}


test.use({ timezoneId: "UTC" });

test("separates the window score, trend, and report evidence", async ({ page }) => {
  await fixture(page, "populated");
  const confidence = page.getByRole("region", { name: "Confidence from thread analysis" });
  await expect(confidence.getByText("65 / 100")).toBeVisible();
  await expect(confidence.getByText("Latest day: 90/100")).toBeVisible();
  await expect(confidence.getByText("Self-reported confidence")).toBeVisible();
  await expect(confidence.getByText("Weighted metrics")).toBeHidden();
  await confidence.getByText("See breakdown", { exact: true }).click();
  await expect(confidence.getByText("Confidence vs outcomes")).toBeVisible();
  const reports = confidence.getByRole("button", { name: "View thread reports" });
  await reports.click();
  const ledger = page.getByRole("dialog", { name: "Thread reports" });
  await expect(ledger.getByText("Evidence from 13 days ago")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(ledger).toBeHidden();
  await expect(reports).toBeFocused();

  await page.getByRole("button", { name: "Last 7 days" }).click();
  await expect(confidence.getByText("90 / 100")).toBeVisible();
  await expect(confidence.getByText(/trends appear once reports land/i)).toBeVisible();
  await reports.click();
  await expect(ledger.getByText("Evidence from 13 days ago")).toHaveCount(0);
  await expect(ledger.getByText("Evidence from 2 days ago")).toBeVisible();
});

test("retains local day scope and focus through history and a nested trace", async ({ page }) => {
  await fixture(page, "populated");
  const confidence = page.getByRole("region", { name: "Confidence from thread analysis" });
  const recent = page.getByRole("region", { name: "Recent sessions" });
  await expect(recent.getByRole("link")).toHaveCount(6);
  await expect(recent.getByRole("heading", { name: "Today" })).toBeVisible();
  await expect(page.getByRole("link", { name: "1 critical request" })).toHaveAttribute("href", "#fa-self-heal");
  const requestFilters = page.getByRole("group", { name: "Filter self-heal requests" });
  await requestFilters.getByRole("button", { name: "Critical" }).click();
  await expect(requestFilters.getByRole("button", { name: "Critical" })).toHaveAttribute("aria-pressed", "true");
  await expect(confidence.getByText("65 / 100")).toBeVisible();
  await expect(recent.getByRole("link")).toHaveCount(6);
  await page.getByRole("button", { name: "Expand the activity detail" }).click();
  await page.getByRole("button", { name: "Dec 1, 7 sessions" }).click();
  await expect(recent.getByRole("heading", { name: "Recent sessions" })).toBeFocused();
  await expect(confidence.getByText("65 / 100")).toBeVisible();
  await expect(page.getByRole("button", { name: "Last 8 weeks" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".fa-overview__count")).toHaveText("11 sessions");

  const day = recent.getByRole("button", { name: /clear activity day filter/i });
  await expect(day).toContainText("Dec 1 · 7 sessions");
  await expect(recent.getByRole("link")).toHaveCount(6);
  await expect(recent.getByRole("link", { name: detailedTitle })).toHaveAttribute("href", "/#chat-sample-2-0");
  await expect(recent.getByText("Harness", { exact: true })).toHaveCount(6);
  await expect(recent.getByText("Harness", { exact: true }).first()).toBeHidden();
  await recent.locator(".fa-session-item__details > summary").first().click();
  await expect(recent.getByText("Harness", { exact: true }).first()).toBeVisible();

  const historyTrigger = recent.getByRole("button", { name: "View all sessions" });
  await historyTrigger.scrollIntoViewIfNeeded();
  const scrollBefore = await page.locator(".fa-page").evaluate((node) => node.scrollTop);
  await historyTrigger.click();
  const history = page.getByRole("dialog", { name: "Session history" });
  await expect(history.getByText("Last 8 weeks · Dec 1 · 7 sessions")).toBeVisible();
  await expect(history.getByRole("link")).toHaveCount(7);
  const traceTrigger = history.getByRole("button", { name: `View trace for ${detailedTitle}` });
  await traceTrigger.click();
  const trace = page.getByRole("dialog", { name: /trace/i });
  await expect(trace.getByText(/daemon event timeline/i)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(trace).toBeHidden();
  await expect(traceTrigger).toBeFocused();
  await expect(history).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(history).toBeHidden();
  await expect(historyTrigger).toBeFocused();
  const scrollAfter = await page.locator(".fa-page").evaluate((node) => node.scrollTop);
  expect(Math.abs(scrollAfter - scrollBefore)).toBeLessThanOrEqual(2);
  await expect(day).toBeVisible();
  await day.click();
  await expect(recent.getByRole("heading", { name: "Today" })).toBeVisible();
  await Promise.all([
    page.waitForURL((url) => url.pathname === "/"),
    recent.getByRole("link", { name: detailedTitle }).click(),
  ]);
});

for (const state of ["sparse", "pending", "disabled"] as const) {
  test(`reports ${state} evidence honestly`, async ({ page }) => {
    await fixture(page, state);
    const confidence = page.getByRole("region", { name: "Confidence from thread analysis" });
    if (state === "sparse") {
      await expect(confidence.getByText("90 / 100")).toBeVisible();
      await expect(confidence.getByText(/trends appear once reports land/i)).toBeVisible();
    } else if (state === "pending") {
      await expect(confidence.getByText("No thread reports yet.")).toBeVisible();
      await expect(confidence.getByRole("button", { name: "Enable self-reporting" })).toHaveCount(0);
    } else {
      await expect(confidence.getByRole("button", { name: "Enable self-reporting" })).toBeVisible();
    }
  });
}

test("keeps evidence in one responsive scroll area across themes", async ({ page }, info) => {
  await fixture(page, "populated");
  const layout = await page.evaluate(() => {
    const scroll = document.querySelector<HTMLElement>(".fa-page")!;
    const confidence = document.querySelector<HTMLElement>("#fa-confidence")!;
    const recent = document.querySelector<HTMLElement>("#fa-sessions")!;
    const trace = document.querySelector<HTMLElement>(".fa-session-item__trace")!;
    const longTitle = [...recent.querySelectorAll("a")].sort((a, b) => b.textContent.length - a.textContent.length)[0];
    return {
      fits: scroll.scrollWidth === scroll.clientWidth,
      overflow: [...scroll.querySelectorAll("*")].filter((node) => (
        node.getBoundingClientRect().right > scroll.getBoundingClientRect().right + 1
      )).slice(0, 12).map((node) => [node.classList.value, node.getBoundingClientRect().right]),
      confidenceFits: confidence.scrollHeight === confidence.clientHeight,
      recentFits: recent.scrollHeight === recent.clientHeight,
      confidenceTop: confidence.getBoundingClientRect().top,
      recentTop: recent.getBoundingClientRect().top,
      traceHeight: trace.getBoundingClientRect().height,
      rangeWidth: document.querySelector(".fa-overview-range button")!.getBoundingClientRect().width,
      wraps: longTitle.getClientRects().length > 1,
    };
  });
  expect(layout.fits, JSON.stringify(layout.overflow)).toBe(true);
  expect(layout.confidenceFits).toBe(true);
  expect(layout.recentFits).toBe(true);
  expect(layout.traceHeight).toBeGreaterThanOrEqual(44);
  expect(layout.rangeWidth).toBeGreaterThanOrEqual(44);
  if (page.viewportSize()!.width < 760) {
    expect(layout.recentTop).toBeGreaterThan(layout.confidenceTop);
    expect(layout.wraps).toBe(true);
  } else {
    expect(layout.recentTop).toBe(layout.confidenceTop);
  }
  const captureDir = process.env.CAVE_ANALYTICS_CAPTURE_DIR;
  for (const [theme, mode] of [["coven", "dark"], ["coven", "light"], ["tide", "dark"]]) {
    await page.evaluate(([theme, mode]) => {
      document.documentElement.dataset.theme = theme;
      document.documentElement.dataset.mode = mode;
    }, [theme, mode]);
    await expect.poll(() => page.locator(".fa-confidence-score strong").evaluate((element) => {
      const surface = element.closest<HTMLElement>(".fa-dashboard-card")!;
      const context = document.createElement("canvas").getContext("2d")!;
      const luminance = (color: string) => {
        context.fillStyle = color;
        context.fillRect(0, 0, 1, 1);
        const [r, g, b] = context.getImageData(0, 0, 1, 1).data;
        const channels = [r, g, b].map((value) => {
          const s = value / 255;
          return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
        });
        return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
      };
      const text = luminance(getComputedStyle(element).color);
      const background = luminance(getComputedStyle(surface).backgroundColor);
      return (Math.max(text, background) + 0.05) / (Math.min(text, background) + 0.05);
    }), { message: `${theme} ${mode} score contrast` }).toBeGreaterThanOrEqual(4.5);
    if (captureDir) {
      await page.screenshot({ path: join(captureDir, `after-${info.project.name}-${theme}-${mode}.png`), animations: "disabled" });
      if (page.viewportSize()!.width < 760 && theme === "coven" && mode === "dark") {
        for (const panel of ["confidence", "sessions"]) {
          const card = page.locator(`#fa-${panel}`);
          await card.evaluate((element) => element.scrollIntoView({ block: "center", behavior: "instant" }));
          await card.screenshot({ path: join(captureDir, `after-phone-${panel}.png`), animations: "disabled" });
        }
      }
    }
  }
});
