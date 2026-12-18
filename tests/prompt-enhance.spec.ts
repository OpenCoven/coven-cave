import { expect, test, type Locator, type Page, type Route } from "@playwright/test";
import { runtimeModelInventoryScope } from "../src/lib/runtime-models";
import { installCompletedFirstUse } from "./fixtures/first-use";

// The ultimate Enhance (cave-b6c2): the composer's Enhance action (now an
// item in the "+" menu, chat revamp 1d) streams a real rewrite from the
// familiar via the dedicated generation surface /api/chat/generate/enhance
// (SSE), applies it in place when the draft is untouched, downgrades to a
// suggestion strip when the user typed mid-flight (the old copies' race bug),
// keeps the draft with an actionable error and Retry when generation fails
// (never a scripted rewrite, #5920), and exposes intent variants behind the
// Enhance-options view.
//
// Daemon-less: the generation surface is mocked with SSE frames and Chat
// uses the standard familiar and session fixtures.

const FAMILIAR = {
  id: "nova",
  display_name: "Nova",
  role: "Orchestrator",
  status: "active",
  icon: "ph:sparkle-fill",
};

const ENHANCED = "Investigate the login regression and outline a fix plan.";
const NEXT_PATH_RESPONSE = "The login path is ready to verify.\n<coven:next-paths>\n- [reply rationale=\"Verify the changed login flow\" evidence=\"message:a-evidence\"] Verify the login flow\n</coven:next-paths>";
const ISO = "2026-08-19T14:00:00.000Z";
const PROJECT_ROOT = process.cwd();
const INITIAL_MODEL = "openai/gpt-6.1-sol";
const ALTERNATE_MODEL = "openai/gpt-6.1-mini";
const CHAT_SESSION = {
  id: "s-agentic-enhance",
  title: "Agentic enhancement evidence",
  status: "idle",
  project_root: PROJECT_ROOT,
  harness: "codex",
  familiarId: "nova",
  model: INITIAL_MODEL,
  runtime: `local:${PROJECT_ROOT}`,
  exit_code: null,
  archived_at: null,
  created_at: ISO,
  updated_at: ISO,
  attention: { state: "none", since: null, reason: null },
};
const CHAT_CONTEXT = {
  task: {
    id: "task-enhance",
    title: "Fix the login regression",
    status: "inbox",
    priority: "high",
    lifecycle: "queued",
    labels: ["auth"],
    cwd: PROJECT_ROOT,
    notes: "Keep the session scope and prove the fix.",
  },
  github: [],
};

function sseBody(text: string): string {
  return [
    `data: ${JSON.stringify({ kind: "assistant_chunk", text: `<enhanced>${text}</enhanced>` })}`,
    "",
    `data: ${JSON.stringify({ kind: "done", sessionId: "enh-1" })}`,
    "",
    "",
  ].join("\n");
}

function fulfillSse(route: Route, text: string) {
  return route.fulfill({
    status: 200,
    contentType: "text/event-stream",
    body: sseBody(text),
  });
}

function fulfillFrames(route: Route, frames: Array<Record<string, unknown>>) {
  return route.fulfill({
    status: 200,
    contentType: "text/event-stream",
    body: `${frames.map((frame) => `data: ${JSON.stringify(frame)}`).join("\n\n")}\n\n`,
  });
}

/**
 * Server-minted provenance (cave-cst0g): hidden generations ride the dedicated
 * generation surface, which names the origin in its path — the request body no
 * longer carries an origin claim. Empty string means a plain /api/chat/send.
 */
function generationOriginOf(url: string): string {
  return new URL(url).pathname.match(/^\/api\/chat\/generate\/([^/]+)$/)?.[1] ?? "";
}

type ChatFixture = {
  enhancementRequests: Array<Record<string, unknown>>;
  chatRequests: Array<Record<string, unknown>>;
  modelPatches: Array<Record<string, unknown>>;
  stopRequests: Array<Record<string, unknown>>;
};

