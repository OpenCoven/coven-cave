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
  // Only the look of the page goes ahead of it. A browser sends six requests at
  // once, so a later place would wait behind the whole start-up batch.
  const place = asked.indexOf("/api/chat/conversation/s-first");
  expect(place).toBeLessThan(6);
  for (const path of ["/api/projects", "/api/familiars", "/api/sessions/list"]) {
    await expect.poll(() => asked.indexOf(path), { message: path, timeout: 30_000 }).toBeGreaterThan(place);
  }
  release();
  await expect(page.getByText("The demo is ready.")).toBeVisible({ timeout: 30_000 });
});

test("a page without an open chat asks for no chat", async ({ page }) => {
  const asked: string[] = [];
  await openChat(page, "unused", Promise.resolve(), asked);
  await page.evaluate(() => history.replaceState(null, "", "/?mode=home"));
  asked.length = 0;
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect.poll(() => asked.includes("/api/sessions/list"), { timeout: 30_000 }).toBe(true);
  expect(asked.filter((path) => path.startsWith("/api/chat/conversation/"))).toEqual([]);
});
