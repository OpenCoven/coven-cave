import { test, expect } from "@playwright/test";
import { installCompletedFirstUse } from "./fixtures/first-use";

test("GitHub URL aliases render once and detach together", async ({ page }, info) => {
  const url = "https://github.com/openclaw/openclaw/issues/57142";
  const github = {
    id: "github:issue:openclaw/openclaw:57142", kind: "issue", repo: "openclaw/openclaw",
    number: 57142, title: "Repair startup", url, labels: ["bug"], source: "assigned",
  };
  let card = {
    id: "identity-card", title: "Repair attachment identity", notes: "", status: "backlog",
    lifecycle: "todo", priority: "medium", familiarId: null, sessionId: null, cwd: null,
    projectId: null, links: [url, `${url}#issuecomment-123`],
    github: [github, { ...github, url: `${url}#issuecomment-123` }],
    asana: [], labels: [], steps: [], dependencies: [], primaryBlockerId: null,
    nextStep: null, retryCount: 0, maxRetries: 3,
    createdAt: "2026-10-20T15:36:18.614Z", updatedAt: "2026-10-20T15:36:18.614Z",
  };
  let deleteRequests = 0;
  const patches: Record<string, unknown>[] = [];
  const duplicateWarnings: string[] = [];
  page.on("console", (message) => {
    if (message.text().includes("same key")) duplicateWarnings.push(message.text());
  });
  const familiar = { id: "sage", display_name: "Sage", status: "active", harness: "codex" };
  await installCompletedFirstUse(page, { project: { id: "board-project", name: "Board project", root: "/workspace/board" }, familiarIds: [familiar.id], actingFamiliarId: familiar.id });
  await page.route("**/api/familiars**", (route) => route.fulfill({ json: { ok: true, familiars: [familiar] } }));
  await page.route("**/api/sessions/list**", (route) => route.fulfill({ json: { ok: true, sessions: [] } }));
  await page.route("**/api/escalations**", (route) => route.fulfill({ json: { ok: true, count: 0 } }));
  await page.route("**/api/github/assigned**", (route) => route.fulfill({ json: { ok: true, configured: true, items: [] } }));
  await page.route("**/api/board", (route) => route.fulfill({ json: { ok: true, cards: [card] } }));
  await page.route("**/api/board/identity-card", async (route) => {
    if (route.request().method() === "PATCH") {
      const patch = route.request().postDataJSON();
      patches.push(patch);
      card = { ...card, ...patch };
    }
    if (route.request().method() === "DELETE") deleteRequests++;
    await route.fulfill({ json: { ok: true, card } });
  });
  await page.addInitScript(() => {
    localStorage.setItem("cave:onboarding:dismissed", "1");
    localStorage.setItem("cave:first-use:suppressed", "1");
    localStorage.setItem("cave:workspace:familiar-filter:v1", "[]");
  });
  await page.goto("/?mode=board", { waitUntil: "domcontentloaded" });
  const task = page.locator('[data-card-id="identity-card"]').filter({ visible: true }).first();
  await task.focus();
  await task.press("Enter");
  const drawer = page.getByRole("dialog", { name: "Card inspector" });
  await expect(page.locator(".board-github-attachment-open")).toHaveCount(1);
  await expect(page.locator(".board-github-attachment-open")).toContainText("Repair startup");
  expect(duplicateWarnings).toEqual([]);
  await page.screenshot({ path: info.outputPath("task-inspector.png"), animations: "disabled" });
  const references = drawer.getByRole("button", { name: /Links and files.*2 link/ });
  const linkDraft = drawer.getByRole("textbox", { name: "Link URL" });
  await expect(references).toHaveAttribute("aria-expanded", "true");
  await linkDraft.fill("https://example.com/draft");
  await linkDraft.press("Escape");
  await expect(references).toBeFocused();
  await expect(references).toHaveAttribute("aria-expanded", "false");
  await references.press("Enter");
  await expect(linkDraft).toHaveValue("https://example.com/draft");
  const start = drawer.getByLabel("Start date", { exact: true });
  await expect(start).toHaveAttribute("type", "date");
  await expect(start).toHaveAttribute("data-slot", "input");
  await start.fill("2026-12-04");
  await expect.poll(() => patches.some(patch => patch.startDate === "2026-12-04")).toBe(true);
  await start.fill("");
  await expect.poll(() => patches.some(patch => patch.startDate === null)).toBe(true);

  const label = drawer.getByRole("textbox", { name: "Add label" });
  const add = label.locator("..").getByRole("button", { name: "Add", exact: true });
  await expect(add).toBeDisabled();
  await label.fill("review");
  await expect(add).toBeEnabled();
  if (info.project.use.isMobile) {
    expect(await add.evaluate(el => el.getBoundingClientRect().height)).toBeGreaterThanOrEqual(44);
    expect(await label.evaluate(el => parseFloat(getComputedStyle(el).fontSize))).toBeGreaterThanOrEqual(16);
  }

  const debug = drawer.getByTitle("Show debug details");
  await debug.press("Enter");
  await expect(drawer.getByTitle("Hide debug details")).toHaveAttribute("aria-expanded", "true");
  await drawer.getByTitle("Hide debug details").press("Space");
  await expect(debug).toHaveAttribute("aria-expanded", "false");

  const remove = drawer.getByRole("button", { name: "Delete", exact: true });
  await remove.press("Enter");
  await expect(drawer.getByText("Delete this card?")).toBeVisible();
  await drawer.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(drawer.getByText("Delete this card?")).toHaveCount(0);
  expect(deleteRequests).toBe(0);
  await page.locator(".board-github-attachment-open").locator("..").getByRole("button", { name: "Detach", exact: true }).click();
  await expect(page.locator(".board-github-attachment-open")).toHaveCount(0);
  await expect.poll(() => card.links).toEqual([]);
  expect(card.github).toEqual([]);
  await drawer.press("Escape");
  await expect(drawer).toHaveCount(0);
  await expect(task).toBeFocused();
});

