import { mkdirSync } from "node:fs";
import { join } from "node:path";

import { expect, test, type Page } from "@playwright/test";

import {
  installFamiliarAnalyticsRoutes,
  novaExecutionAnalytics,
  novaSessionsForDay,
  type FamiliarAnalyticsRoutes,
} from "./fixtures/familiar-analytics";

// The runtime performance charts on the familiar analytics page (#6735),
// daemon-less. The execution analytics response is built by the route's own
// aggregation from the shared run-history fixture, so what these journeys read
// off the charts is what a real window would carry: 33 runs in the last 14
// days (24 completed, 5 failed, 4 cancelled), 28 of them in the last 7.
//
// Listed in MOBILE_SURFACE_SPECS so it runs on desktop, Pixel 5 and iPhone 13.
//
// Screenshots: set CAVE_CHART_SHOT_DIR to keep dark, light and one palette
// capture per project outside the working tree.

test.use({ serviceWorkers: "block" });

const NOW = Date.now();
const SESSIONS = [...novaSessionsForDay(NOW, 3, 2), ...novaSessionsForDay(NOW, 0, 4)];

async function openPanel(page: Page, routes: FamiliarAnalyticsRoutes) {
  await installFamiliarAnalyticsRoutes(page, routes);
  await page.goto("/dashboard/familiars/nova/analytics", { waitUntil: "domcontentloaded" });
  const toggle = page.getByRole("button", { name: /^Runtime performance/ });
  await expect(toggle).toBeVisible({ timeout: 30_000 });
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
}

async function openRuntime(page: Page, execution = novaExecutionAnalytics(NOW)) {
  await openPanel(page, { now: NOW, sessions: SESSIONS, execution, outcomes: [] });
  const panel = page.locator(".fa-runtime-performance");
  await expect(panel).toBeVisible();
  return panel;
}

async function setTheme(page: Page, mode: "dark" | "light", theme = "coven") {
  await page.evaluate(({ nextMode, themeId }) => {
    document.documentElement.setAttribute("data-theme", themeId);
    document.documentElement.setAttribute("data-mode", nextMode);
    window.dispatchEvent(new CustomEvent("cave:theme-changed", { detail: { themeId, mode: nextMode } }));
  }, { nextMode: mode, themeId: theme });
  await expect(page.locator("html")).toHaveAttribute("data-mode", mode);
}

const daily = (page: Page) => page.getByTestId("runs-per-day");
const scope = (page: Page) => page.getByRole("group", { name: "Analytics scope" });

/**
 * Pick a window in the page's Filters. The runtime panel is a sheet over the
 * stage, so it is folded while the filter is changed and reopened after.
 */
async function pickWindow(page: Page, label: "7D" | "14D" | "8W" | "ALL") {
  const toggle = page.getByRole("button", { name: /^Runtime performance/ });
  const wasOpen = (await toggle.getAttribute("aria-expanded")) === "true";
  if (wasOpen) await toggle.click();
  const windows = scope(page).getByRole("group", { name: "Time window" });
  if (!(await windows.isVisible())) await scope(page).getByRole("button", { name: /Filters/ }).click();
  await windows.getByRole("button", { name: label, exact: true }).click();
  await expect(windows.getByRole("button", { name: label, exact: true })).toHaveAttribute("aria-pressed", "true");
  if (wasOpen) await toggle.click();
  if (wasOpen) await expect(toggle).toHaveAttribute("aria-expanded", "true");
}

async function showLast14Days(page: Page) {
  // The default window is eight weeks, which has no day series: the chart says so and offers one that does.
  const chart = daily(page);
  await expect(chart).toHaveAttribute("data-state", "no-series");
  await expect(chart.getByRole("status")).toContainText("Runs per day covers 7 and 14 days");
  await expect(chart.getByRole("status")).toContainText("Last 8 weeks is not split by day.");
  await chart.getByRole("button", { name: "Show last 14 days" }).click();
  // The action changes the page's one window, which the Filters summary reports.
  await expect(scope(page).locator(".fa-scope__selection")).toContainText("Last 14 days");
  await expect(daily(page)).toHaveAttribute("data-state", "ready");
  await expect(daily(page).locator(".recharts-surface")).toHaveCount(2, { timeout: 30_000 });
}

