import { expect, test, type Locator, type Page } from "@playwright/test";

import { openProjectsPage } from "./fixtures/projects-page";

// Issue 7116: every primary action wears the New chat look (a top-lit accent
// tint, an accent-tinted hairline, primary ink and an accent glyph), never a
// solid block of accent. New project is the button that started it.

test.use({ serviceWorkers: "block", timezoneId: "UTC" });

/** What a button paints, next to the tokens it should resolve to. */
async function look(button: Locator) {
  return button.evaluate((el) => {
    const probe = document.createElement("span");
    probe.style.color = "var(--text-primary)";
    probe.style.borderColor = "var(--accent-presence)";
    document.body.append(probe);
    const tokens = getComputedStyle(probe);
    const textPrimary = tokens.color;
    const accent = tokens.borderTopColor;
    probe.remove();
    const own = getComputedStyle(el);
    const glyph = el.querySelector("svg");
    return {
      image: own.backgroundImage,
      fill: own.backgroundColor,
      ink: own.color,
      edge: own.borderTopColor,
      edgeWidth: own.borderTopWidth,
      shadow: own.boxShadow,
      glyph: glyph ? getComputedStyle(glyph).color : null,
      textPrimary,
      accent,
    };
  });
}

function expectQuietPrimary(seen: Awaited<ReturnType<typeof look>>) {
  expect(seen.image, "a top-lit tint").toContain("linear-gradient");
  expect(seen.fill, "no solid fill under the tint").toBe("rgba(0, 0, 0, 0)");
  expect(seen.ink, "primary ink, not the on-accent ink").toBe(seen.textPrimary);
  expect(seen.edgeWidth).toBe("1px");
  expect(seen.edge, "a tinted hairline, not a full accent edge").not.toBe(seen.accent);
  expect(seen.glyph, "the glyph carries the accent").toBe(seen.accent);
}

const newProject = (page: Page) => page.getByRole("button", { name: "New project" }).first();

test("New project wears the New chat look in both modes, and lifts on hover", async ({ page }) => {
  await openProjectsPage(page);
  const button = newProject(page);
  await expect(button).toBeVisible();

  const dark = await look(button);
  expectQuietPrimary(dark);

  await button.hover();
  await expect.poll(async () => (await look(button)).shadow, { message: "hover adds an accent glow" }).not.toBe(dark.shadow);
  await page.mouse.move(0, 0);

  await page.evaluate(() => document.documentElement.setAttribute("data-mode", "light"));
  await expect.poll(async () => (await look(button)).textPrimary).not.toBe(dark.textPrimary);
  expectQuietPrimary(await look(button));
});
