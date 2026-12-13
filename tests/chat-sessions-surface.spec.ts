import { expect, test, type Page } from "@playwright/test";

/**
 * The Sessions list (cave-n3jg2, "Chat Session - Prototype.dc.html").
 *
 * The list's model has unit tests (chat-session-status / -activity / -sort) and
 * its wiring has source-text pins, but nothing asserted that the surface
 * behaves. These do. Behavioural only — cave-oqawv spent a night repairing five
 * stale source pins, not one of which had ever caught a real defect.
 */

const FAMILIAR = {
  id: "nova",
  display_name: "Nova",
  role: "Orchestrator",
  status: "active",
  icon: "ph:sparkle-fill",
};

const iso = (minAgo: number) => new Date(Date.now() - minAgo * 60_000).toISOString();

type Seed = {
  id: string;
  title: string;
  status: string;
  ago: number;
  born: number;
  branch?: string;
  projectRoot?: string;
  diff?: { additions: number; deletions: number };
};

/** Chosen so every band and every chip has a known population:
 *  running x1 (Active now), completed x2 (today + older), failed x1 (yesterday). */
const SEEDS: Seed[] = [
  { id: "s-run", title: "Prune the merged worktrees", status: "running", ago: 0, born: 40, branch: "main", diff: { additions: 53, deletions: 6 } },
  { id: "s-done-today", title: "Worktree and branch cleanup", status: "completed", ago: 45, born: 170, branch: "main", diff: { additions: 102, deletions: 0 } },
  { id: "s-fail", title: "Diagnose the failed CI workflow", status: "failed", ago: 1_500, born: 1_560, branch: "fix/ci" },
  { id: "s-done-old", title: "Optimize the image pipeline", status: "completed", ago: 13_000, born: 13_100, branch: "perf/images", projectRoot: "/other" },
];

const sessions = SEEDS.map((s) => ({
  id: s.id,
  project_root: s.projectRoot ?? "/repo",
  harness: "copilot",
  model: "github/gpt-5",
  title: s.title,
  status: s.status,
  exit_code: null,
  archived_at: null,
  created_at: iso(s.born),
  updated_at: iso(s.ago),
  familiarId: FAMILIAR.id,
  workBranch: s.branch ?? null,
  diff: s.diff ?? null,
  hasLocalConversation: true,
}));

const IN_FLIGHT_REUSE_TEST = "reuses the in-flight transcript request";
const rows = (page: Page) => page.locator(".chat-session-card");
const chip = (page: Page, name: string) =>
  page.locator(".chat-status-chip").filter({ hasText: new RegExp(`^${name}`) }).first();
const bands = (page: Page) => page.locator(".chat-activity-header__label");

async function openSessionsList(page: Page, seededSessions = sessions) {
  await page.addInitScript(() => {
    window.localStorage.setItem("cave:onboarding:dismissed", "1");
    window.localStorage.setItem("cave:first-use:suppressed", "1");
    window.localStorage.setItem("cave:active-familiar", "nova");
    // This list fixture explicitly browses all projects using the shared scope.
    window.localStorage.setItem("cave:workspace:project-scope:v1", "null");
    window.localStorage.setItem("cave:chat:project-selected", JSON.stringify("root:/other"));
  });
  // A milestone toast can land over the toolbar; these cases are about the list.
  await page.route("**/api/milestones**", (r) => r.fulfill({ json: { ok: true, awarded: [], keys: [] } }));
  await page.route("**/api/familiars**", (r) => r.fulfill({ json: { ok: true, familiars: [FAMILIAR] } }));
  await page.route("**/api/sessions/list**", (r) => r.fulfill({ json: { ok: true, sessions: seededSessions } }));
  await page.goto("/?mode=chat");
  await expect(page.locator(".chat-surface")).toBeVisible({ timeout: 30_000 });
  // The surface lands on the new-chat launcher. The Group button is a toggle,
  // and leaving Group makes the router hand back the list.
  const group = page.locator(".chat-surface .chat-scope-group-btn:visible");
  await group.click();
  await expect(group).toHaveAttribute("aria-pressed", "true");
  await group.click();
  await expect(rows(page).first()).toBeVisible({ timeout: 30_000 });
}

