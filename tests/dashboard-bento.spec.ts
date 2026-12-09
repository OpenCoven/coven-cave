import { expect, test, type Page } from "@playwright/test";

// Bento dashboard (cave-g9os) — pins the interaction contracts of the
// /dashboard surface imported from Claude Design: live stat tiles, the
// collapsible session heatmap, the three board buckets, the familiar roster
// (select → carousel jump), the activity-over-time carousel, the performance
// matrix, and the GitHub rail's completeness-aware activity response.
//
// Daemon-less (COVEN_CAVE_E2E=1): every data source the surface polls is
// mocked via page.route, so the spec fully determines what renders. The
// /dashboard route itself is a standalone Next page (no daemon needed).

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
// Sage is busiest, Nova moderate, Kitty light, Echo idle → a deterministic
// carousel ranking (slide 1 = Sage) the assertions can key on.
const SESSIONS = [
  session("sage", 0), session("sage", 0), session("sage", 1), session("sage", 2), session("sage", 4),
  session("nova", 0), session("nova", 3),
  session("kitty", 1),
];

const STALLED_PRS = Array.from({ length: 10 }, (_, i) => ({
  n: i + 1,
  title: `Stalled PR ${i + 1}`,
  url: `https://github.com/o/r/pull/${i + 1}`,
  updatedAt: daysAgo(10 + i),
}));
const GH_ACTIVITY = STALLED_PRS.map((p) => ({
  id: `pr-${p.n}`, kind: "pr", title: p.title, repo: "o/r", url: p.url, state: "open", updatedAt: p.updatedAt,
}));
const completeCollection = (shown: number) => ({
  status: "complete",
  shown,
  total: shown,
  hasMore: false,
  incomplete: false,
  githubIncomplete: false,
});

const card = (id: string, title: string, status: string, familiarId: string | null, ageDays = 0) => ({
  id, title, status, familiarId,
  createdAt: daysAgo(ageDays + 1), updatedAt: daysAgo(ageDays),
  notes: "", priority: "medium", sessionId: null, cwd: null, links: [], github: [], asana: [],
  labels: [], lifecycle: "active", lifecycleAt: daysAgo(ageDays), retryCount: 0, maxRetries: 0, steps: [],
});

async function gotoDashboard(page: Page, opts: { inbox?: unknown[]; cards?: unknown[]; inboxStatus?: number; boardStatus?: number } = {}) {
  await page.addInitScript(() => {
    window.localStorage.setItem("cave:onboarding:dismissed", "1");
  });
  await page.route("**/api/familiars", (route) => route.fulfill({ json: { ok: true, familiars: FAMILIARS } }));
  await page.route("**/api/familiars/*/contract", (route) => route.fulfill({ status: 404, json: {} }));
  await page.route("**/api/familiars/*/self-reports**", (route) => route.fulfill({ json: { ok: true, reports: [], total: 0 } }));
  await page.route("**/api/sessions/list**", (route) => route.fulfill({ json: { ok: true, sessions: SESSIONS } }));
  await page.route("**/api/github/activity", (route) => route.fulfill({
    json: {
      ok: true,
      items: GH_ACTIVITY,
      collections: {
        authored: completeCollection(GH_ACTIVITY.length),
        reviewRequests: completeCollection(0),
        assignedIssues: completeCollection(0),
      },
    },
  }));
  await page.route("**/api/board", (route) => route.fulfill({ status: opts.boardStatus ?? 200, json: { cards: opts.cards ?? [] } }));
  await page.route("**/api/inbox**", (route) => route.fulfill({ status: opts.inboxStatus ?? 200, json: { items: opts.inbox ?? [] } }));
  await page.route("**/api/projects", (route) => route.fulfill({ json: { ok: true, projects: [{ id: "p1" }, { id: "p2" }] } }));
  await page.route("**/api/profile", (route) => route.fulfill({ json: { ok: true, profile: null } }));
  await page.goto("/dashboard");
  // The stat tiles render once sessions land; "8" is the mocked total.
  await expect(page.locator(".bd-stat-value").first()).toHaveText("8", { timeout: 30_000 });
}

