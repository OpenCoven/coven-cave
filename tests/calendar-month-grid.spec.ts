import { expect, test, type Page } from "@playwright/test";

// Behavioral coverage for the month grid's keyboard model (cave-zqsj #2670 +
// cave-sth7 #2710, filed as cave-j5q0). The model is otherwise pinned only by
// source scans, which verify code shape but not real DOM behavior — exactly
// the weak spot for roving-focus work. Daemon-less (COVEN_CAVE_E2E=1): the
// grid's semantics don't need data, so the API stubs return empty sets.

async function gotoMonthGrid(page: Page, items: {id:string; title:string; fireAt:string}[] = [], canWrite = true) {
  await page.route("**/api/familiars**", (r) => r.fulfill({ json: { ok: true, familiars: [{ id: "nova", display_name: "Nova", role: "Assistant", status: "active" }] } }));
  await page.route("**/api/sessions/list**", (r) => r.fulfill({ json: { ok: true, sessions: [] } }));
  await page.addInitScript(() => {
    window.localStorage.setItem("cave:onboarding:dismissed", "1");
  });
  await page.route("**/api/inbox/stream", route => route.fulfill({status:503, body:"Unavailable"}));
  await page.route(/\/api\/inbox(?:\?.*)?$/, route => route.fulfill({json:{ok:true,items,canWrite}}));
  await page.route("**/api/board", route => route.fulfill({json:{ok:true,cards:[]}}));
  await page.route("**/api/codex-automations", route => route.fulfill({ json: { ok: true, automations: [] } }));
  await page.goto("/?mode=calendar&familiar=nova");
  await expect(page.getByRole("region", { name: "Calendar", exact: true })).toBeVisible();
  await page.getByRole("tablist", { name: "Calendar view" }).getByRole("tab", { name: "Month" }).click();
  await page.getByRole("grid").waitFor({ timeout: 10_000 });
  await page.locator(".calendar-read-status").filter({hasText:"Reminders unavailable."}).getByRole("button", {name:"Retry",exact:true}).click();
  await expect(page.getByText("Reminders unavailable.")).toHaveCount(0);
}

const cells = (page: Page) => page.locator('[data-month-cell="true"]');

/** Index of the focused element within the month cells, or -1. */
const focusedCellIndex = (page: Page) =>
  page.evaluate(() => {
    const all = Array.from(document.querySelectorAll('[data-month-cell="true"]'));
    return all.indexOf(document.activeElement as Element);
  });

