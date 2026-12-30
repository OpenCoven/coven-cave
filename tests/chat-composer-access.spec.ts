import { installOfflineDaemon } from "./fixtures/daemon-connection";
import { expect, test, type Page } from "@playwright/test";
import { installCompletedFirstUse } from "./fixtures/first-use";

// These fixtures intercept writes and assert the requests that reach the page router.
test.use({ serviceWorkers: "block" });

const ISO = "2026-08-25T02:00:00.000Z";
const SESSION_ID = "composer-access";

async function setup(page: Page, sends: Array<Record<string, unknown>>, harness: "claude" | "codex" = "claude") {
  await page.addInitScript(() => {
    localStorage.setItem("cave:active-familiar", "nova");
    localStorage.setItem("cave:familiar:nova:last-surface", "chat");
    localStorage.setItem("cave:onboarding:dismissed", "1");
  });
  await page.route("**/api/familiars**", (route) =>
    route.fulfill({
      json: {
        ok: true,
        familiars: [{
          id: "nova",
          display_name: "Nova",
          harness,
          role: "Orchestrator",
          status: "active",
          icon: "ph:sparkle-fill",
        }],
      },
    }));
  await page.route("**/api/sessions/list**", (route) =>
    route.fulfill({
      json: {
        ok: true,
        sessions: [{
          id: SESSION_ID,
          title: "Composer access",
          status: "idle",
          project_root: "/tmp/coven-cave",
          harness,
          familiarId: "nova",
          model: "test",
          runtime: "local:/tmp/coven-cave",
          exit_code: null,
          archived_at: null,
          created_at: ISO,
          updated_at: ISO,
        }],
      },
    }));
  await page.route("**/api/projects**", (route) =>
    route.fulfill({
      json: {
        ok: true,
        projects: [{ id: "p1", name: "Coven Cave", root: "/tmp/coven-cave", access: "write" }],
      },
    }));
  await page.route("**/api/inbox**", route => route.fulfill({ json: { ok: true, items: [] } }));
  await page.route("**/api/chat/conversation/**", (route) =>
    route.request().method() === "GET"
      ? route.fulfill({
          json: {
            ok: true,
            conversation: {
              activeLeafId: "assistant-1",
              turns: [{
                id: "assistant-1",
                parentId: null,
                role: "assistant",
                text: "Choose the access level for the next request.",
                createdAt: ISO,
              }],
            },
          },
        })
      : route.fulfill({ json: { ok: true } }));
  await page.route("**/api/chat/send", (route) => {
    sends.push(route.request().postDataJSON() as Record<string, unknown>);
    return route.fulfill({
      contentType: "text/event-stream",
      body: 'data: {"type":"done"}\n\n',
    });
  });
  await installCompletedFirstUse(page, {
    familiarIds: ["nova"], actingFamiliarId: "nova", harness, seedWorkspaceScope: true,
    project: { id: "p1", name: "Coven Cave", root: "/tmp/coven-cave" },
  });
  await page.goto(`/?mode=chat#chat-${SESSION_ID}`, { waitUntil: "domcontentloaded" });
  await expect(page.getByTestId("chat-main").locator(".cave-composer-input")).toBeVisible({ timeout: 45_000 });
}

async function chooseAccess(page: Page, label: "Explore · read only" | "Build · full access", touch: boolean) {
  await page.getByTestId("chat-main").getByRole("button", { name: "Tools" }).click();
  const responseTrigger = page.getByRole("menuitem", { name: /Response options/ });
  if (touch) await responseTrigger.tap();
  else await responseTrigger.hover();
  const dialog = page.getByRole("dialog", { name: "Response options" });
  await expect(dialog).toBeVisible();
  const group = dialog.getByRole("radiogroup", { name: "Access" });
  const current = group.getByRole("radio", { checked: true });
  await current.press("Home");
  if (label.startsWith("Build")) await group.getByRole("radio", { checked: true }).press("ArrowRight");
  const selected = group.getByRole("radio", { name: label, exact: true });
  await expect(selected).toBeChecked();
  await expect(selected).toBeFocused();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
}

