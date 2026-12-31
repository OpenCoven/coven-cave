import { expect, test, type Page } from "@playwright/test";
import { installCompletedFirstUse } from "./fixtures/first-use";

// The six cases in the approved Mission card design, plus an ordinary card.
const ISO = "2026-12-12T12:00:00Z";
const names = { sage: "Sage", nova: "Nova", cody: "Cody", echo: "Echo", charm: "Charm", salem: "Salem", astra: "Astra", thoth: "Thoth", kitty: "Kitty" };
const familiars = Object.entries(names).map(([id, display_name]) => ({ id, display_name, status: "active", harness: "codex" }));
const none = { settled: 0, working: 0, waiting: 0, queued: 0, failed: 0 };
const card = (id: string, title: string, status: string, priority: string, extra = {}) => ({
  id, title, notes: "", status, priority, familiarId: "sage", sessionId: null, cwd: "/workspace/alpha", projectId: "alpha",
  links: [], github: [], labels: [], createdAt: ISO, updatedAt: ISO, lifecycle: "running", lifecycleAt: ISO,
  retryCount: 0, maxRetries: 3, steps: [], ...extra,
});
const mission = (crowns: string[], phase: string, counts = {}, extra = {}) => ({
  crowns, phase, counts: { ...none, ...counts }, workingBy: [], milestones: { done: 0, total: 0 }, ...extra,
});
const waitingCounts = { settled: 9, working: 3, waiting: 1, queued: 1, failed: 1 };
const seedCards = () => [
  card("plain", "Ordinary task", "backlog", "medium", { lifecycle: "queued", notes: "First line of notes. ".repeat(8) }),
  card("scoping", "Research auth flows for Castles", "backlog", "medium", { lifecycle: "queued", mission: mission(["sage"], "scoping") }),
  card("waiting", "Ship the provider-auth doctor check", "running", "high", {
    projectId: null, cwd: null,
    mission: mission(["nova", "cody"], "swarming", waitingCounts, { workingBy: [0, 1, 1], milestones: { done: 2, total: 4 } }),
  }),
  card("converging", "Grimoire memory index rewrite", "running", "medium", {
    mission: mission(["sage", "echo", "cody"], "converging", { settled: 24, working: 4 }, { workingBy: [1, 2, 2, 0], milestones: { done: 2, total: 3 } }),
  }),
  card("budget", "Port every Board test to the new runner", "running", "high", {
    startDate: "2026-12-01", endDate: "2026-12-10",
    mission: mission(["thoth", "kitty"], "swarming", { settled: 61, working: 14, waiting: 2, queued: 17, failed: 3 }, { workingBy: Array.from({ length: 14 }, (_, i) => i % 2), milestones: { done: 3, total: 5 } }),
  }),
  card("failed", "Migrate sandbox egress policy", "blocked", "urgent", {
    lifecycle: "failed", mission: mission(["salem", "astra"], "swarming", { failed: 5 }, { outcome: "failed", milestones: { done: 0, total: 2 } }),
  }),
  card("done", "Launch-week social kit", "done", "low", {
    lifecycle: "completed", mission: mission(["charm"], "closing", { settled: 8 }, { outcome: "done", milestones: { done: 2, total: 2 } }),
  }),
];

async function open(page: Page, mode: "dark" | "light" = "dark", cards = seedCards()) {
  await page.setViewportSize({ width: 2240, height: 760 });
  await installCompletedFirstUse(page, {
    project: { id: "alpha", name: "Alpha", root: "/workspace/alpha" },
    familiarIds: Object.keys(names), actingFamiliarId: "sage",
  });
  await page.route("**/api/familiars**", (route) => route.fulfill({ json: { ok: true, familiars } }));
  await page.route(/\/api\/projects(?:\?.*)?$/, (route) => route.fulfill({
    json: { ok: true, projects: [{ id: "alpha", name: "Alpha", root: "/workspace/alpha", createdAt: ISO, updatedAt: ISO }] },
  }));
  await page.route("**/api/sessions/list**", (route) => route.fulfill({ json: { ok: true, sessions: [] } }));
  await page.route("**/api/escalations**", (route) => route.fulfill({ json: { ok: true, count: 0 } }));
  await page.route("**/api/board", (route) => route.fulfill({ json: { ok: true, cards } }));
  await page.addInitScript(() => {
    window.localStorage.setItem("cave:onboarding:dismissed", "1");
    window.localStorage.setItem("cave:first-use:suppressed", "1");
    window.localStorage.setItem("cave:workspace:familiar-filter:v1", JSON.stringify(["sage"]));
  });
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: /^Tasks\b/ }).first().click({ timeout: 45_000 });
  await expect(cardOf(page, "waiting")).toBeVisible({ timeout: 45_000 });
  await page.evaluate((value) => document.documentElement.setAttribute("data-mode", value), mode);
}
const cardOf = (page: Page, id: string) => page.locator(`[data-card-id="${id}"]`);

