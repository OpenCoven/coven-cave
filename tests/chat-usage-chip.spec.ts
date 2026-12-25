import { expect, test } from "@playwright/test";

import { EMPTY_SNAPSHOT, LIMITED_SNAPSHOT, UNLIMITED_SNAPSHOT, openUsageChipChat } from "./fixtures/chat-usage-chip";

// #6734 C1: the header's usage chip shows whenever this month has usage and
// opens tokens per day; plan meters appear only when local limits are set.

test.describe("Chat usage chip", () => {
  test.skip(({ isMobile }) => isMobile, "desktop header; phones are covered in tests/mobile");
  test.use({ viewport: { width: 1440, height: 900 } });

  test("without limits, the chip states the month's tokens and opens tokens per day", async ({ page }) => {
    await openUsageChipChat(page, UNLIMITED_SNAPSHOT);
    const chip = page.getByRole("button", { name: "520k tok this month" });
    await expect(chip).toHaveAttribute("aria-expanded", "false");
    await chip.click();
    await expect(chip).toHaveAttribute("aria-expanded", "true");
    const pop = page.getByRole("dialog", { name: "Usage this month" });
    await expect(pop).toBeVisible();
    await expect(pop.getByRole("meter")).toHaveCount(0);
    await expect(pop.getByRole("img", {
      name: "Area chart, tokens per day this month, 4 days, 3 with use, total 520k tokens, most on June 3 with 340k tokens.",
    })).toBeVisible({ timeout: 30_000 });
    await expect(pop).toContainText("resets July 1");
    // The open chip is the popover's anchor, so the hover reveal keeps it shown.
    await page.mouse.move(0, 0);
    await expect(chip).toHaveCSS("opacity", "1");
    // The chart spans the popover's content width.
    const chartWidth = await pop.locator(".recharts-surface").evaluate((svg) => svg.getBoundingClientRect().width);
    const bodyWidth = await pop.locator(".chat-usage-pop__body").evaluate((el) => el.clientWidth);
    expect(chartWidth).toBeGreaterThan(bodyWidth - 40);

    await pop.getByRole("button", { name: /Data table/ }).click();
    const rows = pop.getByRole("row");
    await expect(rows).toHaveCount(4); // header + three days with use
    await expect(rows.nth(1)).toContainText("June 1");
    await expect(rows.nth(2)).toContainText("June 3");
    await expect(rows.nth(2)).toContainText("340k tok");

    await page.keyboard.press("Escape");
    await expect(pop).toBeHidden();
    await expect(chip).toBeFocused();
  });

  test("with limits, the popover adds one meter per limit", async ({ page }) => {
    await openUsageChipChat(page, LIMITED_SNAPSHOT);
    const chip = page.getByRole("button", { name: /^Team 52%/ });
    await chip.click();
    const pop = page.getByRole("dialog", { name: "Usage this month" });
    const meters = pop.getByRole("meter");
    await expect(meters).toHaveCount(2);
    await expect(meters.nth(0)).toHaveAttribute("aria-valuetext", "520k of 1M tok · 52%");
    await expect(meters.nth(1)).toHaveAttribute("aria-valuetext", "$3.40 of $10.00 · 34%");
  });

  test("with nothing used and no limits, there is no chip", async ({ page }) => {
    await openUsageChipChat(page, EMPTY_SNAPSHOT);
    await expect(page.locator(".cave-chat-meta-line__provenance")).toBeAttached();
    await expect(page.locator(".chat-usage-chip")).toHaveCount(0);
  });
});

// The meta line, and so the chip, is part of the header from 768px up; phones
// use the compact header, which has never carried plan usage.
test.describe("Chat usage chip in a narrow window", () => {
  test.skip(({ isMobile }) => isMobile, "desktop header");
  test.use({ viewport: { width: 800, height: 700 } });

  test("the popover fits the window with the chart drawn", async ({ page }) => {
    await openUsageChipChat(page, LIMITED_SNAPSHOT);
    await page.getByRole("button", { name: /^Team 52%/ }).click();
    const pop = page.getByRole("dialog", { name: "Usage this month" });
    await expect(pop.getByRole("img", { name: /^Area chart, tokens per day this month/ })).toBeVisible({ timeout: 30_000 });
    const box = (await pop.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(800);
    expect(box.y + box.height).toBeLessThanOrEqual(700);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });
});