test("runs per day draws the window's own series as two described plots", async ({ page }) => {
  await openRuntime(page);
  await showLast14Days(page);
  const chart = daily(page);

  const runs = chart.getByRole("img", {
    name: /^Stacked bar chart of runs per day for 14 days, \w{3} \d{1,2} to \w{3} \d{1,2} \(UTC\): 24 completed, 5 failed, 4 cancelled\. Busiest day \w{3} \d{1,2} with 6 runs\. 6 days had no runs\.$/,
  });
  await expect(runs).toBeVisible();
  await expect(runs).toHaveAttribute("tabindex", "0");
  // Three series, so a legend names them: identity is never colour alone.
  await expect(chart.locator(".cave-chart-legend__item")).toHaveText(["Completed", "Failed", "Cancelled"]);
  // Cancelled runs are hatched as well as grey.
  await expect(chart.locator('[data-chart-part="runs"] pattern')).toHaveCount(1);

  // The success rate has its own plot and its own 0 to 100% scale. Seven of the
  // fourteen days have a settled run; the others draw no point.
  const rate = chart.getByRole("img", { name: /^Line chart of success rate per day, 7 days with a settled run: \d+% on \w{3} \d{1,2} to 83% on \w{3} \d{1,2}, lowest 50% on \w{3} \d{1,2}\.$/ });
  await expect(rate).toBeVisible();
  await expect(chart.locator('[data-chart-part="rate"] .recharts-line-dot')).toHaveCount(7);
  // Its day axis is hidden, so every tick it draws is on the rate scale.
  await expect(chart.locator('[data-chart-part="rate"] .recharts-cartesian-axis-tick-value')).toHaveText(["0%", "50%", "100%"]);
  // Each point sits under its day's bar: today's point and today's bar share a centre.
  const centre = async (selector: string) => {
    const box = (await chart.locator(selector).last().boundingBox())!;
    return box.x + box.width / 2;
  };
  // The first bar series is Completed, and today has completed runs, so its last rectangle is today's.
  const today = '[data-chart-part="runs"] .recharts-bar:first-of-type .recharts-bar-rectangle path';
  expect(Math.abs((await centre('[data-chart-part="rate"] .recharts-line-dot')) - (await centre(today)))).toBeLessThanOrEqual(1.5);

  // Seven days is a different series, not the same one cropped.
  await pickWindow(page, "7D");
  await expect(
    daily(page).getByRole("img", { name: /^Stacked bar chart of runs per day for 7 days, .* \(UTC\): 20 completed, 4 failed, 4 cancelled\./ }),
  ).toBeVisible();
});

test("the same numbers are a table, and the keyboard reads each day", async ({ page }) => {
  await openRuntime(page);
  await showLast14Days(page);
  const chart = daily(page);

  const toggle = chart.getByRole("button", { name: /Data table/ });
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await toggle.click();
  const table = chart.getByRole("table");
  await expect(table.getByRole("columnheader")).toHaveText(["Day (UTC)", "Completed", "Failed", "Cancelled", "Success rate"]);
  await expect(table.locator("tbody tr")).toHaveCount(14);
  // Today: five completed, one failed. Three days ago: two cancelled, so no rate.
  await expect(table.locator("tbody tr").last().locator("td")).toHaveText(["5", "1", "0", "83%"]);
  await expect(table.locator("tbody tr").nth(10).locator("td")).toHaveText(["0", "0", "2", "No settled run"]);
  await expect(table.locator("tbody td").first()).toHaveCSS("font-variant-numeric", "tabular-nums");

  const plot = chart.locator('[data-chart-part="runs"] .recharts-surface');
  await plot.scrollIntoViewIfNeeded();
  await plot.focus();
  await expect(plot).toBeFocused();
  const tip = chart.locator('[data-chart-part="runs"] .cave-chart-tooltip');
  await expect(tip).toBeVisible();
  await expect(tip.locator(".cave-chart-tooltip__name")).toHaveText(["Completed", "Failed", "Cancelled"]);
  // Focus reads the first day; each arrow moves one day on. Thirteen reach today.
  await expect(tip.locator(".cave-chart-tooltip__label")).toContainText("0 runs · no settled run");
  for (let step = 0; step < 13; step += 1) await page.keyboard.press("ArrowRight");
  await expect(tip.locator(".cave-chart-tooltip__label")).toContainText("6 runs · 83% success");
  await expect(tip.locator(".cave-chart-tooltip__value")).toHaveText(["5", "1", "0"]);
  await expect(plot).toHaveCSS("outline-style", "solid");
  await expect(plot).toHaveCSS("outline-width", "2px");
});

