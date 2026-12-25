import { expect, test, type Page } from "@playwright/test";

import { NINE_FAMILIARS, openProject, openProjectsPage, projectRow, seedProjects } from "./fixtures/projects-page";

// The Projects page (#6811): an index of every registered project in three
// views, and one page per project. Runs daemonless against the stateful
// fixture in tests/fixtures/projects-page.ts, and in the phone projects too:
// the page folds its columns by its own width.

// UTC matches the fixture's noon clock, so day groups never straddle midnight.
test.use({ serviceWorkers: "block", timezoneId: "UTC" });

const isPhone = (page: Page) => (page.viewportSize()?.width ?? 1280) < 600;

/** Rows, Grid and the Access matrix (#6843) live in one View menu (issue 7164). */
const viewMenu = (page: Page) => page.getByRole("button", { name: "View", exact: true });
async function chooseView(page: Page, name: "Rows" | "Grid" | "Access matrix") {
  await viewMenu(page).click();
  // The Access matrix item also carries a description, so match by substring.
  await page.getByRole("menuitemradio", { name }).click();
}

/** A matrix cell, by its accessible name. */
const matrixCell = (page: Page, familiar: string, project: string) =>
  page.getByRole("gridcell", { name: new RegExp(`^${familiar} on ${project}:`) });

const grantRequests = (store: { requests: { path: string; body: unknown }[] }) =>
  store.requests.filter((r) => r.path === "/api/project-grants");

const rowNames = (page: Page) =>
  page.locator(".cave-projects__row:not(.cave-projects__row--head) .cave-projects__open").allTextContents();

test("the index lists every project with its status, and filters, searches and sorts", async ({ page }) => {
  await openProjectsPage(page);

  await expect(page.getByRole("heading", { level: 2, name: "Projects" })).toBeVisible();
  await expect(page.locator(".cave-projects__summary")).toHaveText("5 projects · 1 active · 1 needs you");
  await expect(page.locator(".cave-projects__row:not(.cave-projects__row--head)")).toHaveCount(5);

  // Most recently active first; a project nobody has worked in reads Quiet.
  await expect.poll(() => rowNames(page)).toEqual(["Coven Cave", "Coven Docs", "Atlas", "Coven UI", "nova"]);
  await expect(projectRow(page, "Coven Cave").locator(".cave-projects__status")).toHaveText("2 running");
  await expect(projectRow(page, "Coven Docs").locator(".cave-projects__status")).toHaveText("Idle");
  await expect(projectRow(page, "Atlas").locator(".cave-projects__status")).toHaveText("Quiet");

  // Status tabs carry counts and narrow the list.
  const filters = page.getByRole("tablist", { name: "Filter projects by status" });
  await expect(filters.getByRole("tab", { name: /^Needs you/ })).toContainText("1");
  await filters.getByRole("tab", { name: /^Needs you/ }).click();
  await expect.poll(() => rowNames(page)).toEqual(["Coven Cave"]);
  await filters.getByRole("tab", { name: /^All/ }).click();

  // Search matches name, path and repository, and its empty state clears.
  const search = page.getByRole("searchbox", { name: "Filter projects" });
  await search.fill("acme");
  await expect.poll(() => rowNames(page)).toEqual(["Atlas"]);
  // A status tab with nothing in it is disabled and says why (#6842).
  await search.fill("docs");
  const active = filters.getByRole("tab", { name: /^Active/ });
  await expect(active).toBeDisabled();
  await expect(active).toHaveAttribute("title", "No project is running anything right now.");
  await expect(filters.getByRole("tab", { name: /^All/ })).toBeEnabled();
  await search.fill("zzz");
  // The empty state is one icon, one sentence and one action, centred in the floor.
  const empty = page.locator(".cave-projects__empty");
  await expect(empty).toContainText("No projects match “zzz”.");
  const floor = await page.locator(".cave-projects__body").boundingBox();
  const box = await empty.boundingBox();
  expect(Math.abs((box!.x + box!.width / 2) - (floor!.x + floor!.width / 2))).toBeLessThan(4);
  expect(box!.y - floor!.y, "not stuck to the top of the floor").toBeGreaterThan(40);
  await empty.getByRole("button", { name: "Clear search" }).click();
  await expect(page.locator(".cave-projects__row:not(.cave-projects__row--head)")).toHaveCount(5);

  // "1 needs you" in the subtitle goes to that tab.
  await page.locator(".cave-projects__summary").getByRole("button", { name: "1 needs you" }).click();
  await expect(filters.getByRole("tab", { name: /^Needs you/ })).toHaveAttribute("aria-selected", "true");
  await expect.poll(() => rowNames(page)).toEqual(["Coven Cave"]);
  await filters.getByRole("tab", { name: /^All/ }).click();

  // Sorting by name flips on a second press and says so to assistive tech.
  const nameHeader = page.getByRole("columnheader", { name: /^Project/ });
  await nameHeader.getByRole("button").click();
  await expect(nameHeader).toHaveAttribute("aria-sort", "ascending");
  await expect.poll(() => rowNames(page)).toEqual(["Atlas", "Coven Cave", "Coven Docs", "Coven UI", "nova"]);
  await nameHeader.getByRole("button").click();
  await expect(nameHeader).toHaveAttribute("aria-sort", "descending");
  await expect.poll(async () => (await rowNames(page))[0]).toBe("nova");
});

test("rows and cards show only what has happened, with the folder's tail always in view", async ({ page }) => {
  const deepRoot = "/workspace/clients/acme/2026/apps/deep";
  await openProjectsPage(page, {
    projects: [...seedProjects(), { id: "repo-deep", name: "Deep", root: deepRoot, rootRealpath: deepRoot, createdAt: "2026-11-01T00:00:00.000Z", updatedAt: "2026-11-01T00:00:00.000Z" }],
  });
  await expect(page.locator(".cave-projects__row:not(.cave-projects__row--head)")).toHaveCount(6);
  await expect(page.getByRole("columnheader", { name: /Chats/ })).toHaveCount(0);
  await expect(page.locator(".cave-projects__spark, .cave-projects__footer")).toHaveCount(0);
  // No open tasks: no count and no empty bar. Open tasks keep both.
  await expect(projectRow(page, "Atlas").locator(".cave-projects__taskbar, .cave-projects__task-summary")).toHaveCount(0);
  await expect(projectRow(page, "Coven Cave").locator(".cave-projects__taskbar")).toHaveCount(1);
  // A deep folder keeps its own name in view; the full path is one hover away.
  const deep = projectRow(page, "Deep").locator(".cave-projects__root");
  await expect(deep).toHaveText("/…/apps/deep");
  await expect(deep).toHaveAttribute("title", deepRoot);

  await chooseView(page, "Grid");
  const atlas = page.locator(".cave-projects__card", { hasText: "Atlas" });
  await expect(atlas.locator(".cave-projects__heat")).toHaveCount(0);
  await expect(atlas).not.toContainText("0 open");
  await expect(atlas).not.toContainText("0 chats");
  await expect(page.locator(".cave-projects__card", { hasText: "Deep" }).locator(".cave-projects__root")).toHaveText("/…/apps/deep");
});

