import { test, expect, type Page } from "@playwright/test";

test.use({ contextOptions: { reducedMotion: "reduce", serviceWorkers: "block" } });

const entries = [
  { fullPath: "/fixture/nova/decisions.md", relPath: "decisions.md", familiarId: "nova", rootLabel: "Coven memory", sourceKindLabel: "Coven native memory", modified: "2026-10-20T15:36:18.614Z" },
  { fullPath: "/fixture/sage/notes.md", relPath: "notes.md", familiarId: "sage", rootLabel: "Coven memory", sourceKindLabel: "Coven native memory", modified: "2026-10-20T15:36:18.614Z" },
];
const nodes = [
  { id: `memory:${entries[0].fullPath}`, kind: "memory", title: "Release decisions", ref: { kind: "memory", path: entries[0].fullPath }, degree: 1, scanned: true },
  { id: "knowledge:guide", kind: "knowledge", title: "Deployment guide", ref: { kind: "knowledge", id: "guide" }, degree: 2, scanned: true },
  { id: `memory:${entries[1].fullPath}`, kind: "memory", title: "Sage notes", ref: { kind: "memory", path: entries[1].fullPath }, degree: 1, scanned: true },
];
async function setup(page: Page, failMemory = false, hash = "", body = "Use the verified release checklist.") {
  let failure = failMemory;
  await page.addInitScript(() => {
    localStorage.setItem("cave:onboarding:dismissed", "1");
    localStorage.setItem("cave:first-use:suppressed", "1");
    // Traversal starts across familiars, then the page filter narrows to Sage.
    localStorage.setItem("cave:workspace:project-scope:v1", "null");
    localStorage.setItem("cave:workspace:familiar-scope-by-project:v1", JSON.stringify({ "__all-projects__": [] }));
  });
  await page.route("**/api/familiars**", (route) => route.fulfill({ json: {
    ok: true, familiars: [{ id: "nova", display_name: "Nova", status: "active" }, { id: "sage", display_name: "Sage", status: "active" }],
  } }));
  await page.route("**/api/sessions/list**", (route) => route.fulfill({ json: { ok: true, sessions: [] } }));
  await page.route("**/api/knowledge", (route) => route.fulfill({ json: { ok: true, entries: [
    { id: "guide", title: "Deployment guide", body, tags: [], scope: "global", enabled: true },
  ] } }));
  await page.route("**/api/knowledge/collections", (route) => route.fulfill({ json: { ok: true, collections: [] } }));
  await page.route("**/api/memory", (route) => route.fulfill(failure
    ? { status: 503, json: { ok: false, error: "Memory service unavailable" } }
    : { json: { ok: true, entries } }));
  await page.route("**/api/memory/file**", (route) => route.fulfill({ json: {
    ok: true, text: "# Release decisions\nKeep the verified release checklist.", mtimeMs: 1,
  } }));
  await page.route("**/api/journal**", (route) => route.fulfill({ json: { ok: true, days: [] } }));
  await page.route("**/api/grimoire/graph**", (route) => route.fulfill({ json: {
    ok: true, nodes,
    edges: [
      { id: "a-b", source: nodes[0].id, target: nodes[1].id, type: "link" },
      { id: "c-b", source: nodes[2].id, target: nodes[1].id, type: "link" },
    ],
    meta: { knowledge: { scanned: 1 }, memory: { scanned: 2, total: 2, scoped: false }, journal: { scanned: 0, total: 0 } },
  } }));
  await page.goto(`/?mode=grimoire${hash}`, { waitUntil: "domcontentloaded" });
  // The route heading paints before the lazy Memories view on a cold build.
  await expect(page.locator(".grimoire-view")).toBeVisible({ timeout: 20_000 });
  return () => { failure = false; };
}

test("Relations preserves reader traversal and clears it when the familiar scope changes", async ({ page }, testInfo) => {
  await setup(page);
  await page.getByRole("button", { name: "Relations", exact: true }).click();
  await page.getByRole("button", { name: "Explore", exact: true }).click();
  await page.locator(".grimoire-graph-node").filter({ hasText: "Release decisions" }).click();
  await expect(page.getByRole("region", { name: "Selected: Release decisions" })).toBeVisible();
  await page.locator(".grimoire-graph-node").filter({ hasText: "Deployment guide" }).click({ modifiers: ["Meta"] });
  await expect(page.locator(".grimoire-reader")).toContainText("Use the verified release checklist.");
  await page.getByRole("button", { name: "Relations", exact: true }).click();
  await expect(page.getByRole("region", { name: "Selected: Deployment guide" })).toBeVisible();
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await expect(page.getByRole("region", { name: "Selected: Release decisions" })).toBeVisible();
  // macOS reserves native Control-click for context menus; dispatch the Windows/Linux event shape.
  await page.locator(".grimoire-graph-node").filter({ hasText: "Deployment guide" }).dispatchEvent("click", { ctrlKey: true, button: 0 });
  await expect(page.locator(".grimoire-reader")).toContainText("Use the verified release checklist.");
  await page.getByRole("button", { name: "Relations", exact: true }).click();

  for (const [mode, theme] of [["dark", "coven"], ["light", "coven"], ["dark", "tide"]]) {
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

test("Library failure offers a working retry instead of an empty collection", async ({ page }, testInfo) => {
  const recover = await setup(page, true);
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
  const recover = await setup(page, true, "#grimoire:knowledge:guide");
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
  await setup(page, false, "#grimoire:knowledge:guide", body);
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
  await setup(page);
  await page.getByRole("button", { name: "More Memories actions" }).click();
  await page.getByRole("menuitem", { name: "New stitch", exact: true }).click();
  const intake = page.getByTestId("stitch-intake");
  await expect(intake.getByRole("button", { name: "Add pin" })).toBeDisabled();
  const format = intake.locator("summary").filter({ hasText: "Format and collection" });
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

test("opening a collapsed Memories section moves keyboard focus to its heading", async ({ page }) => {
  await setup(page);
  for (const section of ["Stitches", "Memory files"]) {
    const collapse = page.getByRole("button", { name: "Collapse Memories sidebar" });
    await collapse.click();
    const shortcut = page.getByRole("button", { name: `Open ${section} navigator` });
    await shortcut.focus();
    await shortcut.press("Enter");
    const heading = page.getByRole("region", { name: section, exact: true }).getByRole("heading").first().getByRole("button");
    await expect(heading).toHaveAttribute("aria-expanded", "true");
    await expect(heading).toBeFocused();
    await heading.press("ArrowDown");
    const sectionRows = page.getByRole("region", { name: section, exact: true }).locator("[data-rail-item]");
    await expect(sectionRows.nth(1)).toBeFocused();
  }
});
