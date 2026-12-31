import { expect, test, type Page } from "@playwright/test";
import { installCompletedFirstUse } from "./fixtures/first-use";

// These journeys mock API responses, including after a full navigation.
// A production service worker would otherwise bypass those browser routes.
test.use({ serviceWorkers: "block" });

const FAMILIARS = [
  { id: "nova", display_name: "Nova", role: "Orchestrator", status: "active", harness: "codex", icon: "ph:sparkle-fill" },
  { id: "cody", display_name: "Cody", role: "Code familiar", status: "active", harness: "codex", icon: "ph:code-bold" },
];
const PROJECT = { id: "p1", name: "Cave", root: "/repo/cave", access: "write" };
const SESSIONS = [{
  id: "entry-recent",
  title: "Polish the chat experience",
  familiarId: "nova",
  project_root: PROJECT.root,
  harness: "codex",
  status: "idle",
  hasLocalConversation: true,
  archived_at: null,
  created_at: "2026-09-01T12:00:00.000Z",
  updated_at: "2026-09-01T12:00:00.000Z",
}];

async function seed(page: Page, active = true) {
  await page.addInitScript((hasActive) => {
    localStorage.setItem("cave:onboarding:dismissed", "1");
    localStorage.setItem("cave:workspace:project-scope:v1", JSON.stringify("p1"));
    if (hasActive) {
      localStorage.setItem("cave:active-familiar", "nova");
      localStorage.setItem("cave:chat:new-session-defaults:v1:nova", JSON.stringify({ projectId: "p1" }));
    }
  }, active);
  await page.route("**/api/familiars**", (route) => route.fulfill({ json: { ok: true, familiars: FAMILIARS } }));
  await page.route("**/api/projects**", (route) => route.fulfill({ json: { ok: true, projects: [PROJECT, { id: "home", name: "Nova workspace", access: "write", root: "/tmp/nova", workspaceFamiliarIds: ["nova"] }] } }));
  await page.route("**/api/sessions/list**", (route) => route.fulfill({ json: { ok: true, sessions: SESSIONS } }));
  await page.route("**/api/board**", (route) => route.fulfill({ json: { ok: true, cards: [] } }));
  await page.route("**/api/inbox**", (route) => route.fulfill({ json: { ok: true, items: [] } }));
  await page.route("**/api/github/review-requests**", (route) => route.fulfill({ json: { ok: true, rows: [] } }));
  await page.route("**/api/chat/conversation/**", (route) => route.fulfill({
    json: { ok: true, conversation: { turns: [] }, context: { task: null, github: [] } },
  }));
  await page.route("**/api/chat/model-state**", (route) => route.fulfill({
    json: { ok: true, state: {
      familiarId: "nova", runtime: null, harness: "codex", effectiveModel: "unknown",
      source: "runtime-default", applicationState: "saved", reason: "e2e",
    } },
  }));
  await installCompletedFirstUse(page, active
    ? { project: PROJECT, familiarIds: ["nova"], actingFamiliarId: "nova", permissionMode: "full", seedWorkspaceScope: true }
    : { project: PROJECT, familiarIds: ["former-familiar"], actingFamiliarId: "former-familiar", repairReason: "familiar" });
}

async function openMainComposer(page: Page) {
  const composer = page.getByTestId("chat-main").locator(".cave-composer-panel:visible");
  const newSession = page.getByRole("button", { name: "New session", exact: true });
  await expect(composer.or(newSession).first()).toBeVisible({ timeout: 45_000 });
  if (!(await composer.isVisible())) {
    try {
      await newSession.click({ timeout: 3_000 });
    } catch (error) {
      // On a cold desktop launch the list can yield to the composer first.
      if (!(await composer.isVisible())) throw error;
    }
  }
  await expect(composer).toBeVisible({ timeout: 45_000 });
  return composer;
}

test("/login on the new-chat page opens the sign-in window and starts no chat (#7201)", async ({ page }) => {
  await seed(page);
  await page.routeWebSocket("**/api/pty-ws**", () => {});
  let sends = 0;
  await page.route("**/api/chat/send", (route) => { sends += 1; return route.abort(); });
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await openMainComposer(page);
  const input = page.getByTestId("chat-main").locator(".cave-composer-input:visible");
  await input.fill("/login");
  await input.press("Enter");
  await expect(page.getByRole("dialog", { name: /Codex/ })).toBeVisible();
  expect(sends).toBe(0);
});

test("Chat sends its first brief to the chosen familiar and project", async ({ page }) => {
  await seed(page);
  const sends: Record<string, unknown>[] = [];
  await page.route("**/api/chat/send", (route) => {
    sends.push(route.request().postDataJSON());
    return route.fulfill({
      contentType: "text/event-stream",
      body: [
        `data: ${JSON.stringify({ kind: "assistant_chunk", text: "Ready." })}`, "",
        `data: ${JSON.stringify({ kind: "done", sessionId: "entry-sent" })}`, "", "",
      ].join("\n"),
    });
  });
  await page.goto("/");
  const composer = await openMainComposer(page);
  await composer.getByRole("textbox", { name: "Message", exact: true }).fill("Refine the first message");
  await composer.getByRole("button", { name: "Send message", exact: true }).click();
  await expect.poll(() => sends.length, { timeout: 15_000 }).toBe(1);
  expect(sends[0]).toMatchObject({
    prompt: "Refine the first message", familiarId: "nova", projectRoot: PROJECT.root,
  });
});

