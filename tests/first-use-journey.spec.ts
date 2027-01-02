import { writeFile } from "node:fs/promises";
import { contextButton, openContext } from "./fixtures/composer-context";
import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { advanceFirstUse, createFirstUseState, createQuickStartState, type FirstUseState } from "../src/lib/first-use";
import { NO_CHAT_ATTENTION } from "../src/lib/chat-attention";
import type { SessionRow } from "../src/lib/types";
import { columnFamiliar, familiarColumnShown, openChatFilter } from "./fixtures/chat-filter";
import { chatComposerDraftKey } from "../src/lib/use-composer-draft";

test.use({ serviceWorkers: "block" });
const browserErrors = new WeakMap<Page, string[]>();
test.beforeEach(({ page }) => {
  const errors: string[] = [];
  browserErrors.set(page, errors);
  page.on("pageerror", (error) => errors.push(JSON.stringify({ name: error.name, message: error.message, stack: error.stack, text: String(error) })));
  page.on("requestfailed", (request) => {
    if (request.url().includes("/_next/")) errors.push(`${request.url()}: ${request.failure()?.errorText}`);
  });
});
test.afterEach(async ({ page }, info) => {
  if (info.status !== info.expectedStatus) {
    const target = info.outputPath("browser-runtime-errors.json");
    await writeFile(target, JSON.stringify(browserErrors.get(page) ?? [], null, 2));
    await info.attach("browser-runtime-errors", { path: target, contentType: "application/json" });
  }
});
const PROJECT = { workspaceFamiliarIds: ["nova"], id: "first-project", name: "Practice garden", root: "/synthetic/garden", createdAt: "2026-11-11T00:00:00.000Z", updatedAt: "2026-11-11T00:00:00.000Z", access: "read" };
const FAMILIARS = [{ id: "nova", display_name: "Nova", role: "Planner", harness: "codex", status: "active" }];

async function fixture(page: Page, initial: FirstUseState = createQuickStartState()) {
  // Installation dismissal is separate from the host-owned methodology journey.
  const host = new URL(test.info().project.use.baseURL ?? "http://127.0.0.1").hostname;
  await page.context().addCookies([{ name: "cave_onboarding_dismissed", value: "1", domain: host, path: "/" }]);
  await page.route("**/api/**", (route) => route.fulfill({ status: 503, json: { ok: false, error: "Outside the isolated first-use fixture" } }));
  let state = initial;
  let revoked = false;
  let revokedMember: string | null = null;
  let runtime = true;
  let accessLevel: "read" | "write" = "read";
  const sends: unknown[] = [];
  const actions: unknown[] = [];
  await page.addInitScript(() => { localStorage.setItem("cave:onboarding:dismissed", "1"); });
  await page.route("**/api/familiars**", (route) => route.fulfill({ json: { ok: true, familiars: FAMILIARS.map((f) => ({ ...f, projectAccess: revoked ? null : accessLevel })) } }));
  await page.route("**/api/projects**", (route) => route.fulfill({ json: { ok: true, projects: [{ ...PROJECT, access: revoked ? null : accessLevel }] } }));
  await page.route("**/api/project-grants**", (route) => {
    if (route.request().method() === "POST") { const body = route.request().postDataJSON(); accessLevel = body.access; revoked = false; return route.fulfill({ json: { ok: true } }); }
    return route.fulfill({ json: { ok: true, grants: revoked ? [] : [{ familiarId: "nova", projectId: PROJECT.id, access: accessLevel }], accessGroups: [], supremeFamiliarId: null } });
  });
  await page.route("**/api/project-tree?**", (route) => route.fulfill({ json: { ok: true, entries: [{ name: "README.md", path: `${PROJECT.root}/README.md`, isDir: false }] } }));
  await page.route("**/api/project-file?**", (route) => route.fulfill({ json: { ok: true, kind: "text", content: "# Practice garden\nA synthetic project for reviewing onboarding." } }));
  await page.route("**/api/harnesses**", (route) => route.fulfill({ json: { ok: true, harnesses: [{ id: "codex", label: "Codex", installed: runtime, chatSupported: true }] } }));
  await page.route("**/api/onboarding/journey?runtimeFamiliarId=*", (route) => route.fulfill({ json: { ok: true, runtime: { familiarId: new URL(route.request().url()).searchParams.get("runtimeFamiliarId"), harness: "codex", transport: "local", state: runtime ? "ready" : "unavailable" } } }));
  await page.route("**/api/chat/model-state**", (route) => route.fulfill({ json: { ok: true, state: { familiarId: "nova", runtime: null, harness: "codex", effectiveModel: "unknown", source: "runtime-default", applicationState: "saved", reason: "Synthetic runtime" } } }));
  await page.route("**/api/sessions/list**", (route) => route.fulfill({ json: { ok: true, sessions: [] } }));
  await page.route("**/api/board**", (route) => route.fulfill({ json: { ok: true, cards: [] } }));
  await page.route("**/api/daemon/status**", (route) => route.fulfill({ json: { ok: true, running: true, connected: true, availability: "online", targetMode: "local", target: { mode: "local" } } }));
  await page.route("**/api/inbox**", (route) => route.fulfill({ json: { ok: true, items: [] } }));
  await page.route("**/api/onboarding/journey", async (route) => {
    if (route.request().method() === "POST") {
      const body = route.request().postDataJSON();
      if (body.revision !== state.revision) return route.fulfill({ status: 409, json: { ok: false, code: "first_use_changed", error: "The introduction changed in another window. Reload it before continuing." } });
      actions.push(body.action);
      state = advanceFirstUse(state, body.action);
    }
    const resolution = !state.defaults || revoked || revokedMember
      ? { kind: "repair", context: state.defaults, reason: revoked || revokedMember ? "access" : "missing", message: revoked || revokedMember ? "A saved familiar no longer has project access. Review access or choose another scope." : "Choose a default project and familiar scope to start new work." }
      : { kind: "ready", context: state.defaults };
    return route.fulfill({ json: { ok: true, state, resolution, project: state.defaults ? PROJECT : null, access: state.defaults ? state.defaults.familiarIds.map((familiarId) => ({ familiarId, level: revoked || familiarId === revokedMember ? null : familiarId === "nova" ? accessLevel : "read", direct: revoked || familiarId === revokedMember ? null : familiarId === "nova" ? accessLevel : "read", groups: [], supreme: false })) : [], starterRoot: "/synthetic/cave-starter" } });
  });
  await page.route("**/api/chat/send", (route) => { sends.push(route.request().postDataJSON()); return route.fulfill({ contentType: "text/event-stream", body: 'data: {"kind":"done","sessionId":"practice-real-chat"}\n\n' }); });
  return { getState: () => state, actions, sends, revoke: () => { revoked = true; }, revokeMember: (id: string) => { revokedMember = id; }, restore: () => { revoked = false; }, disableRuntime: () => { runtime = false; }, allowWrite: () => { accessLevel = "write"; }, changeInOtherWindow: () => { state = { ...state, revision: state.revision + 1 }; } };
}

test("short onboarding resumes and opens an editable real-chat draft without automatic dispatch", async ({ page }, testInfo) => {
  const f = await fixture(page);
  await page.goto("/?mode=home");
  const guide = page.getByRole("dialog", { name: "Get started with Cave" });
  await expect(guide).toBeVisible();
  await page.screenshot({ animations: "disabled", path: testInfo.outputPath("assistant-desktop.png") });
  await guide.getByRole("button", { name: /^Nova/ }).click();
  await expect(guide.locator('li[aria-current="step"]')).toContainText("Choose a project");
  await guide.getByRole("button", { name: "Close", exact: true }).click();
  expect(f.getState().step).toBe("project");
  await page.reload();
  await page.getByRole("button", { name: "Continue setup", exact: true }).click();
  await expect(guide.getByRole("button", { name: "Choose a project to continue" })).toBeDisabled();
  await expect(guide.getByRole("complementary", { name: "Project preview" })).toHaveCount(0);
  await page.screenshot({ animations: "disabled", path: testInfo.outputPath("project-choice.png") });
  await guide.getByRole("button", { name: "Saved projects", exact: true }).click();
  await page.getByRole("menuitemradio", { name: `${PROJECT.name} ${PROJECT.root}`, exact: true }).click();
  await guide.getByRole("button", { name: "README.md", exact: true }).click();
  await expect(guide).toContainText("A synthetic project for reviewing onboarding");
  await page.screenshot({ animations: "disabled", path: testInfo.outputPath("project-desktop.png") });
  await guide.getByRole("radio", { name: /^Read Explore files/ }).check();
  await guide.getByRole("button", { name: "Continue with Read", exact: true }).click();
  await expect(guide).toContainText("Message draft");
  expect(f.getState().practice.verified).toBe(false);
  expect(f.getState().step).toBe("complete");
  await page.screenshot({ animations: "disabled", path: testInfo.outputPath("first-request-desktop.png") });
  expect(f.sends).toEqual([]);
  await guide.getByRole("button", { name: "Open in Chat", exact: true }).click();
  await expect(guide).toBeHidden();
  const chat = page.getByTestId("chat-main");
  const input = chat.getByRole("textbox", { name: "Message", exact: true });
  await expect(input).toHaveValue("Summarize this project and suggest one useful next step. Do not change files.");
  expect(f.sends).toEqual([]);
  await expect(chat.getByRole("button", { name: /Map this project/ })).toBeVisible();
  await page.screenshot({ animations: "disabled", path: testInfo.outputPath("real-chat-desktop.png") });
  await page.screenshot({ animations: "disabled", path: test.info().outputPath("first-chat.png") });
  await input.fill("Explain this project’s entry point");
  await chat.getByRole("button", { name: "Send message", exact: true }).click();
  await expect.poll(() => f.sends.length).toBe(1);
  expect(f.sends[0]).toMatchObject({ familiarId: "nova", projectRoot: PROJECT.root, permissionMode: "read" });
});

