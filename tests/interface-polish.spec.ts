import { expect, test, type Locator, type Page } from "@playwright/test";
import { holdMilestoneToast } from "./fixtures/inbox-toast";
import { openProjectsPage, projectRow } from "./fixtures/projects-page";

// Layouts a source check cannot see (#7195): text squeezed to a word per line,
// titles running past their card, badges over icons, and touch targets too
// small for a finger. Daemon-less: every API answer is a fixture.

test.use({ serviceWorkers: "block", timezoneId: "UTC" });

const isPhone = (page: Page) => (page.viewportSize()?.width ?? 1280) < 600;
const TOUCH = 44;

const FAMILIAR = {
  id: "nova", display_name: "Nova", role: "Orchestrator", harness: "codex", status: "active", icon: "ph:sparkle-fill",
  description: "Architect and orchestrator for the Coven, aligning the familiars around the work that matters.",
};
const LONG_TITLE = "Research needs attention: compare how three dependable assistants keep their intent across long sessions";
const NOW = new Date().toISOString();
const INBOX = [
  { id: "ask-long", kind: "response-needed", title: LONG_TITLE },
  { id: "ask-short", kind: "agent", title: "Mission needs a decision", auto: "auto-mission" },
].map((item) => ({
  ...item, source: "agent", familiarId: "nova", status: "fired", recurrence: { type: "none" },
  firedAt: NOW, createdAt: NOW, updatedAt: NOW,
}));
const TOOL = {
  id: "github", displayName: "GitHub", description: "GitHub marketplace listing.", category: "Developer Tools",
  author: "OpenCoven", trust: "reference-local", policy: { installation: "AVAILABLE", authentication: "NONE" },
  capabilities: ["tools"], keywords: [], roleAffinity: [], kind: "mcp", version: "1.0.0", installed: true,
  updateAvailable: false, requiresSetup: false, available: true, requiredConfig: [], configured: true,
};
const CARDS = Array.from({ length: 120 }, (_, index) => ({
  id: `card-${index}`, title: `Task ${index}`, notes: "", status: "backlog", priority: "medium", familiarId: "nova",
  sessionId: null, cwd: null, projectId: null, links: [], github: [], labels: [], createdAt: NOW, updatedAt: NOW,
  lifecycle: "queued", lifecycleAt: NOW, retryCount: 0, maxRetries: 3, steps: [],
}));

async function open(page: Page, mode: string) {
  await page.context().addCookies([{ name: "cave_onboarding_dismissed", value: "1", domain: "127.0.0.1", path: "/" }]);
  await page.addInitScript(() => {
    window.localStorage.setItem("cave:onboarding:dismissed", "1");
    window.localStorage.setItem("cave:first-use:suppressed", "1");
    window.localStorage.setItem("cave:familiar-scope", JSON.stringify(["nova"]));
    window.localStorage.setItem("cave:active-familiar", "nova");
  });
  const answers: Record<string, unknown> = {
    "/api/familiars": { ok: true, familiars: [FAMILIAR] },
    "/api/familiars/nova/contract": { ok: true, present: { soul: true, identity: true, ward: true, memory: true }, report: { pass: true, violations: [] } },
    "/api/sessions/list": { ok: true, sessions: [] },
    "/api/roles": { ok: true, roles: [] },
    "/api/skills/local": { ok: true, skills: [] },
    "/api/capabilities": { ok: true, harness_capabilities: [] },
    "/api/harnesses": { ok: true, harnesses: [{ id: "codex", label: "Codex", installed: true, version: "1.0.0" }] },
    "/api/inbox": { ok: true, items: INBOX },
    "/api/codex-automations": { ok: true, automations: [] },
    "/api/marketplace": { ok: true, plugins: [TOOL, { ...TOOL, id: "asana", displayName: "Asana", category: "Productivity" }] },
    "/api/board": { ok: true, cards: CARDS },
    "/api/escalations": { ok: true, count: 0 },
  };
  await page.route("**/api/**", (route) => {
    const answer = answers[new URL(route.request().url()).pathname];
    return answer && route.request().method() === "GET" ? route.fulfill({ json: answer }) : route.abort();
  });
  await page.goto(`/?mode=${mode}`, { waitUntil: "domcontentloaded" });
}

async function box(locator: Locator) {
  const bounds = await locator.boundingBox();
  if (!bounds) throw new Error(`${locator} has no box`);
  return bounds;
}

