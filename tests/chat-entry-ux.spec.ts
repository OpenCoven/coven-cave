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
  await page.route("**/api/projects**", (route) => route.fulfill({ json: { ok: true, projects: [PROJECT] } }));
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

test("Home names Chat and Task actions and preserves the draft across selection and reload", async ({ page }) => {
  await seed(page);
  await page.goto("/?mode=home");
  const home = page.locator(".home-composer-root");
  const message = home.getByRole("textbox", { name: "Chat message" });
  await expect(message).toBeVisible();
  await message.fill("Keep this brief while I choose where it goes");
  await expect(home.getByRole("button", { name: "Send message", exact: true })).toBeEnabled();
  await home.getByRole("tab", { name: "Task", exact: true }).click();
  await expect(home.getByRole("textbox", { name: "Task description" })).toHaveValue("Keep this brief while I choose where it goes");
  await expect(home.getByRole("button", { name: "Create task", exact: true })).toBeEnabled();
  await expect(home.locator(".home-composer-guidance")).toContainText("Assign a task to");
  await home.getByRole("tab", { name: "Chat", exact: true }).click();
  await expect.poll(() => page.evaluate(() => localStorage.getItem("cave:home-composer-draft:v1"))).toContain("Keep this brief");
  await page.reload();
  await expect(message).toHaveValue("Keep this brief while I choose where it goes");
  await expect(message).toHaveAccessibleDescription("Ask Nova a question or share an idea.");
});

test("Home creates a task with the chosen familiar and project", async ({ page }) => {
  await seed(page);
  let created: Record<string, unknown> | null = null;
  await page.route("**/api/board", (route) => {
    if (route.request().method() === "POST") {
      created = route.request().postDataJSON();
      return route.fulfill({ json: { ok: true, card: { id: "entry-task" } } });
    }
    return route.fulfill({ json: { ok: true, cards: [] } });
  });
  await page.goto("/?mode=home");
  const home = page.locator(".home-composer-root");
  await home.getByRole("tab", { name: "Task", exact: true }).click();
  await home.getByRole("textbox", { name: "Task description" }).fill("Refine the first message");
  await home.getByRole("button", { name: "Create task", exact: true }).click();
  await expect.poll(() => created).toMatchObject({
    title: "Refine the first message", familiarId: "nova", projectId: "p1", familiarWorkspace: false,
  });
});

test("Home sends its brief to the chosen familiar and project", async ({ page }) => {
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
  await page.goto("/?mode=home");
  const home = page.locator(".home-composer-root");
  await expect(home.getByRole("button", { name: /^Project: Cave/ })).toBeVisible();
  await home.getByRole("textbox", { name: "Chat message" }).fill("Refine the first message");
  await home.getByRole("button", { name: "Send message", exact: true }).click();
  await expect.poll(() => sends.length, { timeout: 15_000 }).toBe(1);
  expect(sends[0]).toMatchObject({
    prompt: "Refine the first message", familiarId: "nova", projectRoot: PROJECT.root,
  });
});

