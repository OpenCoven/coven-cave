import { expect, test, type Page } from "@playwright/test";
import { installCompletedFirstUse } from "./fixtures/first-use";

// #7104 part 3: an archived chat is easy to find and restore, a pin reaches the
// server that runs auto-archive, and short names keep the longer opening line.
test.use({ contextOptions: { reducedMotion: "reduce" }, serviceWorkers: "block" });

const PROJECT = { id: "p1", name: "Cave", root: "/repo/cave", access: "write" };
const OPENING = "Please fix the login page redirect loop that people hit after they sign in with an expired session";
const ago = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();
const chat = (id: string, title: string, hours: number, extra: Record<string, unknown> = {}) => ({
  id, title, familiarId: "nova", project_root: PROJECT.root, harness: "claude", status: "completed", exit_code: 0,
  hasLocalConversation: true, archived_at: null, created_at: ago(hours + 1), updated_at: ago(hours), ...extra,
});
type Chat = ReturnType<typeof chat>;

async function boot(page: Page, archived: Chat[], opts: { failArchive?: boolean; everyone?: boolean } = {}) {
  const state = {
    live: [chat("live-1", "Login page redirect", 1, { longTitle: OPENING, longTitleFrom: "Login page redirect" }), chat("live-2", "Release notes draft", 2)],
    archived, failArchive: opts.failArchive ?? false,
    patches: [] as Array<{ id: string; body: Record<string, unknown> }>,
  };
  await page.addInitScript((everyone) => {
    localStorage.setItem("cave:onboarding:dismissed", "1");
    if (!everyone) localStorage.setItem("cave:active-familiar", "nova");
    localStorage.setItem("cave:workspace:project-scope:v1", "null");
  }, opts.everyone ?? false);
  await page.route("**/api/familiars**", (route) => route.fulfill({ json: { ok: true, familiars: [
    { id: "nova", display_name: "Nova", role: "Orchestrator", status: "active", harness: "claude", icon: "ph:sparkle-fill" },
    ...(opts.everyone ? [{ id: "sage", display_name: "Sage", role: "Researcher", status: "active", harness: "claude", icon: "ph:book" }] : []),
  ] } }));
  await page.route("**/api/familiars/*/backdrop", (route) => route.fulfill({ status: 204 }));
  await page.route("**/api/projects**", (route) => route.fulfill({ json: { ok: true, projects: [PROJECT] } }));
  // Otherwise the daily summary's toast can land on the list's toolbar.
  await page.route("**/api/inbox**", (route) => route.fulfill({ json: { ok: true, items: [] } }));
  await page.route("**/api/chat/search**", (route) => route.fulfill({ json: { ok: true, hits: [] } }));
  await page.route("**/api/sessions/list**", (route) => {
    const all = route.request().url().includes("includeArchived=1");
    if (all && state.failArchive) return route.fulfill({ status: 500, json: { ok: false, error: "unavailable" } });
    return route.fulfill({ json: { ok: true, sessions: all ? [...state.live, ...state.archived] : state.live } });
  });
  await page.route("**/api/sessions/*", (route) => {
    if (route.request().method() !== "PATCH") return route.fallback();
    const id = decodeURIComponent(new URL(route.request().url()).pathname.split("/").at(-1)!);
    const body = route.request().postDataJSON() as Record<string, unknown>;
    state.patches.push({ id, body });
    if (body.archived === false) {
      state.live.push(...state.archived.filter((row) => row.id === id).map((row) => ({ ...row, archived_at: null })));
      state.archived = state.archived.filter((row) => row.id !== id);
    }
    return route.fulfill({ json: { ok: true } });
  });
  await installCompletedFirstUse(page, { project: PROJECT, familiarIds: opts.everyone ? ["nova", "sage"] : ["nova"], actingFamiliarId: "nova", permissionMode: "full", seedWorkspaceScope: false });
  return state;
}

async function openList(page: Page) {
  await page.goto("/?mode=chat");
  await expect(page.locator(".chat-surface")).toBeVisible({ timeout: 45_000 });
  const group = page.locator(".chat-surface .chat-scope-group-btn:visible");
  const card = page.locator(".chat-session-card").first();
  await expect(group.or(card).first()).toBeVisible({ timeout: 30_000 });
  if (!(await card.isVisible())) {
    await group.click();
    await expect(group).toHaveAttribute("aria-pressed", "true");
    await group.click();
  }
  await expect(card).toBeVisible({ timeout: 30_000 });
}
const rows = (page: Page) => page.locator(".chat-session-card");
const search = (page: Page) => page.getByRole("searchbox", { name: "Filter sessions" });
async function showArchived(page: Page) {
  await page.getByRole("button", { name: "Session view options" }).click();
  await page.getByRole("menuitemcheckbox", { name: "Show archived sessions" }).click();
}
const OLD = () => [chat("old-1", "Billing export bug", 900, { archived_at: ago(800) }), chat("old-2", "Team offsite plan", 950, { archived_at: ago(700) })];

