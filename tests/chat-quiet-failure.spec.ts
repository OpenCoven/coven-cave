import { expect, test, type Page } from "@playwright/test";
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

/** What each later send asks the server for. */
async function recordSends(page: Page) {
  await page.evaluate(() => {
    const sends: unknown[] = [];
    const native = window.fetch;
    window.fetch = (input, init) => {
      if (String(input).endsWith("/api/chat/send")) sends.push(JSON.parse(String(init?.body)));
      return native(input, init);
    };
    Object.assign(window, { quietSends: sends });
  });
  return () => page.evaluate(() => (window as unknown as { quietSends: { parentTurnId?: string; retryOfTurnId?: string }[] }).quietSends.at(-1));
}

for (const saved of [true, false]) {
  test(`Retry ${saved ? "replaces a failed reply the server saved" : "names no reply when the server saved none"} (#7312)`, async ({ page }) => {
    const main = await openQuietChat(page);
    const lastSend = await recordSends(page);
    await askQuietly(page, main);
    await writeReply(page,
      { kind: "error", code: "runtime_process_failed", message: "Claude Code exited with an error (exit code 1) before returning a response.", harness: "claude" },
      { kind: "done", isError: true, ...(saved ? { persistedTurnId: "failed-reply" } : {}) });
    await main.locator(".cave-chat-error-strip").getByRole("button", { name: "Retry", exact: true }).click();
    // The server decides where it goes. A parent named here could hide what
    // another window sent since.
    await expect.poll(async () => (await lastSend())?.retryOfTurnId ?? null).toBe(saved ? "failed-reply" : null);
    expect((await lastSend())?.parentTurnId).toBeUndefined();
    await expect(main.getByText("Make the import faster.", { exact: true })).toHaveCount(1);
  });
}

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

test("a scheduled reply names no parent, so it can't hide what is sent before it goes (#7312)", async ({ page }) => {
  test.skip(test.info().project.name !== "desktop", "Send later is a desktop control.");
  const main = await openQuietChat(page);
  let scheduled: Record<string, unknown> | undefined;
  await page.route("**/api/chat/scheduled**", (route) => {
    if (route.request().method() === "POST") scheduled = route.request().postDataJSON() as Record<string, unknown>;
    return route.fulfill({ json: { ok: true, items: [] } });
  });
  await main.locator(".cave-composer-input").first().fill("Check the import again.");
  await main.getByRole("button", { name: "Send later and scheduled replies" }).click();
  await page.getByRole("button", { name: "Schedule reply" }).click();
  await expect.poll(() => JSON.stringify(scheduled ?? null)).toContain("Check the import again.");
  expect(JSON.stringify(scheduled)).not.toContain("parentTurnId");
});