test("a slow first response keeps one send active and still shows its late answer", async ({ page }) => {
  await seed(page);
  await page.goto("/");
  const composer = await openMainComposer(page);
  await page.clock.install();

  let sends = 0;
  let release!: () => void;
  const held = new Promise<void>((resolve) => { release = resolve; });
  await page.route("**/api/chat/send", async (route) => {
    sends++;
    await held;
    await route.fulfill({
      contentType: "text/event-stream",
      body: 'id: 1\ndata: {"kind":"assistant_chunk","text":"The late answer arrived."}\n\nid: 2\ndata: {"kind":"done","sessionId":"slow-first-send"}\n\n',
    }).catch(() => {});
  });

  try {
    await composer.getByRole("textbox", { name: "Message", exact: true }).fill("Wait for the bridge");
    await composer.getByRole("button", { name: "Send message", exact: true }).click();
    await expect.poll(() => sends).toBe(1);
    const chat = page.getByTestId("chat-main");
    const conversation = chat.getByLabel("Conversation", { exact: true });
    await expect(conversation.getByText("Connecting to chat bridge", { exact: true })).toBeVisible();
    await page.clock.fastForward(16_000);
    await expect(conversation.getByText("Still waiting for the chat bridge", { exact: true })).toBeVisible();
    await expect(chat.getByRole("button", { name: "Cancel response" })).toBeVisible();
    expect(sends).toBe(1);

    release();
    await expect(chat.getByText("The late answer arrived.", { exact: true })).toBeVisible();
    await expect(chat.getByText("Still waiting for the chat bridge", { exact: true })).toHaveCount(0);
    expect(sends).toBe(1);
  } finally {
    release();
  }
});

test("a denied first send leaves the composer available for a new attempt", async ({ page }) => {
  await seed(page);
  await page.route("**/api/chat/send", (route) =>
    route.fulfill({ status: 403, json: { ok: false, error: "Forbidden" } }));
  await page.goto("/");
  const composer = await openMainComposer(page);
  await composer.getByRole("textbox", { name: "Message", exact: true }).fill("Check Chat access");
  await composer.getByRole("button", { name: "Send message", exact: true }).click();

  const chat = page.getByTestId("chat-main");
  await expect(chat.getByRole("alert").filter({ hasText: "Check your project and sign-in before sending again." })).toBeVisible();
  await expect(chat.getByText("Couldn't load chat history", { exact: true })).toHaveCount(0);
  await expect(chat.getByRole("textbox", { name: "Message", exact: true })).toBeEditable();
  await expect(chat.getByRole("button", { name: "Retry", exact: true })).toHaveCount(0);
  // The person's own words come back to the message box (#7104).
  await expect(chat.getByRole("textbox", { name: "Message", exact: true })).toHaveValue("Check Chat access");
  // Nothing was attached, so nothing is said about files.
  await expect(chat.getByText("add them again", { exact: false })).toHaveCount(0);
});

test("a denied first send says its files must be added again, and keeps newer typing (#7104)", async ({ page }) => {
  await seed(page);
  let deny!: () => void;
  const held = new Promise<void>((resolve) => { deny = resolve; });
  let sends = 0;
  await page.route("**/api/chat/send", async (route) => {
    sends += 1;
    await held;
    await route.fulfill({ status: 403, json: { ok: false, error: "Forbidden" } });
  });
  await page.goto("/");
  const composer = await openMainComposer(page);
  // The file input sits beside the message box, not inside it.
  await page.getByTestId("chat-main").locator('input[type="file"]').first().setInputFiles({ name: "facts.txt", mimeType: "text/plain", buffer: Buffer.from("two facts") });
  await expect(composer.getByText("facts.txt")).toBeVisible();
  await composer.getByRole("textbox", { name: "Message", exact: true }).fill("Check the facts");
  await composer.getByRole("button", { name: "Send message", exact: true }).click();
  await expect.poll(() => sends).toBe(1);
  const chat = page.getByTestId("chat-main");
  const input = chat.getByRole("textbox", { name: "Message", exact: true });
  await input.fill("and the dates");
  deny();
  await expect(input).toHaveValue("Check the facts\n\nand the dates");
  await expect(chat.getByText("Your message is back in the message box, but its files weren’t kept. Add them again before you send.")).toBeVisible();
  await expect(chat.locator(".cave-composer-panel").getByText("facts.txt")).toHaveCount(0);
  await expect(chat.getByRole("button", { name: "Retry", exact: true })).toHaveCount(0);
  expect(sends).toBe(1);
});

