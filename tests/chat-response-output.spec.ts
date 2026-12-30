import { expect, test, type Locator, type Page } from "@playwright/test";
import { installCompletedFirstUse } from "./fixtures/first-use";

test.use({ serviceWorkers: "block" });

const ISO = "2026-08-10T12:00:00.000Z";
const PROJECT = { id: "response-project", name: "Response project", root: "/tmp/coven-cave", access: "write" };

const SESSIONS = [
  {
    id: "s-response-complete",
    title: "Response output",
    status: "idle",
    project_root: "/tmp/coven-cave",
    harness: "claude",
    familiarId: "nova",
    model: "test",
    runtime: "local:/tmp/coven-cave",
    exit_code: null,
    archived_at: null,
    created_at: ISO,
    updated_at: ISO,
  },
  {
    id: "s-response-error",
    title: "Interrupted output",
    status: "idle",
    project_root: "/tmp/coven-cave",
    harness: "claude",
    familiarId: "nova",
    model: "test",
    runtime: "local:/tmp/coven-cave",
    exit_code: null,
    archived_at: null,
    created_at: ISO,
    updated_at: ISO,
  },
  {
    id: "s-response-wide",
    title: "Wide output",
    status: "idle",
    project_root: "/tmp/coven-cave",
    harness: "claude",
    familiarId: "nova",
    model: "test",
    runtime: "local:/tmp/coven-cave",
    exit_code: null,
    archived_at: null,
    created_at: ISO,
    updated_at: ISO,
  },
];

const WIDE_MARKDOWN = `Here is the plan.

\`\`\`ts
// The reply column fills the pane, so the line must outrun a 2400px window too.
const reallyLongIdentifierThatShouldScrollHorizontallyInsideTheCodeBlockAndNotBreakThePageLayoutEvenOnADesktopWideColumn${"AndKeepsGoing".repeat(24)} = await reconcileServeRoutes();
\`\`\`

| Column A | Column B | Column C | Column D | Column E | Column F | Column G |
| --- | --- | --- | --- | --- | --- | --- |
| a long cell value here | another long cell value | third long cell value | fourth value that is long | fifth long value | sixth long value | seventh long value |

See https://github.com/OpenCoven/coven-cave/pull/5465/files#diff-${"a".repeat(160)}`;

const COMPLETE_MARKDOWN = `[READY]

The response stays readable and stable while preserving the familiar's authored content.

## Recommendation

- Render **bold**, _italics_, [[READY]](https://example.com/status), and \`threads-dgg\`.
- Keep supporting details beneath the primary conclusion.

Use \`[READY]\` literally in code, while standalone [REVIEW] and [BLOCKED] tokens become badges.

${Array.from(
  { length: 32 },
  (_, index) => `Supporting detail ${index + 1} keeps the transcript scrollable.`,
).join("\n\n")}

<coven:skill name="brainstorming" stage="done" note="Mapped the response structure" />
<coven:skill name="verification-before-completion" stage="running" note="Checking the rendered result" />
`;

async function setup(page: Page, wideReply = WIDE_MARKDOWN) {
  await page.addInitScript(() => {
    localStorage.setItem("cave:active-familiar", "nova");
    localStorage.setItem("cave:familiar:nova:last-surface", "chat");
    localStorage.setItem("cave:onboarding:dismissed", "1");
    localStorage.setItem("cave:shell:min-applied:cave.shell.widths.v3", "1");
    localStorage.setItem("cave:shell:min-applied:cave.shell.widths.v3.two-pane", "1");
  });
  await page.route("**/api/familiars**", (route) =>
    route.fulfill({
      json: {
        ok: true,
        familiars: [
          {
            id: "nova",
            display_name: "Nova",
            role: "Orchestrator",
            status: "active",
            icon: "ph:sparkle-fill",
          },
        ],
      },
    }),
  );
  await page.route("**/api/sessions/list**", (route) =>
    route.fulfill({ json: { ok: true, sessions: SESSIONS } }),
  );
  await page.route("**/api/chat/conversation/**", (route) => {
    const url = route.request().url();
    if (url.includes("s-response-wide")) {
      return route.fulfill({
        json: {
          ok: true,
          conversation: {
            activeLeafId: "a-wide",
            turns: [
              { id: "u-wide", parentId: null, role: "user", text: "Show wide output", createdAt: ISO },
              { id: "a-wide", parentId: "u-wide", role: "assistant", text: wideReply, createdAt: ISO },
            ],
          },
        },
      });
    }
    const error = url.includes("s-response-error");
    const userId = error ? "u-error" : "u-complete";
    const assistantId = error ? "a-error" : "a-complete";
    return route.fulfill({
      json: {
        ok: true,
        conversation: {
          activeLeafId: assistantId,
          turns: [
            {
              id: userId,
              parentId: null,
              role: "user",
              text: error ? "Show interrupted output" : "Show response output",
              createdAt: ISO,
            },
            {
              id: assistantId,
              parentId: userId,
              role: "assistant",
              text: error
                ? "The provider returned a useful partial answer before the connection ended."
                : COMPLETE_MARKDOWN,
              isError: error,
              createdAt: ISO,
            },
          ],
        },
      },
    });
  });
  await installCompletedFirstUse(page, { project: PROJECT, familiarIds: ["nova"], actingFamiliarId: "nova", permissionMode: "full", harness: "claude" });
}