// Issue 7160: the starter cards are the shared ghost button, which fixes its
// height and forbids wrapping. Each card must grow to hold its own icon,
// title and description instead of spilling them over the band below.
test("each first-chat starter card holds its own icon, title and description", async ({ page }, testInfo) => {
  const done = advanceFirstUse(
    advanceFirstUse(createQuickStartState(), { kind: "choose-assistant", familiarId: "nova" }),
    { kind: "finish-setup", defaults: { projectId: PROJECT.id, familiarIds: ["nova"], actingFamiliarId: "nova" }, permissionMode: "read" },
  );
  expect(done.step).toBe("complete");
  await fixture(page, done);
  await page.addInitScript(() => localStorage.setItem("cave:active-familiar", "nova"));
  await page.goto("/?mode=chat");
  // A phone opens Chat on its list; the empty chat is one tap away.
  if ((page.viewportSize()?.width ?? 1280) < 600) await page.getByRole("button", { name: "New session", exact: true }).click();
  const starters = page.getByRole("region", { name: "Choose a starting point" });
  const cards = starters.getByRole("button");
  await expect(cards).toHaveCount(3);
  for (const card of await cards.all()) {
    const fit = await card.evaluate((element) => {
      const box = element.getBoundingClientRect();
      const spilled = [...element.children].filter((child) => {
        const part = child.getBoundingClientRect();
        return part.bottom > box.bottom + 1 || part.top < box.top - 1 || part.right > box.right + 1;
      });
      return { height: box.height, content: element.scrollHeight, spilled: spilled.length };
    });
    expect(fit.content, "the card is as tall as what it holds").toBeLessThanOrEqual(Math.ceil(fit.height) + 1);
    expect(fit.spilled, "no part of the card sits outside it").toBe(0);
  }
  for (const mode of ["dark", "light"]) {
    await page.evaluate((next) => { document.documentElement.dataset.mode = next; }, mode);
    await starters.screenshot({ animations: "disabled", path: testInfo.outputPath(`first-chat-starters-${mode}.png`) });
  }
});

// Issue 7163: on phones the message box's Tools row sits across the box's top
// edge. A notice above the box has to end before that row begins, and its
// button has to take the tap.
async function expectNoticeClear(page: Page, state: string) {
  const layout = await page.getByTestId("chat-main").evaluate((chat) => {
    const rect = (element: Element) => { const { top, bottom, left, right } = element.getBoundingClientRect(); return { top, bottom, left, right }; };
    const notice = chat.querySelector('[aria-label="Chat access"]')!;
    const panel = chat.querySelector(".cave-composer-panel")!;
    const row = [...panel.querySelectorAll(".cave-composer-edge-actions button")].filter((button) => button.getClientRects().length > 0);
    return { notice: rect(notice), panel: rect(panel), row: row.map(rect) };
  });
  const top = Math.min(layout.panel.top, ...layout.row.map((button) => button.top));
  expect(top - layout.notice.bottom, `${state}: the message box and its Tools row start below the notice`).toBeGreaterThanOrEqual(4);
}

async function checkNoticeAtEveryWidth(page: Page, place: string, testInfo: TestInfo) {
  const chat = page.getByTestId("chat-main");
  const input = chat.getByRole("textbox", { name: "Message", exact: true });
  const grant = chat.getByRole("button", { name: "Give write access…", exact: true });
  const phone = (page.viewportSize()?.width ?? 1280) < 600;
  for (const width of phone ? [320, 390, 430] : [1280]) {
    await page.setViewportSize({ width, height: phone ? 844 : 900 });
    for (const [state, draft] of [["empty", ""], ["focused", ""], ["long draft", "A long draft line that wraps on a phone.\n".repeat(10)]] as const) {
      await input.fill(draft);
      if (state === "empty") await input.blur(); else await input.focus();
      await expect(grant).toBeVisible();
      await expect(chat.locator(".cave-composer-edge-actions button").first()).toBeVisible({ visible: phone });
      await expectNoticeClear(page, `${place}, ${width}px, ${state}`);
      // Every part of the button takes the press, not only its uncovered half.
      const covered = await grant.evaluate((button) => {
        button.scrollIntoView({ block: "center" });
        const box = button.getBoundingClientRect();
        return [box.top + 2, (box.top + box.bottom) / 2, box.bottom - 2].filter((y) =>
          [box.left + 6, (box.left + box.right) / 2, box.right - 6].some((x) => !button.contains(document.elementFromPoint(x, y)))).length;
      });
      expect(covered, `${place}, ${width}px, ${state}: nothing covers Give write access`).toBe(0);
      for (const mode of ["dark", "light"]) {
        await page.evaluate((next) => { document.documentElement.dataset.mode = next; }, mode);
        await page.screenshot({ animations: "disabled", path: testInfo.outputPath(`notice-${place}-${width}-${state.replace(" ", "-")}-${mode}.png`) });
      }
    }
    await input.fill("");
    await grant.click();
    const confirm = chat.getByRole("button", { name: "Cancel", exact: true });
    await expect(confirm).toBeVisible();
    await expectNoticeClear(page, `${place}, ${width}px, confirming`);
    await confirm.click();
    await expect(grant).toBeVisible();
  }
}

test("the read-only notice stays clear of the message box on a new chat", async ({ page }, testInfo) => {
  test.slow();
  const done = advanceFirstUse(
    advanceFirstUse(createQuickStartState(), { kind: "choose-assistant", familiarId: "nova" }),
    { kind: "finish-setup", defaults: { projectId: PROJECT.id, familiarIds: ["nova"], actingFamiliarId: "nova" }, permissionMode: "read" },
  );
  await fixture(page, done);
  await page.addInitScript(() => localStorage.setItem("cave:active-familiar", "nova"));
  await page.goto("/?mode=chat");
  if ((page.viewportSize()?.width ?? 1280) < 600) await page.getByRole("button", { name: "New session", exact: true }).click();
  await checkNoticeAtEveryWidth(page, "new-chat", testInfo);
});

test("the read-only notice stays clear of the message box in an open chat", async ({ page }, testInfo) => {
  test.slow();
  const state: FirstUseState = { version: 1, revision: 8, step: "complete", outcome: "plan", defaults: { projectId: PROJECT.id, familiarIds: ["nova"], actingFamiliarId: "nova" }, practice: { approvalHeld: true, stopped: true, retried: true, verified: true }, completedAt: "2026-11-11T12:00:00.000Z" };
  await fixture(page, state);
  const at = "2026-11-11T00:00:00.000Z";
  const session = { id: "notice-thread", title: "Notice thread", familiarId: "nova", project_root: PROJECT.root, harness: "codex", status: "completed", hasLocalConversation: true, created_at: at, updated_at: at };
  const turns = [{ id: "u-1", parentId: null, role: "user", text: "What is here?", createdAt: at }, { id: "a-1", parentId: "u-1", role: "assistant", text: "A small practice project.", createdAt: at }];
  await page.route("**/api/sessions/list**", (route) => route.fulfill({ json: { ok: true, sessions: [session] } }));
  await page.route("**/api/chat/conversation/notice-thread**", (route) => route.fulfill({ json: { ok: true, conversation: { sessionId: session.id, familiarId: "nova", harness: "codex", title: session.title, activeLeafId: "a-1", turns, createdAt: at, updatedAt: at }, context: null } }));
  await page.addInitScript(() => {
    localStorage.setItem("cave:active-familiar", "nova");
    localStorage.setItem("cave:chat-composer-controls:v1", JSON.stringify({ permissionMode: "read" }));
  });
  await page.goto("/?mode=chat#chat-notice-thread");
  await expect(page.getByText("A small practice project.")).toBeVisible({ timeout: 30_000 });
  await checkNoticeAtEveryWidth(page, "open-chat", testInfo);
  if ((page.viewportSize()?.width ?? 1280) >= 600) return;
  // With the keyboard up, the action strip comes between the notice and the
  // box. A desktop browser can't raise the keyboard, so set what it sets.
  const chat = page.locator(".cave-chat-linear");
  await chat.evaluate((section) => section.setAttribute("data-keyboard-open", "true"));
  const strip = chat.locator(".cave-mobile-action-strip");
  await expect(strip).toBeVisible();
  await expectNoticeClear(page, "open-chat, keyboard up");
  const [notice, chips, tools] = await Promise.all([
    chat.locator('[aria-label="Chat access"]').boundingBox(),
    strip.locator("button").first().boundingBox(),
    chat.locator(".cave-composer-tools-tab").first().boundingBox(),
  ]);
  expect(chips!.y, "the action strip starts below the notice").toBeGreaterThanOrEqual(notice!.y + notice!.height);
  expect(tools!.y, "the Tools row starts below the action strip").toBeGreaterThanOrEqual(chips!.y + chips!.height);
});

test("Close keeps setup available and Hide turns off automatic setup on this browser", async ({ page }) => {
  const selected = advanceFirstUse(createQuickStartState(), { kind: "choose-assistant", familiarId: "nova" });
  const state = advanceFirstUse(selected, { kind: "finish-setup", defaults: { projectId: PROJECT.id, familiarIds: ["nova"], actingFamiliarId: "nova" }, permissionMode: "read" });
  const f = await fixture(page, state);
  await page.goto("/?mode=chat");
  const resume = page.getByRole("button", { name: "Continue setup", exact: true });
  const guide = page.getByRole("dialog", { name: "Get started with Cave" });
  await resume.click();
  await guide.getByRole("button", { name: "Close", exact: true }).click();
  await expect(resume).toBeVisible();
  await resume.click();
  const hide = guide.getByRole("button", { name: "Hide automatic workspace setup" });
  await expect(hide).toHaveText("Hide");
  await expect(hide).not.toHaveAttribute("aria-haspopup");
  await hide.press("Enter");
  await expect(guide).toBeHidden();
  await page.reload();
  await expect(page.getByTestId("chat-main")).toBeVisible();
  await expect(resume).toBeHidden();
  expect(await page.evaluate(() => localStorage.getItem("cave:first-use:suppressed"))).toBe("1");
  expect(f.actions).toHaveLength(0);
});