// A project grant revoked before the first send: say so in Cave's words, not
// "Check your project and sign-in". Retry stays dropped (#7104).
test("a first send refused for a revoked project says so and keeps the words", async ({ page }) => {
  await seed(page);
  await page.route("**/api/chat/send", (route) => route.fulfill({ status: 403, json: {
    ok: false, code: "project_access_denied", error: "This familiar no longer has access to that project. Choose another project.",
  } }));
  await page.goto("/");
  const composer = await openMainComposer(page);
  await composer.getByRole("textbox", { name: "Message", exact: true }).fill("Tidy the changelog");
  await composer.getByRole("button", { name: "Send message", exact: true }).click();

  const chat = page.getByTestId("chat-main");
  await expect(chat.getByRole("alert").filter({ hasText: "This familiar no longer has access to that project. Choose another project." })).toBeVisible();
  await expect(chat.getByText("Check your project and sign-in", { exact: false })).toHaveCount(0);
  await expect(chat.getByRole("textbox", { name: "Message", exact: true })).toHaveValue("Tidy the changelog");
  await expect(chat.getByRole("button", { name: "Retry", exact: true })).toHaveCount(0);
});

test("Chat switches a draft to a read-only plan without changing its project", async ({ page, isMobile }) => {
  await seed(page);
  const sends: Record<string, unknown>[] = [];
  await page.route("**/api/chat/send", route => {
    sends.push(route.request().postDataJSON());
    return route.fulfill({ contentType: "text/event-stream", body: 'data: {"kind":"done","sessionId":"planned"}\n\n' });
  });
  await page.goto("/?mode=chat");
  if (isMobile) await page.getByRole("button", { name: "New session", exact: true }).click();
  const composer = page.getByTestId("chat-main").locator(".cave-composer-panel:visible");
  await expect(composer).toBeVisible({ timeout: 30_000 });
  if (isMobile) await composer.getByRole("textbox", {name:"Message"}).click();
  const modes = composer.getByRole("tablist", { name: "Composer mode" });
  await expect(modes.getByRole("tab", { name: "Chat" })).toHaveAttribute("aria-selected", "true");
  const input = composer.getByRole("textbox", {name:"Message"});
  await input.fill("Inspect the deployment steps");
  await modes.getByRole("tab", {name: "Task"}).click();
  await modes.getByRole("tab", {name: "Plan"}).click();
  await expect(input).toHaveValue("Inspect the deployment steps");
  await input.press("Enter");
  await expect.poll(() => sends.length, { timeout: 15_000 }).toBe(1);
  expect(sends[0]).toMatchObject({ familiarId: "nova", projectRoot: PROJECT.root, permissionMode: "read", prompt: expect.stringContaining("Inspect the deployment steps") });
  expect(sends[0].prompt).toContain("Stop after presenting the plan.");
});

test("new chat keeps the composer, project default and existing work reachable in narrow short panes", async ({ page, isMobile }, testInfo) => {
  await seed(page);
  await page.goto("/?mode=chat");
  if (isMobile) await page.getByRole("button", { name: "New session", exact: true }).click();
  const dash = page.getByTestId("chat-main").getByTestId("chat-new-dashboard");
  await expect(dash).toBeVisible();
  await expect(page.getByTestId("chat-main").locator(".cave-chat-linear-header")).toHaveCount(0);
  await expect(dash.locator(".cave-sf")).toBeVisible();
  await page.setViewportSize({ width: 600, height: 540 });
  const input = dash.locator("textarea").first();
  await input.fill("A longer brief\nwith multiple lines\nthat must not cover existing work.");
  const composer = dash.locator(".home-dash__composer");
  const work = dash.locator(".cave-sf");
  const composerBox = await composer.boundingBox();
  const workBox = await work.boundingBox();
  expect(composerBox).not.toBeNull();
  expect(workBox).not.toBeNull();
  expect(workBox!.y).toBeGreaterThanOrEqual(composerBox!.y + composerBox!.height);
  await dash.getByRole("button", { name: /^Project: Cave/ }).click();
  await page.getByRole("menuitemradio", { name: /Nova workspace/ }).click();
  const defaults = dash.getByRole("button", { name: "Use project by default" });
  await defaults.scrollIntoViewIfNeeded();
  await expect(defaults).toBeInViewport();
  await page.keyboard.press("Tab");
  await defaults.focus();
  await expect(defaults).toBeFocused();
  expect(await defaults.evaluate((el) => getComputedStyle(el).outlineStyle)).not.toBe("none");
  await expect(dash.getByRole("heading", { name: "Chat with Nova" })).toBeVisible();
  expect(await input.evaluate((el) => getComputedStyle(el).userSelect)).not.toBe("none");
  await work.scrollIntoViewIfNeeded();
  await expect(work).toBeInViewport();
  await expect(work).toContainText("Continue working");
  await expect(work).toContainText(SESSIONS[0].title);
  const dock = dash.locator(".home-dash__composer .cave-composer-dock");
  await dock.evaluate((element) => element.style.setProperty("--composer-kb-offset", "300px"));
  await expect(dock).toHaveCSS("transform", "none");
  await input.scrollIntoViewIfNeeded();
  await expect(input).toBeInViewport();
  await testInfo.attach("narrow-new-chat", { body: await page.screenshot(), contentType: "image/png" });
});

