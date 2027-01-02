import { expect, test } from "@playwright/test";
import { installCompletedFirstUse } from "../fixtures/first-use";

// #7313: the Browser has one bar. On a phone it must stay on one line, inside
// the screen, with controls big enough to touch.
test("the Browser's bar and open tabs fit a phone", async ({ page }, testInfo) => {
  await page.context().addCookies([{ name: "cave_onboarding_dismissed", value: "1", domain: "127.0.0.1", path: "/" }]);
  await page.addInitScript(() => {
    localStorage.setItem("cave:onboarding:dismissed", "1");
    localStorage.setItem("cave.browser.pinnedTabs.v1", JSON.stringify([
      { id: "one", url: "https://one.test/a-very-long-address/that-does-not-fit/on-a-phone", title: "Garden notes for the longest night of the year", pinned: true, kind: "pinned" },
      { id: "two", url: "https://two.test/", title: "Moon calendar", pinned: true, kind: "pinned" },
    ]));
  });
  await page.route("https://*.test/**", (route) => route.fulfill({ contentType: "text/html", body: "<body style='background:#fff'>Page</body>" }));
  await installCompletedFirstUse(page, {
    project: { id: "browser-project", name: "Workspace", root: "/tmp/browser-project" },
    familiarIds: ["nova"],
    actingFamiliarId: "nova",
  });
  await page.goto("/?mode=browser");

  const bar = page.getByLabel("Browser controls");
  await expect(bar).toBeVisible({ timeout: 45_000 });
  const width = page.viewportSize()!.width;
  const frame = (await bar.boundingBox())!;
  expect(frame.height, "one line").toBeLessThan(64);
  expect(frame.x + frame.width).toBeLessThanOrEqual(width);

  await bar.getByRole("button", { name: "2 open tabs" }).click();
  const tabs = page.getByRole("tablist", { name: "Open tabs" }).getByRole("tab");
  await expect(tabs).toHaveCount(2);
  for (const control of [
    ...await bar.getByRole("button").all(), ...await tabs.all(),
    page.getByRole("button", { name: /^Close tab: Moon/ }), page.getByRole("button", { name: "New tab" }),
  ]) {
    const box = (await control.boundingBox())!;
    expect(box.height, await control.getAttribute("aria-label") ?? "").toBeGreaterThanOrEqual(43.5);
    expect(box.x + box.width).toBeLessThanOrEqual(width);
  }
  await page.screenshot({ path: testInfo.outputPath("browser-phone.png") });
  await tabs.last().click();
  await expect(bar.getByRole("textbox", { name: "Address bar" })).toHaveValue("https://two.test/");
  await expect(tabs).toHaveCount(0);
});
