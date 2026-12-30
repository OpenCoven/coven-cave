import { expect, test } from "@playwright/test";
import { openQuietChat, quietSession } from "./fixtures/chat-quiet";

test.use({ serviceWorkers: "block" });

test("an empty chats page rests on its title and one action (#7312)", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await openQuietChat(page, { path: "/?mode=chat", sessions: [] });
  const list = page.locator(".chat-list-surface");
  await expect(list.getByText("No chats yet")).toBeVisible({ timeout: 45_000 });
  await expect(list.getByRole("button", { name: "New chat" })).toHaveCount(1);
  await expect(list.getByRole("searchbox")).toHaveCount(0);
  await expect(list.getByRole("group", { name: "Filter chats by status" })).toHaveCount(0);
  await expect(list.getByText(/session/i)).toHaveCount(0);
  // Archived chats stay reachable with nothing else on the page.
  const archived = list.getByRole("button", { name: "Archived chats" });
  const options = list.getByRole("button", { name: "Chat view options" });
  if (await page.evaluate(() => matchMedia("(hover: none) and (pointer: coarse)").matches)) {
    expect((await archived.boundingBox())!.height).toBeGreaterThanOrEqual(43.5);
    const box = (await options.boundingBox())!;
    expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(43.5);
  }
  // Flow runs has no other way in, and automations run without any chats.
  await options.click();
  await page.getByRole("menuitem", { name: "Flow runs" }).click();
  const runs = page.getByRole("dialog");
  await expect(runs).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(runs).toHaveCount(0);
  await archived.click();
  await expect(list.getByRole("button", { name: "Back to chats" })).toBeVisible();
});

test("a familiar without chats isn't a first run (#7312)", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await openQuietChat(page, { path: "/?mode=chat", sessions: [quietSession({ familiarId: "sage" })] });
  const list = page.locator(".chat-list-surface");
  await expect(list.getByText("No chats match these filters")).toBeVisible({ timeout: 45_000 });
  await expect(list.getByText("No chats yet")).toHaveCount(0);
});

test("with chats, the page counts and filters chats (#7312)", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await openQuietChat(page, { path: "/?mode=chat", sessions: [quietSession(), quietSession({ id: "older", title: "Report totals" })] });
  const list = page.locator(".chat-list-surface");
  await expect(list.getByText("2 chats", { exact: true })).toBeVisible({ timeout: 45_000 });
  await list.getByRole("searchbox", { name: "Filter chats" }).fill("report");
  await expect(list.getByText("Report totals")).toBeVisible();
  await expect(list.getByText("Faster import")).toHaveCount(0);
});

test("a finished chat's row has no status badge, and still says so to a screen reader (#7312)", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await openQuietChat(page, { path: "/?mode=chat", sessions: [quietSession(), quietSession({ id: "broken", title: "Report totals", status: "failed" })] });
  const rows = page.locator(".chat-session-card");
  const done = rows.filter({ hasText: "Faster import" });
  await expect(done).toBeVisible({ timeout: 45_000 });
  await expect(done.locator(".ui-session-pill")).toHaveCount(0);
  await expect(done.getByText("Completed", { exact: true })).toHaveCount(1);
  await expect(rows.filter({ hasText: "Report totals" }).locator(".ui-session-pill")).toContainText(/failed/i);
});
