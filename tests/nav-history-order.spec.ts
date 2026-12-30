import { expect, test, type Page } from "@playwright/test";
import { installCompletedFirstUse } from "./fixtures/first-use";

test.use({ contextOptions: { reducedMotion: "reduce" }, serviceWorkers: "block" });

// Back and Forward return to the place the person was, in the order they went
// there (#7204). One ordered history decides what Back means: pages, chats and
// tabs share it, it survives Settings and a reload, and the arrows are enabled
// only when pressing them does something.
//
// Phones have no arrows: there, Back is the browser's own. The last group covers
// that on every device.
//
// Daemon-less (COVEN_CAVE_E2E=1): every surface is driven through page.route.

const PROJECT = { id: "p1", name: "Cave", root: "/repo/cave", access: "write" };
const AT = "2026-12-01T12:00:00.000Z";
const chatRow = (id: string, title: string) => ({
  id, title, familiarId: "nova", project_root: PROJECT.root, harness: "claude", status: "completed", exit_code: 0,
  hasLocalConversation: true, archived_at: null, created_at: AT, updated_at: AT,
});
const CHATS = { a: chatRow("chat-a", "Alpha chat"), b: chatRow("chat-b", "Beta chat") };

async function open(page: Page, url = "/") {
  await page.addInitScript(() => {
    localStorage.setItem("cave:onboarding:dismissed", "1");
    localStorage.setItem("cave:active-familiar", "nova");
    localStorage.setItem("cave:workspace:project-scope:v1", "null");
  });
  const state = { deleted: new Set<string>(), archived: new Set<string>(), denied: new Set<string>() };
  await page.route("**/api/familiars**", (route) => route.fulfill({ json: { ok: true, familiars: [
    { id: "nova", display_name: "Nova", role: "Orchestrator", status: "active", harness: "claude", icon: "ph:sparkle-fill" },
  ] } }));
  await page.route("**/api/familiars/*/**", (route) => route.fulfill({ status: 404, json: { ok: false, error: "not found" } }));
  await page.route("**/api/familiars/*/backdrop", (route) => route.fulfill({ status: 204 }));
  await page.route("**/api/projects**", (route) => route.fulfill({ json: { ok: true, projects: [PROJECT] } }));
  await page.route("**/api/project-grants**", (route) => route.fulfill({ json: { ok: true, grants: [], accessGroups: [], supremeFamiliarId: null, audit: [] } }));
  await page.route("**/api/inbox**", (route) => route.fulfill({ json: { ok: true, items: [] } }));
  await page.route("**/api/sessions/list**", (route) => route.fulfill({ json: {
    ok: true, sessions: Object.values(CHATS).filter((row) => !state.deleted.has(row.id) && !state.archived.has(row.id) && !state.denied.has(row.id)),
  } }));
  await page.route("**/api/chat/conversation/**", (route) => {
    const id = decodeURIComponent(new URL(route.request().url()).pathname.split("/").at(-1)!);
    const row = Object.values(CHATS).find((entry) => entry.id === id);
    if (state.denied.has(id)) return route.fulfill({ status: 403, json: { ok: false, error: "no access" } });
    if (!row || state.deleted.has(id)) return route.fulfill({ status: 404, json: { ok: false, error: "not found" } });
    return route.fulfill({ json: { ok: true, context: { task: null, github: [] }, conversation: {
      sessionId: id, familiarId: "nova", activeLeafId: `${id}-r`, turns: [
        { id: `${id}-u`, role: "user", text: `Question in ${row.title}`, createdAt: AT, parentId: null },
        { id: `${id}-r`, role: "assistant", text: `Answer in ${row.title}`, createdAt: AT, parentId: `${id}-u` },
      ],
    } } });
  });
  await installCompletedFirstUse(page, { project: PROJECT, familiarIds: ["nova"], actingFamiliarId: "nova", permissionMode: "full", seedWorkspaceScope: false });
  await page.goto(url);
  await expect(page.locator(".chat-surface")).toBeVisible({ timeout: 45_000 });
  return state;
}

