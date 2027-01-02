import { expect, test } from "@playwright/test";
import { installCompletedFirstUse } from "./fixtures/first-use";

test.beforeEach(async ({ page }) => {
  // This suite starts after installation. The server and client both restore this preference.
  await page.context().addCookies([{ name: "cave_onboarding_dismissed", value: "1", domain: "127.0.0.1", path: "/" }]);
  await page.addInitScript(() => localStorage.setItem("cave:onboarding:dismissed", "1"));
});

test("the Browser rail remembers its visibility and lets the keyboard switch between open tabs", async ({ page }) => {
  await installCompletedFirstUse(page, {
    project: { id: "browser-project", name: "Workspace", root: "/tmp/browser-project" },
    familiarIds: ["nova"],
    actingFamiliarId: "nova",
  });
  await page.goto("/?mode=browser");
  await page.getByRole("button", { name: "Show sites" }).click();
  const list = page.getByRole("tablist", { name: "Open tabs" });
  const tabs = list.getByRole("tab");
  await expect(tabs).toHaveCount(0);
  const add = page.getByRole("button", { name: "New tab", exact: true });
  await add.click();
  await add.click();
  await expect(tabs).toHaveCount(2);
  await expect(tabs.last()).toHaveAttribute("aria-selected", "true");
  await tabs.last().focus();
  await page.keyboard.press("Home");
  await expect(tabs.first()).toBeFocused();
  await expect(tabs.first()).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("tabpanel", { name: "OpenCoven", exact: true })).toBeVisible();
  await page.keyboard.press("ArrowUp");
  await expect(tabs.last()).toBeFocused();
  await expect(tabs.last()).toHaveAttribute("aria-selected", "true");
  await page.getByRole("button", { name: "Hide sites" }).click();
  await page.reload();
  await expect(page.getByRole("button", { name: "Show sites" })).toHaveAttribute("aria-expanded", "false");
  await page.getByRole("button", { name: "Show sites" }).click();
  await expect(tabs).toHaveCount(2);
});

test("the Browser stays on its page when asked to open Cave itself", async ({ page }) => {
  await installCompletedFirstUse(page, {
    project: { id: "browser-project", name: "Workspace", root: "/tmp/browser-project" },
    familiarIds: ["nova"],
    actingFamiliarId: "nova",
  });
  await page.goto("/?mode=browser");
  const address = page.getByRole("textbox", { name: "Address bar" });
  await expect(address).not.toHaveValue("");
  const before = await address.inputValue();
  await address.fill(new URL("/settings", page.url()).toString());
  await address.press("Enter");
  const message = page.getByRole("status").filter({ hasText: "The Browser can't open Cave itself" });
  await expect(message).toBeVisible();
  await expect(address).toHaveValue(before);
  await expect(page.getByTitle("Browser", { exact: true })).not.toHaveAttribute("src", /\/settings$/);
  await message.getByRole("button", { name: "Dismiss message" }).click();
  await expect(message).toHaveCount(0);
});
