import { expect, test } from "@playwright/test";

// Grouped by project, each project's header in the Chats list is the button
// that folds its chats (#6902), so a phone needs it at full touch size.

const ISO = "2026-09-23T07:00:00.000Z";
const session = (id: string, title: string, root: string) => ({
  id, title, project_root: root, harness: "claude", model: "test", status: "completed", exit_code: null,
  archived_at: null, created_at: ISO, updated_at: ISO, familiarId: "nova", hasLocalConversation: true,
});
const SESSIONS = [
  session("s-1", "Prune the merged worktrees", "/repo"),
  session("s-2", "Worktree and branch cleanup", "/repo"),
  session("s-3", "Optimize the image pipeline", "/other"),
];

test("a project header is a full-size touch target that folds its chats", async ({ page, isMobile }) => {
  test.skip(!isMobile, "phone touch-target contract");
  await page.addInitScript(() => {
    localStorage.setItem("cave:onboarding:dismissed", "1");
    localStorage.setItem("cave:first-use:suppressed", "1");
    localStorage.setItem("cave:active-familiar", "nova");
    localStorage.setItem("cave:workspace:project-scope:v1", "null");
  });
  await page.route("**/api/milestones**", (route) => route.fulfill({ json: { ok: true, awarded: [], keys: [] } }));
  await page.route("**/api/familiars**", (route) => route.fulfill({ json: {
    ok: true, familiars: [{ id: "nova", display_name: "Nova", role: "Orchestrator", status: "active", icon: "ph:sparkle-fill" }],
  } }));
  await page.route("**/api/sessions/list**", (route) => route.fulfill({ json: { ok: true, sessions: SESSIONS } }));
  await page.goto("/?mode=chat");
  await expect(page.locator(".chat-surface")).toBeVisible({ timeout: 30_000 });
  // The surface lands on the new-chat page; leaving Group hands back the list.
  const group = page.locator(".chat-surface .chat-scope-group-btn:visible");
  await group.click();
  await expect(group).toHaveAttribute("aria-pressed", "true");
  await group.click();
  const rows = page.locator(".chat-session-card");
  await expect(rows).toHaveCount(SESSIONS.length, { timeout: 30_000 });

  // A phone keeps grouping in the options menu, beside search (#7312).
  await page.getByRole("button", { name: "Chat view options" }).click();
  await page.locator(".chat-view-options").getByText(/project/i).first().click();
  const header = page.locator(".chat-surface .chat-list-group-toggle").filter({ hasText: /^repo/ });
  await expect(header).toHaveAttribute("aria-expanded", "true");
  expect((await header.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await header.tap();
  await expect(header).toHaveAttribute("aria-expanded", "false");
  await expect(rows).toHaveCount(1);
});