test("pinning floats a project to the top and survives a return visit", async ({ page }) => {
  await openProjectsPage(page);
  await projectRow(page, "Atlas").hover();
  await projectRow(page, "Atlas").getByRole("button", { name: "Pin Atlas" }).click();
  await expect.poll(async () => (await rowNames(page))[0]).toBe("Atlas");
  await expect(projectRow(page, "Atlas").getByRole("button", { name: "Unpin Atlas" })).toHaveAttribute("aria-pressed", "true");

  await page.goto("/?mode=projects");
  await expect(page.locator(".cave-projects")).toBeVisible({ timeout: 180_000 });
  await expect.poll(async () => (await rowNames(page))[0]).toBe("Atlas");

  // The card grid gives pinned projects their own section.
  await chooseView(page, "Grid");
  const pinned = page.locator(".cave-projects__section", { has: page.getByRole("button", { name: /^Pinned/ }) });
  await expect(pinned.locator(".cave-projects__card")).toHaveCount(1);
  await expect(pinned.locator(".cave-projects__card")).toContainText("Atlas");
});

test("the card grid groups by organization and remembers the view", async ({ page }) => {
  await openProjectsPage(page);
  await chooseView(page, "Grid");

  const openCoven = page.locator(".cave-projects__section", { has: page.getByRole("button", { name: /^OpenCoven/ }) });
  await expect(openCoven.locator(".cave-projects__card")).toHaveCount(3);
  await expect(page.locator(".cave-projects__heat").first()).toHaveAttribute("aria-label", /chat/);

  // Collapsing a section swaps its cards for a peek of the names.
  await openCoven.getByRole("button", { name: /^OpenCoven/ }).click();
  await expect(openCoven.getByRole("button", { name: /^OpenCoven/ })).toHaveAttribute("aria-expanded", "false");
  await expect(openCoven.locator(".cave-projects__card")).toHaveCount(0);
  await expect(openCoven.locator(".cave-projects__section-peek")).toContainText("Coven Cave");

  // A search opens every section again so no match hides.
  await page.getByRole("searchbox", { name: "Filter projects" }).fill("docs");
  await expect(page.locator(".cave-projects__card")).toHaveCount(1);
  await page.getByRole("searchbox", { name: "Filter projects" }).fill("");

  await page.goto("/?mode=projects");
  await expect(page.locator(".cave-projects")).toBeVisible({ timeout: 180_000 });
  await expect(page.locator(".cave-projects__cards").first()).toBeVisible();
  await expect(page.locator(".cave-projects__table")).toHaveCount(0);
});

test("Access is its own mode, survives a return visit and has a shortcut", async ({ page }) => {
  await openProjectsPage(page);
  await expect(viewMenu(page)).toContainText("Rows");
  await chooseView(page, "Access matrix");
  await expect(viewMenu(page)).toContainText("Access matrix");
  await expect(page.getByRole("heading", { level: 3, name: "Access matrix" })).toBeVisible();
  await expect(page.getByText("Which familiars can open each project.")).toBeVisible();

  // The stored view still opens the matrix.
  await page.goto("/?mode=projects");
  await expect(page.locator(".cave-projects")).toBeVisible({ timeout: 180_000 });
  await expect(page.getByRole("grid", { name: "Access matrix" })).toBeVisible();

  // Choosing a layout leaves Access; A toggles it back and forth.
  await chooseView(page, "Rows");
  await expect(page.getByRole("grid")).toHaveCount(0);
  await expect(page.locator(".cave-projects__table")).toBeVisible();
  await page.locator(".cave-projects__title").click();
  await page.keyboard.press("a");
  await expect(page.getByRole("grid", { name: "Access matrix" })).toBeVisible();
  await page.keyboard.press("a");
  await expect(page.getByRole("grid")).toHaveCount(0);
});

test("the access matrix reads first, then edits on intent and saves in one batch", async ({ page }) => {
  const store = await openProjectsPage(page);
  await chooseView(page, "Access matrix");
  const grid = page.getByRole("grid", { name: "Access matrix" });
  await expect(grid).toHaveAttribute("aria-readonly", "true");

  // View mode: quiet marks. Cody's Full comes from the Coders group, drawn dashed.
  const cody = matrixCell(page, "Cody", "Coven Cave");
  await expect(cody).toHaveAccessibleName("Cody on Coven Cave: Full via the Coders group");
  await expect(cody).toHaveAttribute("data-inherited", "true");
  await expect(cody.locator(".cave-projects__mark")).toHaveAttribute("data-level", "write");
  await expect(page.getByRole("columnheader", { name: /Nova/ })).toHaveAccessibleName(/2 Full, 1 Read/);

  // A press in view mode changes nothing.
  await matrixCell(page, "Echo", "Atlas").click();
  await expect(matrixCell(page, "Echo", "Atlas")).toHaveAttribute("data-state", "none");
  expect(grantRequests(store)).toHaveLength(0);

  // The legend and how-to live in a popover now.
  await page.getByRole("button", { name: "Legend" }).click();
  await expect(page.getByRole("dialog", { name: "Access legend" })).toContainText("Dashed: from a group");
  await page.keyboard.press("Escape");

  // Edit: clicks and Space cycle a draft; nothing is sent until Save.
  await page.getByRole("button", { name: "Edit access" }).click();
  await expect(grid).toHaveAttribute("aria-readonly", "false");
  const echo = matrixCell(page, "Echo", "Atlas");
  await echo.click();
  await expect(echo).toHaveAttribute("data-state", "read");
  await expect(echo).toHaveAttribute("data-changed", "true");
  await echo.click();
  await expect(echo).toHaveAttribute("data-state", "write");
  await page.keyboard.press("ArrowRight");
  await expect(matrixCell(page, "Cody", "Atlas")).toBeFocused();
  await page.keyboard.press(" ");
  await expect(matrixCell(page, "Cody", "Atlas")).toHaveAttribute("data-state", "read");
  await expect(page.locator(".cave-projects__matrix-pending")).toHaveText("2 changes");
  expect(grantRequests(store)).toHaveLength(0);

  await page.getByRole("button", { name: "Save" }).click();
  await expect.poll(() => store.grants.find((g) => g.familiarId === "echo" && g.projectId === "repo-atlas")?.access).toBe("write");
  await expect.poll(() => store.grants.find((g) => g.familiarId === "cody" && g.projectId === "repo-atlas")?.access).toBe("read");
  // One request per changed cell, each naming the level it was made over.
  expect(grantRequests(store).map((r) => (r.body as { expectedAccess?: unknown }).expectedAccess)).toEqual([null, null]);
  await expect(grid).toHaveAttribute("aria-readonly", "true");

  // Discard drops a draft without a request.
  await page.getByRole("button", { name: "Edit access" }).click();
  await matrixCell(page, "Echo", "Coven UI").click();
  await page.getByRole("button", { name: "Discard" }).click();
  await expect(matrixCell(page, "Echo", "Coven UI")).toHaveAttribute("data-state", "none");
  expect(grantRequests(store)).toHaveLength(2);

  // A project name opens that project on its Access tab.
  await page.locator(".cave-projects__matrix-open", { hasText: "Coven Docs" }).click();
  await expect(page.getByRole("heading", { level: 2, name: "Coven Docs" })).toBeVisible();
  await expect(page.getByRole("tab", { name: /^Access/ })).toHaveAttribute("aria-selected", "true");
});