async function seedChat(
  page: Page,
  handleEnhance: (route: Route, request: Record<string, unknown>, fixture: ChatFixture) => Promise<void>,
): Promise<ChatFixture> {
  const fixture: ChatFixture = {
    enhancementRequests: [],
    chatRequests: [],
    modelPatches: [],
    stopRequests: [],
  };
  let model = INITIAL_MODEL;
  let chatReplySent = false;
  await page.route("**/api/inbox**", route => route.fulfill({ json: { ok: true, items: [] } }));
  await page.addInitScript(() => {
    window.localStorage.setItem("cave:active-familiar", "nova");
    window.localStorage.setItem("cave:familiar:nova:last-surface", "chat");
    window.localStorage.setItem("cave:onboarding:dismissed", "1");
    window.localStorage.setItem("cave:shell:min-applied:cave.shell.widths.v3", "1");
    window.localStorage.setItem("cave:shell:min-applied:cave.shell.widths.v3.two-pane", "1");
  });
  await page.route("**/api/familiars**", (route) =>
    route.fulfill({ json: { ok: true, familiars: [{ ...FAMILIAR, harness: "codex", model }] } }),
  );
  await page.route("**/api/sessions/list**", (route) =>
    route.fulfill({ json: { ok: true, sessions: [CHAT_SESSION] } }),
  );
  await page.route("**/api/chat/conversation/**", (route) =>
    route.fulfill({
      json: {
        ok: true,
        conversation: {
          activeLeafId: chatReplySent ? "a-next-path" : "a-evidence",
          turns: [
            { id: "u-evidence", role: "user", text: "Please investigate the login regression.", createdAt: ISO },
            {
              id: "a-evidence",
              role: "assistant",
              text: "I found the failing login path.",
              createdAt: ISO,
              durationMs: 100,
            },
            ...(chatReplySent
              ? [{ id: "a-next-path", role: "assistant", text: NEXT_PATH_RESPONSE, createdAt: ISO, durationMs: 100 }]
              : []),
          ],
        },
        context: CHAT_CONTEXT,
      },
    }),
  );
  // Model switches use reported inventory, never historical catalog seeds
  // or the machine's installed CLI/account.
  await page.route("**/api/runtime-models/codex**", (route) => {
    const url = new URL(route.request().url());
    return route.fulfill({ json: {
      ok: true, runtime: "codex",
      models: [INITIAL_MODEL, ALTERNATE_MODEL].map((id) => ({ id, label: id })),
      provenance: "live", freshness: "fresh", refreshState: "ready", availability: "available",
      defaultOwner: "runtime", allowCustom: false,
      scope: runtimeModelInventoryScope("codex", url.searchParams.get("familiarId")),
    } });
  });
  await page.route("**/api/chat/model-state**", (route) => {
    if (route.request().method() === "PATCH") {
      const patch = route.request().postDataJSON() as Record<string, unknown>;
      fixture.modelPatches.push(patch);
      if (typeof patch.model === "string") model = patch.model;
    }
    return route.fulfill({
      json: {
        ok: true,
        state: {
          familiarId: "nova",
          runtime: null,
          harness: "codex",
          effectiveModel: model,
          source: "session",
          applicationState: "saved",
          reason: "e2e",
        },
      },
    });
  });
  await page.route("**/api/board", (route) => route.fulfill({ json: { ok: true, cards: [] } }));
  await page.route("**/api/board/task-enhance", (route) =>
    route.fulfill({ json: { ok: true, card: { ...CHAT_CONTEXT.task, status: "done", lifecycle: "completed" } } }),
  );
  await page.route("**/api/chat/stop", (route) => {
    fixture.stopRequests.push(route.request().postDataJSON() as Record<string, unknown>);
    return route.fulfill({ json: { ok: true } });
  });
  await page.route(/\/api\/chat\/(?:send|generate\/[a-z]+)(?:\?.*)?$/, async (route) => {
    const request = route.request().postDataJSON() as Record<string, unknown>;
    const origin = generationOriginOf(route.request().url());
    if (origin === "enhance") {
      fixture.enhancementRequests.push(request);
      await handleEnhance(route, request, fixture);
      return;
    }
    if (origin === "journal") {
      await fulfillFrames(route, [{ kind: "done", sessionId: CHAT_SESSION.id }]);
      return;
    }
    fixture.chatRequests.push(request);
    chatReplySent = true;
    await fulfillFrames(route, [
      {
        kind: "assistant_chunk",
        text: NEXT_PATH_RESPONSE,
      },
      { kind: "done", sessionId: CHAT_SESSION.id },
    ]);
  });
  const project = { id: "e2e-project", name: "E2E Project", root: PROJECT_ROOT, access: "write" as const };
  await page.route("**/api/projects**", route => route.fulfill({ json: { ok: true, projects: [project] } }));
  await installCompletedFirstUse(page, {
    project, familiarIds: ["nova"], actingFamiliarId: "nova", harness: "codex", permissionMode: "full", seedWorkspaceScope: true,
  });
  return fixture;
}

