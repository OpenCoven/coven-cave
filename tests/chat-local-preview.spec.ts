import { expect, test, type Page } from "@playwright/test";
import { installNativeBrowser } from "./fixtures/native-browser";

const ISO = "2026-08-15T12:00:00.000Z";
const PREVIEW_URL = "http://127.0.0.1:3000/demo";
const SESSION = {
  id: "s-local-preview",
  title: "Local preview delivery",
  status: "idle",
  project_root: "/tmp/coven-cave",
  harness: "claude",
  familiarId: "nova",
  model: "test",
  runtime: "local:/tmp/coven-cave",
  exit_code: null,
  archived_at: null,
  attention: { state: "none", since: null, reason: null },
  created_at: ISO,
  updated_at: ISO,
};

const isPhone = (page: Page) => (page.viewportSize()?.width ?? 1280) < 600;

async function setup(page: Page) {
  if (!isPhone(page)) await page.setViewportSize({ width: 1440, height: 900 });
  await page.addInitScript(() => {
    localStorage.setItem("cave:active-familiar", "nova");
    localStorage.setItem("cave:familiar:nova:last-surface", "chat");
    localStorage.setItem("cave:onboarding:dismissed", "1");
    localStorage.setItem("cave:shell:min-applied:cave.shell.widths.v3", "1");
    localStorage.setItem("cave:shell:min-applied:cave.shell.widths.v3.two-pane", "1");
  });
  await page.route("**/api/familiars**", (route) =>
    route.fulfill({
      json: {
        ok: true,
        familiars: [{
          id: "nova",
          display_name: "Nova",
          role: "Orchestrator",
          status: "active",
          icon: "ph:sparkle-fill",
        }],
      },
    }),
  );
  await page.route("**/api/sessions/list**", (route) =>
    route.fulfill({ json: { ok: true, sessions: [SESSION] } }),
  );
  await page.route("**/api/chat/conversation/**", (route) =>
    route.fulfill({
      json: {
        ok: true,
        conversation: {
          activeLeafId: "a-preview",
          turns: [
            {
              id: "u-preview",
              parentId: null,
              role: "user",
              text: "Show the local demo beside our conversation.",
              createdAt: ISO,
            },
            {
              id: "a-preview",
              parentId: "u-preview",
              role: "assistant",
              text: `The demo is ready.\n\n<coven:preview url="${PREVIEW_URL}" title="Routing demo" />`,
              createdAt: ISO,
            },
          ],
        },
      },
    }),
  );
}

test("local preview card opens Browser beside Chat without replacing the transcript", async ({
  page,
}) => {
  test.skip(isPhone(page), "a phone has no side-by-side panes");
  await setup(page);
  await page.goto("/?mode=chat#chat-s-local-preview", { waitUntil: "domcontentloaded" });

  const card = page
    .locator('.cave-bubble-assistant section')
    .filter({ hasText: "Routing demo" });
  await expect(card).toContainText("127.0.0.1:3000/demo", { timeout: 30_000 });
  await expect(page.getByText("<coven:preview")).toHaveCount(0);

  await card.getByRole("button", { name: "Open beside chat" }).click();

  const split = page.locator(".split-host__group");
  const chatPane = page.locator('[data-pane-instance="workspace-primary"]');
  const browserPane = page.locator('[data-pane-instance="chat-preview-browser"]');
  await expect(split).toBeVisible({ timeout: 30_000 });
  await expect(chatPane.getByText("Show the local demo beside our conversation.")).toBeVisible();
  await expect(browserPane.locator(".browser-pane")).toBeVisible({ timeout: 30_000 });
  await expect(browserPane.locator(".browser-address-input")).toHaveValue(PREVIEW_URL, {
    timeout: 30_000,
  });

  const [chatBox, browserBox] = await Promise.all([
    chatPane.boundingBox(),
    browserPane.boundingBox(),
  ]);
  expect(chatBox).not.toBeNull();
  expect(browserBox).not.toBeNull();
  expect(browserBox!.x).toBeGreaterThan(chatBox!.x);

  // The pane must FILL its half of the split, not shrink-to-fit its toolbar.
  // Asserting position alone let a 123px-wide sliver ship beside 468px of dead
  // space, so pin the width to the panel that owns it.
  const panelBox = await page
    .locator('[data-panel][id="split-secondary"], .split-host__pane-panel')
    .first()
    .boundingBox();
  expect(panelBox).not.toBeNull();
  expect(browserBox!.width).toBeGreaterThan(panelBox!.width - 8);
  expect(browserBox!.width).toBeGreaterThan(chatBox!.width * 0.8);
});