test("Differs from default hides projects every familiar sees the same way", async ({ page }) => {
  await openProjectsPage(page);
  await chooseView(page, "Access matrix");
  await expect(page.locator(".cave-projects__matrix-open")).toHaveCount(5);
  await page.getByRole("button", { name: "Differs from default" }).click();
  await expect(page.getByRole("button", { name: "Differs from default" })).toHaveAttribute("aria-pressed", "true");
  // Atlas and Coven UI: no familiar reaches either.
  await expect(page.locator(".cave-projects__matrix-open")).toHaveText(["Coven Cave", "Coven Docs", "nova"]);
});

test("an edit over a grant that changed elsewhere is refused and the matrix catches up", async ({ page }) => {
  const store = await openProjectsPage(page);
  await chooseView(page, "Access matrix");
  await page.getByRole("button", { name: "Edit access" }).click();
  const target = matrixCell(page, "Echo", "Coven Docs");
  await expect(target).toHaveAttribute("data-state", "none");
  await target.click();

  // Another surface grants Echo Full while this page still shows no access.
  store.grants.push({ familiarId: "echo", projectId: "repo-docs", access: "write" });
  await page.getByRole("button", { name: "Save" }).click();

  // The server refuses the stale edit; the grant made elsewhere survives and the cell shows it.
  await expect(page.locator("[aria-live=assertive]").filter({ hasText: "Access changed somewhere else, so that change wasn’t saved." })).toHaveCount(1);
  await expect(target).toHaveAttribute("data-state", "write");
  expect(store.grants.filter((g) => g.familiarId === "echo" && g.projectId === "repo-docs")).toEqual([
    { familiarId: "echo", projectId: "repo-docs", access: "write" },
  ]);
});

test("a private-state project never takes Full from the matrix", async ({ page }) => {
  const store = await openProjectsPage(page, { privateStateProjectIds: ["ws-nova"], grants: [] });
  await chooseView(page, "Access matrix");
  await page.getByRole("button", { name: "Edit access" }).click();
  const target = matrixCell(page, "Echo", "nova");
  await target.click();
  await expect(target).toHaveAttribute("data-state", "read");
  // The next press removes the grant instead of asking for a level the folder can't take.
  await target.click();
  await expect(target).toHaveAttribute("data-state", "none");
  await expect(page.locator(".cave-projects__matrix-pending")).toHaveText("No changes yet");
  expect(store.requests.some((r) => (r.body as { access?: string }).access === "write")).toBe(false);
});

test("nine familiars fit at 1440 without a horizontal scroll", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "a width budget for the desktop layout");
  await page.setViewportSize({ width: 1440, height: 900 });
  await openProjectsPage(page, { familiars: NINE_FAMILIARS });
  await chooseView(page, "Access matrix");
  await expect(page.getByRole("columnheader")).toHaveCount(10);
  const overflow = await page.evaluate(() => {
    const scroller = document.querySelector(".cave-projects__matrix-scroll") as HTMLElement;
    return {
      page: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      matrix: scroller.scrollWidth - scroller.clientWidth,
    };
  });
  expect(overflow).toEqual({ page: 0, matrix: 0 });
});

test("a project page shows what waits on you and acts on it", async ({ page }) => {
  const store = await openProjectsPage(page);
  await openProject(page, "Coven Cave");

  await expect(page.getByRole("navigation", { name: "Breadcrumb" })).toContainText("Coven Cave");
  await expect(page.locator(".cave-projects__status--pill")).toHaveText("2 running");
  const waiting = page.getByRole("region", { name: "Tasks waiting on you" });
  await expect(waiting).toContainText("2 tasks are waiting on you");

  // Approve completes the task; Retry queues the failed one again.
  await waiting.getByRole("button", { name: /^Approve “Ship the access matrix”/ }).click();
  await expect.poll(() => store.cards.find((c) => c.id === "card-review-1")?.lifecycle).toBe("completed");
  await expect(waiting).toContainText("1 task is waiting on you");
  await waiting.getByRole("button", { name: /^Retry “Fix the flaky soak lane”/ }).click();
  await expect.poll(() => store.cards.find((c) => c.id === "card-failed-1")?.lifecycle).toBe("queued");
  await expect(waiting).toHaveCount(0);
  expect(store.requests.find((r) => r.path.endsWith("/card-failed-1/lifecycle"))?.body).toEqual({ to: "queued", retry: true });

  // Recent chats and who is here.
  await expect(page.locator(".cave-projects__chat-row").first()).toContainText("Rail refactor pairing");
  const here = page.locator(".cave-projects__here-row");
  await expect(here).toHaveCount(3);
  await expect(here.filter({ hasText: "Cody" })).toContainText("Full · group");

  // Back returns to the index.
  await page.getByRole("navigation", { name: "Breadcrumb" }).getByRole("button", { name: "Projects" }).click();
  await expect(page.getByRole("heading", { level: 2, name: "Projects" })).toBeVisible();
});

test("the Chats and Tasks tabs list the project's work and add a task", async ({ page }) => {
  const store = await openProjectsPage(page);
  await openProject(page, "Coven Cave");

  await page.getByRole("tab", { name: /^Chats/ }).click();
  // Four chats read as one list; day groups wait until a list is long (unit-tested in project-stats).
  const list = page.getByRole("region", { name: "Chats", exact: true });
  await expect(list.locator(".cave-projects__chat-row")).toHaveCount(4);
  await expect(list).toContainText("Soak lane triage");
  await expect(list).toContainText("Token drift sweep");
  // Each row shows its familiar's face, named for assistive tech, and a real state only when there is one.
  const live = list.locator(".cave-projects__chat-row", { hasText: "Rail refactor pairing" });
  await expect(live.getByRole("img", { name: "Nova" })).toBeVisible();
  await expect(live.locator(".cave-projects__status--chip")).toHaveText("Running");
  await expect(list.locator(".cave-projects__chat-row", { hasText: "Soak lane triage" }).locator(".cave-projects__status--chip")).toHaveCount(0);

  // New task jumps to the Tasks tab with the composer focused.
  await page.getByRole("button", { name: "New task", exact: true }).click();
  const title = page.getByRole("textbox", { name: "New task" });
  await expect(title).toBeFocused();
  await expect(page.getByRole("list", { name: "Open tasks" }).getByRole("listitem")).toHaveCount(4);

  // A title too short to act on is refused in words.
  await title.fill("Fix");
  await page.getByRole("button", { name: "Add task" }).click();
  await expect(page.locator(".ui-field__error")).toHaveText("A few more words, so a familiar knows what to do.");
  expect(store.requests.some((r) => r.path === "/api/board")).toBe(false);

  await title.fill("Document the access matrix");
  await page.getByRole("button", { name: "Add task" }).click();
  await expect(page.getByRole("list", { name: "Open tasks" })).toContainText("Document the access matrix");
  await expect(title).toHaveValue("");
  expect(store.requests.find((r) => r.path === "/api/board")?.body).toEqual({
    title: "Document the access matrix",
    projectId: "repo-cave",
    familiarId: null,
  });
});

