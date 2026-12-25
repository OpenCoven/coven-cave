import { expect, test, type Page, type WebSocketRoute } from "@playwright/test";
import { installCompletedFirstUse } from "./fixtures/first-use";

// #7104 part 4: the terminal inside a chat. Every shell here is a mocked
// socket; nothing on this computer is started.
test.use({ contextOptions: { reducedMotion: "reduce" }, serviceWorkers: "block" });

const PROJECT = { id: "p1", name: "Cave", root: "/repo/cave", access: "write" };
const ISO = "2026-06-12T10:00:00.000Z";
const chat = (id: string, title: string) => ({
  id, title, familiarId: "nova", project_root: PROJECT.root, harness: "claude", status: "completed", exit_code: 0,
  hasLocalConversation: true, archived_at: null, created_at: ISO, updated_at: ISO,
});

type Shells = {
  opened: string[];
  kills: string[];
  live: WebSocketRoute[];
  refuse: boolean;
  /** What a reattach finds: false after the server lost the shell. */
  keep: boolean;
};

async function boot(page: Page): Promise<Shells> {
  const shells: Shells = { opened: [], kills: [], live: [], refuse: false, keep: true };
  const cursors = new Map<string, number>();
  await page.addInitScript(() => {
    localStorage.setItem("cave:onboarding:dismissed", "1");
    localStorage.setItem("cave:active-familiar", "nova");
    localStorage.setItem("cave:workspace:project-scope:v1", "null");
  });
  await page.route("**/api/familiars**", (route) => route.fulfill({ json: { ok: true, familiars: [
    { id: "nova", display_name: "Nova", role: "Orchestrator", status: "active", harness: "claude", icon: "ph:sparkle-fill" },
  ] } }));
  await page.route("**/api/familiars/*/backdrop", (route) => route.fulfill({ status: 204 }));
  await page.route("**/api/projects**", (route) => route.fulfill({ json: { ok: true, projects: [PROJECT] } }));
  await page.route("**/api/inbox**", (route) => route.fulfill({ json: { ok: true, items: [] } }));
  await page.route("**/api/sessions/list**", (route) =>
    route.fulfill({ json: { ok: true, sessions: [chat("s-one", "Login page redirect"), chat("s-two", "Release notes draft")] } }));
  await page.route("**/api/chat/conversation/**", (route) => route.fulfill({ json: { ok: true, context: {}, conversation: {
    turns: Array.from({ length: 12 }, (_, i) => ({ id: `t${i}`, role: i % 2 ? "assistant" : "user", text: `Line ${i} of the chat.`, createdAt: ISO })),
  } } }));
  await page.routeWebSocket(/\/api\/pty-ws/, (ws) => {
    const url = new URL(ws.url());
    const thread = url.searchParams.get("threadId") ?? "";
    shells.opened.push(thread);
    if (shells.refuse) { void ws.close({ code: 1011, reason: "no shell" }); return; }
    shells.live.push(ws);
    const say = (text: string) => {
      const body = Buffer.from(text);
      cursors.set(thread, (cursors.get(thread) ?? 0) + body.length);
      ws.send(Buffer.concat([Buffer.from([1]), body]));
    };
    const asked = Number(url.searchParams.get("ptyReplayCursor"));
    if (!shells.keep) cursors.delete(thread);
    const at = cursors.get(thread) ?? 0;
    const head = Buffer.alloc(10);
    head[0] = 6;
    head.writeDoubleLE(asked === -1 ? 0 : at, 1);
    head[9] = asked !== -1 && asked !== at ? 1 : 0;
    ws.onMessage((message) => {
      const frame = Buffer.from(message as Buffer);
      if (frame[0] === 5) shells.kills.push(thread);
      if (frame[0] === 3) say(frame.subarray(1).toString());
    });
    setTimeout(() => {
      ws.send(head);
      if (!at) say(`shell for ${thread}\r\n$ `);
      else if (asked === -1) { const seen = at; say(`shell for ${thread} again\r\n$ `); cursors.set(thread, seen); }
    }, 20);
  });
  await installCompletedFirstUse(page, { project: PROJECT, familiarIds: ["nova"], actingFamiliarId: "nova", permissionMode: "full", seedWorkspaceScope: false });
  return shells;
}

