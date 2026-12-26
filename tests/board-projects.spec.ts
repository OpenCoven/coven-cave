import { expect, test, type Page } from "@playwright/test";
import { installCompletedFirstUse } from "./fixtures/first-use";

// Tasks are always grouped by status. The Projects picker narrows what shows,
// starts at every project, and is remembered separately for each familiar.
const ISO = "2026-11-22T12:00:00Z";
const card = (id: string, title: string, status: string, familiarId: string, projectId: string | null, extra = {}) => ({
  id, title, notes: "", status, priority: "medium", familiarId, sessionId: null, cwd: null, projectId,
  links: [], github: [], labels: [], createdAt: ISO, updatedAt: ISO, lifecycle: "queued", lifecycleAt: ISO,
  retryCount: 0, maxRetries: 3, steps: [], ...extra,
});
const familiars = ["sage", "nova"].map((id) => ({ id, display_name: id === "sage" ? "Sage" : "Nova", status: "active", harness: "codex" }));
const projects = [["alpha", "Alpha"], ["beta", "Beta"], ["gamma", "Gamma"]].map(([id, name]) => ({
  id, name, root: `/workspace/${id}`, createdAt: ISO, updatedAt: ISO,
}));

async function open(page: Page, familiar = "sage") {
  await installCompletedFirstUse(page, {
    project: { id: "alpha", name: "Alpha", root: "/workspace/alpha" },
    familiarIds: ["sage", "nova"], actingFamiliarId: "sage",
  });
  await page.route("**/api/familiars**", (route) => route.fulfill({ json: { ok: true, familiars } }));
  await page.route(/\/api\/projects(?:\?.*)?$/, (route) => route.fulfill({ json: { ok: true, projects } }));
  await page.route("**/api/sessions/list**", (route) => route.fulfill({ json: { ok: true, sessions: [] } }));
  await page.route("**/api/escalations**", (route) => route.fulfill({ json: { ok: true, count: 0 } }));
  const cards = [
    card("s1", "Sage alpha task", "backlog", "sage", "alpha", { needsHuman: true }),
    card("s2", "Sage beta task", "inbox", "sage", "beta", { startDate: "2026-11-20", endDate: "2026-11-28" }),
    card("s3", "Sage loose task", "inbox", "sage", null),
    card("n1", "Nova beta task", "backlog", "nova", "beta"),
    card("n2", "Nova gamma task", "done", "nova", "gamma", { lifecycle: "completed" }),
  ];
  await page.route("**/api/board", async (route) => {
    if (route.request().method() !== "POST") return route.fulfill({ json: { ok: true, cards } });
    const draft = route.request().postDataJSON();
    const created = { ...card(`new-${cards.length}`, draft.title, draft.status, draft.familiarId, draft.projectId) };
    cards.push(created);
    return route.fulfill({ json: { ok: true, card: created } });
  });
  await page.addInitScript((id) => {
    window.localStorage.setItem("cave:onboarding:dismissed", "1");
    window.localStorage.setItem("cave:first-use:suppressed", "1");
    window.localStorage.setItem("cave:workspace:familiar-filter:v1", JSON.stringify([id]));
  }, familiar);
  await page.goto("/?mode=board", { waitUntil: "domcontentloaded" });
}
const picker = (page: Page) => page.getByRole("button", { name: /^Projects:/ });
const task = (page: Page, title: string) => page.getByText(title, { exact: true }).first();
const saved = (page: Page) => page.evaluate(() => Object.keys(localStorage).filter((key) => key.startsWith("cave:board:projects:")).sort()
  .map((key) => [key, localStorage.getItem(key)]));

test("the project picker starts at every project and is remembered for this familiar", async ({ page }, info) => {
  await open(page);
  await expect(task(page, "Sage alpha task")).toBeVisible({ timeout: 60_000 });
  await expect(picker(page)).toHaveAccessibleName("Projects: All projects");
  expect(await saved(page)).toEqual([]);

  await picker(page).click();
  // Only projects this familiar has tasks in are offered.
  await expect(page.getByRole("menuitemcheckbox")).toHaveText([/All projects/, /Alpha/, /Beta/, /No project/]);
  await page.getByRole("menuitemcheckbox", { name: /^Alpha/ }).click();
  await expect(task(page, "Sage alpha task")).toBeVisible();
  await expect(page.getByText("Sage beta task")).toHaveCount(0);
  await page.getByRole("menuitemcheckbox", { name: /^Beta/ }).click();
  await expect(task(page, "Sage beta task")).toBeVisible();
  await expect(page.getByText("Sage loose task")).toHaveCount(0);
  await page.screenshot({ path: info.outputPath("board-projects.png"), animations: "disabled" });
  await page.keyboard.press("Escape");
  await expect(picker(page)).toHaveAccessibleName("Projects: 2 projects");
  expect(await saved(page)).toEqual([["cave:board:projects:sage", JSON.stringify(["alpha", "beta"])]]);

  await page.goto("/?mode=board", { waitUntil: "domcontentloaded" });
  await expect(picker(page)).toHaveAccessibleName("Projects: 2 projects", { timeout: 60_000 });
  await expect(page.getByText("Sage loose task")).toHaveCount(0);

  // Choosing every project again stores nothing.
  await picker(page).click();
  await page.getByRole("menuitemcheckbox", { name: /All projects/ }).click();
  await expect(task(page, "Sage loose task")).toBeVisible();
  expect(await saved(page)).toEqual([]);
});