test("the Access tab names each familiar's reach and sets them all at once", async ({ page }) => {
  const store = await openProjectsPage(page);
  await openProject(page, "Coven Docs");
  await page.getByRole("tab", { name: /^Access/ }).click();

  const row = (name: string) => page.locator(".cave-projects__access-row", { hasText: name });
  await expect(row("Nova").locator(".cave-projects__chip[data-on]")).toHaveText(["read files"]);
  await expect(row("Echo").getByRole("button")).toHaveText("No access");

  await page.getByRole("group", { name: "Set every familiar’s own grant" }).getByRole("button", { name: "Full" }).click();
  await expect(row("Echo").getByRole("button")).toHaveText("Full");
  await expect(row("Echo").locator(".cave-projects__chip[data-on]")).toHaveCount(4);
  await expect.poll(() => store.grants.filter((g) => g.projectId === "repo-docs" && g.access === "write").length).toBe(3);

  await page.getByRole("group", { name: "Set every familiar’s own grant" }).getByRole("button", { name: "None" }).click();
  await expect(page.getByText("No familiar can see this project yet.")).toBeVisible();
  await expect.poll(() => store.grants.some((g) => g.projectId === "repo-docs")).toBe(false);
});

test("Settings renames, confirms the folder and removes in two steps", async ({ page }) => {
  const store = await openProjectsPage(page);
  // Coven UI has no confirmed folder yet.
  await openProject(page, "Coven UI");
  await expect(page.getByRole("region", { name: "Folder not confirmed" })).toBeVisible();
  await expect(page.locator(".cave-projects__actions").getByRole("button", { name: "New chat" })).toBeDisabled();

  await page.getByRole("tab", { name: /^Settings/ }).click();
  await page.getByRole("button", { name: "Confirm folder" }).click();
  await expect(page.getByRole("region", { name: "Project folder" })).toContainText("Folder confirmed");

  const save = page.getByRole("button", { name: "Save changes" });
  await expect(save).toBeDisabled();
  await page.getByRole("textbox", { name: "Name" }).fill("Coven Interface");
  await save.click();
  await expect(page.getByRole("heading", { level: 2, name: "Coven Interface" })).toBeVisible();
  await expect.poll(() => store.projects.find((p) => p.id === "repo-ui")?.name).toBe("Coven Interface");

  // Removal asks twice, and Cancel backs out.
  await page.getByRole("button", { name: "Remove project" }).click();
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByRole("button", { name: "Remove project" })).toBeVisible();
  await page.getByRole("button", { name: "Remove project" }).click();
  await page.getByRole("button", { name: "Remove", exact: true }).click();

  await expect(page.getByRole("heading", { level: 2, name: "Projects" })).toBeVisible();
  await expect(page.locator(".cave-projects__summary")).toContainText("4 projects");
  expect(store.projects.some((p) => p.id === "repo-ui")).toBe(false);
});

test("the New project dialog infers, then asks, and validates politely", async ({ page }) => {
  const store = await openProjectsPage(page);
  // The folder's git remote, read on the server without running git (#6845).
  const remotes: Record<string, string | null> = { "/workspace/grimoire-app": "OpenCoven/grimoire" };
  await page.route("**/api/fs-browse?remote=1**", (route) => {
    const dir = new URL(route.request().url()).searchParams.get("dir") ?? "";
    return route.fulfill({ json: { ok: true, remote: remotes[dir] ?? null } });
  });
  await page.getByRole("button", { name: "New project" }).click();
  const dialog = page.getByRole("dialog", { name: "New project" });
  const folder = dialog.getByRole("textbox", { name: "Folder" });
  await expect(folder).toBeFocused();
  // A plain title, no breadcrumb.
  await expect(dialog.getByRole("heading", { name: "New project" })).toBeVisible();
  await expect(dialog.locator(".ui-modal-header-breadcrumb")).toHaveCount(0);

  // Add project waits for a valid folder, and nothing is sent until then.
  const add = dialog.getByRole("button", { name: "Add project" });
  await expect(add).toBeDisabled();
  // The folder comes first: the rest waits until there is one (issue 7164).
  await expect(dialog.getByRole("textbox", { name: "GitHub repository" })).toHaveCount(0);
  await expect(dialog.getByRole("textbox", { name: "Name" })).toHaveCount(0);
  await expect(dialog.getByRole("button", { name: "More options" })).toHaveCount(0);

  // Validation speaks once you leave the field, never mid-typing.
  await folder.fill("code/app");
  await expect(dialog.getByText(/^Use an absolute path/)).toHaveCount(0);
  await folder.press("Tab");
  await expect(dialog.getByText(/^Use an absolute path/)).toBeVisible();
  await folder.fill("/workspace/coven-cave/");
  await expect(dialog.getByText("Already registered as Coven Cave.")).toBeVisible();
  await expect(add).toBeDisabled();
  expect(store.requests).toHaveLength(0);

  // Choose folder… sits beside the field at its height; on a phone the field
  // keeps the full width and Choose folder sits under it (issue 7164).
  // Measure the settled dialog: its entrance scale can still be running here.
  await page.evaluate(() =>
    Promise.all(document.getAnimations().filter((a) => Number.isFinite(Number(a.effect?.getComputedTiming().endTime))).map((a) => a.finished.catch(() => undefined))),
  );
  const field = (await folder.boundingBox())!;
  const choose = (await dialog.getByRole("button", { name: "Choose folder…" }).boundingBox())!;
  if (isPhone(page)) {
    expect(choose.y).toBeGreaterThanOrEqual(field.y + field.height);
    expect(Math.abs(choose.width - field.width)).toBeLessThanOrEqual(1);
    expect(choose.height, "a full touch target").toBeGreaterThanOrEqual(44);
  } else {
    expect(Math.abs(field.height - choose.height)).toBeLessThanOrEqual(1);
    expect(Math.abs(field.y - choose.y)).toBeLessThanOrEqual(1);
  }

  // The name follows the folder until someone types their own, marked as detected.
  await folder.fill("/workspace/grimoire");
  await expect(dialog.getByRole("textbox", { name: "Name" })).toHaveValue("grimoire");
  await expect(dialog.getByText("Detected from the folder name.", { exact: false })).toBeVisible();
  await dialog.getByRole("textbox", { name: "Name" }).fill("Grimoire");
  await expect(dialog.getByText("Detected from the folder name.", { exact: false })).toHaveCount(0);

  // A folder with a GitHub origin brings the repository into view, filled in.
  await folder.fill("/workspace/grimoire-app");
  await expect(dialog.getByRole("textbox", { name: "Name" })).toHaveValue("Grimoire");
  const repo = dialog.getByRole("textbox", { name: "GitHub repository" });
  await expect(repo).toHaveValue("OpenCoven/grimoire");
  await expect(dialog.getByText("Detected from the folder’s git remote.")).toBeVisible();
  await expect(add).toBeEnabled();
  // The active familiar's access is offered once the roster has loaded, and starts at Full.
  await expect(dialog.getByText("Who can work here?")).toBeVisible();
  await expect(dialog.getByText("Nova can read and edit files here. You can add others later.")).toBeVisible();
  await dialog.getByRole("button", { name: "Add project" }).click();

  await expect(dialog).toHaveCount(0);
  // A new project opens on its own page (issue 7164).
  await expect(page.getByRole("heading", { level: 2, name: "Grimoire" })).toBeVisible();
  expect(store.requests.find((r) => r.path === "/api/projects")?.body).toMatchObject({
    name: "Grimoire",
    root: "/workspace/grimoire-app",
    repoUrl: "OpenCoven/grimoire",
  });
  await expect.poll(() => store.grants.find((g) => g.projectId.startsWith("repo-new"))).toMatchObject({
    familiarId: "nova",
    access: "write",
  });

  // Undo takes the registration back and returns to the list.
  await page.getByRole("status").filter({ hasText: "Added Grimoire." }).getByRole("button", { name: /Undo/ }).click();
  await expect(page.getByRole("heading", { level: 2, name: "Projects" })).toBeVisible();
  await expect(projectRow(page, "Coven Cave")).toBeVisible();
  await expect(projectRow(page, "Grimoire")).toHaveCount(0);
  expect(store.projects.some((p) => p.name === "Grimoire")).toBe(false);
});