test("a slow first response keeps one send active and still shows its late answer", async ({ page }) => {
  await seed(page);
  await page.goto("/?mode=home");
  const home = page.locator(".home-composer-root");
  await expect(home.getByRole("button", { name: /^Project: Cave/ })).toBeVisible();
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
    await home.getByRole("textbox", { name: "Chat message" }).fill("Wait for the bridge");
    await home.getByRole("button", { name: "Send message", exact: true }).click();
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

test("a write refusal preserves the first message for an explicit read-only retry", async ({ page }) => {
  await seed(page);
  const sends: Record<string, unknown>[] = [];
  const message = "This project's access is read-only. Choose Read-only mode or request write access, then retry.";
  await page.route("**/api/chat/send", (route) => {
    const request = route.request().postDataJSON();
    sends.push(request);
    if (request.permissionMode === "read") {
      return route.fulfill({
        contentType: "text/event-stream",
        body: 'id: 1\ndata: {"kind":"assistant_chunk","text":"The read-only answer arrived."}\n\nid: 2\ndata: {"kind":"done","sessionId":"read-only-retry"}\n\n',
      });
    }
    return route.fulfill({ status: 403, json: {
      ok: false, code: "project_write_access_required", error: message,
    } });
  });

  await page.goto("/?mode=home");
  const home = page.locator(".home-composer-root");
  await home.getByRole("textbox", { name: "Chat message" }).fill("First send needing write access");
  await home.getByRole("button", { name: "Send message", exact: true }).click();

  const chat = page.getByTestId("chat-main");
  await expect(chat.getByText(message, { exact: true })).toBeVisible();
  await expect(chat.getByRole("button", { name: "Cancel response" })).toHaveCount(0);
  expect(sends).toHaveLength(1);
  expect(sends[0]).toMatchObject({ sessionId: null, permissionMode: "full" });

  await chat.getByRole("button", { name: "Retry in Read-only mode", exact: true }).click();
  await expect(chat.getByText("The read-only answer arrived.", { exact: true })).toBeVisible();
  expect(sends).toHaveLength(2);
  expect(sends[1]).toMatchObject({
    sessionId: null, permissionMode: "read", prompt: sends[0].prompt, projectRoot: sends[0].projectRoot,
  });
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
  await page.getByRole("menuitemradio", { name: "Familiar workspace", exact: true }).click();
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

test("the Home recipient picker keeps the unsent message on cancellation", async ({ page }) => {
  await seed(page, false);
  await page.goto("/?mode=home");
  const home = page.locator(".home-composer-root");
  const input = home.getByRole("textbox", { name: "Chat message" });
  await input.fill("Hold this draft while I choose");
  const send = home.getByRole("button", { name: "Send message", exact: true });
  await send.click();
  const gate = page.getByRole("dialog", { name: "Choose a familiar" });
  await expect(gate).toHaveAccessibleDescription("Send message");
  await expect(gate.getByRole("button", { name: "Cody" })).toBeVisible();
  await gate.getByRole("button", { name: "Cancel" }).click();
  await expect(gate).toBeHidden();
  await expect(input).toHaveValue("Hold this draft while I choose");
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
    for (const surface of ["home", "chat"]) {
      await page.setViewportSize({ width: 1280, height: 720 });
      await page.goto(`/?mode=${surface}`);
      const entry = surface === "home"
        ? page.locator(".home-composer-root")
        : page.getByTestId("chat-main").getByTestId("chat-new-dashboard");
      await expect(entry).toBeVisible();
      await page.evaluate(({ theme, mode }) => {
        document.documentElement.dataset.theme = theme;
        document.documentElement.dataset.mode = mode;
      }, { theme, mode });
      await expect(entry.locator("textarea").first()).toBeVisible();
      expect(await entry.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
      const path = testInfo.outputPath(`${surface}-${theme}-${mode}.png`);
      await page.screenshot({ path });
      await testInfo.attach(`${surface}-${theme}-${mode}`, { path, contentType: "image/png" });
      await page.setViewportSize({ width: 390, height: 844 });
      expect(await entry.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
      await page.screenshot({ path: testInfo.outputPath(`${surface}-${theme}-${mode}-narrow.png`) });
    }
  });
}

for (const surface of ["Home", "Quick Chat"] as const) {
  test(`${surface} preserves readable attachments and keyboard focus through recovery`, async ({ page }, testInfo) => {
    await seed(page);
    await page.addInitScript(() => localStorage.setItem("cave.quick-chat.last-familiar", "nova"));
    await page.goto(surface === "Home" ? "/?mode=home" : "/quick-chat");
    const composer = surface === "Home" ? page.locator(".home-composer-root") : page.locator(".quick-chat-overlay__composer");
    const input = surface === "Home" ? page.getByRole("textbox", { name: "Chat message" }) : page.getByRole("combobox", { name: "Message", exact: true });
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

test("Composer mode labels follow selection, hover and keyboard focus", async ({ page }) => {
  await seed(page);
  await page.goto("/?mode=home");
  const home = page.locator(".home-composer-root");
  const group = home.getByRole("tablist", { name: "Composer mode" });
  const chat = group.getByRole("tab", { name: "Chat" });
  const task = group.getByRole("tab", { name: "Task" });
  const plan = group.getByRole("tab", { name: "Plan" });
  const label = (name: string) => group.getByText(name, { exact: true });

  await expect(chat).toHaveAttribute("aria-selected", "true");
  await expect(label("Chat")).toBeVisible();
  await expect.poll(() => label("Chat").evaluate(el => el.clientWidth >= el.scrollWidth)).toBe(true);
  await expect(label("Task")).toBeHidden();
  if (await page.evaluate(() => matchMedia("(hover: hover)").matches)) {
    await expect(async () => {
      await task.hover();
      await expect(label("Task")).toBeVisible({ timeout: 500 });
    }).toPass({ timeout: 8000 });
    await expect(chat).toHaveAttribute("aria-selected", "true");
    await page.mouse.move(0, 0);
    await expect(label("Task")).toBeHidden();
  }
  await chat.focus();
  await page.keyboard.press("ArrowRight");
  await expect(task).toHaveAttribute("aria-selected", "true");
  await expect(task).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(plan).toHaveAttribute("aria-selected", "true");
  await expect(label("Plan")).toBeVisible();
  await expect(label("Chat")).toBeHidden();
  const radius = await home.getByRole("button", { name: "Composer actions" }).evaluate(el => getComputedStyle(el).borderRadius);
  await expect(group).toHaveCSS("border-radius", radius);
  await expect(home.getByRole("tabpanel", { name: "Plan" }).getByRole("textbox", { name: "Plan request" })).toBeVisible();
  const submit = home.getByRole("button", { name: "Draft plan" });
  await expect(submit).toBeDisabled();
  await expect(submit).toHaveAttribute("data-variant", "primary");
  await expect(submit).toHaveCSS("border-radius", radius);
  await page.keyboard.press("ArrowRight");
  await expect(chat).toBeFocused();
  await expect(chat).toHaveAttribute("aria-selected", "true");
});

test("an already-open Home preview keeps its radio segments aligned across a stylesheet update", async ({ page }) => {
  await seed(page);
  await page.goto("/?mode=home");
  const tabs = page.getByRole("tablist", { name: "Composer mode" });
  await expect(tabs.locator("svg")).toHaveCount(3);

  // Recreate the previous release's mounted markup with the current stylesheet.
  await tabs.evaluate(list => {
    const track = document.createElement("div");
    track.className = "hc-modes";
    track.setAttribute("role", "radiogroup");
    track.setAttribute("aria-label", "Previous composer markup");
    for (const tab of list.querySelectorAll("button")) {
      const label = document.createElement("label");
      label.className = "hc-mode";
      const radio = document.createElement("input");
      radio.type = "radio";
      radio.name = "previous-mode";
      const text = document.createElement("span");
      text.className = "hc-mode-label";
      text.textContent = tab.textContent;
      radio.checked = text.textContent === "Task";
      label.append(radio, tab.querySelector("svg")!.cloneNode(true), text);
      track.append(label);
    }
    list.after(track);
  });
  const group = page.getByRole("radiogroup", { name: "Previous composer markup" });
  const task = group.getByRole("radio", { name: "Task" });
  await expect(task).toBeChecked();
  await expect(task).toHaveCSS("opacity", "0");
  await expect(group.getByText("Chat", { exact: true })).toBeHidden();
  await expect(group.getByText("Task", { exact: true })).toBeVisible();
  await expect(group.getByText("Plan", { exact: true })).toBeHidden();
  const alignment = await group.locator("label").evaluateAll(labels => labels.map(el => {
    const box = el.getBoundingClientRect();
    return box.top + box.height / 2;
  }));
  expect(Math.max(...alignment) - Math.min(...alignment)).toBeLessThan(1);
});

async function holdClientScripts(page: Page) {
  const delayed = Promise.withResolvers<void>();
  await page.route(url => url.pathname.startsWith("/_next/static/chunks/") && url.pathname.endsWith(".js"), async route => {
    await delayed.promise;
    await route.continue();
  });
  return delayed.resolve;
}

test("Home opens the attachment menu on its first enabled click", async ({ page }) => {
  await seed(page);
  const resume = await holdClientScripts(page);
  const trigger = page.getByRole("button", { name: "Composer actions" });
  try {
    await page.goto("/?mode=home", { waitUntil: "commit" });
    const firstRun = page.getByRole("dialog", { name: "Set up Cave" });
    await expect(trigger.or(firstRun).first()).toBeVisible();
    if (await trigger.isVisible()) await expect(trigger).toBeDisabled();
  } finally {
    resume();
  }
  await trigger.click();
  await expect(page.getByRole("menuitem", { name: "Attach images, videos, or files" })).toBeVisible();
});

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
