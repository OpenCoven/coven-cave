import { expect, test } from "@playwright/test";
import { openQuietChat, replyTurn, userTurn } from "./fixtures/chat-quiet";

test.use({ serviceWorkers: "block" });

test("who wrote a reply is one menu away, by keyboard too (#7312)", async ({ page }) => {
  const main = await openQuietChat(page, { turns: [userTurn(), replyTurn("The import now reads each file once.")] });
  await page.route("**/api/chat/conversation/*/attribution**", (route) => route.fulfill({ json: { label: "unverified" } }));
  const reply = main.locator(".cave-linear-turn--assistant").last();
  await expect(reply.getByText("The import now reads each file once.")).toBeVisible();
  await expect(main.getByText("Check who wrote this")).toHaveCount(0);

  const menu = reply.getByRole("button", { name: "More response actions" });
  await menu.focus();
  await page.keyboard.press("Enter");
  const item = page.getByRole("menuitem", { name: "Check who wrote this" });
  await expect(item).toBeVisible();
  // The menu takes focus once it is open; the arrow keys go on from there.
  await expect(page.getByRole("menuitem").first()).toBeFocused();
  for (let step = 0; step < 8 && !(await item.evaluate((node) => node === document.activeElement)); step += 1) await page.keyboard.press("ArrowDown");
  await expect(item).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(reply.getByRole("status").filter({ hasText: "Cave couldn’t confirm who wrote this." })).toBeVisible();
  await expect(reply.getByRole("button", { name: "Check again" })).toBeVisible();
});

test("asking about a collapsed reply opens it to show the answer (#7312)", async ({ page }) => {
  const main = await openQuietChat(page, { turns: [userTurn(), replyTurn("The import now reads each file once.")] });
  await page.route("**/api/chat/conversation/*/attribution**", (route) => route.fulfill({ json: { label: "unverified" } }));
  const reply = main.locator(".cave-linear-turn--assistant").last();
  await reply.getByRole("button", { name: /^Collapse/ }).click();
  await expect(reply.getByText("Response collapsed")).toBeVisible();
  await reply.getByRole("button", { name: "More response actions" }).click();
  await page.getByRole("menuitem", { name: "Check who wrote this" }).click();
  await expect(reply.getByText("Cave couldn’t confirm who wrote this.")).toBeInViewport();
});
