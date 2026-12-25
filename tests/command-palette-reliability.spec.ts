import { expect, test, type Page } from "@playwright/test";

test.use({ serviceWorkers: "block" });

/** Search: a button in the open sidebar's top row on desktop, the top bar's
 *  search box on phones. Both open the palette and take focus back. */
const searchCave = (page: Page) => page.locator('[aria-label="Search Cave"]').filter({ visible: true }).first();

async function openPalette(page: Page) {
  await page.context().addCookies([
    { name: "cave_onboarding_dismissed", value: "1", domain: "127.0.0.1", path: "/" },
  ]);
  await page.addInitScript(() => {
    localStorage.setItem("cave:onboarding:dismissed", "1");
    localStorage.setItem("cave:first-use:suppressed", "1");
  });
  await page.route("**/api/familiars**", route => route.fulfill({ json: { ok: true, familiars: [] } }));
  await page.route("**/api/sessions/list**", route => route.fulfill({ json: { ok: true, sessions: [] } }));
  await page.route("**/api/board", route => route.fulfill({ json: { ok: true, cards: [] } }));
  await page.route("**/api/memory", route => route.fulfill({ json: { ok: true, entries: [] } }));
  await page.goto("/");
  // A server-rendered searchbox can appear before its click handler hydrates.
  await page.waitForFunction(() => performance.getEntriesByName("cave:first-interactive").length > 0);
  const palette = page.getByRole("dialog", { name: "Command palette" });
  // Closed, the desktop sidebar keeps only its toggle.
  const expand = page.getByRole("button", { name: "Expand navigation", exact: true });
  if (await expand.isVisible()) await expand.click();
  await searchCave(page).click();
  await expect(palette).toBeVisible();
  const input = palette.getByRole("combobox");
  await expect(input).toBeFocused();
  return { palette, input };
}

test("failed chat search recovers with Retry and Escape returns focus", { tag: "@canonical-search" }, async ({ page }) => {
  let attempts = 0;
  await page.route("**/api/chat/search?**", route => {
    attempts += 1;
    return route.fulfill(attempts === 1
      ? { status: 503, json: { ok: false } }
      : { json: { ok: true, hits: [{ sessionId: "recovered", title: "Recovered release chat", snippet: "release", matchCount: 1 }] } });
  });
  const { palette, input } = await openPalette(page);
  await input.fill("release");
  await expect(palette.getByRole("alert")).toContainText("Couldn't search chats");
  await palette.getByRole("button", { name: "Retry chat search" }).click();
  await expect(input).toBeFocused();
  await expect(palette.getByText("Recovered release chat", { exact: true })).toBeVisible();
  await expect(palette.getByRole("alert")).toHaveCount(0);
  expect(attempts).toBe(2);
  await page.keyboard.press("Escape");
  await expect(palette).toBeHidden();
  await expect(searchCave(page)).toBeFocused();
});

test("typing a new query removes old hits while waiting for the response", async ({ page }) => {
  let releaseSecond!: () => void;
  const second = new Promise<void>(resolve => { releaseSecond = resolve; });
  await page.route("**/api/chat/search?**", async route => {
    const query = new URL(route.request().url()).searchParams.get("q");
    if (query === "second") await second;
    await route.fulfill({ json: { ok: true, hits: [{ sessionId: query, title: `${query} chat result`, snippet: query, matchCount: 1 }] } });
  });
  const { palette, input } = await openPalette(page);
  await input.fill("first");
  await expect(palette.getByText("first chat result", { exact: true })).toBeVisible();
  await input.fill("second");
  try {
    await expect(palette.getByText("first chat result", { exact: true })).toHaveCount(0);
    await expect(palette.getByText("Searching chats…", { exact: true })).toBeVisible();
  } finally {
    releaseSecond();
  }
  await expect(palette.getByText("second chat result", { exact: true })).toBeVisible();
});

test("structured search recovers without an unused parallel chat search", async ({ page }) => {
  let chatRequests = 0;
  let globalRequests = 0;
  await page.route("**/api/chat/search?**", route => {
    chatRequests += 1;
    return route.fulfill({ json: { ok: true, hits: [] } });
  });
  await page.route("**/api/search", route => {
    globalRequests += 1;
    return route.fulfill(globalRequests === 1
      ? { status: 503, json: { ok: false } }
      : { json: { ok: true, results: [{ document: { id: "release", providerId: "board", entityType: "task", title: "Verify release", excerpt: "Release task", action: { href: "/?mode=board" } } }] } });
  });
  const { palette, input } = await openPalette(page);
  await input.fill("type:task release");
  await palette.getByRole("button", { name: "Retry global search" }).click();
  await expect(input).toBeFocused();
  await expect(palette.getByText("Verify release", { exact: true })).toBeVisible();
  expect(globalRequests).toBe(2);
  expect(chatRequests).toBe(0);
});

test("Tab cycles inside the palette and never lands on the results scroller or the page", { tag: "@canonical-search" }, async ({ page }) => {
  const { palette } = await openPalette(page);
  // Walk well past the palette's tab stops; every stop must stay inside the
  // aria-modal dialog. Chromium made the scrollable results list a Tab stop
  // the trap did not know about, and the next Tab left the modal (#5527).
  for (let step = 0; step < 24; step += 1) {
    await page.keyboard.press(step < 12 ? "Tab" : "Shift+Tab");
    const where = await page.evaluate(() => {
      const active = document.activeElement;
      const dialog = document.querySelector('[role="dialog"][aria-label="Command palette"]');
      return {
        inside: Boolean(dialog && active && dialog.contains(active)),
        isResults: active?.getAttribute("role") === "listbox",
        tag: active?.tagName ?? "none",
      };
    });
    expect(where.inside, `Tab ${step + 1} stayed in the palette (on ${where.tag})`).toBe(true);
    expect(where.isResults, `Tab ${step + 1} skipped the results scroller`).toBe(false);
  }
  await expect(palette).toBeVisible();
});

