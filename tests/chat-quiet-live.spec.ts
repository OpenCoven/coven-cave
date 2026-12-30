import { expect, test } from "@playwright/test";
import { askQuietly, openQuietChat, writeReply } from "./fixtures/chat-quiet";

test.use({ serviceWorkers: "block" });

test("a running reply has one Stop button, and one short hint in the message box (#7312)", async ({ page }) => {
  const main = await openQuietChat(page);
  await askQuietly(page, main);
  // Before the first word there is one status and one timer, on the reply.
  const reply = main.locator(".cave-linear-turn--assistant").last();
  await expect(reply.getByRole("status")).toHaveText(["Nova · Thinking"]);
  await expect(reply.getByText(/^\d+(\.\d+)?(ms|s)$/)).toHaveCount(1);
  // The transcript is busy while a reply is written, so screen readers may skip
  // it. One status outside it says the reply started.
  await expect(reply.locator("xpath=ancestor::*[@aria-busy='true']")).toHaveCount(1);
  const header = main.locator(".cave-chat-meta-line__meta[role=status][aria-live=polite]");
  await expect(header).toHaveCount(1);
  await expect(header.locator("xpath=ancestor::*[@aria-busy='true']")).toHaveCount(0);
  await writeReply(page, { kind: "assistant_chunk", text: "Reading the import." });
  await expect(main.getByText("Reading the import.")).toBeVisible();

  const stop = main.getByRole("button", { name: /stop|cancel/i }).filter({ visible: true });
  await expect(stop).toHaveCount(1);
  await expect(stop).toHaveText("Stop");
  if (test.info().project.name !== "desktop") expect((await stop.boundingBox())!.height, "easy to tap").toBeGreaterThanOrEqual(44);
  // The keyboard's row of actions adds no second Stop or Retry. A desktop browser can't
  // raise the keyboard, so set what it sets.
  if (test.info().project.name !== "desktop") {
    const chat = main.locator(".cave-chat-linear");
    await chat.evaluate((section) => section.setAttribute("data-keyboard-open", "true"));
    await expect(chat.locator(".cave-mobile-action-strip")).toBeVisible();
    await expect(stop).toHaveCount(1);
    await expect(chat.locator(".cave-mobile-action-strip").getByRole("button", { name: "Retry" })).toHaveCount(0);
    await chat.evaluate((section) => section.removeAttribute("data-keyboard-open"));
  }
  await expect(main.getByText(/esc to cancel|esc · stop/i)).toHaveCount(0);
  const box = main.locator(".cave-composer-input").first();
  await expect(box).toHaveAttribute("placeholder", "Message Nova, sent after this reply…");

  // A finished reply reads the same time in its own row and in the header.
  await writeReply(page, { kind: "done", sessionId: "quiet-chat", durationMs: 14_300 });
  await expect(stop).toHaveCount(0);
  await expect(main.getByText(/Completed in \d+s/).last()).toBeVisible();
  await expect(box).toHaveAttribute("placeholder", "Message Nova…");
});

test("Escape still stops a running reply (#7312)", async ({ page }) => {
  const main = await openQuietChat(page);
  await askQuietly(page, main);
  await writeReply(page, { kind: "assistant_chunk", text: "Reading the import." });
  await expect(main.getByRole("button", { name: "Stop response" })).toBeVisible();
  await main.locator(".cave-composer-input").first().focus();
  await page.keyboard.press("Escape");
  await expect(main.getByRole("button", { name: "Stop response" })).toHaveCount(0);
});
