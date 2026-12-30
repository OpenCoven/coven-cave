import { expect, test } from "@playwright/test";
import { openQuietChat, replyTurn, tool, userTurn } from "./fixtures/chat-quiet";

test.use({ serviceWorkers: "block", timezoneId: "UTC" });

const calls = { tools: [tool("m1", "mcp__github__list_issues", { state: "open" }, "[{\"number\":12,\"title\":\"Import is slow\"}]")] };
const answeredBy = (familiarId: string) => ({ responseMetadata: { familiarId, harness: "claude", model: "claude-sonnet", runtime: "local" } });

// The chat is open under Nova each time.
for (const [who, extra, line] of [
  ["the familiar this chat is open under", answeredBy("nova"), /^Called by Nova, 12\.01 9:30 AM\.$/],
  ["the familiar that answered, not the one the chat moved to", answeredBy("sage"), /^Called by Sage, 12\.01 9:30 AM\.$/],
  ["nobody, when the familiar that answered is gone", answeredBy("removed"), /^Called 12\.01 9:30 AM\.$/],
  ["nobody, when the reply didn't record it", {}, /^Called 12\.01 9:30 AM\.$/],
] as const) {
  test(`a call's details name ${who} (#7172)`, async ({ page }) => {
    const main = await openQuietChat(page, { turns: [userTurn(), replyTurn("Two are open.", { ...calls, ...extra })] });
    const card = main.locator(".cave-tool-block").first();
    await card.locator("button.ui-disclosure__trigger").first().click();
    await card.getByRole("button", { name: /Details/ }).click();
    await expect(card.getByText(line)).toBeVisible();
  });
}