test("the familiar header keeps its text and menus readable", async ({ page }) => {
  await open(page, "familiar");
  const hero = page.locator(".familiar-tab__hero");
  // Identity says it in full in About; the header carries it on the other tabs.
  await expect(page.getByRole("region", { name: "About" }).getByText(FAMILIAR.description)).toBeVisible({ timeout: 45_000 });
  await expect(hero.getByText(FAMILIAR.description)).toHaveCount(0);
  await page.getByRole("tablist", { name: "Familiar sections" }).getByRole("tab", { name: "Connectors" }).click();
  const description = hero.getByText(FAMILIAR.description);
  await expect(description).toBeVisible();
  // Squeezed beside the buttons on a phone, this was about 50px wide.
  expect((await box(description)).width).toBeGreaterThan(200);
  const triggers = hero.locator(".familiar-tab__props .standard-select-trigger");
  await expect(triggers).toHaveCount(3);
  for (const trigger of await triggers.all()) {
    expect((await box(trigger)).width).toBeGreaterThan(120);
    if (isPhone(page)) expect((await box(trigger)).height).toBeGreaterThanOrEqual(TOUCH);
  }
  if (isPhone(page)) {
    for (const name of ["Edit Nova in the Familiar Studio", "New chat"]) {
      expect((await box(hero.getByRole("button", { name }))).height).toBeGreaterThanOrEqual(TOUCH);
    }
  }
});

test("a long Needs you title stays inside its card", async ({ page }) => {
  await open(page, "inbox");
  const needs = page.locator(".rituals-overview__needs");
  const title = needs.getByText(LONG_TITLE, { exact: true });
  await expect(title).toBeVisible({ timeout: 45_000 });
  const card = await box(needs);
  const text = await box(title);
  expect(text.x + text.width).toBeLessThanOrEqual(card.x + card.width);
  if (!isPhone(page)) return;
  const dismiss = await box(needs.getByRole("button", { name: `Dismiss ${LONG_TITLE}` }));
  expect(dismiss.height).toBeGreaterThanOrEqual(TOUCH);
  expect(dismiss.width).toBeGreaterThanOrEqual(TOUCH);
  expect(dismiss.x + dismiss.width).toBeLessThanOrEqual(card.x + card.width);
});

test("a collapsed sidebar count does not cover its icon", async ({ page }) => {
  test.skip(isPhone(page), "The compact sidebar is a desktop layout.");
  await open(page, "board");
  const row = page.locator(".shell-compact-nav .sidebar-folder-row", { has: page.locator(".sidebar-badge", { hasText: "99+" }) }).first();
  await expect(row).toBeVisible({ timeout: 45_000 });
  const badge = await box(row.locator(".sidebar-badge"));
  const icon = await box(row.locator(".sidebar-folder-icon"));
  expect(badge.y + badge.height).toBeLessThanOrEqual(icon.y);
});

test("an empty Running column does not claim a familiar is working", async ({ page }) => {
  test.skip(isPhone(page), "Phones list tasks without empty columns.");
  await open(page, "board");
  const running = page.locator('[data-kanban-column="running"]');
  await expect(running.getByText("No familiar is working on a task.")).toBeVisible({ timeout: 45_000 });
  await expect(running.getByText("In use by a familiar right now.")).toHaveCount(0);
});

test("Marketplace filters say what they filter, and search fills its row", async ({ page }) => {
  test.skip(!isPhone(page), "Wide panes use the filter rail.");
  await open(page, "marketplace");
  const filters = page.locator(".mk-mobile-filters");
  await expect(filters.getByText("Any status", { exact: true })).toBeVisible({ timeout: 45_000 });
  await expect(filters.getByText("All categories", { exact: true })).toBeVisible();
  const search = await box(page.locator(".surface-compact-search"));
  expect(search.x).toBeLessThan(24);
  expect(search.width).toBeGreaterThan(page.viewportSize()!.width - 48);
});

test("phone notifications show one at a time, and a pin takes a finger-sized tap", async ({ page }) => {
  test.skip(!isPhone(page), "The larger hit area is for touch.");
  // Only these three: the shared test server must not add milestones of its own.
  await page.route("**/api/milestones**", (route) => route.abort());
  const release = await holdMilestoneToast(page, ["Circle of three", "Three-day rhythm"]);
  await openProjectsPage(page);
  const row = projectRow(page, "Atlas");
  const pin = row.getByRole("button", { name: "Pin Atlas" });
  await expect(pin).toBeVisible();
  // Three arrive together. One card shows at a time on a phone.
  release();
  const cards = page.locator(".inbox-toast-card");
  await expect(cards).toHaveCount(1);
  await expect(page.getByText("+2 more in the bell")).toBeVisible();
  await expect(cards).toHaveCSS("background-color", /^(?!.*\/).*$/);
  for (let left = 3; left > 0; left--) await cards.getByRole("button", { name: /^Dismiss:/ }).click();
  await expect(cards).toHaveCount(0);
  const bounds = await box(pin);
  // 20px above centre: outside the 28px button, inside a 44px target.
  await page.touchscreen.tap(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2 - 20);
  await expect(row.getByRole("button", { name: "Unpin Atlas" })).toBeVisible();
  await expect(page.getByRole("heading", { level: 2, name: "Projects" })).toBeVisible();
});
