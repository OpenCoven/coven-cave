import { expect, test, type Page } from "@playwright/test";
import { createOnboardingBootstrapState, ONBOARDING_BOOTSTRAP_BOUNDARIES } from "../src/lib/onboarding-bootstrap";
import { installCompletedFirstUse } from "./fixtures/first-use";

// #6927 item 2 (D1): "Start a coven with…" is one submenu row in Session
// options instead of a list of every familiar, which made the menu ~600px tall.

test.use({ serviceWorkers: "block" });

const ISO = "2026-10-18T12:00:00.000Z";
const project = { id: "coven-project", name: "Coven project", root: "/tmp/coven-project", access: "write", createdAt: ISO, updatedAt: ISO };
const NAMES = ["Nova", "Sage", "Ember", "Wren", "Moss", "Lark", "Fable", "Rune", "Thorn", "Vale", "Ash"];

function familiars(count: number) {
  return NAMES.slice(0, count).map((name) => ({
    id: name.toLowerCase(), display_name: name, role: "Familiar", status: "active", harness: "hermes", icon: "ph:sparkle-fill",
  }));
}

async function openSessionMenu(page: Page, familiarCount: number) {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.context().addCookies([{ name: "cave_onboarding_dismissed", value: "1", domain: "127.0.0.1", path: "/" }]);
  await page.addInitScript(() => {
    localStorage.setItem("cave:onboarding:dismissed", "1");
    localStorage.setItem("cave:active-familiar", "nova");
    localStorage.setItem("cave:familiar:nova:last-surface", "chat");
  });
  await page.context().routeWebSocket((url) => url.pathname !== "/_next/hmr", (socket) => socket.close());
  await page.route("**/api/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    const bootstrap = createOnboardingBootstrapState(true);
    let payload: object = { ok: true };
    if (path === "/api/onboarding/bootstrap") payload = { ...bootstrap, ok: true, complete: true, needsSetup: false, status: "complete", stages: bootstrap.stages.map((stage) => ({ ...stage, status: "complete" })), boundaries: ONBOARDING_BOOTSTRAP_BOUNDARIES };
    else if (path === "/api/onboarding/status") payload = { ok: true, complete: true, steps: {}, tools: [] };
    else if (path === "/api/familiars") payload = { ok: true, familiars: familiars(familiarCount) };
    else if (path === "/api/projects") payload = { ok: true, projects: [project] };
    else if (path === "/api/queue/project") payload = { ok: true, projectId: project.id, project };
    else if (path === "/api/daemon/connection") payload = { ok: true, running: true, connected: true, target: { mode: "local" } };
    else if (path === "/api/inbox") payload = { ok: true, items: [] };
    else if (path === "/api/board") payload = { ok: true, cards: [] };
    else if (path === "/api/memory") payload = { ok: true, entries: [] };
    else if (path === "/api/sessions/list") payload = { ok: true, sessions: [{ id: "coven-6927", title: "Coven submenu", status: "completed", origin: "chat", project_root: project.root, harness: "hermes", familiarId: "nova", exit_code: 0, archived_at: null, created_at: ISO, updated_at: ISO }] };
    else if (path.startsWith("/api/chat/conversation/")) payload = { ok: true, context: { task: null, github: [] }, conversation: { familiarId: "nova", activeLeafId: "answer", turns: [
      { id: "request", parentId: null, role: "user", text: "Plan the week", createdAt: ISO },
      { id: "answer", parentId: "request", role: "assistant", text: "The week is planned.", createdAt: ISO, lifecycle: "complete" },
    ] } };
    await route.fulfill({ json: payload });
  });
  await installCompletedFirstUse(page, { project, familiarIds: NAMES.slice(0, familiarCount).map((name) => name.toLowerCase()), actingFamiliarId: "nova", permissionMode: "full", harness: "hermes" });
  await page.goto("/?mode=chat#chat-coven-6927", { waitUntil: "domcontentloaded" });
  const main = page.getByTestId("chat-main");
  await expect(main.getByText("The week is planned.")).toBeVisible({ timeout: 45_000 });
  const trigger = main.getByRole("button", { name: "Session options", exact: true });
  await trigger.click();
  const menu = page.getByRole("menu", { name: "Chat options", exact: true });
  await expect(menu).toBeVisible();
  return { main, menu, trigger };
}

