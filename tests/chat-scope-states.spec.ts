import { expect, test, type Page } from "@playwright/test";
import { filterByFamiliar } from "./chat-context-fixture";
import { installCompletedFirstUse } from "./fixtures/first-use";
import { chatFilterAtAllChats, columnFamiliar } from "./fixtures/chat-filter";
import { setupChatScope } from "./fixtures/chat-scope";

// #5585: a project-scoped chat list tells loading apart from failure, and the
// open chat stays reachable when the familiar filter would hide it.

const rail = (page: Page) => page.locator('aside[aria-label="Chat threads"] .chat-sidebar');

test("All chats remains readable while the saved actor project is loading", async ({ page }) => {
  const { promise: released, resolve: release } = Promise.withResolvers<void>();
  await setupChatScope(page, { includeSage: true, project: "beta", scopedProjects: "hold", release: released });
  await expect(rail(page).locator(".cnav__thread-main").filter({ hasText: "Scope thread B" })).toBeVisible({ timeout: 30_000 });
  await expect(rail(page).getByText("Loading this project's chats…")).toHaveCount(0);
  // Familiars stay choosable while the project loads.
  await expect(columnFamiliar(page, "Sage")).toBeEnabled();
  release();
});

test("All chats remains readable when the saved actor project fetch fails", async ({ page }) => {
  await setupChatScope(page, { includeSage: true, project: "beta", scopedProjects: "fail" });
  await expect(rail(page).locator(".cnav__thread-main").filter({ hasText: "Scope thread B" })).toBeVisible({ timeout: 30_000 });
  await expect(rail(page).getByText("Project context is unavailable. Choose another project or retry.")).toHaveCount(0);
});

test("the open chat stays reachable when the familiar filter would hide it (#5585)", async ({ page }) => {
  await setupChatScope(page, { includeSage: true });
  await rail(page).locator(".cnav__thread-main").filter({ hasText: "Scope thread A" }).first().click();
  await expect(page.getByTestId("chat-main").getByText("scope-a opened")).toBeVisible({ timeout: 30_000 });

  await filterByFamiliar(page, "Sage");
  const outside = rail(page).getByRole("region", { name: "Open chat outside these filters" });
  await expect(outside.getByText("Outside these filters")).toBeVisible({ timeout: 30_000 });
  await expect(outside.locator(".cnav__thread-main").filter({ hasText: "Scope thread A" })).toBeVisible();
  await expect(rail(page).locator(".cnav__thread-main").filter({ hasText: "Scope thread B" })).toBeVisible();
});

// #7057: the open chat and the selected familiar stay in step.
const openSession = (page: Page, sessionId: string) => page.evaluate((id) => {
  window.dispatchEvent(new CustomEvent("cave:agents-open-session", { detail: { sessionId: id } }));
}, sessionId);
const openedChat = (page: Page, sessionId: string) => page.getByTestId("chat-main").getByText(`${sessionId} opened`);

test("opening another familiar's chat selects that familiar (#7057)", async ({ page }) => {
  await setupChatScope(page, { includeSage: true });
  await filterByFamiliar(page, "Cody");
  await expect(columnFamiliar(page, "Cody")).toHaveAttribute("aria-pressed", "true");

  await openSession(page, "scope-b");
  await expect(openedChat(page, "scope-b")).toBeVisible({ timeout: 30_000 });
  await expect(columnFamiliar(page, "Sage")).toHaveAttribute("aria-pressed", "true");
  await expect(columnFamiliar(page, "Cody")).toHaveAttribute("aria-pressed", "false");
  await expect(rail(page).getByText("Outside these filters")).toHaveCount(0);

  // And back again.
  await openSession(page, "scope-a");
  await expect(openedChat(page, "scope-a")).toBeVisible();
  await expect(columnFamiliar(page, "Cody")).toHaveAttribute("aria-pressed", "true");
  await expect(columnFamiliar(page, "Sage")).toHaveAttribute("aria-pressed", "false");
});

test("opening a chat adds its familiar to several selected ones (#7057)", async ({ page }) => {
  await setupChatScope(page, { includeSage: true, includeNova: true });
  await filterByFamiliar(page, "Cody");
  await columnFamiliar(page, "Nova").click({ modifiers: ["ControlOrMeta"] });
  await openSession(page, "scope-b");
  await expect(openedChat(page, "scope-b")).toBeVisible({ timeout: 30_000 });
  for (const name of ["Cody", "Nova", "Sage"]) {
    await expect(columnFamiliar(page, name)).toHaveAttribute("aria-pressed", "true");
  }
});

