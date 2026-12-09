import { mkdirSync } from "node:fs";
import { join } from "node:path";

import { expect, test, type Page, type TestInfo } from "@playwright/test";

// The two charts on the profile card (#6738), daemon-less: the weekly
// sessions sparkline and the session heatmap, on /profile and on
// /dashboard/familiars/<id>/profile. The card is a fixed-dark share card with
// a palette of its own, so both stay hand-drawn; these journeys check the
// restyle. The sparkline draws in the heatmap's mint, its tooltip gives the
// count a unit and the week a readable name, and its hover marks take the
// card's surface in every app theme. Every source the card reads is
// page.route-mocked (COVEN_CAVE_E2E=1).
//
// Runs on desktop, Pixel 5 and iPhone 13: CHART_SURFACE_SPECS in
// playwright.config.ts adds every `*-charts` spec to the phone projects.
//
// Screenshots: set CAVE_CHART_SHOT_DIR to keep dark, light and one palette
// capture per project outside the working tree.

test.use({ serviceWorkers: "block" });

const NOW = Date.now();
const DAY_MS = 86_400_000;
const daysAgo = (n: number) => new Date(NOW - n * DAY_MS).toISOString();

const SAGE = { id: "sage", display_name: "Sage", role: "Researcher", status: "active", description: "Reads everything twice." };
const NOVA = { id: "nova", display_name: "Nova", role: "Builder", status: "active" };

let seq = 0;
const session = (familiarId: string, ageDays: number) => ({
  id: `profile-${++seq}`, title: `Session ${seq}`, familiarId, status: "completed",
  project_root: "/fixture/profile", created_at: daysAgo(ageDays), updated_at: daysAgo(ageDays), archived_at: null,
  harness: "codex", model: "fixture", runtime: "local", origin: "chat", exit_code: 0,
  attention: { state: "none", since: null, reason: null },
});

// Sage: a rising run over ten weeks. Nova: a few, so Sage is not the whole coven.
const SAGE_AGES = [0, 0, 0, 1, 1, 2, 4, 4, 5, 8, 9, 9, 12, 15, 16, 22, 23, 30, 37, 44, 45, 58, 66];
const SESSIONS = [...SAGE_AGES.map((age) => session("sage", age)), session("nova", 1), session("nova", 3), session("nova", 20)];

async function mockProfile(page: Page) {
  const responses: Record<string, unknown> = {
    "/api/familiars": { ok: true, familiars: [SAGE, NOVA] },
    "/api/sessions/list": { ok: true, sessions: SESSIONS },
    "/api/profile": { ok: true, profile: { displayName: "Morgan", pronouns: "they/them", bio: "Keeps the coven running." } },
    "/api/memory": { ok: true, entries: [] },
  };
  await page.route("**/api/**", (route) => route.fulfill({ json: responses[new URL(route.request().url()).pathname] ?? { ok: false } }));
}

async function setTheme(page: Page, mode: "dark" | "light", theme = "coven") {
  await page.evaluate(({ nextMode, themeId }) => {
    document.documentElement.setAttribute("data-theme", themeId);
    document.documentElement.setAttribute("data-mode", nextMode);
    window.dispatchEvent(new CustomEvent("cave:theme-changed", { detail: { themeId, mode: nextMode } }));
  }, { nextMode: mode, themeId: theme });
  await expect(page.locator("html")).toHaveAttribute("data-mode", mode);
}

async function gotoCard(page: Page, path: string) {
  await mockProfile(page);
  await page.goto(path);
  await expect(page.locator(".pfc-card")).toBeVisible({ timeout: 30_000 });
  await expect(spark(page)).toBeVisible();
}

const spark = (page: Page) => page.locator(".pfc-panel-spark .spark");

/** Moves the pointer over the sparkline, `share` of the way along it. */
async function hoverSpark(page: Page, share: number) {
  await spark(page).scrollIntoViewIfNeeded();
  const box = (await spark(page).boundingBox())!;
  await page.mouse.move(box.x + box.width * share, box.y + box.height / 2);
}

const THEMES = [["dark", "dark", "coven"], ["light", "light", "coven"], ["claymorphism-dark", "dark", "claymorphism"]] as const;

/**
 * The card in each theme: from the top, then with the charts in view. The
 * card scrolls inside the page on a phone, so a full-page capture alone
 * would stop above them.
 */
async function captureThemes(page: Page, testInfo: TestInfo, prefix: string) {
  for (const [name, mode, theme] of THEMES) {
    await setTheme(page, mode, theme);
    await page.locator(".pfc-topnav").scrollIntoViewIfNeeded();
    await capture(page, testInfo, `${prefix}-${name}`);
    await page.locator(".pfc-heatmap-panel").evaluate((panel) => panel.scrollIntoView({ block: "start" }));
    await capture(page, testInfo, `${prefix}-charts-${name}`);
  }
}

/** Keeps a capture when CAVE_CHART_SHOT_DIR is set. */
async function capture(page: Page, testInfo: TestInfo, name: string, selector?: string) {
  const dir = process.env.CAVE_CHART_SHOT_DIR;
  if (!dir) return;
  mkdirSync(dir, { recursive: true });
  const path = join(dir, `${name}-${testInfo.project.name}.png`);
  if (selector) await page.locator(selector).screenshot({ path, animations: "disabled" });
  else await page.screenshot({ path, animations: "disabled", fullPage: true });
  await testInfo.attach(name, { path, contentType: "image/png" });
}

const MINT = "rgb(131, 227, 180)";
const CARD = "rgb(16, 16, 19)";
const CARD_BORDER = "rgb(38, 38, 44)";