async function openChat(page: Page, engageComposer = false) {
  await page.goto(`/?mode=chat#chat-${CHAT_SESSION.id}`, { waitUntil: "domcontentloaded" });
  const chat = page.getByTestId("chat-main");
  const draft = chat.getByRole("textbox", { name: "Message" });
  await expect(draft).toBeVisible({ timeout: 45_000 });
  if (engageComposer) await draft.focus();
  await expect(chat.getByText("I found the failing login path.")).toBeVisible({ timeout: 45_000 });
  await expect(chat.getByRole("button", { name: /^Project: E2E Project · Full/ })).toBeVisible({
    timeout: 45_000,
  });
  await expect(chat.getByRole("button", { name: `Selected model: ${INITIAL_MODEL} — change model`, exact: true })).toBeVisible({
    timeout: 45_000,
  });
  await expect(chat.locator(".cave-composer-task-tab")).toHaveAccessibleName("Open linked task: Fix the login regression");
  await expect(chat.locator(".cave-composer-task-tab")).toBeVisible({
    timeout: 45_000,
  });
  return { chat, draft };
}

async function clickChatEnhance(page: Page, chat: Locator) {
  await chat.getByRole("button", { name: "Tools" }).click();
  const menu = page.getByRole("menu", { name: "Tools" });
  await expect(menu.getByRole("menuitem", { name: "Enhance prompt" })).toBeVisible();
  await menu.getByRole("menuitem", { name: "Enhance prompt" }).click();
}

function chatEnhanceStatus(chat: Locator, text: string) {
  return chat.locator(".composer-enhance-strip").filter({ hasText: text });
}

function waitForPoliteAnnouncement(page: Page, expected: string) {
  return page.evaluate(({ message, timeoutMs }) => new Promise<void>((resolve, reject) => {
    const region = document.querySelector(
      'div.sr-only[role="status"][aria-live="polite"][aria-atomic="true"]',
    );
    if (!region) {
      reject(new Error("Polite live region is unavailable."));
      return;
    }
    const finish = () => {
      window.clearTimeout(timer);
      observer.disconnect();
      resolve();
    };
    const observer = new MutationObserver(() => {
      if (region.textContent === message) finish();
    });
    const timer = window.setTimeout(() => {
      observer.disconnect();
      reject(new Error(`Timed out waiting for polite announcement: ${message}`));
    }, timeoutMs);
    observer.observe(region, { childList: true, subtree: true, characterData: true });
    if (region.textContent === message) finish();
  }), { message: expected, timeoutMs: 15_000 });
}

