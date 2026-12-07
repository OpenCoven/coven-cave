import { expect, test, type Page } from "@playwright/test";
import { setupChatScope } from "./fixtures/chat-scope";

// #5448: opening a thread records its latency span
// (read by the dev perf overlay and the perf store).

const rail = (page: Page) => page.locator('aside[aria-label="Chat threads"] .chat-sidebar');
const spans = (page: Page) => page.evaluate(() => (window as unknown as { __caveSpans: string[] }).__caveSpans);

test("opening a thread records its latency span (#5448)", async ({ page }) => {
  await page.addInitScript(() => {
    (window as unknown as { __caveSpans: string[] }).__caveSpans = [];
    window.addEventListener("cave:perf-measure", (event) => {
      (window as unknown as { __caveSpans: string[] }).__caveSpans.push((event as CustomEvent<{ name: string }>).detail.name);
    });
  });
  await setupChatScope(page);
  await rail(page).locator(".cnav__thread-main").filter({ hasText: "Scope thread A" }).first().click();
  await expect(page.getByTestId("chat-main").getByText("scope-a opened")).toBeVisible({ timeout: 30_000 });
  await expect.poll(() => spans(page)).toContain("chat:thread-open");

});