test("session search keeps focus when clearing and restores filtered rows @canonical-search", async ({ page }) => {
  await openSessionsList(page);
  const search = page.getByRole("searchbox", { name: "Filter sessions" });
  const clear = page.getByRole("button", { name: "Clear chat search" });
  await page.keyboard.press("/");
  await expect(search).toBeFocused();
  await search.fill("image");
  await expect(rows(page)).toHaveCount(1);
  await clear.click();
  await expect(search).toBeFocused();
  await expect(rows(page)).toHaveCount(SEEDS.length);
  await search.fill("failed");
  await search.press("Escape");
  await expect(search).toHaveValue("");
  await expect(search).toBeFocused();
  await expect(clear).toHaveCount(0);
});

test.describe("sessions list", () => {
  test.beforeEach(async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== "desktop", "the list's card layout is desktop-only (min-width: 768px)");
    // The in-flight reuse test counts every transcript request from its one
    // page load, so it installs its counter first and opens the list itself.
    if (testInfo.title.includes(IN_FLIGHT_REUSE_TEST)) return;
    await openSessionsList(page);
  });

  test("list selection keeps checked state and rail buttons open a single thread", async ({ page }) => {
    await page.getByRole("button", { name: "Select multiple chats", exact: true }).click();
    const first = rows(page).first();
    await first.press("Space");
    await expect(first).toBeChecked();
    await expect(first).toHaveAttribute("data-selected", "true");
    await page.getByRole("button", { name: "Exit select mode", exact: true }).click();
    const expand = page.getByRole("button", { name: "Expand chat list", exact: true });
    if (await expand.isVisible()) await expand.click();
    const rail = page.locator(".workspace-sidebar:visible").first();
    await expect(rail.getByRole("button", { name: "Select", exact: true })).toHaveCount(0);
    await expect(rail.getByRole("checkbox")).toHaveCount(0);
    const openThread = rail.locator(".cnav__thread-main").first();
    await openThread.focus();
    await openThread.press("Enter");
    await expect(openThread).toHaveAttribute("aria-current", "page");
  });

  test("the list's title is the page's one h1, and an open thread hands it back to the shell (#6781)", async ({ page }) => {
    const h1 = page.getByRole("heading", { level: 1 });
    await expect(h1).toHaveCount(1);
    await expect(h1).toHaveText("Chats");
    await expect(h1).toBeVisible();
    await rows(page).first().click();
    await expect(page).toHaveURL(/#chat-s-run$/);
    await expect(page.locator(".chat-sessions-title")).toHaveCount(0);
    await expect(h1).toHaveCount(1);
    await expect(h1).toHaveText("Chat");
  });

  test("status chips filter the list and count what the search found", async ({ page }) => {
    // An active chat may have persisted its project for router continuity. The
    // Sessions view starts from familiar scope instead of reviving that filter.
    await expect(rows(page)).toHaveCount(SEEDS.length);

    // Each chip carries its own count, so "what failed?" is legible before you
    // press anything.
    await expect(chip(page, "All")).toContainText(String(SEEDS.length));
    await expect(chip(page, "Running")).toContainText("1");
    await expect(chip(page, "Completed")).toContainText("2");
    await expect(chip(page, "Failed")).toContainText("1");

    await chip(page, "Failed").click();
    await expect(chip(page, "Failed")).toHaveAttribute("aria-pressed", "true");
    await expect(rows(page)).toHaveCount(1);
    await expect(rows(page).first()).toContainText("Diagnose the failed CI workflow");

    // The counts are drawn from the SEARCHED set, not the filtered one — so
    // pressing one chip must not renumber the others. Without this the numbers
    // would collapse to "1 and zeroes" the moment you filtered.
    await expect(chip(page, "Completed")).toContainText("2");
    await expect(chip(page, "All")).toContainText(String(SEEDS.length));

    await chip(page, "All").click();
    await expect(rows(page)).toHaveCount(SEEDS.length);
  });

  test("grouping labels remain readable across desktop widths and text scales", async ({ page }, testInfo) => {
    const grouping = page.getByRole("group", { name: "Group sessions by" });
    for (const width of [1280, 900]) {
      await page.setViewportSize({ width, height: 850 });
      for (const [theme, mode] of [["coven", "dark"], ["coven", "light"], ["claymorphism", "dark"]]) {
        for (const scale of [100, 125]) {
          await page.evaluate(({ theme, mode, scale }) => {
            const root = document.documentElement;
            root.dataset.theme = theme;
            root.dataset.mode = mode;
            root.dataset.screenScale = String(scale);
          }, { theme, mode, scale });
          await expect(page.locator("html")).toHaveCSS("font-size", scale === 125 ? "20px" : "16px");
          await expect.poll(() => grouping.locator("button > span").evaluateAll((labels) =>
            labels.filter((label) => label.scrollWidth > label.clientWidth).map((label) => label.textContent),
          ), { message: `Full grouping labels at ${width}px / ${theme} ${mode} / ${scale}%` }).toEqual([]);
          for (const label of ["Flat", "Project", "Date"]) {
            await expect(grouping.getByRole("button", { name: label, exact: true })).toBeInViewport({ ratio: 1 });
          }
          const project = grouping.getByRole("button", { name: "Project", exact: true });
          await project.focus();
          await expect(project).toBeFocused();
          await page.screenshot({ path: testInfo.outputPath(`grouping-${width}-${theme}-${mode}-${scale}.png`) });
        }
      }
    }
  });

  test("the reference toolbar keeps search, status, and sort on one compact line", async ({ page }) => {
    const search = page.getByPlaceholder("Filter sessions…");
    const all = chip(page, "All");
    const sort = page.locator(".chat-sessions-sort");
    const [searchBox, allBox, sortBox] = await Promise.all([
      search.boundingBox(),
      all.boundingBox(),
      sort.boundingBox(),
    ]);

    expect(searchBox).not.toBeNull();
    expect(allBox).not.toBeNull();
    expect(sortBox).not.toBeNull();
    expect(searchBox!.width).toBeLessThanOrEqual(260);
    expect(Math.abs(searchBox!.y - allBox!.y)).toBeLessThanOrEqual(4);
    expect(Math.abs(searchBox!.y - sortBox!.y)).toBeLessThanOrEqual(4);
    const viewOptions = page.getByRole("button", { name: "Session view options" });
    await expect(viewOptions).toBeVisible();
    await viewOptions.click();
    await expect(page.getByRole("menuitemradio", { name: /^Tasks \(\d+\)$/ })).toBeVisible();
    await expect(page.getByRole("menuitemradio", { name: /^GitHub \(\d+\)$/ })).toBeVisible();
  });

  test("clear filters appears for any applied filter and restores familiar scope", async ({ page }) => {
    const clearFilters = page.getByRole("button", { name: "Clear filters" });
    await expect(clearFilters).toHaveCount(0);

    await chip(page, "Failed").click();
    await expect(clearFilters).toBeVisible();
    await clearFilters.click();
    await expect(rows(page)).toHaveCount(SEEDS.length);
    await expect(chip(page, "All")).toHaveAttribute("aria-pressed", "true");

    const search = page.getByPlaceholder("Filter sessions…");
    await search.fill("no matching session");
    await expect(clearFilters).toHaveCount(1);
    await clearFilters.click();

    await search.fill("image");
    await expect(clearFilters).toBeVisible();
    await clearFilters.click();
    await expect(search).toHaveValue("");
    await expect(rows(page)).toHaveCount(SEEDS.length);

    const viewOptions = page.getByRole("button", { name: "Session view options" });
    await viewOptions.click();
    await page.getByRole("menuitemcheckbox", { name: "Show archived sessions" }).click();
    await expect(clearFilters).toBeVisible();
    await clearFilters.click();
    await viewOptions.click();
    await expect(page.getByRole("menuitemcheckbox", { name: "Show archived sessions" })).toHaveAttribute("aria-checked", "false");
  });

  test("running work floats into Active now regardless of when it started", async ({ page }) => {
    const labels = await bands(page).allTextContents();
    expect(labels.map((l) => l.trim().toLowerCase())).toContain("active now");

    // The running session is the first row: its band leads the list, which is
    // the whole point — live work is always in the same place.
    await expect(rows(page).first()).toContainText("Prune the merged worktrees");

    // Its own band header reports how many rows sit under it.
    const activeHeader = page.locator('.chat-activity-header[data-bucket="active"]');
    await expect(activeHeader).toBeVisible();
    await expect(activeHeader.locator(".chat-activity-header__count")).toHaveText("1");
  });

  test("a row reports its own branch, a labelled state, and how long it has been open", async ({ page }) => {
    const running = rows(page).first();

    // The status is a LABEL, not just a tint — colour is never the only channel.
    await expect(running.locator(".ui-session-pill")).toContainText(/running/i);
    await expect(running.locator(".ui-session-pill")).toHaveAttribute("data-state", "running");

    // The session's OWN working branch, never the checkout's current one.
    await expect(running.locator(".chat-session-branch")).toContainText("main");

    // Elapsed time, and the working-tree delta the session produced.
    await expect(running.locator(".chat-session-stat").first()).toHaveText(/open \d/);
    await expect(running.locator('.chat-session-stat[data-kind="adds"]')).toContainText("53");

    // A failed run wears a danger spine as well as its pill, so the state
    // survives a colour-blind read as a shape.
    const failed = rows(page).filter({ hasText: "Diagnose the failed CI workflow" }).first();
    await expect(failed).toHaveAttribute("data-status", "failed");
  });

  test(`opening a hover-prefetched chat ${IN_FLIGHT_REUSE_TEST}`, async ({ page }) => {
    let requestCount = 0;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route((url) => url.pathname === "/api/chat/conversation/s-run", async (route) => {
      requestCount += 1;
      await gate;
      await route.fulfill({
        json: {
          ok: true,
          conversation: {
            sessionId: "s-run",
            familiarId: FAMILIAR.id,
            harness: "copilot",
            title: "Prune the merged worktrees",
            createdAt: iso(40),
            updatedAt: iso(0),
            activeLeafId: "turn-1",
            turns: [{
              id: "turn-1",
              parentId: null,
              role: "assistant",
              text: "Ready.",
              createdAt: iso(0),
            }],
          },
          context: null,
        },
      });
    });

    // Open the list only now, with the counter in place: the rail warms its
    // top rows' transcripts while idle (#5699), so the first request for this
    // chat can come from that warmup or from the hover. Either way it must be
    // the only one, and opening the chat must reuse it.
    await openSessionsList(page);
    const running = rows(page).first();
    await running.hover();
    await expect.poll(() => requestCount).toBe(1);
    await running.click();
    await page.waitForTimeout(150);
    expect(requestCount).toBe(1);
    release();
    await expect(page).toHaveURL(/#chat-s-run$/);
    await expect(page.getByText("Ready.", { exact: true })).toBeVisible();
    expect(requestCount).toBe(1);
  });

  test("a project group is one card that collapses from its header and stays collapsed (#6902)", async ({ page }) => {
    await page.getByRole("button", { name: "Project", exact: true }).click();
    const main = page.locator(".chat-surface");
    const repoHeader = main.locator(".chat-list-group-toggle").filter({ hasText: /^repo/ });
    const repoGroup = main.locator(".chat-list-project-group").filter({
      has: page.locator(".chat-list-group-toggle", { hasText: /^repo/ }),
    });
    await expect(repoHeader).toHaveAttribute("aria-expanded", "true");
    await expect(repoGroup.locator(".chat-session-card")).toHaveCount(3);
    // One card per group, and each chat a block of its own on it.
    const groupBg = await repoGroup.evaluate((el) => getComputedStyle(el).backgroundColor);
    const rowBg = await repoGroup.locator(".chat-session-card").first().evaluate((el) => getComputedStyle(el).backgroundColor);
    expect(groupBg).not.toBe("rgba(0, 0, 0, 0)");
    expect(rowBg).not.toBe(groupBg);

    await repoHeader.click();
    await expect(repoHeader).toHaveAttribute("aria-expanded", "false");
    await expect(repoGroup.locator(".chat-session-card")).toHaveCount(0);
    await expect(repoHeader).toContainText("3");
    await expect(rows(page)).toHaveCount(SEEDS.length - 3);

    await page.reload();
    await expect(page.locator(".chat-surface")).toBeVisible({ timeout: 30_000 });
    const group = page.locator(".chat-surface .chat-scope-group-btn:visible");
    await group.click();
    await group.click();
    const header = page.locator(".chat-surface .chat-list-group-toggle").filter({ hasText: /^repo/ });
    await expect(header).toHaveAttribute("aria-expanded", "false");
    await header.focus();
    await page.keyboard.press("Enter");
    await expect(header).toHaveAttribute("aria-expanded", "true");
    await expect(rows(page)).toHaveCount(SEEDS.length);
  });

  test("the Chats rail folds a project under every section it appears in (#6902)", async ({ page }) => {
    const expand = page.getByRole("button", { name: "Expand chat list", exact: true });
    if (await expand.isVisible()) await expand.click();
    const rail = page.locator(".workspace-sidebar:visible").first();
    const repoToggles = () => rail.locator(".cnav__project-toggle").filter({
      has: page.locator(".cnav__project-name", { hasText: /^repo$/ }),
    });
    await expect(repoToggles().first()).toBeVisible();
    const before = await rail.locator(".cnav__thread").count();
    expect(before).toBeGreaterThan(0);
    // Each chat sits on its group's card as a block of its own.
    const card = rail.locator(".cnav__project-group").first();
    const cardBg = await card.evaluate((el) => getComputedStyle(el).backgroundColor);
    const threadBg = await card.locator(".cnav__thread").first().evaluate((el) => getComputedStyle(el).backgroundColor);
    expect(threadBg).not.toBe(cardBg);

    await repoToggles().first().focus();
    await page.keyboard.press("Space");
    for (const toggle of await repoToggles().all()) {
      await expect(toggle).toHaveAttribute("aria-expanded", "false");
    }
    await expect(rail.locator(".cnav__project-group[data-collapsed='true'] .cnav__thread")).toHaveCount(0);
    await expect(rail.locator(".cnav__thread")).not.toHaveCount(before);

    await page.reload();
    await expect(page.locator(".chat-surface")).toBeVisible({ timeout: 30_000 });
    if (await expand.isVisible()) await expand.click();
    await expect(repoToggles().first()).toHaveAttribute("aria-expanded", "false");
    await repoToggles().first().click();
    await expect(rail.locator(".cnav__thread")).toHaveCount(before);
  });

  test("the list never presents an order it has not named", async ({ page }) => {
    // Default: recency, which is the order that earns activity bands.
    await expect(page.locator(".chat-sessions-sort")).toContainText("Recent activity");
    await expect(bands(page).first()).toHaveText(/active now/i);

    await page.locator(".chat-sessions-sort").click();
    await page.getByRole("menuitemradio", { name: "Oldest" }).click();

    await expect(page.locator(".chat-sessions-sort")).toContainText("Oldest");
    // A flat order drops the bands for a single named heading, so the reading
    // order and the header always agree.
    await expect(bands(page).first()).toHaveText(/oldest first/i);
    await expect(rows(page).first()).toContainText("Optimize the image pipeline");
  });
});