test("success rate by model and by harness is one bar per slice, with every row also in a list", async ({ page }) => {
  const panel = await openRuntime(page);
  await showLast14Days(page);

  const models = panel.getByTestId("runtime-slices-model");
  await expect(
    models.getByRole("img", {
      name: "Bar chart of success rate by model, 3 rows: highest claude-opus-4-7 100% (small sample), lowest gpt-5-2-codex 56%. Each row is listed after the chart.",
    }),
  ).toBeVisible({ timeout: 30_000 });
  await expect(models.locator(".fa-runtime-slices__name")).toHaveText(["claude-sonnet-4-6", "gpt-5-2-codex", "claude-opus-4-7"]);
  await expect(models.locator(".fa-runtime-slices__rate")).toHaveText(["94%", "56%", "100%"]);
  await expect(models.locator(".fa-runtime-slices__meta").last()).toContainText("3 attempts");
  await expect(models.locator(".fa-runtime-slices__rate").first()).toHaveCSS("font-variant-numeric", "tabular-nums");
  // One image to a screen reader, so each row is a list item too.
  await expect(models.getByRole("listitem")).toHaveText([
    /^claude-sonnet-4-6: 20 attempts, 94% success, median duration [\d.]+ s$/,
    /^gpt-5-2-codex: 10 attempts, 56% success, median duration [\d.]+ s$/,
    /^claude-opus-4-7: 3 attempts, 100% success, median duration [\d.]+ s, small sample$/,
  ]);

  const harnesses = panel.getByTestId("runtime-slices-harness");
  await expect(harnesses.locator(".fa-runtime-slices__name")).toHaveText(["claude-code 2.1.0", "codex 0.9.0"]);
  await expect(harnesses.locator(".fa-runtime-slices__rate")).toHaveText(["95%", "56%"]);

  await models.getByRole("button", { name: /Data table/ }).click();
  const table = models.getByRole("table");
  await expect(table.getByRole("columnheader")).toHaveText(["Models", "Success", "Attempts", "Median duration", "Provider", "Reported as"]);
  await expect(table.locator("tbody tr").nth(2).locator("td").nth(1)).toHaveText("3 (small sample)");
});

test("nothing scrolls sideways, and no label leaves its chart", async ({ page }) => {
  const panel = await openRuntime(page);
  await showLast14Days(page);
  await expect(panel.getByTestId("runtime-slices-harness").locator(".recharts-surface")).toBeVisible({ timeout: 30_000 });

  const overflow = await page.evaluate(() => {
    const host = document.querySelector(".fa-runtime-performance")!;
    const wide = [...host.querySelectorAll(".cave-chart, .cave-chart-legend, .fa-chart-block")]
      .filter((node) => node.getBoundingClientRect().right > window.innerWidth + 0.5 || node.getBoundingClientRect().left < -0.5)
      .map((node) => node.className);
    // SVG text does not clip itself: a name or a figure that ran past its plot would show here.
    const spilled = [...host.querySelectorAll<SVGTextElement>(".fa-runtime-slices text")]
      .filter((node) => {
        const box = node.getBoundingClientRect();
        const plot = node.closest("svg")!.getBoundingClientRect();
        return box.left < plot.left - 0.5 || box.right > plot.right + 0.5;
      })
      .map((node) => node.textContent);
    return { page: document.documentElement.scrollWidth - window.innerWidth, wide, spilled };
  });
  expect(overflow.wide, "charts that leave the viewport").toEqual([]);
  expect(overflow.spilled, "labels that leave their chart").toEqual([]);
  expect(overflow.page).toBeLessThanOrEqual(0);
});

