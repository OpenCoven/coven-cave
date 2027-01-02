import { expect, test, type Page } from "@playwright/test";
import { installCompletedFirstUse } from "./fixtures/first-use";
import { chooseFamiliar, columnFamiliar, familiarColumnShown } from "./fixtures/chat-filter";

// Choosing a familiar opens it in the same moment, with or without chats, and
// whatever the server is doing (#7309). Frames are recorded in the page, so a
// one-frame flash of the chat list fails too.
// Fully routed session, so service workers must not answer for the routes.
test.use({ serviceWorkers: "block" });

const ISO = "2026-12-29T10:00:00.000Z";
const ROOT = "/tmp/coven-cave";
const chat = (id: string, familiarId: string, title: string) => ({
  id, title, familiarId, status: "idle", project_root: ROOT, harness: "claude", exit_code: null, archived_at: null,
  attention: { state: "none", since: null, reason: null }, created_at: ISO, updated_at: ISO,
});
const task = (id: string, familiarId: string) => ({
  id, title: `Task ${id}`, familiarId, status: "todo", priority: "medium", lifecycle: "queued", updatedAt: ISO, createdAt: ISO, labels: [],
});
const FAMILIARS = [["nova", "Nova"], ["sage", "Sage"], ["echo", "Echo"]] as const;

/** Nova and Echo have chats; Sage has none. `server` can be slowed or broken
 *  once the page is up. */
async function openChat(page: Page, options: { holdSessions?: Promise<void>; active?: string } = {}) {
  const server = { delay: 0, roster: "ok" as "ok" | "fail", inboxReads: 0 };
  const answer = (glob: string, reply: () => { status?: number; json: unknown }, hold?: Promise<void>) =>
    page.route(glob, async (route) => {
      await hold;
      if (server.delay) await new Promise((resolve) => setTimeout(resolve, server.delay));
      await route.fulfill(reply());
    });
  await page.addInitScript((active) => {
    localStorage.setItem("cave:active-familiar", active);
    localStorage.setItem("cave:onboarding:dismissed", "1");
    localStorage.setItem("cave:shell:min-applied:cave.shell.widths.v3", "1");
    localStorage.setItem("cave:shell:min-applied:cave.shell.widths.v3.two-pane", "1");
  }, options.active ?? "nova");
  await answer("**/api/familiars", () => server.roster === "ok"
    ? { json: { ok: true, familiars: FAMILIARS.map(([id, display_name]) => ({ id, display_name, role: "Helper", status: "active", icon: "ph:sparkle-fill" })) } }
    : { status: 503, json: { ok: false, error: "daemon offline", familiars: [] } });
  await answer("**/api/sessions/list**", () => ({ json: { ok: true, sessions: [chat("n1", "nova", "Nova chat"), chat("e1", "echo", "Echo chat")] } }), options.holdSessions);
  await answer("**/api/board", () => ({ json: { ok: true, cards: [task("one", "sage"), task("two", "nova")] } }));
  await answer("**/api/inbox", () => { server.inboxReads += 1; return { json: { ok: true, items: [], canWrite: true } }; });
  await page.route("**/api/inbox/stream", (route) => route.fulfill({
    contentType: "text/event-stream",
    body: `retry: 600000\ndata: ${JSON.stringify({ type: "snapshot", items: [], canWrite: true })}\n\n`,
  }));
  await installCompletedFirstUse(page, {
    project: { id: "cave", name: "Cave", root: ROOT }, familiarIds: FAMILIARS.map(([id]) => id), actingFamiliarId: "nova", harness: "claude",
  });
  await page.goto("/?mode=chat", { waitUntil: "domcontentloaded" });
  await expect(page.getByTestId("chat-main")).toBeVisible({ timeout: 60_000 });
  return server;
}

const box = (page: Page, name: string) => page.getByTestId("chat-main").getByPlaceholder(`Message ${name}`).first();

/** Record every frame from the click on: which message box is up, and whether
 *  the chat list took the page. */
async function choose(page: Page, name: string) {
  await page.evaluate(() => {
    const w = window as unknown as { frames: { at: number; box: string | null; list: boolean }[] };
    w.frames = [];
    const shown = (el: Element) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
    document.addEventListener("click", () => {
      const from = performance.now();
      const frame = () => {
        const main = document.querySelector('[data-testid="chat-main"]')!;
        const field = [...main.querySelectorAll("textarea")].find(shown);
        w.frames.push({ at: performance.now() - from, box: field?.placeholder ?? null, list: [...main.querySelectorAll(".chat-list-scroll")].some(shown) });
        if (performance.now() - from < 1_000) requestAnimationFrame(frame);
      };
      requestAnimationFrame(frame);
    }, { capture: true, once: true });
  });
  await columnFamiliar(page, name).click();
  await expect(box(page, name)).toBeVisible();
  await page.waitForFunction(() => ((window as unknown as { frames: { at: number }[] }).frames.at(-1)?.at ?? 0) > 990);
  return page.evaluate(() => (window as unknown as { frames: { at: number; box: string | null; list: boolean }[] }).frames);
}

