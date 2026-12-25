import { expect, test, type Locator } from "@playwright/test";
import { setup } from "./chat-context-fixture";
import { columnFamiliar, familiarColumn } from "./fixtures/chat-filter";
import { SHELL_NAV_MIN_PX, SHELL_NAV_MAX_PX } from "../src/components/shell-layout";

// Where macOS draws the traffic lights, measured from a real overlay window:
// 9 to 23px from the top edge, ending 69px from the left one.
const LIGHTS = { right: 69, bottom: 23 };

async function expectExpandedRail(nav: Locator) {
  await expect.poll(async () => {
    const width = Math.round((await nav.boundingBox())?.width ?? 0);
    return width >= SHELL_NAV_MIN_PX && width <= SHELL_NAV_MAX_PX;
  }).toBe(true);
}

test("reference rail keeps named navigation and accessible compact navigation at desktop widths", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await setup(page);
  // Browser coverage of the native CSS only; real window behavior is a
  // separate native acceptance row, never inferred from this marker.
  await page.evaluate(() => {
    document.documentElement.dataset.tauriTitlebar = "";
    document.documentElement.dataset.trafficLights = "visible";
  });
  const nav = page.locator(".shell-nav-panel");
  await expectExpandedRail(nav);
  const width = (await nav.boundingBox())!.width;
  await expect.poll(async () => (await nav.locator("..").boundingBox())!.width).toBeCloseTo(width, 0);
  await expect.poll(() => page.locator(".shell-root").evaluate((node) =>
    parseFloat(getComputedStyle(node).getPropertyValue("--shell-nav-chrome-width")),
  )).toBeCloseTo(width, 0);
  const primary = page.getByRole("navigation", { name: "Primary", exact: true });
  const chat = primary.getByRole("button", { name: "Chat", exact: true });
  await expect(chat).toBeVisible();
  await expect(chat).toHaveAttribute("aria-current", "page");
  await page.screenshot({ path: test.info().outputPath("reference-desktop-preview.png") });
  await chat.focus();
  await page.keyboard.press("ArrowDown");
  await expect(primary.getByRole("button", { name: "Familiar", exact: true })).toBeFocused();
  await expect(primary.getByRole("button", { name: "Settings", exact: true })).toBeVisible();
  // The familiar column owns the window's left edge. Its first control sits
  // below the native strip, clear of the traffic lights.
  const expectColumnClearOfTrafficLights = async () => {
    const first = page.locator(".shell-familiar-column").getByRole("button", { name: "All familiars" });
    // Room for the button's ring too, without the old empty band.
    await expect.poll(async () => (await first.boundingBox())!.y).toBeGreaterThanOrEqual(LIGHTS.bottom + 4);
    expect((await first.boundingBox())!.y).toBeLessThanOrEqual(LIGHTS.bottom + 16);
  };
  await expectColumnClearOfTrafficLights();
  await page.screenshot({ path: test.info().outputPath("reference-rail-dark.png") });

  await page.getByRole("button", { name: "Close navigation", exact: true }).click();
  await expect.poll(async () => Math.round((await nav.boundingBox())!.width)).toBe(0);
  const compact = page.getByRole("complementary", { name: "Compact sidebar" });
  await expect.poll(async () => Math.round((await compact.boundingBox())!.width)).toBe(48);
  await expect(compact.getByRole("button", { name: "Chat", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Expand navigation", exact: true }).click();
  await expectExpandedRail(nav);

  for (const appearance of ["light", "claymorphism", "dark"]) {
    await page.evaluate((appearance) => {
      document.documentElement.dataset.mode = appearance === "light" ? "light" : "dark";
      document.documentElement.dataset.theme = appearance === "claymorphism" ? "claymorphism" : "coven";
    }, appearance);
    await page.setViewportSize({ width: 1024, height: 768 });
    await expectExpandedRail(nav);
    const body = await page.locator(".shell-body").boundingBox();
    // No title row: content starts at the window's inset. The familiar column
    // is under the traffic lights, so the sidebar beside it starts at the top
    // and only has to stay clear of them sideways.
    expect(body!.y).toBeLessThanOrEqual(16);
    const toggle = (await page.locator(".shell-nav .shell-top-toggle--nav").boundingBox())!;
    expect(toggle.y).toBeLessThanOrEqual(body!.y + 16);
    expect(toggle.x).toBeGreaterThan(LIGHTS.right);
    expect(body!.y + body!.height).toBeLessThanOrEqual(768);
    const familiar = columnFamiliar(page, "Cody");
    const box = await familiar.boundingBox();
    expect(box!.width).toBeGreaterThan(24);
    expect(box!.x + box!.width).toBeLessThanOrEqual(body!.x);
    await expectColumnClearOfTrafficLights();
    // A ⌘/Ctrl-click toggles, and keyboard focus stays on the avatar.
    const pressed = await familiar.getAttribute("aria-pressed");
    await familiar.focus();
    await familiar.click({ modifiers: ["ControlOrMeta"] });
    await expect(familiar).toHaveAttribute("aria-pressed", pressed === "true" ? "false" : "true");
    await familiar.click({ modifiers: ["ControlOrMeta"] });
    await expect(familiar).toHaveAttribute("aria-pressed", pressed!);
    await expect(familiar).toBeFocused();
    await page.screenshot({ path: test.info().outputPath(`reference-rail-narrow-${appearance}.png`) });
  }
  await page.emulateMedia({ reducedMotion: "reduce" });
  await chat.focus();
  await expect(chat).toBeFocused();
  await page.screenshot({ path: test.info().outputPath("reference-rail-focus-reduced-motion.png") });

  // The list intentionally takes priority in narrow windows. Isolate the main navigation preference.
  await page.getByRole("button", { name: "Collapse chat list", exact: true }).click();
  for (const open of [true, false]) {
    if (!open) await page.getByRole("button", { name: "Close navigation", exact: true }).click();
    await page.setViewportSize({ width: 1023, height: 768 });
    await expect(familiarColumn(page)).toHaveCount(0);
    await page.setViewportSize({ width: 1024, height: 768 });
    await expect(familiarColumn(page)).toBeVisible();
    if (open) await expectExpandedRail(nav);
    else await expect.poll(async () => Math.round((await nav.boundingBox())!.width)).toBe(0);
    await expect(page.getByRole("button", { name: open ? "Close navigation" : "Expand navigation", exact: true })).toHaveAttribute("aria-expanded", String(open));
  }

  // The browser retains compact navigation and can reopen its labeled layout.
  await page.evaluate(() => { delete document.documentElement.dataset.tauriTitlebar; });
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(page.getByRole("button", { name: "Expand navigation", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Expand navigation", exact: true }).click();
  await expectExpandedRail(nav);
  await expect(primary.locator(".sidebar-folder-label").filter({ hasText: /^Chat$/ })).toHaveCSS("position", "static");
});

test("the avatars and the sidebar both start at the top when there are no traffic lights", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await setup(page);
  const root = page.locator("html");
  await root.evaluate((node) => {
    node.dataset.tauriTitlebar = "";
    node.dataset.trafficLights = "visible";
  });
  await expectExpandedRail(page.locator(".shell-nav-panel"));
  // By class: once pressed, the menu at the column's foot says "All familiars" too.
  const all = page.locator(".familiar-column__btn--all");
  const middle = async (target: Locator) => {
    const box = (await target.boundingBox())!;
    return box.y + box.height / 2;
  };
  const toggle = page.locator(".shell-nav .shell-top-toggle--nav");
  // The column glides between the two places, so read it once it has settled.
  await expect.poll(() => page.locator(".shell-familiar-column").evaluate((node) => node.getAnimations().length)).toBe(0);
  await expect.poll(async () => (await all.boundingBox())!.y).toBeGreaterThan(LIGHTS.bottom);
  const windowed = await middle(all);

  await root.evaluate((node) => { node.dataset.windowFullscreen = ""; });
  await expect.poll(() => middle(all)).toBeLessThan(windowed - 12);
  // One line across the top: the first avatar button and the sidebar's row.
  await expect.poll(async () => Math.abs((await middle(all)) - (await middle(toggle)))).toBeLessThanOrEqual(1);
  expect((await all.boundingBox())!.y).toBeLessThanOrEqual(16);
  await page.screenshot({ path: test.info().outputPath("full-screen-top.png") });
  // The drag strip's corner must not sit over the button.
  await all.click();
  await expect(all).toHaveAttribute("aria-pressed", "true");

  await root.evaluate((node) => { delete node.dataset.windowFullscreen; });
  await expect.poll(() => middle(all)).toBeCloseTo(windowed, 0);
  await page.screenshot({ path: test.info().outputPath("windowed-top.png") });
});

test("a long familiar name keeps its full accessible name in the column and the sidebar top row never overflows", async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 768 });
  await page.addInitScript(() => {
    document.addEventListener("DOMContentLoaded", () => {
      document.documentElement.dataset.tauriTitlebar = "";
      document.documentElement.dataset.trafficLights = "visible";
    });
  });
  await setup(page);
  const longName = "A deliberately long familiar name for the narrow desktop window";
  await page.route("**/api/familiars**", route => route.fulfill({ json: {
    ok: true, familiars: [{ id: "cody", display_name: longName, role: "Code Familiar", status: "active" }],
  } }));
  await page.reload();
  await page.waitForFunction(() => {
    window.dispatchEvent(new CustomEvent("cave:navigate-mode", { detail: { mode: "chat" } }));
    return document.querySelector(".chat-surface") !== null;
  });
  await expect(page.locator(".chat-surface")).toBeVisible();
  const familiar = columnFamiliar(page, longName);
  await familiar.click();
  await expect(familiar).toHaveAttribute("aria-pressed", "true");
  // The avatar keeps its size however long the name; the column never widens.
  const column = await page.locator(".shell-familiar-column").boundingBox();
  const body = await page.locator(".shell-body").boundingBox();
  expect(column!.x + column!.width).toBeLessThanOrEqual(body!.x);
  // Read both widths in one frame: the bar settles as fonts and avatars load,
  // so a width captured earlier goes stale.
  await expect(page.locator(".shell-top")).toBeHidden();
  await expect.poll(() => page.locator(".shell-nav-head").first().evaluate((node) => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(0);
  await page.screenshot({ path: test.info().outputPath("reference-long-context.png") });
});

test("open native rail survives a fullscreen-sized window restoration", async ({ page }) => {
  await page.setViewportSize({ width: 1320, height: 820 });
  await setup(page);
  await page.evaluate(() => { document.documentElement.dataset.tauriTitlebar = ""; });
  const nav = page.locator(".shell-nav-panel");
  await expectExpandedRail(nav);
  await page.setViewportSize({ width: 3840, height: 2160 });
  await expectExpandedRail(nav);
  await page.setViewportSize({ width: 1320, height: 820 });
  await expectExpandedRail(nav);
  await expect(page.getByRole("button", { name: "Close navigation", exact: true })).toHaveAttribute("aria-expanded", "true");
});

test("collapsed rail sits one step below the panel floor in dark, light and a non-default palette", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await setup(page);
  const compact = page.getByRole("complementary", { name: "Compact sidebar" });
  // Paint a computed colour and read it back, so color-mix() and oklch()
  // values compare as the sRGB the browser actually renders.
  const read = () => compact.evaluate((rail) => {
    const context = Object.assign(document.createElement("canvas"), { width: 1, height: 1 }).getContext("2d", { willReadFrequently: true })!;
    const luminance = (color: string) => {
      context.clearRect(0, 0, 1, 1);
      context.fillStyle = color;
      context.fillRect(0, 0, 1, 1);
      const [r, g, b] = [...context.getImageData(0, 0, 1, 1).data].slice(0, 3).map((channel) => {
        const value = channel / 255;
        return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const probe = document.body.appendChild(document.createElement("span"));
    probe.style.background = "var(--bg-panel)";
    const panel = luminance(getComputedStyle(probe).backgroundColor);
    probe.remove();
    const surface = luminance(getComputedStyle(rail).backgroundColor);
    const contrast = (color: string) => {
      const other = luminance(color);
      return (Math.max(surface, other) + 0.05) / (Math.min(surface, other) + 0.05);
    };
    return {
      panel,
      surface,
      idle: contrast(getComputedStyle(rail.querySelector(".sidebar-folder-row:not(.sidebar-folder-row--active)")!).color),
      active: contrast(getComputedStyle(rail.querySelector(".sidebar-folder-row--active")!).color),
    };
  });

  for (const appearance of ["dark", "light", "claymorphism"]) {
    await page.evaluate((appearance) => {
      document.documentElement.dataset.mode = appearance === "light" ? "light" : "dark";
      document.documentElement.dataset.theme = appearance === "claymorphism" ? "claymorphism" : "coven";
    }, appearance);
    await expect(page.locator(".shell-nav-panel")).toBeVisible();
    await page.screenshot({ path: test.info().outputPath(`rail-expanded-${appearance}.png`) });

    await page.getByRole("button", { name: "Close navigation", exact: true }).click();
    await expect.poll(async () => Math.round((await compact.boundingBox())?.width ?? 0)).toBe(48);
    const colors = await read();
    expect(colors.surface, `${appearance}: the rail is darker than the panel floor`).toBeLessThan(colors.panel);
    // Icons are the rail's only content: keep them at the non-text minimum.
    expect(colors.idle, `${appearance}: idle icons stay legible`).toBeGreaterThanOrEqual(3);
    expect(colors.active, `${appearance}: the current destination stays legible`).toBeGreaterThanOrEqual(4.5);
    await page.screenshot({ path: test.info().outputPath(`rail-collapsed-${appearance}.png`) });

    await page.getByRole("button", { name: "Expand navigation", exact: true }).click();
    await expect(compact).toBeHidden();
  }
});
