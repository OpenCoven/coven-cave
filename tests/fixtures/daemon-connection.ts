import type { Page } from "@playwright/test";

export async function installOfflineDaemon(page: Page) {
  await page.route("**/api/daemon/connection**", route => route.fulfill({
    json: { running: false, availability: "offline", reason: "daemon offline", target: { mode: "local" } },
  }));
}
