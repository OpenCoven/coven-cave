import { expect, test, type Page } from "@playwright/test";
import { installCompletedFirstUse } from "./fixtures/first-use";
import { installNativeBrowser, PICTURE } from "./fixtures/native-browser";

const TAB = "cave-browser-main-tab-";

async function openBrowser(page: Page, tabs: { id: string; url: string; title?: string }[]) {
  await page.context().addCookies([{ name: "cave_onboarding_dismissed", value: "1", domain: "127.0.0.1", path: "/" }]);
  await page.addInitScript((saved) => {
    localStorage.setItem("cave:onboarding:dismissed", "1");
    if (!localStorage.getItem("cave.browser.pinnedTabs.v1")) {
      localStorage.setItem("cave.browser.pinnedTabs.v1", JSON.stringify(saved.map((tab) => ({ title: "", pinned: true, kind: "pinned", ...tab }))));
    }
  }, tabs);
  const native = await installNativeBrowser(page);
  await installCompletedFirstUse(page, {
    project: { id: "browser-project", name: "Workspace", root: "/tmp/browser-project" },
    familiarIds: ["nova"],
    actingFamiliarId: "nova",
  });
  await page.goto("/?mode=browser");
  const address = page.getByRole("textbox", { name: "Address bar" });
  await expect(address).toBeVisible({ timeout: 45_000 });
  const tab = (name: string) => page.getByRole("tab", { name, exact: true });
  const openTabs = async () => {
    if (!await page.getByRole("tablist", { name: "Open tabs" }).isVisible()) await page.getByRole("button", { name: /open tabs?$/ }).click();
  };
  return {
    native, address, tab, openTabs,
    /** The page on screen, by its title. */
    showing: (name: string) => page.getByRole("region", { name, exact: true }),
    pick: async (name: string) => { await openTabs(); await tab(name).click(); },
  };
}

const urls = async (calls: Promise<{ args: { url?: string } }[]>) => (await calls).map((call) => call.args.url);

test("a page loads once, and the address follows wherever it goes", async ({ page }) => {
  const { native, address, showing, pick } = await openBrowser(page, [{ id: "one", url: "https://one.test/start" }, { id: "two", url: "https://two.test/" }]);
  await expect(showing("Title of /start")).toBeVisible();
  expect(await urls(native.calls("browser_navigate"))).toEqual(["https://one.test/start"]);

  // A link, a redirect or a script: the page is already there.
  await native.pageMoved(`${TAB}one`, "https://one.test/article");
  await expect(address).toHaveValue("https://one.test/article");
  await expect(showing("Title of /article")).toBeVisible();

  // A move without a load.
  await native.pageMovedWithin(`${TAB}one`, "https://one.test/article/part-2", "Part 2");
  await expect(address).toHaveValue("https://one.test/article/part-2");
  await expect(showing("Part 2")).toBeVisible();

  // Another tab and back.
  await pick("two.test");
  await expect(showing("Title of /")).toBeVisible();
  await pick("Part 2");
  await expect(address).toHaveValue("https://one.test/article/part-2");

  await page.waitForTimeout(300);
  expect(await urls(native.calls("browser_navigate"))).toEqual(["https://one.test/start", "https://two.test/"]);
});

test("Back steps through the pages a tab really showed", async ({ page }) => {
  const { native, address, showing } = await openBrowser(page, [{ id: "one", url: "https://one.test/a" }]);
  await expect(showing("Title of /a")).toBeVisible();
  await native.pageMoved(`${TAB}one`, "https://one.test/b");
  await expect(address).toHaveValue("https://one.test/b");
  // Following a link to the page before is a new step, not the page's own Back.
  await native.pageMoved(`${TAB}one`, "https://one.test/a");
  await expect(address).toHaveValue("https://one.test/a");
  const pane = page.getByLabel("Browser controls");
  // Forward is there only when there is somewhere to go.
  await expect(pane.getByRole("button", { name: "Forward" })).toHaveCount(0);
  await pane.getByRole("button", { name: "Back" }).click();
  await expect(address).toHaveValue("https://one.test/b");
  await pane.getByRole("button", { name: "Forward" }).click();
  await expect(address).toHaveValue("https://one.test/a");
  await expect(pane.getByRole("button", { name: "Forward" })).toHaveCount(0);
  await expect(pane.getByRole("button", { name: "Back" })).toBeFocused();
});