const openChat = async (page: Page, id: string) => {
  await page.evaluate((sessionId) => window.dispatchEvent(new CustomEvent("cave:agents-open-session", { detail: { sessionId, familiarId: "nova" } })), id);
  await expect(page.locator(".cave-composer-dock:visible")).toBeVisible({ timeout: 45_000 });
};
async function start(page: Page) {
  await page.goto("/?mode=chat");
  await expect(page.locator(".chat-surface")).toBeVisible({ timeout: 45_000 });
  await openChat(page, "s-one");
}
const toggle = (page: Page) => page.getByRole("button", { name: "Terminal", exact: true });
const panel = (page: Page) => page.getByRole("region", { name: "Chat terminal" });
const grip = (page: Page) => page.getByRole("separator", { name: "Resize the terminal" });
const height = async (page: Page) => Math.round((await panel(page).boundingBox())!.height);
const output = (page: Page) => page.getByRole("region", { name: "Terminal output" });

/** What overlaps or runs off the screen, measured in one frame. */
const layoutProblems = (page: Page) => page.evaluate(() => {
  const rect = (selector: string) => Array.from(document.querySelectorAll(selector)).find((el) => el.getClientRects().length)!.getBoundingClientRect();
  const dock = rect(".cave-composer-dock");
  const box = rect('[aria-label="Chat terminal"]');
  return [
    dock.top < 0 && "the composer starts off screen",
    dock.bottom > box.top + 1 && "the terminal covers the composer",
    box.bottom > innerHeight + 1 && "the terminal runs off screen",
  ].filter(Boolean);
});

async function expectComposerClear(page: Page) {
  const input = page.locator(".cave-composer-input:visible");
  // WebKit can paint a key's or a resize's new height a frame later.
  await expect.poll(() => layoutProblems(page)).toEqual([]);
  await input.click();
  await input.fill("still here");
  await expect(input).toHaveValue("still here");
  await input.fill("");
}

test("the terminal can be made taller and shorter, and keeps the height you chose", async ({ page }) => {
  await boot(page);
  await start(page);
  await toggle(page).click();
  await expect(output(page)).toContainText("shell for cave.rail.s-one");
  const first = await height(page);

  const box = (await grip(page).boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2 - 40, { steps: 4 });
  await page.mouse.up();
  // WebKit paints the last move a frame after the pointer lifts.
  await expect.poll(() => height(page)).toBe(first + 40);

  await grip(page).focus();
  const dragged = await height(page);
  await page.keyboard.press("ArrowDown");
  await expect.poll(() => height(page)).toBe(dragged - 16);
  await expect(grip(page)).toHaveAttribute("aria-valuenow", String(dragged - 16));

  await page.reload();
  await openChat(page, "s-one");
  await toggle(page).click();
  await expect.poll(() => height(page)).toBe(dragged - 16);

  await grip(page).dblclick();
  await expect.poll(() => height(page)).toBe(first);
  expect(await page.evaluate(() => localStorage.getItem("cave.chat.terminal-height"))).toBeNull();
});

test("at its tallest, and in a short window, the terminal leaves the composer usable", async ({ page }) => {
  await boot(page);
  await start(page);
  await toggle(page).click();
  await expect(output(page)).toContainText("shell for");
  await grip(page).focus();
  const before = await height(page);
  await page.keyboard.press("End");
  await expect.poll(() => height(page), "End makes it taller").toBeGreaterThan(before);
  await expectComposerClear(page);

  const view = page.viewportSize()!;
  await page.setViewportSize({ width: view.width, height: 460 });
  await expectComposerClear(page);

  // The taller choice comes back with the room.
  await page.setViewportSize(view);
  await expect.poll(() => height(page)).toBeGreaterThan(200);

  // A long draft makes the composer grow, and the terminal gives way.
  await page.locator(".cave-composer-input:visible").fill(Array.from({ length: 12 }, (_, i) => `line ${i}`).join("\n"));
  await expect.poll(() => layoutProblems(page)).toEqual([]);
});

