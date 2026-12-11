import { test, expect } from "@playwright/test";

import { openMemoriesFixture } from "./fixtures/memories";

test.use({ contextOptions: { reducedMotion: "reduce", serviceWorkers: "block" } });

test("Relations preserves reader traversal and clears it when the familiar scope changes", async ({ page }, testInfo) => {
  await openMemoriesFixture(page);
  await page.getByRole("tablist", { name: "Memories view" }).getByRole("tab", { name: "Relations", exact: true }).click();
  await page.getByRole("button", { name: "Explore", exact: true }).click();
  const rail = page.getByRole("complementary", { name: "Relations explorer" });
  const graph = page.locator(".grimoire-graph-stage");
  const bounds = await rail.boundingBox();
  const stage = await graph.boundingBox();
  expect(bounds && stage && bounds.x + bounds.width <= stage.x + 1).toBeTruthy();
  await rail.getByRole("button", { name: "Collapse explorer" }).click();
  const reopen = rail.getByRole("button", { name: "Explore", exact: true });
  await expect(reopen).toBeFocused();
  await reopen.press("Enter");
  await expect(rail.getByRole("button", { name: "Collapse explorer" })).toBeFocused();
  await page.locator(".grimoire-graph-node").filter({ hasText: "Release decisions" }).click();
  await expect(page.getByRole("region", { name: "Selected: Release decisions" })).toBeVisible();
  await page.locator(".grimoire-graph-node").filter({ hasText: "Deployment guide" }).click({ modifiers: ["Meta"] });
  await expect(page.locator(".grimoire-reader")).toContainText("Use the verified release checklist.");
  await page.getByRole("tablist", { name: "Memories view" }).getByRole("tab", { name: "Relations", exact: true }).click();
  await expect(page.getByRole("region", { name: "Selected: Deployment guide" })).toBeVisible();
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await expect(page.getByRole("region", { name: "Selected: Release decisions" })).toBeVisible();
  // macOS reserves native Control-click for context menus; dispatch the Windows/Linux event shape.
  await page.locator(".grimoire-graph-node").filter({ hasText: "Deployment guide" }).dispatchEvent("click", { ctrlKey: true, button: 0 });
  await expect(page.locator(".grimoire-reader")).toContainText("Use the verified release checklist.");
  await page.getByRole("tablist", { name: "Memories view" }).getByRole("tab", { name: "Relations", exact: true }).click();

  for (const [mode, theme] of [["dark", "coven"], ["light", "coven"], ["dark", "claymorphism"]]) {
    await page.evaluate(({ mode, theme }) => {
      document.documentElement.dataset.mode = mode;
      document.documentElement.dataset.theme = theme;
    }, { mode, theme });
    await page.screenshot({ path: testInfo.outputPath(`relations-${mode}-${theme}.png`), animations: "disabled" });
  }
  await page.getByRole("button", { name: "Filter memories by familiar", exact: true }).click();
  await page.getByRole("menuitemradio", { name: "Sage", exact: true }).click();
  await expect(page.getByRole("region", { name: "Selected: Deployment guide" })).toHaveCount(0);
  await page.getByRole("button", { name: "Explore", exact: true }).click();
  await expect(page.locator(".grimoire-graph-explorer")).not.toContainText("Release decisions");
  await page.setViewportSize({ width: 640, height: 900 });
  if (await page.locator(".shell-top-toggle--nav").getAttribute("aria-expanded") === "true") await page.keyboard.press("Meta+b");
  await expect(page.getByRole("button", { name: "Fit all", exact: true })).toBeVisible();
  const fits = await page.locator(".grimoire-view").evaluate((element) => element.scrollWidth <= element.clientWidth + 1);
  expect(fits).toBe(true);
  await page.screenshot({ path: testInfo.outputPath("relations-narrow.png"), animations: "disabled" });
});

test("Memories is the page's one h1 at every width (#6781)", async ({ page }) => {
  // The surface draws its own title, so the workspace shell drops its hidden
  // copy. Narrow panes hide the title visually, never from assistive tech.
  await openMemoriesFixture(page);
  const h1 = page.getByRole("heading", { level: 1 });
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(h1).toHaveCount(1);
  await expect(h1).toHaveText("Memories");
  await expect(h1).toBeVisible();
  await page.setViewportSize({ width: 640, height: 900 });
  await expect(h1).toHaveCount(1);
  await expect(h1).toHaveText("Memories");
});