test("another familiar's saved projects do not carry over", async ({ page }) => {
  await page.addInitScript(() => {
    if (!sessionStorage.getItem("seeded")) localStorage.setItem("cave:board:projects:sage", JSON.stringify(["alpha"]));
    sessionStorage.setItem("seeded", "1");
  });
  await open(page, "nova");
  await expect(task(page, "Nova gamma task")).toBeVisible({ timeout: 60_000 });
  await expect(picker(page)).toHaveAccessibleName("Projects: All projects");
});

test("a task waiting on a person shows its status in red, without a second label", async ({ page }) => {
  await open(page);
  const badge = page.locator('.ui-lifecycle-badge[data-needs-human="true"]').first();
  await expect(badge).toBeVisible({ timeout: 60_000 });
  await expect(badge).toHaveText("Queued, needs your attention");
  await expect(badge).toHaveAttribute("title", "Queued, needs your attention");
  await expect(badge.locator("svg")).toBeVisible();
  // The reason is for screen readers only; what shows is the one word.
  expect(await badge.locator(".sr-only").evaluate((el) => el.getBoundingClientRect().width)).toBeLessThanOrEqual(1);
  const [text, plain] = await badge.evaluate((el) => {
    const probe = document.createElement("span");
    probe.style.color = "var(--text-secondary)";
    document.body.append(probe);
    const colors = [getComputedStyle(el).color, getComputedStyle(probe).color];
    probe.remove();
    return colors;
  });
  expect(text).not.toBe(plain);
});

test("a quick-added task joins the one project showing", async ({ page }) => {
  await open(page);
  await expect(task(page, "Sage alpha task")).toBeVisible({ timeout: 60_000 });
  await picker(page).click();
  await page.getByRole("menuitemcheckbox", { name: /^Alpha/ }).click();
  await page.keyboard.press("Escape");
  await page.locator('[data-kanban-column="inbox"]').getByRole("button", { name: "Add task", exact: true }).click();
  await page.getByRole("textbox", { name: "New task in Inbox" }).fill("Written here");
  await page.keyboard.press("Enter");
  await expect(page.locator('[data-kanban-column="inbox"] .board-kanban-card', { hasText: "Written here" })).toContainText("Alpha");
  await expect(picker(page)).toHaveAccessibleName("Projects: Alpha");
});

test("the table and timeline are grouped by status too", async ({ page }, info) => {
  await open(page);
  await expect(task(page, "Sage alpha task")).toBeVisible({ timeout: 60_000 });
  await expect(page.locator(".board-header").getByRole("button", { name: "Project", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Table view" }).click();
  await expect(page.locator(".board-table-group-row")).toHaveText([/Backlog/, /Inbox/]);
  await page.getByRole("button", { name: "Timeline view" }).click();
  await expect(page.locator(".cg-groupname")).toHaveText(["Inbox"]);
  await page.screenshot({ path: info.outputPath("board-timeline.png"), animations: "disabled" });
});

test.describe("phone width", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });
  test("the picker fits the toolbar and narrows the card stack", async ({ page }, info) => {
    await open(page);
    await expect(task(page, "Sage alpha task")).toBeVisible({ timeout: 60_000 });
    const box = (await picker(page).boundingBox())!;
    expect(box.height).toBeGreaterThanOrEqual(44);
    expect(box.x + box.width).toBeLessThanOrEqual(390);
    // It never pushes the Queue tab out of view.
    const queue = page.getByRole("tab", { name: "Queue" });
    expect(await queue.evaluate((el) => {
      const own = el.getBoundingClientRect();
      const list = el.closest('[role="tablist"]')!.getBoundingClientRect();
      return own.right <= list.right + 1;
    })).toBe(true);
    await picker(page).click();
    await page.getByRole("menuitemcheckbox", { name: /^Beta/ }).click();
    await page.keyboard.press("Escape");
    await expect(task(page, "Sage beta task")).toBeVisible();
    await expect(page.getByText("Sage alpha task")).toHaveCount(0);
    await page.screenshot({ path: info.outputPath("board-phone.png"), animations: "disabled" });
  });
});
