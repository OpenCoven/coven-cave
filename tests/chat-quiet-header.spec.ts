import { expect, test } from "@playwright/test";
import { askQuietly, openQuietChat, replyTurn, userTurn, writeReply } from "./fixtures/chat-quiet";

test.use({ serviceWorkers: "block" });

test("a finished chat's header rests: no badge, and no missing detail until you look (#7312)", async ({ page }) => {
  const main = await openQuietChat(page, { turns: [userTurn(), replyTurn("The import now reads each file once.")] });
  const header = main.locator(".cave-chat-header-row");
  await expect(main.getByText("The import now reads each file once.")).toBeVisible();
  await expect(header.locator(".ui-session-pill")).toHaveCount(0);

  // What the runtime didn't record is still there: on hover here, and in words
  // in the run summary on every device.
  if (test.info().project.name === "desktop") {
    const provenance = header.locator(".cave-chat-meta-line__provenance");
    await page.mouse.move(0, 0);
    await expect(provenance).toHaveCSS("opacity", "0");
    await header.hover();
    await expect(provenance).toHaveCSS("opacity", "1");
    await expect(provenance).toContainText("runtime not recorded");
  }
  await main.getByRole("button", { name: "Run summary", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Run details" }).getByText("Cave has no record of which runtime version or model wrote this.")).toBeVisible();
});

test("a running reply still wears its badge, and drops it when done (#7312)", async ({ page }) => {
  const main = await openQuietChat(page);
  await askQuietly(page, main);
  await writeReply(page, { kind: "assistant_chunk", text: "Reading the import." });
  const badge = main.locator(".cave-chat-header-row .ui-session-pill");
  await expect(badge).toHaveAttribute("data-state", "running");
  const height = () => main.locator(".cave-chat-header-row").evaluate((row) => Math.round(row.getBoundingClientRect().height));
  const live = await height();
  await writeReply(page, { kind: "done", sessionId: "quiet-chat" });
  await expect(badge).toHaveCount(0);
  expect(await height(), "the header keeps its height").toBe(live);
});