test("no-familiar launch offers each familiar as a card and starts only the one you pick (#7075)", async ({ page, isMobile }, testInfo) => {
  test.skip(isMobile, "phones open Chat on the thread list");
  await seed(page, false);
  await page.goto("/?mode=chat");
  const strip = page.getByRole("list", { name: "Familiars" });
  const cody = strip.getByRole("button", { name: "Start a chat with Cody", exact: true });
  await expect(cody).toBeVisible({ timeout: 45_000 });
  await expect(cody).toHaveAccessibleDescription(/Code familiar/);
  await expect(strip.getByRole("button", { name: "Start a chat with Nova", exact: true })).toHaveAccessibleDescription(/Your latest chat/);
  // Nobody is chosen until a card is pressed.
  await expect(page.getByTestId("chat-new-dashboard")).toHaveCount(0);
  // Two cards fit, so the strip shows no scroll arrows.
  await expect(page.getByRole("button", { name: "Scroll familiars right" })).toBeHidden();
  await expect(page.getByRole("button", { name: "Scroll familiars left" })).toBeHidden();
  await page.screenshot({ path: testInfo.outputPath("familiar-carousel.png") });

  // One tab stop for the strip; arrow keys walk it.
  const nova = strip.getByRole("button", { name: "Start a chat with Nova", exact: true });
  await nova.focus();
  await page.keyboard.press("ArrowRight");
  await expect(cody).toBeFocused();
  await page.keyboard.press("Home");
  await expect(nova).toBeFocused();
  await page.keyboard.press("End");
  await expect(cody).toBeFocused();
  await expect(strip.locator('button[tabindex="0"]')).toHaveCount(1);
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("chat-main").getByRole("heading", { name: "Chat with Cody", exact: true })).toBeVisible();
  await expect(page.getByRole("dialog", { name: "Choose a familiar" })).toHaveCount(0);
});

test("the start page takes the message first and hands it to the familiar you pick, unsent (#7087)", async ({ page, isMobile }, testInfo) => {
  test.skip(isMobile, "phones open Chat on the thread list");
  await seed(page, false);
  // Cody has a saved project, as anyone who has chatted before does.
  await page.addInitScript(() => localStorage.setItem("cave:chat:new-session-defaults:v1:cody", JSON.stringify({ projectId: "p1" })));
  const sends: unknown[] = [];
  await page.route("**/api/chat/send", (route) => { sends.push(route.request().postDataJSON()); return route.fulfill({ status: 500 }); });
  await page.goto("/?mode=chat");
  const message = page.getByRole("textbox", { name: "What do you need?" });
  // Ready to type at once, with nobody chosen.
  await expect(message).toBeFocused({ timeout: 45_000 });
  await page.keyboard.type("Check the release notes");
  await page.keyboard.press("Shift+Enter");
  await page.keyboard.type("and the changelog");
  await expect(message).toHaveValue("Check the release notes\nand the changelog");
  await expect(page.getByTestId("chat-new-dashboard")).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath("start-page-message.png") });

  // Enter moves to the cards and starts nothing.
  await page.keyboard.press("Enter");
  const strip = page.getByRole("list", { name: "Familiars" });
  await expect(strip.getByRole("button", { name: "Start a chat with Nova", exact: true })).toBeFocused();
  await expect(page.locator(".cave-launch")).toBeVisible();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Enter");
  const main = page.getByTestId("chat-main");
  await expect(main.getByRole("heading", { name: "Chat with Cody", exact: true })).toBeVisible();
  const composer = main.locator(".cave-composer-panel:visible").getByRole("textbox", { name: "Message", exact: true });
  await expect(composer).toHaveValue("Check the release notes\nand the changelog");
  await expect(composer).toBeFocused();
  expect(sends).toEqual([]);
});

test("a message for a familiar with no project says it is waiting, and lands once you choose one (#7087)", async ({ page, isMobile }, testInfo) => {
  test.skip(isMobile, "phones open Chat on the thread list");
  await seed(page, false);
  await page.route("**/api/projects**", (route) => route.fulfill({ json: { ok: true, projects: [PROJECT, { id: "p2", name: "Docs", root: "/repo/docs", access: "write" }] } }));
  await page.goto("/?mode=chat");
  await page.getByRole("textbox", { name: "What do you need?" }).fill("Check the release notes");
  await page.getByRole("button", { name: "Start a chat with Cody", exact: true }).click();
  const main = page.getByTestId("chat-main");
  const waiting = main.getByRole("region", { name: "Message waiting for a project" });
  await expect(waiting).toContainText("Check the release notes");
  await expect(waiting.getByRole("button")).toHaveText(["Use Cave", "Use Docs"]);
  await page.screenshot({ path: testInfo.outputPath("start-page-waiting.png") });
  await waiting.getByRole("button", { name: "Use Docs" }).click();
  await expect(waiting).toHaveCount(0);
  const composer = main.locator(".cave-composer-panel:visible").getByRole("textbox", { name: "Message", exact: true });
  await expect(composer).toHaveValue("Check the release notes");
  await expect(composer).toBeFocused();
});