test("tabs come back where they were after Cave restarts", async ({ page }) => {
  const { native, showing, pick, openTabs, tab } = await openBrowser(page, [{ id: "one", url: "https://one.test/start" }, { id: "two", url: "https://two.test/" }]);
  await expect(showing("Title of /start")).toBeVisible();
  await native.pageMoved(`${TAB}one`, "https://one.test/article");
  await expect(showing("Title of /article")).toBeVisible();
  await pick("two.test");
  await expect(showing("Title of /")).toBeVisible();

  await page.reload();
  // The tab that wasn't on screen kept its real page and name, and waits.
  await openTabs();
  await expect(tab("Title of /article")).toHaveAttribute("title", "https://one.test/article");
  await expect(tab("Title of /")).toHaveAttribute("aria-selected", "true");
  await expect.poll(() => urls(native.calls("browser_navigate"))).toEqual(["https://two.test/"]);
});

test("a link opened here for one visit does not replace the saved tab", async ({ page }) => {
  const { native, address, showing } = await openBrowser(page, [{ id: "one", url: "https://one.test/start" }]);
  await expect(showing("Title of /start")).toBeVisible();
  const saved = () => page.evaluate(() => JSON.parse(localStorage.getItem("cave.browser.pinnedTabs.v1") ?? "[]").map((entry: { url: string }) => entry.url));
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("cave:open-url-in-browser", { detail: { url: "https://visit.test/once" } })));
  await expect(showing("Title of /once")).toBeVisible();
  expect(await saved()).toEqual(["https://one.test/start"]);
  // Carrying on from there makes it this tab's own page.
  await native.pageMoved(`${TAB}one`, "https://visit.test/next");
  await expect(address).toHaveValue("https://visit.test/next");
  await expect.poll(saved).toEqual(["https://visit.test/next"]);
});

test("Enter on the same address loads the page again", async ({ page }) => {
  const { native, address, showing } = await openBrowser(page, [{ id: "one", url: "https://one.test/start" }]);
  await expect(showing("Title of /start")).toBeVisible();
  await address.press("Enter");
  await expect.poll(async () => (await native.calls("browser_reload")).length).toBe(1);
  await expect(showing("Title of /start")).toBeVisible();
});

test("a refused move keeps the page and its address", async ({ page }) => {
  const { native, address, showing } = await openBrowser(page, [{ id: "one", url: "https://one.test/start" }]);
  await expect(showing("Title of /start")).toBeVisible();
  await native.emit("browser:refused", { label: `${TAB}one`, reason: "not-web" });
  await expect(page.getByRole("status").filter({ hasText: "That link opens an app or a file" })).toBeVisible();
  await expect(address).toHaveValue("https://one.test/start");
});

test("a page that can't open says why, and Try again opens it", async ({ page }, testInfo) => {
  const { native, address, showing } = await openBrowser(page, [{ id: "one", url: "https://one.test/start" }]);
  await expect(showing("Title of /start")).toBeVisible();
  await native.outcome("https://missing.test/", "not-found");
  await address.fill("missing.test");
  await address.press("Enter");

  const message = page.getByRole("alert").filter({ hasText: "Couldn't find missing.test" });
  await expect(message).toBeVisible();
  await expect(address).toHaveValue("https://missing.test/");
  await expect(message.getByRole("button")).toHaveCount(1);
  await page.screenshot({ path: testInfo.outputPath("browser-failed.png") });
  // The web view would cover the message.
  const last = (calls: { args: { sequence?: number } }[]) => Math.max(0, ...calls.map((call) => call.args.sequence ?? 0));
  await expect.poll(async () => last(await native.calls("browser_hide")) > last(await native.calls("browser_set_bounds"))).toBe(true);

  // Back is the page before it, which never left.
  await page.getByLabel("Browser controls").getByRole("button", { name: "Back" }).click();
  await expect(message).toBeHidden();
  await expect(address).toHaveValue("https://one.test/start");
  await expect(showing("Title of /start")).toBeVisible();
  await page.getByLabel("Browser controls").getByRole("button", { name: "Forward" }).click();
  await expect(message).toBeVisible();

  await native.outcome("https://missing.test/", "opens");
  await message.getByRole("button", { name: "Try again" }).click();
  await expect(showing("Title of /")).toBeVisible();
  await expect(message).toBeHidden();
  expect(await urls(native.calls("browser_navigate"))).toEqual(["https://one.test/start", "https://missing.test/", "https://missing.test/", "https://missing.test/"]);
});

test("a page that stops working offers to load it again", async ({ page }) => {
  const { native, showing, pick } = await openBrowser(page, [{ id: "one", url: "https://one.test/start" }, { id: "two", url: "https://two.test/" }]);
  await expect(showing("Title of /start")).toBeVisible();
  await native.emit("browser:failed", { label: `${TAB}one`, url: null, reason: "crashed", sequence: 0 });
  await expect(page.getByRole("alert").filter({ hasText: "This page stopped working" })).toBeVisible();
  await page.getByRole("alert").getByRole("button", { name: "Reload" }).click();
  await expect(showing("Title of /start")).toBeVisible();

  // One that wasn't on screen just loads again when it is opened.
  await pick("two.test");
  await expect(showing("Title of /")).toBeVisible();
  await native.emit("browser:failed", { label: `${TAB}one`, url: null, reason: "crashed", sequence: 0 });
  await expect(page.getByRole("alert").filter({ hasText: "stopped working" })).toHaveCount(0);
  const before = (await native.calls("browser_navigate")).length;
  await pick("Title of /start");
  await expect.poll(async () => (await native.calls("browser_navigate")).length).toBe(before + 1);
});

