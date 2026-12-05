import { expect, test, type Page } from "@playwright/test";

// Canvas editor viewport presets (cave-ztbo): the design interface renders a
// saved sketch at preset device sizes — Fill (responsive), Desktop 1280×800,
// Tablet 768×1024, Phone 390×844. A sized preset puts TRUE device CSS pixels
// on the sketch iframe (so the sketch's own media queries fire) and scales
// the frame down to fit the stage, devtools-device-toolbar style.
// Daemon-less — onboarding dismissed, /api/canvas mocked via page.route.

const ISO = "2026-06-12T10:00:00.000Z";

const SKETCH = {
  id: "sk-1",
  title: "Pricing page",
  prompt: "a pricing page",
  code: "<!doctype html><html><body><h1>Pricing</h1></body></html>",
  kind: "html",
  annotations: [],
  createdAt: ISO,
  updatedAt: ISO,
};

async function openEditor(page: Page) {
  await page.addInitScript(() => {
    window.localStorage.setItem("cave:active-familiar", "nova");
    window.localStorage.setItem("cave:familiar:nova:last-surface", "chat");
    window.localStorage.setItem("cave:onboarding:dismissed", "1");
  });
  await page.route("**/api/familiars**", (route) =>
    route.fulfill({ json: { ok: true, familiars: [{ id: "nova", display_name: "Nova", role: "Orchestrator", status: "active", icon: "ph:sparkle-fill" }] } }),
  );
  await page.route("**/api/sessions/list**", (route) =>
    route.fulfill({ json: { ok: true, sessions: [] } }),
  );
  await page.route("**/api/canvas**", (route) =>
    route.fulfill({ json: { ok: true, positions: {}, artifacts: [SKETCH] } }),
  );
  if (!test.info().project.use.isMobile) {
    await page.goto("/?mode=chat");
    await page.waitForSelector(".chat-surface", { timeout: 30_000 });
    await page.getByRole("button", { name: "Expand navigation", exact: true }).click();
    await expect(page.getByRole("tab", { name: "Canvas", exact: true })).toHaveCount(0);
    const sidebar = page.locator(".sidebar-minimal");
    const canvas = sidebar.getByRole("button", { name: "Canvas", exact: true });
    await expect(canvas).toHaveCount(1);
    const exploreRows = sidebar.locator('[data-section="explore"] button');
    await expect(exploreRows.nth(0)).toHaveText("Canvas");
    await expect(exploreRows.nth(1)).toHaveText("Memories");
    await canvas.click();
    await expect(canvas).toHaveAttribute("aria-current", "page");
    await expect(page.locator(".chat-canvas-view")).toBeVisible({ timeout: 30_000 });
  }
  await page.goto("/?mode=canvas");
  await expect(page.locator(".chat-canvas-view")).toBeVisible({ timeout: 30_000 });
  await page.getByRole("button", { name: "Open sketch: Pricing page" }).click();
  await page.getByRole("button", { name: "Open in editor" }).click();
  await page.waitForSelector(".canvas-editor", { timeout: 15_000 });
}