async function send(page: Page, prompt: string) {
  const main = page.getByTestId("chat-main");
  await main.locator(".cave-composer-input").fill(prompt);
  await main.getByRole("button", { name: "Send message" }).click();
}

test("Response options preserves Explore and Build permission payloads", { tag: "@composer-options" }, async ({ page, isMobile }) => {
  const sends: Array<Record<string, unknown>> = [];
  await setup(page, sends);

  await chooseAccess(page, "Explore · read only", isMobile);
  await send(page, "Inspect the repository.");
  await expect.poll(() => sends.find((entry) => entry.prompt === "Inspect the repository.")?.permissionMode)
    .toBe("read");

  await chooseAccess(page, "Build · full access", isMobile);
  await send(page, "Apply the focused patch.");
  await expect.poll(() => sends.find((entry) => entry.prompt === "Apply the focused patch.")?.permissionMode)
    .toBe("full");
});

test("connection fields retain the draft after a registry failure and retry once", { tag: "@composer-options" }, async ({ page, isMobile }) => {
  const registrations: unknown[] = [];
  await page.route("**/api/hosts*", async (route) => {
    if (route.request().method() !== "POST") {
      return route.fulfill({ json: { ok: true, hosts: [{ id: "local", kind: "local", label: "This machine" }] } });
    }
    registrations.push(route.request().postDataJSON());
    if (registrations.length === 1) return route.abort();
    return route.fulfill({ json: { ok: true } });
  });
  await setup(page, []);
  await page.getByTestId("chat-main").getByRole("button", { name: "Tools" }).click();
  const trigger = page.getByRole("menuitem", { name: /Response options/ });
  if (isMobile) await trigger.tap();
  else await trigger.hover();
  const options = page.getByRole("dialog", { name: "Response options" });
  await options.getByRole("button", { name: "Connect new host" }).click();
  const dialog = page.getByRole("dialog", { name: /Connect a new host/ });
  const host = dialog.getByRole("textbox", { name: "Host", exact: true });
  const directory = dialog.getByRole("textbox", { name: "Remote directory (optional)" });
  await expect(dialog.getByRole("button", { name: "Connect", exact: true })).toBeDisabled();
  await host.fill("staging");
  await directory.fill("/srv/work");
  await directory.press("Enter");
  await expect(dialog.getByRole("alert")).toContainText("Try again");
  await expect(host).toHaveAttribute("data-slot", "input");
  await expect(host).toHaveValue("staging");
  await expect(directory).toHaveValue("/srv/work");
  await dialog.getByRole("button", { name: "Connect", exact: true }).click();
  await expect(dialog).toBeHidden();
  expect(registrations).toEqual(Array(2).fill({ host: "staging", cwd: "/srv/work" }));
  await expect(page.getByTestId("chat-main").getByRole("button", { name: "Tools" })).toBeFocused();
});

