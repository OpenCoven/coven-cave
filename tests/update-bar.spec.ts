import { expect, test, type Page } from "@playwright/test";
import { holdMilestoneToast } from "./fixtures/inbox-toast";

// #7245: an available Cave update used to be a small pill floating over the
// page. It now has its own row across the top of the window on every page.

async function openWithUpdate(page: Page, path: string) {
  await page.context().addCookies([
    { name: "cave_onboarding_dismissed", value: "1", domain: "127.0.0.1", path: "/" },
  ]);
  await page.addInitScript(() => {
    window.localStorage.setItem("cave:onboarding:dismissed", "1");
    Object.defineProperty(window, "__TAURI_INTERNALS__", {
      configurable: true,
      value: {
        transformCallback: () => 0,
        invoke: async (command: string) =>
          command === "plugin:updater|check"
            ? { rid: 1, currentVersion: "0.2.0", version: "9.9.9", body: "What changed in v9.9.9" }
            : null,
      },
    });
  });
  await page.route("**/api/familiars**", (route) => route.fulfill({ json: { ok: true, familiars: [{ id: "nova", display_name: "Nova", role: "Assistant", status: "active" }] } }));
  await page.route("**/api/sessions/list**", (route) => route.fulfill({ json: { ok: true, sessions: [] } }));
  await page.goto(path);
  const bar = page.getByRole("region", { name: "App update" });
  await expect(bar).toBeVisible({ timeout: 45_000 });
  return bar;
}

const box = async (page: Page, selector: string) => (await page.locator(selector).first().boundingBox())!;

test.describe("app update bar", () => {
  test.describe.configure({ timeout: 120_000 });

  for (const width of [1280, 390]) {
    for (const path of ["/", "/settings", "/dashboard"]) {
      test(`takes its own row across the top of ${path} at ${width}px`, async ({ page }, testInfo) => {
        await page.setViewportSize({ width, height: 800 });
        const bar = await openWithUpdate(page, path);
        await expect(bar).toContainText("Update available — v9.9.9");

        const frame = (await bar.boundingBox())!;
        expect(frame.x).toBe(0);
        expect(frame.y).toBe(0);
        expect(Math.round(frame.width)).toBe(width);
        // It pushes the page down instead of covering it, and the page still
        // ends at the bottom of the window.
        const body = await box(page, ".shell-body");
        expect(body.y).toBeGreaterThanOrEqual(frame.y + frame.height - 1);
        expect(body.y + body.height).toBeLessThanOrEqual(801);
        expect(await page.evaluate(() => document.documentElement.scrollHeight <= window.innerHeight)).toBe(true);
        expect(await bar.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
        // One notice, in one place.
        await expect(page.getByRole("region", { name: "Notifications" })).toHaveCount(0);
        await expect(bar.getByRole("button", { name: "Download update" })).toBeVisible();
        await page.screenshot({ path: testInfo.outputPath("update-bar.png") });
      });
    }
  }

  test("release notes open inside the bar, and dismissing hides that version for good", async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    const bar = await openWithUpdate(page, "/settings");
    const top = (await box(page, ".shell-body")).y;
    const toggle = bar.getByRole("button", { name: "Release notes" });
    await toggle.click();
    await expect(bar.getByRole("region", { name: "Release notes" })).toHaveText("What changed in v9.9.9");
    expect((await box(page, ".shell-body")).y).toBeGreaterThan(top);
    await page.evaluate(async () => {
      document.documentElement.dataset.mode = "light";
      // Colours fade between modes; look only once they have settled.
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      await Promise.allSettled(document.getAnimations().filter((a) => a instanceof CSSTransition).map((a) => a.finished));
    });
    await page.screenshot({ path: testInfo.outputPath("update-bar-light-notes.png") });
    await page.keyboard.press("Escape");
    await expect(toggle).toBeFocused();

    await bar.getByRole("button", { name: "Dismiss" }).click();
    await expect(bar).toHaveCount(0);
    expect((await box(page, ".shell-body")).y).toBeLessThan(top);
    expect(await page.evaluate(() => localStorage.getItem("cave:update:dismissed:9.9.9"))).toBe("1");
  });

  // 960px is the narrowest Cave window, and it uses the compact top bar.
  for (const width of [1280, 960]) {
    test(`pop-ups and menus open below the bar at ${width}px`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 800 });
      const releaseToast = await holdMilestoneToast(page);
      const bar = await openWithUpdate(page, "/");
      const bottom = (await bar.boundingBox())!.height;
      releaseToast();
      const toast = page.locator(".inbox-toast-card").first();
      await expect(toast).toBeVisible({ timeout: 20_000 });
      expect((await toast.boundingBox())!.y).toBeGreaterThanOrEqual(bottom);
      await bar.getByRole("button", { name: "Download update" }).click({ trial: true, timeout: 5_000 });
      await page.screenshot({ path: testInfo.outputPath("update-bar-toast.png") });
      if (width < 1024) {
        await toast.getByRole("button", { name: /Dismiss/ }).click();
        const bell = page.locator(".shell-top .notification-bell button").first();
        await bell.click();
        const menu = page.locator(".notification-bell__popover");
        await expect(menu).toBeVisible();
        const [bellBox, menuBox] = [(await bell.boundingBox())!, (await menu.boundingBox())!];
        expect(menuBox.y).toBeGreaterThanOrEqual(bellBox.y + bellBox.height);
        expect(menuBox.y + menuBox.height).toBeLessThanOrEqual((await box(page, ".mobile-bottom-tabs")).y);
        await page.screenshot({ path: testInfo.outputPath("update-bar-menu.png") });
      }
    });
  }

  test("the bar leaves room for the macOS window buttons and hands that space back to the sidebar", async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    const bar = await openWithUpdate(page, "/settings");
    await page.evaluate(() => { document.documentElement.dataset.tauriTitlebar = ""; });
    const message = (await bar.locator(".shell-banner__message").boundingBox())!;
    // The buttons end 69px from the left edge and 23px from the top one.
    expect(message.x).toBeGreaterThanOrEqual(78);
    expect((await bar.boundingBox())!.height).toBeGreaterThanOrEqual(36);
    await expect(bar).toHaveAttribute("data-tauri-drag-region", "deep");
    expect(await page.locator(".shell-body").evaluate((el) =>
      getComputedStyle(el).getPropertyValue("--shell-lights-clearance").trim())).toBe("0px");
    await page.screenshot({ path: testInfo.outputPath("update-bar-macos.png") });
  });
});