test.describe("sessions list at phone width", () => {
  // Sets its own phone viewport, so it runs once, on the desktop project.
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  test.beforeEach(async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== "desktop", "sets its own phone viewport");
    // Toasts land over the top of a phone screen. Keep them out so a tap
    // reaches the toolbar rather than a notice that happened to arrive.
    await page.route("**/api/inbox**", (route) => route.fulfill({ json: { ok: true, items: [] } }));
    await page.route("**/api/milestones**", (route) => route.fulfill({ json: { ok: true, awarded: [], keys: [] } }));
    await openSessionsList(page);
  });

  test("every toolbar control is on screen and large enough to tap (#6776)", async ({ page }) => {
    const toolbar = page.locator(".chat-sessions-toolbar");
    const controls = {
      "the filter field": toolbar.getByRole("searchbox", { name: "Filter sessions" }),
      "global search": toolbar.getByRole("button", { name: "Search all chats globally" }),
      "view options": toolbar.getByRole("button", { name: "Session view options" }),
      "Select": toolbar.getByRole("button", { name: "Select multiple chats" }),
      "Sort": toolbar.locator(".chat-sessions-sort"),
      "the All filter": chip(page, "All"),
    };
    const viewport = page.viewportSize()!;
    for (const [name, control] of Object.entries(controls)) {
      await expect(control, name).toBeVisible();
      const box = (await control.boundingBox())!;
      expect(box.x, `${name} starts on screen`).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width, `${name} ends on screen`).toBeLessThanOrEqual(viewport.width);
      expect(box.height, `${name} is tall enough to tap`).toBeGreaterThanOrEqual(44);
    }
    // The bar wraps instead of running past the edge.
    expect(await toolbar.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
    // The filter field has room for its placeholder.
    expect((await controls["the filter field"].boundingBox())!.width).toBeGreaterThanOrEqual(200);

    // Grouping toggles sit above the bar and take the same touch height.
    for (const label of ["Flat", "Project", "Date"]) {
      const toggle = page.locator(".chat-list-group-tabs").getByRole("button", { name: label, exact: true });
      expect((await toggle.boundingBox())!.height, `${label} is tall enough to tap`).toBeGreaterThanOrEqual(44);
    }

    // The header row above the list: the familiar and project filter, and Group.
    const header = {
      "the chat filter": page.locator(".chat-browse-filter__inline .chat-browse-filter__trigger"),
      "Group chat": page.locator(".chat-scope-group-btn").locator("visible=true").first(),
    };
    for (const [name, control] of Object.entries(header)) {
      await expect(control, name).toBeVisible();
      const box = (await control.boundingBox())!;
      expect(box.height, `${name} is tall enough to tap`).toBeGreaterThanOrEqual(44);
      expect(box.x + box.width, `${name} ends on screen`).toBeLessThanOrEqual(viewport.width);
    }
    expect((await header["Group chat"].boundingBox())!.width, "Group chat is wide enough to tap").toBeGreaterThanOrEqual(44);

    // Sort is reachable: a tap opens its menu.
    await controls.Sort.tap();
    await expect(page.getByRole("menu", { name: "Sort sessions" })).toBeVisible();
  });

  test("the list's title is the page's one h1 on a phone (#6781)", async ({ page }) => {
    const h1 = page.getByRole("heading", { level: 1 });
    await expect(h1).toHaveCount(1);
    await expect(h1).toHaveText("Chats");
  });

  test("status filters stay on one row that scrolls sideways", async ({ page }) => {
    const status = page.locator(".chat-sessions-status");
    const chips = status.locator(".chat-status-chip");
    const tops = await chips.evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().top)));
    expect(new Set(tops).size, "all chips share one row").toBe(1);
    const last = chips.last();
    await last.scrollIntoViewIfNeeded();
    const box = (await last.boundingBox())!;
    expect(box.x + box.width).toBeLessThanOrEqual(page.viewportSize()!.width);
    await chip(page, "Completed").tap();
    await expect(rows(page)).toHaveCount(2);
  });
});

