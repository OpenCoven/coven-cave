import { expect, test, type Page } from "@playwright/test";
import { installCompletedFirstUse } from "./fixtures/first-use";

async function prepareRoom(page: Page, role: string) {
  const familiar = { id: role, display_name: role, role, status: "active", icon: "ph:sparkle" };
  const project = { id: "room", name: "Room", root: "/workspace/room" };
  await page.addInitScript((id) => {
    localStorage.setItem("cave:onboarding:dismissed", "1");
    localStorage.setItem("cave:active-familiar", id);
    localStorage.setItem("cave:workspace:familiar-filter:v1", JSON.stringify([id]));
  }, familiar.id);
  await page.route("**/api/familiars**", route => route.fulfill({ json: { ok: true, familiars: [familiar] } }));
  await page.route("**/api/projects", route => route.fulfill({ json: { ok: true, projects: [project] } }));
  await page.route("**/api/sessions/list**", route => route.fulfill({ json: { ok: true, sessions: [] } }));
  await page.route("**/api/roles", route => route.fulfill({ json: { ok: true, roles: [] } }));
  await installCompletedFirstUse(page, { project, familiarIds: [familiar.id], actingFamiliarId: familiar.id });
}

test("the Writing Desk keeps draft and scope when navigating its shared controls", async ({ page }, info) => {
  await prepareRoom(page, "scribe");
  await page.goto("/?mode=surface:scribe-writing-desk");
  const drafts = page.getByRole("complementary", { name: "Drafts and sources" });
  const newDraft = drafts.getByRole("button", { name: "New", exact: true });
  const revealDrafts = page.getByRole("button", { name: "Show Drafts and sources", exact: true });
  // The shell renders its heading before the lazy room chunk and draft rail.
  await expect(newDraft.or(revealDrafts).filter({ visible: true }).first()).toBeVisible({ timeout: 20_000 });
  if (await revealDrafts.isVisible()) await revealDrafts.click();
  await expect(newDraft).toHaveAttribute("data-slot", "button");
  await newDraft.press("Enter");
  const body = page.getByRole("textbox", { name: "Draft body" });
  await expect(body).toHaveAttribute("data-slot", "textarea");
  // Compact layouts open Publishing over the canvas when creating a draft.
  const hidePublishing = page.getByRole("button", { name: "Hide Publishing", exact: true });
  const showPublishing = page.getByRole("button", { name: "Show Publishing", exact: true });
  if (await hidePublishing.isVisible()) await hidePublishing.click();
  await body.click();
  await body.fill("Verify the revised publication.");
  await expect(page.getByLabel("Draft stats")).toContainText("4 words");
  if (await showPublishing.isVisible()) await showPublishing.click();
  const scope = page.getByRole("group", { name: "Publish scope" });
  const all = scope.getByRole("button", { name: "All familiars" });
  await all.press("Space");
  await expect(all).toHaveAttribute("aria-pressed", "true");
  await expect(all).toHaveAttribute("data-variant", "secondary");
  await expect(scope.getByRole("button", { name: "This familiar" })).toHaveAttribute("aria-pressed", "false");
  await expect(body).toHaveValue("Verify the revised publication.");
  const publish = page.getByRole("button", { name: "Publish to vault" });
  await expect(publish).toBeEnabled();
  await expect(publish).toHaveAttribute("data-variant", "presence");
  const screenshot = info.outputPath("writing-desk.png");
  await page.screenshot({ path: screenshot, animations: "disabled" });
  await info.attach("writing-desk", { path: screenshot, contentType: "image/png" });
});

