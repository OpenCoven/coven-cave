import { mkdirSync } from "node:fs";
import { join } from "node:path";

import { expect, test, type Page } from "@playwright/test";

// The chart gallery (/aesthetic/charts), daemon-less. It is the reference for
// Cave's chart system, so these journeys check what every chart has to do:
// one image with a summary, a keyboard path to each value, a tooltip that
// names its series, a state with a next step when there is no data, and a
// layout that fits the viewport. Every API call is page.route-mocked
// (COVEN_CAVE_E2E=1).
//
// Listed in MOBILE_SURFACE_SPECS so it runs on desktop, Pixel 5 and iPhone 13.
//
// Screenshots: set CAVE_CHART_SHOT_DIR to keep dark, light and one palette
// capture per project outside the working tree.

test.use({ serviceWorkers: "block" });

const VARIANTS = [
  { id: "area", summary: /^Area chart of commits landed on main per week for twelve weeks, 733 in total\./ },
  { id: "line", summary: /^Line chart of weekly commits touching web source and the native shells/ },
  { id: "bar", summary: /^Bar chart of tracked files in the seven largest folders: src 4,891, docs 679/ },
  { id: "pie", summary: /^Donut chart of 7,069 tracked files by language: TypeScript 4,729 \(67%\)/ },
  { id: "radar", summary: /^Radar chart of 733 commits by weekday: Mon 116, .* Sun is the busiest\.$/ },
  { id: "radial", summary: /^Radial chart of build budget use: Root CSS 82% \(524 of 640 KB\)/ },
] as const;

async function openGallery(page: Page) {
  await page.addInitScript(() => {
    localStorage.setItem("cave:onboarding:dismissed", "1");
    localStorage.setItem("cave:first-use:suppressed", "1");
  });
  await page.route("**/api/**", (route) => route.fulfill({ json: { ok: true } }));
  await page.goto("/aesthetic/charts", { waitUntil: "domcontentloaded" });
  await expect(page.getByRole("heading", { level: 1, name: "Charts" })).toBeVisible();
  // The Recharts variants arrive after first paint; the last one in is the tooltip card.
  await expect(page.locator('[data-gallery-chart="tooltip"] .recharts-surface')).toHaveCount(3, { timeout: 30_000 });
}

async function setTheme(page: Page, mode: "dark" | "light", theme = "coven") {
  await page.evaluate(({ nextMode, themeId }) => {
    document.documentElement.setAttribute("data-theme", themeId);
    document.documentElement.setAttribute("data-mode", nextMode);
    window.dispatchEvent(new CustomEvent("cave:theme-changed", { detail: { themeId, mode: nextMode } }));
  }, { nextMode: mode, themeId: theme });
  await expect(page.locator("html")).toHaveAttribute("data-mode", mode);
}

const card = (page: Page, id: string) => page.locator(`[data-gallery-chart="${id}"]`);

test("every variant renders with data as one described image, and empty with a next step", async ({ page }) => {
  await openGallery(page);
  for (const variant of VARIANTS) {
    const section = card(page, variant.id);
    const chart = section.getByRole("img", { name: variant.summary });
    await expect(chart, `${variant.id} chart`).toBeVisible();
    // The plot itself takes focus, so arrow keys can walk its values.
    await expect(chart).toHaveAttribute("tabindex", "0");
    const empty = section.getByRole("status");
    await expect(empty).toContainText("No data yet");
    await expect(empty.locator(".cave-chart-state__hint")).not.toBeEmpty();
  }
  // Marks are really drawn, from the gallery's data: twelve weeks, seven folders, five languages, four budgets.
  await expect(card(page, "bar").locator(".recharts-bar-rectangle")).toHaveCount(7);
  await expect(card(page, "pie").locator(".recharts-pie-sector")).toHaveCount(5);
  await expect(card(page, "radial").locator(".recharts-radial-bar-sector")).toHaveCount(4);
  await expect(card(page, "line").locator(".recharts-line-curve")).toHaveCount(2);
  // Two or more series are named by a legend, never by colour alone.
  await expect(card(page, "line").locator(".cave-chart-legend__item")).toHaveText(["Web source", "Native shells"]);
  await expect(card(page, "pie").locator(".cave-chart-legend__item")).toHaveText(["TypeScript", "Markdown", "JavaScript", "Swift", "Other"]);
  // A radial chart's key sits below its plot, where it cannot cover a ring.
  const radial = card(page, "radial");
  await expect(radial.getByRole("listitem")).toHaveText(["Root CSS 82%", "Shell JS 67%", "First-load JS 63%", "First-load CSS 61%"]);
  const plot = (await radial.locator(".recharts-surface").boundingBox())!;
  const key = (await radial.getByRole("list").boundingBox())!;
  expect(key.y).toBeGreaterThanOrEqual(plot.y + plot.height - 0.5);
});

