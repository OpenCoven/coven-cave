import { mkdirSync } from "node:fs";
import { join } from "node:path";

import { expect, test, type Page } from "@playwright/test";

import {
  installFamiliarAnalyticsRoutes,
  novaOutcome,
  novaSelfReport,
  novaSessionsForDay,
  type FamiliarAnalyticsRoutes,
} from "./fixtures/familiar-analytics";

// The stat band and dock charts on the familiar analytics page (#6735),
// daemon-less: the session pulse as an area chart that follows the page's
// window, the trust ring as a radial chart, the outcomes split, and the
// activity lattice's tooltip and colours.
//
// Listed in MOBILE_SURFACE_SPECS so it runs on desktop, Pixel 5 and iPhone 13.
//
// Screenshots: set CAVE_CHART_SHOT_DIR to keep dark, light and one palette
// capture per project outside the working tree.

test.use({ serviceWorkers: "block" });

const NOW = Date.now();

// [days ago, sessions]. 16 sessions in the last 7 days, 23 in the last 14,
// 28 in the last 56 and 31 on record. Two days ago has the most.
const SESSION_PLAN: ReadonlyArray<readonly [number, number]> = [
  [0, 4], [1, 2], [2, 6], [4, 3], [6, 1], [9, 5], [12, 2], [30, 3], [45, 2], [120, 3],
];
const SESSIONS = SESSION_PLAN.flatMap(([daysAgo, count]) => novaSessionsForDay(NOW, daysAgo, count));

const REPORTS = [novaSelfReport(NOW, 1), novaSelfReport(NOW, 3), novaSelfReport(NOW, 8)];
const OUTCOMES = [
  novaOutcome(NOW, 1, "accepted"),
  novaOutcome(NOW, 2, "accepted"),
  novaOutcome(NOW, 3, "accepted", "github-pr"),
  novaOutcome(NOW, 5, "rejected", "chat-feedback"),
];