test("stat tiles read live totals and the streak pips render", async ({ page }) => {
  await gotoDashboard(page);

  const stat = (label: string) =>
    page.locator(".bd-cell", { has: page.locator(".bd-label", { hasText: label }) }).locator(".bd-stat-value");
  await expect(stat("total sessions")).toHaveText("8");
  await expect(stat("familiars")).toHaveText("4");
  await expect(stat("projects")).toHaveText("2");

  // Streak tile: mocked sessions cover today+past days, so the streak is a
  // positive day count with at least one filled pip and a personal best.
  await expect(page.locator(".bd-streak-value")).toHaveText(/^[1-9]\d*d$/);
  await expect(page.locator(".bd-pip--filled").first()).toBeVisible();
  await expect(page.locator(".bd-pips-best")).toContainText(/best \d+d/);
});

test("failed metrics keep their last values and keyboard retry has a stable focus destination", async ({ page }) => {
  await gotoDashboard(page);
  const stats = page.getByRole("region", { name: "Dashboard statistics" });
  await expect(stats.locator(".bd-stat-value")).toHaveText(["8", "8", "4", "2"]);
  await page.route("**/api/sessions/list**", route => route.fulfill({ status: 503, json: { ok: false } }));
  await page.route("**/api/familiars", route => route.fulfill({ status: 503, json: { ok: false } }));
  await page.route("**/api/projects", route => route.fulfill({ status: 503, json: { ok: false } }));
  // The foreground hook is the user-visible refresh trigger. Initial source
  // reads settle independently, so wait until a focus-triggered refresh owns it.
  const retry = page.getByRole("button", { name: "Retry dashboard refresh" });
  await expect.poll(async () => {
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    return retry.isVisible();
  }).toBe(true);
  await page.setViewportSize({ width: 760, height: 720 });
  await expect(retry).toBeInViewport();
  await expect(retry).toHaveCSS("border-top-width", "1px");
  await expect(stats.locator(".bd-stat-value")).toHaveText(["8", "8", "4", "2"]);
  await page.route("**/api/sessions/list**", route => route.fulfill({ json: { sessions: [] } }));
  await page.route("**/api/familiars", route => route.fulfill({ json: { familiars: [] } }));
  await page.route("**/api/projects", route => route.fulfill({ json: { projects: [] } }));
  await retry.focus();
  await page.keyboard.press("Enter");
  await expect(stats).toBeFocused();
  await expect(stats.locator(".bd-stat-value")).toHaveText(["0", "0", "0", "0"]);
  await expect(retry).toHaveCount(0);
});

test("heatmap is an aria-expanded collapsible spanning the adaptive activity window", async ({ page }) => {
  await gotoDashboard(page);

  const head = page.locator(".bd-heat-head");
  await expect(head).toHaveAttribute("aria-expanded", "true");
  // The window is adaptive, not a fixed year: `heatmapCells` picks 30, 90 or
  // 365 days from the session spread, and the mocked sessions resolve it to 90.
  // That window is then padded Sunday-first to whole week columns, and how much
  // padding it takes depends on which weekday the run lands on — 13 columns on
  // a Friday or Saturday, 14 on any other day. Pinning either number would make
  // this test fail on five days in seven, so assert the contract instead: whole
  // week columns, spanning the padded 90-day window.
  const cellCount = await page.locator(".bd-heat-cell").count();
  expect(cellCount % 7, "cells fill whole week columns").toBe(0);
  expect(cellCount).toBeGreaterThanOrEqual(13 * 7);
  expect(cellCount).toBeLessThanOrEqual(14 * 7);
  // Cells carry human tooltip labels ("N sessions on <date>") via data-tip.
  await expect(page.locator(".bd-heat-cell[data-tip*='session']").first()).toBeAttached();

  await head.click();
  await expect(head).toHaveAttribute("aria-expanded", "false");
  await expect(page.locator(".bd-heat-cell")).toHaveCount(0);

  await head.click();
  await expect(head).toHaveAttribute("aria-expanded", "true");
  // Re-expanding restores exactly the grid that was there before, rather than
  // some other window — a stronger claim than re-counting against a constant.
  await expect(page.locator(".bd-heat-cell")).toHaveCount(cellCount);
});