test("a site that stays silent shows that the Browser is waiting", async ({ page }) => {
  const { native, address, showing } = await openBrowser(page, [{ id: "one", url: "https://one.test/start" }]);
  await expect(showing("Title of /start")).toBeVisible();
  await native.outcome("https://slow.test/", "never answers");
  await address.fill("slow.test");
  await address.press("Enter");
  const bar = page.getByLabel("Browser controls");
  await expect(bar).toHaveAttribute("data-loading", "true");
  await expect(page.getByRole("status").filter({ hasText: "Still waiting for slow.test" })).toBeVisible({ timeout: 15_000 });
  await native.outcome("https://slow.test/", "opens");
  await bar.getByRole("button", { name: "Reload" }).click();
  await expect(showing("Title of /")).toBeVisible();
  await expect(bar).not.toHaveAttribute("data-loading", "true");
  await expect(page.getByRole("status").filter({ hasText: "Still waiting" })).toHaveCount(0);
});

test("a link that asks for a new tab opens beside its page", async ({ page }) => {
  const { native, address, showing, openTabs, tab } = await openBrowser(page, [{ id: "one", url: "https://one.test/start" }, { id: "two", url: "https://two.test/" }]);
  await expect(showing("Title of /start")).toBeVisible();
  // Nobody is clicking in a tab that isn't on screen.
  await native.emit("browser:new-tab", { label: `${TAB}two`, url: "https://ads.test/" });
  await native.emit("browser:new-tab", { label: `${TAB}one`, url: "https://one.test/linked" });
  await openTabs();
  await expect(tab("Title of /linked")).toHaveAttribute("aria-selected", "true");
  await expect(address).toHaveValue("https://one.test/linked");
  await expect(page.getByRole("tablist", { name: "Open tabs" }).getByRole("tab")).toHaveText([/^.?Title of \/start/, /^.?Title of \/linked/, /^.?two\.test/]);

  // One that turns out to be a file closes, and its page is back.
  await native.outcome("https://one.test/report", "stopped");
  await native.emit("browser:new-tab", { label: await page.locator(".browser-site[data-active=true]").getAttribute("data-tab-id").then((id) => `${TAB}${id}`), url: "https://one.test/report" });
  await expect(page.getByRole("tab")).toHaveCount(3);
  await expect(tab("Title of /linked")).toHaveAttribute("aria-selected", "true");
});

test("a download says where it went and can be shown in its folder", async ({ page }) => {
  const { native, showing } = await openBrowser(page, [{ id: "one", url: "https://one.test/start" }]);
  await expect(showing("Title of /start")).toBeVisible();
  const file = { label: `${TAB}one`, url: "https://one.test/report.pdf", name: "report.pdf", path: "/Users/someone/Downloads/report.pdf" };
  await native.emit("browser:download", { ...file, step: "started" });
  const status = page.getByRole("status").filter({ hasText: "report.pdf" });
  await expect(status).toContainText("Downloading report.pdf");
  await native.emit("browser:download", { ...file, step: "saved" });
  await expect(status).toContainText("Saved report.pdf");
  await status.getByRole("button", { name: "Show in folder" }).click();
  await expect(status).toBeHidden();
  expect((await native.calls("shell_reveal_path")).map((call) => call.args)).toEqual([{ path: file.path }]);

  await native.emit("browser:download", { ...file, step: "failed" });
  await expect(status).toContainText("Couldn't download report.pdf");
  await expect(status.getByRole("button", { name: "Try again" })).toBeVisible();
});