test("typing settings offers Settings first, and Enter opens it (#6872)", async ({ page }) => {
  const { palette, input } = await openPalette(page);
  await input.fill("settings");
  const first = palette.getByRole("option").first();
  await expect(first).toContainText("Go to Settings");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/settings(?:[?#]|$)/);
});

test("the Settings row stays out of unrelated searches (#6872)", async ({ page }) => {
  const { palette, input } = await openPalette(page);
  await input.fill("calendar");
  await expect(palette.getByRole("option").first()).toBeVisible();
  await expect(palette.getByRole("option", { name: /Go to Settings/ })).toHaveCount(0);
});

// #7110: ⌘K saves a pasted link, and /save <url> works, to the Research Desk.
async function mockLinkSaves(page: Page, answer: (urls: string[], attempt: number) => { status?: number; json: unknown }) {
  const saved: string[][] = [];
  await page.route("**/api/links", async (route) => {
    if (route.request().method() !== "POST") return route.fulfill({ json: { ok: true, links: [] } });
    const urls = (route.request().postDataJSON() as { urls: string[] }).urls;
    saved.push(urls);
    const { status = 200, json } = answer(urls, saved.length);
    await route.fulfill({ status, json });
  });
  return saved;
}

test("a pasted link leads with Save, and Enter saves it and says so", { tag: "@canonical-search" }, async ({ page }) => {
  const saved = await mockLinkSaves(page, (urls) => ({
    json: { ok: true, added: urls.map((url) => ({ url, category: "article", title: "A post · medium.com" })), duplicates: [], invalid: [], failed: [] },
  }));
  const { palette, input } = await openPalette(page);
  // An @ inside the link must not turn on the familiar scope.
  await input.fill("https://medium.com/@writer/a-post");
  const first = palette.getByRole("option").first();
  await expect(first).toContainText("Save to the Research Desk");
  await expect(first).toContainText("a post · medium.com · Articles");
  await expect(first).toHaveAttribute("aria-selected", "true");
  await expect(palette.getByRole("status").filter({ hasText: /^@/ })).toHaveCount(0);
  await input.press("Enter");
  await expect(palette).toBeHidden();
  expect(saved).toEqual([["https://medium.com/@writer/a-post"]]);
  const toast = page.locator(".inbox-toast-card").filter({ hasText: "Saved to the Research Desk" });
  await expect(toast).toBeVisible();
  // A report has nothing to snooze, and with no desk in scope nowhere to open.
  await expect(toast.getByRole("button", { name: /^Snooze/ })).toHaveCount(0);
  await expect(toast.getByRole("button", { name: "Open" })).toHaveCount(0);
  // The saved link doesn't stay in the search box for next time.
  await searchCave(page).click();
  await expect(palette.getByRole("combobox")).toHaveValue("");
});

test("/save <url> saves; bare /save asks for a link instead of closing", { tag: "@canonical-search" }, async ({ page }) => {
  const saved = await mockLinkSaves(page, () => ({ json: { ok: true, added: [], duplicates: ["https://example.com/x"], invalid: [], failed: [] } }));
  const { palette, input } = await openPalette(page);
  await input.fill("/save");
  await expect(palette.getByRole("option").first()).toContainText("Paste a link after /save.");
  await input.press("Enter");
  await expect(palette).toBeVisible();
  await expect(input).toHaveValue("/save ");
  await expect(input).toBeFocused();
  expect(saved).toHaveLength(0);

  await input.pressSequentially("https://example.com/x");
  await input.press("Enter");
  await expect(palette).toBeHidden();
  expect(saved).toEqual([["https://example.com/x"]]);
  await expect(page.locator(".inbox-toast-card").filter({ hasText: "Already on the Research Desk" })).toBeVisible();
});

test("a failed save keeps the link in ⌘K, and Enter tries again", { tag: "@canonical-search" }, async ({ page }) => {
  const saved = await mockLinkSaves(page, (urls, attempt) => attempt === 1
    ? { status: 500, json: { ok: false, error: "failed to write the saved-links store" } }
    : { json: { ok: true, added: urls.map((url) => ({ url, category: "github", title: "OpenCoven/coven-cave" })), duplicates: [] } });
  const { palette, input } = await openPalette(page);
  await input.fill("/link https://github.com/OpenCoven/coven-cave");
  await input.press("Enter");
  await expect(palette.getByRole("alert")).toContainText("Couldn’t save. Cave couldn’t update its saved links.");
  await expect(palette).toBeVisible();
  await expect(input).toHaveValue("/link https://github.com/OpenCoven/coven-cave");
  await input.press("Enter");
  await expect(palette).toBeHidden();
  expect(saved).toHaveLength(2);
  await expect(page.locator(".inbox-toast-card").filter({ hasText: "Saved to the Research Desk" })).toContainText("OpenCoven/coven-cave");
});

test("the palette sits above the page's own bars, so its filters can be pressed", { tag: "@canonical-search" }, async ({ page }) => {
  const { palette, input } = await openPalette(page);
  await input.fill("https://example.com/x");
  const filter = palette.getByRole("toolbar", { name: "Filter search results" }).getByRole("button", { name: /^Actions/ });
  await expect.poll(() => filter.evaluate((element) => {
    const box = element.getBoundingClientRect();
    return element.contains(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2));
  })).toBe(true);
  await filter.click();
  await expect(filter).toHaveAttribute("aria-pressed", "true");
});
