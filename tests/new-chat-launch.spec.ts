import { expect, test, type Page } from "@playwright/test";
import { installCompletedFirstUse } from "./fixtures/first-use";

// #7065: New Chat opens at once when setup is already known to be complete, is
// never failed by a background check, and answers ⌘N wherever the hint shows.
const project = { id: "p1", name: "Coven Cave", root: "/tmp/coven-cave" };
const ISO = "2026-10-20T00:00:00.000Z";
test.use({ contextOptions: { reducedMotion: "reduce" }, serviceWorkers: "block" });

async function boot(page: Page, mode = "chat") {
  await page.addInitScript(() => {
    localStorage.setItem("cave:active-familiar", "nova");
    localStorage.setItem("cave:familiar:nova:last-surface", "chat");
    localStorage.setItem("cave:onboarding:dismissed", "1");
  });
  await page.route("**/api/familiars**", (route) => route.fulfill({ json: {
    ok: true, familiars: [{ id: "nova", display_name: "Nova", role: "Orchestrator", status: "active", harness: "claude", icon: "ph:sparkle-fill" }],
  } }));
  await page.route("**/api/sessions/list**", (route) => route.fulfill({ json: {
    ok: true, sessions: [{ id: "open-chat", title: "Open chat", status: "idle", project_root: project.root, harness: "claude", familiarId: "nova", model: "test", runtime: `local:${project.root}`, exit_code: null, archived_at: null, created_at: ISO, updated_at: ISO }],
  } }));
  let holdProjects: Promise<void> | null = null;
  await page.route("**/api/projects**", async (route) => {
    await holdProjects;
    await route.fulfill({ json: { ok: true, projects: [{ ...project, access: "write" }] } });
  });
  await page.route("**/api/chat/conversation/**", (route) => route.fulfill({ json: {
    ok: true, conversation: { activeLeafId: "a1", turns: [{ id: "a1", parentId: null, role: "assistant", text: "The chat that was open.", createdAt: ISO }] },
  } }));
  const sends: Array<Record<string, unknown>> = [];
  await page.route("**/api/chat/send", (route) => {
    sends.push(route.request().postDataJSON() as Record<string, unknown>);
    return route.fulfill({ contentType: "text/event-stream", body: `data: ${JSON.stringify({ kind: "assistant_chunk", text: "Done." })}\n\ndata: ${JSON.stringify({ kind: "done", isError: false })}\n\n` });
  });
  const { payload } = await installCompletedFirstUse(page, {
    project, familiarIds: ["nova"], actingFamiliarId: "nova", harness: "claude", permissionMode: "full", seedWorkspaceScope: true,
  });
  await page.goto(mode === "chat" ? "/?mode=chat#chat-open-chat" : `/?mode=${mode}`, { waitUntil: "domcontentloaded" });
  if (mode === "chat") await expect(page.getByText("The chat that was open.", { exact: true })).toBeVisible({ timeout: 45_000 });
  return { sends, payload, holdProjects: (gate: Promise<void>) => { holdProjects = gate; } };
}

/** The button a person presses: the sidebar's on a desktop; on a phone, the
 *  one in the navigation drawer, which opens first. */
async function pressNewChat(page: Page) {
  if (page.viewportSize()!.width < 1024) await page.getByRole("button", { name: /^Open navigation/ }).click();
  await page.getByRole("button", { name: /^New chat/ }).locator("visible=true").first().click();
}
const blankComposer = (page: Page) => page.locator('.cave-chat-linear[data-new-chat="true"] .cave-composer-input');
const problem = (page: Page) => page.getByRole("region", { name: "Chat waiting to start" });
const requestChat = (page: Page, detail: Record<string, unknown>) =>
  page.evaluate((detail) => window.dispatchEvent(new CustomEvent("cave:agents-new-chat", { detail })), detail);

