import { mkdirSync } from "node:fs";
import { join } from "node:path";

import { expect, test, type Page, type TestInfo } from "@playwright/test";

// The charts on /dashboard (#6738), daemon-less: the 14-day activity carousel,
// drawn by the shared trend chart, and the CI split under the GitHub rail.
// These journeys check what every chart has to do on this surface: one image
// with a sentence that carries the data, a keyboard path to each value, a
// state with a next step when there is nothing to plot or the load failed, and
// no motion a person did not ask for. Every source the dashboard polls is
// page.route-mocked (COVEN_CAVE_E2E=1).
//
// Runs on desktop, Pixel 5 and iPhone 13: CHART_SURFACE_SPECS in
// playwright.config.ts adds every `*-charts` spec to the phone projects.
// The dashboard is a fixed 1240px frame that scrolls sideways on a phone; the
// phone projects check the charts are reachable and readable inside it.
//
// Screenshots: set CAVE_CHART_SHOT_DIR to keep dark, light and one palette
// capture per project outside the working tree.

test.use({ serviceWorkers: "block" });

const NOW = Date.now();
const daysAgo = (n: number) => new Date(NOW - n * 86_400_000).toISOString();

const FAMILIARS = [
  { id: "sage", display_name: "Sage", color: "#7c6cf0", emoji: "🦉", role: "Researcher", active_sessions: 1 },
  { id: "nova", display_name: "Nova", color: "#4db6ac", emoji: "✨", role: "Builder", active_sessions: 0 },
  { id: "kitty", display_name: "Kitty", color: "#e57373", emoji: "🐈", role: "Scout", active_sessions: 0 },
  { id: "echo", display_name: "Echo", color: "#ffb74d", emoji: "🪞", role: "Archivist", active_sessions: 0 },
];

let seq = 0;
const session = (familiarId: string, ageDays: number) => ({
  id: `s${++seq}`,
  familiarId,
  created_at: daysAgo(ageDays),
  updated_at: daysAgo(ageDays),
  archived_at: null,
  title: `session ${seq}`,
});
// Eight sessions, all inside the last five days, none for Echo: the aggregate
// slide reads "8 sessions in the last 7 days" and Echo's slide has nothing to plot.
const SESSIONS = [
  session("sage", 0), session("sage", 0), session("sage", 1), session("sage", 2), session("sage", 4),
  session("nova", 0), session("nova", 3),
  session("kitty", 1),
];

type CheckStatus = "passing" | "pending" | "failing";
const pr = (n: number, checkStatus?: CheckStatus) => ({
  id: `pr-${n}`, kind: "pr", title: `Pull request ${n}`, repo: "o/r", number: n,
  url: `https://github.com/o/r/pull/${n}`, state: "open", updatedAt: daysAgo(n), checkStatus,
});
// Three passing, one pending, one failing, one pull request without a reported
// state, and one issue, which has no checks and is not counted at all.
const GH_WITH_CHECKS = [
  pr(1, "passing"), pr(2, "passing"), pr(3, "passing"), pr(4, "pending"), pr(5, "failing"), pr(6),
  { id: "issue-7", kind: "issue", title: "An issue", repo: "o/r", number: 7, url: "https://github.com/o/r/issues/7", state: "open", updatedAt: daysAgo(7) },
];
const collection = (shown: number, incomplete = false) => ({
  status: incomplete ? "partial" : "complete",
  shown,
  total: incomplete ? null : shown,
  hasMore: incomplete,
  incomplete,
  githubIncomplete: incomplete,
});

type DashboardOptions = {
  sessions?: unknown[];
  github?: unknown[];
  githubIncomplete?: boolean;
  sessionsStatus?: number;
};

