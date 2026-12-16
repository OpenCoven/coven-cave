import { expect, test, type Page } from "@playwright/test";
import { installCompletedFirstUse } from "./fixtures/first-use";

// These journeys mock API responses, including after a full navigation.
// A production service worker would otherwise bypass those browser routes.
test.use({ serviceWorkers: "block" });

const FAMILIARS = [
  { id: "nova", display_name: "Nova", role: "Orchestrator", status: "active", harness: "codex", icon: "ph:sparkle-fill" },
  { id: "cody", display_name: "Cody", role: "Code familiar", status: "active", harness: "codex", icon: "ph:code-bold" },
];
const PROJECT = { id: "p1", name: "Cave", root: "/repo/cave", access: "write" };
const SESSIONS = [{
  id: "entry-recent",
  title: "Polish the chat experience",
  familiarId: "nova",
  project_root: PROJECT.root,
  harness: "codex",
  status: "idle",
  hasLocalConversation: true,
  archived_at: null,
  created_at: "2026-09-01T12:00:00.000Z",
  updated_at: "2026-09-01T12:00:00.000Z",
}];

async function seed(page: Page, active = true) {
  await page.addInitScript((hasActive) => {
    localStorage.setItem("cave:onboarding:dismissed", "1");
    localStorage.setItem("cave:workspace:project-scope:v1", JSON.stringify("p1"));
    if (hasActive) {
      localStorage.setItem("cave:active-familiar", "nova");
      localStorage.setItem("cave:chat:new-session-defaults:v1:nova", JSON.stringify({ projectId: "p1" }));
    }
  }, active);
  await page.route("**/api/familiars**", (route) => route.fulfill({ json: { ok: true, familiars: FAMILIARS } }));
  await page.route("**/api/projects**", (route) => route.fulfill({ json: { ok: true, projects: [PROJECT] } }));
  await page.route("**/api/sessions/list**", (route) => route.fulfill({ json: { ok: true, sessions: SESSIONS } }));
  await page.route("**/api/board**", (route) => route.fulfill({ json: { ok: true, cards: [] } }));
  await page.route("**/api/inbox**", (route) => route.fulfill({ json: { ok: true, items: [] } }));
  await page.route("**/api/github/review-requests**", (route) => route.fulfill({ json: { ok: true, rows: [] } }));
  await page.route("**/api/chat/conversation/**", (route) => route.fulfill({
    json: { ok: true, conversation: { turns: [] }, context: { task: null, github: [] } },
  }));
  await page.route("**/api/chat/model-state**", (route) => route.fulfill({
    json: { ok: true, state: {
      familiarId: "nova", runtime: null, harness: "codex", effectiveModel: "unknown",
      source: "runtime-default", applicationState: "saved", reason: "e2e",
    } },
  }));
  await installCompletedFirstUse(page, active
    ? { project: PROJECT, familiarIds: ["nova"], actingFamiliarId: "nova", permissionMode: "full", seedWorkspaceScope: true }
    : { project: PROJECT, familiarIds: ["former-familiar"], actingFamiliarId: "former-familiar", repairReason: "familiar" });
}


const chat = (page: Page) => page.locator(".chat-surface");
const message = (page: Page) => page.getByTestId("chat-main").getByRole("textbox", { name: "Message", exact: true });

test("a fresh workspace opens Chat and hides Home from primary navigation and the palette", async ({ page, isMobile }, info) => {
  await seed(page);
  for (const endpoint of ["connection", "status"]) {
    await page.route(`**/api/daemon/${endpoint}**`, route => route.fulfill({
      json: { ok: true, running: true, connected: true, availability: "online", target: { mode: "local" } },
    }));
  }
  await page.goto("/");
  await expect(chat(page)).toBeVisible({ timeout: 30000 });
  await expect(page.locator(".home-composer-root")).toHaveCount(0);
  if (!isMobile) {
    const expand = page.getByRole("button", { name: "Expand navigation", exact: true });
    if (await expand.isVisible()) await expand.click();
  }
  const nav = isMobile
    ? page.getByRole("tablist", { name: "Primary", exact: true })
    : page.getByRole("navigation", { name: "Primary", exact: true }).filter({ visible: true }).first();
  await expect(nav.getByRole(isMobile ? "tab" : "button", { name: /^Chat/ }).first()).toBeVisible();
  await expect(nav.getByRole(isMobile ? "tab" : "button", { name: "Home", exact: true })).toHaveCount(0);
  if (isMobile) {
    const newSession = page.getByRole("button", { name: "New session", exact: true });
    await expect(newSession).toBeVisible();
    await expect.poll(() => newSession.evaluate((button) => {
      const viewport = document.documentElement.clientWidth;
      const bounds = button.getBoundingClientRect();
      return bounds.left >= 0 && bounds.right <= viewport;
    })).toBe(true);
  }
  const dir = process.env.CAVE_CHAT_FIRST_CAPTURE_DIR;
  if (dir) await page.screenshot({ path: `${dir}/chat-landing-${info.project.name}.png`, animations: "disabled" });
  if (!isMobile) {
    await page.keyboard.press("ControlOrMeta+k");
    const palette = page.getByRole("dialog");
    await expect(palette).toBeVisible();
    await expect(palette.getByText("Home", { exact: true })).toHaveCount(0);
  } else {
    await page.getByRole("button", { name: "New session", exact: true }).click();
    await expect(message(page)).toBeEditable();
    if (dir) await page.screenshot({ path: `${dir}/chat-composer-${info.project.name}.png`, animations: "disabled" });
  }
});