test("Choose folder opens the folder window on top of New project, and Escape closes only that window", async ({ page }) => {
  await openProjectsPage(page);
  await page.route("**/api/fs-browse**", (route) => {
    const url = new URL(route.request().url());
    if (url.searchParams.has("remote")) return route.fulfill({ json: { ok: true, remote: null } });
    if (url.searchParams.has("places")) return route.fulfill({ json: { ok: true, home: "/home/cave", groups: [] } });
    const cwd = url.searchParams.get("dir") || "/home/cave";
    return route.fulfill({ json: {
      ok: true, home: "/home/cave", cwd, parent: "/home",
      entries: cwd === "/home/cave" ? [{ name: "grimoire", path: "/home/cave/grimoire" }] : [],
    } });
  });
  await page.getByRole("button", { name: "New project" }).click();
  const dialog = page.getByRole("dialog", { name: "New project" });
  const choose = dialog.getByRole("button", { name: "Choose folder…" });
  await choose.click();

  // Visible is not enough: the window was in view, but behind the dialog.
  const picker = page.getByRole("dialog", { name: "Choose a project folder" });
  await expect(picker).toBeVisible();
  const onTop = () => picker.evaluate((element) => {
    const box = element.getBoundingClientRect();
    return [[0.5, 0.5], [0.5, 0.1], [0.2, 0.5], [0.8, 0.9]].every(([x, y]) =>
      element.contains(document.elementFromPoint(box.left + box.width * x, box.top + box.height * y)));
  });
  await expect.poll(onTop).toBe(true);

  // Escape leaves the half-filled form alone and returns to the button.
  await page.keyboard.press("Escape");
  await expect(picker).toHaveCount(0);
  await expect(dialog).toBeVisible();
  await expect(choose).toBeFocused();

  // A real click reaches the folder, and the form takes it.
  await choose.click();
  await picker.getByRole("button", { name: /^grimoire/ }).first().click();
  await picker.getByRole("button", { name: "Select grimoire" }).click();
  await expect(picker).toHaveCount(0);
  await expect(dialog.getByRole("textbox", { name: "Folder" })).toHaveValue("/home/cave/grimoire");
  await expect(dialog.getByRole("textbox", { name: "Name" })).toHaveValue("grimoire");
  await expect(dialog.getByRole("button", { name: "Add project" })).toBeEnabled();
});

test("Undo after moving on to another project leaves you there", async ({ page }) => {
  await openProjectsPage(page);
  await page.getByRole("button", { name: "New project" }).click();
  const dialog = page.getByRole("dialog", { name: "New project" });
  await dialog.getByRole("textbox", { name: "Folder" }).fill("/workspace/grimoire");
  await dialog.getByRole("button", { name: "Add project" }).click();
  await expect(page.getByRole("heading", { level: 2, name: "grimoire" })).toBeVisible();
  const toList = () => page.getByRole("navigation", { name: "Breadcrumb" }).getByRole("button", { name: "Projects" }).click();
  await toList();
  await openProject(page, "Atlas");
  await page.getByRole("status").filter({ hasText: "Added grimoire." }).getByRole("button", { name: /Undo/ }).click();
  await expect(page.getByRole("heading", { level: 2, name: "Atlas" })).toBeVisible();
  await toList();
  await expect(projectRow(page, "Coven Cave")).toBeVisible();
  await expect(projectRow(page, "grimoire")).toHaveCount(0);
});

test("a project added with access lands ready to chat, never asking for access first", async ({ page }) => {
  await openProjectsPage(page);
  await page.getByRole("button", { name: "New project" }).click();
  const dialog = page.getByRole("dialog", { name: "New project" });
  await dialog.getByRole("textbox", { name: "Folder" }).fill("/workspace/grimoire");
  await expect(dialog.getByText("Who can work here?")).toBeVisible();
  // A slow re-read of the grants after the grant itself.
  await page.route("**/api/project-grants**", async (route) => {
    if (route.request().method() === "GET") await new Promise((resolve) => setTimeout(resolve, 1500));
    await route.fallback();
  });
  await dialog.getByRole("button", { name: "Add project" }).click();
  await expect(page.getByRole("heading", { level: 2, name: "grimoire" })).toBeVisible();
  const actions = page.locator(".cave-projects__actions");
  expect(await actions.getByRole("button", { name: "Choose who can work here" }).count(), "never asks on arrival").toBe(0);
  await expect(actions.getByRole("button", { name: "New chat" })).toBeEnabled();
});

test("a project opened before access has loaded never asks for access", async ({ page }) => {
  await openProjectsPage(page);
  await page.route("**/api/project-grants**", async (route) => {
    if (route.request().method() === "GET") await new Promise((resolve) => setTimeout(resolve, 2500));
    await route.fallback();
  });
  // A fresh visit, so the grants are read again (?mode= applies once per load).
  await page.goto("/?mode=projects");
  await expect(page.locator(".cave-projects")).toBeVisible({ timeout: 180_000 });
  await openProject(page, "Coven Cave");
  const actions = page.locator(".cave-projects__actions");
  expect(await actions.getByRole("button", { name: "Choose who can work here" }).count(), "not while loading").toBe(0);
  await expect(actions.getByRole("button", { name: "New chat" })).toBeEnabled({ timeout: 10_000 });
});