test("the coven list is one submenu row that lists every other familiar", async ({ page }) => {
  const { menu } = await openSessionMenu(page, 4);
  // No familiar rows in the root menu; one row with the count opens them.
  await expect(menu.getByRole("menuitem", { name: "Sage", exact: true })).toHaveCount(0);
  const row = menu.getByRole("menuitem", { name: /^Start a coven with…/ });
  await expect(row).toHaveAttribute("aria-haspopup", "menu");
  await row.click();
  const submenu = page.getByRole("menu", { name: "Start a coven with…", exact: true });
  await expect(submenu.getByRole("menuitem")).toHaveText(["Sage", "Ember", "Wren"]);
  // Four familiars: no search field.
  await expect(submenu.getByRole("searchbox")).toHaveCount(0);
  // Delete stays the last item of the root menu.
  await expect(menu.getByRole("menuitem").last()).toHaveText(/Delete chat/);
});

test("keyboard opens the coven submenu, moves within it and steps back", async ({ page }) => {
  const { menu } = await openSessionMenu(page, 4);
  const row = menu.getByRole("menuitem", { name: /^Start a coven with…/ });
  await row.focus();
  await page.keyboard.press("ArrowRight");
  const submenu = page.getByRole("menu", { name: "Start a coven with…", exact: true });
  await expect(submenu.getByRole("menuitem", { name: "Sage", exact: true })).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(submenu.getByRole("menuitem", { name: "Ember", exact: true })).toBeFocused();
  await page.keyboard.press("End");
  await expect(submenu.getByRole("menuitem", { name: "Wren", exact: true })).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(submenu.getByRole("menuitem", { name: "Sage", exact: true })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(submenu).toHaveCount(0);
  await expect(row).toBeFocused();
  await expect(menu).toBeVisible();
});

test("picking a familiar closes the menu and starts the coven", async ({ page }) => {
  const { menu } = await openSessionMenu(page, 4);
  await menu.getByRole("menuitem", { name: /^Start a coven with…/ }).click();
  await page.getByRole("menu", { name: "Start a coven with…", exact: true }).getByRole("menuitem", { name: "Ember", exact: true }).click();
  await expect(menu).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => localStorage.getItem("cave:group-chat:groups:v1") ?? "")).toContain("ember");
});

test("more than eight familiars adds a search field that filters the list", async ({ page }) => {
  const { menu } = await openSessionMenu(page, 11);
  const row = menu.getByRole("menuitem", { name: /^Start a coven with…/ });
  await row.focus();
  await page.keyboard.press("ArrowRight");
  const panel = page.getByRole("dialog", { name: "Start a coven with…", exact: true });
  const search = panel.getByRole("searchbox", { name: "Search familiars", exact: true });
  await expect(search).toBeFocused();
  const list = panel.getByRole("menu", { name: "Familiars", exact: true });
  await expect(list.getByRole("menuitem")).toHaveCount(10);
  await search.fill("thor");
  await expect(list.getByRole("menuitem")).toHaveText(["Thorn"]);
  // Arrow keys stay in the field while typing; ArrowDown enters the list.
  await page.keyboard.press("ArrowLeft");
  await expect(search).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(list.getByRole("menuitem", { name: "Thorn", exact: true })).toBeFocused();
  // ArrowUp from the first row returns to the field.
  await page.keyboard.press("ArrowUp");
  await expect(search).toBeFocused();
  await search.fill("zz");
  await expect(panel.getByText("No familiar matches “zz”.")).toBeVisible();
});