test("the start page keeps a half-written message when you leave and come back (#7087)", async ({ page, isMobile }) => {
  test.skip(isMobile, "phones open Chat on the thread list");
  await seed(page, false);
  await page.goto("/?mode=chat");
  const message = page.getByRole("textbox", { name: "What do you need?" });
  await expect(message).toBeVisible({ timeout: 45_000 });
  await message.fill("Half a thought");
  await page.reload();
  await expect(message).toHaveValue("Half a thought", { timeout: 45_000 });
});

test("recent chats show their state, show more of a cut-off title, and lead to every chat (#7087, #7091)", async ({ page, isMobile }, testInfo) => {
  test.skip(isMobile, "phones open Chat on the thread list");
  await seed(page, false);
  const at = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
  const long = "Compare both release checklists, write down every step that only one of them asks for, then say which to keep and why";
  const row = (id: string, title: string, minutes: number, extra: Record<string, unknown> = {}) => ({
    ...SESSIONS[0], id, title, status: "completed", origin: "chat", created_at: at(minutes), updated_at: at(minutes),
    attention: { state: "none", since: null, reason: null }, ...extra,
  });
  const rows = [
    row("r-journal", "Reflect on the day", 0, { origin: "journal", familiarId: "cody" }),
    // Saved cut short when it was named; the row carries the longer line (#7091).
    row("r-live", "Compare both release checklists, write…", 1, { status: "running", longTitle: long }),
    row("r-ask", "Pick a name for the tool", 2, { familiarId: "cody", attention: { state: "awaiting-human", since: at(2), reason: "input" } }),
    row("r-fail", "Sync the fork", 3, { status: "failed" }),
    ...Array.from({ length: 4 }, (_, i) => row(`r-done-${i}`, `Finished chat ${i}`, 10 + i)),
  ];
  await page.route("**/api/sessions/list**", (route) => route.fulfill({ json: { ok: true, sessions: rows } }));
  await page.setViewportSize({ width: 1100, height: 900 });
  await page.goto("/?mode=chat");
  const launch = page.locator(".cave-launch");
  const recents = launch.getByRole("region", { name: "Pick up where you left off" });
  await expect(recents.getByRole("button", { name: /^Resume / })).toHaveCount(5, { timeout: 45_000 });
  await expect(recents.getByText("Reflect on the day")).toHaveCount(0);
  await expect(recents.getByRole("button", { name: `Resume ${long}` })).toHaveAccessibleDescription(/^Running · Nova/);
  await expect(recents.getByRole("button", { name: "Resume Pick a name for the tool" })).toHaveAccessibleDescription(/^Awaiting you · Cody/);
  await expect(recents.getByRole("button", { name: "Resume Sync the fork" })).toHaveAccessibleDescription(/^Failed · Nova/);
  // The whole long title is on screen, over more than one line.
  const title = recents.locator(".cave-launch__recent-title").first();
  const fit = await title.evaluate((el) => ({ cut: el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1, lines: Math.round(el.clientHeight / parseFloat(getComputedStyle(el).lineHeight)) }));
  expect(fit).toEqual({ cut: false, lines: 2 });
  await page.screenshot({ path: testInfo.outputPath("start-page-recents.png") });

  await recents.getByRole("button", { name: "See all 7 chats" }).click();
  await expect(launch).toHaveCount(0);
  await expect(page.getByTestId("chat-main").getByText("Finished chat 3")).toBeVisible();
});

test("the familiar strip scrolls with arrows only when it overflows (#7075)", async ({ page, isMobile }) => {
  test.skip(isMobile, "phones open Chat on the thread list");
  await seed(page, false);
  const roster = Array.from({ length: 6 }, (_, i) => ({ ...FAMILIARS[0], id: `member-${i}`, display_name: `Familiar ${i}`, role: "Planning" }));
  await page.route("**/api/familiars**", route => route.fulfill({ json: { ok: true, familiars: roster } }));
  await page.setViewportSize({ width: 1100, height: 760 });
  await page.goto("/?mode=chat");
  const strip = page.getByRole("list", { name: "Familiars" });
  await expect(strip.getByRole("button", { name: /^Start a chat with / })).toHaveCount(6, { timeout: 45_000 });
  const next = page.getByRole("button", { name: "Scroll familiars right" });
  const prev = page.getByRole("button", { name: "Scroll familiars left" });
  await expect(next).toBeVisible();
  await expect(prev).toBeHidden();
  const last = strip.getByRole("button", { name: "Start a chat with Familiar 5" });
  await expect(last).not.toBeInViewport({ ratio: 1 });
  await next.click();
  await expect(prev).toBeVisible();
  await expect(last).toBeInViewport({ ratio: 1 });
  await expect(next).toBeHidden();
  await prev.click();
  await expect(prev).toBeHidden();
  await expect(strip.getByRole("button", { name: "Start a chat with Familiar 0" })).toBeInViewport({ ratio: 1 });
});