test("completed assistant responses render editorial Markdown and accessible controls", async ({
  page,
}) => {
  await setup(page);
  await page.goto("/?mode=chat#chat-s-response-complete", { waitUntil: "domcontentloaded" });

  const bubble = page.locator('.cave-bubble-assistant[data-state="complete"]').last();
  await expect(bubble.getByText("The response stays readable and stable")).toBeVisible({
    timeout: 30_000,
  });
  await expect(bubble.locator(".cave-response-status")).toHaveCount(3);
  await expect(bubble.locator(".cave-response-lead")).toContainText(
    "The response stays readable and stable",
  );
  await expect(bubble.locator("code").filter({ hasText: "[READY]" })).toHaveCount(1);
  await expect(bubble.locator("code .cave-response-status")).toHaveCount(0);
  await expect(bubble.locator('a[href="https://example.com/status"]')).toContainText("[READY]");
  await expect(
    bubble.locator('a[href="https://example.com/status"] .cave-response-status'),
  ).toHaveCount(0);
  await expect(bubble.locator(".cave-response-status").first()).not.toHaveAttribute(
    "role",
    "status",
  );
  await expect(bubble.getByText("threads-dgg")).toBeVisible();
  const prose = bubble.locator(".streaming-turn-prose");
  await expect(prose.locator("strong")).toContainText("bold");
  await expect(prose.locator("em")).toContainText("italics");

  // Under the default "Full" reading width the reply fills its bubble (#6318).
  const { frameWidth, bubbleWidth } = await bubble.locator(".cave-response-frame").evaluate(
    (element) => ({
      frameWidth: element.getBoundingClientRect().width,
      bubbleWidth: element.closest(".cave-bubble-assistant")!.getBoundingClientRect().width,
    }),
  );
  expect(Math.abs(frameWidth - bubbleWidth)).toBeLessThanOrEqual(1);

  await bubble.hover();
  await expect(
    bubble.getByRole("button", { name: "Copy completed response" }),
  ).toBeVisible();
  await expect(bubble.getByRole("button", { name: "Retry response" })).toBeVisible();
  await expect(bubble.getByRole("button", { name: "Retry response" })).toHaveText("Retry");
  const collapse = bubble.getByRole("button", { name: "Collapse", exact: true });
  await expect(collapse).toHaveAttribute("data-slot", "button");
  await collapse.click();
  await expect(bubble.getByText("Response collapsed")).toBeVisible();
  await bubble.getByRole("button", { name: "Expand", exact: true }).click();

  await bubble.getByRole("button", { name: "More response actions" }).click();
  await expect(page.getByRole("menuitem", { name: "Open reader" })).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "Read aloud" })).toBeVisible();
  await expect(page.getByRole("menuitemradio", { name: "Good response" })).toHaveAttribute(
    "aria-checked",
    "false",
  );
});

test("reply and edit keep the transcript actions reachable and preserve an existing draft", async ({ page, isMobile }) => {
  await setup(page);
  await page.goto("/?mode=chat#chat-s-response-complete", { waitUntil: "domcontentloaded" });

  const main = page.getByTestId("chat-main");
  const reply = main.getByRole("button", { name: "Reply to message", exact: true });
  const edit = main.getByRole("button", { name: "Edit message", exact: true });
  const composer = main.getByRole("textbox", { name: "Message", exact: true });
  await expect(reply).toBeEnabled({ timeout: 30_000 });
  if (isMobile) {
    const minSize = await edit.evaluate((button) => parseFloat(getComputedStyle(button).getPropertyValue("--touch-target")));
    const box = await edit.boundingBox();
    expect(box?.width).toBeGreaterThanOrEqual(minSize);
    expect(box?.height).toBeGreaterThanOrEqual(minSize);
    await reply.tap();
  } else {
    await reply.focus();
    await expect(reply).toBeFocused();
    await reply.press("Enter");
  }
  await expect(main.getByRole("button", { name: "Cancel reply" })).toBeVisible();
  await main.getByRole("button", { name: "Cancel reply" }).click();
  await edit.focus();
  await edit.press("Enter");
  await expect(composer).toHaveValue("Show response output");
  await composer.fill("Keep my draft");
  await edit.click();
  await expect(composer).toHaveValue("Keep my draft");
  await expect(main.getByRole("button", { name: "Read response aloud", includeHidden: true })).toHaveCount(0);
});

