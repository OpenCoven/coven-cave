import { expect, test, type Page } from "@playwright/test";

// Opening a page on a chat starts some twenty requests. The chat's own text is
// the one a person is waiting for, so it goes first, without waiting for the
// list of chats.

const ISO = "2026-08-15T12:00:00.000Z";
const SESSION = {
  id: "s-first",
  title: "Routing demo",
  status: "idle",
  project_root: "/tmp/coven-cave",
  harness: "claude",
  familiarId: "nova",
  model: "test",
  runtime: "local:/tmp/coven-cave",
  exit_code: null,
  archived_at: null,
  attention: { state: "none", since: null, reason: null },
  created_at: ISO,
  updated_at: ISO,
};

async function openChat(page: Page, reply: string, listReady: Promise<void>, asked: string[]) {
  await page.addInitScript(() => {
    localStorage.setItem("cave:active-familiar", "nova");
    localStorage.setItem("cave:familiar:nova:last-surface", "chat");
    localStorage.setItem("cave:onboarding:dismissed", "1");
  });
  await page.route("**/api/familiars**", (route) =>
    route.fulfill({ json: { ok: true, familiars: [{ id: "nova", display_name: "Nova", role: "Orchestrator", status: "active", icon: "ph:sparkle-fill" }] } }),
  );
  await page.route("**/api/sessions/list**", async (route) => {
    await listReady;
    await route.fulfill({ json: { ok: true, sessions: [SESSION] } });
  });
  page.on("request", (request) => {
    const { pathname } = new URL(request.url());
    if (pathname.startsWith("/api/")) asked.push(pathname);
  });
  await page.route("**/api/chat/conversation/**", (route) =>
    route.fulfill({
      json: {
        ok: true,
        conversation: {
          activeLeafId: "a-1",
          turns: [
            { id: "u-1", parentId: null, role: "user", text: "Show me the demo.", createdAt: ISO },
            { id: "a-1", parentId: "u-1", role: "assistant", text: reply, createdAt: ISO },
          ],
        },
      },
    }),
  );
  await page.goto("/?mode=chat#chat-s-first", { waitUntil: "domcontentloaded" });
}

test("the open chat's text is asked for first", async ({ page }) => {
  let release = () => {};
  const listReady = new Promise<void>((resolve) => { release = resolve; });
  const asked: string[] = [];
  await openChat(page, "The demo is ready.", listReady, asked);

  // The list of chats is still on its way.
  await expect.poll(() => asked.includes("/api/chat/conversation/s-first"), { timeout: 30_000 }).toBe(true);
  // Only the page's own reads, made before the workspace mounts, go ahead of
  // it: its look and the old-Home check. How many of them arrive first varies.
  const place = asked.indexOf("/api/chat/conversation/s-first");
  const PAGE_READS = new Set(["/api/preferences", "/api/preferences/backdrop", "/api/theme", "/api/profile", "/api/profile/avatar", "/api/cave-home-migration"]);
  expect(asked.slice(0, place).filter((path) => !PAGE_READS.has(path))).toEqual([]);
  for (const path of ["/api/projects", "/api/familiars", "/api/sessions/list"]) {
    await expect.poll(() => asked.indexOf(path), { message: path, timeout: 30_000 }).toBeGreaterThan(place);
  }
  release();
  await expect(page.getByText("The demo is ready.")).toBeVisible({ timeout: 30_000 });
});

test("a page without an open chat asks for no chat before the list of chats", async ({ page }) => {
  // Once the list arrives, Chat resumes the last chat and reads it. That read
  // is meant to wait for the list, so the list is held: until it answers,
  // nothing may ask for a chat.
  let release = () => {};
  const listReady = new Promise<void>((resolve) => { release = resolve; });
  const asked: string[] = [];
  await openChat(page, "unused", listReady, asked);
  // Let the first page finish its own start-up, so none of it is counted below.
  for (const path of ["/api/chat/conversation/s-first", "/api/sessions/list"]) {
    await expect.poll(() => asked.includes(path), { message: path, timeout: 30_000 }).toBe(true);
  }
  await page.evaluate(() => history.replaceState(null, "", "/?mode=home"));
  asked.length = 0;
  await page.reload({ waitUntil: "domcontentloaded" });
  for (const path of ["/api/projects", "/api/familiars", "/api/sessions/list"]) {
    await expect.poll(() => asked.includes(path), { message: path, timeout: 30_000 }).toBe(true);
  }
  expect(asked.filter((path) => path.startsWith("/api/chat/conversation/"))).toEqual([]);
  release();
});
