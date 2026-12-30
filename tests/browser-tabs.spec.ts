import { expect, test } from "@playwright/test";
import { installCompletedFirstUse } from "./fixtures/first-use";

test.beforeEach(async ({ page }) => {
  // This suite starts after installation. The server and client both restore this preference.
  await page.context().addCookies([{ name: "cave_onboarding_dismissed", value: "1", domain: "127.0.0.1", path: "/" }]);
  await page.addInitScript(() => localStorage.setItem("cave:onboarding:dismissed", "1"));
});

test("tabs open from the count in the address field and move with the keyboard", async ({ page }) => {
  await installCompletedFirstUse(page, {
    project: { id: "browser-project", name: "Workspace", root: "/tmp/browser-project" },
    familiarIds: ["nova"],
    actingFamiliarId: "nova",
  });
  await page.route("https://*.test/**", (route) => route.fulfill({ contentType: "text/html", body: "<title>Page</title>" }));
  await page.goto("/?mode=browser");
  const address = page.getByRole("textbox", { name: "Address bar" });
  await expect(page.getByText("Where to?")).toBeVisible();
  await expect(page.getByRole("button", { name: /open tab/ })).toHaveCount(0);
  await address.fill("one.test");
  await address.press("Enter");
  await expect(page.getByRole("button", { name: "1 open tab" })).toHaveAttribute("aria-expanded", "false");
  await page.getByRole("button", { name: "More Browser actions" }).click();
  await page.getByRole("menuitem", { name: "New tab" }).click();
  await address.fill("two.test");
  await address.press("Enter");

  await page.getByRole("button", { name: "2 open tabs" }).click();
  const tabs = page.getByRole("tablist", { name: "Open tabs" }).getByRole("tab");
  await expect(tabs).toHaveCount(2);
  await expect(tabs.last()).toHaveAttribute("aria-selected", "true");
  await tabs.last().focus();
  await page.keyboard.press("ArrowUp");
  await expect(tabs.first()).toBeFocused();
  await expect(tabs.last(), "moving does not load a page").toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Enter");
  await expect(address).toHaveValue("https://one.test/");
  await expect(tabs).toHaveCount(0);

  await page.reload();
  await page.getByRole("button", { name: "2 open tabs" }).click();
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
  await page.route("https://one.test/**", (route) => route.fulfill({ contentType: "text/html", body: "One" }));
  await address.fill("one.test");
  await address.press("Enter");
  await expect(address).toHaveValue("https://one.test/");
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
