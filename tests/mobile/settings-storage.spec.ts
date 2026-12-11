import { expect, test } from "@playwright/test";

import { openStorageSettings } from "../fixtures/settings-storage";

// Lives under tests/mobile/ so the pixel-5 and iphone-13 projects run it.
test.use({ serviceWorkers: "block" });

test.beforeEach(({ isMobile }) => {
  test.skip(!isMobile, "phone-width layout of Settings → Storage");
});

test("Storage fits a phone: names keep the row width and the table scrolls inside its frame", async ({ page }) => {
  await openStorageSettings(page);
  const storage = page.getByRole("group", { name: "Storage", exact: true });
  await storage.scrollIntoViewIfNeeded();
  const chart = storage.getByRole("img", { name: /^Bar chart, storage by area/ });
  await expect(chart).toBeVisible();
  const box = await storage.boundingBox();
  const viewport = page.viewportSize();
  expect(box && viewport && box.x + box.width <= viewport.width + 1).toBeTruthy();

  await storage.getByRole("button", { name: /Data table/ }).click();
  await expect(storage.getByRole("columnheader", { name: "Last changed" })).toBeAttached();
  const pageOverflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(pageOverflow).toBeLessThanOrEqual(1);
});