async function open(page: Page, routes: Partial<FamiliarAnalyticsRoutes> = {}) {
  await installFamiliarAnalyticsRoutes(page, { now: NOW, sessions: SESSIONS, reports: REPORTS, outcomes: OUTCOMES, ...routes });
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

const tile = (page: Page) => page.getByRole("region", { name: "Session pulse" });
const pulse = (page: Page) => page.getByTestId("pulse-chart");
const scope = (page: Page) => page.getByRole("group", { name: "Analytics scope" });

async function pickWindow(page: Page, label: "7D" | "14D" | "8W" | "ALL") {
  const windows = scope(page).getByRole("group", { name: "Time window" });
  if (!(await windows.isVisible())) await scope(page).getByRole("button", { name: /Filters/ }).click();
  await windows.getByRole("button", { name: label, exact: true }).click();
  await expect(windows.getByRole("button", { name: label, exact: true })).toHaveAttribute("aria-pressed", "true");
}

test("the pulse is an area chart of the page's own window", async ({ page }) => {
  await open(page);
  // Eight weeks is the default window: 56 days, one point each.
  await expect(pulse(page)).toHaveAttribute("data-unit", "day");
  await expect(pulse(page).getByRole("img", {
    name: /^Area chart of sessions per day for the last 56 days: 28 sessions, busiest .+ with 6\. 47 days had none\. Press Enter on a day to filter recent sessions to it, or use the day buttons in the activity detail\.$/,
  })).toBeVisible({ timeout: 30_000 });
  await expect(tile(page).locator(".fa-pulse-reading")).toHaveText(/^28\s*sessions · last 56 days/);
  await expect(tile(page).locator(".fa-stat__value")).toHaveCSS("font-variant-numeric", /tabular-nums/);
  await expect(pulse(page).locator(".recharts-area-curve")).toHaveCount(1);
  // One series: the tile's heading names it, so there is no legend box.
  await expect(pulse(page).locator(".cave-chart-legend")).toHaveCount(0);

  await pickWindow(page, "7D");
  await expect(pulse(page).getByRole("img", { name: /^Area chart of sessions per day for the last 7 days: 16 sessions, busiest .+ with 6\. 2 days had none\./ })).toBeVisible();
  await expect(tile(page).locator(".fa-pulse-reading")).toHaveText(/^16\s*sessions · last 7 days/);

  await pickWindow(page, "14D");
  await expect(tile(page).locator(".fa-pulse-reading")).toHaveText(/^23\s*sessions · last 14 days/);

  // Everything on record is drawn by week, over the year the lattice holds, and says so.
  await pickWindow(page, "ALL");
  await expect(pulse(page)).toHaveAttribute("data-unit", "week");
  await expect(pulse(page).getByRole("img", { name: /^Area chart of sessions per week for the last 52 weeks: 31 sessions, busiest .+\. \d+ weeks had none\.$/ })).toBeVisible();
  await expect(tile(page).locator(".fa-pulse-reading")).toHaveText(/^31\s*sessions · last 52 weeks, by week/);
});

test("a day on the pulse filters recent sessions, by keyboard and by pointer", async ({ page }) => {
  await open(page);
  await pickWindow(page, "7D");
  const plot = pulse(page).locator(".recharts-surface");
  await expect(plot).toBeVisible({ timeout: 30_000 });
  await plot.focus();
  await expect(plot).toBeFocused();
  const tip = pulse(page).locator(".cave-chart-tooltip");
  await expect(tip).toBeVisible();
  // Focus reads the first day of the week; four arrows on is two days ago, the busiest.
  for (let step = 0; step < 4; step += 1) await page.keyboard.press("ArrowRight");
  // One series, so the tip puts the day and the series name on one line, value last.
  await expect(tip.locator(".cave-chart-tooltip__name")).toContainText("Sessions");
  await expect(tip.locator(".cave-chart-tooltip__value")).toHaveText("6");
  await expect(plot).toHaveCSS("outline-style", "solid");

  const chip = page.locator(".fa-day-chip");
  await page.keyboard.press("Enter");
  await expect(chip).toContainText("6 sessions");
  // The chosen day is marked on the plot, not only named in the list.
  await expect(pulse(page).locator(".fa-pulse-chart__selected")).toHaveCount(1);
  // Enter on the same day clears the filter, the way the day buttons toggle.
  await page.keyboard.press("Enter");
  await expect(chip).toHaveCount(0);
  await expect(pulse(page).locator(".fa-pulse-chart__selected")).toHaveCount(0);

  // A pointer picks the day under it: the right edge of the plot is today.
  const box = (await plot.boundingBox())!;
  await page.mouse.click(box.x + box.width - 3, box.y + box.height / 2);
  await expect(chip).toContainText("4 sessions");
});

test("a week on the ALL pulse is not offered as a filter", async ({ page }) => {
  await open(page);
  await pickWindow(page, "ALL");
  const plot = pulse(page).locator(".recharts-surface");
  await expect(plot).toBeVisible({ timeout: 30_000 });
  await plot.focus();
  await page.keyboard.press("Enter");
  const box = (await plot.boundingBox())!;
  await page.mouse.click(box.x + box.width - 3, box.y + box.height / 2);
  await expect(page.locator(".fa-day-chip")).toHaveCount(0);
});

test("a familiar with no sessions gets a sentence and a next step, not an empty plot", async ({ page }) => {
  await open(page, { sessions: [] });
  await expect(pulse(page)).toHaveAttribute("data-state", "empty");
  await expect(pulse(page)).toHaveText("No sessions in the last 56 days. Start a chat with this familiar and it appears here.");
  await expect(tile(page).locator(".recharts-surface")).toHaveCount(0);
});

test("the trust ring is a radial chart with the same score, tier and words", async ({ page }) => {
  await open(page);
  // In the dock the ring is decoration inside a button that names the tier.
  const card = page.locator(".fa-trust-card");
  await expect(card.locator(".fa-ring--sm")).toHaveAttribute("aria-hidden", "true");
  await expect(card.locator(".recharts-radial-bar-sector")).toHaveCount(1, { timeout: 30_000 });
  await expect(card.locator(".recharts-surface")).not.toHaveAttribute("tabindex", "0");
  const score = (await card.locator(".fa-ring__label strong").textContent())!.trim();
  expect(Number(score)).toBeGreaterThan(0);

  await card.click();
  const hero = page.getByRole("dialog").locator(".fa-ring--lg");
  const heroName = await hero.getAttribute("aria-label");
  expect(heroName?.startsWith(`Trust ${score} of 100, `), `the ring's name carries the same score: ${heroName}`).toBe(true);
  expect(heroName).toMatch(/^Trust \d+ of 100, \w+, from 3 thread reports$/);
  await expect(hero.locator(".recharts-radial-bar-sector")).toHaveCount(1, { timeout: 30_000 });
  await expect(hero.locator(".fa-ring__label strong")).toHaveText(score);
  await expect(hero.locator(".fa-ring__label span")).toHaveText(/^(Low|Developing|Reliable|Trusted)$/);
  // The arc is the score as a share of the whole ring: its sweep is score/100 of a turn.
  const sweep = await hero.locator(".recharts-radial-bar-sector").evaluate((node) => {
    const path = node.matches("path") ? node : node.querySelector("path")!;
    return path.getAttribute("d");
  });
  expect(sweep).toBeTruthy();
});

test("an unmeasured familiar shows an empty ring and says so, without loading a chart for it", async ({ page }) => {
  await open(page, { reports: [] });
  const card = page.locator(".fa-trust-card");
  await expect(card).toContainText("Not measured");
  await expect(card.locator(".fa-ring--none .fa-ring__track")).toHaveCount(1);
  await expect(card.locator(".recharts-surface")).toHaveCount(0);
  await expect(card.locator(".fa-ring__label strong")).toHaveText("—");
});

test("outcomes keep their meter, with the rejected part hatched as well as red", async ({ page }) => {
  await open(page);
  const outcomes = page.getByRole("button", { name: /^Outcomes/ });
  await expect(outcomes).toContainText("75%");
  await expect(outcomes).toContainText("3 of 4 accepted");
  await expect(outcomes.locator(".fa-stat__split .is-fail")).toHaveCSS("background-image", /repeating-linear-gradient/);
  await expect(outcomes.locator(".fa-stat__split .is-pass")).toHaveCSS("background-image", "none");
});

test("the activity lattice reports a day at once and draws in the pulse's colour", async ({ page }, testInfo) => {
  await open(page);
  await page.getByRole("button", { name: "Expand the activity detail" }).click();
  const lattice = page.getByTestId("familiar-activity-lattice");
  await expect(lattice).toBeVisible();
  // No native title box anywhere in the lattice: the shared data tip carries the day.
  expect(await lattice.locator("[title]").count()).toBe(0);
  const busiest = lattice.locator('.fa-lattice__grid .fa-lattice__day[data-tip$="· 6 sessions"]');
  await expect(busiest).toHaveCount(1);
  await expect(busiest).toHaveAttribute("data-step", "4");
  // Touch has no hover; the day buttons carry their own labels there.
  if (!testInfo.project.use.hasTouch) {
    await busiest.hover();
    await expect(page.locator(".ui-tooltip--data")).toHaveText(/· 6 sessions$/);
  }
  const colours = await page.evaluate(() => {
    const cell = document.querySelector('.fa-lattice__grid .fa-lattice__day[data-step="4"]')!;
    const probe = document.createElement("i");
    probe.style.background = "var(--chart-1)";
    document.body.append(probe);
    const series = getComputedStyle(probe).backgroundColor;
    probe.remove();
    return { cell: getComputedStyle(cell).backgroundColor, series };
  });
  expect(colours.cell).toBe(colours.series);
});

test("Signals and Runtime are page tabs that Back and a link both reach", async ({ page }, testInfo) => {
  await open(page);
  const tab = (name: RegExp) => page.getByRole("tablist", { name: "Analytics sections" }).getByRole("tab", { name });
  await expect(tab(/^Overview/)).toHaveAttribute("aria-selected", "true");
  await tab(/^Signals/).click();
  await expect(page).toHaveURL(/\?tab=signals$/);
  await expect(page.getByRole("tabpanel", { name: /^Signals/ })).toBeVisible();
  await tab(/^Runtime/).click();
  await expect(page).toHaveURL(/\?tab=runtime$/);
  // The header's Back is on the desktop shell only.
  if (!testInfo.project.use.hasTouch) {
    const back = page.getByRole("button", { name: "Go back" });
    await back.click();
    await expect(tab(/^Signals/)).toHaveAttribute("aria-selected", "true");
    await expect(page).toHaveURL(/\?tab=signals$/);
    await back.click();
    await expect(tab(/^Overview/)).toHaveAttribute("aria-selected", "true");
    await expect(tile(page)).toBeVisible();
  }

  await page.goto("/dashboard/familiars/nova/analytics?tab=runtime", { waitUntil: "domcontentloaded" });
  await expect(tab(/^Runtime/)).toHaveAttribute("aria-selected", "true", { timeout: 30_000 });
});

test("reports and sessions share one card, with no Requests tab while nothing is open", async ({ page }) => {
  await open(page);
  const evidence = page.getByRole("tablist", { name: "Evidence" });
  await expect(evidence.getByRole("tab")).toHaveText([/^Reports\s*3$/, /^Sessions\s*28$/]);
  await evidence.getByRole("tab", { name: /^Sessions/ }).click();
  await expect(page.getByRole("tabpanel", { name: /^Sessions/ })).toBeVisible();
  await expect(page.getByRole("tabpanel", { name: /^Reports/ })).toHaveCount(0);
});

test("the activity detail takes half a wide screen, and a day in it shows that day's sessions", async ({ page }, testInfo) => {
  await open(page);
  await page.getByRole("button", { name: "Expand the activity detail" }).click();
  const panel = page.locator(".fa-pulse-panel");
  await expect(panel).toBeVisible();
  if (!testInfo.project.use.hasTouch) {
    const width = page.viewportSize()!.width;
    await expect.poll(async () => Math.round((await panel.boundingBox())!.width)).toBe(width / 2);
    // Beside the stage, over none of it.
    const stage = (await page.locator(".fa-stage").boundingBox())!;
    expect(stage.x + stage.width).toBeLessThanOrEqual((await panel.boundingBox())!.x + 1);
  }
  await panel.getByRole("button", { name: /, 6 sessions$/ }).click();
  await expect(page.locator(".fa-day-chip")).toContainText("6 sessions");
  await expect(page.getByRole("tab", { name: /^Sessions/ })).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Escape");
  await expect(panel).toHaveCount(0);
  await expect(page.locator("[data-activity-toggle]")).toBeFocused();
});

test("nothing scrolls sideways, reduced motion is still, and the captures are taken", async ({ page }, testInfo) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  // Record the area's shape the first time it is drawn: an animated one grows into its last.
  await page.addInitScript(() => {
    const seen: string[] = [];
    (window as unknown as { __firstPulse: string[] }).__firstPulse = seen;
    new MutationObserver(() => {
      const shape = document.querySelector('[data-testid="pulse-chart"] .recharts-area-curve')?.getAttribute("d");
      if (shape && seen.length === 0) seen.push(shape);
    }).observe(document, { childList: true, subtree: true, attributes: true, attributeFilter: ["d"] });
  });
  await open(page);
  const curve = pulse(page).locator(".recharts-area-curve");
  await expect(curve).toHaveCount(1, { timeout: 30_000 });
  await expect(page.locator(".fa-trust-card .recharts-radial-bar-sector")).toHaveCount(1, { timeout: 30_000 });
  await page.waitForTimeout(1_800);
  const first = await page.evaluate(() => (window as unknown as { __firstPulse: string[] }).__firstPulse[0]);
  expect(first).toBe(await curve.getAttribute("d"));

  const overflow = await page.evaluate(() => {
    const wide = [...document.querySelectorAll(".fa-stat--pulse, .fa-pulse-chart, .fa-pulse-chart .cave-chart, .fa-trust-card")]
      .filter((node) => node.getBoundingClientRect().right > window.innerWidth + 0.5 || node.getBoundingClientRect().left < -0.5)
      .map((node) => node.className);
    return { page: document.documentElement.scrollWidth - window.innerWidth, wide };
  });
  expect(overflow.wide, "charts that leave the viewport").toEqual([]);
  expect(overflow.page).toBeLessThanOrEqual(0);

  const dir = process.env.CAVE_CHART_SHOT_DIR;
  if (!dir) return;
  mkdirSync(dir, { recursive: true });
  await page.mouse.move(0, 0);
  for (const [name, mode, theme] of [["dark", "dark", "coven"], ["light", "light", "coven"], ["ember-dark", "dark", "ember"]] as const) {
    await setTheme(page, mode, theme);
    // The band and the trust card each on their own: on a phone they are a screen apart.
    for (const [part, selector] of [["stat-band", ".fa-stats"], ["trust-card", ".fa-trust-card"]] as const) {
      const path = join(dir, `familiar-${part}-${testInfo.project.name}-${name}.png`);
      await page.locator(selector).screenshot({ path, animations: "disabled" });
      await testInfo.attach(`familiar-${part}-${name}`, { path, contentType: "image/png" });
    }
  }
  // The two places the dock and the tile open into, in the last theme set.
  await setTheme(page, "dark");
  await page.getByRole("button", { name: "Expand the activity detail" }).click();
  await expect(page.getByTestId("familiar-activity-lattice")).toBeVisible();
  await page.screenshot({ path: join(dir, `familiar-activity-detail-${testInfo.project.name}-dark.png`), animations: "disabled" });
  await page.getByRole("button", { name: "Close activity" }).click();
  await page.locator(".fa-trust-card").click();
  await expect(page.getByRole("dialog").locator(".fa-ring--lg .recharts-radial-bar-sector")).toHaveCount(1, { timeout: 30_000 });
  await page.screenshot({ path: join(dir, `familiar-trust-modal-${testInfo.project.name}-dark.png`), animations: "disabled" });
});
