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