test("the familiar chooser searches a larger roster and distinguishes matching names", async ({ page, isMobile }) => {
  await seed(page, false);
  const roster = Array.from({ length: 12 }, (_, i) => ({
    ...FAMILIARS[0], id: `member-${i}`, display_name: i < 2 ? "Atlas" : `Familiar ${i}`,
    role: i === 1 ? "Research" : "Planning",
  }));
  await page.route("**/api/familiars**", route => route.fulfill({ json: { ok: true, familiars: roster } }));
  await page.goto("/?mode=chat");
  // Past six familiars the strip ends with a card that opens the searchable chooser.
  const choose = isMobile ? page.getByRole("button", { name: "New session", exact: true }) : page.getByRole("list", { name: "Familiars" }).getByRole("button", { name: /^Find a familiar/ });
  await choose.click();
  const gate = page.getByRole("dialog", { name: "Choose a familiar" });
  const search = gate.getByRole("searchbox", { name: "Find a familiar" });
  await search.fill("research");
  const match = gate.getByRole("button", { name: "Atlas (member-1)", exact: true });
  await expect(match).toBeVisible();
  await expect(gate.getByRole("listitem")).toHaveCount(1);
  await search.fill("missing");
  await expect(gate.getByText("No matching familiars")).toBeVisible();
  await gate.getByRole("button", { name: "Clear search" }).click();
  await expect(search).toBeFocused();
  await expect(gate.getByRole("listitem")).toHaveCount(12);
  await search.fill("member-11");
  await gate.getByRole("button", { name: "Cancel" }).click();
  await expect(gate).toBeHidden();
  await choose.click();
  await expect(search).toHaveValue("");
  await expect(gate.getByRole("listitem")).toHaveCount(12);
  await match.press("Space");
  await expect(gate).toBeHidden();
  await expect(page.getByTestId("chat-main").getByRole("heading", { name: "Chat with Atlas", exact: true })).toBeVisible();
});

test("read-only chat carries the selected access into the unsent composer", async ({ page, isMobile }) => {
  await seed(page, false);
  await page.goto("/?mode=chat");
  if (isMobile) {
    await page.getByRole("button", { name: "New session", exact: true }).click();
    await page.getByRole("dialog", { name: "Choose a familiar", exact: true }).getByRole("button", { name: "Cody", exact: true }).click();
  } else {
    const readOnly = page.getByRole("button", { name: "Read-only", exact: true });
    await readOnly.click();
    await expect(readOnly).toHaveAttribute("aria-pressed", "true");
    await page.getByRole("button", { name: "Start a read-only chat with Cody", exact: true }).click();
  }
  const composer = page.getByTestId("chat-main").locator(".cave-composer-panel:visible");
  if (isMobile) {
    await composer.getByRole("textbox", { name: "Message" }).tap();
    await composer.getByRole("button", { name: "Tools" }).tap();
    await page.getByRole("menuitem", { name: /Response options/ }).tap();
    await page.getByRole("dialog", { name: "Response options" }).getByRole("radio", { name: "Explore · read only" }).tap();
  }
  await expect(composer).toHaveAttribute("data-access-mode", "read");
  await expect(composer.locator("textarea")).toHaveValue("");
});

