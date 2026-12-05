import { expect, test, type Page } from "@playwright/test";
import { installCompletedFirstUse } from "./fixtures/first-use";

// Back and Forward step in-surface navigation one level at a time.
//
// Chat's scope strip (Chats / Projects / Familiar) used to be plain
// component state, so Back from Familiar left the whole surface instead of
// returning to Projects. These specs pin the traversal, the button enabled
// states — the shell renders both controls as `disabled={!canGo*}`, which is how
// the Forward regression stayed invisible — and the truncation rule.
//
// Daemon-less (COVEN_CAVE_E2E=1): onboarding is dismissed via localStorage and
// every surface is driven through page.route mocks.

const FAMILIARS = {
  ok: true,
  familiars: [
    { id: "nova", display_name: "Nova", role: "Orchestrator", status: "active", icon: "ph:sparkle-fill" },
  ],
};

async function gotoChat(page: Page) {
  await page.addInitScript(() => {
    window.localStorage.setItem("cave:active-familiar", "nova");
    window.localStorage.setItem("cave:familiar:nova:last-surface", "chat");
    window.localStorage.setItem("cave:onboarding:dismissed", "1");
  });
  await page.route("**/api/familiars**", (route) => route.fulfill({ json: FAMILIARS }));
  await page.route("**/api/sessions/list**", (route) => route.fulfill({ json: { ok: true, sessions: [] } }));
  await installCompletedFirstUse(page, {
    project: { id: "alpha", name: "Alpha", root: "/repo/alpha" },
    familiarIds: ["nova"],
    actingFamiliarId: "nova",
  });
  await page.goto("/?mode=chat");
  await page.waitForSelector(".shell-frame", { timeout: 30_000 });
  await page.locator(".chat-surface").waitFor({ state: "visible", timeout: 30_000 });
}

const scopeTab = (page: Page, name: string) =>
  page.getByRole("tablist", { name: "Chat sections" }).getByRole("tab", { name, exact: true });

const backButton = (page: Page) => page.getByRole("button", { name: "Go back" });
const forwardButton = (page: Page) => page.getByRole("button", { name: "Go forward" });

async function expectTab(page: Page, name: string) {
  await expect(scopeTab(page, name)).toHaveAttribute("aria-selected", "true");
}

test.describe("scope strip history", () => {
  test("Back steps up one tab at a time, and Forward retraces @canonical-history", async ({ page }) => {
    await gotoChat(page);
    await expectTab(page, "Chats");

    await scopeTab(page, "Projects").click();
    await expectTab(page, "Projects");
    await scopeTab(page, "Familiar").click();
    await expectTab(page, "Familiar");

    await expect(backButton(page)).toHaveAttribute("data-slot", "button");
    await expect(forwardButton(page)).toHaveAttribute("data-slot", "button");
    await page.keyboard.press("Tab");
    await backButton(page).focus();
    await expect(backButton(page)).toHaveCSS("outline-style", "solid");
    const history = page.getByRole("group", { name: "History", exact: true });
    await history.screenshot({ path: test.info().outputPath("desktop-history.png"), animations: "disabled" });
    await backButton(page).press("Enter");
    await expectTab(page, "Projects");
    await backButton(page).click();
    await expectTab(page, "Chats");

    await forwardButton(page).click();
    await expectTab(page, "Projects");
    await forwardButton(page).click();
    await expectTab(page, "Familiar");
  });

  test("Forward enables after a Back", async ({ page }) => {
    // The regression this pins: traversal changed the journal without notifying
    // the store the shell reads, so Forward stayed disabled forever.
    await gotoChat(page);
    await expect(forwardButton(page)).toBeDisabled();

    await scopeTab(page, "Projects").click();
    await expect(backButton(page)).toBeEnabled();

    await backButton(page).click();
    await expectTab(page, "Chats");
    await expect(forwardButton(page)).toBeEnabled();
  });

  test("a new pick from a rewound position drops the forward trail", async ({ page }) => {
    await gotoChat(page);
    await scopeTab(page, "Projects").click();
    await scopeTab(page, "Familiar").click();
    await backButton(page).click();
    await expectTab(page, "Projects");

    await scopeTab(page, "Chats").click();
    await expectTab(page, "Chats");
    await expect(forwardButton(page)).toBeDisabled();

    await backButton(page).click();
    await expectTab(page, "Projects");
  });
});

test("standalone Settings traverses browser history @canonical-history", async ({ page }) => {
  const specimen = page.getByRole("heading", { name: /Coven aesthetic/ });
  await page.goto("/aesthetic");
  await expect(specimen).toBeVisible();
  await page.goto("/settings#general");
  const settings = page.getByRole("searchbox", { name: "Search settings" });
  await expect(settings).toBeVisible();
  await expect(backButton(page)).toHaveAttribute("data-slot", "button");
  await backButton(page).click();
  await expect(specimen).toBeVisible();

  await page.goForward();
  await expect(settings).toBeVisible();
  await page.goto("/aesthetic");
  await page.goBack();
  await expect(settings).toBeVisible();
  await expect(forwardButton(page)).toHaveAttribute("data-slot", "button");
  await forwardButton(page).click();
  await expect(specimen).toBeVisible();
});