test("board buckets: inbox + review cards need you, running in flight, done capped", async ({ page }) => {
  const nowIso = new Date(NOW).toISOString();
  await gotoDashboard(page, {
    inbox: [{
      id: "r-fired", kind: "reminder", status: "fired", title: "Water the familiars",
      createdAt: nowIso, updatedAt: nowIso, firedAt: nowIso, recurrence: "none", source: "user",
    }],
    cards: [
      card("c-rev", "Review the spec", "review", "sage"),
      card("c-run", "Build the thing", "running", "nova"),
      ...Array.from({ length: 5 }, (_, i) => card(`c-done-${i}`, `Shipped ${i + 1}`, "done", "kitty", i)),
    ],
  });

  const col = (title: RegExp) =>
    page.locator(".bd-board-col", { has: page.locator(".bd-board-col-title", { hasText: title }) });

  // Needs you = the fired reminder + the review card, and the count is live.
  const needs = col(/needs you \(2\)/);
  await expect(needs.locator(".bd-board-card-title")).toHaveText(["Water the familiars", "Review the spec"]);

  const inFlight = col(/in flight \(1\)/);
  await expect(inFlight.locator(".bd-board-card-title")).toHaveText(["Build the thing"]);

  // Done renders newest-first, capped at 4 of the 5 mocked.
  const done = col(/done \(4\)/);
  await expect(done.locator(".bd-board-card")).toHaveCount(4);
  await expect(done.locator(".bd-board-card-title").first()).toHaveText("Shipped 1");
});

test("empty board buckets state their emptiness instead of husking", async ({ page }) => {
  await gotoDashboard(page);
  await expect(page.locator(".bd-board-col", { hasText: "needs you (0)" }).locator(".bd-empty")).toHaveText("all clear");
  await expect(page.locator(".bd-board-col", { hasText: "in flight (0)" }).locator(".bd-empty")).toHaveText("nothing running");
  await expect(page.locator(".bd-board-col", { hasText: "done (0)" }).locator(".bd-empty")).toHaveText("no wins yet");
});

test("carousel leads with the coven aggregate and pages through top familiars", async ({ page }) => {
  await gotoDashboard(page);

  // Slide 0 aggregates all familiars; dots = 1 + top 4 = 5.
  await expect(page.locator(".bd-carousel-name")).toContainText("all familiars");
  const dots = page.locator(".bd-carousel-dots button");
  await expect(dots).toHaveCount(5);
  await expect(dots.nth(0)).toHaveAttribute("aria-current", "true");
  await expect(dots.nth(1)).not.toHaveCSS("background-color", "rgba(0, 0, 0, 0)");

  // Next → the busiest familiar (Sage) with its weekly total.
  await page.getByRole("button", { name: "Next familiar chart" }).click();
  await expect(page.locator(".bd-carousel-name")).toContainText("Sage");
  await expect(dots.nth(1)).toHaveAttribute("aria-current", "true");
  // One chart is drawn at a time: the slide in view, described for assistive technology.
  await expect(page.locator(".bd-carousel").getByRole("img", { name: /^Sessions per day for Sage, / })).toBeVisible();
  await expect(page.locator(".bd-carousel .recharts-area-curve")).toHaveCount(1);

  // Dots jump directly.
  await page.getByRole("button", { name: "Show Nova" }).click();
  await expect(page.locator(".bd-carousel-name")).toContainText("Nova");

  // Prev wraps from slide 0 to the last slide.
  await page.getByRole("button", { name: "Show all familiars" }).click();
  await page.getByRole("button", { name: "Previous familiar chart" }).click();
  await expect(dots.nth(4)).toHaveAttribute("aria-current", "true");
});

