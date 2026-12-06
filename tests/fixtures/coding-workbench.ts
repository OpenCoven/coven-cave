import { expect, type Page } from "@playwright/test";

export async function switchWorkbenchSession(page: Page, id: string, allLocal = false) {
  if (await page.getByTestId("code-workbench").isVisible()) {
    await page.locator(".code-picker__trigger:visible").click();
    const picker = page.getByRole("dialog", { name: "Switch session" });
    if (allLocal) await picker.getByRole("button", { name: /^All local/ }).click();
    await picker.locator(`[data-code-session-id="${id}"]`).click();
  } else {
    const list = page.getByRole("navigation", { name: "Coding sessions" });
    await list.locator(`[data-code-session-id="${id}"]`).click();
    await page.getByRole("button", { name: "Open workbench", exact: true }).click();
  }
}

export async function openDesk(page: Page) {
  await page.goto("/?mode=code", { waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: "Open workbench", exact: true }).click();
  const desk = page.getByTestId("code-workbench");
  await expect(desk).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("code-workbench-tree")).toBeVisible({ timeout: 30_000 });
  return desk;
}