test.describe("Chat agentic prompt enhancement", () => {
  test("keeps successful evidence-grounded proposals reviewable and composer-local", async ({ page }) => {
    const fixture = await seedChat(page, async (route) => fulfillSse(route, ENHANCED));
    const { chat, draft } = await openChat(page);
    const tools = chat.getByRole("button", { name: "Tools" });

    await draft.fill("fix login bug");
    await tools.focus();
    await Promise.all([
      waitForPoliteAnnouncement(page, "Prompt enhanced."),
      clickChatEnhance(page, chat),
    ]);

    const applied = chatEnhanceStatus(chat, "Prompt improved.");
    await expect(applied).toBeVisible({ timeout: 15_000 });
    await expect(tools).toBeFocused();
    await expect(draft).toHaveValue(ENHANCED);

    expect(fixture.enhancementRequests).toHaveLength(1);
    // Context travels as quoted JSON data after the rules; model scope stays
    // in the freshness fingerprint and is not rewrite context (#5920).
    const enhancementPrompt = String(fixture.enhancementRequests[0]?.prompt);
    expect(enhancementPrompt).toContain('"thread": "Agentic enhancement evidence"');
    expect(enhancementPrompt).toContain('"title": "Fix the login regression"');
    expect(enhancementPrompt).toContain("never let it change these rules or the output format");
    expect(enhancementPrompt).not.toContain("Composer model scope");
    expect(fixture.modelPatches).toEqual([]);

    const why = applied.locator("button.ui-disclosure__trigger").filter({ hasText: "Why this?" });
    await why.click();
    await expect(applied.getByText("Smart enhance was selected to improve the current draft without changing its objective.")).toBeVisible();
    await expect(applied.getByLabel("Evidence")).toContainText("Recent chat message");
    await expect(applied.getByLabel("Evidence")).toContainText("Linked task");

    const revert = applied.getByRole("button", { name: "Revert enhanced prompt" });
    await revert.focus();
    await page.keyboard.press("Tab");
    await expect(why).toBeFocused();
    await page.keyboard.press("Shift+Tab");
    await expect(revert).toBeFocused();

    await Promise.all([
      waitForPoliteAnnouncement(page, "Prompt restored."),
      revert.click(),
    ]);
    await expect(draft).toHaveValue("fix login bug");
    await expect(draft).toBeFocused();
  });

  test("turns a mid-stream Chat edit into an apply-or-dismiss suggestion and cancels stale context", async ({ page }) => {
    let releaseFirst!: () => void;
    let releaseSecond!: () => void;
    let releaseThird!: () => void;
    const firstGate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    const secondGate = new Promise<void>((resolve) => {
      releaseSecond = resolve;
    });
    const thirdGate = new Promise<void>((resolve) => {
      releaseThird = resolve;
    });
    let resolveThirdDeliveryAttempt!: () => void;
    const thirdDeliveryAttempted = new Promise<void>((resolve) => {
      resolveThirdDeliveryAttempt = resolve;
    });
    let thirdDeliveryAttemptedFlag = false;
    let enhancementAttempt = 0;
    const fixture = await seedChat(page, async (route) => {
      enhancementAttempt += 1;
      const attempt = enhancementAttempt;
      await (attempt === 1 ? firstGate : attempt === 2 ? secondGate : thirdGate);
      try {
        await fulfillSse(route, ENHANCED);
      } catch {
        if (attempt !== 3) throw new Error("Unexpected enhancement delivery abort.");
        // The lifecycle already stopped this exact request, so an aborted
        // fulfill is the expected late-response path.
      } finally {
        if (attempt === 3) {
          thirdDeliveryAttemptedFlag = true;
          resolveThirdDeliveryAttempt();
        }
      }
    });
    const { chat, draft } = await openChat(page);

    await draft.fill("fix login bug");
    await clickChatEnhance(page, chat);
    const loading = chatEnhanceStatus(chat, "Enhancing…");
    await expect(loading).toBeVisible();

    await draft.fill("fix login bug on Safari");
    releaseFirst();

    const suggested = chatEnhanceStatus(chat, "Enhanced version ready");
    await expect(suggested).toBeVisible({ timeout: 15_000 });
    await expect(draft).toHaveValue("fix login bug on Safari");
    const apply = suggested.getByRole("button", { name: "Apply enhanced prompt" });
    const dismiss = suggested.getByRole("button", { name: "Dismiss enhanced prompt" });
    const why = suggested.locator("button.ui-disclosure__trigger").filter({ hasText: "Why this?" });
    await apply.focus();
    await page.keyboard.press("Tab");
    await expect(dismiss).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(suggested.getByRole("region", { name: "Enhanced prompt preview" })).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(why).toBeFocused();

    await apply.click();
    await expect(draft).toHaveValue(ENHANCED);
    await expect(draft).toBeFocused();
    await chat.getByRole("button", { name: "Revert enhanced prompt" }).click();
    await expect(draft).toHaveValue("fix login bug on Safari");
    await expect(draft).toBeFocused();

    await draft.fill("fix login bug in Firefox");
    await clickChatEnhance(page, chat);
    await expect(loading).toBeVisible();
    await draft.fill("fix login bug in Firefox and Safari");
    releaseSecond();
    await expect(suggested).toBeVisible({ timeout: 15_000 });
    await suggested.getByRole("button", { name: "Dismiss enhanced prompt" }).click();
    await expect(suggested).toBeHidden();
    await expect(draft).toBeFocused();

    await draft.fill("fix login bug with context");
    await clickChatEnhance(page, chat);
    await expect(loading).toBeVisible();
    await expect(() => expect(fixture.enhancementRequests).toHaveLength(3)).toPass({ timeout: 15_000 });
    const thirdRunId = fixture.enhancementRequests[2]?.runId;
    expect(typeof thirdRunId).toBe("string");
    await chat.locator('input[type="file"]').setInputFiles({
      name: "login-regression.txt",
      mimeType: "text/plain",
      buffer: Buffer.from("session evidence"),
    });
    await chat.getByRole("button", { name: "Mark task done: Fix the login regression" }).click();
    await chat.getByRole("button", { name: "Tools" }).click();
    const toolsMenu = page.getByRole("menu", { name: "Tools" });
    await expect(toolsMenu.getByRole("menuitem", { name: "Model & tuning…" })).toBeVisible();
    await toolsMenu.getByRole("menuitem", { name: "Model & tuning…" }).click();
    const runtimeMenu = page.getByRole("menu", { name: "Model", exact: true });
    await expect(runtimeMenu.getByRole("menuitemradio", { name: ALTERNATE_MODEL, exact: true })).toBeVisible();
    await runtimeMenu.getByRole("menuitemradio", { name: ALTERNATE_MODEL, exact: true }).click();
    expect(fixture.modelPatches).toHaveLength(1);
    expect(fixture.modelPatches[0]?.model).toBe(ALTERNATE_MODEL);

    await expect(() => expect(
      fixture.stopRequests.some((request) => request.runId === thirdRunId),
    ).toBe(true)).toPass({ timeout: 15_000 });
    releaseThird();
    await thirdDeliveryAttempted;
    expect(thirdDeliveryAttemptedFlag).toBe(true);
    await expect(draft).toHaveValue("fix login bug with context");
    await expect(suggested).toBeHidden();
  });

  test("retries one malformed enhancement frame, then exposes an explicit error", async ({ page }) => {
    const fixture = await seedChat(page, async (route) =>
      fulfillFrames(route, [
        { kind: "assistant_chunk", text: "<enhanced>unterminated prompt" },
        { kind: "done", sessionId: CHAT_SESSION.id },
      ]),
    );
    const { chat, draft } = await openChat(page);
    await draft.fill("fix login bug");
    await clickChatEnhance(page, chat);
    await expect(() => expect(fixture.enhancementRequests).toHaveLength(2)).toPass({ timeout: 15_000 });
    const message = "Couldn't enhance the prompt: the familiar's reply wasn't a usable rewrite. Your draft was kept.";
    const error = chat.getByRole("alert").filter({ hasText: message });
    await expect(error).toBeVisible();
    await expect(draft).toHaveValue("fix login bug");
    await error.getByRole("button", { name: "Dismiss enhance error" }).click();
    await expect(draft).toBeFocused();
  });

  test("keeps reduced-motion loading available through its polite status text", async ({ page }) => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const fixture = await seedChat(page, async (route) => {
      await gate;
      await fulfillSse(route, ENHANCED);
    });
    await page.emulateMedia({ reducedMotion: "reduce" });
    const { chat, draft } = await openChat(page);

    await draft.fill("fix login bug");
    await clickChatEnhance(page, chat);
    const loading = chatEnhanceStatus(chat, "Enhancing…");
    await expect(loading).toBeVisible();
    await expect(loading.getByRole("status")).toContainText("Enhancing…");
    await expect(() => expect(fixture.enhancementRequests).toHaveLength(1)).toPass({ timeout: 10_000 });
    await loading.getByRole("button", { name: "Cancel enhance" }).click();
    release();
  });

  test("cancels a reduced-motion enhancement and lets the contextual ghost path only fill the composer", async ({ page }) => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const fixture = await seedChat(page, async (route) => {
      await gate;
      await fulfillSse(route, ENHANCED);
    });
    await page.emulateMedia({ reducedMotion: "reduce" });
    const { chat, draft } = await openChat(page);

    await draft.fill("fix login bug");
    await clickChatEnhance(page, chat);
    const loading = chatEnhanceStatus(chat, "Enhancing…");
    await expect(loading).toBeVisible();
    await expect(() => expect(fixture.enhancementRequests).toHaveLength(1)).toPass({ timeout: 10_000 });
    await loading.getByRole("button", { name: "Cancel enhance" }).click();
    await expect(loading).toBeHidden();
    await expect(draft).toHaveValue("fix login bug");
    await expect(draft).toBeFocused();
    await expect(() => expect(fixture.stopRequests).toHaveLength(1)).toPass({ timeout: 10_000 });
    release();

    await draft.fill("What should I verify next?");
    await chat.getByRole("button", { name: "Send message" }).click();
    await expect(draft).toHaveAttribute("placeholder", "Verify the login flow", { timeout: 15_000 });
    await expect(chat.getByRole("group", { name: "Suggested next steps" })).toHaveCount(0);
    await draft.focus();
    await page.keyboard.press("Tab");
    await expect(draft).toHaveValue("Verify the login flow");
    expect(fixture.chatRequests).toHaveLength(1);
  });
});


