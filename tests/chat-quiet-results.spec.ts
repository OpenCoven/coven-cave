import { expect, test } from "@playwright/test";
import { openQuietChat, replyTurn, tool, userTurn } from "./fixtures/chat-quiet";

test.use({ serviceWorkers: "block" });

test("a reply's results are one line each, and say how they went once (#7312)", async ({ page }) => {
  const main = await openQuietChat(page, { turns: [userTurn(), replyTurn(
    'Checked.\n\n<coven:result id="types" state="passed" label="Types" />\n<coven:result id="docs" state="failed" label="Links in the docs" />\n<coven:result id="retry" state="failed" label="Failed uploads can be retried" />',
    { tools: [tool("c1", "Bash", { command: "pnpm test:app" }, "1 failed", { status: "error" })] },
  )] });
  const results = main.getByRole("region", { name: "Results" });
  const row = (name: string) => results.getByRole("listitem", { name });

  // The icon and the name share a line; before, the icon had a line of its own.
  for (const name of ["Types — passed", "Links in the docs — failed", "App tests failed"]) {
    await expect(row(name)).toBeVisible();
    const icon = (await row(name).locator("svg").boundingBox())!;
    const text = (await row(name).locator("span").first().boundingBox())!;
    expect(icon.y + icon.height / 2, `${name} is one line`).toBeGreaterThan(text.y);
    expect(icon.y + icon.height / 2, `${name} is one line`).toBeLessThan(text.y + text.height);
  }
  await expect(row("Types — passed")).toHaveText("Types");
  await expect(row("Links in the docs — failed")).toContainText("failed");
  await expect(row("App tests failed")).toHaveText("App tests failed");
  // A name that only contains the word would read as a pass without it.
  await expect(row("Failed uploads can be retried — failed")).toContainText(/retried\s*failed$/);
  // The word belongs to its name, so it follows it instead of sitting at the far edge.
  const parts = row("Links in the docs — failed").locator("span");
  const name = (await parts.first().boundingBox())!;
  expect((await parts.last().boundingBox())!.x - (name.x + name.width)).toBeLessThanOrEqual(12);
});