test.describe("calendar month grid keyboard model", () => {
  test("is a real grid with exactly one roving tab stop and no nested tab stops", async ({ page }) => {
    await gotoMonthGrid(page);

    await expect(cells(page)).toHaveCount(42);
    // WAI-ARIA grid: one tab stop, everything else tabIndex=-1.
    const stops = await cells(page).evaluateAll((els) => els.filter((el) => (el as HTMLElement).tabIndex === 0).length);
    expect(stops).toBe(1);
    // The nested date-number buttons must not add 42 extra Tab stops
    // (cave-sth7): every one is tab-skipped but still present for the mouse.
    const dateButtons = page.locator('[data-month-cell="true"] button[aria-label^="Open "]');
    await expect(dateButtons).toHaveCount(42);
    const tabbableDates = await dateButtons.evaluateAll(
      (els) => els.filter((el) => (el as HTMLElement).tabIndex !== -1).length,
    );
    expect(tabbableDates).toBe(0);
  });

  test("arrows rove the cells (→ +1 day, ↓ +1 week) without paging the month", async ({ page }) => {
    await gotoMonthGrid(page);
    const monthLabel = await page.getByRole("grid").getAttribute("aria-label");

    // Focus the grid's tab stop, then rove.
    await page.evaluate(() => {
      const stop = Array.from(document.querySelectorAll<HTMLElement>('[data-month-cell="true"]')).find(
        (el) => el.tabIndex === 0,
      );
      stop?.focus();
    });
    const start = await focusedCellIndex(page);
    expect(start).toBeGreaterThanOrEqual(0);

    await page.keyboard.press("ArrowRight");
    expect(await focusedCellIndex(page)).toBe(start + 1);

    await page.keyboard.press("ArrowDown");
    // A ↓ row-step from the grid's last row would leave the grid entirely;
    // the roving hook's documented behavior is to stay put at the edge
    // (see use-roving-tabindex.ts) rather than slide into a different
    // column. The anchor is today's cell, so this case occurs whenever the
    // test runs on the last day of a calendar row (e.g. a Saturday in a
    // Sunday-start grid). Every other row advances a full week.
    expect(await focusedCellIndex(page)).toBe(start + 8 <= 41 ? start + 8 : start + 1);

    // The grid owns its arrows: the month must NOT have paged underneath.
    await expect(page.getByRole("grid")).toHaveAttribute("aria-label", monthLabel!);
  });

  test("Shift+Enter on a cell opens the Day view", async ({ page }) => {
    await gotoMonthGrid(page);
    await page.evaluate(() => {
      const stop = Array.from(document.querySelectorAll<HTMLElement>('[data-month-cell="true"]')).find(
        (el) => el.tabIndex === 0,
      );
      stop?.focus();
    });
    await page.keyboard.press("Shift+Enter");
    await expect(
      page.getByRole("tablist", { name: "Calendar view" }).getByRole("tab", { name: "Day" }),
    ).toHaveAttribute("aria-selected", "true");
  });

  test("view-tab arrows move focus without paging the calendar", async ({ page }) => {
    await gotoMonthGrid(page);
    const monthLabel = await page.getByRole("grid").getAttribute("aria-label");
    const monthTab = page.getByRole("tablist", { name: "Calendar view" }).getByRole("tab", { name: "Month" });

    await monthTab.focus();
    await page.keyboard.press("ArrowLeft");

    await expect(page.getByRole("tab", { name: "Week" })).toBeFocused();
    await expect(monthTab).toHaveAttribute("aria-selected", "true");
    await expect(page.getByRole("grid")).toHaveAttribute("aria-label", monthLabel!);
  });

  test("arrows outside the grid still page the month", async ({ page }) => {
    await gotoMonthGrid(page);
    const monthLabel = await page.getByRole("grid").getAttribute("aria-label");

    // Focus page chrome (not a field, not the grid) — the global handler pages.
    await page.mouse.click(5, 5);
    await page.keyboard.press("ArrowRight");
    await expect(page.getByRole("grid")).not.toHaveAttribute("aria-label", monthLabel!);
  });
});

test("a populated month exposes hidden items and restores focus to the day", async ({ page }) => {
  const items = ["First meeting", "Second meeting", "Third meeting", "Fourth meeting"].map((title, index) => {
    const date = new Date();
    date.setHours(9 + index, 0, 0, 0);
    return { id: String(index), title, kind: "reminder", status: "pending", familiarId: "nova", fireAt: date.toISOString(), createdAt: date.toISOString(), recurrence: { type: "none" }, source: "user" };
  });
  await gotoMonthGrid(page, items, false);
  const origin = page.getByRole("gridcell").filter({ has: page.getByRole("button", { name: "First meeting" }) });
  await origin.getByRole("button", { name: "+2 more" }).click();
  const menu = page.getByRole("menu", { name: "Items for this day" });
  await expect(menu.getByRole("menuitem")).toHaveCount(2);
  await expect(menu).toContainText("Third meeting");
  await page.keyboard.press("Escape");
  await expect(origin).toBeFocused();
  await page.keyboard.press("F2");
  await expect(menu.getByRole("menuitem")).toHaveCount(4);
  await menu.getByRole("menuitem", { name: /Fourth meeting/ }).click();
  const detail = page.getByRole("dialog").filter({ hasText: "Fourth meeting" });
  await expect(detail).toBeVisible();
  await expect(detail.getByRole("button", {name:"Done", exact:true})).toHaveCount(0);
  await expect(page.getByRole("button", {name:"Add event", exact:true})).toHaveCount(0);
});