test("dismissing a reflection error leaves the active conversation and draft intact", async ({ page, isMobile }) => {
  // Reflection starts in the wide header. Its error can outlive a viewport resize.
  const originalViewport = page.viewportSize();
  if (isMobile) await page.setViewportSize({ width: 1100, height: 800 });
  await setup(page);
  await page.route("**/api/chat/generate/enhance", (route) => route.fulfill({ status: 503, body: "" }));
  await page.goto("/?mode=chat#chat-s-response-complete", { waitUntil: "domcontentloaded" });
  const main = page.getByTestId("chat-main");
  await expect(main.getByText("Show response output", { exact: true })).toBeVisible({ timeout: 30_000 });
  const composer = main.getByRole("textbox", { name: "Message", exact: true });
  await composer.fill("Keep this draft");
  const options = main.getByRole("button", { name: "Session options", exact: true });
  await options.press("ArrowDown");
  const menu = page.getByRole("menu", { name: "Chat options", exact: true });
  const items = menu.getByRole("menuitem").or(menu.getByRole("menuitemcheckbox"));
  await expect(items.first()).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(items.last()).toBeFocused();
  await page.keyboard.press("Home");
  await expect(items.first()).toBeFocused();
  await page.keyboard.press("End");
  await expect(items.last()).toBeFocused();
  await menu.getByRole("menuitem", { name: "Reflect on this thread" }).click();
  const alert = main.getByRole("alert").filter({ hasText: "chat bridge 503" });
  await expect(alert).toBeVisible();
  if (isMobile && originalViewport) await page.setViewportSize(originalViewport);
  await alert.getByRole("button", { name: "Dismiss reflection error" }).press("Enter");
  await expect(alert).toHaveCount(0);
  await expect(composer).toHaveValue("Keep this draft");
  await expect(main.getByText("Show response output", { exact: true })).toBeVisible();
});

test("wide code, tables and URLs scroll inside the reply instead of widening it", async ({ page }) => {
  await setup(page);
  await page.goto("/?mode=chat#chat-s-response-wide", { waitUntil: "domcontentloaded" });

  const bubble = page.locator('.cave-bubble-assistant[data-state="complete"]').last();
  await expect(bubble.getByText("Here is the plan.")).toBeVisible({ timeout: 30_000 });
  // An auto-sized grid track grew to the widest child, so the reply ran past
  // its column and the overflow was clipped instead of scrolling (#5527).
  const fits = await bubble.evaluate((element) => {
    const column = element.getBoundingClientRect();
    const md = element.querySelector(".streaming-turn-prose .cave-md")?.getBoundingClientRect();
    const pre = element.querySelector("pre");
    const scroller = element.querySelector(".cave-table-scroll") ?? element.querySelector("table");
    return {
      mdInside: Boolean(md) && md!.right <= column.right + 1,
      preScrolls: Boolean(pre) && pre!.scrollWidth > pre!.clientWidth,
      tableContained: Boolean(scroller) && scroller!.getBoundingClientRect().right <= column.right + 1,
    };
  });
  expect(fits).toEqual({ mdInside: true, preScrolls: true, tableContained: true });
});

test("interrupted responses preserve partial text and keep Retry visible", async ({ page }) => {
  await setup(page);
  await page.goto("/?mode=chat#chat-s-response-error", { waitUntil: "domcontentloaded" });

  const bubble = page.locator('.cave-bubble-assistant[data-state="error"]').last();
  await expect(bubble.getByText("The provider returned a useful partial answer")).toBeVisible({
    timeout: 30_000,
  });
  await expect(bubble.getByText("Response interrupted")).toBeVisible();
  await expect(bubble.getByRole("button", { name: "Retry response" })).toBeVisible();
});