test("New task preserves editable fields when optional details collapse", async ({ page }, info) => {
  const familiar = { id: "board-familiar", display_name: "Board familiar", status: "active", harness: "codex" };
  await installCompletedFirstUse(page, {
    project: { id: "board-project", name: "Board project", root: "/workspace/board" },
    familiarIds: [familiar.id],
    actingFamiliarId: familiar.id,
  });
  await page.route("**/api/familiars**", route => route.fulfill({ json: { ok: true, familiars: [familiar] } }));
  await page.route("**/api/sessions/list**", route => route.fulfill({ json: { ok: true, sessions: [] } }));
  let writes = 0;
  await page.route("**/api/board", route => {
    if (route.request().method() !== "GET") writes++;
    return route.fulfill({ json: { ok: true, cards: [] } });
  });
  await page.addInitScript(() => {
    localStorage.setItem("cave:onboarding:dismissed", "1");
    localStorage.setItem("cave:first-use:suppressed", "1");
  });
  await Promise.all([
    page.waitForResponse(response => new URL(response.url()).pathname === "/api/board" && response.ok()),
    page.goto("/?mode=board", { waitUntil: "domcontentloaded" }),
  ]);
  const empty = page.getByText("Queue your first task", { exact: true });
  await expect(empty).toBeVisible();
  await empty.locator("..").getByRole("button", { name: "New task" }).click();
  const form = page.getByRole("dialog", { name: "New task" });
  const create = form.getByRole("button", { name: "Create task", exact: true });
  await expect(create).toBeDisabled();
  const properties = form.getByRole("group", { name: "Task properties" });
  for (const name of ["Status", "Priority", "Project", "Familiar"]) {
    await expect(properties.getByRole("button", { name: new RegExp("^" + name + ":") })).toBeVisible();
  }
  const more = form.getByRole("button", { name: /More options/ });
  await expect(more).toHaveAttribute("aria-expanded", "false");
  expect(await form.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  await form.screenshot({ path: info.outputPath("new-task-closed.png"), animations: "disabled" });
  await form.getByRole("textbox", { name: "Title" }).fill("Review the Board");
  await form.getByRole("textbox", { name: "Notes" }).fill("Verify shared controls");
  await expect(create).toBeEnabled();
  await more.press("Enter");
  const start = form.getByLabel("Start date", { exact: true });
  await start.fill("2026-12-04");
  await expect(start).toHaveValue("2026-12-04");
  await start.press("Tab");
  await more.click();
  await expect(start).toBeHidden();
  await expect(more).toContainText("1 of 5 set");
  await more.click();
  await expect(form.getByRole("textbox", { name: "Notes" })).toHaveValue("Verify shared controls");
  await expect(start).toHaveValue("2026-12-04");
  await page.screenshot({ path: info.outputPath("new-task.png"), animations: "disabled" });
  await form.getByRole("button", { name: "Cancel" }).click();
  await expect(form).toHaveCount(0);
  expect(writes).toBe(0);
});

test("Compact Board actions respect the selected project's access @canonical-labelled-action", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("cave:onboarding:dismissed", "1");
    localStorage.setItem("cave:first-use:suppressed", "1");
  });
  await page.setViewportSize({ width: 390, height: 844 });
  const project = { id: "board-project", name: "Board project", root: "/workspace/board" };
  const familiar = { id: "sage", display_name: "Sage", status: "active", harness: "codex" };
  const stamp = "2026-10-20T15:36:18.614Z";
  const session = {
    id: "board-session", title: "Review the project", familiarId: familiar.id, status: "completed",
    origin: "chat", harness: "codex", project_root: project.root, created_at: stamp, updated_at: stamp,
  };
  const linked = {
    id: "linked-card", title: "Review the project", status: "backlog", lifecycle: "todo",
    priority: "medium", familiarId: familiar.id, projectId: project.id, sessionId: session.id,
    cwd: project.root, notes: "", labels: [], links: [], github: [], steps: [], dependencies: [],
    createdAt: stamp, updatedAt: stamp,
  };
  const fresh = { ...linked, id: "fresh-card", title: "Start the review", sessionId: null as string | null };
  await installCompletedFirstUse(page, { project, familiarIds: [familiar.id], actingFamiliarId: familiar.id });
  await page.route("**/api/familiars**", route => route.fulfill({ json: { ok: true, familiars: [familiar] } }));
  await page.route("**/api/projects", route => route.fulfill({ json: { ok: true, projects: [project] } }));
  await page.route("**/api/sessions/list**", route => route.fulfill({ json: { ok: true, sessions: [session] } }));
  await page.route("**/api/board", route => route.fulfill({ json: { ok: true, cards: [linked, fresh] } }));
  const requests: string[] = [];
  let respond!: () => void;
  const held = new Promise<void>(resolve => { respond = resolve; });
  await page.route("**/api/board/*/chat", async route => {
    expect(route.request().method()).toBe("POST");
    expect(route.request().postDataJSON()).toMatchObject({ familiarId: familiar.id });
    const path = new URL(route.request().url()).pathname;
    requests.push(path);
    if (path.endsWith("/linked-card/chat")) {
      await held;
      return route.fulfill({ status: 403, json: { ok: false, error: "Project access was declined." } });
    }
    fresh.sessionId = session.id;
    return route.fulfill({ json: { ok: true, sessionId: session.id, familiarId: familiar.id, card: fresh } });
  });
  await page.goto("/?mode=board");
  const open = page.getByRole("button", { name: "Open linked session for Review the project", exact: true });
  const start = page.getByRole("button", { name: "Start work for Start the review", exact: true });
  await expect(open).toHaveText("Open");
  await expect(start).toHaveText("Start");
  await expect(open).toHaveAttribute("data-slot", "button");
  await expect(start).toHaveAttribute("data-slot", "button");
  await open.press("Enter");
  try {
    await expect(open).toBeDisabled();
    await expect(open).toHaveText("Opening…");
  } finally {
    respond();
  }
  await expect(page.getByText("Project access was declined.", { exact: true })).toBeVisible();
  await expect(open).toBeEnabled();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await start.click();
  const cockpit = page.locator(".task-work-cockpit");
  await expect(cockpit).toHaveAttribute("data-task-id", fresh.id);
  await expect(cockpit).toHaveAttribute("data-session-id", session.id);
  expect(requests).toEqual(["/api/board/linked-card/chat", "/api/board/fresh-card/chat"]);
});
