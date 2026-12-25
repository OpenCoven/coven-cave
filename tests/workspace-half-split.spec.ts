import { expect, test, type Page } from "@playwright/test";
import { installCompletedFirstUse } from "./fixtures/first-use";
import { BUILT_IN_WORKSPACE_PAGE_IDS, workspacePageDefinition } from "../src/lib/workspace-page-registry";

const PAGES = [...BUILT_IN_WORKSPACE_PAGE_IDS, "surface:researcher-desk"] as const;

function referencePage(pageId: string): string {
  return workspacePageDefinition(pageId)?.canonicalId === "board" ? "inbox" : "board";
}

async function openSplit(
  page: Page,
  primary: string,
  secondary: string,
  secondarySide: "left" | "right",
) {
  await page.goto(
    `/?demo=1&mode=${encodeURIComponent(primary)}&split=${encodeURIComponent(secondary)}&splitSide=${secondarySide}`,
    { waitUntil: "domcontentloaded", timeout: 60_000 },
  );
  await expect(page.locator(".split-host__group")).toBeVisible({ timeout: 60_000 });
}

async function expectWasteFreeHalves(page: Page) {
  const geometry = await page.locator(".split-host__group").evaluate((host) => {
    const hostRect = host.getBoundingClientRect();
    const panels = Array.from(host.querySelectorAll<HTMLElement>(":scope > [data-panel]"))
      .map((panel) => panel.getBoundingClientRect());
    const separator = host.querySelector<HTMLElement>(".split-host__sep")?.getBoundingClientRect();
    const paneRoots = Array.from(host.querySelectorAll<HTMLElement>(".workspace-pane-page"))
      .map((root) => root.getBoundingClientRect());
    return {
      host: hostRect,
      panels,
      separator,
      paneRoots,
    };
  });

  expect(geometry.panels).toHaveLength(2);
  expect(geometry.separator).toBeTruthy();
  expect(Math.abs(geometry.panels[0]!.width - geometry.panels[1]!.width)).toBeLessThanOrEqual(1);
  expect(Math.abs(geometry.panels[0]!.left - geometry.host.left)).toBeLessThanOrEqual(1);
  expect(Math.abs(geometry.panels[1]!.right - geometry.host.right)).toBeLessThanOrEqual(1);
  expect(
    Math.abs(
      geometry.panels[0]!.width + geometry.separator!.width + geometry.panels[1]!.width
        - geometry.host.width,
    ),
  ).toBeLessThanOrEqual(1);
  expect(geometry.paneRoots).toHaveLength(2);
  for (const root of geometry.paneRoots) {
    expect(root.width).toBeGreaterThan(0);
    expect(root.height).toBeGreaterThan(0);
  }
}

for (const pageId of PAGES) {
  test(`${pageId} fills either desktop split half`, async ({ page }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.addInitScript(() => {
      window.localStorage.setItem("cave:onboarding:dismissed", "1");
    });

    const reference = referencePage(pageId);
    for (const [primary, secondary] of [[pageId, reference], [reference, pageId]] as const) {
      for (const secondarySide of ["left", "right"] as const) {
        await test.step(`${pageId}: ${primary} / ${secondary} (${secondarySide})`, async () => {
          await openSplit(page, primary, secondary, secondarySide);
          await expectWasteFreeHalves(page);
        });
      }
    }
  });
}