test("settled run activity opens the complete skill record and restores focus", async ({ page }) => {
  await setup(page);
  await page.goto("/?mode=chat#chat-s-response-complete", { waitUntil: "domcontentloaded" });
  const activity = page.getByRole("button", { name: "Run activity", exact: true });
  await expect(activity).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText("Mapped the response structure")).toHaveCount(0);
  await activity.click();
  const dialog = page.getByRole("dialog", { name: "Run skills" });
  await expect(dialog.getByRole("heading", { name: "Run skills" })).toBeVisible();
  await expect(dialog.getByText("Mapped the response structure", { exact: true })).toBeVisible();
  await expect(dialog.getByText("verification-before-completion", { exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(activity).toBeFocused();
});

test("reading older output retains the same visible composer", async ({ page }) => {
  await setup(page);
  await page.goto("/?mode=chat#chat-s-response-complete", { waitUntil: "domcontentloaded" });

  const mainChat = page.getByTestId("chat-main");
  const transcript = mainChat.locator(".cave-chat-transcript");
  const composer = mainChat.locator(".cave-composer-dock");
  await expect(composer).toBeVisible({ timeout: 30_000 });
  const originalComposer = await composer.elementHandle();
  await transcript.hover();
  await page.mouse.wheel(0, -900);
  await expect(mainChat.getByRole("button", { name: "Latest" })).toBeVisible();
  await expect(composer).toBeVisible();
  expect(await composer.evaluate((element, original) => element === original, originalComposer)).toBe(true);
  // #6927 item 14: Latest centres on the reading column (the composer shell is
  // centred on the same column), clear of tool blocks' right-edge controls.
  const centreX = async (locator: typeof composer) => {
    const rect = await locator.boundingBox();
    if (!rect) throw new Error("element has no box");
    return rect.x + rect.width / 2;
  };
  const latestCentre = await centreX(mainChat.getByRole("button", { name: "Latest" }));
  const columnCentre = await centreX(mainChat.locator(".cave-composer-shell").first());
  expect(Math.abs(latestCentre - columnCentre), "Latest centres on the reading column").toBeLessThanOrEqual(2);
  // Failed drops remain recoverable while reading earlier output, without
  // replacing the persistent composer or losing its focus-return destination.
  await mainChat.locator(".cave-chat-linear").evaluate(element => {
    const data = new DataTransfer();
    data.items.add(new File([new Uint8Array(6 * 1024 * 1024)], "oversized.png", { type: "image/png" }));
    element.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: data }));
  });
  await expect(mainChat.getByRole("region", { name: "Attachment notice" })).toContainText("oversized.png is too large");
  await mainChat.getByRole("button", { name: "Dismiss attachment notice" }).click();
  await expect(composer).toBeVisible();
  expect(await composer.evaluate((element, original) => element === original, originalComposer)).toBe(true);
  await expect(mainChat.getByRole("textbox", { name: "Message", exact: true })).toBeFocused();
  await mainChat.getByRole("button", { name: "Latest" }).click();
  await expect(composer).toBeVisible();
  expect(await composer.evaluate((element, original) => element === original, originalComposer)).toBe(true);
});