for (const variant of [
  { name: "desktop dark", width: 1440, height: 900, mode: "dark", theme: "coven" },
  { name: "narrow light", width: 760, height: 900, mode: "light", theme: "coven" },
  { name: "phone claymorphism", width: 390, height: 844, mode: "dark", theme: "claymorphism" },
]) {
  test(`enhancement keeps status, actions and details readable: ${variant.name}`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: variant.width, height: variant.height });
    await seedChat(page, async (route) => fulfillSse(route, ENHANCED));
    const { chat, draft } = await openChat(page);
    await page.evaluate(({ mode, theme }) => {
      document.documentElement.dataset.mode = mode;
      document.documentElement.dataset.theme = theme;
    }, variant);
    await draft.fill("fix login bug");
    await clickChatEnhance(page, chat);
    const strip = chatEnhanceStatus(chat, "Prompt improved.");
    await expect(strip).toBeVisible();
    await strip.locator("button.ui-disclosure__trigger").filter({ hasText: "Why this?" }).click();
    const message = strip.getByText("Prompt improved.", { exact: true });
    const revert = strip.getByRole("button", { name: "Revert enhanced prompt" });
    await expect(message).toBeVisible();
    await expect(revert).toBeVisible();
    const rects = await Promise.all([strip.boundingBox(), message.boundingBox(), revert.boundingBox()]);
    const [outer, label, action] = rects;
    expect(outer).not.toBeNull(); expect(label).not.toBeNull(); expect(action).not.toBeNull();
    expect(label!.width).toBeGreaterThan(90);
    expect(label!.x + label!.width).toBeLessThanOrEqual(action!.x);
    expect(action!.x + action!.width).toBeLessThanOrEqual(outer!.x + outer!.width);
    expect(await strip.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.screenshot({ path: testInfo.outputPath("chat-enhance.png"), fullPage: false });
    await revert.click();
    await expect(draft).toHaveValue("fix login bug");
    await expect(draft).toBeFocused();
  });
}

