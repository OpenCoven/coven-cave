import { mkdirSync } from "node:fs";
import { join } from "node:path";

import { expect, test, type Page } from "@playwright/test";

import {
  installFamiliarAnalyticsRoutes,
  novaSelfReport,
  novaSessionsForDay,
  type FamiliarAnalyticsRoutes,
} from "./fixtures/familiar-analytics";

// The Confidence panel's charts on the familiar analytics page (issue 6735):
// the four thread metrics over time as lines, the latest period against the
// one before it as a radar beside the metric rows, and context pressure as
// bars in the panel and in the trust dialog.
//
// Every number comes from the self-reports the fixture serves; the page derives
// the periods, and these tests read what it drew.

test.use({ serviceWorkers: "block" });

const NOW = Date.now();
const SESSIONS = [0, 1, 2].flatMap((daysAgo) => novaSessionsForDay(NOW, daysAgo, 2));

// Reports on three days of the last fortnight, rising, with one tight and one critical thread.
const REPORTS = [
  novaSelfReport(NOW, 0, { confidence: 90, tools: 90, memory: 80, files: 76 }),
  novaSelfReport(NOW, 0, { confidence: 80, tools: 90, memory: 70, files: 74, pressure: "tight" }),
  novaSelfReport(NOW, 2, { confidence: 70, tools: 80, memory: 60, files: 66 }),
  novaSelfReport(NOW, 6, { confidence: 60, tools: 70, memory: 50, files: 56, pressure: "critical" }),
];
// One more, a month back: the eight-week window then reads by week.
const OLDER = novaSelfReport(NOW, 30, { confidence: 50, tools: 60, memory: 40, files: 50 });

/** The label the page gives the UTC day a report `daysAgo` days back landed on. */
const dayLabel = (daysAgo: number) =>
  new Date(Date.parse(novaSelfReport(NOW, daysAgo).reportedAt)).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
const TODAY = dayLabel(0);
const TWO_AGO = dayLabel(2);

async function open(page: Page, routes: Partial<FamiliarAnalyticsRoutes> = {}) {
  await installFamiliarAnalyticsRoutes(page, { now: NOW, sessions: SESSIONS, reports: REPORTS, ...routes });
  await page.goto("/dashboard/familiars/nova/analytics", { waitUntil: "domcontentloaded" });
  await expect(page.getByRole("region", { name: "Session pulse" })).toBeVisible({ timeout: 30_000 });
}

async function setTheme(page: Page, mode: "dark" | "light", theme = "coven") {
  await page.evaluate(({ nextMode, themeId }) => {
    document.documentElement.setAttribute("data-theme", themeId);
    document.documentElement.setAttribute("data-mode", nextMode);
    window.dispatchEvent(new CustomEvent("cave:theme-changed", { detail: { themeId, mode: nextMode } }));
  }, { nextMode: mode, themeId: theme });
  await expect(page.locator("html")).toHaveAttribute("data-mode", mode);
}

const panel = (page: Page) => page.locator(".fa-panel", { has: page.locator(".fa-thread-analysis") });
const trend = (page: Page) => page.getByTestId("signal-trend");
const radar = (page: Page) => page.getByTestId("metric-radar");
const pressure = (page: Page) => panel(page).getByTestId("context-pressure");
const METRICS = ["Avg confidence", "Tool reliability", "Memory recall", "File-finding"];