test("a window with runs on no charted day says so instead of drawing an empty plot", async ({ page }) => {
  // Every run is older than seven days: the 14-day window has a day series, the 7-day one is flat.
  const execution = novaExecutionAnalytics(NOW);
  execution.windows["7d"] = {
    ...execution.windows["7d"],
    attempts: 1,
    completed: 1,
    days: execution.windows["7d"].days?.map((day) => ({ ...day, completed: 0, failed: 0, cancelled: 0 })),
  };
  await openRuntime(page, execution);
  await pickWindow(page, "7D");
  const chart = daily(page);
  await expect(chart).toHaveAttribute("data-state", "empty");
  await expect(chart.getByRole("status")).toContainText("No runs on these days");
  await expect(chart.getByRole("status")).toContainText("Run this familiar in Chat or Board.");
  await expect(chart.locator(".recharts-surface")).toHaveCount(0);
});

test("telemetry that failed to load says so, and Retry loads the charts", async ({ page }) => {
  // No execution analytics route: the page gets a 503 for it and everything else loads.
  const routes: FamiliarAnalyticsRoutes = { now: NOW, sessions: SESSIONS, outcomes: [] };
  await openPanel(page, routes);
  const state = page.locator(".fa-foot-panel").getByRole("status").filter({ hasText: "Execution telemetry unavailable." });
  await expect(state).toContainText("Runtime evidence could not be loaded.");
  await expect(daily(page)).toHaveCount(0);

  routes.execution = novaExecutionAnalytics(NOW);
  await state.getByRole("button", { name: "Retry" }).click();
  await expect(daily(page)).toHaveAttribute("data-state", "no-series");
  await expect(page.locator(".fa-foot-panel").getByTestId("runtime-slices-model")).toBeVisible();
});

test("reduced motion draws the bars without animation", async ({ page }, testInfo) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  // An animated bar grows from nothing, so its first shape is not its last; a still one starts final.
  await page.addInitScript(() => {
    const first: Record<number, string> = {};
    (window as unknown as { __firstBarShapes: Record<number, string> }).__firstBarShapes = first;
    new MutationObserver(() => {
      document.querySelectorAll('[data-chart-part="runs"] .recharts-bar-rectangle path').forEach((node, index) => {
        const shape = node.getAttribute("d");
        if (shape && !(index in first)) first[index] = shape;
      });
    }).observe(document, { childList: true, subtree: true, attributes: true, attributeFilter: ["d"] });
  });
  const panel = await openRuntime(page);
  await showLast14Days(page);
  const bars = daily(page).locator('[data-chart-part="runs"] .recharts-bar-rectangle path');
  await expect(bars.first()).toBeVisible();
  await expect(panel.getByTestId("runtime-slices-harness").locator(".recharts-surface")).toBeVisible({ timeout: 30_000 });
  // Longer than Recharts' default draw-in, so an animation would have finished and changed the shapes.
  await page.waitForTimeout(1_800);
  const finalShapes = await bars.evaluateAll((nodes) => nodes.map((node) => node.getAttribute("d")));
  const firstShapes = await page.evaluate(() => (window as unknown as { __firstBarShapes: Record<number, string> }).__firstBarShapes);
  expect(Object.values(firstShapes)).toEqual(finalShapes);

  // Nothing is moving, so this is also where the captures are taken.
  const dir = process.env.CAVE_CHART_SHOT_DIR;
  if (!dir) return;
  mkdirSync(dir, { recursive: true });
  // The panel scrolls inside the stage; a tall viewport shows all of it at once.
  await page.setViewportSize({ width: page.viewportSize()!.width, height: 2_200 });
  await page.mouse.move(0, 0);
  for (const [name, mode, theme] of [["dark", "dark", "coven"], ["light", "light", "coven"], ["ember-dark", "dark", "ember"]] as const) {
    await setTheme(page, mode, theme);
    const path = join(dir, `familiar-runtime-charts-${testInfo.project.name}-${name}.png`);
    // The charts and nothing under them: from the top of the section to the foot of the lower slice chart.
    const section = (await panel.boundingBox())!;
    const foot = Math.max(
      ...(await Promise.all(["model", "harness"].map(async (subject) => {
        const box = (await panel.getByTestId(`runtime-slices-${subject}`).boundingBox())!;
        return box.y + box.height;
      }))),
    );
    await page.screenshot({
      path,
      animations: "disabled",
      clip: { x: Math.max(0, section.x - 16), y: Math.max(0, section.y - 16), width: section.width + 32, height: foot - section.y + 32 },
    });
    await testInfo.attach(`familiar-runtime-charts-${name}`, { path, contentType: "image/png" });
  }
});
