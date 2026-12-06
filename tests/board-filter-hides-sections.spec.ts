import { expect, test } from "@playwright/test";
import { installCompletedFirstUse } from "./fixtures/first-use";

// #6561: a status excluded in the Tasks Filter menu is not drawn at all. Its
// Kanban column leaves the board instead of staying as an empty column, and
// Select all brings it back. A status that is merely empty keeps its column.
//
// Daemon-less (COVEN_CAVE_E2E=1): every API is a scoped page.route mock.

const ISO = "2026-11-22T12:00:00Z";
const card = (id: string, title: string, status: string, lifecycle = "queued", cwd: string | null = null) => ({
  id, title, notes: "", status, priority: "medium", familiarId: null, sessionId: null, cwd, projectId: null,
  links: [], github: [], labels: [], createdAt: ISO, updatedAt: ISO, lifecycle, lifecycleAt: ISO,
  retryCount: 0, maxRetries: 3, steps: [],
});

test.beforeEach(async ({ page }) => {
  const familiar = { id: "sage", display_name: "Sage", status: "active", harness: "codex" };
  await installCompletedFirstUse(page, {
    project: { id: "alpha", name: "Alpha", root: "/workspace/alpha" },
    familiarIds: [familiar.id], actingFamiliarId: familiar.id,
  });
  await page.route("**/api/familiars**", (route) => route.fulfill({ json: { ok: true, familiars: [familiar] } }));
  await page.route("**/api/sessions/list**", (route) => route.fulfill({ json: { ok: true, sessions: [] } }));
  await page.route("**/api/escalations**", (route) => route.fulfill({ json: { ok: true, count: 0 } }));
  await page.route("**/api/board", (route) => route.fulfill({ json: { ok: true, cards: [
    card("b1", "Draft the plan", "backlog"),
    card("i1", "Pick this up", "inbox"),
    card("d1", "Shipped already", "done", "completed"),
    // A folder but no project: it belongs in the "No project" lane, and the
    // filter must call it that too, or unchecking the lane leaves it drawn.
    card("f1", "Loose folder task", "inbox", "queued", "/Users/demo/loose-folder"),
  ] } }));
  await page.addInitScript(() => {
    window.localStorage.setItem("cave:onboarding:dismissed", "1");
    window.localStorage.setItem("cave:first-use:suppressed", "1");
    window.localStorage.setItem("cave:workspace:familiar-filter:v1", "[]");
  });
});

test("Excluding a status in Filter removes its Kanban column until Select all", async ({ page }, info) => {
  await page.goto("/?mode=board", { waitUntil: "domcontentloaded" });
  await expect(page.locator(".board-kanban-card")).toHaveCount(4, { timeout: 60_000 });
  const column = (status: string) => page.locator(`[data-kanban-column="${status}"]`);
  for (const status of ["backlog", "inbox", "running", "review", "blocked", "done"]) {
    await expect(column(status)).toHaveCount(1);
  }

  const filter = page.getByRole("button", { name: /^Filter/ });
  await filter.focus();
  await filter.press("ArrowDown");
  await expect(page.getByRole("menuitemcheckbox").first()).toBeFocused();
  await page.getByRole("menuitemcheckbox", { name: "Done" }).click();
  await page.getByRole("menuitemcheckbox", { name: "Review" }).click();

  // Excluded sections are gone entirely, cards or not.
  await expect(column("done")).toHaveCount(0);
  await expect(column("review")).toHaveCount(0);
  await page.screenshot({ path: info.outputPath("board-filter.png"), animations: "disabled" });
  await expect(page.getByText("Shipped already")).toHaveCount(0);
  // Everything else stays, including statuses that just have no cards.
  for (const status of ["backlog", "inbox", "running", "blocked"]) {
    await expect(column(status)).toHaveCount(1);
  }

  await page.getByRole("menuitem", { name: "Select all" }).click();
  await expect(column("done")).toHaveCount(1);
  await expect(column("review")).toHaveCount(1);
  await expect(page.getByText("Shipped already")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(filter).toBeFocused();
});

const openBoard = async (page: import("@playwright/test").Page) => {
  await page.goto("/?mode=board", { waitUntil: "domcontentloaded" });
  await expect(page.locator(".board-kanban-card, .board-card-stack__section").first()).toBeVisible({ timeout: 60_000 });
};

test("Project grouping keeps status filters reachable and hides the No project lane", async ({ page }) => {
  await openBoard(page);
  const filter = page.getByRole("button", { name: /^Filter/ });
  await filter.click();
  await page.getByRole("menuitemcheckbox", { name: "Done" }).click();
  // Escape closes the menu and returns focus to the Filter button.
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu", { name: "Filter sections" })).toHaveCount(0);
  await expect(filter).toBeFocused();
  await page.getByRole("button", { name: "Project", exact: true }).click();

  // The hidden status is still listed, still counted, and still hidden.
  await expect(filter).toHaveAccessibleName("Filter tasks · 1 section hidden");
  await expect(page.locator('[data-kanban-column="done"]')).toHaveCount(0);
  await filter.click();
  await expect(page.getByRole("menuitemcheckbox", { name: "Done" })).toHaveAttribute("aria-checked", "false");
  // The folder-only card is filed under "No project", not its folder name.
  await expect(page.getByRole("menuitemcheckbox", { name: "loose-folder" })).toHaveCount(0);
  await expect(page.locator(".board-swimlane")).toHaveCount(1);
  await page.getByRole("menuitemcheckbox", { name: "No project" }).click();
  await expect(page.locator(".board-swimlane")).toHaveCount(0);

  // Everything hidden: say so, and offer the way back.
  await page.keyboard.press("Escape");
  await expect(page.getByText("No tasks match your filters")).toBeVisible();
  await page.getByRole("button", { name: "Show all sections" }).click();
  await expect(page.getByText("Loose folder task")).toBeVisible();
  await expect(page.getByText("Shipped already")).toBeVisible();
});

test.describe("phone width", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  test("Excluding a status removes its card-stack section and tab", async ({ page }) => {
    await openBoard(page);
    const tabs = page.getByRole("tablist", { name: "Filter by status" });
    await tabs.getByRole("tab", { name: /^Done/ }).click();
    await expect(page.getByRole("button", { name: "New Done task" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Clear done tasks" })).toBeVisible();

    await page.getByRole("button", { name: /^Filter/ }).click();
    const menu = page.getByRole("menu", { name: "Filter sections" });
    await expect(menu).toBeVisible();
    const fitsViewport = await menu.evaluate(element => {
      const bounds = element.getBoundingClientRect();
      return bounds.left >= 0 && bounds.right <= window.innerWidth && bounds.bottom <= window.innerHeight;
    });
    expect(fitsViewport).toBe(true);
    const aboveNavigation = await menu.evaluate(element => {
      const positioner = element.parentElement;
      const navigation = document.querySelector(".mobile-bottom-tabs");
      return positioner && navigation && Number(getComputedStyle(positioner).zIndex) > Number(getComputedStyle(navigation).zIndex);
    });
    expect(aboveNavigation).toBe(true);
    await page.getByRole("menuitemcheckbox", { name: "Done" }).click();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("menu", { name: "Filter sections" })).toHaveCount(0);

    await expect(tabs.getByRole("tab", { name: /^Done/ })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "New Done task" })).toHaveCount(0);
    // The Done tab was selected, so the stack falls back to All, not nothing.
    await expect(page.getByRole("button", { name: "New Backlog task" })).toBeVisible();
    await expect(page.getByText("Draft the plan")).toBeVisible();
  });
});

