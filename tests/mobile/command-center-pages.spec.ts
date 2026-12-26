import { expect, test, type Page } from "@playwright/test";

async function box(page: Page, selector: string) {
  return page.locator(selector).first().evaluate((el) => {
    const rect = el.getBoundingClientRect();
    const style = window.getComputedStyle(el);
    return {
      top: rect.top,
      right: rect.right,
      bottom: rect.bottom,
      width: rect.width,
      height: rect.height,
      display: style.display,
    };
  });
}

// cave-vkb2d: the mobile composer dock is position:sticky;bottom:0 (with a
// transform transition driven by --composer-kb-offset), and its containing
// surface keeps settling after .cave-chat-linear appears — CI has measured
// the SAME dock at bottom 663.5 (under the bottom tabs) on one run and at
// 348.9/406.9 on identical others, all from reading the box immediately
// after waitForSelector. Poll until the dock's bottom edge holds still for a
// continuous 400ms before asserting on geometry, so the assertion sees the
// settled sticky state rather than a mid-layout box.
async function waitForComposerSettled(page: Page) {
  await expect.poll(
    () =>
      page.evaluate(() => {
        const dock = document.querySelector<HTMLElement>(".cave-composer-dock");
        if (!dock) return false;
        const settle = (window as unknown as { __caveVkb2dComposerSettle?: { bottom: number; since: number } })
          .__caveVkb2dComposerSettle ??= { bottom: Number.NaN, since: 0 };
        const bottom = dock.getBoundingClientRect().bottom;
        const now = performance.now();
        if (Number.isNaN(settle.bottom) || Math.abs(bottom - settle.bottom) > 0.5) {
          settle.bottom = bottom;
          settle.since = now;
          return false;
        }
        return now - settle.since >= 400;
      }),
    {
      message: "composer dock should settle into its sticky position before measuring",
      timeout: 10_000,
    },
  ).toBe(true);
}

async function expectNoHorizontalOverflow(page: Page, label: string) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow, `${label} should not overflow horizontally`).toBeLessThanOrEqual(1);
}

async function startScopedSession(page: Page) {
  const surface = page.locator(".chat-surface");
  // Wait for the saved familiar filter before opening a new session.
  await expect(surface.getByRole("button", { name: "Filter chats: Nova", exact: true })).toBeVisible();
  await surface.getByRole("button", { name: "New session", exact: true }).click();
}