test("mission feedback preserves keyboard ratings, multiple tags and correction notes", { tag: "@chat-feedback" }, async ({ page }) => {
  let saved: unknown;
  await page.route("**/api/auto-mode/feedback", (route) => {
    saved = route.request().postDataJSON();
    return route.fulfill({ json: { ok: true } });
  });
  await setup(page, []);
  await page.evaluate((sessionId) => {
    localStorage.setItem(`cave:auto-mission:${sessionId}`, JSON.stringify({
      mission: "Review the draft", familiarId: "nova", completedAt: new Date().toISOString(),
      outcome: "done", feedbackPending: true,
    }));
    window.dispatchEvent(new CustomEvent("cave:auto-mission-changed", { detail: { sessionId } }));
  }, SESSION_ID);
  const dialog = page.getByRole("dialog", { name: /Auto mission/ });
  const rating = dialog.getByRole("radiogroup", { name: "Rating, 1 to 5 stars" });
  await expect(rating.getByRole("radio", { checked: true })).toHaveCount(0);
  await dialog.getByRole("button", { name: "Save feedback" }).click();
  await expect(dialog.getByRole("alert")).toContainText("Pick a rating");
  await rating.getByRole("radio", { name: "1 star", exact: true }).press("Home");
  await rating.getByRole("radio", { name: "1 star", exact: true }).press("ArrowRight");
  await expect(rating.getByRole("radio", { name: "2 stars" })).toBeChecked();
  await expect(dialog.getByRole("alert")).toHaveCount(0);
  const surfaceAlpha = await dialog.evaluate((element) => {
    const context = document.createElement("canvas").getContext("2d")!;
    context.fillStyle = getComputedStyle(element).backgroundColor;
    context.fillRect(0, 0, 1, 1);
    return context.getImageData(0, 0, 1, 1).data[3];
  });
  expect(surfaceAlpha).toBe(255);
  for (const name of ["Clear summary", "Left it unfinished"]) {
    const tag = dialog.getByRole("button", { name });
    await tag.click();
    await expect(tag).toHaveAttribute("aria-pressed", "true");
  }
  await dialog.getByRole("textbox", { name: "What should it do differently?" }).fill("Check the citations.");
  await dialog.getByRole("button", { name: "Save feedback" }).click();
  await expect(dialog).toBeHidden();
  expect(saved).toEqual({ familiarId: "nova", mission: "Review the draft", rating: 2,
    liked: "Clear summary", disliked: "Left it unfinished — Check the citations.", freeform: "" });
});

test("attachments remain removable after picker, drop and paste, without consuming the draft", async ({ page }, testInfo) => {
  const sends: Array<Record<string, unknown>> = [];
  await setup(page, sends);
  const chat = page.getByTestId("chat-main");
  const draft = chat.locator(".cave-composer-input");
  // Live messages clear after 250ms. Record mutations before acting so a
  // slow browser cannot miss a correct announcement between assertions.
  const announcements = await page.evaluateHandle(() => {
    const region = document.querySelector('div.sr-only[role="status"][aria-live="polite"]');
    if (!region) throw new Error("Polite announcement region is missing");
    const messages: string[] = [];
    new MutationObserver(() => {
      if (region.textContent) messages.push(region.textContent);
    }).observe(region, { childList: true, subtree: true, characterData: true });
    return messages;
  });
  await draft.fill("Keep this draft while attaching evidence.");
  await chat.locator('input[type="file"]').setInputFiles({
    name: "picked.txt", mimeType: "text/plain", buffer: Buffer.from("Picked evidence"),
  });
  await expect(chat.getByRole("button", { name: "Remove picked.txt", exact: true })).toBeVisible();
  await expect(draft).toBeFocused();
  await expect.poll(() => announcements.jsonValue()).toContain("Attached 1 file.");
  for (const kind of ["drop", "paste"] as const) {
    await draft.evaluate((element, method) => {
      const data = new DataTransfer();
      data.items.add(new File([`${method} evidence`], `${method}.txt`, { type: "text/plain" }));
      element.dispatchEvent(method === "paste"
        ? new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData: data })
        : new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: data }));
    }, kind);
    await expect(chat.getByRole("button", { name: `Remove ${kind}.txt`, exact: true })).toBeVisible();
  }
  const remove = chat.getByRole("button", { name: "Remove picked.txt", exact: true });
  const touch = await page.evaluate(() => matchMedia("(pointer: coarse)").matches);
  const target = await remove.boundingBox();
  expect(target!.width).toBeGreaterThanOrEqual(touch ? 44 : 24);
  expect(target!.height).toBeGreaterThanOrEqual(touch ? 44 : 24);
  await page.screenshot({ path: testInfo.outputPath("attachments.png") });
  await remove.click();
  await expect(chat.getByRole("button", { name: "Remove picked.txt", exact: true })).toHaveCount(0);
  await expect(draft).toBeFocused();
  await expect.poll(() => announcements.jsonValue()).toContain("Removed picked.txt.");
  await expect(draft).toHaveValue("Keep this draft while attaching evidence.");
  expect(sends).toHaveLength(0);
  await chat.getByRole("button", { name: "Send message", exact: true }).click();
  await expect.poll(() => sends.length).toBe(1);
  expect(sends[0].attachments).toEqual(expect.arrayContaining([
    expect.objectContaining({ name: "drop.txt", text: "drop evidence" }),
    expect.objectContaining({ name: "paste.txt", text: "paste evidence" }),
  ]));
  expect(sends[0].attachments).toHaveLength(2);
});


