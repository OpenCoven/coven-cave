import { expect, test, type Page } from "@playwright/test";

// Two searches that walk backwards through text used to start again at the
// first character for ever, which froze the whole page: one when a reply began
// with a card's marker, one when a slash command had a second line.

const ISO = "2026-08-15T12:00:00.000Z";
const SESSION = {
  id: "s-freeze",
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

async function openChat(page: Page, reply: string) {
  await page.addInitScript(() => {
    localStorage.setItem("cave:active-familiar", "nova");
    localStorage.setItem("cave:familiar:nova:last-surface", "chat");
    localStorage.setItem("cave:onboarding:dismissed", "1");
  });
  await page.route("**/api/familiars**", (route) =>
    route.fulfill({ json: { ok: true, familiars: [{ id: "nova", display_name: "Nova", role: "Orchestrator", status: "active", icon: "ph:sparkle-fill" }] } }),
  );
  await page.route("**/api/sessions/list**", (route) => route.fulfill({ json: { ok: true, sessions: [SESSION] } }));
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
  await page.goto("/?mode=chat#chat-s-freeze", { waitUntil: "domcontentloaded" });
}

test("a reply that begins with a page card opens", async ({ page }) => {
  await openChat(page, '<coven:preview url="http://127.0.0.1:3000/demo" title="Routing demo" />\n\nThe demo is ready.');
  await expect(page.getByText("The demo is ready.")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText("127.0.0.1:3000/demo").first()).toBeVisible();
  await expect(page.getByText("<coven:preview")).toHaveCount(0);
});

test("a slash command with a second line keeps the page alive", async ({ page }) => {
  await openChat(page, "The demo is ready.");
  await expect(page.getByText("The demo is ready.")).toBeVisible({ timeout: 30_000 });
  const box = page.getByTestId("chat-main").getByRole("textbox", { name: "Message", exact: true });
  await box.click();
  await page.keyboard.type("/save");
  await page.keyboard.press("Shift+Enter");
  await page.keyboard.type("and a second line");
  await expect(box).toHaveValue("/save\nand a second line");
});
