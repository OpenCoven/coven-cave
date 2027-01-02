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
  return { native, address: page.getByRole("textbox", { name: "Address bar" }), tab: (name: string) => page.getByRole("tab", { name, exact: true }) };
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