test("the four thread metrics are lines over the window, with a key and a table of the same numbers", async ({ page }) => {
  await open(page);
  const chart = trend(page);
  await expect(chart).toHaveAttribute("data-unit", "day");
  await expect(chart.locator(".recharts-line-curve")).toHaveCount(4, { timeout: 30_000 });

  // One summary for assistive technology, naming the latest values and the change.
  await expect(chart.getByRole("img")).toHaveAttribute(
    "aria-label",
    "Line chart of four thread metrics per day, each out of 100. Last 8 weeks: 4 reports in 3 days. " +
      `Latest, ${TODAY}: Avg confidence 85, Tool reliability 90, Memory recall 75, File-finding 75. Weighted score 82. ` +
      `Up 12 from ${TWO_AGO}.`,
  );

  // The key names every line; each line also has its own dash, so colour is not the only way to tell them apart.
  const key = chart.locator(".cave-chart-legend__item");
  await expect(key).toHaveText(METRICS);
  const dashes = await chart.locator(".recharts-line-curve").evaluateAll((curves) =>
    curves.map((curve) => curve.getAttribute("stroke-dasharray") ?? "solid"),
  );
  expect(new Set(dashes).size, "every line has a different dash").toBe(4);

  // A point is drawn only where a day has reports: three days, four metrics.
  await expect(chart.locator(".recharts-line-dot")).toHaveCount(12);

  // The table holds the measured days only, with the weighted score.
  await chart.getByRole("button", { name: /Data table/ }).click();
  const rows = chart.locator("tbody tr");
  await expect(rows).toHaveCount(3);
  await expect(rows.last().locator("th, td")).toHaveText([TODAY, "2", "85", "90", "75", "75", "82"]);
  await expect(rows.first().locator("td")).toHaveText(["1", "60", "70", "50", "56", "60"]);
});

test("the trend reads by week once reports are older than a fortnight", async ({ page }) => {
  await open(page, { reports: [...REPORTS, OLDER] });
  const chart = trend(page);
  await expect(chart).toHaveAttribute("data-unit", "week");
  await expect(chart.locator(".recharts-line-curve")).toHaveCount(4, { timeout: 30_000 });
  await expect(chart.getByRole("img")).toHaveAttribute(
    "aria-label",
    /^Line chart of four thread metrics per week, each out of 100\. Last 8 weeks: 5 reports in \d weeks\./,
  );
  await expect(chart.locator("figcaption")).toHaveText("Each metric per week, out of 100, oldest to newest. A point is a week with reports.");
});

test("the radar draws the latest day against the one before it, beside the metric rows", async ({ page }) => {
  await open(page);
  const chart = radar(page);
  await expect(chart).toHaveAttribute("data-compared", "true");
  await expect(chart.locator(".recharts-radar-polygon")).toHaveCount(2, { timeout: 30_000 });
  await expect(chart.getByRole("img")).toHaveAttribute(
    "aria-label",
    `Radar chart of four thread metrics, each out of 100, for ${TODAY} against ${TWO_AGO}: ` +
      "Avg confidence 85, was 70; Tool reliability 90, was 80; Memory recall 75, was 60; File-finding 75, was 66.",
  );
  // The key is outside the plot and names both periods; the earlier one is dashed as well as grey.
  await expect(chart.getByRole("listitem")).toHaveText([`Latest: ${TODAY}`, `Before: ${TWO_AGO}`]);
  const outlines = await chart.locator(".recharts-radar-polygon path").evaluateAll((paths) =>
    paths.map((path) => path.getAttribute("stroke-dasharray") ?? "solid"),
  );
  expect(outlines).toEqual(["4 3", "solid"]);
  // Every axis is named on the plot.
  for (const name of METRICS) {
    await expect(chart.locator(".fa-metric-radar__tick", { hasText: name.split(/[ -]/)[0] })).toHaveCount(1);
  }

  // The rows stay: every metric as text, with its change, next to the chart.
  const rows = panel(page).locator(".fa-thread-score");
  await expect(rows).toHaveCount(4);
  await expect(rows.first().locator(".fa-factor-bar")).toHaveAttribute("aria-label", /^Avg confidence \d+ of 100$/);
  // Their names are never cut short, phone included.
  expect(await rows.locator("> div > span").evaluateAll((names) => names.filter((name) => name.scrollWidth > name.clientWidth + 1).length)).toBe(0);
});

