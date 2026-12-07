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
});

test("new chat centers the composer and pages recent chats above RSS updates", async ({ page }) => {
  await seed(page);
  await page.route("**/api/sessions/list**", route => route.fulfill({ json: { ok: true, sessions: [
    ...SESSIONS, { ...SESSIONS[0], id: "second", title: "Second recent chat" },
  ] } }));
  await page.route("**/api/board**", route => route.fulfill({ json: { ok: true, cards: ["First task", "Second task"].map((title, index) => ({
    id: String(index), title, familiarId: "nova", status: "todo", priority: "medium", updatedAt: "2026-09-01T12:00:00.000Z",
  })) } }));
  await page.route("**/api/rss", route => route.fulfill({ json: { ok: true, items: [
    { id: "a", title: "First update", link: "https://example.com/a", source: "News" },
    { id: "b", title: "Second update", link: "https://example.com/b", source: "News" },
  ] } }));
  await page.goto("/?mode=chat");
  await openMainComposer(page);
  const dashboard = page.getByTestId("chat-new-dashboard");
  const carousel = dashboard.locator('[aria-roledescription="carousel"]');
  const slide = carousel.locator(".cave-sf__tile");
  await expect(slide).toHaveCount(1);
  const first = await slide.textContent();
  await carousel.getByRole("button", { name: "Next start-from page" }).click();
  await expect(slide).not.toHaveText(first!);
  await dashboard.getByRole("tab", { name: /Tasks/ }).click();
  await expect(slide).toHaveCount(1);
  const firstTask = await slide.textContent();
  await carousel.getByRole("button", { name: "Next start-from page" }).click();
  await expect(slide).not.toHaveText(firstTask!);
  const feed = dashboard.getByRole("complementary", { name: "RSS updates" });
  await expect(feed.locator(".chat-updates__track")).toHaveCSS("scrollbar-width", "none");
  await expect(feed.getByRole("link", { name: /First update/ })).toHaveAttribute("href", "https://example.com/a");
  await feed.getByRole("button", { name: "Pause headline scrolling" }).click();
  await expect(feed.getByRole("button", { name: "Resume headline scrolling" })).toBeVisible();
  const panel = await dashboard.boundingBox();
  const composer = await dashboard.locator(".home-dash__composer").boundingBox();
  expect(Math.abs((panel!.x + panel!.width / 2) - (composer!.x + composer!.width / 2))).toBeLessThan(3);
});

test("Skills opens beside the composer mode switch with Connectors hidden", async ({ page, isMobile }) => {
  await seed(page);
  await page.route("**/api/skills/local", route => route.fulfill({ json: { ok: true, skills: [{ id: "verify", name: "Verify", tags: ["regression"], description: "Check the selected change." }, { id: "release", name: "Release", tags: ["deploy"] }] } }));
  await page.goto("/?mode=chat");
  if (isMobile) await page.getByRole("button", { name: "New session", exact: true }).click();
  const composer = await openMainComposer(page);
  const input = composer.getByRole("textbox", { name: "Message" });
  await input.fill("check regression");
  const connectors = composer.getByRole("button", { name: "Connectors", exact: true });
  const skills = composer.getByRole("button", { name: "Skills", exact: true });
  const modes = composer.getByRole("tablist", { name: "Composer mode" });
  await expect(connectors).toHaveCount(0);
  const boxes = await Promise.all([skills, modes].map(control => control.boundingBox()));
  expect(boxes.every(Boolean)).toBe(true);
  expect(boxes[0]!.x + boxes[0]!.width).toBeLessThanOrEqual(boxes[1]!.x + 1);
  await composer.getByRole("button", { name: /^(Tools|Chat options)$/ }).click();
  await expect(page.getByRole("menuitem", { name: "Skills", exact: true })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await skills.click();
  await expect(page.getByRole("group", { name: "For this draft" }).getByRole("menuitem", { name: "Verify" })).toBeVisible();
  await expect(page.getByRole("group", { name: "Build & ship" }).getByRole("menuitem", { name: "Release" })).toBeVisible();
  await page.getByRole("menuitem", { name: "Verify", exact: true }).click();
  await expect(input).toHaveValue("/skill verify check regression");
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

test("no-familiar launch asks rather than silently selecting an actor", async ({ page, isMobile }, testInfo) => {
  await seed(page, false);
  await page.goto("/?mode=chat");
  const choose = page.getByRole("button", { name: isMobile ? "New session" : "Choose familiar", exact: true });
  await expect(choose).toBeVisible();
  if (!isMobile) await expect(page.getByRole("button", { name: "Start a read-only chat" })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("choose-familiar.png") });
  await choose.focus();
  await expect(choose).toBeFocused();
  await page.keyboard.press("Enter");
  const gate = page.getByRole("dialog", { name: "Choose a familiar", exact: true });
  await expect(gate).toBeVisible();
  await expect(gate.getByRole("heading", { name: "Choose a familiar" })).toBeVisible();
  await expect(gate.getByRole("button", { name: "Cody", exact: true })).toHaveAccessibleDescription("Code familiar");
  await expect(gate.getByRole("searchbox")).toHaveCount(0);
  await gate.getByRole("button", { name: "Cancel" }).press("Escape");
  await expect(choose).toBeFocused();
  await choose.press("Enter");
  await gate.screenshot({ path: testInfo.outputPath("familiar-chooser.png"), animations: "disabled" });
  await gate.getByRole("button", { name: "Cody", exact: true }).click();
  await expect(page.getByTestId("chat-main").getByRole("heading", { name: "Chat with Cody", exact: true })).toBeVisible();
});

test("the familiar chooser searches a larger roster and distinguishes matching names", async ({ page, isMobile }) => {
  await seed(page, false);
  const roster = Array.from({ length: 12 }, (_, i) => ({
    ...FAMILIARS[0], id: `member-${i}`, display_name: i < 2 ? "Atlas" : `Familiar ${i}`,
    role: i === 1 ? "Research" : "Planning",
  }));
  await page.route("**/api/familiars**", route => route.fulfill({ json: { ok: true, familiars: roster } }));
  await page.goto("/?mode=chat");
  const choose = page.getByRole("button", { name: isMobile ? "New session" : "Choose familiar", exact: true });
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
  await page.getByRole("button", { name: isMobile ? "New session" : "Start a read-only chat", exact: true }).click();
  const gate = page.getByRole("dialog", { name: "Choose a familiar", exact: true });
  await gate.getByRole("button", { name: "Cody", exact: true }).click();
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

for (const [theme, mode] of [["coven", "dark"], ["coven", "light"], ["tide", "dark"]] as const) {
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
  await expect(context.getByRole("button", { name: /^Runtime:/ })).toBeVisible();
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
  for (const [theme, mode] of [["coven", "light"], ["tide", "dark"]]) {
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