test("the Archive filters memories and submits a semantic tag with Enter", async ({ page }) => {
  await prepareRoom(page, "indexer");
  const entries = ["radii.md", "fonts.md"].map(relPath => ({
    relPath, fullPath: "/workspace/room/" + relPath, rootLabel: "Room", sourceKindLabel: "Note", size: 42, modified: "2026-11-01T09:00:00Z",
  }));
  await page.route("**/api/memory?**", route => route.fulfill({ json: { ok: true, entries } }));
  await page.route("**/api/memory/file?**", route => route.fulfill({ json: { ok: true, text: "Archive note." } }));
  await page.goto("/?mode=surface:indexer-archive");
  await page.getByLabel("Filter memories", { exact: true }).fill("radii");
  const list = page.getByRole("list", { name: "Memories" });
  await expect(list.getByRole("button")).toHaveCount(1);
  await list.getByRole("button", { name: "radii.md" }).click();
  const tag = page.getByRole("textbox", { name: "Add semantic tag" });
  await expect(tag).toHaveAttribute("data-slot", "input");
  await tag.fill("Design");
  await tag.press("Enter");
  await expect(tag).toHaveValue("");
  const remove = page.getByRole("button", { name: "Remove tag design" });
  await remove.click();
  await expect(remove).toHaveCount(0);
});

test("the Chart Room keeps its table search when expanded and restored", async ({ page }, info) => {
  await prepareRoom(page, "navigator");
  await page.route("**/api/board", route => route.fulfill({ json: { ok: true, cards: [] } }));
  await page.goto("/?mode=surface:navigator-chart-room");
  const chart = page.getByRole("region", { name: "Chart", exact: true });
  await chart.getByRole("button", { name: "Table", exact: true }).click();
  const search = chart.getByRole("textbox", { name: "Search steps" });
  await expect(search).toHaveAttribute("data-slot", "input");
  await search.fill("Next release");
  await page.screenshot({ path: info.outputPath("chart-room-controls.png"), animations: "disabled" });
  await chart.getByRole("button", { name: "Expand", exact: true }).press("Space");
  const exit = chart.getByRole("button", { name: "Exit", exact: true });
  await expect(exit).toHaveAttribute("aria-pressed", "true");
  await exit.press("Enter");
  await expect(chart.getByRole("button", { name: "Expand", exact: true })).toHaveAttribute("aria-pressed", "false");
  await expect(search).toHaveValue("Next release");
});

async function projectStatsControl(page: Page) {
  await prepareRoom(page, "navigator");
  const updatedAt = new Date().toISOString();
  const card = {
    id: "briefing-step", title: "Review the release", status: "backlog", projectId: "room", needsHuman: true,
    notes: "", priority: "medium", familiarId: null, sessionId: null, links: [], labels: [], steps: [],
    github: [], asana: [], dependencies: [], createdAt: updatedAt, updatedAt,
  };
  await page.route("**/api/board", route => route.fulfill({ json: { ok: true, cards: [card] } }));
  await page.goto("/?mode=surface:navigator-chart-room");
  const briefing = page.getByRole("button", { name: /Briefing/ });
  await expect(briefing).toBeVisible();
  if (await briefing.getAttribute("aria-expanded") === "false") await briefing.click();
  const stats = page.getByRole("button", { name: "Show all project stats" });
  if (!await stats.isVisible()) await page.getByRole("button", { name: "Open project stats", exact: true }).click();
  return stats;
}

test("the project stats backdrop returns to the chart briefing", async ({ page }) => {
  const stats = await projectStatsControl(page);
  await stats.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Project stats", exact: true });
  await expect(dialog).toBeVisible();
  const backdrop = page.getByRole("button", { name: "Close project stats" });
  await expect(backdrop).toHaveAttribute("data-slot", "dialog-backdrop");
  await backdrop.click({ position: { x: 4, y: 8 } });
  await expect(dialog).toHaveCount(0);
  await expect(stats).toBeVisible();
});

test("a touch user can open project stats from the stacked briefing", async ({ page, hasTouch }) => {
  test.skip(!hasTouch, "Requires a touch device");
  const stats = await projectStatsControl(page);
  await stats.tap();
  await expect(page.getByRole("dialog", { name: "Project stats", exact: true })).toBeVisible();
});

