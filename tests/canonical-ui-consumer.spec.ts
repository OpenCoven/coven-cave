import { expect, test } from "@playwright/test";
import { createDefaultPreferences } from "../src/lib/preferences-schema";
import { THEME_IDS } from "../src/lib/theme-palettes";

test("the packed composer retains named palettes, local fonts and body portal focus", async ({ page }, info) => {
  const renderingErrors: string[] = [];
  page.on("pageerror", error => renderingErrors.push(error.message));
  page.on("console", event => {
    if (event.type() === "error" && /hydration|server rendered HTML|invalid hook call|encountered a script tag/i.test(event.text())) renderingErrors.push(event.text());
  });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addInitScript(() => {
    localStorage.setItem("cave:onboarding:dismissed", "1");
    localStorage.setItem("cave:first-use:suppressed", "1");
  });
  await page.goto("/?mode=home&demo=1");
  const trigger = page.locator(".home-composer-card:visible").getByRole("button", { name: "Composer actions" });
  // This class comes from the installed TabsTrigger. Read its name from the
  // rendered control so the test source cannot seed the Tailwind scanner.
  const activeTab = page.getByRole("tablist", { name: "Composer mode" }).getByRole("tab", { selected: true });
  const hasPackedUtilities = await activeTab.evaluate(el => {
    const utility = [...el.classList].find(name => name.startsWith("data-active:shadow-") && name.includes("--elevation-1"));
    if (!utility) return false;
    const selector = "." + CSS.escape(utility);
    const containsRule = (rules: CSSRuleList): boolean => Array.from(rules).some(rule =>
      (rule instanceof CSSStyleRule && rule.selectorText.includes(selector) && rule.cssText.includes("box-shadow")) ||
      ("cssRules" in rule && containsRule((rule as CSSGroupingRule).cssRules)));
    return [...document.styleSheets].some(sheet => containsRule(sheet.cssRules));
  });
  expect(hasPackedUtilities, "the installed tabs component contributes its active elevation utility").toBe(true);
  await trigger.click();
  const menu = page.locator('[data-slot="menu-surface"].composer-plus__panel:visible');
  await expect(menu).toBeVisible();
  const samples = [];
  for (const theme of THEME_IDS) {
    for (const mode of ["light", "dark"]) {
      const sample = await menu.evaluate(async (el, state) => {
        const root = document.documentElement;
        root.dataset.theme = state.theme;
        root.dataset.mode = state.mode;
        // WebKit applies the new token to composited portal paint on the next frame.
        await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
        await document.fonts.ready;
        const style = getComputedStyle(el);
        const bodyStyle = getComputedStyle(document.body);
        // Next serves script-specific subsets as separate font families. Check
        // the primary face for the actual label, without demanding every script.
        const primaryFont = "400 14px " + bodyStyle.fontFamily.split(",")[0];
        const faces = await document.fonts.load(primaryFont, "Chat");
        return {
          ...state,
          portal: el.parentElement?.parentElement === document.body,
          fill: style.backgroundColor,
          ink: style.color,
          radius: style.borderRadius,
          fonts: bodyStyle.fontFamily,
          textAvailable: faces.some(face => face.status === "loaded") && document.fonts.check(primaryFont, "Chat"),
          reducedMotion: matchMedia("(prefers-reduced-motion: reduce)").matches,
        };
      }, { theme, mode });
      expect(sample.portal).toBe(true);
      expect(sample.fill).not.toBe("rgba(0, 0, 0, 0)");
      expect(sample.fill).not.toBe(sample.ink);
      expect(sample.textAvailable).toBe(true);
      expect(sample.reducedMotion).toBe(true);
      samples.push(sample);
    }
  }
  const coven = samples.filter(s => s.theme === "coven");
  expect(coven[0].fill).not.toBe(coven[1].fill);
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  await expect(trigger).toBeFocused();
  expect(renderingErrors).toEqual([]);
  await info.attach("theme-samples", { body: JSON.stringify(samples, null, 2), contentType: "application/json" });
});

test("corner radius follows a saved preference that arrives after Settings opens", async ({ page }) => {
  const saved = createDefaultPreferences(true);
  saved.appearance.cornerRadius = "sharp";
  const ready = Promise.withResolvers<void>();
  await page.route("**/api/preferences", async route => {
    await ready.promise;
    await route.fulfill({ json: { ok: true, preferences: saved } });
  });
  await page.addInitScript(() => {
    localStorage.setItem("cave:onboarding:dismissed", "1");
    localStorage.setItem("cave:first-use:suppressed", "1");
  });
  const group = page.getByRole("group", { name: "Corner radius", exact: true });
  try {
    await page.goto("/settings#appearance", { waitUntil: "domcontentloaded" });
    await page.getByRole("tab", { name: "Interface", exact: true }).click();
    await expect(group.getByRole("button", { name: "Corner radius: Default" })).toHaveAttribute("aria-pressed", "true");
  } finally {
    ready.resolve();
  }
  await expect(group.getByRole("button", { name: "Corner radius: Sharp" })).toHaveAttribute("aria-pressed", "true");
  await expect(group).toHaveCSS("border-top-left-radius", "2px");
});