for (const [theme, mode] of [["coven", "dark"], ["coven", "light"], ["claymorphism", "dark"]] as const) {
  test(`chat entry surfaces fit and render in ${theme} ${mode}`, async ({ page }, testInfo) => {
    await seed(page);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.goto("/");
    await openMainComposer(page);
    const entry = page.getByTestId("chat-main").getByTestId("chat-new-dashboard");
    await expect(entry).toBeVisible();
    await page.evaluate(({ theme, mode }) => {
      document.documentElement.dataset.theme = theme;
      document.documentElement.dataset.mode = mode;
    }, { theme, mode });
    await expect(entry.locator("textarea").first()).toBeVisible();
    expect(await entry.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    const path = testInfo.outputPath(`chat-${theme}-${mode}.png`);
    await page.screenshot({ path });
    await testInfo.attach(`chat-${theme}-${mode}`, { path, contentType: "image/png" });
    await page.setViewportSize({ width: 390, height: 844 });
    await openMainComposer(page);
    const narrowComposer = page.getByTestId("chat-main").locator(".cave-composer-panel:visible");
    expect(await narrowComposer.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    await page.screenshot({ path: testInfo.outputPath(`chat-${theme}-${mode}-narrow.png`) });
  });
}

for (const surface of ["Chat", "Quick Chat"] as const) {
  test(`${surface} preserves readable attachments and keyboard focus through recovery`, async ({ page }, testInfo) => {
    await seed(page);
    await page.addInitScript(() => localStorage.setItem("cave.quick-chat.last-familiar", "nova"));
    await page.goto(surface === "Chat" ? "/" : "/quick-chat");
    const composer = surface === "Chat" ? await openMainComposer(page) : page.locator(".quick-chat-overlay__composer");
    const input = surface === "Chat" ? composer.getByRole("textbox", { name: "Message", exact: true }) : page.getByRole("combobox", { name: "Message", exact: true });
    await expect(input).toBeVisible({ timeout: 45_000 });
    await input.fill("Keep this draft through attachment recovery.");
    await page.evaluate(() => {
      const slice = File.prototype.slice;
      File.prototype.slice = function(...args) {
        const blob = slice.apply(this, args);
        if (this.name === "unreadable.txt") blob.text = async () => { throw new Error("Synthetic read failure"); };
        return blob;
      };
    });
    await input.evaluate(element => {
      const data = new DataTransfer();
      data.items.add(new File(["Good evidence"], "readable.txt", { type: "text/plain" }));
      data.items.add(new File(["Bad evidence"], "unreadable.txt", { type: "text/plain" }));
      element.dispatchEvent(new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData: data }));
    });
    const notice = page.getByRole("region", { name: "Attachment notice" });
    await expect(notice).toContainText("unreadable.txt couldn't be read");
    const remove = page.getByRole("button", { name: "Remove readable.txt", exact: true });
    await expect(remove).toBeVisible();
    const touch = await page.evaluate(() => matchMedia("(pointer: coarse)").matches);
    const target = await remove.boundingBox();
    expect(target!.width).toBeGreaterThanOrEqual(touch ? 44 : 24);
    expect(target!.height).toBeGreaterThanOrEqual(touch ? 44 : 24);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await expect(input).toHaveValue("Keep this draft through attachment recovery.");
    await testInfo.attach(`${surface}-attachment-recovery`, { body: await page.screenshot({ path: testInfo.outputPath("attachment-recovery.png") }), contentType: "image/png" });
    await page.getByRole("button", { name: "Dismiss attachment notice" }).click();
    await expect(input).toBeFocused();
    await page.getByRole("button", { name: "Remove readable.txt", exact: true }).click();
    await expect(input).toBeFocused();
    await expect(composer.getByRole("button", { name: "Remove readable.txt", exact: true })).toHaveCount(0);
  });
}