test("legacy Home mode keeps the Chat deep link and the old draft is explicitly recoverable", async ({ page, isMobile }) => {
  await seed(page);
  await page.addInitScript(() => {
    if (sessionStorage.getItem("legacy-seeded")) return;
    sessionStorage.setItem("legacy-seeded", "yes");
    localStorage.setItem("cave:familiar:nova:last-surface", "home");
    localStorage.setItem("cave:home-composer-draft:v1", "A saved workspace draft");
  });
  await page.goto("/?mode=home#chat-entry-recent");
  await expect(chat(page)).toBeVisible();
  await expect(page).toHaveURL(/#chat-entry-recent$/);
  await expect(page).not.toHaveURL(/mode=home/);
  expect(await page.evaluate(() => localStorage.getItem("cave:home-composer-draft:v1"))).toBe("A saved workspace draft");
  expect(await page.evaluate(() => localStorage.getItem("cave:familiar:nova:last-surface"))).toBe("home");

  await page.goto("/?mode=home");
  if (isMobile) await page.getByRole("button", { name: "New session", exact: true }).click();
  await page.getByRole("button", { name: "Restore previous workspace draft" }).click();
  await expect(message(page)).toHaveValue("A saved workspace draft");
  expect(await page.evaluate(() => localStorage.getItem("cave:home-composer-draft:v1"))).toBeNull();
});

test("legacy Board task intent uses its actor and project and waits for explicit Send", async ({ page }) => {
  await seed(page);
  const sends: Record<string, unknown>[] = [];
  await page.route("**/api/chat/send", (route) => {
    sends.push(route.request().postDataJSON());
    return route.fulfill({ contentType: "text/event-stream", body: 'data: {"kind":"done","sessionId":"explicit-board-draft"}\n\n' });
  });
  await page.goto("/?mode=board");
  await expect(page.getByRole("heading", { name: "Tasks", exact: true }).first()).toBeVisible();
  await page.evaluate(({ projectRoot }) => window.dispatchEvent(new CustomEvent("cave:navigate-mode", {
    detail: { mode: "home", task: { title: "Review the Board task", projectRoot, familiarId: "nova" } },
  })), { projectRoot: PROJECT.root });
  await expect(message(page)).toHaveValue("Review the Board task");
  expect(sends).toHaveLength(0);
  await message(page).press("Enter");
  await expect.poll(() => sends.length).toBe(1);
  expect(sends[0]).toMatchObject({ familiarId: "nova", projectRoot: PROJECT.root, prompt: "Review the Board task" });
});

test("saved Home split resolves to the existing Chat pane and the first shortcut returns to Chat", async ({ page, isMobile }) => {
  test.skip(isMobile, "Split panes and the numbered keyboard shortcut use desktop shell chrome.");
  await seed(page);
  await page.goto("/?mode=board&split=home");
  await expect(chat(page)).toBeVisible();
  await expect(page.locator(".home-composer-root")).toHaveCount(0);
  const expand = page.getByRole("button", { name: "Expand navigation", exact: true });
  if (await expand.isVisible()) await expand.click();
  const nav = page.getByRole("navigation", { name: "Primary", exact: true }).filter({ visible: true }).first();
  await expect(nav.getByRole("button", { name: /^Tasks/ })).toHaveAttribute("aria-current", "page");
  await page.keyboard.press("ControlOrMeta+1");
  await expect(nav.getByRole("button", { name: /^Chat/ })).toHaveAttribute("aria-current", "page");
  await expect(chat(page)).toBeVisible();
});

test("saved Home split remains separate from the Group Chat pane", async ({ page, isMobile }) => {
  test.skip(isMobile, "The desktop layout can show both split panes at once.");
  await seed(page);
  await page.goto("/?mode=groupchat&split=home");
  const split = page.locator(".split-host__group");
  await expect(split.locator(":scope > [data-panel]")).toHaveCount(2);
  await expect(split.getByRole("button", { name: /^Group chat/, pressed: true })).toBeVisible();
  // The Home pane is a chat surface of its own, still on its conversations.
  await expect(split.getByRole("button", { name: /^Group chat/, pressed: false })).toBeVisible();
  await expect(split.getByRole("tablist", { name: "Chat sections" })).toHaveCount(0);
});
