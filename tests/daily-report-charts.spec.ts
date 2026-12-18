import { mkdirSync } from "node:fs";
import { join } from "node:path";

import { expect, test, type Page, type TestInfo } from "@playwright/test";

// The trailing-week charts on /daily-report/<date> (#6738): merges per day and
// sessions per day, drawn by the chart base from the counts each day's report
// carries. The page is rendered on the server from the inbox store, so there
// is nothing to page.route: each test writes its week of daily summaries into
// this run's isolated store (COVEN_CAVE_E2E=1) and removes them afterwards.
// Every project and every test owns a different month, so parallel workers
// never read each other's reports.
//
// The journeys check what a chart has to do here: one image per count with a
// sentence that carries the data, a keyboard path to each day, and a day with
// nothing to count drawn as a gap with its reason, never as a zero.
//
// Runs on desktop, Pixel 5 and iPhone 13: CHART_SURFACE_SPECS in
// playwright.config.ts adds every `*-charts` spec to the phone projects.
//
// Screenshots: set CAVE_CHART_SHOT_DIR to keep dark, light and one palette
// capture per project outside the working tree.

test.use({ serviceWorkers: "block" });

/** A day's report counts; null for a day with no report at all. */
type DaySeed = { sessions: number; prsMerged?: number } | null;

const YEAR: Record<string, number> = { desktop: 2001, "pixel-5": 2002, "iphone-13": 2003 };
const REPORT_DAY = 14;

const pad = (n: number) => String(n).padStart(2, "0");

let created: string[] = [];

/**
 * Writes seven days of reports ending on the 14th of `month` and returns the
 * report day's slug. The report day also carries timestamped merges, so the
 * page draws its day views instead of the quiet-day note.
 */
async function seedWeek(page: Page, testInfo: TestInfo, month: number, days: DaySeed[]): Promise<string> {
  expect(days).toHaveLength(7);
  const year = YEAR[testInfo.project.name] ?? 2004;
  const slugFor = (day: number) => `${year}-${pad(month)}-${pad(day)}`;
  for (const [index, seed] of days.entries()) {
    if (!seed) continue;
    const day = REPORT_DAY - 6 + index;
    const isReportDay = index === 6;
    const merges = isReportDay ? (seed.prsMerged ?? 0) : 0;
    const generatedAt = new Date(year, month - 1, day, 23, 30).toISOString();
    const response = await page.request.post("/api/inbox", {
      data: {
        kind: "daily-summary",
        title: `Daily report ${slugFor(day)}`,
        body: "",
        auto: `daily-summary:${slugFor(day)}`,
        source: "system",
        media: {
          kind: "summary-card",
          imageUrl: "",
          alt: "",
          generatedAt,
          stats: { reminders: 0, responses: 0, familiars: 1, ...seed },
          report: isReportDay
            ? {
                factsHash: `seed-${slugFor(day)}`,
                refreshedAt: generatedAt,
                prsMerged: Array.from({ length: merges }, (_, n) => ({
                  repo: "o/r",
                  number: n + 1,
                  title: `Change ${n + 1}`,
                  url: `https://github.com/o/r/pull/${n + 1}`,
                  mergedAt: new Date(year, month - 1, day, 9 + (n % 8), 5 * n).toISOString(),
                })),
              }
            : null,
        },
      },
    });
    expect(response.ok()).toBe(true);
    const { item } = (await response.json()) as { item: { id: string } };
    created.push(item.id);
    // Read and dismissed, so a seeded report never counts as a notification
    // in a spec running beside this one.
    await page.request.patch(`/api/inbox/${item.id}`, { data: { status: "dismissed", readAt: generatedAt } });
  }
  return slugFor(REPORT_DAY);
}

test.afterEach(async ({ page }) => {
  for (const id of created) await page.request.delete(`/api/inbox/${id}`);
  created = [];
});

/** Opens the report and its GRAPHS view, where the week charts are. */
async function openGraphs(page: Page, slug: string) {
  await page.addInitScript(() => {
    localStorage.setItem("cave:onboarding:dismissed", "1");
    document.cookie = "cave_onboarding_dismissed=1; path=/";
  });
  await page.goto(`/daily-report/${slug}`);
  const trigger = page.locator(".drd-car-trigger");
  await expect(trigger).toBeVisible({ timeout: 30_000 });
  // The trigger only answers once the page has hydrated.
  await expect(async () => {
    if ((await trigger.getAttribute("aria-expanded")) !== "true") await trigger.click();
    await expect(trigger).toHaveAttribute("aria-expanded", "true", { timeout: 1_000 });
  }).toPass({ timeout: 30_000 });
  await page.getByRole("group", { name: "Choose a view" }).getByRole("button", { name: "GRAPHS" }).click();
  await expect(week(page, "merges").locator(".recharts-surface")).toBeVisible({ timeout: 30_000 });
}