test("a grid card with nothing to count keeps its status at the right", async ({ page }) => {
  await openProjectsPage(page);
  await chooseView(page, "Grid");
  const statusInset = async (name: string) => {
    const card = page.locator(".cave-projects__card", { has: page.getByRole("button", { name, exact: true }) });
    const c = (await card.boundingBox())!;
    const s = (await card.locator(".cave-projects__card-foot .cave-projects__status").boundingBox())!;
    return c.x + c.width - (s.x + s.width);
  };
  expect(Math.abs((await statusInset("Atlas")) - (await statusInset("Coven Cave")))).toBeLessThanOrEqual(2);
});

for (const [caseLabel, reply, expected] of [
  ["a refused grant", { status: 503, json: { ok: false, error: "unavailable" } }, "Access wasn’t granted"],
  ["a private-state folder", { status: 409, json: { ok: false, code: "cave_private_state_write", error: "This folder holds Cave’s private state." } }, "access here is Read only"],
] as const) {
  test(`after ${caseLabel}, the confirmation wraps and keeps Undo in view`, async ({ page }) => {
    await openProjectsPage(page);
    // Refuse only the Full grant, so the private-state case's Read retry goes through.
    await page.route("**/api/project-grants**", (route) =>
      route.request().method() === "POST" && route.request().postDataJSON()?.access === "write" ? route.fulfill(reply) : route.fallback());
    await page.getByRole("button", { name: "New project" }).click();
    const dialog = page.getByRole("dialog", { name: "New project" });
    await dialog.getByRole("textbox", { name: "Folder" }).fill("/workspace/grimoire");
    // The grant is offered once the roster has loaded.
    await expect(dialog.getByText("Who can work here?")).toBeVisible();
    await dialog.getByRole("button", { name: "Add project" }).click();
    const toast = page.getByRole("status").filter({ hasText: "Added grimoire." });
    await expect(toast).toBeVisible();
    const undo = toast.getByRole("button", { name: /Undo/ });
    await expect(undo).toBeVisible();
    const t = (await toast.boundingBox())!;
    const u = (await undo.boundingBox())!;
    expect(u.x + u.width, "Undo inside the toast").toBeLessThanOrEqual(t.x + t.width);
    const label = toast.locator(".ui-undo-toast__label");
    expect(await label.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    await expect(label).toContainText(expected);
    // The whole toast stays on screen, and the countdown runs under the
    // message rather than squeezing beside it.
    const view = page.viewportSize()!;
    expect(t.y).toBeGreaterThanOrEqual(0);
    expect(t.y + t.height).toBeLessThanOrEqual(view.height);
    expect(t.x).toBeGreaterThanOrEqual(0);
    expect(t.x + t.width).toBeLessThanOrEqual(view.width);
    const l = (await label.boundingBox())!;
    const bar = (await toast.locator(".ui-undo-toast__progress").boundingBox())!;
    expect(bar.y).toBeGreaterThanOrEqual(l.y + l.height);
    expect(bar.x - t.x, "the countdown starts at the toast's left edge").toBeLessThanOrEqual(2);
    // On a phone it rests above the bottom tabs, not over them.
    const tabs = page.locator(".mobile-bottom-tabs");
    if (await tabs.isVisible()) expect(t.y + t.height).toBeLessThanOrEqual((await tabs.boundingBox())!.y);
  });
}

test("a typed name survives clearing the folder, and the access line follows the choice", async ({ page }) => {
  await openProjectsPage(page);
  await page.getByRole("button", { name: "New project" }).click();
  const dialog = page.getByRole("dialog", { name: "New project" });
  const folder = dialog.getByRole("textbox", { name: "Folder" });
  await folder.fill("/workspace/grimoire");
  await dialog.getByRole("textbox", { name: "Name" }).fill("Grimoire");
  await folder.fill("");
  await expect(dialog.getByRole("textbox", { name: "Name" })).toHaveValue("Grimoire");
  const access = dialog.getByRole("group", { name: "Nova’s access" });
  await access.getByRole("button", { name: "Nova’s access: Read" }).click();
  await expect(dialog.getByText("Nova can read files here but not change them. You can add others later.")).toBeVisible();
  await access.getByRole("button", { name: "Nova’s access: None" }).click();
  await expect(dialog.getByText("No one can work here yet. You can choose later.")).toBeVisible();
  await expect(dialog.getByText(/Read at most/)).toHaveCount(0);
});

test("More options reveals the repository field and moves focus into it", async ({ page }) => {
  await openProjectsPage(page);
  await page.route("**/api/fs-browse?remote=1**", (route) => route.fulfill({ json: { ok: true, remote: null } }));
  await page.getByRole("button", { name: "New project" }).click();
  const dialog = page.getByRole("dialog", { name: "New project" });
  await dialog.getByRole("textbox", { name: "Folder" }).fill("/workspace/no-remote");
  await dialog.getByRole("button", { name: "More options" }).click();
  const repo = dialog.getByRole("textbox", { name: "GitHub repository" });
  await expect(repo).toBeFocused();
  await expect(repo).toHaveValue("");
  await expect(dialog.getByText("Detected from the folder’s git remote.")).toHaveCount(0);
});

test("a failed load says so and recovers on Retry; an empty registry invites the first project", async ({ page }) => {
  await openProjectsPage(page, { failProjectLoads: 50 });
  await expect(page.getByText("Couldn’t load projects")).toBeVisible();
  await page.unroute("**/api/projects**");
  await page.route("**/api/projects**", (route) => route.fulfill({ json: { ok: true, projects: [] } }));
  await page.getByRole("button", { name: "Retry" }).click();
  await expect(page.getByText("No projects yet")).toBeVisible();
  // Nothing but the welcome until a project exists (issue 7164).
  const main = page.getByRole("main");
  await expect(main.getByRole("button", { name: "New project" })).toHaveCount(1);
  await expect(page.getByRole("searchbox", { name: "Filter projects" })).toHaveCount(0);
  await expect(viewMenu(page)).toHaveCount(0);
  await expect(page.getByRole("tablist", { name: "Filter projects by status" })).toHaveCount(0);
  await expect(page.getByText("A project is a folder your familiars can work in. Its chats and tasks gather here.")).toBeVisible();
  // The welcome rests in the middle of the floor, never against the header.
  const welcome = page.locator(".cave-projects__empty");
  const floor = (await page.locator(".cave-projects__body").boundingBox())!;
  const rest = (await welcome.boundingBox())!;
  expect(Math.abs((rest.x + rest.width / 2) - (floor.x + floor.width / 2))).toBeLessThan(4);
  expect(rest.y - floor.y, "not stuck to the header").toBeGreaterThan(40);
  // The title never sits on the header's line.
  const head = page.locator(".cave-projects__head");
  const title = (await page.locator(".cave-projects__title").boundingBox())!;
  const headBox = (await head.boundingBox())!;
  const ruled = await head.evaluate((el) => getComputedStyle(el).borderBottomWidth !== "0px");
  if (ruled) expect(headBox.y + headBox.height - (title.y + title.height), "room above the line").toBeGreaterThanOrEqual(12);
  await page.getByRole("main").getByRole("button", { name: "New project" }).last().click();
  await expect(page.getByRole("dialog")).toContainText("New project");
});

test("the empty page ignores / and A, and N still starts a project", async ({ page }) => {
  test.skip(isPhone(page), "hardware-keyboard shortcuts");
  await openProjectsPage(page, { projects: [], grants: [] });
  await expect(page.getByText("No projects yet")).toBeVisible();
  await page.locator(".cave-projects__title").click();
  await page.keyboard.press("/");
  await page.keyboard.press("a");
  await expect(page.getByText("No projects yet")).toBeVisible();
  await expect(page.getByRole("grid")).toHaveCount(0);
  await page.keyboard.press("n");
  await expect(page.getByRole("dialog", { name: "New project" })).toBeVisible();
});

test("filters hide when every project is in the same state", async ({ page }) => {
  // Atlas and Coven UI have no seed cards or sessions: both are quiet.
  await openProjectsPage(page, { projects: seedProjects().filter((p) => ["repo-atlas", "repo-ui"].includes(p.id)) });
  await expect(page.locator(".cave-projects__row:not(.cave-projects__row--head)")).toHaveCount(2);
  await expect(page.getByRole("tablist", { name: "Filter projects by status" })).toHaveCount(0);
  // Search and View keep their place at the right, as when the filters show.
  if (!isPhone(page)) {
    const view = (await viewMenu(page).boundingBox())!;
    const add = (await page.getByRole("main").getByRole("button", { name: "New project" }).boundingBox())!;
    expect(Math.abs((view.x + view.width) - (add.x + add.width))).toBeLessThanOrEqual(2);
  }
});

test("on a phone the search and View share one row", async ({ page }) => {
  test.skip(!isPhone(page), "phone layout");
  await openProjectsPage(page);
  const search = (await page.getByRole("searchbox", { name: "Filter projects" }).boundingBox())!;
  const view = (await viewMenu(page).boundingBox())!;
  expect(Math.abs((search.y + search.height / 2) - (view.y + view.height / 2))).toBeLessThanOrEqual(4);
  expect(view.height, "View is a full touch target").toBeGreaterThanOrEqual(44);
  expect(await page.locator(".cave-projects").evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
  // Its menu stays on screen, with every choice whole.
  await viewMenu(page).click();
  const menu = page.getByRole("menu", { name: "View options" });
  await expect(menu).toBeVisible();
  const width = page.viewportSize()!.width;
  // It settles a frame after it opens, once its content has laid out.
  const edges = () => menu.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const items = [...el.querySelectorAll('[role="menuitemradio"]')].map((item) => item.getBoundingClientRect().right);
    return { left: r.left, right: Math.max(r.right, ...items) };
  });
  await expect.poll(async () => (await edges()).right, { timeout: 2_000 }).toBeLessThanOrEqual(width);
  expect((await edges()).left).toBeGreaterThanOrEqual(0);
});