test("All familiars stays selected when a chat opens (#7057)", async ({ page }) => {
  await setupChatScope(page, { includeSage: true });
  await openSession(page, "scope-b");
  await expect(openedChat(page, "scope-b")).toBeVisible({ timeout: 30_000 });
  await expect(chatFilterAtAllChats(page)).toBeVisible();
});

test("reopening a chat from outside the filters selects its familiar (#7057)", async ({ page }) => {
  await setupChatScope(page, { includeSage: true });
  await openSession(page, "scope-a");
  await expect(openedChat(page, "scope-a")).toBeVisible({ timeout: 30_000 });
  // Filtering while a chat is open is deliberate: the chat stays where it is.
  await filterByFamiliar(page, "Sage");
  const outside = rail(page).getByRole("region", { name: "Open chat outside these filters" });
  await expect(outside).toBeVisible();
  await outside.locator(".cnav__thread-main").filter({ hasText: "Scope thread A" }).click();
  await expect(columnFamiliar(page, "Cody")).toHaveAttribute("aria-pressed", "true");
  await expect(outside).toHaveCount(0);
});

test("a chat link wins over the familiar saved from last time (#7057)", async ({ page }) => {
  // The saved selection loads after the familiars, the order that could undo the link.
  await setupChatScope(page, { includeSage: true, savedFamiliars: ["cody"], introductionDelayMs: 4_000, path: "/?mode=chat#chat-scope-b" });
  await expect(openedChat(page, "scope-b")).toBeVisible({ timeout: 30_000 });
  await expect(columnFamiliar(page, "Sage")).toHaveAttribute("aria-pressed", "true");
  await expect(columnFamiliar(page, "Cody")).toHaveAttribute("aria-pressed", "false");
});

test("a new chat's first reply keeps a filter changed while it was sending (#7057)", async ({ page }) => {
  await setupChatScope(page, { includeSage: true });
  await installCompletedFirstUse(page, {
    project: { id: "alpha", name: "Scope alpha", root: "/scope/alpha" },
    familiarIds: ["cody", "sage"], actingFamiliarId: "cody", permissionMode: "full",
  });
  await page.reload();
  await expect(page.locator(".chat-surface")).toBeVisible({ timeout: 30_000 });
  let releaseReply = () => {};
  const held = new Promise<void>((resolve) => { releaseReply = resolve; });
  let sent = false;
  const at = new Date().toISOString();
  await page.route("**/api/sessions/list**", (route) => route.fulfill({ json: { ok: true, sessions: sent ? [{
    id: "scope-new", project_root: "/scope/alpha", title: "Scope new thread", familiarId: "cody", status: "completed",
    origin: "chat", harness: "codex", exit_code: null, archived_at: null, created_at: at, updated_at: at,
    attention: { state: "none", since: null, reason: null },
  }] : [] } }));
  await page.route("**/api/chat/send", async (route) => {
    sent = true;
    await held;
    await route.fulfill({ contentType: "text/event-stream", body: [
      { kind: "session", sessionId: "scope-new" },
      { kind: "assistant_chunk", text: "First reply." },
      { kind: "done", sessionId: "scope-new", isError: false },
    ].map((event) => `data: ${JSON.stringify(event)}\n\n`).join("") });
  });
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("cave:agents-new-chat", {
    cancelable: true, detail: { familiarId: "cody", projectRoot: "/scope/alpha", initialPrompt: "Start here.", origin: "chat" },
  })));
  await expect.poll(() => sent, { timeout: 30_000 }).toBe(true);
  await columnFamiliar(page, "Sage").click({ modifiers: ["ControlOrMeta"] });
  if (await columnFamiliar(page, "Cody").getAttribute("aria-pressed") === "true") {
    await columnFamiliar(page, "Cody").click({ modifiers: ["ControlOrMeta"] });
  }
  await expect(columnFamiliar(page, "Cody")).toHaveAttribute("aria-pressed", "false");
  releaseReply();
  await expect(page.getByTestId("chat-main").getByText("First reply.")).toBeVisible();
  await page.waitForTimeout(500);
  await expect(columnFamiliar(page, "Sage")).toHaveAttribute("aria-pressed", "true");
  await expect(columnFamiliar(page, "Cody")).toHaveAttribute("aria-pressed", "false");
});