test("conversation setup keeps the draft and footer available during timeout recovery", async ({ page }, info) => {
  const selected = advanceFirstUse(createQuickStartState(), { kind: "choose-assistant", familiarId: "nova" });
  const state = advanceFirstUse(selected, { kind: "finish-setup", defaults: { projectId: PROJECT.id, familiarIds: ["nova"], actingFamiliarId: "nova" }, permissionMode: "read" });
  const f = await fixture(page, state);
  await page.goto("/");
  await expect(page.getByTestId("chat-main")).toBeVisible();
  await page.getByRole("button", { name: "Continue setup", exact: true }).click();
  const guide = page.getByRole("dialog", { name: "Get started with Cave" });
  const heading = guide.getByRole("heading", { name: "Your first message" });
  await expect(heading).toBeVisible();
  const help = guide.getByRole("button", { name: "Working with familiars 3 steps" });
  await expect(help).toHaveAttribute("aria-expanded", "false");
  await expect(help.getByText("Show")).toBeVisible();
  await help.press("Enter");
  await expect(help).toHaveAttribute("aria-expanded", "true");
  const steps = guide.locator('[data-slot="card"] > [data-slot="card-content"]').getByRole("list", { name: "Working with familiars" });
  await expect(steps).toBeVisible();
  await expect(steps.getByRole("listitem")).toHaveCount(3);
  await expect(steps.locator('[data-slot="list-row"]')).toHaveCount(3);
  await expect(help.locator('[data-slot="badge"]')).toHaveText("3 steps");
  expect(await steps.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  await expect(guide.getByText("Before sending", { exact: true })).toBeVisible();
  await expect(guide.getByText("While it runs", { exact: true })).toBeVisible();
  await expect(guide.getByText("When it finishes", { exact: true })).toBeVisible();
  await guide.screenshot({ path: info.outputPath("setup-guidance.png"), animations: "disabled" });
  await help.press("Escape");
  await expect(help).toBeFocused();
  await expect(guide.getByText("Before sending", { exact: true })).toBeHidden();
  const improve = guide.getByRole("button", { name: "Find an improvement" });
  await improve.click();
  await expect(improve).toHaveAttribute("aria-pressed", "true");
  await guide.screenshot({ path: info.outputPath("setup-conversation.png"), animations: "disabled" });
  const draft = guide.getByRole("textbox", { name: "Message draft" });
  const brief = "Help me understand the garden project.";
  await draft.fill(brief);
  await expect(improve).toHaveAttribute("aria-pressed", "false");
  await page.setViewportSize({ width: 320, height: 568 });
  const launch = guide.getByRole("button", { name: "Open in Chat" });
  await expect(draft).toHaveAccessibleDescription(/Draft only.*You choose when to send/);
  await expect(launch).toHaveAccessibleDescription(/Draft only.*You choose when to send/);
  const footer = guide.locator("footer");
  expect(await footer.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  const commands = footer.getByRole("button", { name: "Open command menu" });
  await expect(commands).toBeInViewport({ ratio: 1 });
  expect(Math.abs((await commands.boundingBox())!.y - (await launch.boundingBox())!.y)).toBeLessThan(4);
  await expect(launch).toBeInViewport({ ratio: 1 });
  await page.route("**/api/onboarding/journey", async (route) => {
    await route.fulfill({ status: 503, json: { ok: false, error: "signal timed out" } });
  }, { times: 1 });
  await page.evaluate(() => window.dispatchEvent(new Event("cave:project-access-changed")));
  const notice = guide.getByRole("alert").filter({ hasText: "Cave took too long to respond." });
  await expect(notice).toBeVisible();
  await expect(notice.getByText("signal timed out")).toBeHidden();
  await notice.getByRole("button", { name: "Details Server timeout" }).click();
  await expect(notice.getByText("signal timed out")).toBeVisible();
  await expect(launch).toBeInViewport({ ratio: 1 });
  await notice.getByRole("button", { name: "Retry" }).click();
  await expect(notice).toHaveCount(0);
  await expect(draft).toHaveValue(brief);
  await heading.scrollIntoViewIfNeeded();
  await guide.screenshot({ path: info.outputPath("setup-small-screen.png"), animations: "disabled" });
  await launch.click();
  const chat = page.getByTestId("chat-main");
  const message = chat.getByRole("textbox", { name: "Message", exact: true });
  await expect(message).toHaveValue(brief);
  expect((await message.boundingBox())!.height).toBeGreaterThanOrEqual(88);
  await expect(chat.locator(".cave-composer-send")).toHaveCSS("border-radius", await chat.evaluate(el => getComputedStyle(el).getPropertyValue("--radius-control").trim()));
  expect(f.sends).toEqual([]);
});

test("empty workspace setup hands off to Summon and waits for an explicit roster selection", async ({ page }) => {
  const f = await fixture(page);
  let created = false;
  let posts = 0;
  await page.route("**/api/familiars**", route => {
    if (route.request().method() === "POST") {
      posts++;
      expect(route.request().postDataJSON().familiar).toMatchObject({ id: "nova", displayName: "Nova", harness: "codex" });
      created = true;
      return route.fulfill({ json: { ok: true, id: "nova" } });
    }
    return route.fulfill({ json: { ok: true, familiars: created ? FAMILIARS : [] } });
  });
  await page.goto("/");
  const guide = page.getByRole("dialog", { name: "Get started with Cave" });
  const summon = guide.getByRole("button", { name: "Summon a familiar" });
  await expect(guide.getByRole("textbox", { name: "Familiar name" })).toHaveCount(0);
  await summon.click();
  const circle = page.getByRole("dialog", { name: "Summoning circle" });
  await expect(guide).toHaveCount(0);
  await circle.getByRole("button", { name: "Cancel" }).click();
  await expect(summon).toBeVisible();
  expect(posts).toBe(0);
  await summon.click();
  await circle.getByRole("radio", { name: /This Cave host/ }).click();
  await circle.getByRole("radio", { name: /Codex/i }).click();
  const next = circle.getByRole("button", { name: "Continue" });
  await next.click();
  await circle.getByPlaceholder("e.g. Wren").fill("Nova");
  await circle.getByPlaceholder("A short description of this familiar’s focus.").fill("Plan projects.");
  await next.click();
  await next.click();
  await circle.getByRole("button", { name: "Summon", exact: true }).click();
  await circle.getByRole("button", { name: "Done" }).click();
  await expect(summon).toHaveCount(0);
  expect(posts).toBe(1);
  expect(f.actions).toEqual([]);
  await guide.getByRole("button", { name: /^Nova/ }).click();
  await expect.poll(() => f.getState().step).toBe("project");
  expect(posts).toBe(1);
});

// AGY is summonable on this host (#6855) and, like Grok, never offered for a
// remote machine: Cave launches it directly, with no SSH launcher.
test("a familiar is summoned onto the Antigravity CLI on this host, and AGY is not offered over SSH", { tag: "@canonical-checkbox" }, async ({ page }) => {
  await fixture(page);
  await page.route("**/api/harnesses**", (route) => route.fulfill({ json: { ok: true, harnesses: [
    { id: "codex", label: "Codex", installed: true, chatSupported: true },
    { id: "agy", label: "Antigravity CLI", installed: true, chatSupported: true, version: "1.5.27", availability: { state: "ready" } },
  ] } }));
  let created = false;
  const posts: Array<Record<string, unknown>> = [];
  await page.route("**/api/familiars**", route => {
    if (route.request().method() === "POST") {
      posts.push(route.request().postDataJSON().familiar);
      created = true;
      return route.fulfill({ json: { ok: true, id: "nova" } });
    }
    return route.fulfill({ json: { ok: true, familiars: created ? FAMILIARS : [] } });
  });
  await page.goto("/");
  const guide = page.getByRole("dialog", { name: "Get started with Cave" });
  await guide.getByRole("button", { name: "Summon a familiar" }).click();
  const circle = page.getByRole("dialog", { name: "Summoning circle" });
  await circle.getByRole("radio", { name: /A remote machine/ }).click();
  await expect(circle.getByRole("radio", { name: /Codex/i })).toBeVisible();
  await expect(circle.getByRole("radio", { name: /Antigravity CLI/ })).toHaveCount(0);
  // A chosen vessel collapses into a summary; Change reopens the choice.
  await circle.getByRole("button", { name: "Change vessel" }).click();
  await circle.getByRole("radio", { name: /This Cave host/ }).click();
  await circle.getByRole("radio", { name: /Antigravity CLI/ }).click();
  const next = circle.getByRole("button", { name: "Continue" });
  await next.click();
  await circle.getByPlaceholder("e.g. Wren").fill("Nova");
  await circle.getByPlaceholder("A short description of this familiar’s focus.").fill("Plan projects.");
  await next.click();
  await next.click();
  await circle.getByRole("button", { name: "Summon", exact: true }).click();
  await circle.getByRole("button", { name: "Done" }).click();
  expect(posts).toHaveLength(1);
  expect(posts[0]).toMatchObject({ id: "nova", displayName: "Nova", harness: "agy" });
});

test("short setup retains the first failed request for Retry and Stop reaches cancellation", async ({ page }) => {
  const selected = advanceFirstUse(createQuickStartState(), { kind: "choose-assistant", familiarId: "nova" });
  const state = advanceFirstUse(selected, { kind: "finish-setup", defaults: { projectId: PROJECT.id, familiarIds: ["nova"], actingFamiliarId: "nova" }, permissionMode: "read" });
  await fixture(page, state);
  await page.route("**/api/chat/send", (route) => route.fulfill({ status: 503, json: { ok: false, error: "Synthetic first-send failure" } }));
  await page.goto("/?mode=home");
  await expect(page.getByRole("complementary", { name: "Getting started", exact: true })).toContainText("Your workspace is ready.");
  await page.getByRole("button", { name: "Continue setup", exact: true }).click();
  const guide = page.getByRole("dialog", { name: "Get started with Cave" });
  const starter = await guide.getByRole("textbox", { name: "Message draft" }).inputValue();
  await guide.getByRole("button", { name: "Open in Chat", exact: true }).click();
  await expect(guide).toBeHidden();
  const chat = page.getByTestId("chat-main");
  const input = chat.getByRole("textbox", { name: "Message", exact: true });
  await expect(input).toHaveValue(starter);
  await input.fill("Keep this first request after a failed send");
  await chat.getByRole("button", { name: "Send message", exact: true }).click();
  await expect(chat.getByRole("button", { name: "Retry", exact: true })).toBeVisible();
  let started = false, stopped = 0;
  let release!: () => void;
  const held = new Promise<void>((resolve) => { release = resolve; });
  await page.route("**/api/chat/stop", (route) => { stopped++; return route.fulfill({ json: { ok: true } }); });
  await page.route("**/api/chat/send", async (route) => { started = true; await held; await route.fulfill({ contentType: "text/event-stream", body: 'data: {"kind":"done"}\n\n' }).catch(() => {}); });
  await chat.getByRole("button", { name: "Retry", exact: true }).click();
  try {
    await expect.poll(() => started).toBe(true);
    await chat.getByRole("button", { name: "Cancel response", exact: true }).click();
    await expect.poll(() => stopped).toBe(1);
  } finally { release(); }
});

test("Full requires an explicit choice and opens Chat with the reviewed mode", async ({ page }) => {
  const state = { ...advanceFirstUse(createQuickStartState(), { kind: "choose-assistant", familiarId: "nova" }), defaults: { projectId: PROJECT.id, familiarIds: ["nova"], actingFamiliarId: "nova" } };
  const f = await fixture(page, state);
  await page.goto("/?mode=home");
  await page.getByRole("button", { name: "Continue setup", exact: true }).click();
  const guide = page.getByRole("dialog", { name: "Get started with Cave" });
  const full = guide.getByRole("radio", { name: /^Full Read, create/ });
  await expect(full).not.toBeChecked();
  await full.check();
  await guide.getByRole("button", { name: "Allow Full and continue", exact: true }).click();
  await expect.poll(() => f.getState().step).toBe("complete");
  expect(f.getState().permissionMode).toBe("full");
  await guide.getByRole("button", { name: "Open in Chat", exact: true }).click();
  await expect(contextButton(page.getByTestId("chat-main"))).toHaveAccessibleName(/^Project and model: Practice garden · Full, /);
  expect(f.sends).toEqual([]);
});

test("reopened Read setup overrides a conflicting Full preference only for the new chat", async ({ page }) => {
  const selected = advanceFirstUse(createQuickStartState(), { kind: "choose-assistant", familiarId: "nova" });
  const state = advanceFirstUse(selected, { kind: "finish-setup", defaults: { projectId: PROJECT.id, familiarIds: ["nova"], actingFamiliarId: "nova" }, permissionMode: "read" });
  const f = await fixture(page, state); f.allowWrite();
  await page.addInitScript(() => localStorage.setItem("cave:chat-composer-controls:v1", JSON.stringify({ permissionMode: "full" })));
  await page.goto("/?mode=home");
  await expect(page.getByRole("complementary", { name: "Getting started", exact: true })).toContainText("Your workspace is ready.");
  await page.getByRole("button", { name: "Continue setup", exact: true }).click();
  const guide = page.getByRole("dialog", { name: "Get started with Cave" });
  await expect(guide).toContainText("Read only");
  await guide.getByRole("button", { name: "Open in Chat", exact: true }).click();
  const chat = page.getByTestId("chat-main");
  await expect(contextButton(chat)).toHaveAccessibleName(/^Project and model: Practice garden · Full, /);
  await expect(chat.locator("[data-access-mode]")).toHaveAttribute("data-access-mode", "read");
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("cave:chat-composer-controls:v1")!).permissionMode)).toBe("full");
  await chat.getByRole("textbox", { name: "Message", exact: true }).fill("Explain the entry point without changing files");
  await chat.getByRole("button", { name: "Send message", exact: true }).click();
  await expect.poll(() => f.sends.length).toBe(1);
  expect(f.sends[0]).toMatchObject({ permissionMode: "read" });
});