test("selecting a familiar in the roster toggles aria-pressed and jumps the carousel", async ({ page }) => {
  await gotoDashboard(page);

  const sage = page.locator(".bd-fam-item", { hasText: "Sage" });
  await expect(sage).toHaveAttribute("aria-pressed", "false");

  await sage.click();
  await expect(sage).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".bd-carousel-name")).toContainText("Sage");

  // Clicking again deselects; the carousel stays where the user left it.
  await sage.click();
  await expect(sage).toHaveAttribute("aria-pressed", "false");

  // The roster is also a collapsible.
  const toggle = page.locator(".bd-fam-toggle");
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(page.locator(".bd-fam-item")).toHaveCount(0);
});

test("performance matrix renders a row per familiar and links to growth", async ({ page }) => {
  await gotoDashboard(page);

  const matrix = page.locator(".bd-matrix");
  await expect(matrix.locator(".bd-matrix-name")).toHaveText(["Sage", "Nova", "Kitty", "Echo"]);
  // No self-reports mocked → honest empty-state tooltips at level 0.
  await expect(matrix.locator(".bd-matrix-cell[title$='no reports yet']")).toHaveCount(16);
  await expect(matrix.locator("a[href='/dashboard/familiars/growth']")).toBeVisible();
});

test("github rail consumes complete activity and rolls up per repo", async ({ page }) => {
  await gotoDashboard(page);

  const gh = page.locator(".bd-github");
  // One repo group, rows capped at 4 of the 10 PRs.
  await expect(gh.locator(".bd-github-repo")).toHaveText(["o/r"]);
  await expect(gh.locator(".bd-github-row")).toHaveCount(4);
  // A complete response can render an exact total.
  await expect(gh.locator(".bd-github-foot")).toContainText("10 open items");
  await expect(gh.locator(".bd-github-foot")).toContainText("ci —");
});

test("activity feed merges sources with machine-readable times; footer ranks collaborators", async ({ page }) => {
  await gotoDashboard(page);

  const feed = page.locator(".bd-feed");
  await expect(feed.locator(".bd-feed-row").first()).toBeVisible();
  await expect(feed.locator("time.bd-feed-time").first()).toHaveAttribute("dateTime", /\d{4}-\d{2}-\d{2}T/);

  // All four familiars fit under the cap of 7; busiest first.
  const foot = page.locator(".bd-footer");
  await expect(foot.locator("a[href^='/dashboard/familiars/']")).toHaveCount(4);
  await expect(foot.locator("a[href^='/dashboard/familiars/']").first()).toHaveAttribute("href", "/dashboard/familiars/sage/profile");
  await expect(foot.locator(".bd-footer-stamp")).toContainText("COVEN CAVE");
});


test("unavailable attention sources never claim all clear and recover on the next poll", async ({ page }, testInfo) => {
  await page.clock.install();
  await gotoDashboard(page, { inboxStatus: 503, boardStatus: 503 });
  const board = page.locator(".bd-board");
  await expect(board.getByRole("status")).toContainText("Attention updates unavailable");
  await expect(board.getByText("all clear", { exact: true })).toHaveCount(0);
  await expect(board.getByRole("link", { name: "Tasks", exact: true })).toHaveAttribute("href", "/?mode=board");
  await expect(board.getByRole("link", { name: "Routines", exact: true })).toHaveAttribute("href", "/?mode=inbox");
  for (const width of [1280, 600]) {
    await page.setViewportSize({ width, height: 850 });
    for (const [theme, mode] of [["coven", "dark"], ["coven", "light"], ["claymorphism", "dark"]]) {
      await page.evaluate(({ theme, mode }) => {
        document.documentElement.dataset.theme = theme;
        document.documentElement.dataset.mode = mode;
      }, { theme, mode });
      await board.screenshot({ path: testInfo.outputPath(`attention-unavailable-${width}-${theme}-${mode}.png`), animations: "disabled" });
    }
  }
  await board.getByRole("link", { name: "Tasks", exact: true }).focus();
  await expect(board.getByRole("link", { name: "Tasks", exact: true })).toBeFocused();
  await expect(board.getByRole("link", { name: "Tasks", exact: true })).toHaveCSS("text-decoration-line", "underline");
  await page.route("**/api/board", route => route.fulfill({ json: { cards: [] } }));
  await page.route("**/api/inbox**", route => route.fulfill({ json: { items: [] } }));
  await page.clock.fastForward(30_000);
  await expect(board.getByText("all clear", { exact: true })).toBeVisible();
  await expect(board.getByRole("status")).toHaveCount(0);
});