test("New Chat opens while the setup check is still unanswered", async ({ page }) => {
  const { sends } = await boot(page);
  await page.route("**/api/onboarding/journey", () => { /* never answers */ });
  await pressNewChat(page);
  await expect(blankComposer(page)).toBeVisible({ timeout: 2_000 });
  await expect(page.getByText("The chat that was open.", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Opening a new chat" })).toHaveCount(0);
  expect(sends).toEqual([]);
});

test("a failing setup check doesn't fail a blank New Chat or open the guide", async ({ page }) => {
  await boot(page);
  await page.route("**/api/onboarding/journey", (route) => route.fulfill({ status: 503, json: { ok: false, error: "Unavailable" } }));
  await pressNewChat(page);
  await expect(blankComposer(page)).toBeVisible();
  await expect(problem(page)).toHaveCount(0);
  await expect(page.getByRole("dialog", { name: "Get started with Cave" })).toHaveCount(0);
});

test("returning to the window while a brief is checked sends it once, with no error", async ({ page }) => {
  const { sends, payload } = await boot(page);
  const held: Array<() => void> = [];
  await page.route("**/api/onboarding/journey", async (route) => {
    await new Promise<void>((resolve) => held.push(resolve));
    await route.fulfill({ json: { ok: true, ...payload } });
  });
  await page.evaluate((projectRoot) => window.dispatchEvent(new CustomEvent("cave:agents-new-chat", { detail: { familiarId: "nova", projectRoot, initialPrompt: "Check the build" } })), project.root);
  await expect.poll(() => held.length).toBe(1);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect.poll(() => held.length).toBe(2);
  await expect(async () => { for (const release of held) release(); expect(sends).toHaveLength(1); }).toPass({ timeout: 15_000 });
  await expect(problem(page)).toHaveCount(0);
  expect(sends[0]).toMatchObject({ prompt: "Check the build", familiarId: "nova" });
  await expect(page.getByText("Done.", { exact: true })).toBeVisible();
  expect(sends).toHaveLength(1);
});

test("pressing New Chat twice leaves one blank chat and keeps what was typed", async ({ page }) => {
  const { sends } = await boot(page);
  await pressNewChat(page);
  await pressNewChat(page);
  await expect(blankComposer(page)).toHaveCount(1);
  await blankComposer(page).fill("Half a thought");
  await page.waitForTimeout(700);
  await expect(blankComposer(page)).toHaveValue("Half a thought");
  await expect(problem(page)).toHaveCount(0);
  expect(sends).toEqual([]);
});

test("a launch that has to wait says so, and Cancel keeps the current chat", async ({ page }) => {
  const { holdProjects } = await boot(page);
  let release!: () => void;
  holdProjects(new Promise<void>((resolve) => { release = resolve; }));
  await page.evaluate((projectRoot) => window.dispatchEvent(new CustomEvent("cave:agents-new-chat", { detail: { familiarId: "nova", projectRoot } })), project.root);
  const waiting = page.getByRole("region", { name: "Opening a new chat" });
  await expect(waiting).toContainText("Opening your new chat…");
  await waiting.getByRole("button", { name: "Cancel" }).click();
  await expect(waiting).toHaveCount(0);
  release();
  await page.waitForTimeout(700);
  await expect(page.getByText("The chat that was open.", { exact: true })).toBeVisible();
  await expect(blankComposer(page)).toHaveCount(0);
  expect(await page.evaluate(() => sessionStorage.getItem("cave:pending-agents-new-chat"))).toBeNull();
});

test("⌘N starts a chat from another page, but not from behind a dialog", async ({ page }) => {
  test.skip(page.viewportSize()!.width < 1024, "the hint and its shortcut are desktop controls");
  await boot(page, "board");
  await expect(page.getByRole("button", { name: /^New chat/ }).first()).toBeVisible({ timeout: 45_000 });
  await page.evaluate(() => {
    const dialog = document.createElement("div");
    dialog.id = "probe-dialog";
    dialog.setAttribute("role", "dialog");
    dialog.setAttribute("aria-modal", "true");
    dialog.textContent = "Open";
    document.body.append(dialog);
  });
  await page.keyboard.press("ControlOrMeta+n");
  await page.waitForTimeout(400);
  await expect(blankComposer(page)).toHaveCount(0);
  await page.evaluate(() => document.getElementById("probe-dialog")!.remove());
  await page.keyboard.press("ControlOrMeta+n");
  await expect(blankComposer(page)).toBeVisible();
});

// #7078: the notice for a chat that could not start yet speaks plainly, asks
// rather than warns when it only needs a familiar, and names what it holds.
test("closing the familiar chooser on a bare new chat closes it, with no warning", async ({ page }) => {
  const { sends } = await boot(page);
  await requestChat(page, { familiarId: "ghost" });
  const chooser = page.getByRole("dialog", { name: "Choose a familiar" });
  await expect(chooser).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(chooser).toHaveCount(0);
  await page.waitForTimeout(500);
  await expect(problem(page)).toHaveCount(0);
  await expect(page.getByText("The chat that was open.", { exact: true })).toBeVisible();
  expect(await page.evaluate(() => sessionStorage.getItem("cave:pending-agents-new-chat"))).toBeNull();
  expect(sends).toEqual([]);
});

test("a message waiting for its familiar asks who should take it, and Choose familiar answers", async ({ page }) => {
  // Nova's saved project lets the chat send as soon as she is chosen.
  await page.addInitScript(() => localStorage.setItem("cave:chat:new-session-defaults:v1:nova", JSON.stringify({ projectId: "p1" })));
  const { sends } = await boot(page);
  await requestChat(page, { familiarId: "ghost", initialPrompt: "Summarise the release notes" });
  const chooser = page.getByRole("dialog", { name: "Choose a familiar" });
  await expect(chooser).toBeVisible();
  await page.keyboard.press("Escape");
  const notice = problem(page);
  await expect(notice).toContainText("Who should take this chat?");
  await expect(notice).toContainText("Choose a familiar and the chat starts with your message.");
  await expect(notice).toContainText("Summarise the release notes");
  await expect(notice).toHaveAttribute("data-tone", "info");
  await expect(notice).not.toContainText(/acting|pending|context|brief/i);
  const facts = notice.getByRole("list", { name: "This chat" });
  await expect(facts).toContainText("ghost");
  expect(sends).toEqual([]);
  await notice.getByRole("button", { name: "Choose familiar", exact: true }).click();
  await expect(chooser).toBeVisible();
  await chooser.getByRole("button", { name: "Nova", exact: true }).click();
  await expect(problem(page)).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Chat with Nova", exact: true })).toBeVisible();
  await expect.poll(() => sends.length).toBe(1);
  expect(sends[0]).toMatchObject({ familiarId: "nova", prompt: "Summarise the release notes" });
});

test("a chat whose project is gone names it and offers the saved defaults by name", async ({ page }) => {
  const { sends } = await boot(page);
  await requestChat(page, { familiarId: "nova", projectRoot: "/tmp/retired-project", initialPrompt: "Tidy the docs" });
  const notice = problem(page);
  await expect(notice).toContainText("That project is no longer available");
  await expect(notice).toHaveAttribute("data-tone", "warning");
  const facts = notice.getByRole("list", { name: "This chat" });
  await expect(facts).toContainText("Nova");
  await expect(facts.getByText("retired-project", { exact: true })).toBeVisible();
  await expect(facts.locator('[title="/tmp/retired-project"]')).toHaveCount(1);
  await expect(notice.getByRole("button", { name: "Try again", exact: true })).toBeVisible();
  await expect(notice.getByRole("button", { name: "Edit defaults", exact: true })).toBeVisible();
  await expect(notice).not.toContainText(/acting|pending|context|brief/i);
  await notice.getByRole("button", { name: "Use Nova in Coven Cave", exact: true }).click();
  await expect.poll(() => sends.length).toBe(1);
  expect(sends[0]).toMatchObject({ familiarId: "nova", projectRoot: project.root, prompt: "Tidy the docs" });
  await expect(problem(page)).toHaveCount(0);
});
