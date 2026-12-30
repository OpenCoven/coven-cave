import { expect, test, type Page } from "@playwright/test";
import { installCompletedFirstUse } from "./fixtures/first-use";
import { installNativeBrowser } from "./fixtures/native-browser";

const TAB = "cave-browser-main-tab-";

async function openBrowser(page: Page, tabs: { id: string; url: string; title?: string }[]) {
  await page.context().addCookies([{ name: "cave_onboarding_dismissed", value: "1", domain: "127.0.0.1", path: "/" }]);
  await page.addInitScript((saved) => {
    localStorage.setItem("cave:onboarding:dismissed", "1");
    if (!localStorage.getItem("cave.browser.pinnedTabs.v1")) {
      localStorage.setItem("cave.browser.pinnedTabs.v1", JSON.stringify(saved.map((tab) => ({ title: "", pinned: true, kind: "pinned", ...tab }))));
      localStorage.setItem("cave.browser.railPinned.v1", "1");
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
  return { native, address, tab: (name: string) => page.getByRole("tab", { name, exact: true }) };
}

const urls = async (calls: Promise<{ args: { url?: string } }[]>) => (await calls).map((call) => call.args.url);

test("a page loads once, and the address follows wherever it goes", async ({ page }) => {
  const { native, address, tab } = await openBrowser(page, [{ id: "one", url: "https://one.test/start" }, { id: "two", url: "https://two.test/" }]);
  await expect(tab("Title of /start")).toBeVisible();
  expect(await urls(native.calls("browser_navigate"))).toEqual(["https://one.test/start"]);

  // A link, a redirect or a script: the page is already there.
  await native.pageMoved(`${TAB}one`, "https://one.test/article");
  await expect(address).toHaveValue("https://one.test/article");
  await expect(tab("Title of /article")).toBeVisible();

  // A move without a load.
  await native.pageMovedWithin(`${TAB}one`, "https://one.test/article/part-2", "Part 2");
  await expect(address).toHaveValue("https://one.test/article/part-2");
  await expect(tab("Part 2")).toHaveAttribute("aria-selected", "true");

  // Another tab and back.
  await tab("two.test").click();
  await expect(tab("Title of /")).toBeVisible();
  await tab("Part 2").click();
  await expect(address).toHaveValue("https://one.test/article/part-2");

  await page.waitForTimeout(300);
  expect(await urls(native.calls("browser_navigate"))).toEqual(["https://one.test/start", "https://two.test/"]);
});

test("Back steps through the pages a tab really showed", async ({ page }) => {
  const { native, address, tab } = await openBrowser(page, [{ id: "one", url: "https://one.test/a" }]);
  await expect(tab("Title of /a")).toBeVisible();
  await native.pageMoved(`${TAB}one`, "https://one.test/b");
  await expect(address).toHaveValue("https://one.test/b");
  // Following a link to the page before is a new step, not the page's own Back.
  await native.pageMoved(`${TAB}one`, "https://one.test/a");
  await expect(address).toHaveValue("https://one.test/a");
  const pane = page.getByLabel("Browser controls");
  await expect(pane.getByRole("button", { name: "Forward" })).toBeDisabled();
  await pane.getByRole("button", { name: "Back" }).click();
  await expect(address).toHaveValue("https://one.test/b");
  await expect(pane.getByRole("button", { name: "Forward" })).toBeEnabled();
});

test("tabs come back where they were after Cave restarts", async ({ page }) => {
  const { native, tab } = await openBrowser(page, [{ id: "one", url: "https://one.test/start" }, { id: "two", url: "https://two.test/" }]);
  await expect(tab("Title of /start")).toBeVisible();
  await native.pageMoved(`${TAB}one`, "https://one.test/article");
  await expect(tab("Title of /article")).toBeVisible();
  await tab("two.test").click();
  await expect(tab("Title of /")).toBeVisible();

  await page.reload();
  // The tab that wasn't on screen kept its real page and name, and waits.
  await expect(tab("Title of /article")).toHaveAttribute("title", "https://one.test/article");
  await expect(tab("Title of /")).toHaveAttribute("aria-selected", "true");
  await expect.poll(() => urls(native.calls("browser_navigate"))).toEqual(["https://two.test/"]);
});

test("a link opened here for one visit does not replace the saved tab", async ({ page }) => {
  const { native, address, tab } = await openBrowser(page, [{ id: "one", url: "https://one.test/start" }]);
  await expect(tab("Title of /start")).toBeVisible();
  const saved = () => page.evaluate(() => JSON.parse(localStorage.getItem("cave.browser.pinnedTabs.v1") ?? "[]").map((entry: { url: string }) => entry.url));
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("cave:open-url-in-browser", { detail: { url: "https://visit.test/once" } })));
  await expect(tab("Title of /once")).toBeVisible();
  expect(await saved()).toEqual(["https://one.test/start"]);
  // Carrying on from there makes it this tab's own page.
  await native.pageMoved(`${TAB}one`, "https://visit.test/next");
  await expect(address).toHaveValue("https://visit.test/next");
  await expect.poll(saved).toEqual(["https://visit.test/next"]);
});

test("Enter on the same address loads the page again", async ({ page }) => {
  const { native, address, tab } = await openBrowser(page, [{ id: "one", url: "https://one.test/start" }]);
  await expect(tab("Title of /start")).toBeVisible();
  await address.press("Enter");
  await expect.poll(async () => (await native.calls("browser_reload")).length).toBe(1);
  await expect(tab("Title of /start")).toBeVisible();
});

test("a refused move keeps the page and its address", async ({ page }) => {
  const { native, address, tab } = await openBrowser(page, [{ id: "one", url: "https://one.test/start" }]);
  await expect(tab("Title of /start")).toBeVisible();
  await native.emit("browser:refused", { label: `${TAB}one`, reason: "not-web" });
  await expect(page.getByRole("status").filter({ hasText: "That link opens an app or a file" })).toBeVisible();
  await expect(address).toHaveValue("https://one.test/start");
});

test("a page that can't open says why, and Try again opens it", async ({ page }, testInfo) => {
  const { native, address, tab } = await openBrowser(page, [{ id: "one", url: "https://one.test/start" }]);
  await expect(tab("Title of /start")).toBeVisible();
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
  await expect(tab("Title of /start")).toBeVisible();
  await page.getByLabel("Browser controls").getByRole("button", { name: "Forward" }).click();
  await expect(message).toBeVisible();

  await native.outcome("https://missing.test/", "opens");
  await message.getByRole("button", { name: "Try again" }).click();
  await expect(tab("Title of /")).toBeVisible();
  await expect(message).toBeHidden();
  expect(await urls(native.calls("browser_navigate"))).toEqual(["https://one.test/start", "https://missing.test/", "https://missing.test/", "https://missing.test/"]);
});

test("a page that stops working offers to load it again", async ({ page }) => {
  const { native, tab } = await openBrowser(page, [{ id: "one", url: "https://one.test/start" }, { id: "two", url: "https://two.test/" }]);
  await expect(tab("Title of /start")).toBeVisible();
  await native.emit("browser:failed", { label: `${TAB}one`, url: null, reason: "crashed", sequence: 0 });
  await expect(page.getByRole("alert").filter({ hasText: "This page stopped working" })).toBeVisible();
  await page.getByRole("alert").getByRole("button", { name: "Reload" }).click();
  await expect(tab("Title of /start")).toBeVisible();

  // One that wasn't on screen just loads again when it is opened.
  await tab("two.test").click();
  await expect(tab("Title of /")).toBeVisible();
  await native.emit("browser:failed", { label: `${TAB}one`, url: null, reason: "crashed", sequence: 0 });
  await expect(page.getByRole("alert").filter({ hasText: "stopped working" })).toHaveCount(0);
  const before = (await native.calls("browser_navigate")).length;
  await tab("Title of /start").click();
  await expect.poll(async () => (await native.calls("browser_navigate")).length).toBe(before + 1);
});

test("a site that stays silent shows that the Browser is waiting", async ({ page }) => {
  const { native, address, tab } = await openBrowser(page, [{ id: "one", url: "https://one.test/start" }]);
  await expect(tab("Title of /start")).toBeVisible();
  await native.outcome("https://slow.test/", "never answers");
  await address.fill("slow.test");
  await address.press("Enter");
  const bar = page.getByLabel("Browser controls");
  await expect(bar).toHaveAttribute("data-loading", "true");
  await expect(page.getByRole("status").filter({ hasText: "Still waiting for slow.test" })).toBeVisible({ timeout: 15_000 });
  await native.outcome("https://slow.test/", "opens");
  await bar.getByRole("button", { name: "Reload" }).click();
  await expect(tab("Title of /")).toBeVisible();
  await expect(bar).not.toHaveAttribute("data-loading", "true");
  await expect(page.getByRole("status").filter({ hasText: "Still waiting" })).toHaveCount(0);
});

test("a link that asks for a new tab opens beside its page", async ({ page }) => {
  const { native, address, tab } = await openBrowser(page, [{ id: "one", url: "https://one.test/start" }, { id: "two", url: "https://two.test/" }]);
  await expect(tab("Title of /start")).toBeVisible();
  // Nobody is clicking in a tab that isn't on screen.
  await native.emit("browser:new-tab", { label: `${TAB}two`, url: "https://ads.test/" });
  await native.emit("browser:new-tab", { label: `${TAB}one`, url: "https://one.test/linked" });
  await expect(tab("Title of /linked")).toHaveAttribute("aria-selected", "true");
  await expect(address).toHaveValue("https://one.test/linked");
  await expect(page.getByRole("tablist", { name: "Open tabs" }).getByRole("tab")).toHaveText(["Title of /start", "Title of /linked", "two.test"]);

  // One that turns out to be a file closes, and its page is back.
  await native.outcome("https://one.test/report", "stopped");
  await native.emit("browser:new-tab", { label: await page.locator(".browser-site[data-active=true]").getAttribute("data-tab-id").then((id) => `${TAB}${id}`), url: "https://one.test/report" });
  await expect(page.getByRole("tab")).toHaveCount(3);
  await expect(tab("Title of /linked")).toHaveAttribute("aria-selected", "true");
});

test("a download says where it went and can be shown in its folder", async ({ page }) => {
  const { native, tab } = await openBrowser(page, [{ id: "one", url: "https://one.test/start" }]);
  await expect(tab("Title of /start")).toBeVisible();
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

test("the address follows a page you went back to", async ({ page }) => {
  const { native, address, tab } = await openBrowser(page, [{ id: "one", url: "https://one.test/start" }, { id: "two", url: "https://two.test/next" }]);
  await expect(tab("Title of /start")).toBeVisible();
  await tab("two.test").click();
  await expect(address).toHaveValue("https://two.test/next");
  await expect(tab("Title of /next")).toBeVisible();
  await page.getByRole("button", { name: "Go back", exact: true }).click();
  await expect(address).toHaveValue("https://one.test/start");
  await native.pageMoved(`${TAB}one`, "https://one.test/article");
  await expect(address).toHaveValue("https://one.test/article");
});

test("a link opened for one visit stays unsaved through a redirect and a tab switch", async ({ page }) => {
  const { native, address, tab } = await openBrowser(page, [{ id: "one", url: "https://one.test/start" }, { id: "two", url: "https://two.test/next" }]);
  await expect(tab("Title of /start")).toBeVisible();
  const saved = () => page.evaluate(() => JSON.parse(localStorage.getItem("cave.browser.pinnedTabs.v1") ?? "[]").map((entry: { url: string }) => entry.url));
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("cave:open-url-in-browser", { detail: { url: "https://visit.test/once" } })));
  await expect(tab("Title of /once")).toBeVisible();
  const { sequence } = (await native.calls("browser_navigate")).at(-1)!.args;
  for (const phase of ["started", "finished"]) await native.emit("browser:page-load", { label: `${TAB}one`, url: "https://www.visit.test/once", phase, sequence });
  await expect(address).toHaveValue("https://www.visit.test/once");
  await tab("two.test").click();
  await expect(address).toHaveValue("https://two.test/next");
  await expect(tab("Title of /next")).toBeVisible();
  expect(await saved()).toEqual(["https://one.test/start", "https://two.test/next"]);
});

test("the address follows a link clicked after coming back from a failed page", async ({ page }) => {
  const { native, address, tab } = await openBrowser(page, [{ id: "one", url: "https://one.test/start" }]);
  await expect(tab("Title of /start")).toBeVisible();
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
  const { native, tab } = await openBrowser(page, [{ id: "one", url: "https://one.test/start" }]);
  await expect(tab("Title of /start")).toBeVisible();
  await native.outcome("https://one.test/report", "never answers");
  await native.emit("browser:new-tab", { label: `${TAB}one`, url: "https://one.test/report" });
  await expect(page.getByRole("tab")).toHaveCount(2);
  await expect.poll(async () => (await urls(native.calls("browser_navigate"))).at(-1)).toBe("https://one.test/report");
  const { label: asked, sequence } = (await native.calls("browser_navigate")).at(-1)!.args;
  const file = { label: `cave-browser-${asked}`, url: "https://one.test/report", name: "report.zip", path: "/Users/someone/Downloads/report.zip" };
  await native.emit("browser:download", { ...file, step: "started" });
  await native.emit("browser:failed", { label: file.label, url: file.url, reason: "stopped", sequence });
  await expect(page.getByRole("tab")).toHaveCount(1);
  const closed = async () => (await native.calls("browser_close")).map((call) => call.args.label).includes(asked);
  // The web view is what reports the file, so it goes only once that is done.
  expect(await closed()).toBe(false);
  await native.emit("browser:download", { ...file, step: "saved" });
  await expect(page.getByRole("status").filter({ hasText: "Saved report.zip" })).toBeVisible();
  await expect.poll(closed).toBe(true);
});

test("a refused redirect says why, and a tab opened for it closes", async ({ page }) => {
  const { native, address, tab } = await openBrowser(page, [{ id: "one", url: "https://one.test/start" }]);
  await expect(tab("Title of /start")).toBeVisible();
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
  await expect(page.getByRole("tab")).toHaveCount(2);
  await expect.poll(async () => (await urls(native.calls("browser_navigate"))).at(-1)).toBe("https://one.test/trap");
  await refuse(`cave-browser-${(await native.calls("browser_navigate")).at(-1)!.args.label}`);
  await expect(page.getByRole("tab")).toHaveCount(1);
  await expect(address).toHaveValue("https://one.test/start");
  await expect(why).toBeVisible();
});