test("the header archive button sends one archive mutation and leaves the session", async ({
  page,
}) => {
  // Below 768px the header folds its session actions away; a phone archives
  // from the chat list row it lands on (chat-list.tsx).
  test.skip((page.viewportSize()?.width ?? 1280) < 768, "phone header has no session actions");
  await setup(page);
  let archiveRequests = 0;
  await page.route("**/api/sessions/s-response-complete", async (route) => {
    if (route.request().method() !== "PATCH") {
      await route.fallback();
      return;
    }
    archiveRequests += 1;
    expect(route.request().postDataJSON()).toEqual({ archived: true });
    await route.fulfill({ json: { ok: true } });
  });
  await page.goto("/?mode=chat#chat-s-response-complete", { waitUntil: "domcontentloaded" });

  const archive = page.getByRole("button", { name: "Archive this chat" });
  await expect(archive).toBeVisible({ timeout: 30_000 });
  await archive.click();

  await expect.poll(() => archiveRequests).toBe(1);
  await expect(page).not.toHaveURL(/#chat-s-response-complete$/);
});

async function openControlledStream(page: Page, surface: "main" | "quick") {
  await setup(page);
  const project = PROJECT;
  await page.route("**/api/projects**", (route) => route.fulfill({ json: { ok: true, projects: [project] } }));
  await page.route("**/api/queue/project", (route) => route.fulfill({ json: { ok: true, projectId: project.id, project } }));
  await page.route("**/api/daemon/connection", (route) => route.fulfill({ json: { ok: true, running: true, connected: true, target: { mode: "local" } } }));
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addInitScript(() => {
    localStorage.setItem("cave.quick-chat.last-familiar", "nova");
    const originalFetch = window.fetch.bind(window);
    let stream: ReadableStreamDefaultController<Uint8Array> | undefined;
    Object.assign(window, { caveTestStreamReady: false });
    Object.assign(window, {
      caveTestFrame(frame: object) {
        if (!stream) throw new Error("Chat stream has not opened");
        stream.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(frame)}\n\n`));
        if ((frame as { kind?: string }).kind === "done") stream.close();
      },
    });
    window.fetch = async (...args) => {
      const input = args[0];
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (new URL(url, location.href).pathname === "/api/chat/send") {
        return new Response(new ReadableStream<Uint8Array>({ start(controller) { stream = controller; Object.assign(window, { caveTestStreamReady: true }); } }), {
          headers: { "Content-Type": "text/event-stream" },
        });
      }
      return originalFetch(...args);
    };
  });
  await page.goto(surface === "main" ? "/?mode=chat#chat-s-response-complete" : "/quick-chat", { waitUntil: "domcontentloaded" });
  const main = surface === "main" ? page.getByTestId("chat-main") : page.locator(".tray-quick-chat__pane");
  if (surface === "main") {
    await expect(main.locator('.cave-bubble-assistant[data-state="complete"]').last()).toBeVisible({ timeout: 30_000 });
  } else {
    const picker = main.getByRole("button", { name: "Project", exact: true });
    await picker.click();
    await page.getByRole("menu", { name: "Project options" }).getByText("Response project · Full", { exact: true }).click();
    await expect(picker).toContainText("Response project");
  }
  await main.getByRole(surface === "main" ? "textbox" : "combobox", { name: "Message", exact: true }).fill("Stream a selection fixture");
  await main.getByRole("button", { name: surface === "main" ? "Send message" : "Send", exact: true }).click();
  await expect.poll(() => page.evaluate(() => (window as unknown as { caveTestStreamReady: boolean }).caveTestStreamReady)).toBe(true);
  const emit = async (frame: object) => page.evaluate((value) => {
    (window as unknown as { caveTestFrame(frame: object): void }).caveTestFrame(value);
  }, frame);
  return { main, emit };
}

/** Main Chat's failure card has the one Retry while it is open (#7312). Closing
 *  it hands Retry back to the reply. */
async function closeFailureCard(main: Locator, replyRetry: Locator) {
  const card = main.locator(".cave-chat-error-strip");
  await expect(card.getByRole("button", { name: "Retry", exact: true })).toBeVisible();
  await expect(replyRetry).toHaveCount(0);
  await card.getByRole("button", { name: /Dismiss|Close/ }).click();
  await expect(card).toHaveCount(0);
}

for (const surface of ["main", "quick"] as const) {
test(`${surface}: Run activity keeps the execution record compact and keyboard reachable at 320 px`, async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 320, height: 700 });
  const { main, emit } = await openControlledStream(page, surface);
  const response = main.locator(".streaming-turn-response").last();
  const longName = "verification".repeat(12);
  const longNote = "Checked the rendered result and recorded a reproducible outcome. ".repeat(10).trim();
  const shortNote = "Located the newer runs.";
  const failureNote = "The fixture could not be loaded.";
  await emit({
    kind: "assistant_chunk",
    text: [
      "The run used several skills.",
      `<coven:skill name="memory-recall" stage="done" note="${shortNote}" />`,
      `<coven:skill name="${longName}" stage="running" note="${longNote}" />`,
      `<coven:skill name="validation" stage="error" note="${failureNote}" />`,
      '<coven:skill name="final-check" stage="loaded" />',
    ].join("\n\n"),
  });

  const activity = response.getByRole("button", { name: "Run activity", exact: true });
  await expect(activity).toBeVisible();
  await expect(response.getByText(shortNote, { exact: true })).toHaveCount(0);
  await expect(response.getByText(failureNote, { exact: true })).toBeVisible();
  await expect(response.getByText("Running", { exact: true })).toBeVisible();
  await expect(response.locator(".sr-only[role=status]", { hasText: "validation. Failed." })).toContainText(failureNote);
  await activity.focus();
  await page.keyboard.press("Enter");

  const dialog = page.getByRole("dialog", { name: "Run skills" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Close", exact: true })).toBeFocused();
  await expect(dialog.getByRole("button", { name: "Done", exact: true })).toHaveCount(0);
  await expect(dialog.getByText(shortNote, { exact: true })).toBeVisible();
  await expect(dialog.getByText(/No execution detail reported/)).toBeVisible();
  await expect(dialog.getByText(longName, { exact: true })).toBeVisible();
  const detail = dialog.getByRole("button", { name: `Execution detail for ${longName}` });
  await expect(detail).toBeVisible();
  await expect(dialog.getByText(longNote, { exact: true })).toBeHidden();
  await page.keyboard.press("Tab");
  await expect(detail).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(dialog.getByText(longNote, { exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText(longNote, { exact: true })).toBeHidden();
  await expect(detail).toBeFocused();

  const rows = dialog.getByRole("listitem");
  const originalRow = await rows.nth(1).elementHandle();
  await emit({ kind: "assistant_chunk", text: `\n<coven:skill name="${longName}" stage="done" note="${longNote}" />\n` });
  await expect(rows.nth(1).getByText("Completed", { exact: true })).toBeVisible();
  expect(await rows.nth(1).evaluate((row, original) => row === original, originalRow)).toBe(true);
  await expect(detail).toBeFocused();
  await expect(dialog.getByRole("status")).toContainText("Completed");
  expect(await dialog.evaluate((element) => {
    const bounds = element.getBoundingClientRect();
    return bounds.left >= 0 && bounds.right <= window.innerWidth && element.scrollWidth <= element.clientWidth;
  })).toBe(true);

  await dialog.screenshot({ path: testInfo.outputPath(`${surface}-run-skills-320.png`) });
  for (const appearance of [{ mode: "light", theme: "" }, { mode: "dark", theme: "claymorphism" }]) {
    await page.locator("html").evaluate((element, { mode, theme }) => {
      element.dataset.mode = mode;
      if (theme) element.dataset.theme = theme;
      else delete element.dataset.theme;
    }, appearance);
    await expect(dialog.getByText(shortNote, { exact: true })).toBeVisible();
    await dialog.screenshot({ path: testInfo.outputPath(`${surface}-run-skills-320-${appearance.theme || appearance.mode}.png`) });
  }
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(activity).toBeFocused();

  await emit({ kind: "error", message: "The test provider disconnected." });
  await emit({ kind: "done", sessionId: "s-response-complete", isError: true });
  const retry = response.getByRole("button", { name: "Retry response", exact: true });
  if (surface === "main") await closeFailureCard(main, retry);
  await expect(retry).toHaveCount(1);
  await expect(response.getByRole("listitem").filter({ hasText: failureNote }).getByRole("button", {
    name: "Retry response", exact: true,
  })).toBeVisible();
});

test(`${surface}: failed streaming preserves partial text and keeps Retry visible`, async ({ page }) => {
  const { main, emit } = await openControlledStream(page, surface);
  const partial = "The provider returned a useful partial answer before the connection ended.";
  await emit({ kind: "assistant_chunk", text: partial });
  const live = main.locator(".streaming-turn-response").last();
  await expect(live.getByText(partial, { exact: true })).toBeVisible();
  await emit({ kind: "error", message: "The test provider disconnected." });
  await emit({ kind: "done", sessionId: "s-response-complete", isError: true });
  await expect(live.getByText(partial, { exact: true })).toBeVisible();
  const response = main.locator(surface === "main" ? ".cave-bubble-assistant" : ".quick-chat-turn--familiar").last();
  const phase = response.locator(".streaming-turn-current__phase");
  await expect(phase).toBeVisible();
  await expect(phase).toHaveText(/Failed$/);
  const retry = response.getByRole("button", { name: "Retry response", exact: true });
  if (surface === "main") await closeFailureCard(main, retry);
  await expect(retry).toBeVisible();
  await expect(live.locator(".streaming-turn-current__spinner")).toHaveCount(0);
});

test(`${surface}: reading older output preserves position until unseen content is requested`, async ({ page }) => {
  const { main, emit } = await openControlledStream(page, surface);
  const transcript = main.locator(surface === "main" ? ".cave-chat-transcript" : ".quick-chat-thread");
  const composer = main.getByRole(surface === "main" ? "textbox" : "combobox", { name: "Message", exact: true });
  const originalComposer = await composer.elementHandle();
  const live = main.locator(".streaming-turn-response").last();
  const bottomGap = () => transcript.evaluate(element => element.scrollHeight - element.clientHeight - element.scrollTop);
  // Enough rows to scroll 600px back even when a 2400px window lays each one
  // out as a single short line.
  await emit({ kind: "assistant_chunk", text: Array.from({ length: 120 }, (_, i) => `Streaming detail ${i + 1} keeps this response scrollable.`).join("\n\n") + "\n\n" });
  await expect(live.getByText("Streaming detail 120 keeps this response scrollable.", { exact: true })).toBeVisible();
  await expect.poll(bottomGap).toBeLessThanOrEqual(4);
  await transcript.hover();
  await page.mouse.wheel(0, -600);
  await expect(main.getByRole("button", { name: "Latest", exact: true })).toBeVisible();
  await expect.poll(bottomGap).toBeGreaterThanOrEqual(590);
  const readingPosition = await transcript.evaluate(element => element.scrollTop);
  await emit({ kind: "assistant_chunk", text: "Unseen detail arrives while the reader is above the end.\n\n" });
  await expect(live).toContainText("Unseen detail arrives while the reader is above the end.");
  const unseen = main.getByRole("button", { name: "New response content", exact: true });
  await expect(unseen).toBeVisible();
  // Let any scheduled auto-pin execute before checking that reading stayed put.
  await transcript.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  await expect.poll(() => transcript.evaluate(element => element.scrollTop)).toBeCloseTo(readingPosition, 0);
  await expect(composer).toBeVisible();
  expect(await composer.evaluate((element, original) => element === original, originalComposer)).toBe(true);
  await unseen.click();
  await expect(unseen).toHaveCount(0);
  await expect.poll(bottomGap).toBeLessThanOrEqual(4);
  await emit({ kind: "assistant_chunk", text: "Following resumes only after the reader requests it.\n\n" });
  await expect(live).toContainText("Following resumes only after the reader requests it.");
  await expect.poll(bottomGap).toBeLessThanOrEqual(4);
  await expect(main.getByRole("button", { name: "New response content", exact: true })).toHaveCount(0);
  await emit({ kind: "done", sessionId: "s-response-complete" });
  await expect(live.locator(".streaming-turn-current__spinner")).toHaveCount(0);
});

// #7253: moving focus scrolls the page without a wheel or touch. Following the
// newest text must stop then too, or it moves the control the reader reached.
test(`${surface}: reaching an earlier link by keyboard stays there while the reply keeps arriving`, async ({ page }) => {
  const { main, emit } = await openControlledStream(page, surface);
  const transcript = main.locator(surface === "main" ? ".cave-chat-transcript" : ".quick-chat-thread");
  const live = main.locator(".streaming-turn-response").last();
  const bottomGap = () => transcript.evaluate(element => element.scrollHeight - element.clientHeight - element.scrollTop);
  await emit({ kind: "assistant_chunk", text: "Start with the [first guide](https://example.com/guide).\n\n" + Array.from({ length: 120 }, (_, i) => `Later detail ${i + 1} fills the reply.`).join("\n\n") + "\n\n" });
  await expect(live.getByText("Later detail 120 fills the reply.", { exact: true })).toBeVisible();
  await expect.poll(bottomGap).toBeLessThanOrEqual(4);
  const link = live.getByRole("link", { name: "first guide" });
  await link.focus();
  await expect(link).toBeInViewport();
  await expect(main.getByRole("button", { name: "Latest", exact: true })).toBeVisible();
  const readingPosition = await transcript.evaluate(element => element.scrollTop);
  await emit({ kind: "assistant_chunk", text: "More text arrives below the reader.\n\n" });
  await expect(live).toContainText("More text arrives below the reader.");
  await transcript.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  expect(await transcript.evaluate(element => element.scrollTop)).toBeCloseTo(readingPosition, 0);
  await expect(link).toBeInViewport();
  await emit({ kind: "done", sessionId: "s-response-complete" });
});

test(`${surface}: reduced-motion streaming preserves selected settled prose as new tokens arrive`, async ({ page }) => {
  const { main, emit } = await openControlledStream(page, surface);
  await emit({ kind: "assistant_chunk", text: "This settled paragraph must keep its selection.\n\nLive text" });
  const live = main.locator(".streaming-turn-response").last();
  const settled = live.getByText("This settled paragraph must keep its selection.", { exact: true });
  await expect(settled).toBeVisible();
  await settled.evaluate((element) => {
    const range = document.createRange();
    range.selectNodeContents(element);
    const selection = window.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
  });
  await expect(live.locator(".streaming-turn-current__spinner")).toHaveCSS("animation-name", "none");
  await emit({ kind: "assistant_chunk", text: " grows while the first paragraph stays selected." });
  await expect(live.getByText("Live text grows while the first paragraph stays selected.", { exact: true })).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.getSelection()?.toString())).toBe("This settled paragraph must keep its selection.");
  await emit({ kind: "done", sessionId: "s-response-complete" });
  await expect(live.locator(".streaming-turn-current__spinner")).toHaveCount(0);
});
}

test("response table and diagram actions follow shared sizing and restore focus", { tag: "@chat-feedback" }, async ({ page }, info) => {
  const diagram = ["```mermaid", "flowchart LR", "  A[Review] --> B[Approve]", "```"].join("\n");
  await setup(page, WIDE_MARKDOWN + "\n\n" + diagram);
  await page.goto("/?mode=chat#chat-s-response-wide");
  const reply = page.locator('.cave-bubble-assistant[data-state="complete"]').last();
  const expandTable = reply.getByRole("button", { name: "Expand table" });
  await expandTable.focus();
  // Highlighting can replace the focused opener between Tab and Enter.
  // Use the keyboard itself so Playwright cannot re-focus the replacement.
  await expandTable.evaluate(button => {
    const block = button.closest(".cave-table-block")!;
    block.replaceWith(block.querySelector(".cave-table-scroll")!.cloneNode(true));
  });
  await expect(expandTable).toBeFocused();
  await page.keyboard.press("Enter");
  const table = page.getByRole("dialog", { name: "Expanded table" });
  const closeTable = table.getByRole("button", { name: "Close" });
  await expect(closeTable).toBeFocused();
  expect(await table.evaluate(el => el.matches(":modal"))).toBe(true);
  await expect(table.getByRole("columnheader", { name: "Column A" })).toBeVisible();
  await page.screenshot({ path: info.outputPath("expanded-response-table.png"), animations: "disabled" });
  // Mermaid can finish rendering while the table is open. Replace the table
  // markup so the normal MutationObserver wires a new opener before dismissal.
  await reply.locator(".cave-table-block").evaluate(block => {
    block.replaceWith(block.querySelector(".cave-table-scroll")!.cloneNode(true));
  });
  await expect(reply.locator(".cave-table-expand-btn")).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(expandTable).toBeFocused();

  const expandDiagram = reply.getByRole("button", { name: "Expand diagram" });
  // Reproduce the padded viewBox observed in a live iPhone WebKit transcript.
  // Swap the rendered block the same way a completed Markdown render does.
  await expandDiagram.focus();
  await expandDiagram.evaluate(button => {
    const previous = button.closest(".cm-mermaid-diagram")!;
    const rendered = previous.cloneNode(true) as HTMLElement;
    rendered.querySelector(".cm-mermaid-expand")!.remove();
    rendered.querySelector("svg")!.setAttribute("viewBox", "-8 -8 2211 2039");
    previous.replaceWith(rendered);
  });
  await expect(expandDiagram).toBeFocused();
  await page.keyboard.press("Enter");
  const viewer = page.getByRole("dialog", { name: "Diagram viewer" });
  const close = viewer.getByRole("button", { name: "Close diagram viewer" });
  await expect(close).toBeFocused();
  expect(await viewer.evaluate(el => el.matches(":modal") && el.contains(document.elementFromPoint(innerWidth / 2, innerHeight - 3)))).toBe(true);
  const drawing = viewer.locator(".cm-mermaid-viewer__canvas svg > g").first();
  const bounds = await drawing.boundingBox();
  expect(bounds?.width).toBeGreaterThan(200);
  expect(bounds?.height).toBeGreaterThan(40);
  const stage = await viewer.locator(".cm-mermaid-viewer__stage").boundingBox();
  if (!bounds || !stage) throw new Error("Expected a visible diagram and stage");
  expect(Math.abs((bounds.x + bounds.width / 2) - (stage.x + stage.width / 2))).toBeLessThan(10);
  for (const mode of ["light", "dark"]) {
    const paint = await viewer.evaluate((el, mode) => {
      document.documentElement.dataset.mode = mode;
      const swatch = document.createElement("span");
      swatch.style.backgroundColor = "var(--background)";
      el.append(swatch);
      const reference = getComputedStyle(swatch).backgroundColor;
      swatch.remove();
      return { actual: getComputedStyle(el).backgroundColor, reference };
    }, mode);
    expect(paint.actual).toBe(paint.reference);
  }
  await page.screenshot({ path: info.outputPath("expanded-response-diagram.png"), animations: "disabled" });
  await close.press("Tab");
  await expect(viewer.getByRole("button", { name: "Zoom out" })).toBeFocused();
  const zoom = viewer.getByRole("button", { name: "Zoom in" });
  const level = viewer.locator(".cm-mermaid-viewer__level");
  const fitted = await level.innerText();
  await zoom.click();
  await expect(level).not.toHaveText(fitted);
  await viewer.getByRole("button", { name: "Fit to screen" }).click();
  await expect(level).toHaveText(fitted);
  await page.evaluate(() => document.documentElement.style.setProperty("--radius-control", "7px"));
  for (const control of [expandTable, expandDiagram, close, zoom]) {
    await expect(control).toHaveCSS("border-top-left-radius", "7px");
    if (await page.evaluate(() => matchMedia("(pointer: coarse)").matches)) {
      expect(await control.evaluate(el => el.getBoundingClientRect().height)).toBeGreaterThanOrEqual(44);
    }
  }
  await page.keyboard.press("Escape");
  await expect(expandDiagram).toBeFocused();

  // Repainting a reply after the user leaves it must keep focus in the composer.
  const composer = page.getByRole("textbox", { name: "Message", exact: true });
  await composer.focus();
  await expandDiagram.evaluate(button => {
    const block = button.closest(".cm-mermaid-diagram")!;
    const replacement = block.cloneNode(true) as HTMLElement;
    replacement.querySelector(".cm-mermaid-expand")!.remove();
    block.replaceWith(replacement);
  });
  await expect(expandDiagram).toBeVisible();
  await expect(composer).toBeFocused();
});