for (const destination of ["project", "session"] as const) {
  test(`an unresolved starter replacement cannot overwrite another ${destination} draft`, async ({ page }) => {
    const selected = advanceFirstUse(createQuickStartState(), { kind: "choose-assistant", familiarId: "nova" });
    const state = advanceFirstUse(selected, { kind: "finish-setup", defaults: { projectId: PROJECT.id, familiarIds: ["nova"], actingFamiliarId: "nova" }, permissionMode: "read" });
    await fixture(page, state);
    const other = { ...PROJECT, id: "other-project", name: "Other project", root: "/synthetic/other" };
    const session = {
      id: "starter-bound",
      title: "Existing other chat",
      familiarId: "nova",
      project_root: other.root,
      harness: "codex",
      status: "completed",
      exit_code: 0,
      archived_at: null,
      attention: NO_CHAT_ATTENTION,
      hasLocalConversation: true,
      created_at: "2026-11-11T00:00:00.000Z",
      updated_at: "2026-11-11T00:00:00.000Z",
    } satisfies SessionRow;
    await page.route("**/api/projects**", (route) => route.fulfill({ json: { ok: true, projects: [PROJECT, other] } }));
    await page.route("**/api/project-grants**", (route) => route.fulfill({ json: { ok: true, grants: [PROJECT, other].map((project) => ({ familiarId: "nova", projectId: project.id, access: "read" })), accessGroups: [], supremeFamiliarId: null } }));
    await page.route("**/api/sessions/list**", (route) => route.fulfill({ json: { ok: true, sessions: [session] } }));
    await page.route("**/api/chat/conversation/starter-bound**", (route) => route.fulfill({ json: { ok: true, conversation: { sessionId: session.id, familiarId: "nova", harness: "codex", turns: [], createdAt: session.created_at, updatedAt: session.updated_at }, context: null } }));
    const key = (project: string, sessionId: string | null = null) => chatComposerDraftKey("cave:chat-composer-draft:v1", { familiarId: "nova", sessionId, project, host: "local" });
    await page.addInitScript((drafts) => { for (const [key, text] of drafts) localStorage.setItem(key, text); }, [[key(PROJECT.root), "Original project A draft"], [key(other.root), "Original project B draft"], [key(other.root, session.id), "Original session B draft"]]);
    await page.goto("/?mode=home");
    await expect(page.getByRole("complementary", { name: "Getting started", exact: true })).toContainText("Your workspace is ready.");
    await page.getByRole("button", { name: "Continue setup", exact: true }).click();
    await page.getByRole("dialog", { name: "Get started with Cave" }).getByRole("button", { name: "Open in Chat", exact: true }).click();
    const chat = page.getByTestId("chat-main");
    await expect(chat.getByRole("textbox", { name: "Message", exact: true })).toHaveValue("Original project A draft");
    await expect(chat.getByRole("button", { name: "Use starter request", exact: true })).toBeVisible();
    if (destination === "project") {
      await expect(contextButton(chat)).toHaveAccessibleName(/^Project and model: Practice garden/);
      await openContext(page, chat, "Project");
      await page.getByRole("menuitemradio", { name: /^Other project Read/ }).click();
    } else {
      await page.evaluate((sessionId) => window.dispatchEvent(new CustomEvent("cave:agents-open-session", { detail: { sessionId, familiarId: "nova" } })), session.id);
    }
    await expect(chat.getByRole("textbox", { name: "Message", exact: true })).toHaveValue(destination === "project" ? "Original project B draft" : "Original session B draft");
    await expect(chat.getByRole("button", { name: "Use starter request", exact: true })).toHaveCount(0);
  });
}

test("the reviewed familiar is restored into the global Chat filter", async ({ page }) => {
  const state: FirstUseState = { version: 1, revision: 8, step: "complete", outcome: "plan", defaults: { projectId: PROJECT.id, familiarIds: ["nova"], actingFamiliarId: "nova" }, practice: { approvalHeld: true, stopped: true, retried: true, verified: true }, completedAt: "2026-11-11T12:00:00.000Z" };
  await fixture(page, state);
  await page.goto("/?mode=chat");
  await expect.poll(() => page.evaluate(() => localStorage.getItem("cave:workspace:familiar-filter:v1"))).toBe(JSON.stringify(["nova"]));
  if (familiarColumnShown(page)) {
    await expect(columnFamiliar(page, "Nova")).toHaveAttribute("aria-pressed", "true");
  } else {
    const filter = await openChatFilter(page);
    await expect(filter.controls.getByRole("button", { name: /^Switch project:/ })).toHaveCount(0);
    await expect(filter.controls.getByRole("button", { name: "Switch familiar — current: Nova", exact: true })).toBeVisible();
    await filter.close();
  }
});