test("the tooltip names every series, value last, in each indicator style", async ({ page }) => {
  await openGallery(page);
  const tooltips = card(page, "tooltip");
  for (const indicator of ["dot", "line", "dashed"] as const) {
    const tip = tooltips.locator(`[data-tooltip-indicator="${indicator}"] .cave-chart-tooltip`);
    await expect(tip).toBeVisible();
    await expect(tip.locator(".cave-chart-tooltip__label")).toHaveText("Week of 12 Oct");
    await expect(tip.locator(".cave-chart-tooltip__name")).toHaveText(["Web source", "Native shells"]);
    await expect(tip.locator(".cave-chart-tooltip__value")).toHaveText(["63", "11"]);
    await expect(tip.locator(`.cave-chart-tooltip__indicator[data-indicator="${indicator}"]`)).toHaveCount(2);
    await expect(tip.locator(".cave-chart-tooltip__value").first()).toHaveCSS("font-variant-numeric", "tabular-nums");
  }
});

test("a chart is reachable by keyboard: focus shows a ring and arrow keys read each value", async ({ page }) => {
  await openGallery(page);
  const area = card(page, "area");
  const plot = area.locator(".recharts-surface");
  await plot.scrollIntoViewIfNeeded();
  await plot.focus();
  await expect(plot).toBeFocused();
  await expect(area.locator(".cave-chart-tooltip")).toBeVisible();
  await expect(area.locator(".cave-chart-tooltip__label")).toHaveText("Week of 14 Sep");
  await expect(area.locator(".cave-chart-tooltip__value")).toHaveText("68");
  await page.keyboard.press("ArrowRight");
  await expect(area.locator(".cave-chart-tooltip__label")).toHaveText("Week of 21 Sep");
  await expect(area.locator(".cave-chart-tooltip__value")).toHaveText("84");
  // Keyboard focus draws the ring (programmatic focus after a key press is focus-visible).
  await expect(plot).toHaveCSS("outline-style", "solid");
  await expect(plot).toHaveCSS("outline-width", "2px");
});

test("loading, error and empty states hold their place, and Retry loads the chart", async ({ page }) => {
  await openGallery(page);
  const states = card(page, "states");
  const loading = states.getByRole("status", { name: "Loading commits by weekday…" });
  await expect(loading).toBeVisible();
  // The placeholder is drawn on the card, not lost in it.
  await expect(loading.locator(".cave-chart-state__skeleton")).toHaveCSS("background-image", /linear-gradient/);
  expect((await loading.boundingBox())!.height).toBeGreaterThanOrEqual(170);
  const error = states.getByRole("alert");
  await expect(error).toContainText("Couldn't load commits by weekday");
  await expect(error).toContainText("Retry to load it again.");
  await expect(states.getByRole("status").filter({ hasText: "No data yet" })).toContainText("Commits appear here after the first one lands.");
  await error.getByRole("button", { name: "Retry" }).click();
  await expect(states.getByRole("alert")).toHaveCount(0);
  await expect(states.getByRole("img", { name: /^Bar chart, 7 bars: Mon 116, Tue 86/ })).toBeVisible();

  // The ready-made charts carry their own summaries.
  await expect(card(page, "trend-chart").getByRole("img", { name: /^Trend chart, 1 series: Commits from 68 to 72, low 12, high 89\. Threshold 61\.$/ })).toBeVisible();
  await expect(card(page, "trend-chart").locator(".cave-chart__threshold")).toHaveCount(1);
  await expect(card(page, "donut-chart").getByRole("img", { name: /^Donut chart, 5 parts, total 7,069: TypeScript 4,729 \(67%\)/ })).toBeVisible();
});

test("every chart has the same numbers as a table", async ({ page }) => {
  await openGallery(page);
  const area = card(page, "area");
  const toggle = area.getByRole("button", { name: /Data table/ });
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  const table = area.getByRole("table");
  await expect(table.getByRole("columnheader")).toHaveText(["Week of", "Commits"]);
  await expect(table.locator("tbody tr")).toHaveCount(12);
  await expect(table.locator("tbody tr").first()).toHaveText("14 Sep68");
});