async function mockDashboard(page: Page, opts: DashboardOptions = {}) {
  const github = opts.github ?? [];
  await page.addInitScript(() => {
    window.localStorage.setItem("cave:onboarding:dismissed", "1");
    window.localStorage.setItem("cave:first-use:suppressed", "1");
  });
  await page.route("**/api/familiars", (route) => route.fulfill({ json: { ok: true, familiars: FAMILIARS } }));
  await page.route("**/api/familiars/*/contract", (route) => route.fulfill({ status: 404, json: {} }));
  await page.route("**/api/familiars/*/self-reports**", (route) => route.fulfill({ json: { ok: true, reports: [], total: 0 } }));
  await page.route("**/api/sessions/list**", (route) =>
    route.fulfill({ status: opts.sessionsStatus ?? 200, json: { ok: (opts.sessionsStatus ?? 200) === 200, sessions: opts.sessions ?? SESSIONS } }),
  );
  await page.route("**/api/github/activity", (route) => route.fulfill({
    json: {
      ok: true,
      items: github,
      collections: {
        authored: collection(github.length, opts.githubIncomplete),
        reviewRequests: collection(0),
        assignedIssues: collection(0),
      },
    },
  }));
  await page.route("**/api/board", (route) => route.fulfill({ json: { cards: [] } }));
  await page.route("**/api/inbox**", (route) => route.fulfill({ json: { items: [] } }));
  await page.route("**/api/projects", (route) => route.fulfill({ json: { ok: true, projects: [{ id: "p1" }] } }));
  await page.route("**/api/profile", (route) => route.fulfill({ json: { ok: true, profile: null } }));
}

async function gotoDashboard(page: Page, opts: DashboardOptions = {}) {
  await mockDashboard(page, opts);
  await page.goto("/dashboard");
  if ((opts.sessionsStatus ?? 200) === 200) {
    // The stat tiles render once sessions land.
    await expect(page.locator(".bd-stat-value").first()).toHaveText(String((opts.sessions ?? SESSIONS).length), { timeout: 30_000 });
  }
}

async function setTheme(page: Page, mode: "dark" | "light", theme = "coven") {
  await page.evaluate(({ nextMode, themeId }) => {
    document.documentElement.setAttribute("data-theme", themeId);
    document.documentElement.setAttribute("data-mode", nextMode);
    window.dispatchEvent(new CustomEvent("cave:theme-changed", { detail: { themeId, mode: nextMode } }));
  }, { nextMode: mode, themeId: theme });
  await expect(page.locator("html")).toHaveAttribute("data-mode", mode);
}

/** Keeps a capture of one cell when CAVE_CHART_SHOT_DIR is set. */
async function capture(page: Page, testInfo: TestInfo, name: string, selector: string) {
  const dir = process.env.CAVE_CHART_SHOT_DIR;
  if (!dir) return;
  mkdirSync(dir, { recursive: true });
  const path = join(dir, `${name}-${testInfo.project.name}.png`);
  await page.locator(selector).screenshot({ path, animations: "disabled" });
  await testInfo.attach(name, { path, contentType: "image/png" });
}

const carousel = (page: Page) => page.locator(".bd-carousel");
const dots = (page: Page) => page.locator(".bd-carousel-dots button");