test("keyboard: slash filters, arrows move through rows, Enter opens, N starts a project", async ({ page }) => {
  test.skip(isPhone(page), "hardware-keyboard shortcuts");
  await openProjectsPage(page);
  await expect(page.locator(".cave-projects__row:not(.cave-projects__row--head)")).toHaveCount(5);

  await page.locator(".cave-projects__summary").click();
  await page.keyboard.press("/");
  await expect(page.getByRole("searchbox", { name: "Filter projects" })).toBeFocused();
  await page.keyboard.type("coven-");
  await expect(page.locator(".cave-projects__row:not(.cave-projects__row--head)")).toHaveCount(3);
  // Escape clears the query first; typing "n" in the field never opens the dialog.
  await page.keyboard.press("Escape");
  await expect(page.getByRole("searchbox", { name: "Filter projects" })).toHaveValue("");
  await expect(page.getByRole("dialog")).toHaveCount(0);

  await page.locator(".cave-projects__summary").click();
  await page.keyboard.press("ArrowDown");
  await expect(page.getByRole("button", { name: "Coven Cave", exact: true })).toBeFocused();
  await page.keyboard.press("j");
  await expect(page.getByRole("button", { name: "Coven Docs", exact: true })).toBeFocused();
  await page.keyboard.press("k");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { level: 2, name: "Coven Cave" })).toBeVisible();

  // The workspace's own Back returns from the project to the index.
  await page.getByRole("button", { name: "Go back" }).click();
  await expect(page.getByRole("heading", { level: 2, name: "Projects" })).toBeVisible();
  await page.locator(".cave-projects__summary").click();
  await page.keyboard.press("n");
  await expect(page.getByRole("dialog")).toContainText("New project");
});

test("the page never scrolls sideways, at any tab", async ({ page }) => {
  await openProjectsPage(page);
  const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  await expect(page.getByRole("button", { name: "Coven Cave", exact: true })).toBeVisible();
  expect(await overflow()).toBeLessThanOrEqual(1);

  await chooseView(page, "Grid");
  await expect(page.locator(".cave-projects__card").first()).toBeVisible();
  expect(await overflow()).toBeLessThanOrEqual(1);
  await chooseView(page, "Rows");

  await openProject(page, "Coven Cave");
  for (const tab of ["Overview", "Chats", "Tasks", "Access", "Settings"]) {
    await page.getByRole("tab", { name: new RegExp(`^${tab}`) }).click();
    await expect(page.getByRole("tabpanel")).toBeVisible();
    expect(await overflow(), `${tab} tab`).toBeLessThanOrEqual(1);
    // Nothing inside the panel is wider than the panel either.
    const inner = await page.getByRole("tabpanel").evaluate((panel) => panel.scrollWidth - panel.clientWidth);
    expect(inner, `${tab} panel`).toBeLessThanOrEqual(1);
  }
});

test("the overview strip shows only states with tasks and opens Tasks on one", async ({ page }) => {
  await openProjectsPage(page);
  await openProject(page, "Coven Cave");

  const strip = page.getByRole("group", { name: "Tasks by state" });
  await expect(strip.getByRole("button")).toHaveText([/^Queued1/, /^Running1/, /^Review1/, /^Failed1/, /^Completed1/]);
  await strip.getByRole("button", { name: /^Failed\s*1\s+task, show in Tasks$/ }).click();

  await expect(page.getByRole("tab", { name: /^Tasks/ })).toHaveAttribute("aria-selected", "true");
  const failed = page.getByRole("list", { name: "Failed tasks" });
  await expect(failed.getByRole("listitem")).toHaveCount(1);
  await expect(failed).toContainText("Fix the flaky soak lane");
  await expect(failed.locator(".cave-projects__status--chip")).toHaveText("Failed");
  await page.getByRole("button", { name: "Show all open tasks" }).click();
  await expect(page.getByRole("list", { name: "Open tasks" }).getByRole("listitem")).toHaveCount(4);
});