test.describe("Workspace split controls", () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("cave:onboarding:dismissed", "1"));
    await installCompletedFirstUse(page, { project: { id: "demo", name: "Demo", root: "/demo" }, familiarIds: ["nova"], actingFamiliarId: "nova" });
    await page.goto("/?mode=home&demo=1");
    await page.getByRole("button", { name: "Expand navigation", exact: true }).click();
    await expect(page.locator(".shell-frame")).toHaveAttribute("data-settled", "");
    // The icon strip folds away as the sidebar opens, and takes focus and any
    // menu opened from it along. Wait, so a row always means the sidebar's own.
    await expect(page.locator(".shell-compact-nav")).toHaveCount(0);
    await expect(page.locator(".sidebar-minimal").getByRole("button", { name: "Canvas", exact: true })).toBeVisible();
  });

  test("focus the Tasks or Memories half and restore the same split", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openSplit(page, "board", "grimoire", "right");
    for (const label of ["Tasks", "Memories"]) {
      const expand = page.getByRole("button", { name: `Focus ${label}`, exact: true });
      await expand.click();
      const pane = page.locator(".workspace-pane-page:has(.workspace-surface-focus[data-expanded])");
      await expect.poll(() => pane.boundingBox()).toEqual({ x: 0, y: 0, width: 1440, height: 900 });
      await expect(page.locator(".shell-top")).toBeHidden();
      await pane.getByRole("button", { name: `Exit ${label} focus`, exact: true }).press("Escape");
      await expect(expand).toBeFocused();
      await expectWasteFreeHalves(page);
    }
  });

  test("a sidebar page can open on either side with a context menu @canonical-split", async ({ page }) => {
    const row = page.locator(".sidebar-minimal").getByRole("button", { name: "Canvas", exact: true });
    const menu = page.getByRole("menu", { name: "Split Canvas" });
    await row.press("Shift+F10");
    const left = menu.getByRole("menuitem", { name: "Open on the left" });
    const right = menu.getByRole("menuitem", { name: "Open on the right" });
    await expect(left).toBeFocused();
    await left.press("ArrowDown");
    await expect(right).toBeFocused();
    await right.press("Escape");
    await expect(menu).toHaveCount(0);
    await expect(row).toBeFocused();
    await expect(page.locator(".split-host__group")).toHaveCount(0);
    for (const side of ["left", "right"] as const) {
      if (side === "left") {
        await row.click({ button: "right" });
        await left.click();
      } else {
        await row.press("Shift+F10");
        await left.press("End");
        await right.press("Enter");
      }
      await expect(row).toBeFocused();
      const panel = page.getByRole("region", { name: "Canvas (split)" });
      const primary = page.getByRole("region", { name: "Current pane" });
      await expect(panel).toBeVisible();
      const [secondaryBox, primaryBox] = await Promise.all([panel.boundingBox(), primary.boundingBox()]);
      expect(side === "left" ? secondaryBox!.x < primaryBox!.x : secondaryBox!.x > primaryBox!.x).toBe(true);
      const close = panel.getByRole("button", { name: "Close split" });
      const focus = page.getByRole("button", { name: "Focus current pane" });
      for (const control of [close, focus]) await expect(control).toHaveAttribute("data-slot", "button");
      await focus.press("Space");
      const restore = page.getByRole("button", { name: "Show all panes" });
      await expect(restore).toBeFocused();
      await expect(primary).toBeVisible();
      await expect(panel).toBeHidden();
      await restore.press("Enter");
      const paneFocus = panel.getByRole("button", { name: "Focus Canvas pane" });
      const hit = await close.evaluate(button => {
        const box = button.getBoundingClientRect();
        return button.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
      });
      expect(hit).toBe(true);
      await paneFocus.click();
      await panel.getByRole("button", { name: "Show all panes" }).press("Enter");
      await close.click();
      await expect(panel).toHaveCount(0);
    }
  });

  test("focus and close stay with their own pane in a three-page workspace @canonical-split", async ({ page }) => {
    const nav = page.getByRole("navigation", { name: "Primary" });
    for (const name of ["Canvas", "Memories"]) {
      await nav.getByRole("button", { name, exact: true }).press("Shift+F10");
      await page.getByRole("menuitem", { name: "Open on the right" }).click();
    }
    const canvas = page.getByRole("region", { name: "Canvas (split)" });
    const memories = page.getByRole("region", { name: "Memories (split)" });
    await canvas.getByRole("button", { name: "Focus Canvas pane" }).click();
    await expect(canvas).toBeVisible();
    await expect(memories).toBeHidden();
    const pages = page.getByRole("listbox", { name: "Open panes" });
    await pages.getByRole("option", { name: /Memories/ }).hover();
    await expect(memories).toBeVisible();
    await pages.getByRole("option", { name: /Memories/ }).click();
    await memories.getByRole("button", { name: "Show all panes" }).click();
    await expect(canvas).toBeVisible();
    await memories.getByRole("button", { name: "Close Memories split" }).click();
    await expect(memories).toHaveCount(0);
    await expect(canvas).toBeVisible();
  });

  test("a phone-sized workspace dismisses desktop split choices @canonical-split", async ({ page }) => {
    const row = page.locator(".sidebar-minimal").getByRole("button", { name: "Canvas", exact: true });
    await row.press("Shift+F10");
    const menu = page.getByRole("menu", { name: "Split Canvas" });
    await expect(menu).toBeVisible();
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(menu).toHaveCount(0);
    await page.setViewportSize({ width: 1440, height: 900 });
    await expect(row).toHaveAttribute("aria-keyshortcuts", "Shift+F10");
    await expect(menu).toHaveCount(0);
    await expect(page.locator(".split-host__group")).toHaveCount(0);
  });

  test("dragging and cancelling a sidebar split preserve the workspace @canonical-split", async ({ page }) => {
    const row = page.locator(".sidebar-minimal").getByRole("button", { name: "Canvas", exact: true });
    const overlay = page.locator(".split-dropzone");
    for (const side of ["cancel", "left", "right"] as const) {
      await expect(row).toBeVisible();
      const source = await row.boundingBox();
      expect(source).toBeTruthy();
      const x = source!.x + source!.width / 2, y = source!.y + source!.height / 2;
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x + 20, y + 8, { steps: 8 });
      await expect(overlay).toBeVisible();
      await expect(overlay.getByRole("button", { includeHidden: true })).toHaveCount(0);
      if (side === "cancel") {
        await page.keyboard.press("Escape");
        await page.mouse.up();
        await expect(overlay).toHaveCount(0);
        await expect(page.locator(".split-host__group")).toHaveCount(0);
        continue;
      }
      const target = overlay.getByText("Open Canvas " + side, { exact: true });
      const box = await target.boundingBox();
      expect(box).toBeTruthy();
      const px = box!.x + box!.width / 2, py = box!.y + box!.height / 2;
      await page.mouse.move(px, py, { steps: 12 });
      await page.mouse.move(px + 2, py);
      await expect(overlay.locator("[data-hovered]")).toContainText("Open Canvas " + side);
      await page.mouse.up();
      await expect(overlay).toHaveCount(0);
      const panel = page.getByRole("region", { name: "Canvas (split)" });
      const primary = page.getByRole("region", { name: "Current pane" });
      await expect(panel).toBeVisible();
      const [secondaryBox, primaryBox] = await Promise.all([panel.boundingBox(), primary.boundingBox()]);
      expect(side === "left" ? secondaryBox!.x < primaryBox!.x : secondaryBox!.x > primaryBox!.x).toBe(true);
      await panel.getByRole("button", { name: "Close split" }).click();
      await expect(panel).toHaveCount(0);
    }
  });
});