test("series colours follow the mode, and nothing scrolls sideways", async ({ page }) => {
  await openGallery(page);
  const swatches = page.locator(".chart-gallery__swatches li");
  await expect(swatches).toHaveCount(5);
  const colours = () => swatches.locator("i").evaluateAll((nodes) => nodes.map((node) => getComputedStyle(node).backgroundColor));
  await setTheme(page, "dark");
  const dark = await colours();
  await setTheme(page, "light");
  const light = await colours();
  expect(new Set(dark).size, "five distinct series colours in dark").toBe(5);
  expect(new Set(light).size, "five distinct series colours in light").toBe(5);
  for (let index = 0; index < 5; index += 1) expect(light[index], `--chart-${index + 1} is retuned for light`).not.toBe(dark[index]);

  // The page fits the viewport: no chart, legend or table pushes it wider.
  const overflow = await page.evaluate(() => {
    const scroller = document.querySelector(".chart-gallery")!;
    const wide = [...document.querySelectorAll(".cave-chart, .cave-chart-legend, .chart-gallery__card")]
      .filter((node) => node.getBoundingClientRect().right > window.innerWidth + 0.5 || node.getBoundingClientRect().left < -0.5)
      .map((node) => node.className);
    return { page: document.documentElement.scrollWidth - window.innerWidth, scroller: scroller.scrollWidth - scroller.clientWidth, wide };
  });
  expect(overflow.wide, "marks that leave the viewport").toEqual([]);
  expect(overflow.page).toBeLessThanOrEqual(0);
  expect(overflow.scroller).toBeLessThanOrEqual(0);
});

test("every palette shows the same five series colours", async ({ page }) => {
  // No palette defines its own --chart-*: four imported themes once did, and
  // none could tell its series apart (#6733). A palette that overrides one
  // again changes a colour here.
  await openGallery(page);
  const swatches = page.locator(".chart-gallery__swatches li i");
  const colours = () => swatches.evaluateAll((nodes) => nodes.map((node) => getComputedStyle(node).backgroundColor));
  for (const mode of ["dark", "light"] as const) {
    await setTheme(page, mode);
    const base = await colours();
    expect(new Set(base).size, `five distinct series colours in ${mode}`).toBe(5);
    for (const theme of ["ember", "slate", "ghosty", "claymorphism", "claude", "codex"]) {
      await setTheme(page, mode, theme);
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
      expect(await colours(), `${theme} in ${mode} takes the default series colours`).toEqual(base);
    }
  }
});

test("reduced motion draws every chart without animation", async ({ page }, testInfo) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  // Record each bar's shape the first time it is drawn. An animated bar grows
  // from nothing, so its first shape is not its last; a still one starts final.
  await page.addInitScript(() => {
    const first: Record<number, string> = {};
    (window as unknown as { __firstBarShapes: Record<number, string> }).__firstBarShapes = first;
    new MutationObserver(() => {
      document.querySelectorAll('[data-gallery-chart="bar"] .recharts-bar-rectangle path').forEach((node, index) => {
        const shape = node.getAttribute("d");
        if (shape && !(index in first)) first[index] = shape;
      });
    }).observe(document, { childList: true, subtree: true, attributes: true, attributeFilter: ["d"] });
  });
  await openGallery(page);
  const bars = card(page, "bar").locator(".recharts-bar-rectangle path");
  await expect(bars).toHaveCount(7);
  // Longer than Recharts' default draw-in, so an animation would have finished and changed the shapes.
  await page.waitForTimeout(1_800);
  const finalShapes = await bars.evaluateAll((nodes) => nodes.map((node) => node.getAttribute("d")));
  const firstShapes = await page.evaluate(() => (window as unknown as { __firstBarShapes: Record<number, string> }).__firstBarShapes);
  expect(Object.values(firstShapes)).toEqual(finalShapes);

  // Nothing is moving, so this is also where the captures are taken.
  const dir = process.env.CAVE_CHART_SHOT_DIR;
  if (!dir) return;
  mkdirSync(dir, { recursive: true });
  const width = page.viewportSize()!.width;
  for (const [name, mode, theme] of [["dark", "dark", "coven"], ["light", "light", "coven"], ["claymorphism-dark", "dark", "claymorphism"]] as const) {
    await setTheme(page, mode, theme);
    const height = await page.locator(".chart-gallery").evaluate((node) => node.scrollHeight);
    await page.setViewportSize({ width, height: Math.min(height, 12_000) });
    const path = join(dir, `chart-gallery-${testInfo.project.name}-${name}.png`);
    await page.screenshot({ path, animations: "disabled" });
    await testInfo.attach(`chart-gallery-${name}`, { path, contentType: "image/png" });
  }
});