async function expectInstant(page: Page, name: string) {
  const frames = await choose(page, name);
  expect(frames.filter((frame) => frame.list), "the chat list never takes the page").toEqual([]);
  expect(frames.filter((frame) => !frame.box), "there is a message box in every frame").toEqual([]);
  // Judged by frames, not milliseconds, so a busy machine can't fail it.
  expect(frames.findIndex((frame) => frame.box?.startsWith(`Message ${name}`))).toBeLessThanOrEqual(5);
}

const refreshRoster = (page: Page) => page.evaluate(() => { window.dispatchEvent(new Event("cave:familiars-refresh")); });

test.describe("choosing a familiar", () => {
  test.beforeEach(({ page }) => { test.skip(!familiarColumnShown(page), "narrow windows choose from a menu"); });

  test("opens one with no chats, then one with chats, while the server is slow", async ({ page }) => {
    const server = await openChat(page);
    await expect(box(page, "Nova")).toBeVisible();
    server.delay = 3_000;
    await expectInstant(page, "Sage");
    await expectInstant(page, "Echo");
  });

  test("does not wait for a familiar list that is refreshing", async ({ page }) => {
    const server = await openChat(page);
    await expect(box(page, "Nova")).toBeVisible();
    server.delay = 3_000;
    await refreshRoster(page);
    await expectInstant(page, "Sage");
  });

  test("still opens when refreshing the familiar list failed", async ({ page }) => {
    const server = await openChat(page);
    await expect(box(page, "Nova")).toBeVisible();
    server.roster = "fail";
    const failed = page.waitForResponse((response) => response.url().endsWith("/api/familiars") && response.status() === 503);
    await refreshRoster(page);
    await failed;
    await expectInstant(page, "Sage");
  });

  test("lands on the last familiar chosen when several are clicked in a row", async ({ page }) => {
    const server = await openChat(page);
    await expect(box(page, "Nova")).toBeVisible();
    server.delay = 1_500;
    for (const name of ["Sage", "Echo", "Nova", "Sage", "Echo"]) await columnFamiliar(page, name).click({ noWaitAfter: true });
    await expect(box(page, "Echo")).toBeVisible();
    // Every slow answer has landed by now, and none of them moves the page.
    await page.waitForTimeout(2_500);
    await expect(box(page, "Echo")).toBeVisible();
    await expect(page.locator(".chat-list-scroll").filter({ visible: true })).toHaveCount(0);
  });

  test("shows a familiar's tasks at once the second time, without moving the page", async ({ page }) => {
    const server = await openChat(page);
    await columnFamiliar(page, "Sage").click();
    const sageTask = page.getByTestId("chat-main").getByText("Task one");
    await expect(sageTask).toBeVisible();
    await columnFamiliar(page, "Echo").click();
    await expect(box(page, "Echo")).toBeVisible();
    server.delay = 3_000;
    const inboxReads = server.inboxReads;
    await columnFamiliar(page, "Sage").click();
    await expect(sageTask).toBeVisible({ timeout: 1_000 });
    const top = (await box(page, "Sage").boundingBox())!.y;
    await page.waitForResponse("**/api/board");
    expect((await box(page, "Sage").boundingBox())!.y).toBeCloseTo(top, 0);
    expect(server.inboxReads, "the inbox the workspace keeps is reused").toBe(inboxReads);
  });
});

test("a familiar with no chats says so, and never while chats are loading", async ({ page }) => {
  const { promise, resolve } = Promise.withResolvers<void>();
  await openChat(page, { holdSessions: promise, active: "sage" });
  test.skip(!familiarColumnShown(page), "narrow windows keep the list in a sheet");
  await columnFamiliar(page, "Sage").click();
  const rail = page.locator('aside[aria-label="Chat threads"]');
  await expect(rail.getByText("Loading chats…")).toBeVisible();
  await expect(rail.getByText(/^No chats/)).toHaveCount(0);
  resolve();
  await expect(rail.getByText("No chats with Sage. Choose All familiars to see the rest.")).toBeVisible();
});

test("a narrow window opens a familiar with no chats while everything is slow", async ({ page }) => {
  const server = await openChat(page);
  test.skip(familiarColumnShown(page), "wide windows choose from the column");
  server.delay = 5_000;
  await refreshRoster(page);
  await chooseFamiliar(page, "Sage");
  // Well inside the five seconds the refresh takes.
  await expect(box(page, "Sage")).toBeVisible({ timeout: 2_500 });
});

test("the Familiar page's code is fetched before the click", async ({ page }) => {
  await openChat(page);
  test.skip(!familiarColumnShown(page), "phones start the fetch on touch");
  const before = await page.evaluate(() => performance.getEntriesByType("resource").length);
  await page.getByRole("navigation", { name: "Primary" }).getByRole("button", { name: /^Familiar\b/ }).first().hover();
  await expect.poll(() => page.evaluate((from) => performance.getEntriesByType("resource").slice(from).filter((entry) => /\/_next\/static\/.*\.js/.test(entry.name)).length, before)).toBeGreaterThan(0);
});