test("one field searches, opens an address and finds an open tab", async ({ page }, testInfo) => {
  const { native, address, showing, openTabs } = await openBrowser(page, [{ id: "one", url: "https://one.test/start", title: "Garden notes" }, { id: "two", url: "https://two.test/", title: "Moon calendar" }]);
  await expect(showing("Title of /start")).toBeVisible();
  const viewport = page.locator("[data-native-browser-viewport]");
  const top = (await viewport.boundingBox())!.y;
  const tabs = page.getByRole("tablist", { name: "Open tabs" }).getByRole("tab");

  // The tray moves the page down, so nothing is hidden behind it.
  await address.click();
  await expect(tabs).toHaveCount(2);
  expect((await viewport.boundingBox())!.y).toBeGreaterThan(top + 60);
  await page.screenshot({ path: testInfo.outputPath("browser-tabs.png") });

  await address.fill("moon");
  await expect(tabs).toHaveCount(1);
  await expect(page.getByRole("button", { name: "Search the web for “moon”" })).toBeVisible();
  await page.keyboard.press("ArrowDown");
  await expect(tabs.first()).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(address).toHaveValue("https://two.test/");
  await expect(tabs).toHaveCount(0);
  expect((await viewport.boundingBox())!.y).toBe(top);
  await expect(showing("Title of /"), "the page takes the focus").toBeFocused();

  // The shortcut goes back to the field and shows the tabs.
  await page.keyboard.press("ControlOrMeta+k");
  await expect(address).toBeFocused();
  await expect(tabs).toHaveCount(2);

  // Escape, or leaving, puts the real address back.
  await address.fill("half an idea");
  await page.keyboard.press("Escape");
  await expect(address).toHaveValue("https://two.test/");
  await address.fill("another");
  await page.getByRole("button", { name: "More Browser actions" }).focus();
  await page.getByRole("button", { name: "More Browser actions" }).blur();
  await expect(address).toHaveValue("https://two.test/");

  await address.fill("moon phases");
  await address.press("Enter");
  await expect.poll(async () => (await urls(native.calls("browser_navigate"))).at(-1)).toBe("https://www.google.com/search?q=moon%20phases");

  // Closing from the keyboard keeps the focus in the list.
  await openTabs();
  await tabs.first().focus();
  await page.keyboard.press("Delete");
  await expect(tabs).toHaveCount(1);
  await expect(tabs.first()).toBeFocused();
});

test("the open tabs can be left and closed from the keyboard", async ({ page }) => {
  const { address, showing, openTabs, tab } = await openBrowser(page, ["one", "two", "three"].map((id) => ({ id, url: `https://${id}.test/${id}` })));
  await expect(showing("Title of /one")).toBeVisible();
  const list = page.getByRole("tablist", { name: "Open tabs" });
  await openTabs();
  await tab("two.test").focus();
  await page.keyboard.press("Escape");
  await expect(list).toBeHidden();
  await expect(address).toBeFocused();

  await openTabs();
  await page.getByRole("button", { name: "Close tab: two.test" }).focus();
  await page.keyboard.press("Enter");
  await expect(list.getByRole("tab")).toHaveCount(2);
  await expect(tab("three.test")).toBeFocused();
});

test("a new tab loads nothing until someone picks an address", async ({ page }, testInfo) => {
  const { native, address, showing } = await openBrowser(page, []);
  await expect(showing("New tab")).toBeVisible();
  await expect(page.getByText("Where to?")).toBeVisible();
  await expect(address).toHaveValue("");
  await page.waitForTimeout(400);
  expect(await native.calls("browser_navigate")).toHaveLength(0);
  await page.screenshot({ path: testInfo.outputPath("browser-new-tab.png") });
  await page.getByRole("button", { name: "Docs" }).click();
  await expect(address).toHaveValue(/^https:\/\/docs\.opencoven\.ai/);
  await page.keyboard.press("Tab");
  await page.getByRole("button", { name: "More Browser actions" }).click();
  await page.getByRole("menuitem", { name: "New tab" }).click();
  await expect(showing("New tab")).toBeVisible();
  await expect(address).toBeFocused();
});

test("tab icons are drawn by Cave, so no one else learns which sites are open", async ({ page }) => {
  const outside: string[] = [];
  page.on("request", (request) => { if (!["127.0.0.1", "localhost"].includes(new URL(request.url()).hostname)) outside.push(request.url()); });
  const { openTabs, showing } = await openBrowser(page, [{ id: "one", url: "https://www.garden.test/" }, { id: "two", url: "http://192.168.0.9:8080/" }]);
  await expect(showing("Title of /")).toBeVisible();
  await openTabs();
  await page.waitForTimeout(500);
  expect(outside.filter((url) => /favicon|garden|192\.168/.test(url))).toEqual([]);
  const icons = page.getByRole("tablist", { name: "Open tabs" }).locator(".browser-tab-icon");
  await expect(icons.first()).toHaveText("G");
  await expect(icons.last().locator("svg"), "a number says nothing, so it gets a globe").toBeVisible();
});