const arrowsOnly = () => test.skip(({ viewport }) => (viewport?.width ?? 0) < 1024, "phones have no history arrows");
const back = (page: Page) => page.getByRole("button", { name: "Go back", exact: true });
const forward = (page: Page) => page.getByRole("button", { name: "Go forward", exact: true });
const go = (page: Page, mode: string) =>
  page.evaluate((target) => window.dispatchEvent(new CustomEvent("cave:navigate-mode", { detail: { mode: target } })), mode);
const openChat = async (page: Page, key: keyof typeof CHATS) => {
  await page.evaluate((sessionId) => window.dispatchEvent(new CustomEvent("cave:agents-open-session", { detail: { sessionId, familiarId: "nova" } })), CHATS[key].id);
  await expectChat(page, key);
};
const expectChat = (page: Page, key: keyof typeof CHATS) =>
  expect(page.getByTestId("chat-main").getByText(`Answer in ${CHATS[key].title}`)).toBeVisible({ timeout: 20_000 });
const mainHeading = (page: Page, name: string) => page.locator("h1").filter({ hasText: name }).first();
const expectPage = (page: Page, name: "Tasks" | "Routines") => expect(mainHeading(page, name)).toBeAttached({ timeout: 20_000 });

test.describe("the arrows follow the order things were visited", () => {
  arrowsOnly();

  test("1: chat A, chat B, Tasks, then Back returns to chat B, then A", async ({ page }) => {
    await open(page);
    await openChat(page, "a");
    await openChat(page, "b");
    await go(page, "board");
    await expectPage(page, "Tasks");

    await back(page).click();
    await expectChat(page, "b");
    await back(page).click();
    await expectChat(page, "a");
    await forward(page).click();
    await expectChat(page, "b");
    await forward(page).click();
    await expectPage(page, "Tasks");
    await expect(forward(page)).toBeDisabled();
  });

  test("2: Tasks, Routines, Settings, then Back returns to Routines, then Tasks", async ({ page }) => {
    await open(page);
    await go(page, "board");
    await expectPage(page, "Tasks");
    await go(page, "inbox");
    await expectPage(page, "Routines");
    await page.keyboard.press("ControlOrMeta+,");
    await expect(page.locator(".settings-shell")).toBeVisible({ timeout: 20_000 });

    await back(page).click();
    await expectPage(page, "Routines");
    await expect(back(page)).toBeEnabled();
    await back(page).click();
    await expectPage(page, "Tasks");
    await forward(page).click();
    await expectPage(page, "Routines");
    await forward(page).click();
    await expect(page.locator(".settings-shell")).toBeVisible({ timeout: 20_000 });
  });

  test("3: a reload keeps the page and the way back", async ({ page }) => {
    await open(page);
    await go(page, "board");
    await expectPage(page, "Tasks");
    await go(page, "inbox");
    await expectPage(page, "Routines");
    await page.reload();
    await expectPage(page, "Routines");
    await expect(back(page)).toBeEnabled();
    await back(page).click();
    await expectPage(page, "Tasks");
  });

  test("4: Settings opened on its own has nowhere to go", async ({ page }) => {
    await open(page);
    await page.keyboard.press("ControlOrMeta+,");
    await expect(page.locator(".settings-shell")).toBeVisible({ timeout: 20_000 });
    await expect(forward(page)).toBeDisabled();
    await expect(back(page)).toBeEnabled();
  });
});

const familiarTab = (page: Page, name: string) =>
  page.getByRole("tablist", { name: "Familiar sections" }).getByRole("tab", { name, exact: true });
const expectTab = (page: Page, name: string) =>
  expect(familiarTab(page, name)).toHaveAttribute("aria-selected", "true", { timeout: 20_000 });