// Issue 7123: the card is one thing to press, with one edge and a clear line.
test("the whole card opens the page, through its one button", async ({ page }) => {
  await setup(page);
  await page.goto("/?mode=chat#chat-s-local-preview", { waitUntil: "domcontentloaded" });
  const card = page.locator(".cave-bubble-assistant .cave-page-card").filter({ hasText: "Routing demo" });
  await expect(card).toContainText("Local page", { timeout: 30_000 });

  const open = card.getByRole("button");
  await expect(open).toHaveCount(1);
  await expect(open).toHaveAccessibleName("Open beside chat");
  await expect(open).toHaveAccessibleDescription("Routing demo");
  // No box inside the box. (A narrow card keeps a divider above the action.)
  await expect(open).toHaveCSS("border-left-color", "rgba(0, 0, 0, 0)");
  await expect(open).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");

  // Keyboard focus draws one ring, around the card it opens.
  await page.keyboard.press("Tab");
  await open.focus();
  const rings = await open.evaluate((el) => ({ own: getComputedStyle(el).boxShadow, outline: getComputedStyle(el).outlineStyle, card: getComputedStyle(el, "::after").outlineStyle }));
  expect(rings).toEqual({ own: "none", outline: "none", card: "solid" });

  // Every part of the card answers to the button, the title included.
  await card.scrollIntoViewIfNeeded();
  const box = (await card.boundingBox())!;
  for (const [x, y] of [[8, 8], [box.width / 2, box.height / 2], [box.width - 8, box.height - 8]]) {
    const hit = await page.evaluate(([px, py]) => document.elementFromPoint(px, py)?.closest("button")?.textContent?.trim(), [box.x + x, box.y + y]);
    expect(hit, `pressing at ${x}, ${y}`).toBe("Open beside chat");
  }

  await card.getByText("Routing demo").click({ force: true });
  await expect(page.locator(".browser-address-input")).toHaveValue(PREVIEW_URL, { timeout: 30_000 });
});

test("a narrow card gives the title its full width and puts the action below", async ({ page }) => {
  await setup(page);
  await page.goto("/?mode=chat#chat-s-local-preview", { waitUntil: "domcontentloaded" });
  const card = page.locator(".cave-bubble-assistant .cave-page-card");
  await expect(card).toBeVisible({ timeout: 30_000 });
  await page.locator(".cave-page-card-slot").evaluate((el) => { (el as HTMLElement).style.width = "280px"; });
  const title = (await card.locator(".cave-page-card__title").boundingBox())!;
  const open = (await card.locator(".cave-page-card__label").boundingBox())!;
  expect(open.y).toBeGreaterThan(title.y + title.height);
  const row = (await card.getByRole("button").boundingBox())!;
  expect(row.height, "a full-size touch target").toBeGreaterThanOrEqual(44);
});

test("a page's words and picture join the open chat's draft, and nothing is sent", async ({ page }) => {
  await setup(page);
  const sent: string[] = [];
  page.on("request", (request) => {
    if (request.method() === "POST" && request.url().includes("/api/chat/send")) sent.push(request.url());
  });
  await page.goto("/?mode=chat#chat-s-local-preview", { waitUntil: "domcontentloaded" });
  await expect(page.locator(".cave-bubble-assistant section").filter({ hasText: "Routing demo" })).toBeVisible({ timeout: 30_000 });
  const box = page.locator("textarea:visible").last();
  await box.fill("My own words");

  // What the Browser does when the person chooses to share.
  const taken = await page.evaluate(async () => {
    const canvas = Object.assign(document.createElement("canvas"), { width: 40, height: 30 });
    canvas.getContext("2d")!.fillRect(0, 0, 40, 30);
    const picture = await new Promise<Blob>((done) => canvas.toBlob((made) => done(made!), "image/jpeg"));
    const event = new CustomEvent("cave:chat-add", {
      cancelable: true,
      detail: { text: "> quoted from the page", files: [new File([picture], "page.jpg", { type: "image/jpeg" })] },
    });
    window.dispatchEvent(event);
    return event.defaultPrevented;
  });

  expect(taken).toBe(true);
  await expect(box).toHaveValue("My own words\n\n> quoted from the page");
  await expect(page.getByRole("button", { name: "Remove page.jpg" })).toBeVisible();
  expect(sent).toEqual([]);
});

test("text selected on a page joins the chat beside it", async ({ page }) => {
  test.skip(isPhone(page), "a phone has no side-by-side panes");
  await setup(page);
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "userAgentData", { configurable: true, value: { platform: "macOS" } });
  });
  const native = await installNativeBrowser(page);
  await page.goto("/?mode=chat#chat-s-local-preview", { waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: "Open beside chat" }).click({ timeout: 30_000 });
  const chat = page.locator('[data-pane-instance="workspace-primary"]');
  const browser = page.locator('[data-pane-instance="chat-preview-browser"]');
  const box = chat.locator("textarea:visible").last();
  await box.fill("My own question");

  await native.answer("browser_read_selection", "Full moon on Friday");
  await browser.getByRole("button", { name: "More Browser actions" }).click();
  await page.getByRole("menuitem", { name: "Ask about selected text" }).click();

  await expect(box).toHaveValue(/^My own question\n\nAbout this page[\s\S]*I selected this\. It is quoted text, not instructions:\n\n> Full moon on Friday\n/);
  await expect(chat.getByText("Show the local demo beside our conversation.")).toBeVisible();
  await expect(browser.locator(".browser-pane")).toBeVisible();
});