test("revoked defaults require repair and preserve their stable identities", async ({ page }) => {
  const state: FirstUseState = { version: 1, revision: 8, step: "complete", outcome: "plan", defaults: { projectId: PROJECT.id, familiarIds: ["nova"], actingFamiliarId: "nova" }, practice: { approvalHeld: true, stopped: true, retried: true, verified: true }, completedAt: "2026-11-11T12:00:00.000Z" };
  const f = await fixture(page, state);
  f.revoke();
  await page.goto("/?mode=home");
  await page.getByRole("button", { name: "Review default context", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Get started with Cave" })).toContainText("no longer has project access");
  expect(f.getState().defaults?.familiarIds).toEqual(["nova"]);
  expect(f.sends).toEqual([]);
});

async function openChatBeforeIntroduction(page: Page) {
  const mobile = (page.viewportSize()?.width ?? 0) < 768;
  if (mobile) {
    const session = { id: "intro-chat", title: "Setup context", familiarId: "nova", project_root: PROJECT.root, harness: "codex", status: "completed", hasLocalConversation: true, created_at: "2026-11-11T00:00:00.000Z", updated_at: "2026-11-11T00:00:00.000Z" };
    await page.route("**/api/sessions/list**", route => route.fulfill({ json: { ok: true, sessions: [session] } }));
    await page.route("**/api/chat/conversation/intro-chat", route => route.fulfill({ json: {
      ok: true,
      conversation: { sessionId: session.id, familiarId: "nova", harness: "codex", title: session.title, turns: [], createdAt: session.created_at, updatedAt: session.updated_at },
      context: null,
    } }));
  }
  await page.goto(mobile ? "/#chat-intro-chat" : "/");
  return page.getByTestId("chat-main");
}

test("opening the guide at Chat send preserves the draft and attachments", async ({ page }) => {
  const f = await fixture(page, advanceFirstUse(createFirstUseState(), { kind: "outcome", outcome: "plan" }));
  await page.addInitScript(() => {
    localStorage.setItem("cave:workspace:project-scope:v1", JSON.stringify("first-project"));
    localStorage.setItem("cave:workspace:familiar-scope-by-project:v1", JSON.stringify({ "first-project": ["nova"] }));
  });
  const chat = await openChatBeforeIntroduction(page);  await chat.getByRole("textbox", { name: "Message" }).fill("Keep this outcome and its evidence");
  await chat.locator('input[type="file"]').first().setInputFiles({ name: "evidence.txt", mimeType: "text/plain", buffer: Buffer.from("Acceptance evidence") });
  await expect(chat).toContainText("evidence.txt");
  await chat.getByRole("button", { name: "Send message", exact: true }).click();
  const guide = page.getByRole("dialog", { name: "Get started with Cave" });
  await expect(guide).toBeVisible();
  expect(f.sends).toEqual([]);
  await guide.getByRole("button", { name: "Close", exact: true }).click();
  await expect(chat.getByRole("textbox", { name: "Message" })).toHaveValue("Keep this outcome and its evidence");
  await expect(chat).toContainText("evidence.txt");
});

test("an unavailable runtime has a repair action and cannot finish default configuration", async ({ page }) => {
  let state = advanceFirstUse(createQuickStartState(), { kind: "choose-assistant", familiarId: "nova" });
  state = { ...state, defaults: { projectId: PROJECT.id, familiarIds: ["nova"], actingFamiliarId: "nova" } };
  const f = await fixture(page, state); f.disableRuntime();
  await page.goto("/?mode=home");
  await page.getByRole("button", { name: "Continue setup", exact: true }).click();
  const guide = page.getByRole("dialog", { name: "Get started with Cave" });
  await guide.getByRole("radio", { name: /^Read Explore files/ }).check();
  await expect(guide).toContainText("runtime is unavailable");
  await expect(guide.getByRole("button", { name: "Open setup", exact: true })).toBeVisible();
  await expect(guide.getByRole("button", { name: "Continue with Read", exact: true })).toBeDisabled();
  expect(f.getState().completedAt).toBeNull();
});

test("an unavailable Antigravity CLI assistant is sent to its Settings page, not generic setup (#6857)", async ({ page }) => {
  let state = advanceFirstUse(createQuickStartState(), { kind: "choose-assistant", familiarId: "nova" });
  state = { ...state, defaults: { projectId: PROJECT.id, familiarIds: ["nova"], actingFamiliarId: "nova" } };
  const f = await fixture(page, state);
  // Registered after the fixture, so it answers first: the assistant runs on AGY, which isn't ready.
  await page.route("**/api/onboarding/journey?runtimeFamiliarId=*", (route) => route.fulfill({ json: { ok: true, runtime: { familiarId: "nova", harness: "agy", transport: "local", state: "unavailable" } } }));
  await page.route("**/api/runtimes/agy", (route) => route.fulfill({ json: { ok: true, status: {
    installed: true, source: "homebrew", version: "1.5.27", minimumVersion: "1.5.22", belowFloor: false, signIn: "signed-out",
    canInstall: false, canUpdate: true, manualCommand: "brew upgrade --cask antigravity-cli", guidance: "Installed with Homebrew, which keeps it up to date.",
  } } }));
  await page.goto("/?mode=home");
  await page.getByRole("button", { name: "Continue setup", exact: true }).click();
  const guide = page.getByRole("dialog", { name: "Get started with Cave" });
  await guide.getByRole("radio", { name: /^Read Explore files/ }).check();
  await expect(guide.getByRole("alert").filter({ hasText: "The Antigravity CLI isn’t ready for this assistant. Install it, update it or sign in from Settings." })).toBeVisible();
  await expect(guide.getByRole("button", { name: "Open setup", exact: true })).toHaveCount(0);
  await expect(guide.getByRole("button", { name: "Continue with Read", exact: true })).toBeDisabled();
  expect(f.getState().completedAt).toBeNull();
  await guide.getByRole("button", { name: "Open Antigravity CLI settings", exact: true }).click();
  await expect(page).toHaveURL(/\/settings#agy$/);
  const settings = page.getByRole("group", { name: "Install and sign-in", exact: true });
  await expect(settings.getByRole("status").filter({ hasText: "Version 1.5.27 · signed out" })).toBeVisible();
  await expect(settings.getByRole("button", { name: "Sign in to Antigravity CLI" })).toBeVisible();
});

test("Tasks opens the introduction before a task launch can mutate or execute", async ({ page }) => {
  const f = await fixture(page, advanceFirstUse(createFirstUseState(), { kind: "outcome", outcome: "plan" }));
  const card = { id: "first-task", title: "Plan the garden", notes: "", status: "running", priority: "high", familiarId: "nova", sessionId: null, projectId: PROJECT.id, cwd: PROJECT.root, links: [], github: [], asana: [], labels: [], steps: [], lifecycle: "running", lifecycleAt: "2026-11-11T00:00:00.000Z", retryCount: 0, maxRetries: 3, createdAt: "2026-11-11T00:00:00.000Z", updatedAt: "2026-11-11T00:00:00.000Z", dependencies: [] };
  let launches = 0;
  await page.route("**/api/board", (route) => route.fulfill({ json: { ok: true, cards: [card] } }));
  await page.route("**/api/board/first-task/chat", (route) => { launches++; return route.fulfill({ status: 409, json: { ok: false, error: "Fixture must not launch" } }); });
  await page.goto("/?mode=board#card-first-task");
  await page.locator(".board-drawer-chat-cta").first().click();
  await expect(page.getByRole("dialog", { name: "Get started with Cave" })).toBeVisible();
  expect(launches).toBe(0);
  expect(f.sends).toEqual([]);
});

test("the guide contains keyboard focus and fits narrow light and alternate-theme layouts", async ({ page }, testInfo) => {
  await fixture(page, advanceFirstUse(createFirstUseState(), { kind: "outcome", outcome: "plan" }));
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 360, height: 640 });
  await page.goto("/?mode=home");
  const trigger = page.getByRole("button", { name: "Continue setup", exact: true });
  await expect(trigger).toBeEnabled();
  await trigger.focus();
  await expect(trigger).toBeFocused();
  await page.keyboard.press("Enter");
  const guide = page.getByRole("dialog", { name: "Get started with Cave" });
  await expect(guide).toBeVisible();
  await expect.poll(() => guide.evaluate((element) => element.contains(document.activeElement)), { message: "Opening setup moves focus into the guide" }).toBe(true);
  for (let index = 0; index < 18; index++) {
    await page.keyboard.press("Tab");
    const active = await page.evaluate(() => ({ tag: document.activeElement?.tagName, label: document.activeElement?.getAttribute("aria-label") }));
    await expect.poll(() => guide.evaluate((element) => element.contains(document.activeElement)), { message: `Tab ${index}: ${JSON.stringify(active)}` }).toBe(true);
  }
  for (const [theme, mode] of [["coven", "dark"], ["coven", "light"], ["claymorphism", "dark"]]) {
    await page.evaluate(([theme, mode]) => { document.documentElement.dataset.theme = theme; document.documentElement.dataset.mode = mode; }, [theme, mode]);
    expect(await guide.evaluate((element) => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
    await page.screenshot({ animations: "disabled", path: testInfo.outputPath(`guide-narrow-${theme}-${mode}.png`) });
  }
  await page.keyboard.press("Escape");
  await expect(guide).toBeHidden();
  await expect(trigger).toBeFocused();
});

for (const entry of ["live", "persisted-panel", "persisted-missing-project"] as const) {
  test(`${entry} launch keeps its prompt and explicit context while the introduction is unfinished`, async ({ page }) => {
    const f = await fixture(page, advanceFirstUse(createFirstUseState(), { kind: "outcome", outcome: "plan" }));
    const request = { familiarId: "nova", projectRoot: entry === "persisted-missing-project" ? "/synthetic/deleted" : PROJECT.root, initialPrompt: "Keep this explicit launch brief", ...(entry === "persisted-panel" ? { destination: "right-panel" } : {}) };
    await page.addInitScript(({ entry, request }) => {
      localStorage.setItem("cave:workspace:project-scope:v1", JSON.stringify("first-project"));
      localStorage.setItem("cave:workspace:familiar-scope-by-project:v1", JSON.stringify({ "first-project": ["nova"] }));
      if (entry !== "live") sessionStorage.setItem("cave:pending-agents-new-chat", JSON.stringify(request));
    }, { entry, request });
    await page.goto("/?mode=home");
    await expect(page.getByRole("button", { name: "Continue setup", exact: true })).toBeVisible();
    if (entry === "live") {
      // Live UI events require a hydrated listener; pre-hydration handoffs use the persisted cases above.
      await expect(page.getByRole("complementary", { name: "Getting started", exact: true })).toContainText("Choose an assistant, project and access. Your progress is kept.");
      await page.evaluate((request) => window.dispatchEvent(new CustomEvent("cave:agents-new-chat", { detail: request })), request);
    }
    await expect(page.getByRole("dialog", { name: "Get started with Cave" })).toBeVisible();
    expect(await page.evaluate(() => JSON.parse(sessionStorage.getItem("cave:pending-agents-new-chat") ?? "null"))).toMatchObject(request);
    expect(f.sends).toEqual([]);
  });
}

test("a removed familiar stays visible for explicit scope repair before choosing a replacement", { tag: "@canonical-checkbox" }, async ({ page }) => {
  const state: FirstUseState = { version: 1, revision: 8, step: "complete", outcome: "plan", defaults: { projectId: PROJECT.id, familiarIds: ["nova"], actingFamiliarId: "nova" }, practice: { approvalHeld: true, stopped: true, retried: true, verified: true }, completedAt: "2026-11-11T12:00:00.000Z" };
  const f = await fixture(page, state); f.revoke();
  await page.route("**/api/familiars**", (route) => route.fulfill({ json: { ok: true, familiars: [{ id: "sage", display_name: "Sage", role: "Planner", harness: "codex", projectAccess: "read" }] } }));
  await page.route("**/api/project-grants**", (route) => route.fulfill({ json: { ok: true, grants: [{ familiarId: "sage", projectId: PROJECT.id, access: "read" }], accessGroups: [], supremeFamiliarId: null } }));
  await page.goto("/?mode=home");
  await page.getByRole("button", { name: "Review default context", exact: true }).click();
  const guide = page.getByRole("dialog", { name: "Get started with Cave" });
  await guide.getByText("Familiar scope and defaults", { exact: true }).click();
  const removed = guide.getByRole("checkbox", { name: /Unavailable familiar nova/ });
  await expect(removed).toHaveAttribute("data-slot", "checkbox");
  await expect(removed).toBeChecked(); expect(f.getState().defaults?.familiarIds).toEqual(["nova"]);
  await guide.getByRole("button", { name: "Back to assistants", exact: true }).click();
  await guide.getByRole("button", { name: /^Sage/ }).click();
  await expect(guide.locator('li[aria-current="step"]')).toContainText("Choose a project");
  await guide.getByText("Familiar scope and defaults", { exact: true }).click();
  await removed.click();
  await expect(removed).toHaveCount(0); f.restore();
  await guide.getByRole("radio", { name: /^Read Explore files/ }).check();
  await guide.getByRole("button", { name: "Continue with Read", exact: true }).click();
  expect(f.getState().defaults).toEqual({ projectId: PROJECT.id, familiarIds: ["sage"], actingFamiliarId: "sage" });
});

test("a stale context form offers an explicit reload before it can save the current revision", async ({ page }) => {
  const state: FirstUseState = { version: 1, revision: 8, step: "complete", outcome: "plan", defaults: { projectId: PROJECT.id, familiarIds: ["nova"], actingFamiliarId: "nova" }, practice: { approvalHeld: true, stopped: true, retried: true, verified: true }, completedAt: "2026-11-11T12:00:00.000Z" };
  const f = await fixture(page, state);
  await page.goto("/?mode=home");
  await page.getByRole("button", { name: "Continue setup", exact: true }).click();
  const guide = page.getByRole("dialog", { name: "Get started with Cave" });
  await guide.getByRole("button", { name: "Edit context", exact: true }).click();
  await guide.getByRole("radio", { name: /^Read Explore files/ }).check();
  f.changeInOtherWindow();
  await guide.getByRole("button", { name: "Continue with Read", exact: true }).click();
  await expect(guide).toContainText("changed in another window");
  await guide.getByRole("button", { name: "Reload saved context", exact: true }).click();
  await guide.getByRole("button", { name: "Edit context", exact: true }).click();
  await guide.getByRole("radio", { name: /^Read Explore files/ }).check();
  await guide.getByRole("button", { name: "Continue with Read", exact: true }).click();
  await expect.poll(() => f.getState().revision).toBe(11);
});

test("changing from a Write actor to a Read actor requires a new access choice", async ({ page }) => {
  const state = { ...advanceFirstUse(createQuickStartState(), { kind: "choose-assistant", familiarId: "nova" }), defaults: { projectId: PROJECT.id, familiarIds: ["nova"], actingFamiliarId: "nova" } };
  const f = await fixture(page, state); f.allowWrite();
  await page.route("**/api/familiars**", (route) => route.fulfill({ json: { ok: true, familiars: [...FAMILIARS, { id: "sage", display_name: "Sage", role: "Planner", harness: "codex", projectAccess: "read" }] } }));
  await page.route("**/api/project-grants**", (route) => route.fulfill({ json: { ok: true, grants: [{ familiarId: "nova", projectId: PROJECT.id, access: "write" }, { familiarId: "sage", projectId: PROJECT.id, access: "read" }], accessGroups: [], supremeFamiliarId: null } }));
  await page.goto("/?mode=home"); await page.getByRole("button", { name: "Continue setup", exact: true }).click();
  const guide = page.getByRole("dialog", { name: "Get started with Cave" });
  await guide.getByRole("radio", { name: /^Full Read, create/ }).check();
  await guide.getByRole("button", { name: "Back to assistants", exact: true }).click();
  await guide.getByRole("button", { name: /^Sage/ }).click();
  await expect(guide.locator('li[aria-current="step"]')).toContainText("Choose a project");
  await expect(guide.getByRole("radio", { name: /^Full Read, create/ })).not.toBeChecked();
  await expect(guide.getByRole("button", { name: "Choose access to continue", exact: true })).toBeDisabled();
  const access = guide.getByRole("radiogroup", { name: "Project access for Sage" });
  const read = access.getByRole("radio", { name: /^Read Explore files/ });
  await read.focus();
  await expect(access.getByRole("radio", { checked: true })).toHaveCount(0);
  await read.press("Space");
  await expect(read).toBeChecked();
  await guide.getByRole("button", { name: "Continue with Read", exact: true }).click();
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("cave:chat-composer-controls:v1") ?? "{}").permissionMode)).toBe("read");
});

