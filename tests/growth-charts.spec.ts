import { mkdirSync } from "node:fs";
import { join } from "node:path";

import { expect, test, type Page, type TestInfo } from "@playwright/test";

// The 14-day activity chart on /dashboard/familiars/growth (#6738),
// daemon-less: the shared bar chart in place of the pointer-only pulse bars.
// The journeys check what the chart has to do here: one image whose sentence
// carries the data, a keyboard path to each day's count, and an empty state
// with a next step when the familiar has no sessions in the window. Every
// source the page polls is page.route-mocked (COVEN_CAVE_E2E=1).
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

const SAGE = { id: "sage", display_name: "Sage", role: "General", status: "active" };
const ECHO = { id: "echo", display_name: "Echo", role: "Archivist", status: "active" };

let seq = 0;
const session = (familiarId: string, ageDays: number) => ({
  id: `growth-${++seq}`, title: `Session ${seq}`, familiarId, status: "completed",
  project_root: "/fixture/growth", created_at: daysAgo(ageDays), updated_at: daysAgo(ageDays), archived_at: null,
  harness: "codex", model: "fixture", runtime: "local", origin: "chat", exit_code: 0,
  attention: { state: "none", since: null, reason: null },
});

// Sage: 3 today, 1 yesterday, 2 four days ago, 1 nine days ago. Echo: none.
// The roster opens on the familiar that most needs attention, so each journey
// mocks the one familiar whose report it reads.
const SESSIONS = [
  session("sage", 0), session("sage", 0), session("sage", 0),
  session("sage", 1),
  session("sage", 4), session("sage", 4),
  session("sage", 9),
];

async function mockGrowth(page: Page, familiars = [SAGE]) {
  const responses: Record<string, unknown> = {
    "/api/familiars": { ok: true, familiars },
    "/api/sessions/list": { ok: true, sessions: SESSIONS },
    "/api/memory": { ok: true, entries: [] },
    "/api/retro-runs": { ok: true, snapshot: { generatedAt: new Date(NOW).toISOString(), familiars: [], runs: [], summary: {
      totalRuns: 0, accepted: 0, reverted: 0, runningFamiliars: 0, familiarsWithData: 0,
      trackCounts: { synthesis: 0, prompt: 0, memory: 0 }, lastRun: null,
    } } },
  };
  await page.route("**/api/**", (route) => route.fulfill({ json: responses[new URL(route.request().url()).pathname] ?? { ok: false } }));
}

async function gotoGrowth(page: Page, familiars = [SAGE]) {
  await mockGrowth(page, familiars);
  await page.goto("/dashboard/familiars/growth");
  await expect(page.locator(".growth-report")).toBeVisible({ timeout: 30_000 });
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

const chart = (page: Page) => page.locator(".growth-activity-chart");

test("the activity trend is one described bar chart, and arrow keys read each day", async ({ page }, testInfo) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await gotoGrowth(page);
  await expect(page.locator(".growth-report h3")).toHaveText("Sage");

  // One image. Its name carries whose sessions, the span, the total, this
  // week against the last, and the busiest day.
  await expect(chart(page).getByRole("img")).toHaveAccessibleName(
    /^Sessions per day for Sage, .+ to .+: 7 sessions\. 6 sessions in the last 7 days, 5 more than the 7 days before\. Busiest day .+ with 3 sessions\.$/,
  );
  // The section still says the total in text and links to the session list.
  await expect(page.locator("#growth-activity")).toHaveText("Activity trends");
  await expect(page.locator(".growth-section__link")).toContainText("7 sessions in 14d");

  // A bar for each of the four days with sessions (a day with none draws
  // nothing), never wider than 24px.
  const bars = chart(page).locator(".recharts-bar-rectangle");
  await expect(bars).toHaveCount(4);
  const widths = await bars.evaluateAll((nodes) => nodes.map((node) => node.getBoundingClientRect().width));
  for (const width of widths) expect(width).toBeLessThanOrEqual(24.5);

  // Keyboard: the plot takes focus on the oldest day; arrows walk to today.
  const plot = chart(page).locator(".recharts-surface");
  await plot.scrollIntoViewIfNeeded();
  await expect(plot).toHaveAttribute("tabindex", "0");
  await plot.focus();
  const value = chart(page).locator(".cave-chart-tooltip .cave-chart-tooltip__value");
  await expect(value).toHaveText("0 sessions");
  // The row names its day, as the axis spells it.
  const name = chart(page).locator(".cave-chart-tooltip .cave-chart-tooltip__name");
  const oldestDay = await page.evaluate(
    (ms) => new Date(ms).toLocaleDateString(undefined, { month: "short", day: "numeric" }),
    NOW - 13 * DAY_MS,
  );
  await expect(name).toHaveText(oldestDay);
  // Nine days ago is the fifth day of the window, four days ago the tenth;
  // the last two are yesterday and today.
  const counts = [0, 0, 0, 0, 1, 0, 0, 0, 0, 2, 0, 0, 1, 3];
  for (const count of counts.slice(1)) {
    await page.keyboard.press("ArrowRight");
    await expect(value).toHaveText(`${count} session${count === 1 ? "" : "s"}`);
  }
  await expect(value).toHaveCSS("font-variant-numeric", "tabular-nums");
  await expect(plot).toHaveCSS("outline-style", "solid");
  await expect(plot).toHaveCSS("outline-width", "2px");
  await capture(page, testInfo, "growth-activity-keyboard-tooltip", ".growth-section[aria-labelledby='growth-activity']");
});

