import { expect, test } from "@playwright/test";
import { setup, openThread } from "./chat-context-fixture";
import { openChatFilter } from "./fixtures/chat-filter";

const bar = (page: import("@playwright/test").Page) => page.locator(".workspace-titlebar-context");
test("Chat and Tasks share familiar selection in both directions", async ({ page }) => {
  await setup(page);
  const navigation = page.getByRole("navigation", { name: "Primary", exact: true });
  await navigation.getByRole("button", { name: "Chat", exact: true }).click();
  await expect(page.locator(".chat-surface")).toBeVisible();
  await bar(page).getByRole("button", { name: /^Switch familiar/ }).click();
  await page.getByRole("option").filter({ hasText: "Cody" }).click();
  await navigation.getByRole("button", { name: "Tasks", exact: true }).click();
  await expect(bar(page).getByRole("button", { name: /Switch project/ })).toHaveCount(0);
  await expect(bar(page).getByRole("button", { name: /Switch familiar — current: Cody/ })).toBeVisible();
  await bar(page).getByRole("button", { name: /^Switch familiar/ }).click();
  await page.getByRole("option").filter({ hasText: "Sage" }).click();
  await navigation.getByRole("button", { name: "Chat", exact: true }).click();
  await expect(bar(page).getByRole("button", { name: /Switch familiar — current: Sage/ })).toBeVisible();
  await page.screenshot({ path: test.info().outputPath("shared-context.png") });
});

test("selecting a familiar sends from a fresh chat owned by that familiar", async ({ page }) => {
  await setup(page);
  await openThread(page, "B");
  const composer = page.getByTestId("chat-main").getByRole("textbox", { name: "Message", exact: true });
  await composer.fill("Keep this draft in the existing conversation");
  await bar(page).getByRole("button", { name: /^Switch familiar/ }).click();
  await page.getByRole("option").filter({ hasText: "Sage" }).click();
  await expect(page.getByTestId("chat-main").getByRole("heading", { name: "Chat with Sage", exact: true })).toBeVisible();
  await expect(composer).toHaveValue("");
  await page.route("**/api/chat/send", route => route.fulfill({ status: 503, body: "fixture" }));
  await composer.fill("Hello Sage");
  const sent = page.waitForRequest(request => new URL(request.url()).pathname === "/api/chat/send" && request.method() === "POST");
  await page.getByTestId("chat-main").getByRole("button", { name: "Send message", exact: true }).click();
  const body = (await sent).postDataJSON();
  expect(body).toMatchObject({ familiarId: "sage", projectRoot: "/context/beta" });
  expect(body.sessionId).not.toBe("context-b");
  await page.getByRole("navigation", { name: "Primary", exact: true }).getByRole("button", { name: "Tasks", exact: true }).click();
  await expect(bar(page).getByRole("button", { name: /Switch familiar — current: Sage/ })).toBeVisible();
});


test("multi-familiar and All scope remain shared after page changes", async ({ page }) => {
  await setup(page);
  await bar(page).getByRole("button", { name: /^Switch familiar/ }).click();
  await page.getByRole("option").filter({ hasText: "Sage" }).locator(".familiar-switcher__checkbox").click();
  await page.keyboard.press("Escape");
  await expect(bar(page).getByRole("button", { name: "Switch familiar — scope: 2 familiars", exact: true })).toBeVisible();
  await page.getByRole("navigation", { name: "Primary", exact: true }).getByRole("button", { name: "Tasks", exact: true }).click();
  await expect(bar(page).getByRole("button", { name: "Switch familiar — scope: 2 familiars", exact: true })).toBeVisible();
  await bar(page).getByRole("button", { name: /^Switch familiar/ }).click();
  await page.getByRole("option").filter({ hasText: "All familiars" }).click();
  await page.getByRole("navigation", { name: "Primary", exact: true }).getByRole("button", { name: "Chat", exact: true }).click();
  await expect(bar(page).getByRole("button", { name: "Switch familiar — scope: all familiars", exact: true })).toBeVisible();
});

test("narrow Chat controls update the same familiar shown by the desktop title bar", async ({ page }) => {
  await setup(page);
  await page.setViewportSize({ width: 900, height: 800 });
  const filter = await openChatFilter(page);
  await filter.controls.getByRole("button", { name: /^Switch familiar/ }).click();
  await page.getByRole("option").filter({ hasText: "Sage" }).click();
  await filter.close();
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.getByRole("navigation", { name: "Primary", exact: true }).getByRole("button", { name: "Tasks", exact: true }).click();
  await expect(bar(page).getByRole("button", { name: /Switch familiar — current: Sage/ })).toBeVisible();
});

test("a new coven sends its first turn to the selected familiar after a second member joins", async ({ page }) => {
  await setup(page);
  await page.getByRole("button", { name: /^Group chat —/ }).filter({ visible: true }).click();
  await bar(page).getByRole("button", { name: /^Switch familiar/ }).click();
  await page.getByRole("option").filter({ hasText: "Sage" }).click();
  await page.getByRole("button", { name: "New coven", exact: true }).first().click();
  const roster = page.getByRole("dialog", { name: "Coven roster" });
  await roster.getByRole("button", { name: /Cody/ }).click();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Default recipient" })).toContainText("Sage answers by default");
  await page.getByRole("button", { name: /^Project for this coven/ }).click();
  await page.locator(".cave-project-picker__row").filter({ hasText: "Context alpha" }).locator(".ui-popover-item").click();
  const recipients: string[] = [];
  await page.route("**/api/chat/send", async route => {
    recipients.push(route.request().postDataJSON().familiarId);
    await route.fulfill({ status: 503, body: "fixture" });
  });
  const message = page.getByRole("textbox", { name: /^Message the .* coven/ });
  await message.fill("Review this together");
  await message.press("Enter");
  await expect.poll(() => recipients).toEqual(["sage"]);
});