test("Chart Room choices retain a single selection across lenses, filters and chain views", async ({ page }, info) => {
  await prepareRoom(page, "navigator");
  const createdAt = "2026-11-01T10:00:00.000Z";
  const cards = ["Collect notes", "Review notes", "Separate draft"].map((title, index) => ({
    id: "step-" + index, title, notes: "", status: "backlog", priority: "medium", projectId: "room",
    familiarId: null, sessionId: null, links: [], labels: [], steps: [], github: [], asana: [],
    dependencies: index === 1 ? [{ id: "prior", kind: "task", taskId: "step-0", label: "Collect notes", state: "unresolved", origin: "system", createdAt }] : [],
    createdAt, updatedAt: createdAt,
  }));
  await page.route("**/api/board", route => route.fulfill({ json: { ok: true, cards } }));
  await page.goto("/?mode=surface:navigator-chart-room");
  const chart = page.getByRole("region", { name: "Chart", exact: true });
  const lenses = chart.getByRole("group", { name: "Chart lens" });
  await expect(lenses).toHaveAttribute("data-slot", "segmented-control");
  const flow = lenses.getByRole("button", { name: "Flow", exact: true });
  const graph = lenses.getByRole("button", { name: "Graph", exact: true });
  await flow.click();
  await flow.press("ArrowRight");
  await expect(graph).toBeFocused();
  await expect(flow).toHaveAttribute("aria-pressed", "true");
  await graph.press("Space");
  await chart.locator(".cr-graph").getByRole("button", { name: /Review notes/ }).click();
  const route = chart.getByRole("group", { name: "Other routes" });
  await route.getByRole("button", { name: "Hide", exact: true }).click();
  await expect(chart.locator('.cr-graph__node[data-off-route="hide"]')).toContainText("Separate draft");
  const chain = chart.getByRole("group", { name: "Chain view" });
  await chain.getByRole("button", { name: "Diagram", exact: true }).click();
  await expect(chart.locator(".cr-chain__diagram")).toBeVisible();
  await chain.getByRole("button", { name: "Steps", exact: true }).press("Enter");
  await expect(chart.locator(".cr-chain__diagram")).toHaveCount(0);

  await lenses.getByRole("button", { name: "Table", exact: true }).click();
  const filter = chart.getByRole("group", { name: "Filter by state" });
  const linked = filter.getByRole("button", { name: "Linked", exact: true });
  await linked.click();
  await linked.press("Space");
  await expect(filter.getByRole("button", { pressed: true })).toHaveText("Linked");
  const titles = chart.getByRole("table").getByRole("textbox", { name: "Step title" });
  await expect(titles).toHaveCount(1);
  await expect(titles).toHaveValue("Review notes");
  await chart.getByRole("button", { name: "Open Review notes" }).click();
  const step = page.getByRole("dialog", { name: /Step.*Review notes/ });
  await expect(step).toBeVisible();
  const backdrop = page.getByRole("button", { name: "Close step", exact: true });
  await expect(backdrop).toHaveAttribute("data-slot", "dialog-backdrop");
  await page.keyboard.press("Escape");
  await expect(step).toHaveCount(0);
  const shapes = chart.getByRole("group", { name: "Table shape" });
  const board = shapes.getByRole("button", { name: "Board", exact: true });
  await board.click();
  await expect(chart.getByRole("table")).toHaveCount(0);
  await expect(board).toHaveAttribute("aria-pressed", "true");
  await chart.getByRole("button", { name: /^Decisions/ }).click();
  await expect(lenses.getByRole("button", { pressed: true })).toHaveCount(0);
  await lenses.getByRole("button", { name: "Table" }).click();
  await expect(board).toHaveAttribute("aria-pressed", "true");
  const width = await page.evaluate(() => innerWidth);
  for (const group of [lenses, filter, shapes]) {
    const box = await group.boundingBox();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(width + 1);
  }
  if (info.project.use.isMobile) {
    const target = await board.boundingBox();
    expect(Math.min(target!.width, target!.height)).toBeGreaterThanOrEqual(44);
  }
  await page.screenshot({ path: info.outputPath("chart-selection.png"), animations: "disabled" });
});