test("a project with no tasks says so in one line, and tabs hide zero counts", async ({ page }) => {
  await openProjectsPage(page);
  await openProject(page, "Atlas");

  await expect(page.getByRole("group", { name: "Tasks by state" })).toHaveCount(0);
  await expect(page.locator(".cave-projects__strip-idle")).toHaveText("No tasks yet. Start one");
  await expect(page.getByRole("tab", { name: /^Tasks/ }).locator(".cv-tab-count")).toHaveCount(0);
  await expect(page.getByRole("tab", { name: /^Chats/ }).locator(".cv-tab-count")).toHaveCount(0);

  await page.getByRole("button", { name: "Start one" }).click();
  await expect(page.getByRole("textbox", { name: "New task" })).toBeFocused();
});

test("the header keeps the folder and repository behind Details", async ({ page }) => {
  await openProjectsPage(page);
  await openProject(page, "Coven Cave");

  await expect(page.locator(".cave-projects__detail-head")).not.toContainText("/workspace/coven-cave");
  const details = page.getByRole("button", { name: /folder and repository details/ });
  await expect(details).toHaveAttribute("aria-expanded", "false");
  await details.click();
  const dialog = page.getByRole("dialog", { name: "Coven Cave details" });
  await expect(dialog).toContainText("/workspace/coven-cave");
  await expect(dialog.getByRole("link", { name: /OpenCoven\/coven-cave/ })).toHaveAttribute("href", "https://github.com/OpenCoven/coven-cave");
  await expect(dialog.getByRole("button", { name: "Copy path" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);

  // The pin is a quiet icon that states its own state.
  const pin = page.locator(".cave-projects__actions").getByRole("button", { name: /^(Pin|Unpin) Coven Cave$/ });
  const before = await pin.getAttribute("aria-pressed");
  await pin.click();
  await expect(pin).toHaveAttribute("aria-pressed", before === "true" ? "false" : "true");
});

test("activity reads each day by keyboard, and a chat archives from its row", async ({ page }) => {
  const store = await openProjectsPage(page);
  await openProject(page, "Coven Cave");

  const bars = page.getByRole("img", { name: /chats in the last 14 days/ });
  await bars.focus();
  const readout = page.locator(".cave-projects__days-readout");
  await expect(readout).toHaveText(/: 2 chats$/);
  await page.keyboard.press("ArrowLeft");
  await expect(readout).toHaveText(/: 1 chat$/);
  await expect(page.locator(".cave-projects__activity-line")).toHaveText(/^4 chats in 14 days, last active /);

  const row = page.locator(".cave-projects__chat-row", { hasText: "Soak lane triage" });
  await row.getByRole("button", { name: "Archive “Soak lane triage”" }).click();
  await expect(row).toHaveCount(0);
  await expect.poll(() => store.requests.find((r) => r.method === "PATCH")).toEqual({
    method: "PATCH",
    path: "/api/sessions/chat-yesterday",
    body: { archived: true },
  });
});

// Issue 7128: an empty project invites its first chat, and a blocked one offers the fix.
const firstChat = (page: Page) => page.getByRole("region", { name: "First chat" });

test("a project nobody can work in leads with Choose who can work here, once", async ({ page }) => {
  await openProjectsPage(page);
  await openProject(page, "Atlas");
  const actions = page.locator(".cave-projects__actions");
  await expect(actions.getByRole("button", { name: "Choose who can work here" })).toBeVisible();
  await expect(actions.getByRole("button", { name: "New chat" })).toHaveCount(0);
  await expect(actions.getByRole("button", { name: "New task", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Choose who can work here" })).toHaveCount(1);
  await expect(firstChat(page)).toContainText("Choose who can work here to start chatting.");
  await expect(page.getByText("Familiars here")).toHaveCount(0);
  // From the keyboard, focus lands on the Access tab rather than the page.
  await actions.getByRole("button", { name: "Choose who can work here" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("tab", { name: /^Access/ })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("tab", { name: /^Access/ })).toBeFocused();
  await page.getByRole("group", { name: "Set every familiar’s own grant" }).getByRole("button", { name: "Full" }).click();
  await page.getByRole("tab", { name: /^Overview/ }).click();
  await expect(actions.getByRole("button", { name: "New chat" })).toBeEnabled();
  await expect(actions.getByRole("button", { name: "New task", exact: true })).toBeVisible();
  await expect(actions.getByRole("button", { name: "Choose who can work here" })).toHaveCount(0);
});

test("a project with no chats names who will work there and starts with them", async ({ page }) => {
  await openProjectsPage(page, {
    grants: [{ familiarId: "echo", projectId: "repo-atlas", access: "read" }, { familiarId: "nova", projectId: "repo-atlas", access: "write" }],
  });
  await openProject(page, "Atlas");
  await expect(firstChat(page).getByRole("button", { name: /^Chat with / })).toHaveCount(2);

  await page.getByRole("tab", { name: /^Chats/ }).click();
  const card = firstChat(page);
  await expect(card).toContainText("Start the first chat");
  await expect(card).toContainText(/can read( and change)? this project’s files\./);
  await expect(card).toHaveCSS("border-top-width", "0px");
  const inner = await card.evaluate((el) => el.scrollWidth - el.clientWidth);
  expect(inner).toBeLessThanOrEqual(0);
  if (isPhone(page)) {
    // Measure once the panel's slide-in settles: mid-slide, a fractional
    // offset can read a 44px box as 43.99997.
    await page.getByRole("tabpanel").evaluate((el) => Promise.all(el.getAnimations().map((animation) => animation.finished.catch(() => undefined))));
    const box = (await card.getByRole("button", { name: / instead/ }).boundingBox())!;
    expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
  }
  // The familiar you press is the one the chat opens with.
  await card.getByRole("button", { name: "Chat with Echo instead, read only" }).click();
  await expect(page.getByRole("heading", { name: "Chat with Echo" })).toBeVisible({ timeout: 30_000 });
});

test("a project nobody can open sends you to Access, and an unconfirmed one confirms in place", async ({ page }) => {
  const store = await openProjectsPage(page);
  await openProject(page, "Atlas");
  await page.getByRole("tab", { name: /^Chats/ }).click();
  await expect(firstChat(page)).toContainText("Grant a familiar access first.");
  // The card's glyph is drawn at its full size, not at the text's.
  const glyph = (await firstChat(page).locator(".cave-first-chat__face svg").boundingBox())!;
  expect(Math.min(glyph.width, glyph.height)).toBeGreaterThanOrEqual(20);
  await firstChat(page).getByRole("button", { name: "Choose who can work here" }).click();
  await expect(page.getByRole("tab", { name: /^Access/ })).toHaveAttribute("aria-selected", "true");

  await page.getByRole("navigation", { name: "Breadcrumb" }).getByRole("button").click();
  await openProject(page, "Coven UI");
  // The Overview already has a banner for this, so its row only points to it.
  await expect(firstChat(page)).toContainText("Confirm the folder above to start chatting.");
  await expect(firstChat(page).getByRole("button")).toHaveCount(0);
  await page.getByRole("tab", { name: /^Chats/ }).click();
  const before = store.requests.length;
  await firstChat(page).getByRole("button", { name: "Confirm folder" }).click();
  await expect.poll(() => store.requests.length).toBeGreaterThan(before);
  await expect(firstChat(page).getByRole("button", { name: "Confirm folder" })).toHaveCount(0);
});
