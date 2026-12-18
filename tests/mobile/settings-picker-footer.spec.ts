import { expect, test } from "@playwright/test";

// #6241: the last row must remain reachable inside a short mobile picker.
test("the last Settings section scrolls into view and opens", async ({ page }) => {
  await page.addInitScript(() => window.localStorage.setItem("cave:onboarding:dismissed", "1"));
  await page.goto("/settings");

  const picker = page.getByRole("navigation", { name: "Settings sections", exact: true });
  const about = picker.getByRole("button", { name: "About", exact: true });
  await expect(picker).toBeVisible({ timeout: 30_000 });
  await about.scrollIntoViewIfNeeded();
  await expect(about).toBeInViewport({ ratio: 1 });
  await about.click();
  await expect(page.getByRole("main", { name: "About" })).toBeVisible();
});