test("Agenda reveals a reminder on its calendar day and keeps Today keyboard accessible", async ({ page }) => {
  const at = new Date();
  at.setDate(at.getDate() + 1);
  at.setHours(19, 45, 0, 0);
  const item = { id: "agenda-evening", title: "Evening review", kind: "reminder", status: "pending", familiarId: "nova", fireAt: at.toISOString(), createdAt: at.toISOString() };
  await gotoMonthGrid(page, [item]);
  const calendar = page.locator(".calendar-page");
  const rail = calendar.getByRole("complementary", { name: "Planning agenda" });
  await rail.getByRole("button", { name: /Evening review/ }).click();
  await expect(calendar.getByRole("tab", { name: "Day", exact: true })).toHaveAttribute("aria-selected", "true");
  const event = calendar.locator('button[data-calendar-event]').filter({ hasText: item.title });
  await expect(event).toBeFocused();
  await expect(event).toBeInViewport();
  const today = calendar.getByRole("button", { name: "Today", exact: true });
  await expect(today).toHaveText("");
  await today.focus();
  await today.press("Enter");
  await expect(event).toHaveCount(0);
  await expect(calendar.locator(".calendar-heading-button")).toContainText("Today");
  await expect(calendar.getByRole("button", { name: "Calendar options" })).toHaveCount(0);
  const agenda = calendar.getByRole("tab", { name: "Agenda", exact: true });
  await agenda.click();
  await expect(agenda).toHaveAttribute("aria-selected", "true");
});

test("Agenda day groups follow the active theme and distinguish the selected date from its events", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  const items = ["Selected day reminder", "Tomorrow reminder"].map((title, offset) => {
    const date = new Date();
    date.setDate(date.getDate() + offset);
    date.setHours(12, 0, 0, 0);
    const fireAt = date.toISOString();
    return { id: title, title, kind: "reminder", status: "pending", familiarId: "nova", fireAt, createdAt: fireAt, recurrence: { type: "none" }, source: "user" };
  });
  await gotoMonthGrid(page, items);
  const agenda = page.getByRole("complementary", { name: "Planning agenda" });
  const selected = agenda.locator(".calendar-planner-day").filter({ hasText: items[0].title });
  const other = agenda.locator(".calendar-planner-day").filter({ hasText: items[1].title });
  await expect(selected.getByRole("heading")).toContainText("Selected day");
  await expect(other.getByRole("button")).toBeVisible();
  const surface = (element: Element) => getComputedStyle(element).backgroundColor;
  const darkAndLight = [];
  for (const mode of ["dark", "light"]) {
    await page.evaluate(mode => { document.documentElement.dataset.mode = mode; }, mode);
    const selectedColor = await selected.evaluate(surface);
    expect(await other.evaluate(surface)).not.toBe(selectedColor);
    expect(await selected.getByRole("button").evaluate(surface)).not.toBe(selectedColor);
    darkAndLight.push(selectedColor);
  }
  expect(darkAndLight[0]).not.toBe(darkAndLight[1]);
});