test("200 sessions skip off-screen rendering while retaining focus, search and grouping", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "desktop Sessions acceptance");
  const largeList = Array.from({ length: 200 }, (_, index) => ({
    ...sessions[1],
    id: `large-${index}`,
    title: `Session ${String(index + 1).padStart(3, "0")}`,
    project_root: index % 2 ? "/other" : "/repo",
    updated_at: iso(index + 1),
  }));
  // The synthetic history crosses the hundred-session milestone. Keep its
  // toast from covering the list controls this test exercises.
  await page.route("**/api/milestones", (route) => route.fulfill({
    json: { ok: true, awarded: ["summon:first", "sessions:100"] },
  }));
  await openSessionsList(page, largeList);
  await expect(rows(page)).toHaveCount(200);

  // checkVisibility observes actual browser skipping through the containing
  // row; a CSS declaration alone cannot prove the optimisation is effective.
  const skippedRows = () => rows(page).evaluateAll((elements) =>
    elements.filter((element) => !element.checkVisibility({ contentVisibilityAuto: true })).length,
  );
  await expect.poll(skippedRows).toBeGreaterThan(100);
  await testInfo.attach("render-skipping", {
    body: JSON.stringify({ totalRows: 200, skippedRows: await skippedRows() }),
    contentType: "application/json",
  });
  const last = rows(page).filter({ hasText: "Session 200" });
  await last.focus();
  await expect(last).toBeFocused();
  await expect(last).toBeInViewport();
  await expect.poll(() => last.evaluate((element) =>
    element.checkVisibility({ contentVisibilityAuto: true }),
  )).toBe(true);

  // Containment must not trap the portaled row menu or its keyboard focus.
  const menuTrigger = last.getByRole("button", { name: "Archive controls for chat Session 200" });
  await menuTrigger.click();
  const keep = page.getByRole("menuitemcheckbox", { name: "Keep chat" });
  await expect(keep).toBeVisible();
  await expect(keep).toBeInViewport();
  await page.keyboard.press("Escape");
  await expect(menuTrigger).toBeFocused();

  const handle = last.getByRole("button", { name: "Reorder chat Session 200" });
  await handle.focus();
  await page.keyboard.press("Space");
  await expect(last.locator("..")).toHaveAttribute("data-dragging", "true");
  await expect(last.locator("..")).toHaveCSS("content-visibility", "visible");
  await page.keyboard.press("Escape");
  await expect(last.locator("..")).not.toHaveAttribute("data-dragging", "true");
  await expect(rows(page)).toHaveCount(200);

  const search = page.getByPlaceholder("Filter sessions…");
  await search.fill("Session 200");
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page)).toContainText("Session 200");
  await search.clear();
  await expect(rows(page)).toHaveCount(200);
  const grouping = page.getByRole("group", { name: "Group sessions by" });
  await grouping.getByRole("button", { name: "Project", exact: true }).click();
  await expect(grouping.getByRole("button", { name: "Project", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".chat-list-group-header")).toHaveCount(2);
  for (const name of ["repo", "other"]) {
    const group = page.locator(".chat-list-group-header").filter({ hasText: name });
    await expect(group.locator("span").nth(1)).toHaveText("100");
    await expect(group.locator("..").locator(".chat-session-card")).toHaveCount(100);
  }
  await grouping.getByRole("button", { name: "Date", exact: true }).click();
  await expect(grouping.getByRole("button", { name: "Date", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".chat-list-group-header")).toHaveCount(0);
  await expect(page.locator(".chat-list-date-header").first()).toBeVisible();
  await expect(rows(page)).toHaveCount(200);
  await grouping.getByRole("button", { name: "Flat", exact: true }).click();
  await expect(grouping.getByRole("button", { name: "Flat", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".chat-list-date-header")).toHaveCount(0);
  await expect(page.locator(".chat-list-group-header")).toHaveCount(0);
  await expect(bands(page).first()).toBeVisible();
  await expect(rows(page)).toHaveCount(200);
  await expect.poll(skippedRows).toBeGreaterThan(100);
  await page.screenshot({ path: testInfo.outputPath("sessions-200.png") });
});