test("each carousel slide is one described chart, and arrow keys read its days", async ({ page }, testInfo) => {
  await gotoDashboard(page);

  // One image, with a sentence that carries the data a sighted reader takes away.
  const all = carousel(page).getByRole("img", {
    name: /^Sessions per day for all familiars, [a-z]{3} \d{1,2} to [a-z]{3} \d{1,2}\. 8 sessions in the last 7 days, 8 more than the week before\. Busiest day [a-z]{3} \d{1,2} with \d sessions?\.$/,
  });
  await expect(all).toBeVisible({ timeout: 30_000 });
  // One series: a single 2px line over its wash, and no legend to explain it.
  await expect(carousel(page).locator(".recharts-area-curve")).toHaveCount(1);
  await expect(carousel(page).locator(".recharts-area-curve")).toHaveAttribute("stroke-width", "2");
  await expect(carousel(page).locator(".cave-chart-legend")).toHaveCount(0);

  // The plot takes focus; arrow keys walk the 14 days, oldest first.
  const plot = carousel(page).locator(".recharts-surface");
  await plot.scrollIntoViewIfNeeded();
  await expect(plot).toHaveAttribute("tabindex", "0");
  await plot.focus();
  const tip = carousel(page).locator(".cave-chart-tooltip");
  await expect(tip).toBeVisible();
  const firstDay = await tip.locator(".cave-chart-tooltip__label").innerText();
  expect(firstDay).toMatch(/^[a-z]{3} \d{1,2}$/);
  // The value leads with its unit, in tabular figures, and the series is named.
  await expect(tip.locator(".cave-chart-tooltip__name > span")).toHaveText("all familiars");
  await expect(tip.locator(".cave-chart-tooltip__value")).toHaveText(/^\d+ sessions?$/);
  await expect(tip.locator(".cave-chart-tooltip__value")).toHaveCSS("font-variant-numeric", "tabular-nums");
  await page.keyboard.press("ArrowRight");
  await expect(tip.locator(".cave-chart-tooltip__label")).not.toHaveText(firstDay);
  // Keyboard focus draws the ring.
  await expect(plot).toHaveCSS("outline-style", "solid");
  await expect(plot).toHaveCSS("outline-width", "2px");
  await capture(page, testInfo, "dashboard-carousel-keyboard-tooltip", ".bd-carousel");

  // The next slide is the busiest familiar, with its own sentence.
  await page.getByRole("button", { name: "Next familiar chart" }).click();
  await expect(carousel(page).getByRole("img", { name: /^Sessions per day for Sage, .* 5 sessions in the last 7 days, 5 more than the week before\./ })).toBeVisible();
});

test("a familiar with no sessions gets a next step, not a flat line", async ({ page }, testInfo) => {
  await gotoDashboard(page);
  await page.getByRole("button", { name: "Show Echo" }).click();
  const empty = carousel(page).getByRole("status");
  await expect(carousel(page).locator(".bd-carousel-name")).toContainText("Echo");
  await expect(empty).toContainText("No sessions in 14 days");
  await expect(empty.getByRole("link", { name: "chat" })).toHaveAttribute("href", "/?mode=chat");
  await expect(empty.getByRole("link", { name: "chat" })).toHaveCSS("text-decoration-line", "underline");
  await expect(carousel(page).locator(".recharts-surface")).toHaveCount(0);
  expect((await empty.boundingBox())!.height).toBeLessThanOrEqual(64.5);
  // The state holds the plot's place, so the cell does not jump between slides.
  expect((await carousel(page).locator(".bd-carousel-chart").boundingBox())!.height).toBe(64);
  await capture(page, testInfo, "dashboard-carousel-empty", ".bd-carousel");
});

test("a coven with no sessions says so on the aggregate slide", async ({ page }) => {
  await gotoDashboard(page, { sessions: [] });
  await expect(carousel(page).getByRole("status")).toContainText("No sessions in 14 days");
});

test("a failed session load reads as an error with Retry, never as an empty chart", async ({ page }, testInfo) => {
  await gotoDashboard(page, { sessionsStatus: 503 });
  const error = carousel(page).getByRole("alert");
  await expect(error).toContainText("Couldn't load session activity", { timeout: 30_000 });
  await expect(carousel(page).getByText("No sessions in 14 days")).toHaveCount(0);
  // Error and Retry fit the plot's box: nothing spills over the slide dots.
  const errorBox = (await error.boundingBox())!;
  const chartBox = (await carousel(page).locator(".bd-carousel-chart").boundingBox())!;
  expect(errorBox.height).toBeLessThanOrEqual(chartBox.height + 0.5);
  await capture(page, testInfo, "dashboard-carousel-error", ".bd-carousel");

  await page.route("**/api/sessions/list**", (route) => route.fulfill({ json: { ok: true, sessions: SESSIONS } }));
  await error.getByRole("button", { name: "Retry" }).click();
  await expect(carousel(page).getByRole("img", { name: /^Sessions per day for all familiars/ })).toBeVisible();
  await expect(carousel(page).getByRole("alert")).toHaveCount(0);
});