test("a familiar with no sessions in the window gets a next step, not empty columns", async ({ page }, testInfo) => {
  await gotoGrowth(page, [ECHO]);
  await expect(page.locator(".growth-report h3")).toHaveText("Echo");
  const empty = chart(page).getByRole("status");
  await expect(empty).toContainText("No sessions with Echo in the last 14 days.");
  await expect(empty.getByRole("link", { name: "Start a chat" })).toHaveAttribute("href", "/?mode=chat");
  await expect(chart(page).locator(".recharts-surface")).toHaveCount(0);
  // The empty state holds the chart's height, so the section does not jump when data arrives.
  expect((await chart(page).locator(".cave-chart-frame").boundingBox())!.height).toBe(112);
  await capture(page, testInfo, "growth-activity-empty", ".growth-section[aria-labelledby='growth-activity']");
});

test("the activity chart stays inside its section at this viewport, and a tap reads a day", async ({ page }, testInfo) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await gotoGrowth(page);
  const plot = chart(page).locator(".recharts-surface");
  await expect(plot).toBeVisible({ timeout: 30_000 });

  const inside = await page.evaluate(() => {
    const within = (inner: Element, outer: Element) => {
      const a = inner.getBoundingClientRect();
      const b = outer.getBoundingClientRect();
      return a.left >= b.left - 0.5 && a.right <= b.right + 0.5 && a.top >= b.top - 0.5 && a.bottom <= b.bottom + 0.5;
    };
    const frame = document.querySelector(".growth-activity-chart")!;
    return {
      plot: within(document.querySelector(".growth-activity-chart .recharts-surface")!, frame),
      section: within(frame, frame.closest(".growth-section")!),
      // The page itself never scrolls sideways.
      pageFits: document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1,
    };
  });
  expect(inside).toEqual({ plot: true, section: true, pageFits: true });

  // A pointer (a tap on a phone) on today's column shows today's count.
  await plot.scrollIntoViewIfNeeded();
  const box = (await plot.boundingBox())!;
  await page.mouse.move(box.x + box.width * (13.5 / 14), box.y + box.height / 3);
  const tip = chart(page).locator(".cave-chart-tooltip");
  await expect(tip).toBeVisible();
  await expect(tip.locator(".cave-chart-tooltip__value")).toHaveText("3 sessions");
  await page.mouse.move(0, 0);

  if (!process.env.CAVE_CHART_SHOT_DIR) return;
  for (const [name, mode, theme] of [["dark", "dark", "coven"], ["light", "light", "coven"], ["claymorphism-dark", "dark", "claymorphism"]] as const) {
    await setTheme(page, mode, theme);
    await plot.scrollIntoViewIfNeeded();
    await capture(page, testInfo, `growth-${name}`);
    await capture(page, testInfo, `growth-activity-${name}`, ".growth-section[aria-labelledby='growth-activity']");
  }
});

test("the plot is inside its frame from the first time it is drawn", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  // Recharts keeps a plot at its starting size until a later task, so a wrong
  // starting size is on the page for a moment on every load. A check made after
  // the page settles only meets it on a slow machine (#7183); this reads every
  // size the plot is given, as it is given.
  await page.addInitScript(() => {
    const sizes: string[] = [];
    (window as unknown as { __plotSizes: string[] }).__plotSizes = sizes;
    new MutationObserver(() => {
      const plot = document.querySelector(".growth-activity-chart .recharts-surface");
      const frame = document.querySelector(".growth-activity-chart");
      if (!plot || !frame) return;
      const a = plot.getBoundingClientRect();
      const b = frame.getBoundingClientRect();
      const fits = a.left >= b.left - 0.5 && a.right <= b.right + 0.5 && a.top >= b.top - 0.5 && a.bottom <= b.bottom + 0.5;
      const size = `${a.width}x${a.height} in ${b.width}x${b.height}: ${fits ? "inside" : "outside"}`;
      if (sizes.at(-1) !== size) sizes.push(size);
    }).observe(document, { childList: true, subtree: true, attributes: true });
  });
  await gotoGrowth(page);
  await expect(chart(page).locator(".recharts-bar-rectangle")).toHaveCount(4);
  const sizes = await page.evaluate(() => (window as unknown as { __plotSizes: string[] }).__plotSizes);
  expect(sizes.length).toBeGreaterThan(0);
  expect(sizes.filter((size) => size.endsWith("outside"))).toEqual([]);
});
