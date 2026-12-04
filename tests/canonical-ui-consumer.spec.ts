import { expect, test } from "@playwright/test";
import { createDefaultPreferences } from "../src/lib/preferences-schema";
import { installOverviewFixture } from "./fixtures/home-overview";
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
  const samples: Array<{ theme?: string; mode?: string; fill: string }> = [];
  for (const theme of THEME_IDS) {
    for (const mode of ["light", "dark"]) {
      // Preference hydration can finish while the first palette is being sampled.
      await expect(async () => {
        const sample = await menu.evaluate(async (el, state) => {
          const root = document.documentElement;
          root.dataset.theme = state.theme;
          root.dataset.mode = state.mode;
          // WebKit applies the new token to composited portal paint on the next frame.
          await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
          await document.fonts.ready;
          const style = getComputedStyle(el);
          const surface = document.createElement("span");
          surface.style.backgroundColor = "var(--popover)";
          el.append(surface);
          const expectedFill = getComputedStyle(surface).backgroundColor;
          surface.remove();
          const canvas = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
          const luminance = (token: string) => {
            const paint = style.getPropertyValue(token).trim();
            if (!CSS.supports("color", paint)) throw new Error(`Missing color for ${token}`);
            canvas.fillStyle = paint;
            canvas.fillRect(0, 0, 1, 1);
            const [r, g, b] = Array.from(canvas.getImageData(0, 0, 1, 1).data, byte => {
              const c = byte / 255;
              return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
            });
            return 0.2126 * r + 0.7152 * g + 0.0722 * b;
          };
          const ink = luminance("--primary-foreground");
          const hover = luminance("--oc-action-hover");
          const bodyStyle = getComputedStyle(document.body);
          // Next serves script-specific subsets as separate font families. Check
          // the primary face for the actual label, without demanding every script.
          const primaryFont = "400 14px " + bodyStyle.fontFamily.split(",")[0];
          const faces = await document.fonts.load(primaryFont, "Chat");
          return {
            theme: root.dataset.theme,
            mode: root.dataset.mode,
            primaryHoverContrast: (Math.max(ink, hover) + 0.05) / (Math.min(ink, hover) + 0.05),
            portal: el.parentElement?.parentElement === document.body,
            fill: style.backgroundColor,
            expectedFill,
            ink: style.color,
            radius: style.borderRadius,
            fonts: bodyStyle.fontFamily,
            textAvailable: faces.some(face => face.status === "loaded") && document.fonts.check(primaryFont, "Chat"),
            reducedMotion: matchMedia("(prefers-reduced-motion: reduce)").matches,
          };
        }, { theme, mode });
        expect([sample.theme, sample.mode]).toEqual([theme, mode]);
        expect(sample.primaryHoverContrast, `${theme} ${mode} primary hover`).toBeGreaterThanOrEqual(4.5);
        expect(sample.portal).toBe(true);
        expect(sample.fill, `${theme} ${mode} menu surface`).toBe(sample.expectedFill);
        expect(sample.fill).not.toBe("rgba(0, 0, 0, 0)");
        expect(sample.fill).not.toBe(sample.ink);
        expect(sample.textAvailable).toBe(true);
        expect(sample.reducedMotion).toBe(true);
        samples.push(sample);
      }).toPass({ timeout: 5000 });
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

test("Backdrop saves slider edits and profile axes wait for Save changes", async ({ page }) => {
  const preferences = createDefaultPreferences(true);
  Object.assign(preferences.appearance.theme, { id: "tide", modePreference: "light", resolvedMode: "light" });
  Object.assign(preferences.appearance.backdrop, { enabled: true, style: "blaze", intensity: 40 });
  await page.route("**/api/preferences", async route => {
    if (route.request().method() === "PATCH") {
      Object.assign(preferences.appearance.backdrop, route.request().postDataJSON().appearance?.backdrop);
    }
    await route.fulfill({ json: { ok: true, preferences } });
  });
  const profile = { firstName: "Nova", links: [], personality: { type: "INTJ", tuned: false, axes: { ei: 75, sn: 25, tf: 25, jp: 25 } } };
  let profileWrites = 0;
  await page.route("**/api/profile", async route => {
    if (route.request().method() === "PATCH") {
      profileWrites++;
      Object.assign(profile, route.request().postDataJSON());
    }
    await route.fulfill({ json: { ok: true, profile, avatar: { present: false } } });
  });
  await page.addInitScript(() => {
    localStorage.setItem("cave:onboarding:dismissed", "1");
    localStorage.setItem("cave:first-use:suppressed", "1");
  });
  await page.goto("/settings#appearance");
  const intensity = page.getByRole("slider", { name: "Backdrop intensity" });
  await expect(intensity).toHaveAttribute("data-slot", "range-input");
  await expect(intensity).toHaveValue("40");
  await intensity.focus();
  await intensity.press("ArrowRight");
  await expect.poll(() => preferences.appearance.backdrop.intensity).toBe(41);
  await page.reload();
  await expect(intensity).toHaveValue("41");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "tide");
  await expect(page.locator("html")).toHaveAttribute("data-mode", "light");
  const accent = await intensity.evaluate(el => {
    const reference = document.createElement("span");
    reference.style.color = "var(--presence)";
    el.after(reference);
    const color = getComputedStyle(reference).color;
    reference.remove();
    return color;
  });
  await expect(intensity).toHaveCSS("accent-color", accent);

  await page.goto("/settings#profile");
  await page.getByRole("button", { name: "Fine-tune axes" }).click();
  const axis = page.getByRole("slider", { name: "Extraversion to Introversion" });
  await expect(axis).toHaveAttribute("data-slot", "range-input");
  const before = Number(await axis.inputValue());
  await axis.focus();
  await axis.press("ArrowLeft");
  await expect(axis).toHaveValue(String(before - 1));
  expect(profileWrites).toBe(0);
  await page.getByRole("button", { name: "Save changes", exact: true }).click();
  await expect.poll(() => profileWrites).toBe(1);
  expect(profile.personality.axes.ei).toBe(before - 1);
});

test("notification actions share the canonical button and restore row focus @canonical-notification-actions", async ({ page, isMobile }, info) => {
  const now = new Date().toISOString();
  const title = "Review the new workspace";
  const items = [{ id: "review", title, kind: "agent", status: "fired", source: "system", createdAt: now, updatedAt: now, firedAt: now, readAt: null, recurrence: { type: "none" } }];
  await installOverviewFixture(page, 200, items);
  await page.goto("/?mode=home");
  await page.locator(".notification-bell__trigger:visible").click();
  const panel = page.getByRole("dialog", { name: "Notifications", exact: true });
  const row = panel.getByRole("listitem").filter({ hasText: title });
  const more = row.getByRole("button", { name: `More actions: ${title}` });
  const snooze = row.getByRole("button", { name: `Snooze: ${title}` });
  if (isMobile) {
    await more.click();
    const actions = row.getByRole("group", { name: `Actions for ${title}` });
    for (const action of await actions.getByRole("button").all()) {
      await expect(action).toHaveAttribute("data-slot", "button");
      expect((await action.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    }
    const read = row.getByRole("button", { name: "Mark read", exact: true });
    await expect(read).toBeFocused();
    const [request] = await Promise.all([
      page.waitForRequest(req => req.method() === "POST" && new URL(req.url()).pathname === "/api/inbox/bulk"),
      read.press("Enter"),
    ]);
    expect(request.postDataJSON()).toMatchObject({ action: "read", ids: ["review"] });
    await expect(more).toBeFocused();
    await more.press("Enter");
    await row.getByRole("button", { name: "Snooze…" }).click();
  } else {
    await snooze.click();
  }
  const choices = row.getByRole("group", { name: `Snooze ${title} for` });
  const buttons = choices.getByRole("button");
  await expect(buttons.first()).toBeFocused();
  for (const choice of await buttons.all()) {
    await expect(choice).toHaveAttribute("data-slot", "button");
    if (isMobile) expect((await choice.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  }
  const summary = await row.locator(".notification-row__main").boundingBox();
  const tray = await choices.boundingBox();
  expect(tray!.y).toBeGreaterThanOrEqual(summary!.y + summary!.height - 1);
  await panel.screenshot({ path: info.outputPath("notification-snooze.png"), animations: "disabled" });
  await page.keyboard.press("Escape");
  await expect(choices).toHaveCount(0);
  await expect(isMobile ? more : snooze).toBeFocused();
});
