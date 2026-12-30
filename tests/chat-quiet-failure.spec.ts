import { expect, test } from "@playwright/test";
import { askQuietly, openQuietChat, replyTurn, userTurn, writeReply } from "./fixtures/chat-quiet";

test.use({ serviceWorkers: "block" });

test("a failed reply has one Retry, and the header never ticks it off (#7312)", async ({ page }) => {
  const main = await openQuietChat(page);
  await askQuietly(page, main);
  await writeReply(page,
    { kind: "error", code: "runtime_process_failed", message: "Claude Code exited with an error (exit code 1) before returning a response.", harness: "claude" },
    { kind: "done", isError: true });
  const card = main.locator(".cave-chat-error-strip");
  await expect(card).toBeVisible();
  const reply = main.locator(".cave-linear-turn--assistant").last();
  await expect(reply.getByText("Failed", { exact: false }).first()).toBeVisible();
  await expect(card.getByRole("button", { name: "Retry", exact: true })).toBeVisible();
  await expect(reply.getByRole("button", { name: /Retry/ })).toHaveCount(0);
  await expect(reply.getByText("Response interrupted")).toHaveCount(0);

  const summary = main.getByRole("button", { name: "Run summary", exact: true });
  await expect(summary).toHaveAccessibleDescription(/Last run failed/);
  await expect(main.locator(".cave-run-activity")).toHaveClass(/is-issue/);

  // Closing the card must not take the only way on with it.
  await card.getByRole("button", { name: /Dismiss|Close/ }).click();
  await expect(card).toHaveCount(0);
  await expect(reply.getByRole("button", { name: "Retry response" })).toBeVisible();
});

test("a reply that broke off keeps its text and says where it stopped (#7312)", async ({ page }) => {
  const main = await openQuietChat(page, { turns: [userTurn(), replyTurn("The first half of the answer", { isError: true, lifecycle: "failed" })] });
  const reply = main.locator(".cave-linear-turn--assistant").last();
  await expect(reply.getByText("The first half of the answer")).toBeVisible();
  await expect(reply.getByText("Response interrupted")).toBeVisible();
  await expect(reply.getByRole("button", { name: "Retry response" })).toHaveCount(1);
});