test("the carousel advances on its own, and holds still while a chart has keyboard focus", async ({ page }) => {
  await page.clock.install();
  await gotoDashboard(page);
  await expect(dots(page).nth(0)).toHaveAttribute("aria-current", "true");
  await page.clock.fastForward(6_100);
  await expect(dots(page).nth(1)).toHaveAttribute("aria-current", "true");

  // Someone reading a point by keyboard is not interrupted.
  await dots(page).nth(1).focus();
  await page.clock.fastForward(13_000);
  await expect(dots(page).nth(1)).toHaveAttribute("aria-current", "true");

  // Focus leaving the carousel lets it move again.
  await page.locator(".bd-heat-head").focus();
  await page.clock.fastForward(6_100);
  await expect(dots(page).nth(2)).toHaveAttribute("aria-current", "true");
});

test("under reduced motion the carousel never advances by itself", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.clock.install();
  await gotoDashboard(page);
  await expect(dots(page).nth(0)).toHaveAttribute("aria-current", "true");
  await page.clock.fastForward(20_000);
  await expect(dots(page).nth(0)).toHaveAttribute("aria-current", "true");
  // It still moves when asked.
  await page.getByRole("button", { name: "Next familiar chart" }).click();
  await expect(dots(page).nth(1)).toHaveAttribute("aria-current", "true");
});

test("the CI split is a described strip over its counts, each with an icon and a word", async ({ page }, testInfo) => {
  await gotoDashboard(page, { github: GH_WITH_CHECKS });
  const ci = page.locator(".bd-ci");
  await expect(ci.getByRole("img", { name: "Checks on 5 pull requests: 3 passing, 1 pending, 1 failing. 1 more reports no checks." })).toBeVisible({ timeout: 30_000 });
  // Three parts drawn, in the order the counts list them.
  await expect(ci.locator(".recharts-bar-rectangle rect")).toHaveCount(3);
  await expect(ci.getByRole("listitem")).toHaveText(["3 passing", "1 pending", "1 failing", "1 no checks"]);
  // The state is never colour alone: every counted state has its own icon.
  for (const state of ["passing", "pending", "failing"]) {
    await expect(ci.locator(`.bd-ci-item[data-state="${state}"] svg`)).toHaveCount(1);
  }
  await expect(ci.locator(".bd-ci-list")).toHaveCSS("font-variant-numeric", "tabular-nums");
  // The rollup word stays beside the total.
  await expect(page.locator(".bd-github-foot")).toContainText("ci failing");
  await expect(page.locator(".bd-github-foot")).toContainText("7 open items");

  // The strip is reachable by keyboard and its tooltip names every state.
  const plot = ci.locator(".recharts-surface");
  await plot.scrollIntoViewIfNeeded();
  await plot.focus();
  const tip = ci.locator(".cave-chart-tooltip");
  await expect(tip).toBeVisible();
  await expect(tip.locator(".cave-chart-tooltip__name")).toHaveText(["Passing", "Pending", "Failing"]);
  await expect(tip.locator(".cave-chart-tooltip__value")).toHaveText(["3", "1", "1"]);
  // The strip sits at the foot of the frame, so its tooltip opens upward and is not cut off.
  const tipBox = (await tip.boundingBox())!;
  const frameBox = (await page.locator(".bd-frame").boundingBox())!;
  expect(tipBox.y + tipBox.height).toBeLessThanOrEqual((await plot.boundingBox())!.y + 0.5);
  expect(tipBox.y).toBeGreaterThanOrEqual(frameBox.y);
  await capture(page, testInfo, "dashboard-ci-keyboard-tooltip", ".bd-github");
});

test("a partial GitHub read marks the CI split as a lower bound", async ({ page }) => {
  await gotoDashboard(page, { github: GH_WITH_CHECKS, githubIncomplete: true });
  const ci = page.locator(".bd-ci");
  await expect(ci.getByRole("img", { name: /^Checks on at least 5 pull requests: / })).toBeVisible({ timeout: 30_000 });
  await expect(ci.getByRole("listitem").last()).toHaveText("partial list");
});