for (const mode of ["dark", "light"] as const) {
  test(`the six Mission cases draw in ${mode}`, async ({ page }, info) => {
    await open(page, mode);
    // Work outlines and crowns, not the settled bricks, carry the Crown colours.
    await expect(cardOf(page, "waiting").locator('.board-mission-wall [data-crown="nova"]')).toHaveCount(1);
    await expect(cardOf(page, "waiting").locator('.board-mission-wall [data-crown="cody"]')).toHaveCount(2);
    await expect(cardOf(page, "converging").locator('.board-mission-lead [data-crown="echo"]')).toHaveAttribute("data-tier", "clash");
    await expect(cardOf(page, "budget").locator(".board-mission-progress")).toHaveAttribute("title", "1 brick = 3 tasks");
    await expect(cardOf(page, "failed").locator(".board-mission-status")).toHaveText("all 5 tasks failed");
    await expect(cardOf(page, "done").locator(".board-mission-status")).toHaveText("done8");
    await expect(cardOf(page, "scoping").locator(".board-mission-wall line")).toHaveCount(1);
    // An ordinary card gets none of it.
    await expect(cardOf(page, "plain").locator('[class*="board-mission"]')).toHaveCount(0);
    await expect(cardOf(page, "plain").locator(".board-kanban-card-familiar-name")).toHaveText("Sage");

    // Nothing spills out of a card, including the badge beside the project chip.
    const spills = await page.locator("[data-card-id]").evaluateAll((cards) => cards.flatMap((el) => {
      const box = el.getBoundingClientRect();
      return [...el.querySelectorAll("*")].filter((child) => child.getBoundingClientRect().right > box.right + 0.5)
        .map((child) => `${(el as HTMLElement).dataset.cardId}: ${child.getAttribute("class")}`);
    }));
    expect(spills).toEqual([]);
    await page.screenshot({ path: info.outputPath(`board-mission-${mode}.png`), animations: "disabled" });
  });
}

test("a Mission card says what it draws, and asks for attention when a task waits", async ({ page }) => {
  await open(page);
  await expect(cardOf(page, "waiting")).toHaveAttribute(
    "aria-label",
    "Ship the provider-auth doctor check — High priority, Running. Mission led by Nova and Cody, swarming, 9 of 15 tasks settled, 3 working, 1 waiting on you, 1 queued, 1 failed, 2 of 4 milestones. Needs your attention, no project set. Enter to open; Space to move.",
  );
  await expect(cardOf(page, "waiting").locator('.ui-lifecycle-badge[data-needs-human="true"]')).toBeVisible();
  await expect(cardOf(page, "converging").locator(".ui-lifecycle-badge")).toHaveCount(0);
});

for (const mode of ["dark", "light"] as const) test(`select mode keeps the badge clear of the checkbox in ${mode}`, async ({ page }, info) => {
  await open(page, mode);
  await page.getByRole("button", { name: "Select tasks", exact: true }).click();
  const target = cardOf(page, "waiting");
  await expect(target).toHaveAttribute("role", "checkbox");
  const check = (await target.locator(".board-kanban-card-check").boundingBox())!;
  const chip = (await target.locator(".board-kanban-card-chip--no-project").boundingBox())!;
  expect(chip.x + chip.width).toBeLessThanOrEqual(check.x);
  await cardOf(page, "budget").click();
  await expect(cardOf(page, "budget")).toHaveAttribute("aria-checked", "true");
  await page.screenshot({ path: info.outputPath(`board-mission-select-${mode}.png`), animations: "disabled" });
});

for (const reducedMotion of ["no-preference", "reduce"] as const) test(`only a newly settled brick fades in (motion: ${reducedMotion})`, async ({ page }) => {
  await page.emulateMedia({ reducedMotion });
  const cards = seedCards();
  await open(page, "dark", cards);
  const fresh = cardOf(page, "converging").locator(".board-mission-brick--fresh");
  await expect(fresh).toHaveCount(0);
  const { mission: running } = cards.find((entry) => entry.id === "converging") as unknown as { mission: { counts: typeof none } };
  running.counts = { ...running.counts, settled: 25, working: 3 };
  await page.evaluate(() => window.dispatchEvent(new Event("cave:board:reload")));
  await expect(fresh).toHaveCount(1);
  expect(await fresh.evaluate((el) => getComputedStyle(el).animationName)).toBe(reducedMotion === "reduce" ? "none" : "board-mission-settle");
});