test("icon actions stay named and clearing Done affects only its project lane", async ({ page }) => {
  const completed = [
    { ...card("alpha-done", "Alpha shipped", "done"), projectId: "alpha" },
    { ...card("beta-done", "Beta shipped", "done"), projectId: "beta" },
  ];
  const deletes: string[] = [];
  await page.route("**/api/board", route => route.fulfill({ json: { ok: true, cards: completed.filter(item => !deletes.includes(item.id)) } }));
  await page.route("**/api/board/*", route => {
    if (route.request().method() !== "DELETE") return route.fallback();
    const id = new URL(route.request().url()).pathname.split("/").pop()!;
    deletes.push(id);
    return route.fulfill({ json: { ok: true, card: completed.find(item => item.id === id) } });
  });
  await page.goto("/?mode=board");
  const header = page.locator(".board-header");
  expect(await header.evaluate(el => el.getBoundingClientRect().height)).toBeLessThanOrEqual(50);
  const tabs = header.getByRole("tablist", { name: "Tasks tabs" });
  const search = header.locator(".board-token-search input").first();
  const tabBox = await tabs.boundingBox();
  const searchBox = await search.boundingBox();
  expect(tabBox && searchBox && tabBox.x + tabBox.width <= searchBox.x).toBeTruthy();
  for (const label of ["New task", "Filter tasks", "Select tasks"]) {
    const action = header.getByRole("button", { name: label, exact: true });
    await expect(action).toBeVisible();
    await expect(action).toHaveText("");
  }
  const newTask = header.getByRole("button", { name: "New task", exact: true });
  const fillAlpha = () => newTask.evaluate(button => {
    const context = document.createElement("canvas").getContext("2d")!;
    context.fillStyle = getComputedStyle(button).backgroundColor;
    context.fillRect(0, 0, 1, 1);
    return context.getImageData(0, 0, 1, 1).data[3];
  });
  const restingAlpha = await fillAlpha();
  expect(restingAlpha).toBeGreaterThan(0);
  expect(restingAlpha).toBeLessThan(255);
  await newTask.hover();
  await expect.poll(fillAlpha).toBeLessThan(restingAlpha);
  await expect(newTask).toHaveCSS("opacity", "1");
  await header.getByRole("button", { name: "Select tasks" }).press("Enter");
  await expect(header.getByRole("button", { name: "Stop selecting" })).toHaveAttribute("aria-pressed", "true");
  await header.getByRole("button", { name: "Stop selecting" }).press("Enter");
  await header.getByRole("button", { name: "Project", exact: true }).click();
  const lane = page.locator('[data-kanban-column="done"]').filter({ hasText: "Alpha shipped" });
  const trash = lane.getByRole("button", { name: "Clear done tasks" });
  await trash.press("Enter");
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  expect(deletes).toEqual([]);
  await trash.press("Enter");
  await page.getByRole("button", { name: "Clear done", exact: true }).click();
  await expect.poll(() => deletes).toEqual(["alpha-done"]);
  await expect(page.getByText("Beta shipped", { exact: true }).first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Undo", exact: true }).first()).toBeVisible();
});