test("a link from another page opens in the tab on screen, whichever tab that is", async ({ page }) => {
  const { native, address, showing, pick } = await openBrowser(page, [{ id: "one", url: "https://one.test/first" }, { id: "two", url: "https://two.test/second" }]);
  await expect(showing("Title of /first")).toBeVisible();
  await pick("two.test");
  await expect(showing("Title of /second")).toBeVisible();
  await page.getByRole("button", { name: "Tasks", exact: true }).click();
  await expect(address).toBeHidden();

  await page.evaluate(() => window.dispatchEvent(new CustomEvent("cave:open-url-in-browser", { detail: { url: "https://visit.test/once" } })));
  await expect(address).toHaveValue("https://visit.test/once");
  await expect(showing("Title of /once"), "the page on screen is the one in the address").toBeVisible();
  expect((await native.calls("browser_navigate")).at(-1)?.args).toMatchObject({ label: "main-tab-two", url: "https://visit.test/once" });
});

test("asking about a page opens a message the person finishes and sends", async ({ page }, testInfo) => {
  const sent: string[] = [];
  page.on("request", (request) => { if (request.method() === "POST" && new URL(request.url()).pathname.startsWith("/api/chat")) sent.push(request.url()); });
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { readText: async () => (window as unknown as { copied?: string }).copied ?? "" } });
  });
  await page.route("**/api/sessions/list**", (route) => route.fulfill({ json: { ok: true, sessions: [] } }));
  await page.route("**/api/familiars**", (route) => route.fulfill({ json: { ok: true, familiars: [{ id: "nova", display_name: "Nova", role: "Guide", status: "active" }] } }));
  await page.route("**/api/projects**", (route) => route.fulfill({ json: { ok: true, projects: [{ id: "browser-project", name: "Workspace", root: "/tmp/browser-project", access: "write", createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z" }] } }));
  const { showing } = await openBrowser(page, [{ id: "one", url: "https://one.test/moon", title: "Moon calendar" }]);
  await expect(showing("Title of /moon")).toBeVisible();
  const menu = async () => {
    await page.getByRole("button", { name: "More Browser actions" }).click();
    await page.getByRole("menuitem", { name: "Ask about copied text" }).click();
  };
  await menu();
  await expect(page.getByText("Copy some text on the page first.")).toBeVisible();

  await page.evaluate(() => { (window as unknown as { copied: string }).copied = "Full moon on Friday\nBring a coat"; });
  await menu();
  const message = page.getByRole("textbox", { name: "Message", exact: true });
  // Chat asks for a project when none is chosen, and holds the message until then.
  await page.getByRole("button", { name: "Use Workspace" }).click({ timeout: 30_000 });
  await expect(message).toHaveValue(/About this page: “Title of \/moon”\nhttps:\/\/one\.test\/moon\n[\s\S]*> Full moon on Friday\n> Bring a coat/, { timeout: 30_000 });
  await page.waitForTimeout(500);
  await page.screenshot({ path: testInfo.outputPath("browser-ask.png") });
  expect(sent.filter((url) => /send/.test(url)), "nothing is sent for them").toEqual([]);
});

/** Cave on a Mac, where it can read the page it shows. */
const onMac = (page: Page) => page.addInitScript(() => {
  Object.defineProperty(navigator, "userAgentData", { configurable: true, value: { platform: "macOS" } });
  Object.defineProperty(navigator, "platform", { configurable: true, value: "MacIntel" });
});

test("selected text and a picture go to a message, and only when asked", async ({ page }, testInfo) => {
  const sent: string[] = [];
  page.on("request", (request) => { if (request.method() === "POST" && new URL(request.url()).pathname.startsWith("/api/chat/send")) sent.push(request.url()); });
  await onMac(page);
  await page.route("**/api/sessions/list**", (route) => route.fulfill({ json: { ok: true, sessions: [] } }));
  await page.route("**/api/familiars**", (route) => route.fulfill({ json: { ok: true, familiars: [{ id: "nova", display_name: "Nova", role: "Guide", status: "active" }] } }));
  await page.route("**/api/projects**", (route) => route.fulfill({ json: { ok: true, projects: [{ id: "browser-project", name: "Workspace", root: "/tmp/browser-project", access: "write", createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z" }] } }));
  const { native, showing } = await openBrowser(page, [{ id: "one", url: "https://one.test/moon", title: "Moon calendar" }]);
  await expect(showing("Title of /moon")).toBeVisible();
  const choose = async (name: string) => {
    await page.getByRole("button", { name: "More Browser actions" }).click();
    await page.getByRole("menuitem", { name }).click();
  };
  await page.getByRole("button", { name: "More Browser actions" }).click();
  await expect(page.getByRole("menuitem", { name: "Ask about copied text" }), "selected text takes its place").toHaveCount(0);
  await page.keyboard.press("Escape");
  expect(await native.calls("browser_read_selection"), "opening the menu reads nothing").toEqual([]);

  await native.answer("browser_read_selection", "");
  await choose("Ask about selected text");
  await expect(page.getByText("Select some text on the page first.")).toBeVisible();
  await native.answer("browser_take_picture", "refused");
  await choose("Ask with a picture of the page");
  await expect(page.getByText("Couldn't take a picture of this page. Try again.")).toBeVisible();

  await native.answer("browser_take_picture", PICTURE);
  await choose("Ask with a picture of the page");
  await page.getByRole("button", { name: "Use Workspace" }).click({ timeout: 30_000 });
  const message = page.getByRole("textbox", { name: "Message", exact: true });
  await expect(message).toHaveValue(/About this page: “Title of \/moon”\nhttps:\/\/one\.test\/moon\n\nThe picture shows the page as I see it\./, { timeout: 30_000 });
  await expect(page.getByRole("button", { name: "Remove page.jpg" })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("browser-picture.png") });
  expect(sent, "nothing is sent for them").toEqual([]);
});

test("a page is shared only as itself: not while it opens, and not after it changes", async ({ page }) => {
  await onMac(page);
  const { native, address, showing } = await openBrowser(page, [{ id: "one", url: "https://one.test/moon" }]);
  await expect(showing("Title of /moon")).toBeVisible();
  const askAboutSelection = async () => {
    await page.getByRole("button", { name: "More Browser actions" }).click();
    await page.getByRole("menuitem", { name: "Ask about selected text" }).click();
  };
  await native.answer("browser_read_selection", "The moon page", 1_500);
  await askAboutSelection();
  await expect.poll(async () => (await native.calls("browser_read_selection")).length).toBe(1);
  await native.pageMoved("cave-browser-main-tab-one", "https://one.test/tides");
  await expect(page.getByText("The page changed first, so nothing was added. Try again.")).toBeVisible();

  await native.outcome("https://slow.test/", "never answers");
  await address.fill("https://slow.test/");
  await address.press("Enter");
  await askAboutSelection();
  await expect(page.getByText("This page hasn't opened yet. Try again when it has.")).toBeVisible();
  expect((await native.calls("browser_read_selection")).length, "the old page is not read").toBe(1);
  await expect(address).toHaveValue("https://slow.test/");
});

test("a page saves to a project once", async ({ page }, testInfo) => {
  let sources: { id: string; url: string; title: string; kind: string }[] = [];
  await page.route("**/api/projects**", (route) => route.fulfill({ json: { ok: true, projects: [{ id: "garden", name: "Moon garden", root: "/tmp/garden", access: "write", createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z" }] } }));
  await page.route("**/api/projects/garden/sources**", (route) => {
    const request = route.request();
    if (request.method() === "POST") {
      sources = [{ id: "s1", ...request.postDataJSON() }];
      return route.fulfill({ status: 201, json: { ok: true, source: sources[0] } });
    }
    if (request.method() === "DELETE") { sources = []; return route.fulfill({ json: { ok: true, removed: true } }); }
    return route.fulfill({ json: { ok: true, sources } });
  });
  const { showing } = await openBrowser(page, [{ id: "one", url: "https://one.test/moon" }]);
  await expect(showing("Title of /moon")).toBeVisible();
  const save = async () => {
    await page.getByRole("button", { name: "More Browser actions" }).click();
    await page.getByRole("menuitem", { name: "Save to a project" }).click();
    await page.getByRole("menuitem", { name: "Moon garden" }).click();
  };
  await save();
  await expect(page.getByText("Saved to Moon garden. Familiars with Full access to it can read the link.")).toBeVisible();
  expect(sources).toEqual([{ id: "s1", kind: "link", title: "Title of /moon", url: "https://one.test/moon", body: "" }]);
  await page.screenshot({ path: testInfo.outputPath("browser-saved.png") });
  await save();
  await expect(page.getByText("This page is already in Moon garden.")).toBeVisible();
});

test("saving a page can be undone, and a failure says so", async ({ page }) => {
  const calls: string[] = [];
  let broken = false;
  await page.route("**/api/projects**", (route) => route.fulfill({ json: { ok: true, projects: [{ id: "garden", name: "Moon garden", root: "/tmp/garden", access: "write", createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z" }] } }));
  await page.route("**/api/projects/garden/sources**", (route) => {
    const request = route.request();
    calls.push(`${request.method()} ${new URL(request.url()).search}`);
    if (request.method() === "GET") return route.fulfill({ json: { ok: true, sources: [] } });
    if (broken) return route.fulfill({ status: 409, json: { ok: false, error: "A project can hold up to 200 sources. Remove one first." } });
    return route.fulfill({ json: { ok: true, source: { id: "s1" } } });
  });
  const { showing } = await openBrowser(page, [{ id: "one", url: "https://one.test/moon" }]);
  await expect(showing("Title of /moon")).toBeVisible();
  const save = async () => {
    await page.getByRole("button", { name: "More Browser actions" }).click();
    await page.getByRole("menuitem", { name: "Save to a project" }).click();
    await page.getByRole("menuitem", { name: "Moon garden" }).click();
  };
  await save();
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(page.getByText("Removed from Moon garden.")).toBeVisible();
  expect(calls.at(-1)).toBe("DELETE ?sourceId=s1");
  broken = true;
  await save();
  await expect(page.getByText("Couldn't save this page to Moon garden. A project can hold up to 200 sources. Remove one first.")).toBeVisible();
});

test("a hidden page that was shut down to free memory loads again when you return", async ({ page }) => {
  const { native, showing, pick } = await openBrowser(page, [{ id: "one", url: "https://one.test/start" }, { id: "two", url: "https://two.test/next" }]);
  await expect(showing("Title of /start")).toBeVisible();
  await pick("two.test");
  await expect(showing("Title of /next")).toBeVisible();
  await native.emit("browser:failed", { label: `${TAB}one`, url: "https://one.test/start", reason: "crashed", sequence: 0 });
  await pick("Title of /start");
  await expect(showing("Title of /start")).toBeVisible();
  await expect(page.getByText("This page stopped working")).toHaveCount(0);
  await expect.poll(async () => await urls(native.calls("browser_navigate"))).toEqual(["https://one.test/start", "https://two.test/next", "https://one.test/start"]);
});

test("the address follows a page you went back to", async ({ page }) => {
  const { native, address, showing, pick } = await openBrowser(page, [{ id: "one", url: "https://one.test/start" }, { id: "two", url: "https://two.test/next" }]);
  await expect(showing("Title of /start")).toBeVisible();
  await pick("two.test");
  await expect(address).toHaveValue("https://two.test/next");
  await expect(showing("Title of /next")).toBeVisible();
  await page.getByRole("button", { name: "Go back", exact: true }).click();
  await expect(address).toHaveValue("https://one.test/start");
  await native.pageMoved(`${TAB}one`, "https://one.test/article");
  await expect(address).toHaveValue("https://one.test/article");
});

test("a link opened for one visit stays unsaved through a redirect and a tab switch", async ({ page }) => {
  const { native, address, showing, pick } = await openBrowser(page, [{ id: "one", url: "https://one.test/start" }, { id: "two", url: "https://two.test/next" }]);
  await expect(showing("Title of /start")).toBeVisible();
  const saved = () => page.evaluate(() => JSON.parse(localStorage.getItem("cave.browser.pinnedTabs.v1") ?? "[]").map((entry: { url: string }) => entry.url));
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("cave:open-url-in-browser", { detail: { url: "https://visit.test/once" } })));
  await expect(showing("Title of /once")).toBeVisible();
  const { sequence } = (await native.calls("browser_navigate")).at(-1)!.args;
  for (const phase of ["started", "finished"]) await native.emit("browser:page-load", { label: `${TAB}one`, url: "https://www.visit.test/once", phase, sequence });
  await expect(address).toHaveValue("https://www.visit.test/once");
  await pick("two.test");
  await expect(address).toHaveValue("https://two.test/next");
  await expect(showing("Title of /next")).toBeVisible();
  expect(await saved()).toEqual(["https://one.test/start", "https://two.test/next"]);
});

test("the address follows a link clicked after coming back from a failed page", async ({ page }) => {
  const { native, address, showing } = await openBrowser(page, [{ id: "one", url: "https://one.test/start" }]);
  await expect(showing("Title of /start")).toBeVisible();
  await native.outcome("https://missing.test/", "not-found");
  await address.fill("missing.test");
  await address.press("Enter");
  await expect(page.getByRole("alert").filter({ hasText: "Couldn't find missing.test" })).toBeVisible();
  await page.getByLabel("Browser controls").getByRole("button", { name: "Back" }).click();
  await expect(address).toHaveValue("https://one.test/start");
  await native.pageMoved(`${TAB}one`, "https://one.test/article");
  await expect(address).toHaveValue("https://one.test/article");
});

test("a file opened in a new tab finishes after the tab closes", async ({ page }) => {
  const { native, showing } = await openBrowser(page, [{ id: "one", url: "https://one.test/start" }]);
  await expect(showing("Title of /start")).toBeVisible();
  await native.outcome("https://one.test/report", "never answers");
  await native.emit("browser:new-tab", { label: `${TAB}one`, url: "https://one.test/report" });
  await expect(page.getByRole("button", { name: "2 open tabs" })).toBeVisible();
  await expect.poll(async () => (await urls(native.calls("browser_navigate"))).at(-1)).toBe("https://one.test/report");
  const { label: asked, sequence } = (await native.calls("browser_navigate")).at(-1)!.args;
  const file = { label: `cave-browser-${asked}`, url: "https://one.test/report", name: "report.zip", path: "/Users/someone/Downloads/report.zip" };
  await native.emit("browser:download", { ...file, step: "started" });
  await native.emit("browser:failed", { label: file.label, url: file.url, reason: "stopped", sequence });
  await expect(page.getByRole("button", { name: "1 open tab" })).toBeVisible();
  const closed = async () => (await native.calls("browser_close")).map((call) => call.args.label).includes(asked);
  // The web view is what reports the file, so it goes only once that is done.
  expect(await closed()).toBe(false);
  await native.emit("browser:download", { ...file, step: "saved" });
  await expect(page.getByRole("status").filter({ hasText: "Saved report.zip" })).toBeVisible();
  await expect.poll(closed).toBe(true);
});

test("a refused redirect says why, and a tab opened for it closes", async ({ page }) => {
  const { native, address, showing } = await openBrowser(page, [{ id: "one", url: "https://one.test/start" }]);
  await expect(showing("Title of /start")).toBeVisible();
  const why = page.getByRole("status").filter({ hasText: "The Browser can't open Cave itself" });
  // WebKit reports a refused move as a load that stopped.
  const refuse = async (label: string) => {
    await native.emit("browser:refused", { label, reason: "cave" });
    await native.emit("browser:failed", { label, url: "http://127.0.0.1:3000/", reason: "stopped", sequence: 0 });
  };
  await refuse(`${TAB}one`);
  await expect(why).toBeVisible();
  await expect(address).toHaveValue("https://one.test/start");

  await native.outcome("https://one.test/trap", "never answers");
  await native.emit("browser:new-tab", { label: `${TAB}one`, url: "https://one.test/trap" });
  await expect(page.getByRole("button", { name: "2 open tabs" })).toBeVisible();
  await expect.poll(async () => (await urls(native.calls("browser_navigate"))).at(-1)).toBe("https://one.test/trap");
  await refuse(`cave-browser-${(await native.calls("browser_navigate")).at(-1)!.args.label}`);
  await expect(page.getByRole("button", { name: "1 open tab" })).toBeVisible();
  await expect(address).toHaveValue("https://one.test/start");
  await expect(why).toBeVisible();
});

test("a screen reader hears what every Browser control does", async ({ page }) => {
  const { native, address, showing, openTabs } = await openBrowser(page, [{ id: "one", url: "https://one.test/start" }, { id: "two", url: "https://two.test/" }]);
  await expect(showing("Title of /start")).toBeVisible();
  await openTabs();
  const pane = page.locator(".browser-pane");

  await expect(page.getByLabel("Browser controls")).toMatchAriaSnapshot(`
    - button "Back" [disabled]
    - textbox "Address bar"
    - button "Reload"
    - button "2 open tabs" [expanded]
    - button "More Browser actions"
  `);
  await expect(page.getByRole("tablist", { name: "Open tabs" })).toMatchAriaSnapshot(`
    - tablist "Open tabs":
      - tab "Title of /start" [selected]
      - tab "two.test"
  `);
  const unnamed = await pane.locator("button, input, [role=tab], [role=button]").evaluateAll((controls) => controls
    .filter((control) => (control as HTMLElement).offsetParent !== null)
    .filter((control) => !(control.getAttribute("aria-label") || control.textContent?.trim() || (control as HTMLInputElement).labels?.length))
    .map((control) => control.outerHTML.slice(0, 120)));
  expect(unnamed, "every control has a name").toEqual([]);

  // Loading and failing are announced, not only drawn.
  await page.keyboard.press("Escape");
  await native.outcome("https://missing.test/", "not-found");
  await address.fill("https://missing.test/");
  await address.press("Enter");
  await expect(page.getByRole("alert").filter({ hasText: "Couldn't find missing.test" })).toBeVisible();
});

test("the loading line stays still for people who ask for less motion", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  const { native, address, showing } = await openBrowser(page, [{ id: "one", url: "https://one.test/start" }]);
  await expect(showing("Title of /start")).toBeVisible();
  await native.outcome("https://slow.test/", "never answers");
  await address.fill("https://slow.test/");
  await address.press("Enter");
  const bar = page.locator(".browser-toolbar[data-loading]");
  await expect(bar).toBeVisible();
  const line = () => bar.evaluate((node) => getComputedStyle(node, "::after").animationName);
  expect(await line()).toBe("browser-loading");

  await page.emulateMedia({ reducedMotion: "reduce" });
  expect(await line()).toBe("none");
  const moving = await page.locator(".browser-pane").evaluate((pane) => document.getAnimations()
    .filter((animation) => pane.contains((animation.effect as KeyframeEffect | null)?.target ?? null) && animation.playState === "running").length);
  expect(moving, "nothing in the Browser moves").toBe(0);
});