test("Agenda paginates all dated entries within its available height and returns header focus", async ({ page }) => {
  const date = new Date();
  date.setHours(9, 0, 0, 0);
  const items = Array.from({ length: 25 }, (_, index) => {
    const fireAt = new Date(date.getTime() + index * 60_000).toISOString();
    return { id: String(index), title: `Agenda entry ${index + 1}`, kind: "reminder", status: "pending", familiarId: "nova", fireAt, createdAt: fireAt, recurrence: { type: "none" }, source: "user" };
  });
  await gotoMonthGrid(page, items);
  const rail = page.getByRole("complementary", { name: "Planning agenda" });
  const rows = rail.locator(".calendar-agenda-entry__title");
  await expect(rows.first()).toHaveText(items[0].title);
  const seen: string[] = [];
  for (let i = 0; i < items.length; i++) {
    seen.push(...await rows.allTextContents());
    const fits = await rail.locator(".calendar-agenda-groups").evaluate(node => node.scrollHeight <= node.clientHeight + 1);
    expect(fits).toBe(true);
    const next = rail.getByRole("button", { name: "Next agenda page" });
    if (await next.isDisabled()) break;
    await next.click();
  }
  expect(seen).toEqual(items.map(item => item.title));
  const header = rail.getByRole("button", { name: "Collapse agenda" });
  await header.click({ position: { x: 12, y: 12 } });
  const expand = page.getByRole("button", { name: "Expand agenda" });
  await expect(expand).toBeFocused();
  await expand.press("Enter");
  await expect(header).toBeFocused();
  const pin = rail.getByRole("button", { name: "Pin agenda open" });
  await pin.click();
  await expect(pin).toHaveAttribute("aria-pressed", "true");
  await rows.first().click();
  await expect(rail).toBeVisible();
});

test("compact workspace navigation keeps destinations accessible and remembers whether it was open", async ({ page }) => {
  await gotoMonthGrid(page);
  const toggle = page.locator(".shell-top-toggle--nav");
  if (await toggle.getAttribute("aria-expanded") === "true") await toggle.click();
  const icons = page.getByRole("complementary", { name: "Compact sidebar" });
  await expect(icons.getByRole("button", { name: /Calendar/ }).first()).toBeVisible();
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByRole("button", { name: /pin (navigation|sidebar)/i })).toHaveCount(0);
  await page.reload();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await toggle.click();
  await expect(icons).toBeVisible();
  await page.reload();
  await expect(icons).toBeVisible();
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
});

test.describe("calendar view tabs on a phone", () => {
  // Sets its own phone viewport, so it runs once, on the desktop project.
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test("every view tab is a touch-size target, however short its label (#6800)", async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== "desktop", "sets its own phone viewport");
    await page.route("**/api/familiars**", (r) => r.fulfill({ json: { ok: true, familiars: [{ id: "nova", display_name: "Nova", role: "Assistant", status: "active" }] } }));
    await page.route("**/api/sessions/list**", (r) => r.fulfill({ json: { ok: true, sessions: [] } }));
    await page.addInitScript(() => {
      window.localStorage.setItem("cave:onboarding:dismissed", "1");
      window.localStorage.setItem("cave:first-use:suppressed", "1");
    });
    await page.route("**/api/inbox/stream", (route) => route.fulfill({ status: 503, body: "Unavailable" }));
    await page.route(/\/api\/inbox(?:\?.*)?$/, (route) => route.fulfill({ json: { ok: true, items: [], canWrite: true } }));
    await page.route("**/api/board", (route) => route.fulfill({ json: { ok: true, cards: [] } }));
    await page.route("**/api/codex-automations", (route) => route.fulfill({ json: { ok: true, automations: [] } }));
    await page.goto("/?mode=calendar&familiar=nova");
    await expect(page.getByRole("region", { name: "Calendar", exact: true })).toBeVisible();
    const tabs = page.getByRole("tablist", { name: "Calendar view" }).getByRole("tab");
    await expect(tabs.first()).toBeVisible();
    const boxes = await tabs.evaluateAll((els) => els.filter((el) => (el as HTMLElement).checkVisibility()).map((el) => {
      const box = el.getBoundingClientRect();
      return { name: (el.textContent ?? "").trim(), width: box.width, height: box.height };
    }));
    expect(boxes.length).toBeGreaterThanOrEqual(2);
    for (const box of boxes) {
      expect(box.width, `${box.name} is wide enough to tap`).toBeGreaterThanOrEqual(44);
      expect(box.height, `${box.name} is tall enough to tap`).toBeGreaterThanOrEqual(44);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  });
});