for (const width of [1280, 390]) {
  test(`attachment read failures remain actionable without losing the draft at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    const sends: Array<Record<string, unknown>> = [];
    await installOfflineDaemon(page);
    await setup(page, sends);
    const status = page.getByRole("button", { name: /^Connection status — Daemon offline/ });
    await expect(status).toHaveAttribute("aria-expanded", "false");
    await expect(status.locator("svg")).toBeVisible();
    // On desktop the control sits at the foot of the sidebar (#7002). The
    // collapsed icon strip has room for the icon only; the name is unchanged.
    const inIconStrip = await status.evaluate((el) => el.closest(".shell-compact-nav") !== null);
    await expect(status.getByText("Connection", { exact: true })).toBeVisible({ visible: width >= 1024 && !inIconStrip });
    await page.evaluate(() => {
      const slice = File.prototype.slice;
      File.prototype.slice = function(...args) {
        const blob = slice.apply(this, args);
        if (this.name === "unreadable.txt") {
          blob.text = async () => { throw new Error("Synthetic read failure"); };
        }
        return blob;
      };
    });
    const chat = page.getByTestId("chat-main");
    const draft = chat.locator(".cave-composer-input");
    await draft.fill("Keep my draft and the readable file.");
    await chat.locator('input[type="file"]').setInputFiles([
      { name: "readable.txt", mimeType: "text/plain", buffer: Buffer.from("Good evidence") },
      { name: "unreadable.txt", mimeType: "text/plain", buffer: Buffer.from("Bad evidence") },
    ]);
    const feedback = chat.locator(".composer-attachment-feedback");
    await expect(feedback).toContainText("unreadable.txt couldn't be read. Choose it again.");
    await expect(chat.getByRole("button", { name: "Remove readable.txt", exact: true })).toBeVisible();
    await expect(chat.getByRole("button", { name: "Remove unreadable.txt", exact: true })).toHaveCount(0);
    await expect(draft).toHaveValue("Keep my draft and the readable file.");
    expect(await feedback.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await feedback.getByRole("button", { name: "Dismiss attachment notice" }).click();
    await expect(draft).toBeFocused();
    await expect(feedback).toHaveCount(0);
    const sendButton = chat.getByRole("button", { name: "Send message", exact: true });
    await expect.poll(() => sendButton.evaluate(button => {
      const box = button.getBoundingClientRect();
      return button.contains(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2));
    })).toBe(true);
    await sendButton.click();
    await expect.poll(() => sends.length).toBe(1);
    expect(sends[0].attachments).toEqual([expect.objectContaining({ name: "readable.txt", text: "Good evidence" })]);
    const dock = chat.locator(".cave-composer-shell");
    const top = await dock.evaluate(element => element.getBoundingClientRect().top);
    await status.click();
    await page.getByRole("dialog", { name: "Connection status" }).getByRole("button", { name: "Dismiss", exact: true }).click();
    await expect(status).toHaveCount(0);
    expect(await dock.evaluate(element => element.getBoundingClientRect().top)).toBeCloseTo(top, 0);
  });
}

test("oversized attachments are explained and pending reads block send until capture finishes", { tag: "@composer-submit" }, async ({ page }) => {
  const sends: Array<Record<string, unknown>> = [];
  await setup(page, sends);
  const chat = page.getByTestId("chat-main");
  const draft = chat.locator(".cave-composer-input");
  await draft.fill("Read this evidence.");
  await draft.evaluate(element => {
    const data = new DataTransfer();
    data.items.add(new File([new Uint8Array(6 * 1024 * 1024)], "oversized.png", { type: "image/png" }));
    element.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: data }));
  });
  await expect(chat.locator(".composer-attachment-feedback")).toContainText("oversized.png is too large. Choose a smaller file.");
  await expect(chat.getByRole("button", { name: "Remove oversized.png", exact: true })).toHaveCount(0);
  await page.evaluate(() => {
    const slice = File.prototype.slice;
    File.prototype.slice = function(...args) {
      const blob = slice.apply(this, args);
      blob.text = () => new Promise(resolve => {
        window.addEventListener("release-attachment-read", () => resolve("Slow evidence"), { once: true });
      });
      return blob;
    };
  });
  await chat.locator('input[type="file"]').setInputFiles({ name: "slow.txt", mimeType: "text/plain", buffer: Buffer.from("Slow evidence") });
  await expect(chat.getByRole("status").filter({ hasText: "Reading attachments…" })).toBeVisible();
  await expect(chat.getByRole("button", { name: "Send message", exact: true })).toBeDisabled();
  await draft.press("Enter");
  expect(sends).toHaveLength(0);
  await expect(draft).toHaveValue("Read this evidence.");
  await page.evaluate(() => window.dispatchEvent(new Event("release-attachment-read")));
  await expect(chat.getByRole("button", { name: "Remove slow.txt", exact: true })).toBeVisible();
  await expect(chat.getByRole("button", { name: "Send message", exact: true })).toBeEnabled();
});

test("a stop phrase cancels a streaming response while an attachment is still reading", { tag: "@composer-submit" }, async ({ page }) => {
  await setup(page, []);
  const stops: unknown[] = [];
  await page.route("**/api/chat/stop", route => {
    stops.push(route.request().postDataJSON());
    return route.fulfill({ json: { ok: true, stopped: true } });
  });
  await page.evaluate(() => {
    const originalFetch = window.fetch;
    window.fetch = async (...args) => {
      if (String(args[0]) === "/api/chat/send") {
        return new Response(new ReadableStream({
          start(controller) {
            controller.enqueue(new TextEncoder().encode('data: {"type":"text","text":"Working…"}\n\n'));
            args[1]?.signal?.addEventListener("abort", () => controller.error(new DOMException("Stopped", "AbortError")), { once: true });
          },
        }), { headers: { "content-type": "text/event-stream" } });
      }
      return originalFetch(...args);
    };
    const slice = File.prototype.slice;
    File.prototype.slice = function(...args) {
      const blob = slice.apply(this, args);
      blob.text = () => new Promise(resolve => {
        window.addEventListener("release-attachment-read", () => resolve("Slow evidence"), { once: true });
      });
      return blob;
    };
  });
  const chat = page.getByTestId("chat-main");
  const draft = chat.locator(".cave-composer-input");
  await draft.fill("Start the response.");
  await chat.getByRole("button", { name: "Send message", exact: true }).click();
  await expect(chat.getByRole("button", { name: "Cancel response", exact: true })).toBeVisible();
  await chat.locator('input[type="file"]').setInputFiles({ name: "slow.txt", mimeType: "text/plain", buffer: Buffer.from("Slow evidence") });
  await expect(chat.getByRole("status").filter({ hasText: "Reading attachments…" })).toBeVisible();
  await draft.fill("stop");
  await draft.press("Enter");
  await expect.poll(() => stops.length).toBe(1);
  await expect(draft).toHaveValue("");
  await page.evaluate(() => window.dispatchEvent(new Event("release-attachment-read")));
  await expect(chat.getByRole("button", { name: "Remove slow.txt", exact: true })).toBeVisible();
});

test("queued follow-ups can be removed and reordered before automatic delivery", { tag: "@composer-submit" }, async ({ page }) => {
  await setup(page, []);
  const sends: Array<Record<string, unknown>> = [];
  let releaseFirst!: () => void;
  const firstResponse = new Promise<void>(resolve => { releaseFirst = resolve; });
  await page.route("**/api/chat/send", async route => {
    sends.push(route.request().postDataJSON());
    const index = sends.length;
    if (index === 1) await firstResponse;
    await route.fulfill({
      contentType: "text/event-stream",
      body: [
        { kind: "assistant_chunk", text: `Response ${index}` },
        { kind: "done", sessionId: SESSION_ID, persistedTurnId: `queued-response-${index}` },
      ].map(event => `data: ${JSON.stringify(event)}\n\n`).join(""),
    });
  });
  const chat = page.getByTestId("chat-main");
  const draft = chat.locator(".cave-composer-input");
  const send = chat.getByRole("button", { name: "Send message", exact: true });
  await draft.focus();
  await expect(send).toBeDisabled();
  await expect(send).toHaveAttribute("data-variant", "primary");
  await draft.fill("Start the first response.");
  await send.click();
  await expect.poll(() => sends.length).toBe(1);
  const stop = chat.getByRole("button", { name: "Cancel response", exact: true });
  await expect(stop).toHaveAttribute("data-variant", "destructive");
  await expect(stop).toHaveAttribute("aria-keyshortcuts", "Escape");
  for (const prompt of ["Follow-up A", "Follow-up B", "Discard this follow-up"]) {
    await draft.fill(prompt);
    await chat.getByRole("button", { name: "Queue message", exact: true }).click();
  }
  const queue = chat.getByRole("group", { name: "Queued messages" });
  await expect(queue.locator(".cave-composer-queue__chip")).toHaveCount(3);
  await queue.locator(".cave-composer-queue__chip").filter({ hasText: "Discard this follow-up" }).getByRole("button", { name: "Remove queued message" }).click();
  await queue.locator(".cave-composer-queue__chip").filter({ hasText: "Follow-up B" }).getByRole("button", { name: "Send queued message next" }).click();
  await expect(queue.locator(".cave-composer-queue__chip").first()).toContainText("Follow-up B");
  expect(sends).toHaveLength(1);
  releaseFirst();
  await expect.poll(() => sends.map(entry => entry.prompt)).toEqual(["Start the first response.", "Follow-up B", "Follow-up A"]);
  await expect(queue).toHaveCount(0);
  await expect(draft).toHaveValue("");
});

test("linking a task filters the board and preserves the search after a rejected write @canonical-search", async ({ page, isMobile }) => {
  const card = { id: "search-result", title: "Review the navigation", status: "inbox", priority: "medium", notes: "", labels: [], cwd: "/tmp/coven-cave" };
  const requests: unknown[] = [];
  await page.route("**/api/board", route => route.fulfill({ json: { ok: true, cards: [card, { ...card, id: "second", title: "Archive old drafts" }] } }));
  await page.route("**/api/board/search-result", route => {
    requests.push(route.request().postDataJSON());
    return requests.length === 1
      ? route.fulfill({ status: 409, json: { ok: false, error: "Task changed. Try again." } })
      : route.fulfill({ json: { ok: true, card: { ...card, sessionId: SESSION_ID } } });
  });
  await setup(page, []);
  await page.getByTestId("chat-main").getByRole("button", { name: "Tools" }).click();
  const linked = page.getByRole("menuitem", { name: "Add from GitHub" });
  if (isMobile) await linked.tap();
  else await linked.hover();
  await page.getByRole("menuitem", { name: "Link a task to this chat" }).click();
  const picker = page.getByRole("dialog", { name: "Link a task to this chat" });
  const search = picker.getByRole("searchbox", { name: "Search tasks to link" });
  await expect(search).toBeFocused();
  await search.fill("navigation");
  const result = picker.getByRole("button", { name: /Review the navigation/ });
  await expect(picker.getByRole("button", { name: /Archive old drafts/ })).toHaveCount(0);
  await result.click();
  await expect(picker.getByText("Task changed. Try again.")).toBeVisible();
  await expect(search).toHaveValue("navigation");
  await result.click();
  await expect(picker).toHaveCount(0);
  expect(requests).toEqual([{ sessionId: SESSION_ID }, { sessionId: SESSION_ID }]);
});

for (const harness of ["claude", "codex"] as const) {
  test(`selects the ${harness} API key for the next Chat send`, async ({ page, isMobile }) => {
    const sends: Array<Record<string, unknown>> = [];
    await page.route("**/api/chat/model-state**", route => route.fulfill({
      json: { ok: true, state: {
        familiarId: "nova", runtime: null, harness, effectiveModel: "test",
        source: "runtime-default", applicationState: "saved", reason: "Fixture runtime",
      } },
    }));
    await setup(page, sends, harness);
    await page.getByTestId("chat-main").getByRole("button", { name: "Tools" }).click();
    const trigger = page.getByRole("menuitem", { name: /Response options/ });
    if (isMobile) await trigger.tap();
    else await trigger.hover();
    const group = page.getByRole("radiogroup", { name: "Authentication" });
    const selected = group.getByRole("radio", { name: harness === "claude" ? "Anthropic API key" : "OpenAI API key" });
    await group.getByRole("radio", { name: "Runtime sign-in" }).press("End");
    await expect(selected).toBeFocused();
    await expect(selected).toBeChecked();
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await send(page, "Check the selected authentication mode");
    await expect.poll(() => sends.at(-1)?.credentialMode).toBe("api-key");
  });
}

test("Unrestricted needs a confirmation, stays in one chat and returns to Build", async ({ page, isMobile }) => {
  // A phone opens Cave through another address, which has its own unit test.
  test.skip(isMobile, "Unrestricted works only on the computer Cave runs on");
  const sends: Array<Record<string, unknown>> = [];
  const headers: Array<string | undefined> = [];
  page.on("request", request => {
    if (request.url().endsWith("/api/chat/send")) headers.push(request.headers()["x-cave-unrestricted"]);
  });
  await setup(page, sends, "codex");
  const main = page.getByTestId("chat-main");
  const banner = main.getByRole("group", { name: "Unrestricted access" });
  const question = page.getByRole("dialog", { name: "Turn on Unrestricted for Nova?" });
  const option = page.getByRole("radio", { name: "Unrestricted (YOLO)", exact: true });
  const ask = async () => {
    await main.getByRole("button", { name: "Tools" }).click();
    await page.getByRole("menuitem", { name: /Response options/ }).hover();
    await option.click();
    await expect(question).toContainText("including Cave’s private data");
    await expect(question.getByRole("button", { name: "Cancel" })).toBeFocused();
  };
  // This fixture starts in Explore.
  await chooseAccess(page, "Build · full access", false);
  await ask();
  await question.getByRole("button", { name: "Cancel" }).click();
  await expect(question).toBeHidden();
  await expect(banner).toBeHidden();
  await send(page, "cancelled");
  await expect.poll(() => sends[0]?.permissionMode).toBe("full");

  await ask();
  await question.getByRole("button", { name: "Turn on Unrestricted" }).click();
  await expect(banner).toContainText("Nova can run any command");
  // A half-screen window is still this computer, so it stays on.
  await page.setViewportSize({ width: 760, height: 900 });
  await expect(banner).toBeVisible();
  await page.setViewportSize({ width: 1280, height: 720 });
  await send(page, "confirmed");
  await expect.poll(() => sends[1]?.permissionMode).toBe("unrestricted");
  await expect(banner).toBeVisible();

  await banner.getByRole("button", { name: "Return to Build" }).click();
  await expect(banner).toBeHidden();
  await send(page, "restored");
  await expect.poll(() => sends[2]?.permissionMode).toBe("full");
  expect(headers).toEqual([undefined, "codex", undefined]);

  // Nothing about it is saved: a reload starts in Build.
  await ask();
  await question.getByRole("button", { name: "Turn on Unrestricted" }).click();
  await expect(banner).toBeVisible();
  await page.reload();
  await expect(main.getByRole("button", { name: "Tools" })).toBeVisible();
  await expect(banner).toBeHidden();
});
