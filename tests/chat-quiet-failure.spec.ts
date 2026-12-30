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

  // Retry takes the failed attempt's place, so the message isn't there twice.
  await card.getByRole("button", { name: "Retry", exact: true }).click();
  await expect(card).toHaveCount(0);
  await writeReply(page, { kind: "assistant_chunk", text: "It worked this time." }, { kind: "done", sessionId: "quiet-chat" });
  await expect(main.getByText("It worked this time.")).toBeVisible();
  await expect(main.getByText("Make the import faster.", { exact: true })).toHaveCount(1);
  await expect(main.getByText(/· Failed/)).toHaveCount(0);
});

test("a failure card without Retry leaves the reply its own (#7312)", async ({ page }) => {
  const main = await openQuietChat(page);
  await askQuietly(page, main);
  await writeReply(page,
    { kind: "error", code: "harness_usage_limit", message: "Claude Code usage limit reached for claude-sonnet.", harness: "claude", model: "claude-sonnet" },
    { kind: "done", isError: true });
  const card = main.locator(".cave-chat-error-strip");
  await expect(card).toBeVisible();
  await expect(card.getByRole("button", { name: "Retry", exact: true })).toHaveCount(0);
  const reply = main.locator(".cave-linear-turn--assistant").last();
  await expect(reply.getByRole("button", { name: "Retry response" })).toBeVisible();
});

test("closing the failure card gives the reply its Retry back (#7312)", async ({ page }) => {
  const main = await openQuietChat(page);
  await askQuietly(page, main);
  await writeReply(page,
    { kind: "error", code: "runtime_process_failed", message: "Claude Code exited with an error (exit code 1) before returning a response.", harness: "claude" },
    { kind: "done", isError: true });
  const card = main.locator(".cave-chat-error-strip");
  const reply = main.locator(".cave-linear-turn--assistant").last();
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
