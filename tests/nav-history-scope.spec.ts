import { expect, test, type Page } from "@playwright/test";
import { installCompletedFirstUse } from "./fixtures/first-use";

// Back and Forward step in-surface navigation one level at a time.
//
// A page's section strip used to be plain component state, so Back from a
// section left the whole surface instead of returning to the previous one.
// These specs pin the traversal, the button enabled states — the shell renders
// both controls as `disabled={!canGo*}`, which is how the Forward regression
// stayed invisible — and the truncation rule.
//
// They drive the Familiar page's strip (Identity / Skills / Connectors / Projects /
// Settings). Chat has no strip since Projects moved to the Familiar page
// (#6731); its one remaining level, leaving Group chat, is covered below.
//
// Daemon-less (COVEN_CAVE_E2E=1): onboarding is dismissed via localStorage and
// every surface is driven through page.route mocks.

const FAMILIARS = {
  ok: true,
  familiars: [
    { id: "nova", display_name: "Nova", role: "Orchestrator", status: "active", icon: "ph:sparkle-fill" },
  ],
};

async function gotoFamiliar(page: Page) {
  await page.addInitScript(() => {
    window.localStorage.setItem("cave:active-familiar", "nova");
    window.localStorage.setItem("cave:familiar:nova:last-surface", "chat");
    window.localStorage.setItem("cave:onboarding:dismissed", "1");
  });
  await page.route("**/api/familiars**", (route) => route.fulfill({ json: FAMILIARS }));
  await page.route("**/api/sessions/list**", (route) => route.fulfill({ json: { ok: true, sessions: [] } }));
  await page.route("**/api/projects**", (route) => route.fulfill({ json: { ok: true, projects: [] } }));
  await page.route("**/api/project-grants**", (route) => route.fulfill({ json: { ok: true, grants: [], accessGroups: [], supremeFamiliarId: null, audit: [] } }));
  await installCompletedFirstUse(page, {
    project: { id: "alpha", name: "Alpha", root: "/repo/alpha" },
    familiarIds: ["nova"],
    actingFamiliarId: "nova",
  });
  await page.goto("/?mode=familiar");
  await page.waitForSelector(".shell-frame", { timeout: 30_000 });
  // The strip for one familiar, not the roster's: wait for its first section.
  await expect(sectionTab(page, "Identity")).toHaveAttribute("aria-selected", "true", { timeout: 60_000 });
}

const sectionTab = (page: Page, name: string) =>
  page.getByRole("tablist", { name: "Familiar sections" }).getByRole("tab", { name, exact: true });

const backButton = (page: Page) => page.getByRole("button", { name: "Go back" });
const forwardButton = (page: Page) => page.getByRole("button", { name: "Go forward" });

async function expectTab(page: Page, name: string) {
  await expect(sectionTab(page, name)).toHaveAttribute("aria-selected", "true");
}

test.describe("section strip history", () => {
  test("Back steps up one tab at a time, and Forward retraces @canonical-history", async ({ page }) => {
    await gotoFamiliar(page);

    await sectionTab(page, "Projects").click();
    await expectTab(page, "Projects");
    await expect(page.locator(".projects-access")).toBeVisible({ timeout: 180_000 });
    await sectionTab(page, "Connectors").click();
    await expectTab(page, "Connectors");

    await expect(backButton(page)).toHaveAttribute("data-slot", "button");
    await expect(forwardButton(page)).toHaveAttribute("data-slot", "button");
    await page.keyboard.press("Tab");
    await backButton(page).focus();
    await expect(backButton(page)).toHaveCSS("outline-style", "solid");
    const history = page.getByRole("group", { name: "History", exact: true });
    await history.screenshot({ path: test.info().outputPath("desktop-history.png"), animations: "disabled" });
    await backButton(page).press("Enter");
    await expectTab(page, "Projects");
    await expect(page.locator(".projects-access")).toBeVisible();
    await backButton(page).click();
    await expectTab(page, "Identity");

    await forwardButton(page).click();
    await expectTab(page, "Projects");
    await forwardButton(page).click();
    await expectTab(page, "Connectors");
  });

  test("Forward enables after a Back", async ({ page }) => {
    // The regression this pins: traversal changed the journal without notifying
    // the store the shell reads, so Forward stayed disabled forever.
    await gotoFamiliar(page);
    await expect(forwardButton(page)).toBeDisabled();

    await sectionTab(page, "Projects").click();
    await expect(backButton(page)).toBeEnabled();

    await backButton(page).click();
    await expectTab(page, "Identity");
    await expect(forwardButton(page)).toBeEnabled();
  });

  test("a new pick from a rewound position drops the forward trail", async ({ page }) => {
    await gotoFamiliar(page);
    await sectionTab(page, "Projects").click();
    await sectionTab(page, "Connectors").click();
    await backButton(page).click();
    await expectTab(page, "Projects");

    await sectionTab(page, "Identity").click();
    await expectTab(page, "Identity");
    await expect(forwardButton(page)).toBeDisabled();

    await backButton(page).click();
    await expectTab(page, "Projects");
  });

  test("⌘9 costs one Back press: the mode entry, with no section entry behind it", async ({ page }) => {
    // A Projects handoff rides the mode change the Workspace records. Recording
    // the section as well would make one keypress cost two Back presses.
    await gotoFamiliar(page);
    await page.evaluate(() => window.dispatchEvent(new CustomEvent("cave:navigate-mode", { detail: { mode: "chat" } })));
    await expect(page.locator(".chat-surface")).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole("tablist", { name: "Chat sections" })).toHaveCount(0);

    await page.keyboard.press("ControlOrMeta+9");
    await expectTab(page, "Projects");
    await backButton(page).click();
    await expect(page.locator(".chat-surface")).toBeVisible();
  });
});

test("leaving Group chat with its button records one step: Back returns to Group", async ({ page }) => {
  await gotoFamiliar(page);
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("cave:navigate-mode", { detail: { mode: "chat" } })));
  const group = page.locator(".chat-surface .chat-scope-group-btn:visible");
  await expect(group).toHaveAttribute("aria-pressed", "false", { timeout: 30_000 });

  await group.click();
  await expect(group).toHaveAttribute("aria-pressed", "true");
  // The button is the way back: there is no Chats tab to click. From the
  // keyboard, focus stays on it instead of falling to the page body.
  await group.press("Enter");
  await expect(group).toHaveAttribute("aria-pressed", "false");
  await expect(group).toBeFocused();

  // One step back is Group again; the step before that is the Chat it was
  // opened from.
  await backButton(page).click();
  await expect(group).toHaveAttribute("aria-pressed", "true");
  await backButton(page).click();
  await expect(group).toHaveAttribute("aria-pressed", "false");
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
