import { expect, test } from "@playwright/test";
import { openQuietChat, replyTurn, tool, userTurn } from "./fixtures/chat-quiet";

test.use({ serviceWorkers: "block", timezoneId: "UTC" });

test("a call's details say which familiar used it, and when (#7172)", async ({ page }) => {
  const main = await openQuietChat(page, { turns: [userTurn(), replyTurn("Two are open.", { tools: [
    tool("m1", "mcp__github__list_issues", { state: "open" }, "[{\"number\":12,\"title\":\"Import is slow\"}]"),
  ] })] });
  const card = main.locator(".cave-tool-block").first();
  await card.locator("button.ui-disclosure__trigger").first().click();
  await card.getByRole("button", { name: /Details/ }).click();
  await expect(card.getByText(/^Called by Nova, 12\.01 9:30 AM\.$/)).toBeVisible();
});