test("Library failure offers a working retry instead of an empty collection", async ({ page }, testInfo) => {
  const recover = await openMemoriesFixture(page, true);
  const home = page.locator(".gl-root");
  await expect(home).toContainText("Couldn't load memories");
  await expect(home).not.toContainText("No memories yet");
  await page.screenshot({ path: testInfo.outputPath("library-recovery.png") });
  await page.setViewportSize({ width: 640, height: 900 });
  await expect(page.locator(".grimoire-view").getByRole("alert")).toHaveCount(1);
  await page.setViewportSize({ width: 1280, height: 720 });
  recover();
  await home.getByRole("button", { name: "Retry", exact: true }).click();
  await expect(home.getByRole("heading", { name: "Continue", exact: true })).toBeVisible();
  await expect(home).not.toContainText("Memory service unavailable");
});


test("a restored stitch tab can recover from an inventory failure", async ({ page }) => {
  const recover = await openMemoriesFixture(page, true, "#grimoire:knowledge:guide");
  const reader = page.locator(".grimoire-reader");
  await expect(reader).toContainText("Memory service unavailable");
  recover();
  await reader.getByRole("button", { name: "Retry", exact: true }).click();
  await expect(reader).toContainText("Use the verified release checklist.");
});

test("Memories keeps long outlines on demand and renders formatted table cells", async ({ page }, info) => {
  const body = [
    "# Deployment guide", "## Decision", "A short introduction.",
    "| Item | Example |\n| --- | --- |\n| **Preference** | `default` |",
    ...Array.from({ length: 24 }, (_, i) => `## Section ${i + 1}\nReading notes for this section.`),
  ].join("\n\n");
  await openMemoriesFixture(page, false, "#grimoire:knowledge:guide", body);
  const reader = page.getByRole("region", { name: "Document reader" });
  await expect(reader.locator("td strong")).toHaveText("Preference");
  await expect(reader.locator("td code")).toHaveText("default");
  await expect(page.getByRole("navigation", { name: "Contents" })).toHaveCount(0);
  const contents = reader.getByRole("button", { name: "Contents", exact: true });
  await contents.click();
  await page.getByRole("dialog", { name: "Document contents" }).getByRole("button", { name: "Section 21", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Document contents" })).toHaveCount(0);
  await expect.poll(() => reader.evaluate(el => el.scrollTop)).toBeGreaterThan(0);
  await reader.evaluate(el => el.scrollTo({ top: 0, behavior: "instant" }));
  const header = page.locator(".grimoire-header");
  await page.screenshot({ path: info.outputPath("memory-reader.png"), animations: "disabled" });
  await page.setViewportSize({ width: 1440, height: 900 });
  const scope = await header.getByRole("button", { name: "Filter memories by familiar" }).boundingBox();
  const field = await header.getByLabel("Search grimoire documents").boundingBox();
  expect(scope!.x + scope!.width).toBeLessThanOrEqual(field!.x);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(header.getByLabel("Search grimoire documents")).toBeHidden();
  await page.getByRole("button", { name: "Back to document list" }).click();
  await expect(header.getByLabel("Search grimoire documents")).toBeVisible();
});

test("a stitch keeps its format, captures a source and opens the manually sewn entry", async ({ page }, info) => {
  const pin = { id: "pin-one", kind: "paste", ref: "paste", title: "Decision notes", excerpt: "Keep the source." };
  const thread = { id: "test-thread", title: "Release decision", pins: [pin] };
  await page.route("**/api/stitches", route => route.fulfill({ json: { ok: true, threads: [], thread: { ...thread, pins: [] } } }));
  await page.route("**/api/stitches/pins", route => route.fulfill({ json: { ok: true, thread } }));
  await page.route("**/api/stitches/sew", route => route.fulfill({ json: { ok: true, entry: { id: "guide" } } }));
  await openMemoriesFixture(page);
  await page.getByRole("button", { name: "More Memories actions" }).click();
  await page.getByRole("menuitem", { name: "New stitch", exact: true }).click();
  const intake = page.getByTestId("stitch-intake");
  await expect(intake.getByRole("button", { name: "Add pin" })).toBeDisabled();
  const format = intake.getByRole("button", { name: /Format and collection/ });
  await format.click();
  await intake.getByRole("button", { name: "Decision record" }).click();
  await format.click();
  await expect(format).toContainText("Decision record");
  await intake.getByRole("textbox", { name: "Working title" }).fill(thread.title);
  await intake.getByRole("button", { name: "Pasted text" }).click();
  await intake.getByRole("textbox", { name: "Text to pin" }).fill(pin.excerpt);
  const request = page.waitForRequest(req => req.url().endsWith("/api/stitches/pins") && req.method() === "POST");
  await intake.getByRole("button", { name: "Add pin" }).click();
  expect((await request).postDataJSON()).toMatchObject({ threadId: thread.id, content: pin.excerpt });
  await expect(intake.getByRole("region", { name: "Pinned sources" })).toContainText(pin.title);
  expect(await intake.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  await intake.screenshot({ path: info.outputPath("stitch-workspace.png"), animations: "disabled" });
  const sew = page.waitForRequest(req => req.url().endsWith("/api/stitches/sew") && req.method() === "POST");
  await intake.getByRole("button", { name: "Sew manually" }).click();
  expect((await sew).postDataJSON()).toMatchObject({ mode: "manual", title: thread.title, patternId: "decision-record" });
  await expect(page.locator(".grimoire-reader")).toContainText("Use the verified release checklist.");
});

test.describe("Library at phone width", () => {
  // Sets its own phone viewport, so it runs once, on the desktop project.
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test("gives the search its own row and every control a touch-size target (#6779)", async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== "desktop", "sets its own phone viewport");
    await openMemoriesFixture(page);
    const navigator = page.locator(".grimoire-navigator");
    await expect(navigator.getByRole("button", { name: "Deployment guide" })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);

    // The familiar select and the search no longer share a row, so neither label is cut.
    const select = page.getByRole("button", { name: "Filter memories by familiar", exact: true });
    const search = page.getByRole("searchbox", { name: "Search grimoire documents" });
    const selectBox = (await select.boundingBox())!;
    const searchBox = (await search.boundingBox())!;
    expect(searchBox.y, "the search sits below the familiar select").toBeGreaterThanOrEqual(selectBox.y + selectBox.height);
    const placeholderFits = await search.evaluate((el: HTMLInputElement) => {
      const style = getComputedStyle(el);
      const context = document.createElement("canvas").getContext("2d")!;
      context.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
      const needed = context.measureText(el.placeholder).width + parseFloat(style.paddingLeft) + parseFloat(style.paddingRight);
      return el.clientWidth >= needed;
    });
    expect(placeholderFits, "the search placeholder is shown in full").toBe(true);
    expect(await select.evaluate((el) => [...el.querySelectorAll("*")].every((child) => child.scrollWidth <= child.clientWidth + 1)), "the select's label is shown in full").toBe(true);

    const square = {
      "More Memories actions": page.getByRole("button", { name: "More Memories actions" }),
      "Collapse Memories sidebar": page.getByRole("button", { name: "Collapse Memories sidebar" }),
    };
    for (const [label, control] of Object.entries(square)) {
      const box = (await control.boundingBox())!;
      expect(box.width, `${label} is wide enough to tap`).toBeGreaterThanOrEqual(44);
      expect(box.height, `${label} is tall enough to tap`).toBeGreaterThanOrEqual(44);
    }
    const rows = await navigator.locator("[data-rail-item]").evaluateAll((els) => els.map((el) => ({ name: (el.textContent ?? "").trim().slice(0, 24), height: el.getBoundingClientRect().height })));
    expect(rows.length).toBeGreaterThanOrEqual(5);
    for (const row of rows) expect(row.height, `"${row.name}" is tall enough to tap`).toBeGreaterThanOrEqual(44);

    // The section toggle still works at its new size.
    const stitches = navigator.locator('[data-rail-section="knowledge"]');
    await stitches.tap();
    await expect(stitches).toHaveAttribute("aria-expanded", "false");
  });
});
