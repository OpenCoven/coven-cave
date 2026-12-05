import type { Page } from "@playwright/test";

export async function openPrimaryDestination(page: Page, name: string) {
  if (await page.evaluate(() => matchMedia("(max-width: 1023px)").matches)) {
    await page.getByRole("button", { name: /^Open navigation/ }).click();
  }
  await page.getByRole("navigation", { name: "Primary", exact: true }).getByRole("button", { name, exact: true }).click();
}