test("one day of reports gets a single shape and words in place of a trend", async ({ page }) => {
  await open(page, { reports: REPORTS.slice(0, 2) });
  const chart = radar(page);
  await expect(chart).toHaveAttribute("data-compared", "false");
  await expect(chart.locator(".recharts-radar-polygon")).toHaveCount(1, { timeout: 30_000 });
  await expect(chart.getByRole("img")).toHaveAttribute("aria-label", /No earlier day has a report to compare with\.$/);
  await expect(chart.locator("figcaption")).toHaveText("Latest day with reports. An earlier one appears here once it has reports.");
  await expect(chart.getByRole("listitem")).toHaveText([`Latest: ${TODAY}`]);

  // One point is not a trend: no line chart, and the panel says what it is waiting for.
  await expect(trend(page)).toHaveCount(0);
  await expect(panel(page).locator(".fa-trend__empty")).toHaveText("Trends appear once reports land on two different days.");
});

test("a familiar with no reports gets the enable step and no chart", async ({ page }) => {
  await open(page, { reports: [] });
  await expect(page.locator(".fa-thread-analysis")).toHaveCount(0);
  await expect(page.getByTestId("signal-trend")).toHaveCount(0);
  await expect(page.getByTestId("metric-radar")).toHaveCount(0);
  await expect(page.getByTestId("context-pressure")).toHaveCount(0);
  expect(await page.locator(".recharts-line, .recharts-radar").count()).toBe(0);
});

test("context pressure is a bar per reading, in the panel and in the trust dialog", async ({ page }) => {
  await open(page);
  const chart = pressure(page);
  const summary = "Bar chart of context pressure across 4 thread reports: adequate 2, tight 1, excess 0, critical 1.";
  await expect(chart.getByRole("img")).toHaveAttribute("aria-label", summary, { timeout: 30_000 });
  // The reading is named on the axis and counted at the end of its row.
  await expect(chart.locator(".recharts-cartesian-axis-tick-value")).toHaveText(["Adequate", "Tight", "Excess", "Critical"]);
  await expect(chart.locator(".fa-pressure__count")).toHaveText(["2", "1", "0", "1"]);
  // A reading no report gave has a track and a zero, not a bar.
  await expect(chart.locator(".recharts-bar-rectangle path")).toHaveCount(3);
  // The text beside it is unchanged.
  await expect(panel(page).locator(".fa-thread-context-card").first()).toContainText("50% constrained");

  await page.locator(".fa-trust-card").click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByTestId("context-pressure").getByRole("img")).toHaveAttribute("aria-label", summary, { timeout: 30_000 });
  await expect(dialog.locator(".fa-trust-context")).toContainText("4 thread reports");
  // The chart stays inside its card at every width; on a phone it wraps under the count.
  const fits = await dialog.locator(".fa-trust-context").evaluate((card) => {
    const box = card.getBoundingClientRect();
    return [...card.querySelectorAll(".fa-pressure, .fa-pressure svg text")].every((node) => {
      const rect = node.getBoundingClientRect();
      return rect.left >= box.left - 0.5 && rect.right <= box.right + 0.5;
    });
  });
  expect(fits, "the pressure chart fits its card in the trust dialog").toBe(true);
});