test.describe("dashboard at phone width", () => {
  // Sets its own phone viewport, so it runs once, on the desktop project.
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test("reads as one column with no sideways scrolling and touch-size controls (#6777)", async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== "desktop", "sets its own phone viewport");
    await gotoDashboard(page, {
      cards: [
        card("c1", "Review the chart palette on every theme", "review", "sage"),
        card("c2", "Move calendar styles out of the root sheet", "running", "nova"),
        card("c3", "Ship the release notes", "done", "sage", 1),
      ],
    });
    const viewport = page.viewportSize()!;

    // Nothing scrolls sideways: not the page, and not the dashboard's own scroller.
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    expect(await page.locator(".bento-dash").evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);

    // Every cell is inside the viewport, and the panels follow one another
    // down the page in the desktop reading order.
    const cells = await page.locator(".bd-cell").evaluateAll((els) => els.map((el) => {
      const box = el.getBoundingClientRect();
      return { name: el.className, left: box.left, right: box.right };
    }));
    expect(cells.length).toBeGreaterThanOrEqual(12);
    for (const cell of cells) {
      expect(cell.left, `${cell.name} starts on screen`).toBeGreaterThanOrEqual(0);
      expect(cell.right, `${cell.name} ends on screen`).toBeLessThanOrEqual(viewport.width);
    }
    const order = [".bd-stats", ".bd-human", ".bd-feed", ".bd-heat", ".bd-board", ".bd-fam", ".bd-carousel", ".bd-matrix", ".bd-github", ".bd-footer"];
    const tops = await Promise.all(order.map((selector) => page.locator(selector).evaluate((el) => el.getBoundingClientRect().top)));
    expect(tops, "panels stack in reading order").toEqual([...tops].sort((a, b) => a - b));
    expect(new Set(tops).size, "no two panels share a row").toBe(order.length);

    // A familiar's name has room beside its mark.
    const name = page.locator(".bd-fam-name").first();
    expect(await name.evaluate((el) => el.scrollWidth - el.clientWidth), "the first familiar's name is shown in full").toBeLessThanOrEqual(0);

    // Links and controls take the 44px touch target.
    const tall = {
      "the back link": page.locator(".dr-back"),
      "a feed row": page.locator(".bd-feed-row").first(),
      "a GitHub row": page.locator(".bd-github-row").first(),
      "the matrix link": page.locator(".bd-matrix > .bd-label"),
    };
    for (const [label, control] of Object.entries(tall)) {
      await control.scrollIntoViewIfNeeded();
      expect((await control.boundingBox())!.height, `${label} is tall enough to tap`).toBeGreaterThanOrEqual(44);
    }
    const square = {
      "the next-chart button": page.getByRole("button", { name: "Next familiar chart" }),
      "a carousel dot": page.locator(".bd-carousel-dots button").nth(1),
      "a collaborator link": page.locator(".bd-footer-avatars a").first(),
    };
    for (const [label, control] of Object.entries(square)) {
      await control.scrollIntoViewIfNeeded();
      const box = (await control.boundingBox())!;
      expect(box.height, `${label} is tall enough to tap`).toBeGreaterThanOrEqual(44);
      expect(box.width, `${label} is wide enough to tap`).toBeGreaterThanOrEqual(44);
    }

    // The dots still page the chart.
    const dot = page.locator(".bd-carousel-dots button").nth(1);
    await dot.tap();
    await expect(dot).toHaveAttribute("aria-current", "true");
  });
});
