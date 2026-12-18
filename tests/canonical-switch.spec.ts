import { expect, test } from "@playwright/test";
import { applyPreferencesPatch, createDefaultPreferences } from "../src/lib/preferences-schema";

test("the shared switch preserves a keyboard preference across a fresh Settings visit", async ({ page }, info) => {
  let preferences = createDefaultPreferences(true);
  const changes: boolean[] = [];
  await page.route("**/api/preferences", async route => {
    if (route.request().method() === "PATCH") {
      const patch = route.request().postDataJSON();
      if (typeof patch.general?.celebrations === "boolean") changes.push(patch.general.celebrations);
      preferences = applyPreferencesPatch(preferences, patch);
    }
    await route.fulfill({ json: { ok: true, preferences } });
  });
  await page.addInitScript(() => {
    localStorage.setItem("cave:onboarding:dismissed", "1");
    localStorage.setItem("cave:first-use:suppressed", "1");
  });
  await page.goto("/settings", { waitUntil: "domcontentloaded" });
  if (info.project.use.isMobile) {
    await page.getByRole("navigation", { name: "Settings sections" }).getByRole("button", { name: "General", exact: true }).click();
  }
  const control = page.getByRole("switch", { name: "Celebrations", exact: true });
  await expect(control).toBeChecked();
  await expect(control).toHaveAttribute("data-slot", "switch");
  await expect(control).toBeEnabled();
  await control.focus();
  await control.press("Space");
  await expect(control).not.toBeChecked();
  await expect(control).toBeFocused();
  await expect.poll(() => changes).toEqual([false]);
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(control).not.toBeChecked();
  await control.click();
  await expect(control).toBeChecked();
  await expect.poll(() => changes).toEqual([false, true]);
  await page.screenshot({ path: info.outputPath("shared-settings-switch.png"), animations: "disabled" });

  // Both ends of the track must contain the thumb when the reading direction changes.
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.locator("html").evaluate(root => root.setAttribute("dir", "rtl"));
  const thumb = control.locator('[data-slot="switch-thumb"]');
  for (const checked of [true, false]) {
    if (!checked) await control.press("Space");
    await expect(control).toHaveAttribute("aria-checked", String(checked));
    const gaps = await thumb.evaluate(element => {
      const knob = element.getBoundingClientRect();
      const track = element.parentElement!.getBoundingClientRect();
      return { left: knob.left - track.left, right: track.right - knob.right };
    });
    expect(Math.min(gaps.left, gaps.right)).toBeGreaterThanOrEqual(0);
    expect(gaps.left < gaps.right).toBe(checked);
  }
});