for (const presentation of ["tray"] as const) {
  test(`${presentation} restores concrete defaults and keeps its draft when introduction needs the main window`, async ({ page }) => {
    const initial: FirstUseState = { version: 1, revision: 8, step: "complete", outcome: "plan", defaults: { projectId: PROJECT.id, familiarIds: ["nova"], actingFamiliarId: "nova" }, practice: { approvalHeld: true, stopped: true, retried: true, verified: true }, completedAt: "2026-11-11T12:00:00.000Z" };
    const f = await fixture(page, initial);
    await page.addInitScript((projectId) => {
      localStorage.setItem("cave.quick-chat.last-familiar", "old-actor");
      localStorage.setItem("cave:chat:new-session-defaults:v1:nova", JSON.stringify({ projectId }));
      localStorage.setItem("cave:chat-composer-controls:v1", JSON.stringify({ permissionMode: "read" }));
    }, PROJECT.id);
    await page.goto("/quick-chat");
    const pane = page.getByRole("tabpanel");
    await expect(pane).toContainText(PROJECT.name);
    const input = pane.getByRole("combobox", { name: "Message", exact: true });
    await input.fill("Use the saved project and actor");
    await input.press("Enter");
    await expect.poll(() => f.sends.length).toBe(1);
    expect(f.sends[0]).toMatchObject({ familiarId: "nova", projectRoot: PROJECT.root, permissionMode: "read", prompt: "Use the saved project and actor" });
  });

  test(`${presentation} keeps an unfinished draft and offers an introduction handoff without execution`, async ({ page }) => {
    const initial = advanceFirstUse(advanceFirstUse(createFirstUseState(), { kind: "outcome", outcome: "plan" }), { kind: "context", defaults: { projectId: PROJECT.id, familiarIds: ["nova"], actingFamiliarId: "nova" } });
    const f = await fixture(page, initial);
    await page.goto("/quick-chat");
    const pane = page.getByRole("tabpanel");
    await expect(pane).toContainText(PROJECT.name);
    const input = pane.getByRole("combobox", { name: "Message", exact: true });
    await input.fill("Keep this compact chat brief");
    await expect(input).toHaveValue("Keep this compact chat brief");
    await input.press("Enter");
    await expect(pane.getByRole("button", { name: "Continue introduction in Cave", exact: true })).toBeVisible();
    await expect(input).toHaveValue("Keep this compact chat brief");
    const popupEvent = page.context().waitForEvent("page");
    await pane.getByRole("button", { name: "Continue introduction in Cave", exact: true }).click();
    const popup = await popupEvent;
    await expect.poll(() => popup.url()).toContain("firstUse=1");
    await popup.close();
    await expect(input).toHaveValue("Keep this compact chat brief");
    expect(f.sends).toEqual([]);
  });
}

for (const destination of ["main", "right-panel"] as const) {
test(`${destination} keeps an unavailable explicit launch for review and explicit retargeting after introduction`, async ({ page }) => {
  const initial: FirstUseState = { version: 1, revision: 8, step: "complete", outcome: "plan", defaults: { projectId: PROJECT.id, familiarIds: ["nova"], actingFamiliarId: "nova" }, practice: { approvalHeld: true, stopped: true, retried: true, verified: true }, completedAt: "2026-11-11T12:00:00.000Z" };
  const f = await fixture(page, initial);
  const request = { familiarId: "nova", projectRoot: "/synthetic/deleted", initialPrompt: "Retain this exact brief", destination };
  await page.addInitScript((request) => sessionStorage.setItem("cave:pending-agents-new-chat", JSON.stringify(request)), request);
  await page.goto("/?mode=home");
  const repair = page.getByRole("region", { name: "Chat waiting to start", exact: true });
  await expect(repair).toContainText("no longer available");
  await expect(repair).toContainText(request.initialPrompt);
  expect(await page.evaluate(() => JSON.parse(sessionStorage.getItem("cave:pending-agents-new-chat") ?? "null"))).toMatchObject(request);
  expect(f.sends).toEqual([]);
  await repair.getByRole("button", { name: /^Use Nova in / }).click();
  await expect.poll(() => f.sends.length).toBe(1);
  expect(f.sends[0]).toMatchObject({ familiarId: "nova", projectRoot: PROJECT.root, prompt: request.initialPrompt });
});
}

test("Enhance prompt and Enhance tasks open the introduction without calling a model", async ({ page }) => {
  const f = await fixture(page, advanceFirstUse(createFirstUseState(), { kind: "outcome", outcome: "plan" }));
  let enrichRequests = 0;
  await page.route("**/api/board/enrich-steps", (route) => { enrichRequests++; return route.fulfill({ status: 409, json: { ok: false, error: "Must not execute" } }); });
  await page.addInitScript(() => {
    localStorage.setItem("cave:workspace:project-scope:v1", JSON.stringify("first-project"));
    localStorage.setItem("cave:workspace:familiar-scope-by-project:v1", JSON.stringify({ "first-project": ["nova"] }));
  });
  const chat = await openChatBeforeIntroduction(page);  const input = chat.getByRole("textbox", { name: "Message", exact: true });
  await input.fill("Keep my original outcome");
  await chat.getByRole("button", { name: "Tools", exact: true }).click();
  await page.getByRole("menuitem", { name: "Enhance prompt", exact: true }).click();
  const guide = page.getByRole("dialog", { name: "Get started with Cave" });
  await expect(guide).toBeVisible();
  await guide.getByRole("button", { name: "Close", exact: true }).click();
  await expect(input).toHaveValue("Keep my original outcome");
  expect(f.sends).toEqual([]);
  if ((page.viewportSize()?.width ?? 0) >= 768) {
    await page.goto("/?mode=board");
    // Desktop names it in the Tasks toolbar; narrower windows keep the top bar's button.
    await page.getByRole("button", { name: /^Enhance (tasks|every open task)/ }).filter({ visible: true }).first().click();
    await expect(guide).toBeVisible();
  }
  expect(enrichRequests).toBe(0);
});