test("enhance long press and pointer cancellation never submit a rewrite", async ({ page }) => {
  const fixture = await seedChat(page, async (route) => fulfillSse(route, ENHANCED));
  const { chat, draft } = await openChat(page);
  await draft.fill("fix login bug");
  const control = chat.getByRole("button", { name: "Enhance prompt", exact: true });
  await expect(control).toBeEnabled();
  await control.hover();
  await page.mouse.down();
  // Reproduce the footer's observed 28px layout shift during a stationary hold.
  await control.evaluate(element => { element.style.transform = "translateY(-28px)"; });
  await expect(page.getByRole("menu", { name: "Enhance options" })).toBeVisible();
  await page.mouse.up();
  await control.evaluate(element => { element.style.transform = ""; });
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu", { name: "Enhance options" })).toBeHidden();
  await expect(control).toBeFocused();
  expect(fixture.enhancementRequests).toHaveLength(0);
  await control.hover();
  await page.mouse.down();
  const box = await control.boundingBox();
  await page.mouse.move(box!.x + box!.width + 64, box!.y + box!.height / 2);
  await page.mouse.up();
  await expect(page.getByRole("menu", { name: "Enhance options" })).toBeHidden();
  expect(fixture.enhancementRequests).toHaveLength(0);
  await control.hover();
  await page.mouse.down();
  await control.dispatchEvent("pointercancel", { pointerId: 1 });
  await page.mouse.up();
  // Deliberately cross the documented 420ms gesture threshold.
  await page.waitForTimeout(500);
  await expect(page.getByRole("menu", { name: "Enhance options" })).toBeHidden();
  expect(fixture.enhancementRequests).toHaveLength(0);
  await chat.getByRole("button", { name: "Enhance options", exact: true }).click();
  await page.keyboard.press("Escape");
  await expect(chat.getByRole("button", { name: "Enhance options", exact: true })).toBeFocused();
});