test.describe("immediately saved switches", () => {
  test.use({ serviceWorkers: "block" });

  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem("cave:onboarding:dismissed", "1");
      localStorage.setItem("cave:first-use:suppressed", "1");
    });
  });

  test("Inbox subscriptions preserve confirmed choices and recover after a failed write", async ({ page }, info) => {
    const prefs = { enabled: false, events: { prOpened: true, ciCompleted: false }, repos: ["OpenCoven/ui"] };
    const writes: unknown[] = [];
    let rejectNext = true;
    let subscriptionsUnavailable = true;
    await page.route("**/api/github/pat", route => route.fulfill({ json: { ok: true, hasPat: true } }));
    await page.route("**/api/github/subscriptions", async route => {
      if (subscriptionsUnavailable && route.request().method() === "GET") {
        return route.fulfill({ status: 503, json: { ok: false, error: "Subscription settings unavailable." } });
      }
      if (route.request().method() === "PATCH") {
        const change = route.request().postDataJSON();
        writes.push(change);
        if (rejectNext) {
          rejectNext = false;
          return route.fulfill({ status: 503, json: { ok: false, error: "Could not save subscriptions." } });
        }
        if (typeof change.enabled === "boolean") prefs.enabled = change.enabled;
        Object.assign(prefs.events, change.events);
      }
      await route.fulfill({ json: { ok: true, prefs } });
    });
    await page.goto("/?mode=inbox");
    const open = async () => {
      await page.getByRole("button", { name: "More Routines options" }).click();
      await page.getByRole("menuitem", { name: "Subscriptions", exact: true }).click();
    };
    await open();
    const dialog = page.getByRole("dialog", { name: "Event subscriptions" });
    await expect(dialog.getByRole("alert")).toHaveText("Subscription settings unavailable.");
    subscriptionsUnavailable = false;
    await dialog.getByRole("button", { name: "Retry" }).click();
    await expect(dialog).toHaveAttribute("data-slot", "dialog-surface");
    await expect(dialog).not.toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
    const master = dialog.getByRole("switch", { name: "Enable subscriptions" });
    const prs = dialog.getByRole("switch", { name: "Pull requests opened" });
    const ci = dialog.getByRole("switch", { name: "CI runs completed" });
    if (await page.evaluate(() => matchMedia("(pointer: coarse)").matches)) {
      await expect.poll(() => ci.evaluate(el => el.getBoundingClientRect().height)).toBeGreaterThanOrEqual(44);
    }
    await expect(prs).toBeDisabled();
    await expect(prs).toBeChecked();
    await expect(master).toHaveAttribute("data-slot", "switch");
    await master.focus();
    await master.press("Space");
    await expect(dialog.getByRole("alert")).toHaveText("Could not save subscriptions.");
    await expect(master).not.toBeChecked();
    await expect(master).toBeFocused();
    await master.press("Space");
    await expect(prs).toBeEnabled();
    await ci.click();
    await expect(ci).toBeChecked();
    await expect(prs).toBeChecked();
    await expect(dialog.getByRole("textbox", { name: "Repository to watch" })).toHaveAttribute("data-slot", "input");
    await page.screenshot({ path: info.outputPath("subscription-switches.png"), animations: "disabled" });
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(page.getByRole("button", { name: "More Routines options" })).toBeFocused();
    await open();
    await expect(master).toBeChecked();
    await expect(ci).toBeChecked();
    expect(writes).toEqual([{ enabled: true }, { enabled: true }, { events: { ciCompleted: true } }]);
  });

  test("Fleet enablement stays separate from the saved composer host preference", async ({ page }) => {
    let enabled = false;
    let exposeHostsInComposer = true;
    const patches: unknown[] = [];
    await page.route("**/api/config", async route => {
      if (route.request().method() === "PATCH") {
        const change = route.request().postDataJSON();
        patches.push(change);
        if (typeof change.omnigent.enabled === "boolean") enabled = change.omnigent.enabled;
        if (typeof change.omnigent.exposeHostsInComposer === "boolean") exposeHostsInComposer = change.omnigent.exposeHostsInComposer;
      }
      await route.fulfill({ json: { ok: true, config: { omnigent: { enabled, exposeHostsInComposer } } } });
    });
    await page.route("**/api/omnigent/status", route => route.fulfill({ json: { enabled, serverUrlInVault: true, configured: true, online: true } }));
    await page.goto("/settings#daemon");
    const control = page.getByRole("switch", { name: "Enable Omnigent fleet" });
    const expose = page.getByRole("checkbox", { name: "Expose Omnigent hosts in composer" });
    await expect(control).not.toBeChecked();
    await expect(expose).toHaveCount(0);
    await control.focus();
    await control.press("Space");
    await expect(control).toBeChecked();
    await expect(expose).toBeChecked();
    await expect(expose).toHaveAttribute("data-slot", "checkbox");
    await expose.focus();
    await expose.press("Space");
    await expect(expose).not.toBeChecked();
    expect(patches).toEqual([{ omnigent: { enabled: true } }]);
    const saved = { omnigent: { defaultWorkspace: "", hostWorkspaceMap: {}, exposeHostsInComposer: false } };
    await page.getByRole("button", { name: "Save Omnigent" }).click();
    await expect.poll(() => patches).toEqual([{ omnigent: { enabled: true } }, saved]);
    await page.reload();
    await expect(expose).toHaveAttribute("aria-checked", "false");
    await control.click();
    await expect(expose).toHaveCount(0);
    expect(patches).toEqual([{ omnigent: { enabled: true } }, saved, { omnigent: { enabled: false } }]);
  });
});