test.describe("what Back means on each page", () => {
  arrowsOnly();

  test("a page comes back on the tab it was left on, then steps through its tabs", async ({ page }) => {
    await open(page);
    await go(page, "familiar");
    await expectTab(page, "Identity");
    await familiarTab(page, "Connectors").click();
    await expectTab(page, "Connectors");
    await go(page, "board");
    await expectPage(page, "Tasks");

    await back(page).click();
    await expectTab(page, "Connectors");
    await back(page).click();
    await expectTab(page, "Identity");
    await forward(page).click();
    await expectTab(page, "Connectors");
    await forward(page).click();
    await expectPage(page, "Tasks");
  });

  test("a section inside a tab is a step of its own", async ({ page }) => {
    await open(page);
    await go(page, "familiar");
    await familiarTab(page, "Projects").click();
    const pane = (name: string) => page.getByRole("tablist", { name: "Project access panes" }).getByRole("tab", { name });
    await pane("Groups").click();
    await expect(pane("Groups")).toHaveAttribute("aria-selected", "true");
    await go(page, "board");
    await expectPage(page, "Tasks");

    await back(page).click();
    await expect(pane("Groups")).toHaveAttribute("aria-selected", "true");
    await back(page).click();
    await expect(pane("Access")).toHaveAttribute("aria-selected", "true");
    await back(page).click();
    await expectTab(page, "Identity");
  });

  test("the last thing done is undone first, whichever part of the page it was in", async ({ page }) => {
    await open(page);
    await openChat(page, "a");
    await go(page, "groupchat");
    const group = page.locator(".chat-surface .chat-scope-group-btn:visible").first();
    await expect(group).toHaveAttribute("aria-pressed", "true");
    await openChat(page, "b");

    await back(page).click();
    await expect(group).toHaveAttribute("aria-pressed", "true");
    await back(page).click();
    await expectChat(page, "a");
  });

  test("a chat deleted since is passed over", async ({ page }) => {
    const state = await open(page);
    await openChat(page, "a");
    await openChat(page, "b");
    await go(page, "board");
    await expectPage(page, "Tasks");
    state.deleted.add(CHATS.b.id);
    // The list has caught up, so this page no longer knows the chat at all.
    await page.reload();
    await expectPage(page, "Tasks");

    await back(page).click();
    await expectChat(page, "a");
    await forward(page).click();
    await expectPage(page, "Tasks");
    await expect(forward(page)).toBeDisabled();
  });

  test("an archived chat still opens, and one without access is passed over", async ({ page }) => {
    const state = await open(page);
    await go(page, "inbox");
    await expectPage(page, "Routines");
    await page.evaluate((id) => window.location.assign(`/#chat-${id}`), CHATS.a.id);
    await expectChat(page, "a");
    await openChat(page, "b");
    await go(page, "board");
    await expectPage(page, "Tasks");
    state.archived.add(CHATS.b.id);
    state.denied.add(CHATS.a.id);
    await page.reload();
    await expectPage(page, "Tasks");

    await back(page).click();
    await expectChat(page, "b");
    await back(page).click();
    await expectPage(page, "Routines");
  });

  test("a removed familiar's page is passed over", async ({ page }) => {
    await open(page);
    await go(page, "board");
    await expectPage(page, "Tasks");
    // Followed as a link, it says what it knows. Back must not stop there.
    await page.goto("/dashboard/familiars/retired/profile");
    await expect(page.getByText("Familiar not found")).toBeVisible({ timeout: 20_000 });
    await page.goto("/dashboard/familiars/retired/analytics");
    await expect(page.locator(".fa-frame").first()).toBeVisible({ timeout: 20_000 });
    await page.goto("/settings");
    await expect(page.locator(".settings-shell")).toBeVisible({ timeout: 20_000 });
    await back(page).click();
    await expectPage(page, "Tasks");
  });

  test("a room nobody selected can enter is passed over", async ({ page }) => {
    await open(page);
    await go(page, "inbox");
    await expectPage(page, "Routines");
    await go(page, "surface:code");
    await expect(page.locator(".role-surface-unavailable")).toContainText("this room stays closed", { timeout: 20_000 });
    await go(page, "board");
    await expectPage(page, "Tasks");
    await back(page).click();
    await expectPage(page, "Routines");
    await expect(page.locator(".role-surface-unavailable")).toHaveCount(0);
  });

  test("a chat link followed from another page is one step", async ({ page }) => {
    await open(page);
    await go(page, "board");
    await expectPage(page, "Tasks");
    await page.evaluate((id) => window.location.assign(`/#chat-${id}`), CHATS.a.id);
    await expectChat(page, "a");
    await back(page).click();
    await expectPage(page, "Tasks");
  });

  test("a link out of Settings lands on its page, and Back returns to Settings", async ({ page }) => {
    await open(page);
    await page.keyboard.press("ControlOrMeta+,");
    await expect(page.locator(".settings-shell")).toBeVisible({ timeout: 20_000 });
    await page.getByRole("navigation", { name: "Primary" }).getByRole("link", { name: /^Tasks/ }).first().click();
    await expectPage(page, "Tasks");
    await back(page).click();
    await expect(page.locator(".settings-shell")).toBeVisible({ timeout: 20_000 });
  });

  test("Settings comes back on the section it was left on, after a reload too", async ({ page }) => {
    await open(page);
    await go(page, "board");
    await expectPage(page, "Tasks");
    await page.keyboard.press("ControlOrMeta+,");
    const section = (id: string) => page.locator(`button[data-settings-section="${id}"]`);
    await section("appearance").click();
    await expect(page).toHaveURL(/#appearance$/);
    await section("about").click();
    await expect(page).toHaveURL(/#about$/);
    await page.reload();
    await expect(page).toHaveURL(/#about$/);
    await back(page).click();
    await expect(page).toHaveURL(/#appearance$/);
    await back(page).click();
    await expect(page).toHaveURL(/#general$/);
    await back(page).click();
    await expectPage(page, "Tasks");
    await forward(page).click();
    await expect(page).toHaveURL(/\/settings#general$/);
    await expect(forward(page)).toBeEnabled();
  });

  test("the history keeps ids and tab names, never words", async ({ page }) => {
    await open(page);
    await openChat(page, "a");
    await page.keyboard.press("ControlOrMeta+,");
    const search = page.getByRole("searchbox", { name: "Search settings" });
    await search.fill("private words");
    await expect(search).toHaveValue("private words");
    const stored = await page.evaluate(() => sessionStorage.getItem("cave:navigation-history:v1") ?? "");
    expect(stored).toContain(CHATS.a.id);
    expect(stored).not.toMatch(/private words|Question in|Answer in|Alpha chat/);
  });

  test("a second window starts with its own, empty history", async ({ page, context }) => {
    await open(page);
    await go(page, "board");
    await expectPage(page, "Tasks");
    const [other] = await Promise.all([
      context.waitForEvent("page"),
      page.evaluate(() => void window.open("/settings", "_blank")),
    ]);
    await expect(other.locator(".settings-shell")).toBeVisible({ timeout: 30_000 });
    await expect(back(other)).toBeDisabled();
    await expect(back(page)).toBeEnabled();
  });
});

test.describe("the browser's own Back", () => {
  test("returns from Settings to the page it was opened from", async ({ page }) => {
    await open(page);
    await go(page, "board");
    await expectPage(page, "Tasks");
    await go(page, "inbox");
    await expectPage(page, "Routines");
    await page.keyboard.press("ControlOrMeta+,");
    await expect(page.locator(".settings-shell")).toBeVisible({ timeout: 20_000 });
    await page.goBack();
    await expectPage(page, "Routines");
    await page.goForward();
    await expect(page.locator(".settings-shell")).toBeVisible({ timeout: 20_000 });
  });

  test("moves between chats, and a reload keeps the one on screen", async ({ page }) => {
    await open(page);
    await openChat(page, "a");
    await openChat(page, "b");
    await page.goBack();
    await expectChat(page, "a");
    await page.reload();
    await expectChat(page, "a");
    await page.goForward();
    await expectChat(page, "b");
  });

  test("a reload keeps the page on screen", async ({ page }) => {
    await open(page);
    await go(page, "inbox");
    await expectPage(page, "Routines");
    await page.reload();
    await expectPage(page, "Routines");
  });
});