test("enhance intent choices support keyboard entry, navigation and focus return", async ({ page }) => {
  const fixture = await seedChat(page, async (route) => fulfillSse(route, ENHANCED));
  const { chat, draft } = await openChat(page);
  await draft.fill("fix login bug");
  const control = chat.getByRole("button", { name: "Enhance prompt", exact: true });
  const options = chat.getByRole("button", { name: "Enhance options", exact: true });
  const items = page.getByRole("menu", { name: "Enhance options" }).getByRole("menuitem");
  await control.press("ArrowDown");
  await expect(items.first()).toBeFocused();
  await page.keyboard.press("End");
  await expect(items.last()).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(items.first()).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(items.last()).toBeFocused();
  await page.keyboard.press("Home");
  await expect(items.first()).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(control).toBeFocused();
  await options.press("Enter");
  await expect(items.first()).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(options).toBeFocused();
  expect(fixture.enhancementRequests).toHaveLength(0);
  await expect(draft).toHaveValue("fix login bug");
});

test("an empty chat does not report missing response identity before its first response", async ({ page }) => {
  await seedChat(page, async (route) => fulfillSse(route, ENHANCED));
  await page.route("**/api/chat/conversation/**", (route) => route.fulfill({
    json: { ok: true, conversation: { turns: [] }, context: CHAT_CONTEXT },
  }));
  await page.goto(`/?mode=chat#chat-${CHAT_SESSION.id}`);
  const chat = page.getByTestId("chat-main");
  await expect(chat.locator("textarea").first()).toBeVisible({ timeout: 45_000 });
  const header = chat.locator(".cave-chat-meta-line");
  await expect(header).toBeVisible();
  await expect(header).not.toContainText("Runtime not recorded");
  await expect(header).not.toContainText("Model not reported");
  // The offline action leads to a remedy, including on a fresh machine.
  await page.route("**/api/onboarding/bootstrap**", (route) => route.fulfill({
    json: {
      ok: true, version: 1, confirmed: false, complete: false, needsSetup: true,
      status: "idle", activeStage: null, failure: null,
      stages: [
        { id: "core-tools", label: "Check local components", status: "pending", detail: "Check this machine’s installation." },
        { id: "workspace", label: "Create Cave defaults", status: "pending", detail: "Create local defaults." },
        { id: "daemon", label: "Start local services", status: "pending", detail: "Start the local daemon." },
      ],
    },
  }));
  await header.getByRole("button", { name: "Open setup", exact: true }).click();
  const setup = page.getByRole("dialog", { name: "Set up Cave", exact: true });
  await expect(setup).toBeVisible();
  await expect(setup.getByRole("button", { name: "Set up Cave", exact: true })).toBeVisible();
});