async function setTheme(page: Page, mode: "dark" | "light", theme = "coven") {
  await page.evaluate(({ nextMode, themeId }) => {
    document.documentElement.setAttribute("data-theme", themeId);
    document.documentElement.setAttribute("data-mode", nextMode);
    window.dispatchEvent(new CustomEvent("cave:theme-changed", { detail: { themeId, mode: nextMode } }));
  }, { nextMode: mode, themeId: theme });
  await expect(page.locator("html")).toHaveAttribute("data-mode", mode);
}

/** Keeps a capture when CAVE_CHART_SHOT_DIR is set. */
async function capture(page: Page, testInfo: TestInfo, name: string, selector?: string) {
  const dir = process.env.CAVE_CHART_SHOT_DIR;
  if (!dir) return;
  mkdirSync(dir, { recursive: true });
  const path = join(dir, `${name}-${testInfo.project.name}.png`);
  if (selector) await page.locator(selector).screenshot({ path, animations: "disabled" });
  else await page.screenshot({ path, animations: "disabled" });
  await testInfo.attach(name, { path, contentType: "image/png" });
}

const week = (page: Page, measure: "merges" | "sessions") => page.locator(`.drd-car-week[data-measure="${measure}"]`);

// Counted, no report, a report with no merge count, a counted zero, then three counted days.
const MIXED_WEEK: DaySeed[] = [
  { sessions: 2, prsMerged: 3 },
  null,
  { sessions: 4 },
  { sessions: 1, prsMerged: 0 },
  { sessions: 6, prsMerged: 12 },
  { sessions: 3, prsMerged: 5 },
  { sessions: 5, prsMerged: 8 },
];

test("the trailing week is one described bar chart per count, and arrow keys read each day", async ({ page }, testInfo) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  const slug = await seedWeek(page, testInfo, 3, MIXED_WEEK);
  await openGraphs(page, slug);

  // One image per count. Its name carries the span, the total and how many
  // days it covers, the busiest day, and every gap with its reason.
  const merges = week(page, "merges").getByRole("img");
  await expect(merges).toHaveAccessibleName(
    /^Merges per day, .+ to .+\. 28 merges over 5 days\. Busiest day .+ with 12 merges\. No report for [^,]+\. No merge count for [^,]+\.$/,
  );
  const sessions = week(page, "sessions").getByRole("img");
  await expect(sessions).toHaveAccessibleName(
    /^Sessions per day, .+ to .+\. 21 sessions over 6 days\. Busiest day .+ with 6 sessions\. No report for [^,]+\.$/,
  );

  // The figures beside each chart say the peak and the report's own day in text.
  await expect(week(page, "merges").locator(".drd-car-week-head")).toHaveText(/MERGES\s*12 peak · 8 today/);
  await expect(week(page, "sessions").locator(".drd-car-week-head")).toHaveText(/SESSIONS\s*6 peak · 5 today/);
  await expect(week(page, "merges").locator(".drd-car-week-figures")).toHaveCSS("font-variant-numeric", "tabular-nums");
  await expect(page.locator(".drd-car-week-note")).toHaveText("1 day without a report · 1 without a merge count");

  // A day with nothing to count is a dashed outline, in both charts for the
  // missing report and only under merges for the missing merge count.
  await expect(week(page, "merges").locator(".drd-car-week-gap")).toHaveCount(2);
  await expect(week(page, "sessions").locator(".drd-car-week-gap")).toHaveCount(1);
  // Seven day ticks, the report's own day marked.
  await expect(week(page, "merges").locator(".drd-car-week-tick")).toHaveText(["8", "9", "10", "11", "12", "13", "14"]);
  await expect(week(page, "merges").locator(".drd-car-week-tick[data-current]")).toHaveText("14");

  // Bars are never wider than 24px.
  const widths = await week(page, "merges").locator(".recharts-bar-rectangle path").evaluateAll((bars) =>
    bars.map((bar) => bar.getBoundingClientRect().width),
  );
  expect(widths.length).toBeGreaterThan(0);
  for (const width of widths) expect(width).toBeLessThanOrEqual(24.5);

  // Keyboard: focus the plot, then arrow through the days. A gap says why.
  const plot = week(page, "merges").locator(".recharts-surface");
  await plot.scrollIntoViewIfNeeded();
  await expect(plot).toHaveAttribute("tabindex", "0");
  await plot.focus();
  const tip = week(page, "merges").locator(".cave-chart-tooltip");
  const value = tip.locator(".cave-chart-tooltip__value");
  // Focus reads the oldest day; each arrow moves one day on.
  await expect(value).toHaveText("3 merges");
  for (const expected of ["No report", "No merge count", "0 merges", "12 merges", "5 merges", "8 merges"]) {
    await page.keyboard.press("ArrowRight");
    await expect(value).toHaveText(expected);
  }
  await expect(plot).toHaveCSS("outline-style", "solid");
  await expect(plot).toHaveCSS("outline-width", "2px");
  await expect(value).toHaveCSS("font-variant-numeric", "tabular-nums");
  await capture(page, testInfo, "daily-report-week-keyboard-tooltip", ".drd-car-streak");
});

