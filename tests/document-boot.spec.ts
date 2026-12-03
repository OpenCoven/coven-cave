import { expect, test } from "@playwright/test";

test.use({ serviceWorkers: "block" });

test("the document applies appearance and initializes the sidecar bridge before hydration", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("coven-mode", "light"));
  await page.route(url => url.pathname.startsWith("/_next/") && url.pathname.endsWith(".js"), route => route.abort());
  await page.goto("/?mode=home");
  const boot = await page.evaluate(() => ({
    ids: [...document.head.querySelectorAll("#cave-preferences-bootstrap, #theme-init, #sidecar-auth-bridge")].map(el => el.id),
    mode: document.documentElement.dataset.mode,
    bridge: Object.hasOwn(window, "__COVEN_CAVE_SIDECAR_AUTH_REQUIRED__"),
    preferences: Object.hasOwn(window, "__COVEN_CAVE_PREFERENCES__"),
  }));
  expect(boot).toEqual({
    ids: ["cave-preferences-bootstrap", "theme-init", "sidecar-auth-bridge"],
    mode: "light", bridge: true, preferences: true,
  });
});