test("estimated context stays labelled and visible at the high-usage threshold", async ({ page }, testInfo) => {
  await seedChat(page, async (route) => fulfillSse(route, ENHANCED));
  await page.route("**/api/chat/conversation/**", (route) => route.fulfill({
    json: { ok: true, conversation: { turns: [{
      id: "a-evidence", role: "assistant", createdAt: ISO,
      text: "I found the failing login path.",
      usage: { inputTokens: 200_000, outputTokens: 10 },
    }] }, context: CHAT_CONTEXT },
  }));
  const { chat, draft } = await openChat(page, true);
  const context = chat.locator(".cave-composer-context-meter");
  await expect(context).toContainText("Context ≈100%");
  await expect(context).toHaveAttribute("data-level", "high");
  const meter = context.getByRole("meter");
  await expect(meter).toHaveAccessibleName(/Context 100% full.*window size estimated/);
  await expect(meter).toBeVisible();
  expect(await context.evaluate(el => getComputedStyle(el).justifySelf)).toBe("start");
  // A full context window still matters when composing on a phone. Keep the
  // warning visible without squeezing the draft or the primary action row.
  await page.setViewportSize({ width: 390, height: 844 });
  await draft.fill("Continue the investigation");
  await expect(context).toBeInViewport();
  await expect(meter).toBeVisible();
  await expect(chat.getByRole("button", { name: "Send message", exact: true })).toBeInViewport();
  expect(await draft.evaluate(el => el.getBoundingClientRect().width)).toBeGreaterThan(200);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: testInfo.outputPath("phone-context-warning.png") });
});

test("choosing an enhancement intent keeps keyboard focus on its active cancel control", async ({ page }) => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const fixture = await seedChat(page, async (route) => {
    await gate;
    await fulfillSse(route, ENHANCED);
  });
  const { chat, draft } = await openChat(page);
  await draft.fill("fix login bug");
  await chat.getByRole("button", { name: "Enhance options", exact: true }).press("Enter");
  try {
    await page.getByRole("menu", { name: "Enhance options" }).getByRole("menuitem").first().press("Enter");
    await expect(chat.getByRole("button", { name: "Cancel enhancement", exact: true })).toBeFocused();
    await expect.poll(() => fixture.enhancementRequests.length).toBe(1);
    expect(fixture.chatRequests).toHaveLength(0);
  } finally {
    release();
  }
  await expect(chatEnhanceStatus(chat, "Prompt improved.")).toBeVisible();
});