test("a week of counted days has no gap marks and no gap note", async ({ page }, testInfo) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  const slug = await seedWeek(page, testInfo, 5, [
    { sessions: 1, prsMerged: 1 },
    { sessions: 2, prsMerged: 4 },
    { sessions: 0, prsMerged: 0 },
    { sessions: 3, prsMerged: 2 },
    { sessions: 2, prsMerged: 9 },
    { sessions: 4, prsMerged: 6 },
    { sessions: 1, prsMerged: 1 },
  ]);
  await openGraphs(page, slug);
  await expect(week(page, "merges").getByRole("img")).toHaveAccessibleName(
    /^Merges per day, .+ to .+\. 23 merges over 7 days\. Busiest day .+ with 9 merges\.$/,
  );
  await expect(week(page, "sessions").getByRole("img")).toHaveAccessibleName(
    /^Sessions per day, .+ to .+\. 13 sessions over 7 days\. Busiest day .+ with 4 sessions\.$/,
  );
  await expect(page.locator(".drd-car-week-gap")).toHaveCount(0);
  await expect(page.locator(".drd-car-week-note")).toHaveCount(0);
  await expect(week(page, "merges").locator(".drd-car-week-head")).toHaveText(/9 peak · 1 today/);
});

test("a first report stands alone: one bar, six gaps, and the note says so", async ({ page }, testInfo) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  const slug = await seedWeek(page, testInfo, 7, [null, null, null, null, null, null, { sessions: 2, prsMerged: 4 }]);
  await openGraphs(page, slug);
  await expect(week(page, "merges").getByRole("img")).toHaveAccessibleName(
    /^Merges per day, .+ to .+\. 4 merges over 1 day\. Busiest day .+ with 4 merges\. No report for .+ and .+\.$/,
  );
  await expect(week(page, "merges").locator(".drd-car-week-gap")).toHaveCount(6);
  await expect(page.locator(".drd-car-week-note")).toHaveText("6 days without a report");
  await expect(week(page, "sessions").locator(".drd-car-week-head")).toHaveText(/2 peak · 2 today/);
  await capture(page, testInfo, "daily-report-week-first-report", ".drd-car-streak");
});

test("the week charts stay inside their column at this viewport, and a tap reads a day", async ({ page }, testInfo) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  const slug = await seedWeek(page, testInfo, 9, MIXED_WEEK);
  await openGraphs(page, slug);
  await expect(week(page, "sessions").locator(".recharts-surface")).toBeVisible();

  const inside = await page.evaluate(() => {
    const within = (inner: Element, outer: Element) => {
      const a = inner.getBoundingClientRect();
      const b = outer.getBoundingClientRect();
      return a.left >= b.left - 0.5 && a.right <= b.right + 0.5 && a.top >= b.top - 0.5 && a.bottom <= b.bottom + 0.5;
    };
    const section = document.querySelector(".drd-car-streak")!;
    return {
      plots: [...document.querySelectorAll(".drd-car-week .recharts-surface")].map((plot) =>
        within(plot, plot.closest(".drd-car-week-plot")!),
      ),
      weeks: [...document.querySelectorAll(".drd-car-week")].map((block) => within(block, section)),
      // The page itself never scrolls sideways.
      pageFits: document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1,
    };
  });
  expect(inside).toEqual({ plots: [true, true], weeks: [true, true], pageFits: true });

  // A pointer (a tap on a phone) on a bar's column shows that day's count.
  const plot = week(page, "sessions").locator(".recharts-surface");
  await plot.scrollIntoViewIfNeeded();
  const box = (await plot.boundingBox())!;
  await page.mouse.move(box.x + box.width * (4.5 / 7), box.y + box.height / 3);
  const tip = week(page, "sessions").locator(".cave-chart-tooltip");
  await expect(tip).toBeVisible();
  await expect(tip.locator(".cave-chart-tooltip__value")).toHaveText("6 sessions");
  await page.mouse.move(0, 0);

  if (!process.env.CAVE_CHART_SHOT_DIR) return;
  for (const [name, mode, theme] of [["dark", "dark", "coven"], ["light", "light", "coven"], ["claymorphism-dark", "dark", "claymorphism"]] as const) {
    await setTheme(page, mode, theme);
    await page.locator(".drd-car-panel").scrollIntoViewIfNeeded();
    await capture(page, testInfo, `daily-report-${name}`);
    await capture(page, testInfo, `daily-report-graphs-${name}`, ".drd-car-panel");
  }
});