test("a terminal that cannot start says why, and Reconnect starts it", async ({ page, isMobile }) => {
  const shells = await boot(page);
  shells.refuse = true;
  await start(page);
  await toggle(page).click();
  await expect(panel(page).getByText(/couldn't open the terminal/)).toBeVisible();
  const reconnect = panel(page).getByRole("button", { name: "Reconnect", exact: true });
  if (isMobile) expect((await reconnect.boundingBox())!.height, "large enough to tap").toBeGreaterThanOrEqual(44);
  shells.refuse = false;
  await reconnect.click();
  await expect(output(page)).toContainText("shell for cave.rail.s-one");
  await expect(panel(page).getByRole("button", { name: "Reconnect" })).toHaveCount(0);
});

test("a dropped terminal says so, keeps its text, and Reconnect brings it back", async ({ page }) => {
  const shells = await boot(page);
  await start(page);
  await toggle(page).click();
  await expect(output(page)).toContainText("shell for cave.rail.s-one");
  shells.refuse = true;
  await shells.live.at(-1)!.close({ code: 1012, reason: "restart" });
  await expect(panel(page).getByText("Connection lost. Reconnecting…")).toBeVisible();
  await expect(panel(page).getByText(/couldn't reconnect/)).toBeVisible({ timeout: 15_000 });
  await expect(output(page)).toContainText("shell for cave.rail.s-one");

  // The server came back without the old shell: that is said, not hidden.
  shells.refuse = false;
  shells.keep = false;
  await panel(page).getByRole("button", { name: "Reconnect", exact: true }).click();
  await expect(panel(page).getByText(/couldn't reconnect/)).toHaveCount(0);
  await expect(output(page)).toContainText("The earlier shell ended while disconnected");
});

test("a terminal taken by another window offers to come back", async ({ page }) => {
  const shells = await boot(page);
  await start(page);
  await toggle(page).click();
  await expect(output(page)).toContainText("shell for");
  await shells.live.at(-1)!.close({ code: 1000, reason: "replaced" });
  await expect(panel(page).getByText("This terminal is open in another window.")).toBeVisible();
  const before = shells.opened.length;
  await panel(page).getByRole("button", { name: "Use it here", exact: true }).click();
  await expect(panel(page).getByText("This terminal is open in another window.")).toHaveCount(0);
  expect(shells.opened.length).toBe(before + 1);
});

test("a shell that ended offers a new one", async ({ page }) => {
  const shells = await boot(page);
  await start(page);
  await toggle(page).click();
  await expect(output(page)).toContainText("shell for");
  const exit = Buffer.alloc(5);
  exit[0] = 2;
  exit.writeInt32LE(3, 1);
  shells.live.at(-1)!.send(exit);
  await shells.live.at(-1)!.close({ code: 1000, reason: "pty exit" });
  await expect(panel(page).getByText("The shell ended (exit code 3).")).toBeVisible();
  shells.keep = false;
  await panel(page).getByRole("button", { name: "Start a new shell", exact: true }).click();
  await expect(panel(page).getByText(/The shell ended/)).toHaveCount(0);
  await expect(output(page)).toContainText("shell for cave.rail.s-one");
});

test("closing, reopening and switching chats never stops a shell", async ({ page }) => {
  const shells = await boot(page);
  await start(page);
  await toggle(page).click();
  await expect(output(page)).toContainText("shell for cave.rail.s-one");
  await toggle(page).click();
  await expect(panel(page)).toHaveCount(0);
  await toggle(page).click();
  await expect(output(page)).toContainText("shell for cave.rail.s-one");
  expect(shells.opened, "closing only hides it").toEqual(["cave.rail.s-one"]);

  await openChat(page, "s-two");
  await expect(output(page)).toContainText("shell for cave.rail.s-two");
  await openChat(page, "s-one");
  await expect(output(page)).toContainText("shell for cave.rail.s-one again");
  expect(shells.kills).toEqual([]);
});