test("the archive is its own view, and a chat comes back with one press", async ({ page }) => {
  const state = await boot(page, OLD());
  await openList(page);
  await expect(rows(page)).toHaveCount(2);
  await showArchived(page);
  await expect(page.getByText("Archived chats (2)", { exact: true })).toBeVisible();
  await expect(rows(page)).toHaveCount(2);
  await expect(rows(page).filter({ hasText: "Release notes draft" })).toHaveCount(0);
  await expect(page.getByText("2 sessions", { exact: true })).toBeVisible();

  // In view without hovering or opening a menu.
  const restore = page.getByRole("button", { name: "Unarchive chat Billing export bug", exact: true });
  await expect(restore).toBeVisible();
  await expect(restore).toHaveCSS("opacity", "1");
  await restore.click();
  await expect(rows(page)).toHaveCount(1);
  expect(state.patches).toEqual([{ id: "old-1", body: { archived: false } }]);

  await page.getByRole("button", { name: "Back to chats" }).click();
  await expect(rows(page)).toHaveCount(3);
  await expect(rows(page).filter({ hasText: "Billing export bug" })).toBeVisible();
});

test("writing in an archived chat brings it back to the list", async ({ page }) => {
  const state = await boot(page, OLD());
  const at = ago(900);
  await page.route("**/api/chat/conversation/**", (route) => route.fulfill({ json: {
    ok: true, context: { task: null, github: [] },
    conversation: { sessionId: "old-1", familiarId: "nova", activeLeafId: "a", turns: [
      { id: "u", role: "user", text: "Why is the export short?", createdAt: at, parentId: null },
      { id: "a", role: "assistant", text: "It skipped refunds.", createdAt: at, parentId: "u" },
    ] },
  } }));
  // The server restores a chat when it accepts a message for it.
  await page.route("**/api/chat/send", (route) => {
    const { sessionId } = route.request().postDataJSON() as { sessionId: string };
    state.live.push(...state.archived.filter((row) => row.id === sessionId).map((row) => ({ ...row, archived_at: null, updated_at: ago(0) })));
    state.archived = state.archived.filter((row) => row.id !== sessionId);
    const events = [{ kind: "session", sessionId }, { kind: "assistant_chunk", text: "Fixed now." }, { kind: "done", isError: false, sessionId }];
    return route.fulfill({ contentType: "text/event-stream", body: events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join("") });
  });
  await openList(page);
  await showArchived(page);
  await rows(page).filter({ hasText: "Billing export bug" }).click();
  const main = page.getByTestId("chat-main");
  // Send works at once: the archived chat keeps its own project.
  await main.getByRole("textbox", { name: "Message", exact: true }).fill("Please fix it");
  await main.getByRole("button", { name: "Send message", exact: true }).click();
  await expect(main.getByText("Fixed now.")).toBeVisible();
  expect(state.archived.map((row) => row.id)).toEqual(["old-2"]);

  // Back to the list in the same page: a reload would hide a stale list.
  await page.goBack();
  const back = page.getByRole("button", { name: "Back to chats" });
  await expect(rows(page).first()).toBeVisible();
  if (await back.isVisible()) await back.click();
  await expect(rows(page)).toHaveCount(3);
  await expect(rows(page).filter({ hasText: "Billing export bug" })).toBeVisible();
});

test("a search that finds nothing can look in the archive", async ({ page }) => {
  await boot(page, OLD());
  await openList(page);
  await search(page).fill("offsite");
  await page.getByRole("button", { name: "Search archived chats" }).click();
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page)).toContainText("Team offsite plan");
});

test("an empty archive says so and leads back", async ({ page }) => {
  await boot(page, []);
  await openList(page);
  await showArchived(page);
  await expect(page.getByText("No archived chats", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Back to chats" }).click();
  await expect(rows(page)).toHaveCount(2);
});

test("an archive that won't load says so and can be tried again", async ({ page }) => {
  const state = await boot(page, OLD(), { failArchive: true });
  await openList(page);
  await showArchived(page);
  await expect(page.getByText("Couldn't load archived chats", { exact: true })).toBeVisible();
  state.failArchive = false;
  await page.getByRole("button", { name: "Retry", exact: true }).click();
  await expect(rows(page)).toHaveCount(2);
});

test("a pin made here reaches the server that archives chats", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("cave:chat:pinned-sessions", JSON.stringify(["live-2"])));
  const state = await boot(page, []);
  await openList(page);
  await expect.poll(() => state.patches).toEqual([{ id: "live-2", body: { pinned: true } }]);
});

test("a short name still shows the longer opening line on New Chat", async ({ page, isMobile }) => {
  // The page that asks who to chat with lists recent chats across familiars.
  test.skip(isMobile, "a phone picks the familiar in a dialog, which lists no recent chats");
  await boot(page, [], { everyone: true });
  await page.goto("/?mode=chat");
  await expect(page.getByRole("button", { name: `Resume ${OPENING}` })).toBeVisible({ timeout: 45_000 });
});