test("chat rail resizes with pointer and keyboard, persists, and keeps composer options quiet", async ({ page }, testInfo) => {
  await seed(page);
  await page.route("**/api/daemon/connection**", (route) => route.fulfill({ json: { running: true, availability: "online", target: { mode: "local" } } }));
  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.route("**/api/changes**", (route) => route.fulfill({ json: { ok: true, repo: true, branch: "main", files: [] } }));
  await page.goto("/?mode=chat");
  await expect(page.getByTestId("chat-main").getByRole("textbox", { name: "Message", exact: true })).toBeVisible({ timeout: 20_000 });
  const grip = page.getByRole("separator", { name: "Resize chat list", exact: true });
  await expect(grip).toBeVisible({ timeout: 20_000 });
  const rail = page.locator("aside.chat-inner-rail");
  const width = async () => (await rail.boundingBox())!.width;
  const initial = await width();
  await grip.focus();
  await grip.press("ArrowRight");
  await expect.poll(width).toBe(initial + 16);
  const box = (await grip.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 64, box.y + box.height / 2, { steps: 8 });
  await page.mouse.up();
  await expect.poll(width).toBe(initial + 80);
  await page.getByRole("button", { name: "Collapse chat list", exact: true }).click();
  await page.getByRole("button", { name: "Expand chat list", exact: true }).click();
  await expect.poll(width).toBe(initial + 80);
  await page.goto("/?mode=chat");
  await expect(grip).toBeVisible({ timeout: 20_000 });
  await expect.poll(width).toBe(initial + 80);
  await expect(page.getByTestId("chat-main").getByRole("textbox", { name: "Message", exact: true })).toBeVisible({ timeout: 20_000 });
  await grip.focus();
  await grip.press("Home");
  await expect.poll(width).toBe(220);
  await grip.press("End");
  await expect.poll(width).toBe(440);
  await grip.dblclick();
  await expect.poll(width).toBe(280);
  const context = page.getByTestId("chat-main").locator('.cave-context-controls');
  const more = context.getByRole("button", { name: "More composer options", exact: true });
  await expect(more).toHaveAttribute("aria-expanded", "false");
  await expect(context.getByRole("button", { name: /^Choose harness, current selection / })).toBeVisible();
  await expect(context.getByRole("button", { name: /^Selected model:/ })).toBeVisible();
  await expect(context.getByRole("button", { name: /^Branch:/ })).toBeHidden();
  await more.click();
  await expect(more).toHaveAttribute("aria-expanded", "true");
  await expect(context.getByRole("button", { name: /^Branch:/ })).toBeVisible();
  // #5958: the branch chip opens the Environment popover; its Branch row
  // chains into the branch list on the same anchor. Escape returns focus to
  // the chip, and a second Escape folds the disclosure.
  await context.getByRole("button", { name: /^Branch:/ }).click();
  const environment = page.getByRole("dialog", { name: "Environment", exact: true });
  await expect(environment).toBeVisible();
  await expect(page.locator("[data-chat-env-panel]")).toHaveCount(0);
  await environment.getByRole("button", { name: "main", exact: true }).click();
  await expect(environment).toBeHidden();
  await expect(page.getByRole("menu", { name: "Branches", exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu", { name: "Branches", exact: true })).toBeHidden();
  await expect(context.getByRole("button", { name: /^Branch:/ })).toBeFocused();
  await expect(more).toHaveAttribute("aria-expanded", "true");
  await page.keyboard.press("Escape");
  await expect(more).toHaveAttribute("aria-expanded", "false");
  await expect(more).toBeFocused();
  await page.screenshot({ animations: "disabled", path: testInfo.outputPath("chat-minimal-dark.png") });
  for (const [theme, mode] of [["coven", "light"], ["claymorphism", "dark"]]) {
    await page.evaluate(({ theme, mode }) => {
      document.documentElement.dataset.theme = theme;
      document.documentElement.dataset.mode = mode;
    }, { theme, mode });
    await page.screenshot({ animations: "disabled", path: testInfo.outputPath(`chat-minimal-${theme}-${mode}.png`) });
  }
  // An open Code rail must yield when the thread rail takes more room.
  await page.goto("/?mode=chat#chat-entry-recent");
  await expect(grip).toBeVisible({ timeout: 20_000 });
  await page.locator(".chat-surface").evaluate((element) => { element.style.maxWidth = "980px"; });
  await expect(page.locator(".workspace-rail-reopen")).toBeVisible();
  const stableReopen = await page.evaluate(async () => {
    const visible: boolean[] = [];
    for (let frame = 0; frame < 20; frame++) {
      await new Promise(requestAnimationFrame);
      visible.push(Boolean(document.querySelector(".workspace-rail-reopen")));
    }
    return visible.every(Boolean);
  });
  expect(stableReopen).toBe(true);
  await page.locator(".chat-surface").evaluate((element) => { element.style.maxWidth = ""; });
  await page.getByRole("button", { name: "Show code rail", exact: true }).click();
  await expect(page.locator('[data-panel="true"][id="code-rail"]')).toBeVisible();
  await page.locator(".chat-surface").evaluate((element) => { element.style.maxWidth = "840px"; });
  await grip.focus();
  await grip.press("End");
  await expect.poll(width).toBe(440);
  await expect(page.locator('[data-panel="true"][id="code-rail"]')).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Show code rail", exact: true })).toHaveAttribute("aria-haspopup", "dialog");
  expect((await page.getByTestId("chat-main").boundingBox())!.width).toBeGreaterThanOrEqual(399);
  // A narrow split inside a wide desktop uses the sheet too.
  await page.locator(".chat-surface").evaluate((element) => { element.style.maxWidth = "600px"; });
  await expect(grip).toBeHidden();
  await expect(page.getByRole("button", { name: "Show chat list", exact: true })).toBeVisible();
  await page.locator(".chat-surface").evaluate((element) => { element.style.maxWidth = ""; });
  await page.setViewportSize({ width: 800, height: 850 });
  await expect(grip).toBeHidden();
  await expect(page.getByRole("button", { name: "Show chat list", exact: true })).toBeVisible();
});

async function holdClientScripts(page: Page) {
  const delayed = Promise.withResolvers<void>();
  await page.route(url => url.pathname.startsWith("/_next/static/chunks/") && url.pathname.endsWith(".js"), async route => {
    await delayed.promise;
    await route.continue();
  });
  return delayed.resolve;
}

test("Quick Chat accepts its first draft after the client can retain edits", async ({ page }) => {
  await seed(page);
  const resume = await holdClientScripts(page);
  const input = page.getByRole("combobox", { name: "Message", exact: true });
  try {
    await page.goto("/quick-chat", { waitUntil: "commit" });
    await expect(input).toBeVisible();
    await expect(input).toHaveAttribute("readonly", "");
  } finally {
    resume();
  }
  await expect(input).toBeEditable();
  await input.press("Tab");
  const restingBorder = await input.evaluate(el => getComputedStyle(el).borderColor);
  await input.focus();
  await expect(input).toBeFocused();
  await expect(input).not.toHaveCSS("border-color", restingBorder);
  await expect(input).not.toHaveCSS("box-shadow", "none");
  await input.fill("Keep the first editable draft");
  await input.evaluate(el => {
    const transfer = new DataTransfer();
    transfer.items.add(new File(["Notes"], "notes.txt", { type: "text/plain" }));
    el.dispatchEvent(new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData: transfer }));
  });
  await expect(page.getByRole("button", { name: "Remove notes.txt" })).toBeVisible();
  await expect(input).toHaveValue("Keep the first editable draft");
});