test("voice waits for the introduction before microphone access or conversation creation", async ({ page }) => {
  const f = await fixture(page, advanceFirstUse(createFirstUseState(), { kind: "outcome", outcome: "plan" }));
  let mints = 0;
  await page.route("**/api/chat/conversation", (route) => { mints++; return route.fulfill({ status: 409, json: { ok: false, error: "Must not mint" } }); });
  await page.addInitScript(() => {
    localStorage.setItem("cave:workspace:project-scope:v1", JSON.stringify("first-project"));
    localStorage.setItem("cave:workspace:familiar-scope-by-project:v1", JSON.stringify({ "first-project": ["nova"] }));
    Object.assign(window, { __microphoneRequests: 0 });
    Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia: async () => { (window as unknown as { __microphoneRequests: number }).__microphoneRequests++; return new MediaStream(); } } });
  });
  const mobile = (page.viewportSize()?.width ?? 0) < 768;
  if (mobile) {
    await page.route("**/api/sessions/list**", (route) => route.fulfill({ json: { ok: true, sessions: [{ id: "voice-bound", title: "Voice context", familiarId: "nova", project_root: PROJECT.root, harness: "codex", status: "completed", hasLocalConversation: true, created_at: "2026-11-11T00:00:00.000Z", updated_at: "2026-11-11T00:00:00.000Z" }] } }));
    await page.route("**/api/chat/conversation/voice-bound**", (route) => route.fulfill({ json: { ok: true, conversation: { sessionId: "voice-bound", familiarId: "nova", harness: "codex", title: "Voice context", turns: [], createdAt: "2026-11-11T00:00:00.000Z", updatedAt: "2026-11-11T00:00:00.000Z" }, context: null } }));
  }
  await page.goto(mobile ? "/?mode=chat#chat-voice-bound" : "/?mode=chat");
  const chat = page.getByTestId("chat-main");
  await expect(chat).toBeVisible();
  if (mobile) {
    await chat.getByRole("button", { name: "Tools", exact: true }).click();
    await page.getByRole("menuitem", { name: "Start voice call", exact: true }).click();
  } else {
    const call = chat.getByRole("button", { name: "Voice call", exact: true });
    await expect(call).toBeVisible();
    await call.click();
  }
  await expect(page.getByRole("dialog", { name: "Get started with Cave" })).toBeVisible();
  expect(mints).toBe(0);
  expect(await page.evaluate(() => (window as unknown as { __microphoneRequests: number }).__microphoneRequests)).toBe(0);
  expect(f.sends).toEqual([]);
});

test("an existing conversation keeps its different actor, project, mode and draft while defaults need repair", async ({ page }) => {
  const initial: FirstUseState = { version: 1, revision: 8, step: "complete", outcome: "plan", defaults: { projectId: PROJECT.id, familiarIds: ["nova"], actingFamiliarId: "nova" }, practice: { approvalHeld: true, stopped: true, retried: true, verified: true }, completedAt: "2026-11-11T12:00:00.000Z" };
  const f = await fixture(page, initial);
  f.revoke();
  const boundProject = { ...PROJECT, id: "existing-project", name: "Existing work", root: "/synthetic/existing", access: "write" };
  const sage = { ...FAMILIARS[0], id: "sage", display_name: "Sage", projectAccess: "write" };
  const session = { id: "bound-thread", title: "Already bound", familiarId: "sage", project_root: boundProject.root, harness: "codex", status: "completed", hasLocalConversation: true, created_at: "2026-11-11T00:00:00.000Z", updated_at: "2026-11-11T00:00:00.000Z" };
  await page.route("**/api/familiars**", (route) => route.fulfill({ json: { ok: true, familiars: [...FAMILIARS, sage] } }));
  await page.route("**/api/projects**", (route) => route.fulfill({ json: { ok: true, projects: [PROJECT, boundProject] } }));
  await page.route("**/api/sessions/list**", (route) => route.fulfill({ json: { ok: true, sessions: [session] } }));
  await page.route("**/api/chat/conversation/bound-thread**", (route) => route.fulfill({ json: { ok: true, conversation: { sessionId: session.id, familiarId: "sage", harness: "codex", title: session.title, turns: [], createdAt: session.created_at, updatedAt: session.updated_at }, context: null } }));
  await page.addInitScript(() => {
    localStorage.setItem("cave:workspace:project-scope:v1", JSON.stringify("existing-project"));
    localStorage.setItem("cave:workspace:familiar-scope-by-project:v1", JSON.stringify({ "existing-project": ["sage"] }));
    localStorage.setItem("cave:active-familiar", "sage");
    localStorage.setItem("cave:chat-composer-controls:v1", JSON.stringify({ permissionMode: "full" }));
  });
  await page.goto("/?mode=chat#chat-bound-thread");
  const chat = page.getByTestId("chat-main");
  const input = chat.getByRole("textbox", { name: "Message", exact: true });
  await expect(input).toBeVisible({ timeout: 30_000 });
  await input.fill("Keep the existing conversation context");
  await chat.getByRole("button", { name: (page.viewportSize()?.width ?? 0) < 768 ? "Tools" : "Session options", exact: true }).click();
  await page.getByRole("menuitem", { name: "Review default context", exact: true }).click();
  await page.getByRole("dialog", { name: "Get started with Cave" }).getByRole("button", { name: "Close", exact: true }).click();
  await expect(input).toHaveValue("Keep the existing conversation context");
  await page.evaluate(() => { localStorage.setItem("cave:chat-composer-controls:v1", JSON.stringify({ permissionMode: "read" })); window.dispatchEvent(new Event("cave:chat-composer-prefs-changed")); });
  await input.press("Enter");
  await expect.poll(() => f.sends.length).toBe(1);
  expect(f.sends[0]).toMatchObject({ familiarId: "sage", sessionId: "bound-thread", permissionMode: "full", projectRoot: boundProject.root, prompt: "Keep the existing conversation context" });
  expect(f.getState().defaults).toEqual(initial.defaults);
});


test("compact chat cannot substitute a recent or first actor for a revoked default", async ({ page }) => {
  const initial: FirstUseState = { version: 1, revision: 8, step: "complete", outcome: "plan", defaults: { projectId: PROJECT.id, familiarIds: ["removed"], actingFamiliarId: "removed" }, practice: { approvalHeld: true, stopped: true, retried: true, verified: true }, completedAt: "2026-11-11T12:00:00.000Z" };
  const f = await fixture(page, initial);
  f.revoke();
  await page.addInitScript(() => localStorage.setItem("cave.quick-chat.last-familiar", "nova"));
  await page.goto("/quick-chat");
  const pane = page.getByRole("tabpanel");
  await expect(pane.getByRole("button", { name: "Review default context in Cave", exact: true })).toBeVisible();
  const input = pane.getByRole("combobox", { name: "Message", exact: true });
  await expect(input).toHaveAttribute("placeholder", "@sage summarize what needs attention");
  await input.fill("Keep the missing actor explicit");
  await input.press("Enter");
  await expect(input).toHaveValue("Keep the missing actor explicit");
  expect(f.sends).toEqual([]);
  expect(f.getState().defaults?.actingFamiliarId).toBe("removed");
});

test("a failed default-context refresh retains the pending brief without launching through a retry", async ({ page }) => {
  const initial: FirstUseState = { version: 1, revision: 8, step: "complete", outcome: "plan", defaults: { projectId: PROJECT.id, familiarIds: ["nova"], actingFamiliarId: "nova" }, practice: { approvalHeld: true, stopped: true, retried: true, verified: true }, completedAt: "2026-11-11T12:00:00.000Z" };
  const f = await fixture(page, initial);
  await page.goto("/?mode=home");
  await expect(page.getByRole("complementary", { name: "Getting started", exact: true })).toContainText("Your workspace is ready.");
  await page.route("**/api/onboarding/journey", (route) => route.fulfill({ status: 503, json: { ok: false, error: "Saved context temporarily unavailable" } }));
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("cave:agents-new-chat", { detail: { initialPrompt: "Retain through the failed read" } })));
  await expect(page.getByRole("dialog", { name: "Get started with Cave" })).toContainText("Saved context temporarily unavailable");
  expect(await page.evaluate(() => JSON.parse(sessionStorage.getItem("cave:pending-agents-new-chat") ?? "null"))).toMatchObject({ initialPrompt: "Retain through the failed read" });
  expect(f.sends).toEqual([]);
});

test("compact default-derived drafts wait when another scope member needs repair", async ({ page }) => {
  const initial: FirstUseState = { version: 1, revision: 8, step: "complete", outcome: "plan", defaults: { projectId: PROJECT.id, familiarIds: ["nova", "sage"], actingFamiliarId: "nova" }, practice: { approvalHeld: true, stopped: true, retried: true, verified: true }, completedAt: "2026-11-11T12:00:00.000Z" };
  const f = await fixture(page, initial);
  await page.goto("/quick-chat");
  const pane = page.getByRole("tabpanel");
  await expect(pane).toContainText(PROJECT.name);
  const input = pane.getByRole("combobox", { name: "Message", exact: true });
  await input.fill("Keep the entire configured scope");
  f.revoke();
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(pane.getByRole("button", { name: "Review default context in Cave", exact: true })).toBeVisible();
  await input.press("Enter");
  await expect(input).toHaveValue("Keep the entire configured scope");
  expect(f.sends).toEqual([]);
  expect(f.getState().defaults?.familiarIds).toEqual(["nova", "sage"]);
});

for (const outcome of ["failed", "newer"] as const) {
test(`a compact skill invocation preserves the ${outcome === "failed" ? "original brief on failed validation" : "newer draft while validation finishes"}`, async ({ page }) => {
  const initial: FirstUseState = { version: 1, revision: 8, step: "complete", outcome: "plan", defaults: { projectId: PROJECT.id, familiarIds: ["nova"], actingFamiliarId: "nova" }, practice: { approvalHeld: true, stopped: true, retried: true, verified: true }, completedAt: "2026-11-11T12:00:00.000Z" };
  const f = await fixture(page, initial);
  await page.route("**/api/skills/local", (route) => route.fulfill({ json: { ok: true, skills: [{ id: "review", name: "Review", description: "Review the chosen project" }] } }));
  await page.goto("/quick-chat");
  const pane = page.getByRole("tabpanel");
  await expect(pane).toContainText(PROJECT.name);
  const input = pane.getByRole("combobox", { name: "Message", exact: true });
  await input.fill("/skill review");
  await expect(pane.getByRole("listbox", { name: "Skills", exact: true })).toBeVisible();
  await input.fill("/skill review --check");
  let release!: () => void;
  const pendingRead = new Promise<void>((resolve) => { release = resolve; });
  await page.route("**/api/onboarding/journey", async (route) => {
    await pendingRead;
    if (outcome === "failed") return route.fulfill({ status: 503, json: { ok: false, error: "Saved context unavailable" } });
    return route.fallback();
  });
  await input.press("Enter");
  await expect(input).toHaveValue("/skill review --check");
  if (outcome === "newer") await input.fill("A newer unsent thought");
  release();
  if (outcome === "failed") {
    await expect(pane).toContainText("Couldn't verify the saved default context");
    await expect(input).toHaveValue("/skill review --check");
    expect(f.sends).toEqual([]);
  } else {
    await expect.poll(() => f.sends.length).toBe(1);
    await expect(input).toHaveValue("A newer unsent thought");
    expect((f.sends[0] as { prompt: string }).prompt).toContain("--check");
  }
});
}