test.describe("canvas editor viewport presets", () => {
  test("preset group renders; phone preset sizes the sketch iframe at true device pixels and captions the size", async ({ page }) => {
    await openEditor(page);

    // The preset group is in the header, Fill active by default — no fixed
    // frame size, no caption.
    const group = page.getByRole("group", { name: "Viewport size" });
    await expect(group.getByRole("button", { name: "Fill the stage" })).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator(".canvas-editor__viewport-size")).toHaveCount(0);
    const frame = page.locator(".canvas-editor__frame");
    await frame.evaluate(el => el.setAttribute("data-test-identity", "original-frame"));
    await expect(group).toHaveAttribute("data-slot", "segmented-control");
    const fill = group.getByRole("button", { name: "Fill the stage" });
    await fill.focus();
    await fill.press("ArrowRight");
    const desktop = group.getByRole("button", { name: "Desktop viewport — 1280×800" });
    await expect(desktop).toBeFocused();
    await desktop.press("Enter");
    await expect(frame).toHaveCSS("width", "1280px");
    await fill.click();
    await expect(frame).not.toHaveAttribute("style", /scale/);

    // Phone: the iframe gets the preset's device CSS pixels (390×844) and a
    // scale transform; the frame box carries the scaled footprint.
    await group.getByRole("button", { name: "Phone viewport — 390×844" }).click();
    await expect(group.getByRole("button", { name: "Phone viewport — 390×844" })).toHaveAttribute("aria-pressed", "true");
    await expect(frame).toHaveCSS("width", "390px");
    await expect(frame).toHaveAttribute("style", /transform: scale\(/);
    await expect(page.locator(".canvas-editor__viewport-size")).toContainText("390×844");
    // The device box is centered inside the (now chrome-less) shell.
    await expect(page.locator(".canvas-editor__frame-shell--viewport")).toHaveCount(1);

    // Desktop: 1280 wide — wider than the stage, so it must scale below 1
    // and the caption carries a zoom percentage.
    await group.getByRole("button", { name: "Desktop viewport — 1280×800" }).click();
    await expect(frame).toHaveCSS("width", "1280px");
    await expect(page.locator(".canvas-editor__viewport-size")).toContainText("%");

    // Back to Fill: fixed sizing and the caption go away; the sketch iframe
    // was never remounted (same element handle still attached).
    await group.getByRole("button", { name: "Fill the stage" }).click();
    await expect(frame).not.toHaveAttribute("style", /scale/);
    await expect(page.locator(".canvas-editor__viewport-size")).toHaveCount(0);
    await expect(page.locator(".canvas-editor__frame-shell--viewport")).toHaveCount(0);
    await expect(frame).toHaveAttribute("data-test-identity", "original-frame");

    const editor = page.locator(".canvas-editor");
    const modes = editor.getByRole("group", { name: "Editor mode" });
    const interact = modes.getByRole("button", { name: "Interact" });
    const select = modes.getByRole("button", { name: "Select" });
    await interact.focus();
    await interact.press("ArrowRight");
    await expect(select).toBeFocused();
    await select.press("Space");
    await expect(select).toHaveAttribute("aria-pressed", "true");
    const draft = editor.getByRole("textbox", { name: "Ask for design improvements" });
    await draft.fill("Keep this sketch draft");
    const expand = editor.getByRole("button", { name: "Expand sketch" });
    await expand.click();
    await expect(expand).toHaveAttribute("aria-pressed", "true");
    await expect(draft).toBeHidden();
    await expand.press("Escape");
    await expect(expand).toHaveAttribute("aria-pressed", "false");
    await expect(draft).toHaveValue("Keep this sketch draft");
    const buttons = editor.locator(".canvas-editor__head button");
    for (const button of await buttons.all()) {
      const geometry = await button.evaluate(el => {
        const box = el.getBoundingClientRect();
        return { label: el.ariaLabel ?? el.textContent, left: box.left, right: box.right, width: box.width, height: box.height,
          viewportWidth: innerWidth, coarse: matchMedia("(pointer: coarse)").matches };
      });
      expect(geometry.left, geometry.label ?? "").toBeGreaterThanOrEqual(0);
      expect(geometry.right, geometry.label ?? "").toBeLessThanOrEqual(geometry.viewportWidth + 1);
      if (geometry.coarse) {
        expect(geometry.width, geometry.label ?? "").toBeGreaterThanOrEqual(44);
        expect(geometry.height, geometry.label ?? "").toBeGreaterThanOrEqual(44);
      }
    }
    await editor.getByRole("button", { name: "Gallery" }).press("Enter");
    await expect(page.getByRole("button", { name: "Open sketch: Pricing page" })).toBeFocused();
  });
});