test("nothing scrolls sideways, reduced motion is still, and the captures are taken", async ({ page }, testInfo) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  // Record a line's shape the first time it is drawn: an animated one grows into its last.
  await page.addInitScript(() => {
    const seen: string[] = [];
    (window as unknown as { __firstLine: string[] }).__firstLine = seen;
    new MutationObserver(() => {
      const shape = document.querySelector('[data-testid="signal-trend"] .recharts-line-curve')?.getAttribute("d");
      if (shape && seen.length === 0) seen.push(shape);
    }).observe(document, { childList: true, subtree: true, attributes: true, attributeFilter: ["d"] });
  });
  await open(page);
  const curve = trend(page).locator(".recharts-line-curve").first();
  await expect(curve).toBeVisible({ timeout: 30_000 });
  await expect(radar(page).locator(".recharts-radar-polygon")).toHaveCount(2, { timeout: 30_000 });
  await expect(pressure(page).locator(".recharts-bar-rectangle path")).toHaveCount(3, { timeout: 30_000 });
  await page.waitForTimeout(1_800);
  const first = await page.evaluate(() => (window as unknown as { __firstLine: string[] }).__firstLine[0]);
  expect(first).toBe(await curve.getAttribute("d"));

  // The table is measured open: seven columns are the widest thing in the panel.
  const table = trend(page).getByRole("button", { name: /Data table/ });
  await table.click();
  await expect(trend(page).locator("tbody tr")).toHaveCount(3);
  const overflow = await page.evaluate(() => {
    const inside = (node: Element, box: DOMRect) => {
      const rect = node.getBoundingClientRect();
      return rect.left >= box.left - 0.5 && rect.right <= box.right + 0.5;
    };
    const body = document.querySelector(".fa-thread-analysis")!.parentElement!;
    const box = body.getBoundingClientRect();
    // The table scrolls inside its own region, so the region is what has to fit.
    const wide = [...body.querySelectorAll(".cave-chart, .fa-metric-radar, .fa-pressure, .fa-signal-trend-block, .fa-signal-trend__table")]
      .filter((node) => !inside(node, box))
      .map((node) => node.className.toString());
    // SVG text does not wrap or clip itself, so every label is measured against its own plot.
    // Each must clear the edge by 2px: the runners' fonts are wider than a developer machine's.
    const clipped = [...body.querySelectorAll(".cave-chart")].flatMap((chart) => {
      const frame = chart.getBoundingClientRect();
      return [...chart.querySelectorAll("svg text")]
        .filter((text) => {
          const rect = text.getBoundingClientRect();
          return rect.left < frame.left + 2 || rect.right > frame.right - 2;
        })
        .map((text) => text.textContent);
    });
    return { page: document.documentElement.scrollWidth - window.innerWidth, panel: body.scrollWidth - body.clientWidth, wide, clipped };
  });
  expect(overflow.wide, "charts that leave the panel").toEqual([]);
  // Its headers keep their words whole, and the region is reachable from the keyboard to scroll it.
  const region = trend(page).getByRole("region", { name: "Thread metrics per day, as a table" });
  await expect(region).toHaveAttribute("tabindex", "0");
  expect(await region.locator("thead th").evaluateAll((cells) => cells.every((cell) => cell.getBoundingClientRect().height < 40))).toBe(true);
  expect(overflow.clipped, "chart labels that leave their plot").toEqual([]);
  expect(overflow.panel).toBeLessThanOrEqual(0);
  expect(overflow.page).toBeLessThanOrEqual(0);

  const dir = process.env.CAVE_CHART_SHOT_DIR;
  if (!dir) return;
  mkdirSync(dir, { recursive: true });
  await panel(page).screenshot({ path: join(dir, `familiar-signals-table-${testInfo.project.name}-dark.png`), animations: "disabled" });
  await table.click();
  await page.mouse.move(0, 0);
  // The panel is a fixed window that scrolls, so each chart is brought into it and the panel captured.
  const parts = [
    ["trend", ".fa-trend"],
    ["radar", ".fa-thread-shape"],
    ["pressure", ".fa-thread-context-card"],
  ] as const;
  for (const [name, mode, theme] of [["dark", "dark", "coven"], ["light", "light", "coven"], ["ember-dark", "dark", "ember"]] as const) {
    await setTheme(page, mode, theme);
    for (const [part, selector] of parts) {
      await panel(page).locator(selector).first().evaluate((node) => node.scrollIntoView({ block: "start" }));
      const path = join(dir, `familiar-signals-${part}-${testInfo.project.name}-${name}.png`);
      await panel(page).screenshot({ path, animations: "disabled" });
      await testInfo.attach(`familiar-signals-${part}-${name}`, { path, contentType: "image/png" });
    }
  }
  await setTheme(page, "dark");
  await page.locator(".fa-trust-card").click();
  await expect(page.getByRole("dialog").getByTestId("context-pressure").locator(".recharts-bar-rectangle path")).toHaveCount(3, { timeout: 30_000 });
  await page.getByRole("dialog").locator(".fa-trust-context").evaluate((node) => node.scrollIntoView({ block: "center" }));
  await page.screenshot({ path: join(dir, `familiar-signals-trust-dialog-${testInfo.project.name}-dark.png`), animations: "disabled" });
});