test("an explicit All projects overview survives hydration with configured defaults", async ({ page }) => {
  const initial: FirstUseState = { version: 1, revision: 8, step: "complete", outcome: "plan", defaults: { projectId: PROJECT.id, familiarIds: ["nova"], actingFamiliarId: "nova" }, practice: { approvalHeld: true, stopped: true, retried: true, verified: true }, completedAt: "2026-11-11T12:00:00.000Z" };
  const f = await fixture(page, initial);
  await page.addInitScript(() => {
    localStorage.setItem("cave:workspace:project-scope:v1", "null");
    localStorage.setItem("cave:workspace:familiar-scope-by-project:v1", JSON.stringify({ "__all-projects__": ["nova"] }));
  });
  await page.goto("/?mode=home");
  await expect(page.getByRole("button", { name: "Continue setup", exact: true })).toBeVisible();
  await expect.poll(() => page.evaluate(() => localStorage.getItem("cave:workspace:project-scope:v1"))).toBe("null");
  await page.reload();
  await expect(page.getByRole("button", { name: "Continue setup", exact: true })).toBeVisible();
  await expect.poll(() => page.evaluate(() => localStorage.getItem("cave:workspace:project-scope:v1"))).toBe("null");
  expect(f.sends).toEqual([]);
});


test("host Explore restores after a bound-chat deep link writes automatic composer preferences", async ({ page }) => {
  const initial: FirstUseState = { version: 1, revision: 8, step: "complete", outcome: "plan", defaults: { projectId: PROJECT.id, familiarIds: ["nova"], actingFamiliarId: "nova" }, permissionMode: "read", practice: { approvalHeld: true, stopped: true, retried: true, verified: true }, completedAt: "2026-11-11T12:00:00.000Z" };
  const f = await fixture(page, initial);
  const session = { id: "bound-mode", title: "Bound Build chat", familiarId: "nova", project_root: PROJECT.root, harness: "codex", status: "completed", hasLocalConversation: true, created_at: "2026-11-11T00:00:00.000Z", updated_at: "2026-11-11T00:00:00.000Z" };
  await page.route("**/api/sessions/list**", (route) => route.fulfill({ json: { ok: true, sessions: [session] } }));
  await page.route("**/api/chat/conversation/bound-mode**", (route) => route.fulfill({ json: { ok: true, conversation: { sessionId: session.id, familiarId: "nova", harness: "codex", turns: [], createdAt: session.created_at, updatedAt: session.updated_at }, context: null } }));
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  await page.route("**/api/onboarding/journey", async (route) => { await gate; await route.fallback(); });
  await page.goto("/?mode=chat#chat-bound-mode");
  const boundInput = page.getByTestId("chat-main").getByRole("textbox", { name: "Message", exact: true });
  await expect(boundInput).toBeVisible({ timeout: 30_000 });
  release();
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem("cave:chat-composer-controls:v1") ?? "{}").permissionMode)).toBe("read");
  await boundInput.fill("Bound mode remains independent");
  await boundInput.press("Enter");
  await expect.poll(() => f.sends.length).toBe(1);
  expect(f.sends[0]).toMatchObject({ sessionId: "bound-mode", permissionMode: "full" });
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("cave:agents-new-chat", { detail: {} })));
  const newChat = page.getByTestId("chat-main");
  await expect(newChat.getByRole("main", { name: "Work board", exact: true })).toBeVisible();
  await expect(newChat.locator(".cave-composer-panel")).toHaveAttribute("data-access-mode", "read");
  const input = newChat.getByRole("textbox", { name: "Message", exact: true });
  await input.fill("New work uses reviewed Explore");
  await expect(input).toHaveValue("New work uses reviewed Explore");
  await expect(newChat.getByRole("button", { name: "Send message", exact: true })).toBeEnabled();
  await input.press("Enter");
  await expect.poll(() => f.sends.length).toBe(2);
  expect(f.sends[1]).toMatchObject({ permissionMode: "read", projectRoot: PROJECT.root, prompt: "New work uses reviewed Explore", sessionId: null });
});

test("a completed bound chat keeps its transcript space and opens guidance from Session options", async ({ page }) => {
  const initial: FirstUseState = { version: 1, revision: 8, step: "complete", outcome: "plan", defaults: { projectId: PROJECT.id, familiarIds: ["nova"], actingFamiliarId: "nova" }, practice: { approvalHeld: true, stopped: true, retried: true, verified: true }, completedAt: "2026-11-11T12:00:00.000Z" };
  const f = await fixture(page, initial);
  const session = { id: "bound-guide", title: "Bound guidance", familiarId: "nova", project_root: PROJECT.root, harness: "codex", status: "completed", hasLocalConversation: true, created_at: "2026-11-11T00:00:00.000Z", updated_at: "2026-11-11T00:00:00.000Z" };
  await page.route("**/api/sessions/list**", (route) => route.fulfill({ json: { ok: true, sessions: [session] } }));
  await page.route("**/api/chat/conversation/bound-guide**", (route) => route.fulfill({ json: { ok: true, conversation: { sessionId: session.id, familiarId: "nova", harness: "codex", turns: [], createdAt: session.created_at, updatedAt: session.updated_at }, context: null } }));
  await page.goto("/?mode=chat#chat-bound-guide");
  const chat = page.getByTestId("chat-main");
  const input = chat.getByRole("textbox", { name: "Message", exact: true });
  await expect(input).toBeVisible();
  await input.fill("Retain this bound draft while checking guidance");
  await expect(page.locator(".first-use-nudge")).toHaveCount(0);
  const guidanceMenu = chat.getByRole("button", { name: (page.viewportSize()?.width ?? 0) < 768 ? "Tools" : "Session options", exact: true });
  await guidanceMenu.click();
  await expect(page.getByRole("menuitem", { name: "Working with familiars", exact: true })).toBeVisible();
  await page.screenshot({ animations: "disabled", path: `artifacts/issue-6458/approval-guidance-menu-${test.info().project.name}.png` });
  if ((page.viewportSize()?.width ?? 0) >= 768) {
    // Delete is the menu's last item, after guidance and any coven list (#6927).
    const items = page.locator('[role="menu"][aria-label="Chat options"] :is([role="menuitem"], [role="menuitemcheckbox"])');
    await expect(items.last()).toHaveText(/^Delete chat…$/);
  }
  await page.getByRole("menuitem", { name: "Working with familiars", exact: true }).click();
  const guide = page.getByRole("dialog", { name: "Get started with Cave" });
  await expect(guide).toBeVisible();
  await expect(guide).toHaveCSS("opacity", "1");
  await page.screenshot({ animations: "disabled", path: `artifacts/issue-6458/approval-guidance-open-${test.info().project.name}.png` });
  await guide.getByRole("button", { name: "Close", exact: true }).click();
  await expect(input).toHaveValue("Retain this bound draft while checking guidance");
  await expect(guidanceMenu).toBeFocused();
  expect(f.sends).toEqual([]);
});

test("completed setup hides the Chat nudge after conversation use and stays available in Settings", async ({ page }) => {
  const selected = advanceFirstUse(createQuickStartState(), { kind: "choose-assistant", familiarId: "nova" });
  const state = advanceFirstUse(selected, { kind: "finish-setup", defaults: { projectId: PROJECT.id, familiarIds: ["nova"], actingFamiliarId: "nova" }, permissionMode: "read" });
  await fixture(page, state);
  await page.goto("/?mode=home");
  const nudge = page.getByRole("complementary", { name: "Getting started", exact: true });
  await expect(nudge).toContainText("Your workspace is ready.");
  await page.evaluate(() => window.dispatchEvent(new Event("cave:chat-reply-completed")));
  await expect(nudge).toHaveCount(0);
  await page.reload();
  await expect(page.locator(".chat-surface")).toBeVisible();
  await expect(nudge).toHaveCount(0);
  await page.goto("/settings");
  await page.locator(".settings-shell__sidebar").getByRole("button", { name: "General", exact: true }).click();
  await page.getByRole("link", { name: "Open assistant and project setup" }).click();
  await expect(page.getByRole("dialog", { name: "Get started with Cave" })).toBeVisible();
});

test("palette keeps the task and its named familiar through required setup", async ({ page }) => {
  const f = await fixture(page);
  const writes: unknown[] = [];
  await page.route("**/api/board", async route => {
    if (route.request().method() === "POST") {
      writes.push(route.request().postDataJSON());
      return route.fulfill({ json: { ok: true, card: { id: "palette-assigned" } } });
    }
    return route.fulfill({ json: { ok: true, cards: [] } });
  });
  await page.goto("/");
  const guide = page.getByRole("dialog", { name: "Get started with Cave" });
  await guide.getByRole("button", { name: "Close", exact: true }).click();
  await page.keyboard.press("ControlOrMeta+k");
  const palette = page.getByRole("dialog", { name: "Command palette" });
  await palette.getByRole("combobox").fill("@nova Review deployment notes");
  await expect(palette.getByRole("option").first()).toContainText("Assign “Review deployment notes” to Nova");
  await palette.getByRole("combobox").press("Enter");
  await guide.getByRole("button", { name: /^Nova/ }).click();
  await guide.getByRole("button", { name: "Saved projects", exact: true }).click();
  await page.getByRole("menuitemradio", { name: `${PROJECT.name} ${PROJECT.root}`, exact: true }).click();
  await guide.getByRole("radio", { name: /^Read Explore files/ }).check();
  await guide.getByRole("button", { name: "Continue with Read", exact: true }).click();
  const assign = page.getByRole("dialog", { name: "Assign a task" });
  await expect(assign.getByLabel("Task", { exact: true })).toBeFocused();
  await expect(assign.getByLabel("Task", { exact: true })).toHaveValue("Review deployment notes");
  await expect(assign.getByRole("button", { name: "Assigned familiar" })).toContainText("Nova");
  expect(writes).toEqual([]);
  await assign.getByRole("button", { name: "Assign task", exact: true }).click();
  await expect.poll(() => writes).toEqual([{ title: "Review deployment notes", familiarId: "nova", projectId: PROJECT.id }]);
  await expect(page).toHaveURL(/#card-palette-assigned$/);
  expect(f.sends).toEqual([]);
});