test("the weekly sparkline draws in the card's mint and its tooltip names the week and the unit", async ({ page }, testInfo) => {
  await gotoCard(page, "/dashboard/familiars/sage/profile");
  await expect(page.locator(".pfc-nameplate")).toHaveText("Sage");

  // The line is the heatmap's brightest mint; text stays the only white on the card.
  const line = spark(page).locator(".spark-line");
  await expect(line).toHaveCSS("stroke", MINT);
  // A plot's marks: a 2px line over a 10% wash of the same mint.
  await expect(line).toHaveCSS("stroke-width", "2px");
  await expect(spark(page).locator(".spark-area")).toHaveCSS("fill", MINT);
  await expect(spark(page).locator(".spark-area")).toHaveCSS("opacity", "0.1");
  await expect(page.locator(".pfc-legend .pfc-cell[data-level='4']")).toHaveCSS("background-color", MINT);

  // The values are in text for a screen reader, each week named in words.
  const list = page.locator(".pfc-panel-spark .sr-only");
  await expect(list).toHaveText(/^(week of [A-Z][a-z]{2} \d{1,2}: \d+(, |$))+$/);
  await expect(list).not.toHaveText(/\d{4}-\d{2}-\d{2}/);

  // A pointer on the line reads that week: the count with its unit, then the week.
  await hoverSpark(page, 0.999);
  const tip = spark(page).locator(".spark-tip");
  await expect(tip).toHaveText(/^\d+ sessions? · week of [A-Z][a-z]{2} \d{1,2}$/);
  await expect(tip).toHaveCSS("font-variant-numeric", "tabular-nums");
  // At the last week the tip hangs inward: it never runs past the plot's right edge.
  const tipBox = (await tip.boundingBox())!;
  const plotBox = (await spark(page).boundingBox())!;
  expect(tipBox.x + tipBox.width).toBeLessThanOrEqual(plotBox.x + plotBox.width + 0.5);
  await hoverSpark(page, 0.001);
  await expect(tip).toHaveText(/^\d+ sessions? · week of [A-Z][a-z]{2} \d{1,2}$/);
  expect((await tip.boundingBox())!.x).toBeGreaterThanOrEqual(plotBox.x - 0.5);
  await hoverSpark(page, 0.999);
  await capture(page, testInfo, "profile-spark-tooltip", ".pfc-panels");
});

test("the sparkline's hover marks keep the card's surface in a light app theme", async ({ page }) => {
  await gotoCard(page, "/dashboard/familiars/sage/profile");
  for (const [mode, theme] of [["dark", "coven"], ["light", "coven"], ["light", "claymorphism"]] as const) {
    await setTheme(page, mode, theme);
    await hoverSpark(page, 0.999);
    // The card is dark in every theme: the marker's ring is the card, the rule its border.
    await expect(spark(page).locator("circle")).toHaveCSS("stroke", CARD);
    await expect(spark(page).locator("circle")).toHaveCSS("fill", MINT);
    await expect(spark(page).locator("line")).toHaveCSS("stroke", CARD_BORDER);
    await page.mouse.move(0, 0);
  }
});

test("the heatmap is one described image, and a day reads its count", async ({ page }, testInfo) => {
  await gotoCard(page, "/dashboard/familiars/sage/profile");
  const heatmap = page.locator(".pfc-heatmap");
  await expect(heatmap).toHaveAttribute("role", "img");
  await expect(heatmap).toHaveAccessibleName(/^Session activity over the past 90 days: .*\d+ active days?\.$/);
  // Five levels, least to most, with the words that name the ends.
  await expect(page.locator(".pfc-legend .pfc-cell")).toHaveCount(5);
  await expect(page.locator(".pfc-legend")).toContainText("LESS");
  await expect(page.locator(".pfc-legend")).toContainText("MORE");

  // Today holds three sessions, the busiest day in the fixture.
  const busiest = page.locator(".pfc-heatmap-grid .pfc-cell[data-level='4']").last();
  await busiest.scrollIntoViewIfNeeded();
  await busiest.hover();
  const tip = page.locator(".ui-tooltip--data");
  await expect(tip).toHaveText(/^3 sessions on /);
  await capture(page, testInfo, "profile-heatmap-tooltip", ".pfc-heatmap-panel");
});

test("the human card draws the same charts, inside the card at this viewport", async ({ page }, testInfo) => {
  await gotoCard(page, "/profile");
  await expect(page.locator(".pfc-card")).toHaveAttribute("data-kind", "human");
  await expect(spark(page).locator(".spark-line")).toHaveCSS("stroke", MINT);
  await expect(page.locator(".pfc-heatmap")).toHaveAttribute("role", "img");

  const inside = await page.evaluate(() => {
    const within = (inner: Element, outer: Element) => {
      const a = inner.getBoundingClientRect();
      const b = outer.getBoundingClientRect();
      return a.left >= b.left - 0.5 && a.right <= b.right + 0.5;
    };
    const card = document.querySelector(".pfc-card")!;
    return {
      spark: within(document.querySelector(".pfc-panel-spark .spark")!, document.querySelector(".pfc-panel-spark")!),
      panels: within(document.querySelector(".pfc-panels")!, card),
      heatmap: within(document.querySelector(".pfc-heatmap-panel")!, card),
      // The page itself never scrolls sideways.
      pageFits: document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1,
    };
  });
  expect(inside).toEqual({ spark: true, panels: true, heatmap: true, pageFits: true });

  if (!process.env.CAVE_CHART_SHOT_DIR) return;
  await captureThemes(page, testInfo, "profile-human");
  await page.unrouteAll({ behavior: "ignoreErrors" });
  await gotoCard(page, "/dashboard/familiars/sage/profile");
  await captureThemes(page, testInfo, "profile-familiar");
});
