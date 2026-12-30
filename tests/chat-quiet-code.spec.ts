import { expect, test } from "@playwright/test";
import { openQuietChat, replyTurn, userTurn } from "./fixtures/chat-quiet";

test.use({ serviceWorkers: "block" });

const CODE = "```ts\nconst a = 1;\nconst b = 2;\n```\n\n```ts:src/import.ts\nconst c = 3;\nconst d = 4;\n```";

test("a code block is labelled only when the label tells you what you can do (#7312)", async ({ page }) => {
  const main = await openQuietChat(page, { turns: [userTurn(), replyTurn(CODE)] });
  const blocks = main.locator(".cave-code-wrap");
  await expect(blocks).toHaveCount(2);
  await expect(blocks.nth(0).locator(".cave-code-prov")).toHaveCount(0);
  await expect(blocks.nth(1).locator(".cave-code-prov")).toHaveText("file");
  await blocks.nth(0).hover();
  await expect(blocks.nth(0).getByRole("button", { name: "Read this code block" })).toBeVisible();
});