test.describe("mobile command center pages", () => {
  test.beforeEach(async ({ page }, testInfo) => {
    // This spec asserts phone geometry against the mobile bottom-tab chrome,
    // which only renders under the mobile breakpoint — skip it on the desktop
    // project (the pixel-5 / iphone-13 projects cover it).
    test.skip(testInfo.project.name === "desktop", "mobile-only: requires .mobile-bottom-tabs");
    await page.addInitScript(() => {
      window.localStorage.setItem("cave:active-familiar", "nova");
      // On a fresh profile (CI) the onboarding overlay covers the app and
      // intercepts pointer events — dismiss it so the shell is interactive.
      window.localStorage.setItem("cave:onboarding:dismissed", "1");
      // startWorkspaceChat gates on a SELECTED project, not merely an available
      // one: with cave:workspace:project-scope:v1 unset it announces "Choose a
      // project before starting a chat" and returns, so the New session tap
      // below never reaches a chat detail. Restoring a scope keeps the gate shut.
      window.localStorage.setItem("cave:workspace:project-scope:v1", JSON.stringify("p1"));
    });
    // CI has no daemon — drive the surfaces from mocked API responses.
    await page.route("**/api/familiars**", (route) => route.fulfill({ json: { ok: true, familiars: [{ id: "nova", display_name: "Nova", role: "Orchestrator", status: "active", icon: "ph:sparkle-fill" }] } }));
    await page.route("**/api/sessions/list**", (route) => route.fulfill({ json: { ok: true, sessions: [] } }));
    // Starting a chat now runs through the project gate in startWorkspaceChat:
    // with no accessible project it announces "Choose a project before starting
    // a chat" and returns, so the tap below would never reach a chat detail.
    // Serving one writable project keeps the gate shut — same fix already
    // carried by chat-boot-landing.spec.ts. This spec is about phone geometry,
    // not project selection.
    await page.route("**/api/projects**", (route) =>
      route.fulfill({ json: { ok: true, projects: [{ id: "p1", name: "Queue", root: "/repo/queue", access: "write" }] } }));
    await page.route("**/api/daemon/connection**", route => route.fulfill({
      json: { running: false, availability: "unreachable", reason: "ECONNREFUSED", target: { mode: "local" } },
    }));
    await page.goto("/");
    await page.waitForSelector(".mobile-bottom-tabs");
  });

  test("tab labels are readable in full and the search field is never cut mid-word (#6778)", async ({ page }) => {
    const tabs = page.locator(".mobile-bottom-tabs");
    const measure = () => page.evaluate(() => {
      const labels = [...document.querySelectorAll<HTMLElement>(".mobile-bottom-tabs .mobile-bottom-tab__label")].map((label) => ({
        text: label.textContent ?? "",
        cut: label.scrollWidth - label.clientWidth,
        fontPx: Number.parseFloat(getComputedStyle(label).fontSize),
        tabHeight: Math.round(label.closest("button")!.getBoundingClientRect().height),
      }));
      const input = [...document.querySelectorAll<HTMLInputElement>(".top-bar__search-input")].find((el) => el.closest(".top-bar")!.getBoundingClientRect().width > 0)!;
      const style = getComputedStyle(input);
      const context = document.createElement("canvas").getContext("2d")!;
      context.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
      const form = input.closest("form")!.getBoundingClientRect();
      return {
        labels,
        search: {
          inputWidth: input.getBoundingClientRect().width,
          collapsed: style.opacity === "0",
          // A tap in the middle of the field must land on the input itself.
          tapTarget: document.elementFromPoint(form.left + form.width / 2, form.top + form.height / 2) === input,
          placeholderWidth: context.measureText(input.placeholder).width,
          formWidth: Math.round(form.width),
          formHeight: Math.round(form.height),
        },
      };
    });
    const expectFits = async (where: string) => {
      const { labels, search } = await measure();
      expect(labels.length, where).toBeGreaterThanOrEqual(5);
      for (const label of labels) {
        expect(label.cut, `${where}: "${label.text}" is shown in full`).toBeLessThanOrEqual(0);
        expect(label.fontPx, `${where}: "${label.text}" stays within the label floor`).toBeGreaterThanOrEqual(10);
        expect(label.tabHeight, `${where}: "${label.text}" keeps its touch target`).toBeGreaterThanOrEqual(44);
      }
      // Either the placeholder fits, or the field has collapsed to its icon.
      if (!search.collapsed) expect(search.inputWidth, `${where}: placeholder fits`).toBeGreaterThanOrEqual(Math.ceil(search.placeholderWidth));
      expect(search.tapTarget, `${where}: a tap on the field reaches its input`).toBe(true);
      expect(search.formHeight, `${where}: search keeps its touch target`).toBeGreaterThanOrEqual(44);
      expect(search.formWidth, `${where}: search keeps its touch target`).toBeGreaterThanOrEqual(44);
    };

    // Chat is the tight case: the terminal button takes a slot beside the tabs.
    await tabs.getByRole("tab", { name: "Chat", exact: true }).click();
    await expect(tabs.getByRole("tab", { name: "Chat", exact: true })).toHaveAttribute("aria-selected", "true");
    await expectFits("Chat");
    await tabs.getByRole("tab", { name: "Calendar", exact: true }).click();
    await expect(tabs.getByRole("tab", { name: "Calendar", exact: true })).toHaveAttribute("aria-selected", "true");
    await expectFits("Calendar");

    // Tapping the field, collapsed or not, opens search.
    await page.getByRole("searchbox", { name: "Search Cave", exact: true }).click();
    await expect(page.getByRole("dialog").first()).toBeVisible();
  });

  test("Chat index and new chat detail keep stable mobile geometry", async ({ page }) => {
    // Scoped to the bottom tabs: the siderail's NavSectionTabs now renders a
    // second role="tab" named "Chat" (NAV_SECTIONS id "code"), so the bare
    // name matches two elements. This spec is about phone geometry and its
    // beforeEach already waits for .mobile-bottom-tabs — that is the tab it
    // has always meant.
    await page.locator(".mobile-bottom-tabs").getByRole("tab", { name: "Chat", exact: true }).click();
    await page.waitForSelector(".chat-surface");

    await expectNoHorizontalOverflow(page, "Chat index");

    const topBar = await box(page, ".top-bar");

    // cave-n3jg2: the two conditional "+ Session" CTAs (identity row, filter
    // row) collapsed into one "New session" button in the surface title row.
    await startScopedSession(page);
    await page.waitForSelector(".cave-chat-linear");

    // New chat keeps its composer in flow; short phones scroll it into view.
    // Existing conversations still use the sticky dock.
    await page.locator(".cave-composer-dock").first().scrollIntoViewIfNeeded();
    await waitForComposerSettled(page);

    await expectNoHorizontalOverflow(page, "Chat detail");

    await expect(page.locator(".cave-chat-linear-header")).toHaveCount(0);
    const chat = await box(page, ".cave-chat-linear");
    const composer = await box(page, ".cave-composer-dock");
    const detailTabs = await box(page, ".mobile-bottom-tabs");

    expect(chat.top, "New chat begins below the app top bar").toBeGreaterThanOrEqual(topBar.bottom - 1);
    expect(composer.bottom, "Composer should stay above the mobile bottom tabs").toBeLessThanOrEqual(detailTabs.top + 1);
    const terminal = page.getByRole("button", { name: "Terminal", exact: true });
    const trigger = await terminal.boundingBox();
    expect(trigger!.width).toBeGreaterThanOrEqual(44);
    expect(trigger!.height).toBeGreaterThanOrEqual(44);
    expect(trigger!.y).toBeGreaterThanOrEqual(detailTabs.top);
    expect(trigger!.y + trigger!.height).toBeLessThanOrEqual(detailTabs.bottom + 1);
    await terminal.click();
    await expect(page.getByRole("region", { name: "Chat terminal" })).toBeVisible();
    await page.keyboard.press("Control+Backquote");
    await expect(terminal).toHaveAttribute("aria-expanded", "false");
  });

  test("Auto selects autonomous mission mode and gives the chat a visible aura", async ({ page }) => {
    await page.locator(".mobile-bottom-tabs").getByRole("tab", { name: "Chat", exact: true }).click();
    await page.waitForSelector(".chat-surface");
    await startScopedSession(page);

    const chat = page.locator(".cave-chat-linear");
    const composer = page.locator(".cave-composer-input");
    const auto = page.locator(".cave-mobile-action-chip--auto");
    // #5529: the action strip shows only while the keyboard is up. ChatView
    // sets data-keyboard-open from the visual viewport, which a desktop
    // browser can't shrink, so set the same attribute to reveal the strip.
    const keyboard = (open: boolean) =>
      chat.evaluate((section, up) => {
        if (up) section.setAttribute("data-keyboard-open", "true");
        else section.removeAttribute("data-keyboard-open");
      }, open);

    await keyboard(true);
    await expect(auto).toHaveAccessibleName("Select Auto mode");
    await expect(auto).toHaveAttribute("aria-pressed", "false");
    const baseButtonBackground = await auto.evaluate((element) => getComputedStyle(element).backgroundColor);
    await keyboard(false);
    await expect(auto).toBeHidden();

    // The daemon status control must leave the new chat's inline Tools menu reachable.
    // Unreachable status is announced only after consecutive failed health checks.
    await expect(page.getByRole("button", { name: "Connection status — Can’t reach the Coven daemon" })).toBeVisible({ timeout: 30_000 });
    await expect(chat).toHaveAttribute("data-new-chat", "true");
    await chat.locator(".cave-composer-tools-tab").first().click();
    const autoItem = page.getByRole("menu", { name: "Tools" }).getByRole("menuitemcheckbox", { name: "Select Auto mode" });
    await expect(autoItem).toHaveAttribute("aria-checked", "false");
    await autoItem.click();

    await expect(composer).toHaveValue("/auto ");
    await expect(chat).toHaveAttribute("data-auto-mode", "selected");
    await keyboard(true);
    await expect(auto).toHaveAccessibleName("Leave Auto mode");
    await expect(auto).toHaveAttribute("aria-pressed", "true");
    await expect.poll(
      () => auto.evaluate((element) => getComputedStyle(element).backgroundColor),
    ).not.toBe(baseButtonBackground);

    await composer.fill("/auto finish the mobile polish");
    await auto.click();
    await expect(composer).toHaveValue("finish the mobile polish");
    await expect(auto).toHaveAccessibleName("Select Auto mode");
    await expect(auto).toHaveAttribute("aria-pressed", "false");
    await expect(chat).not.toHaveAttribute("data-auto-mode");
  });
});