test("no reported checks reads as a sentence with what brings them, not an empty strip", async ({ page }, testInfo) => {
  await gotoDashboard(page, { github: [pr(1), pr(2)] });
  await expect(page.locator(".bd-ci .recharts-surface")).toHaveCount(0);
  await expect(page.locator(".bd-ci-list")).toHaveCount(0);
  await expect(page.locator(".bd-ci-none")).toHaveText("no checks yet · pull requests report them");
  await expect(page.locator(".bd-github-foot")).toContainText("ci —");
  await capture(page, testInfo, "dashboard-ci-none", ".bd-github");
});

test("the charts stay inside their cells at this viewport, and a tap reads a day", async ({ page }, testInfo) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await gotoDashboard(page, { github: GH_WITH_CHECKS });
  const plot = carousel(page).locator(".recharts-surface");
  await expect(plot).toBeVisible({ timeout: 30_000 });
  await expect(page.locator(".bd-ci .recharts-surface")).toBeVisible();

  // Neither chart is wider or taller than the box its cell gives it.
  const inside = await page.evaluate(() => {
    const within = (inner: Element, outer: Element) => {
      const a = inner.getBoundingClientRect();
      const b = outer.getBoundingClientRect();
      return a.left >= b.left - 0.5 && a.right <= b.right + 0.5 && a.top >= b.top - 0.5 && a.bottom <= b.bottom + 0.5;
    };
    return {
      carousel: within(document.querySelector(".bd-carousel .recharts-surface")!, document.querySelector(".bd-carousel-chart")!),
      carouselCell: within(document.querySelector(".bd-carousel-dots")!, document.querySelector(".bd-carousel")!),
      ci: within(document.querySelector(".bd-ci .recharts-surface")!, document.querySelector(".bd-ci-bar")!),
      ciList: within(document.querySelector(".bd-ci-list")!, document.querySelector(".bd-github")!),
    };
  });
  expect(inside).toEqual({ carousel: true, carouselCell: true, ci: true, ciList: true });

  // A pointer (a tap on a phone) on the plot shows that day's count.
  await plot.scrollIntoViewIfNeeded();
  const box = (await plot.boundingBox())!;
  await page.mouse.move(box.x + box.width * 0.9, box.y + box.height / 2);
  const tip = carousel(page).locator(".cave-chart-tooltip");
  await expect(tip).toBeVisible();
  await expect(tip.locator(".cave-chart-tooltip__value")).toHaveText(/^\d+ sessions?$/);
  await page.mouse.move(0, 0);

  // Nothing is moving, so this is also where the captures are taken.
  const dir = process.env.CAVE_CHART_SHOT_DIR;
  if (!dir) return;
  mkdirSync(dir, { recursive: true });
  // The frame is 1240px wide beside the rail: a desktop capture is taken wide
  // enough to hold all of it.
  if (testInfo.project.name === "desktop") await page.setViewportSize({ width: 1440, height: 900 });
  for (const [name, mode, theme] of [["dark", "dark", "coven"], ["light", "light", "coven"], ["claymorphism-dark", "dark", "claymorphism"]] as const) {
    await setTheme(page, mode, theme);
    await page.evaluate(() => document.querySelector(".bento-dash")?.scrollTo({ left: 0, top: 0 }));
    const full = join(dir, `dashboard-${testInfo.project.name}-${name}.png`);
    await page.screenshot({ path: full, animations: "disabled" });
    await testInfo.attach(`dashboard-${name}`, { path: full, contentType: "image/png" });
    await carousel(page).scrollIntoViewIfNeeded();
    const charts = join(dir, `dashboard-charts-${testInfo.project.name}-${name}.png`);
    await page.locator(".bd-mid > .bd-col").last().screenshot({ path: charts, animations: "disabled" });
    await testInfo.attach(`dashboard-charts-${name}`, { path: charts, contentType: "image/png" });
  }
});
