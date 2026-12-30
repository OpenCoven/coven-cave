import { expect, test } from "@playwright/test";
import { openQuietChat, quietSession } from "./fixtures/chat-quiet";

test.use({ serviceWorkers: "block" });

test("a new chat offers past work without a switch that has one choice (#7312)", async ({ page }) => {
  const main = await openQuietChat(page, { path: "/?mode=chat", sessions: [quietSession(), quietSession({ id: "older", title: "Report totals" })] });
  if (test.info().project.name !== "desktop") await page.getByRole("button", { name: /^New (chat|session)$/ }).first().click();
  const work = main.getByRole("region", { name: "Start from existing work" });
  await expect(work.getByRole("group", { name: "Chats" }).getByRole("button", { name: /Faster import/ })).toBeVisible({ timeout: 45_000 });
  await expect(work.getByRole("tab")).toHaveCount(0);
  await expect(work.getByText("Chats 2", { exact: true })).toBeVisible();
  await work.getByRole("button", { name: /Faster import/ }).focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/quiet-chat/);
});
