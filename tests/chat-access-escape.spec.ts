import { expect, test, type Page, type Route } from "@playwright/test";
import { completedFirstUsePayload } from "./fixtures/first-use";

// #6445: a Chat blocked or limited by access gets one in-place action that can
// work. Explore says it is read-only and offers Build for this chat; a ready
// Claude plan offers "Build this plan"; each access refusal names the action
// that clears it, and a runtime blocker never offers a Build that cannot run.
//
// Daemon-less (COVEN_CAVE_E2E=1): the roster, sessions, projects, grants,
// model state, send route and first-use journey are scoped page.route mocks
// (an unfinished or unverifiable journey holds every send). Listed in
// MOBILE_SURFACE_SPECS so it runs on desktop, Pixel 5 and iPhone 13.

const ISO = "2026-11-10T09:00:00.000Z";
const SESSION_ID = "access-chat";
const PREFS_KEY = "cave:chat-composer-controls:v1";
test.use({ contextOptions: { reducedMotion: "reduce" } });

type Turn = Record<string, unknown>;
type Fixture = {
  access?: "read" | "full";
  projectAccess?: "read" | "write";
  /** The project's folder holds Cave's private state (#6451). */
  projectPrivateState?: boolean;
  turns?: Turn[];
  buildUnavailable?: string;
  /** The way on the server names for that blocker (#7104). */
  buildFix?: "update-coven";
  /** The chat's runtime; Claude unless set. */
  harness?: string;
  /** Open a new chat (no session yet) instead of the saved one. */
  draft?: boolean;
  /** More registered projects, with Nova's direct grant on each. */
  extraProjects?: Array<{ id: string; name: string; root: string; access: "read" | "write" | null }>;
  send: (route: Route, count: number) => Promise<void> | void;
};

const READY: Turn = { id: "a1", parentId: null, role: "assistant", text: "Ready for a message.", createdAt: ISO };
// Claude Code 2.1.322 in `-p` plan mode writes its plan under ~/.claude/plans,
// then looks for an ExitPlanMode tool that `-p` does not offer.
const PLANNED: Turn = {
  id: "a1", parentId: null, role: "assistant", createdAt: ISO,
  text: "Plan: rename the helper and update its two callers.",
  tools: [
    { id: "t1", name: "Write", input: "/Users/val/.claude/plans/rename-helper.md", status: "done" },
    { id: "t2", name: "ToolSearch", input: "select:ExitPlanMode", status: "done" },
  ],
};

function stream(events: unknown[]) {
  return { contentType: "text/event-stream", body: events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join("") };
}

const ok = (route: Route) => route.fulfill(stream([
  { kind: "text", text: "Done." },
  { kind: "done", sessionId: SESSION_ID },
]));

async function setup(page: Page, fixture: Fixture) {
  const sends: Array<Record<string, unknown>> = [];
  const grantWrites: Array<{ method: string; body: Record<string, unknown> | null }> = [];
  let directAccess: "read" | "write" | null = fixture.projectAccess === "read" ? "read" : "write";
  const extraAccess = new Map((fixture.extraProjects ?? []).map((project) => [project.id, project.access]));
  await page.addInitScript(({ access, key }) => {
    localStorage.setItem("cave:active-familiar", "nova");
    localStorage.setItem("cave:familiar:nova:last-surface", "chat");
    localStorage.setItem("cave:onboarding:dismissed", "1");
    // A new chat launches only in an explicit project: Nova's saved default.
    localStorage.setItem("cave:chat:new-session-defaults:v1:nova", JSON.stringify({ projectId: "p1" }));
    localStorage.setItem(key, JSON.stringify({ permissionMode: access }));
  }, { access: fixture.access ?? "full", key: PREFS_KEY });
  // An already-introduced installation whose saved context is this fixture's
  // project and familiar. The grant route keeps this file's own mock below.
  const firstUse = completedFirstUsePayload({
    project: { id: "p1", name: "Coven Cave", root: "/tmp/coven-cave" },
    familiarIds: ["nova"], actingFamiliarId: "nova",
    permissionMode: fixture.access ?? "full", access: directAccess ?? "read",
  });
  await page.route("**/api/onboarding/journey**", (route) => {
    const request = route.request();
    if (request.method() !== "GET") return route.fulfill({ status: 403, json: { ok: false, error: "This fixture has already completed its introduction." } });
    const familiarId = new URL(request.url()).searchParams.get("runtimeFamiliarId");
    return route.fulfill({ json: familiarId
      ? { ok: true, runtime: { familiarId, harness: fixture.harness ?? "claude", transport: "local", state: "ready" } }
      : { ok: true, ...firstUse } });
  });
  await page.route("**/api/familiars**", (route) => route.fulfill({ json: {
    ok: true,
    familiars: [{ id: "nova", display_name: "Nova", role: "Orchestrator", status: "active", harness: fixture.harness ?? "claude", icon: "ph:sparkle-fill" }],
  } }));
  await page.route("**/api/sessions/list**", (route) => route.fulfill({ json: {
    ok: true,
    sessions: fixture.draft ? [] : [{ id: SESSION_ID, title: "Access chat", status: "idle", project_root: "/tmp/coven-cave", harness: "claude", familiarId: "nova", model: null, runtime: "local:/tmp/coven-cave", exit_code: null, archived_at: null, created_at: ISO, updated_at: ISO }],
  } }));
  await page.route("**/api/projects**", (route) => route.fulfill({ json: {
    ok: true, projects: [
      { id: "p1", name: "Coven Cave", root: "/tmp/coven-cave", access: directAccess ?? "read", ...(fixture.projectPrivateState ? { privateState: true } : {}) },
      ...(fixture.extraProjects ?? []).map((project) => ({ ...project, access: extraAccess.get(project.id) ?? undefined })),
    ],
  } }));
  await page.route("**/api/project-grants**", async (route) => {
    const request = route.request();
    if (request.method() === "GET") {
      return route.fulfill({ json: {
        ok: true, accessGroups: [], supremeFamiliarId: null, audit: [], grantChanges: [],
        grants: [
          ...(directAccess ? [{ familiarId: "nova", projectId: "p1", access: directAccess, source: "human", grantedAt: ISO }] : []),
          ...[...extraAccess].flatMap(([projectId, access]) => access ? [{ familiarId: "nova", projectId, access, source: "human", grantedAt: ISO }] : []),
        ],
      } });
    }
    const body = request.postDataJSON() as Record<string, unknown> | null;
    grantWrites.push({ method: request.method(), body });
    if (typeof body?.projectId === "string" && extraAccess.has(body.projectId)) {
      const current = extraAccess.get(body.projectId) ?? null;
      if ("expectedAccess" in body && body.expectedAccess !== current) {
        return route.fulfill({ status: 409, json: { ok: false, code: "grant_changed", current, error: "This familiar's access to the project changed after it was shown." } });
      }
      extraAccess.set(body.projectId, request.method() === "DELETE" ? null : (body.access as "read" | "write"));
      return route.fulfill({ json: { ok: true } });
    }
    // Mirrors the route's compare-and-set: a stale precondition changes nothing.
    if (body && "expectedAccess" in body && body.expectedAccess !== directAccess) {
      return route.fulfill({ status: 409, json: { ok: false, code: "grant_changed", current: directAccess,
        error: "This familiar's access to the project changed after it was shown. Review it in Projects, then try again." } });
    }
    if (request.method() === "POST" && (body?.access === "read" || body?.access === "write")) directAccess = body.access;
    if (request.method() === "DELETE") directAccess = null;
    return route.fulfill({ json: { ok: true } });
  });
  await page.route("**/api/chat/conversation/**", (route) => route.fulfill({ json: {
    ok: true, conversation: { activeLeafId: "a1", turns: fixture.turns ?? [READY] },
  } }));
  await page.route("**/api/vault**", (route) => route.fulfill({ json: { ok: true, mappings: [] } }));
  await page.route("**/api/chat/model-state**", (route) => route.fulfill({ json: {
    ok: true,
    state: { familiarId: "nova", runtime: null, harness: fixture.harness ?? "claude", effectiveModel: null, source: "runtime-default", applicationState: "saved", reason: "e2e", familiarDefaultModel: null },
    ...(fixture.buildUnavailable
      ? { access: { build: { available: false, code: "scoped_write_unavailable", message: fixture.buildUnavailable, ...(fixture.buildFix ? { fix: fixture.buildFix } : {}) } } }
      : { access: { build: { available: true } } }),
  } }));
  await page.route("**/api/chat/send", (route) => {
    sends.push(route.request().postDataJSON());
    return fixture.send(route, sends.length);
  });
  await page.goto(fixture.draft ? "/?mode=chat" : `/?mode=chat#chat-${SESSION_ID}`, { waitUntil: "domcontentloaded" });
  const chat = page.getByTestId("chat-main");
  await expect(chat.locator(".cave-composer-input")).toBeVisible({ timeout: 45_000 });
  return {
    chat, sends, grantWrites,
    storedAccess: () => page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? "{}").permissionMode, PREFS_KEY),
    /** Someone else changes the grant (another window, Projects, the phone). */
    changeGrantElsewhere: (next: "read" | "write" | null) => { directAccess = next; },
    directAccess: () => directAccess,
  };
}

async function send(chat: ReturnType<Page["getByTestId"]>, text: string) {
  await chat.locator(".cave-composer-input").fill(text);
  await chat.getByRole("button", { name: "Send message" }).click();
}

test("Explore says it is read only, and a confirmed switch puts this chat in Build", async ({ page }, testInfo) => {
  const { chat, sends, storedAccess } = await setup(page, { access: "read", send: ok });
  const bar = chat.getByRole("region", { name: "Chat access" });
  await expect(bar).toContainText("Explore · read only");
  await expect(bar).toContainText("Nova can read files but can't change them.");
  // Keyboard activation: the pressed button is gone, so focus lands in the
  // composer rather than on the page. (A tap doesn't move focus; see #6445.)
  const trigger = bar.getByRole("button", { name: "Switch to Build" });
  await trigger.focus();
  await page.keyboard.press("Enter");
  // It says what changes before anything does, and Escape changes nothing.
  const confirm = bar.getByRole("group", { name: "Confirm Build" });
  await expect(confirm).toContainText("Nova will be able to change files in Coven Cave, and in any other project where Nova has write access. This chat stays in Build until you change it. Nothing is sent yet.");
  await expect(confirm.getByRole("button", { name: "Confirm Build" })).toBeFocused();
  if (testInfo.project.use.isMobile) for (const name of ["Confirm Build", "Cancel"]) {
    expect((await confirm.getByRole("button", { name }).boundingBox())!.height, name).toBeGreaterThanOrEqual(44);
  }
  await page.keyboard.press("Escape");
  await expect(confirm).toHaveCount(0);
  await expect(trigger).toBeFocused();
  await expect(bar).toContainText("Explore · read only");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  // Typing straight away lands in the composer: focus moves in the same
  // commit that removes the button, not a frame later.
  await page.keyboard.type("Rename");
  await expect(bar).toHaveCount(0);
  await expect(chat.locator(".cave-composer-input")).toBeFocused();
  await expect(chat.locator(".cave-composer-input")).toHaveValue("Rename");
  await send(chat, "Rename the helper.");
  await expect.poll(() => sends.length).toBe(1);
  expect(sends[0].permissionMode).toBe("full");
  // Build applies to this chat; the shared composer default stays Explore.
  expect(await storedAccess()).toBe("read");
});

// #6715: one thing at a time. The question takes the bar's place, says who,
// what and where in its title and text, and fits a narrow chat.
test("reviewing write access takes the bar's place, and Cancel puts it back", async ({ page }) => {
  const { chat, grantWrites } = await setup(page, { access: "read", projectAccess: "read", send: ok });
  const bar = chat.getByRole("region", { name: "Chat access" });
  const trigger = bar.getByRole("button", { name: "Give write access…" });
  await expect(bar.getByText("Explore · read only", { exact: true })).toBeVisible();
  await trigger.focus();
  await page.keyboard.press("Enter");
  const review = bar.getByRole("group", { name: "Confirm write access" });
  await expect(review.getByText("Give Nova write access?", { exact: true })).toBeVisible();
  await expect(review).toContainText("Nova will be able to change files in Coven Cave until you change it in Projects. You can undo this.");
  await expect(trigger).toHaveCount(0);
  await expect(bar.getByText("Explore · read only", { exact: true })).toHaveCount(0);
  await expect(review.getByRole("button", { name: "Confirm write access" })).toBeFocused();
  const layout = await review.evaluate((element) => {
    const text = element.querySelector("p")!.getBoundingClientRect();
    const buttons = [...element.querySelectorAll("button")].map((button) => button.getBoundingClientRect());
    const own = element.getBoundingClientRect();
    return { width: own.width, overflow: element.scrollWidth - element.clientWidth, textWidth: text.width,
      below: buttons.every((button) => button.top >= text.bottom), inside: buttons.every((button) => button.left >= own.left && button.right <= own.right) };
  });
  expect(layout.overflow).toBeLessThanOrEqual(1);
  expect(layout.inside).toBe(true);
  // In a narrow chat the buttons move under the text instead of squeezing it.
  expect(layout.below).toBe(layout.width <= 560);
  if (layout.below) expect(layout.textWidth).toBeGreaterThan(layout.width * 0.6);
  await page.keyboard.press("Escape");
  await expect(review).toHaveCount(0);
  await expect(trigger).toBeFocused();
  expect(grantWrites).toEqual([]);
});

test("a ready Claude plan offers Build this plan", async ({ page }) => {
  const { chat, sends } = await setup(page, { access: "read", turns: [PLANNED], send: ok });
  const bar = chat.getByRole("region", { name: "Chat access" });
  await expect(bar).toContainText("Nova has a plan ready.");
  await bar.getByRole("button", { name: "Build this plan" }).click();
  await expect(bar.getByRole("group", { name: "Confirm Build" })).toContainText("Confirming also asks Nova to build the plan.");
  expect(sends).toHaveLength(0);
  await bar.getByRole("button", { name: "Confirm Build and send" }).dblclick();
  await expect.poll(() => sends.length).toBe(1);
  expect(sends[0].permissionMode).toBe("full");
  expect(String(sends[0].prompt)).toContain("plan");
  await expect(bar).toHaveCount(0);
});

test("a plan made on a read-only project can still be built after the grant", async ({ page }) => {
  const { chat, sends, grantWrites } = await setup(page, { access: "read", projectAccess: "read", turns: [PLANNED], send: ok });
  const bar = chat.getByRole("region", { name: "Chat access" });
  // Build needs write access first, and the bar says what the grant is for.
  await expect(bar.getByRole("status")).toHaveText("Coven Cave is read only for Nova. Give Nova write access to build the plan.");
  await expect(bar.getByRole("button", { name: "Build this plan" })).toHaveCount(0);
  await bar.getByRole("button", { name: "Give write access…" }).click();
  await chat.getByRole("button", { name: "Confirm write access" }).click();
  await expect.poll(() => grantWrites.length).toBe(1);
  // The grant sends nothing by itself. The plan is still one press away.
  expect(sends).toEqual([]);
  await expect(bar.getByRole("status")).toHaveText("Nova can now change files in Coven Cave. The plan is ready to build.");
  await expect(bar.getByRole("button", { name: "Undo write access" })).toBeVisible();
  await bar.getByRole("button", { name: "Build this plan" }).click();
  await expect.poll(() => sends.length).toBe(1);
  expect(sends[0].permissionMode).toBe("full");
  expect(sends[0].prompt).toBe("Go ahead and build the plan above.");
  // Sent once: the cue goes, Undo stays.
  await expect(bar.getByRole("button", { name: "Build this plan" })).toHaveCount(0);
  await expect(bar.getByRole("button", { name: "Undo write access" })).toBeVisible();
});

test("a plan-shaped tool trail on another runtime is not a Claude plan", async ({ page }) => {
  const { chat } = await setup(page, { access: "read", harness: "codex", turns: [PLANNED], send: ok });
  const bar = chat.getByRole("region", { name: "Chat access" });
  await expect(bar.getByRole("button", { name: "Switch to Build" })).toBeVisible();
  await expect(bar.getByRole("button", { name: "Build this plan" })).toHaveCount(0);
  await expect(bar).not.toContainText("plan");
});

// A Coven too old to apply Build names its update; Chat opens it (#7104).
const OLD_COVEN = "This runtime cannot safely apply project write access. Update Coven and restart Cave, then retry.";

test("Build that waits on a Coven update opens the update from the access bar (#7104)", async ({ page }) => {
  const { chat } = await setup(page, { access: "read", buildUnavailable: OLD_COVEN, buildFix: "update-coven", send: ok });
  const bar = chat.getByRole("region", { name: "Chat access" });
  await expect(bar).toContainText(OLD_COVEN);
  await bar.getByRole("button", { name: "Update Coven" }).click();
  await expect(page).toHaveURL(/\/settings#about$/);
});

test("a Build turn refused for an old Coven offers the update, and Explore (#7104)", async ({ page }) => {
  const { chat } = await setup(page, {
    send: (route) => route.fulfill(stream([
      { kind: "error", code: "scoped_write_unavailable", harness: "claude", message: OLD_COVEN, fix: "update-coven" },
      { kind: "done", sessionId: SESSION_ID, isError: true },
    ])),
  });
  await send(chat, "Rename the helper.");
  const card = chat.locator(".cave-chat-error-strip");
  await expect(card.getByRole("button", { name: "Use Explore and retry" })).toBeVisible();
  await card.getByRole("button", { name: "Update Coven" }).click();
  await expect(page).toHaveURL(/\/settings#about$/);
  // Settings is a page load away, so the message waits as this chat's draft.
  await page.goBack();
  await expect(page.getByTestId("chat-main").locator(".cave-composer-input")).toHaveValue("Rename the helper.", { timeout: 45_000 });
});

test("a runtime that cannot apply Build explains why instead of offering it", async ({ page }) => {
  const reason = "Claude can change files from Chat only on a Mac for now. Explore still works here. To make changes, choose another runtime for this familiar.";
  const { chat } = await setup(page, { access: "read", turns: [PLANNED], buildUnavailable: reason, send: ok });
  const bar = chat.getByRole("region", { name: "Chat access" });
  await expect(bar).toContainText("Explore · read only");
  await expect(bar).toContainText(reason);
  await expect(bar.getByRole("button", { name: "Switch to Build" })).toHaveCount(0);
  await expect(bar.getByRole("button", { name: "Build this plan" })).toHaveCount(0);
  // Tools → Response options follows the same report: Build is shown with
  // its reason but can't be chosen, and Explore stays selected.
  await chat.getByRole("button", { name: "Tools" }).click();
  await page.getByRole("menuitem", { name: /Response options/ }).click();
  const dialog = page.getByRole("dialog", { name: "Response options" });
  await expect(dialog).toBeVisible();
  const access = dialog.getByRole("radiogroup", { name: "Access" });
  const build = access.getByRole("radio", { name: "Build · full access" });
  await expect(build).toBeDisabled();
  await expect(access).toHaveAccessibleDescription(`Build isn't available here: ${reason}`);
  await build.dispatchEvent("click");
  await expect(access.getByRole("radio", { name: "Explore · read only" })).toHaveAttribute("aria-checked", "true");
  await expect(build).toHaveAttribute("aria-checked", "false");
});

test("a read-only project keeps the chat and offers write access with undo", async ({ page }) => {
  const { chat, sends, grantWrites } = await setup(page, {
    projectAccess: "read",
    send: (route, count) => count === 1
      ? route.fulfill({ status: 403, json: { ok: false, code: "project_write_access_required",
        error: "This project's access is read-only. Choose Read-only mode or request write access, then retry." } })
      : ok(route),
  });
  await send(chat, "Rename the helper.");
  await expect.poll(() => sends.length).toBe(1);
  // Read access was never revoked, so the transcript and the retry stay.
  await expect(chat.getByText("Ready for a message.")).toBeVisible();
  await expect(chat.getByText("Chat access changed.", { exact: false })).toHaveCount(0);
  const grant = chat.getByRole("button", { name: "Give Nova write access to Coven Cave and retry" });
  await expect(grant).toBeVisible();
  // Plain Retry would resend the refused Build turn; the two fixes replace it.
  await expect(chat.getByRole("button", { name: "Retry", exact: true })).toHaveCount(0);
  await grant.click();
  // Nothing changes until the person confirms the exact grant.
  expect(grantWrites).toEqual([]);
  await chat.getByRole("button", { name: "Confirm write access" }).click();
  await expect.poll(() => grantWrites.length).toBe(1);
  expect(grantWrites[0]).toEqual({ method: "POST", body: { targetFamiliarId: "nova", projectId: "p1", access: "write", expectedAccess: "read" } });
  await expect.poll(() => sends.length).toBe(2);
  expect(sends[1].prompt).toBe(sends[0].prompt);
  expect(sends[1].permissionMode).toBe("full");
  await chat.getByRole("button", { name: "Undo write access" }).click();
  await expect.poll(() => grantWrites.length).toBe(2);
  expect(grantWrites[1]).toEqual({ method: "POST", body: { targetFamiliarId: "nova", projectId: "p1", access: "read", expectedAccess: "write" } });
});

test("a read-only project can also retry the turn in Explore", async ({ page }) => {
  const { chat, sends, grantWrites } = await setup(page, {
    projectAccess: "read",
    send: (route, count) => count === 1
      ? route.fulfill({ status: 403, json: { ok: false, code: "project_write_access_required",
        error: "This project's access is read-only. Choose Read-only mode or request write access, then retry." } })
      : ok(route),
  });
  await send(chat, "Explain the helper.");
  await chat.getByRole("button", { name: "Use Explore and retry" }).click();
  await expect.poll(() => sends.length).toBe(2);
  expect(sends[1].prompt).toBe(sends[0].prompt);
  expect(sends[1].permissionMode).toBe("read");
  expect(grantWrites).toEqual([]);
});

test("Explore that the runtime cannot enforce offers Build and retry", async ({ page }) => {
  const { chat, sends } = await setup(page, {
    access: "read",
    send: (route, count) => count === 1
      ? route.fulfill({ status: 501, json: { ok: false, code: "read_only_unavailable",
        error: "This runtime cannot enforce Cave's Read-only mode. Switch Access to Full access or update the runtime before running it." } })
      : ok(route),
  });
  await send(chat, "Look at the helper.");
  const trigger = chat.getByRole("button", { name: "Use Build and retry" });
  await trigger.click();
  const confirm = chat.getByRole("group", { name: "Confirm Build" });
  await expect(confirm).toContainText("This chat stays in Build until you change it. Confirming also sends your message again.");
  await confirm.getByRole("button", { name: "Cancel" }).click();
  await expect(confirm).toHaveCount(0);
  await expect(chat.getByRole("region", { name: "Chat access" })).toContainText("Explore · read only");
  expect(sends).toHaveLength(1);
  await trigger.click();
  await chat.getByRole("button", { name: "Confirm Build and send" }).dblclick();
  await expect.poll(() => sends.length).toBe(2);
  // Pressed twice, sent once.
  await page.waitForTimeout(600);
  expect(sends).toHaveLength(2);
  expect(sends[1].prompt).toBe(sends[0].prompt);
  expect(sends[1].permissionMode).toBe("full");
});

test("Explore the runtime cannot enforce, on a read-only project, offers write access then Build (#7104)", async ({ page }) => {
  const { chat, sends, grantWrites } = await setup(page, {
    access: "read",
    projectAccess: "read",
    send: (route, count) => count === 1
      ? route.fulfill({ status: 501, json: { ok: false, code: "read_only_unavailable",
        error: "This runtime cannot enforce Cave's Read-only mode. Switch Access to Full access or update the runtime before running it." } })
      : ok(route),
  });
  await send(chat, "Look at the helper.");
  // Build alone would be refused here too: the project is read only.
  await expect(chat.getByRole("button", { name: "Use Build and retry" })).toHaveCount(0);
  await chat.getByRole("button", { name: "Give Nova write access to Coven Cave and retry" }).click();
  await expect(chat.getByRole("group", { name: "Confirm write access" })).toContainText("This chat also switches to Build. Confirming also sends your message again.");
  await chat.getByRole("button", { name: "Confirm write access" }).click();
  await expect.poll(() => grantWrites.length).toBe(1);
  await expect.poll(() => sends.length).toBe(2);
  expect(sends[1].prompt).toBe(sends[0].prompt);
  expect(sends[1].permissionMode).toBe("full");
});

test("neither mode can run: the card goes to a runtime choice or Setup, never back round (#7104)", async ({ page }) => {
  const { chat, sends } = await setup(page, {
    access: "read",
    harness: "opencode",
    // Explore is refused, then Build is too: no mode is left to offer.
    send: (route, count) => count === 1
      ? route.fulfill({ status: 501, json: { ok: false, code: "read_only_unavailable", error: "This runtime cannot enforce Cave's Read-only mode." } })
      : route.fulfill({ status: 409, json: { ok: false, code: "runtime_write_scope_unavailable", error: "This runtime cannot apply project write access." } }),
  });
  await send(chat, "Look at the helper.");
  await chat.getByRole("button", { name: "Use Build and retry" }).click();
  await chat.getByRole("button", { name: "Confirm Build and send" }).click();
  await expect.poll(() => sends.length).toBe(2);
  const card = chat.locator(".cave-chat-error-strip");
  await expect(card.getByRole("button", { name: "Open Setup" })).toBeVisible();
  await expect(card.getByRole("button", { name: "Use Explore and retry" })).toHaveCount(0);
  await expect(card.getByRole("button", { name: "Use Build and retry" })).toHaveCount(0);
  await card.getByRole("button", { name: "Choose a runtime" }).click();
  await expect(page.getByRole("menu", { name: "Harness" })).toBeVisible();
  await page.keyboard.press("Escape");
  expect(sends).toHaveLength(2);
  await card.getByRole("button", { name: "Open Setup" }).click();
  await expect(page.getByRole("dialog").first()).toBeVisible();
});

test("a read-only project that holds Cave's private state offers no write access, and says why (#7104)", async ({ page }) => {
  const { chat, grantWrites } = await setup(page, { access: "read", projectAccess: "read", projectPrivateState: true, turns: [PLANNED], send: ok });
  const bar = chat.getByRole("region", { name: "Chat access" });
  await expect(bar.getByRole("status")).toHaveText(
    "Coven Cave holds Cave’s private state, so it stays read only for Nova. Pick another project to use Build.");
  await expect(bar.getByRole("button", { name: "Give write access…" })).toHaveCount(0);
  expect(grantWrites).toEqual([]);
});

test("Explore the runtime cannot enforce, in a folder holding Cave's private state, offers no write access (#7104)", async ({ page }) => {
  const { chat, grantWrites } = await setup(page, {
    access: "read",
    projectAccess: "read",
    projectPrivateState: true,
    send: (route) => route.fulfill({ status: 501, json: { ok: false, code: "read_only_unavailable",
      error: "This runtime cannot enforce Cave's Read-only mode. Switch Access to Full access or update the runtime before running it." } }),
  });
  await send(chat, "Look at the helper.");
  const card = chat.locator(".cave-chat-error-strip");
  await expect(card.getByRole("button", { name: "Review project access" })).toBeVisible();
  // Its access can't be raised, so a runtime that can enforce Explore is the way on.
  await expect(card.getByRole("button", { name: "Choose a runtime" })).toBeVisible();
  await expect(card.getByRole("button", { name: /write access/ })).toHaveCount(0);
  expect(grantWrites).toEqual([]);
});

test("a runtime write-scope blocker offers Explore, never a Build that cannot run", async ({ page }) => {
  const { chat, sends } = await setup(page, {
    send: (route, count) => count === 1
      ? route.fulfill(stream([
        { kind: "error", code: "scoped_write_unavailable", harness: "claude",
          message: "Claude can change files from Chat only on a Mac for now. Explore still works here. To make changes, choose another runtime for this familiar." },
        { kind: "done", sessionId: SESSION_ID, isError: true },
      ]))
      : ok(route),
  });
  await send(chat, "Rename the helper.");
  await expect(chat.getByText("Claude can change files from Chat only on a Mac for now.", { exact: false })).toBeVisible();
  await expect(chat.getByRole("button", { name: "Use Build and retry" })).toHaveCount(0);
  // Retry stays: after a runtime switch in the composer it is a working way out (#6419).
  await expect(chat.getByRole("button", { name: "Retry", exact: true })).toBeVisible();
  await chat.getByRole("button", { name: "Use Explore and retry" }).click();
  await expect.poll(() => sends.length).toBe(2);
  expect(sends[1].prompt).toBe(sends[0].prompt);
  expect(sends[1].permissionMode).toBe("read");
});

test("a read-only project on a runtime that cannot apply Build offers Explore, not a grant", async ({ page }) => {
  const { chat, sends, grantWrites } = await setup(page, {
    projectAccess: "read",
    buildUnavailable: "This runtime cannot safely apply project write access. Update Coven and restart Cave, then retry.",
    send: (route, count) => count === 1
      ? route.fulfill({ status: 403, json: { ok: false, code: "project_write_access_required",
        error: "This project's access is read-only. Choose Read-only mode or request write access, then retry." } })
      : ok(route),
  });
  await send(chat, "Rename the helper.");
  await expect.poll(() => sends.length).toBe(1);
  const explore = chat.getByRole("button", { name: "Use Explore and retry" });
  await expect(explore).toBeVisible();
  // Write access wouldn't make Build run here, so the retry would be refused again.
  await expect(chat.getByRole("button", { name: /Give Nova write access/ })).toHaveCount(0);
  await explore.click();
  await expect.poll(() => sends.length).toBe(2);
  expect(sends[1].permissionMode).toBe("read");
  expect(grantWrites).toEqual([]);
});

test("the write-access grant works from the keyboard and keeps focus in the chat", async ({ page }) => {
  let finishRetry!: () => void;
  const retryPending = new Promise<void>((resolve) => { finishRetry = resolve; });
  const { chat, sends, grantWrites } = await setup(page, {
    projectAccess: "read",
    send: async (route, count) => {
      if (count === 1) {
        return route.fulfill({ status: 403, json: { ok: false, code: "project_write_access_required",
          error: "This project's access is read-only. Choose Read-only mode or request write access, then retry." } });
      }
      await retryPending;
      return ok(route);
    },
  });
  await send(chat, "Rename the helper.");
  const grant = chat.getByRole("button", { name: "Give Nova write access to Coven Cave and retry" });
  await grant.focus();
  await page.keyboard.press("Enter");
  const confirm = chat.getByRole("button", { name: "Confirm write access" });
  await expect(confirm).toBeFocused();
  await expect(grant).toHaveAttribute("aria-expanded", "true");
  // Escape backs out without a change and returns focus to the trigger.
  await page.keyboard.press("Escape");
  await expect(confirm).toHaveCount(0);
  await expect(grant).toBeFocused();
  expect(grantWrites).toEqual([]);
  await page.keyboard.press("Enter");
  await expect(confirm).toBeFocused();
  await page.keyboard.press("Enter");
  await expect.poll(() => grantWrites.length).toBe(1);
  await expect.poll(() => sends.length).toBe(2);
  try {
    await expect(chat.locator(".cave-composer-input")).toHaveAttribute("placeholder", /Streaming/);
    const undo = chat.getByRole("button", { name: "Undo write access" });
    await expect(undo).toBeEnabled();
    await expect(undo).toBeFocused();
    await expect(chat.getByRole("region", { name: "Chat access" }).getByRole("status")).toHaveText("Nova can now change files in Coven Cave.");
    await page.keyboard.press("Enter");
    await expect.poll(() => grantWrites.length).toBe(2);
    expect(grantWrites[1]).toEqual({ method: "POST", body: { targetFamiliarId: "nova", projectId: "p1", access: "read", expectedAccess: "write" } });
    await expect(undo).toHaveCount(0);
    await expect(chat.locator(".cave-composer-input")).toBeFocused();
  } finally {
    finishRetry();
  }
});

test("an Undo made stale by another change is refused and says so", async ({ page }) => {
  const { chat, sends, grantWrites, changeGrantElsewhere, directAccess } = await setup(page, {
    projectAccess: "read",
    send: (route, count) => count === 1
      ? route.fulfill({ status: 403, json: { ok: false, code: "project_write_access_required",
        error: "This project's access is read-only. Choose Read-only mode or request write access, then retry." } })
      : ok(route),
  });
  await send(chat, "Rename the helper.");
  await chat.getByRole("button", { name: "Give Nova write access to Coven Cave and retry" }).click();
  await chat.getByRole("button", { name: "Confirm write access" }).click();
  await expect.poll(() => sends.length).toBe(2);
  const undo = chat.getByRole("button", { name: "Undo write access" });
  await expect(undo).toBeVisible();
  // The grant is lowered elsewhere before Undo; Undo must not overwrite that.
  changeGrantElsewhere("read");
  await undo.focus();
  await page.keyboard.press("Enter");
  await expect.poll(() => grantWrites.length).toBe(2);
  expect(directAccess()).toBe("read");
  await expect(chat.getByText("Couldn't undo the access change:", { exact: false })).toBeVisible();
  await expect(chat.getByText("changed after it was shown", { exact: false })).toBeVisible();
  // Undo no longer applies, so it is withdrawn rather than left to fail again.
  await expect(undo).toHaveCount(0);
  // The button that had focus is gone: focus moves to the composer, not the page.
  await expect(chat.locator(".cave-composer-input")).toBeFocused();
});

test("a grant made in a new chat keeps its Undo once the retry starts the chat", async ({ page }, testInfo) => {
  // A phone opens Chat on its list, and in this daemon-less fixture its New
  // session button opens no draft composer. Carrying Undo onto the minted
  // session doesn't depend on layout, so this one runs on desktop.
  test.skip(testInfo.project.name !== "desktop", "No draft composer on a phone in the daemon-less fixture");
  const { chat, sends, grantWrites } = await setup(page, {
    draft: true,
    projectAccess: "read",
    send: (route, count) => count === 1
      ? route.fulfill({ status: 403, json: { ok: false, code: "project_write_access_required",
        error: "This project's access is read-only. Choose Read-only mode or request write access, then retry." } })
      : route.fulfill(stream([
        { kind: "session", sessionId: "minted-chat" },
        { kind: "text", text: "Done." },
        { kind: "done", sessionId: "minted-chat" },
      ])),
  });
  await send(chat, "Rename the helper.");
  await chat.getByRole("button", { name: "Give Nova write access to Coven Cave and retry" }).click();
  await chat.getByRole("button", { name: "Confirm write access" }).click();
  await expect.poll(() => sends.length).toBe(2);
  // The retry's first turn starts the chat. It is the same chat, so Undo stays.
  await expect.poll(() => page.evaluate(() => location.hash)).toBe("#chat-minted-chat");
  const undo = chat.getByRole("button", { name: "Undo write access" });
  await expect(undo).toBeVisible();
  await undo.click();
  await expect.poll(() => grantWrites.length).toBe(2);
  expect(grantWrites[1]).toEqual({ method: "POST", body: { targetFamiliarId: "nova", projectId: "p1", access: "read", expectedAccess: "write" } });
  await expect(undo).toHaveCount(0);
});

// #7104: a refusal the runtime reported names the action and the project, and
// offers the ways on that can work there, never the same message twice.
function refused(refusal: Record<string, unknown>, message: string) {
  return stream([
    { kind: "error", code: "write_permission_denied", harness: "claude", message, refusal },
    { kind: "done", sessionId: SESSION_ID, isError: true },
  ]);
}

test("a refusal's fix buttons are Cave's buttons, each icon beside its label", async ({ page }) => {
  const { chat } = await setup(page, {
    extraProjects: [{ id: "p2", name: "Ledger", root: "/tmp/ledger", access: "read" }],
    send: (route) => route.fulfill(refused(
      { runtime: "Claude Code", ended: false, actions: [{ operation: "change", reason: "read-only", projectId: "p2", projectName: "Ledger" }] },
      "Claude Code couldn’t change a file in Ledger.",
    )),
  });
  await send(chat, "Save the ledger.");
  const fix = chat.locator(".cave-chat-error-strip .cave-chat-error-card__actions");
  await expect(fix.getByRole("button", { name: "Continue without it" })).toBeVisible();
  // Since the shared primitives own the button styles (#6618), a bare
  // <button> with their class names renders unstyled, icon above label.
  const shapes = await fix.getByRole("button").evaluateAll((buttons) => buttons.map((button) => {
    const box = button.getBoundingClientRect();
    const icon = button.querySelector("svg")?.getBoundingClientRect();
    return {
      name: button.textContent?.trim(),
      iconBeside: icon ? Math.abs((icon.top + icon.height / 2) - (box.top + box.height / 2)) <= 2 && (icon.right <= box.left + box.width / 2 || icon.left >= box.left + box.width / 2) : true,
      // Themes paint the primary as a colour or a gradient.
      filled: getComputedStyle(button).backgroundColor !== "rgba(0, 0, 0, 0)" || getComputedStyle(button).backgroundImage !== "none",
    };
  }));
  expect(shapes.length).toBeGreaterThanOrEqual(3);
  for (const shape of shapes) expect(shape.iconBeside, shape.name).toBe(true);
  expect(shapes[0].filled, "the first fix is the primary, filled button").toBe(true);
});

test("a refusal's grant confirmation is never under the composer's floating tools", async ({ page }) => {
  const { chat } = await setup(page, {
    extraProjects: [{ id: "p2", name: "Ledger", root: "/tmp/ledger", access: "read" }],
    send: (route) => route.fulfill(refused(
      { runtime: "Claude Code", ended: false, actions: [{ operation: "change", reason: "read-only", projectId: "p2", projectName: "Ledger" }] },
      "Claude Code couldn’t change a file in Ledger.",
    )),
  });
  await send(chat, "Save the ledger.");
  const strip = chat.locator(".cave-chat-error-strip");
  await strip.getByRole("button", { name: "Give Nova write access to Ledger and retry" }).click();
  const confirm = strip.getByRole("button", { name: "Confirm write access" });
  await expect(confirm).toBeFocused();
  // The question takes the card's full width, as the actions above it do.
  const ends = await Promise.all([".chat-access-question", ".cave-chat-error-card__actions"].map(async (part) => {
    const box = (await strip.locator(part).boundingBox())!;
    return box.x + box.width;
  }));
  expect(Math.abs(ends[0]! - ends[1]!)).toBeLessThan(1);
  // On phones the tools and mode switch float above the composer's edge; a
  // long card scrolls in its own space, which must end above them.
  const covered = await confirm.evaluate((button) => {
    const box = button.getBoundingClientRect();
    return [[box.left + 4, box.top + 4], [box.right - 4, box.top + 4], [box.left + 4, box.bottom - 4], [box.right - 4, box.bottom - 4]]
      .map(([x, y]) => document.elementFromPoint(x, y))
      .filter((hit) => !hit || !button.contains(hit))
      .map((hit) => hit ? `${hit.tagName.toLowerCase()} ${hit.getAttribute("aria-label") ?? hit.textContent?.trim().slice(0, 30) ?? ""}` : "nothing");
  });
  expect(covered).toEqual([]);
});

test("a refused change names what and where, and grants access to that project (#7104)", async ({ page }) => {
  const { chat, sends, grantWrites } = await setup(page, {
    extraProjects: [{ id: "p2", name: "Ledger", root: "/tmp/ledger", access: "read" }],
    send: (route, count) => count === 1
      ? route.fulfill(refused(
        { runtime: "Claude Code", ended: false, actions: [{ operation: "change", reason: "read-only", projectId: "p2", projectName: "Ledger" }] },
        "Claude Code couldn’t change a file in Ledger. Ledger is read only for Nova. Give Nova write access and retry, or continue without it.",
      ))
      : ok(route),
  });
  await send(chat, "Update the ledger.");
  const card = chat.locator(".cave-chat-error-card");
  await expect(card.locator(".cave-chat-error-card__title")).toHaveText("Claude Code couldn’t change a file in Ledger");
  await expect(card.getByText("Ledger is read only for Nova. Give Nova write access and retry, or continue without it.", { exact: true })).toBeVisible();
  // The same Build turn would be refused again, so plain Retry is not offered.
  await expect(chat.getByRole("button", { name: "Retry", exact: true })).toHaveCount(0);
  await expect(chat.getByRole("button", { name: "Continue without it" })).toBeVisible();
  await expect(chat.getByRole("button", { name: "Review project access" })).toBeVisible();
  await chat.getByRole("button", { name: "Give Nova write access to Ledger and retry" }).click();
  // The grant lasts until it is changed, and the confirmation says so.
  await expect(chat.getByText("Nova will be able to change files in Ledger until you change it in Projects.", { exact: false })).toBeVisible();
  expect(grantWrites).toEqual([]);
  await chat.getByRole("button", { name: "Confirm write access" }).click();
  await expect.poll(() => grantWrites.length).toBe(1);
  expect(grantWrites[0]).toEqual({ method: "POST", body: { targetFamiliarId: "nova", projectId: "p2", access: "write", expectedAccess: "read" } });
  await expect.poll(() => sends.length).toBe(2);
  expect(sends[1].prompt).toBe(sends[0].prompt);
  expect(sends[1].permissionMode).toBe("full");
});

test("when no grant can help, Continue without it sends one follow-up instead of the same message (#7104)", async ({ page }) => {
  const { chat, sends, grantWrites } = await setup(page, {
    send: (route, count) => count === 1
      ? route.fulfill(refused(
        { runtime: "Claude Code", ended: false, actions: [{ operation: "change", reason: "runtime-guard", projectId: "p1", projectName: "Coven Cave" }] },
        "Claude Code couldn’t change a file in Coven Cave.",
      ))
      : ok(route),
  });
  await send(chat, "Rename the helper.");
  const card = chat.locator(".cave-chat-error-card");
  await expect(card.getByText("Nova already has write access to Coven Cave, but Claude Code refused anyway, so changing access won’t help. Continue without it, or ask for something else.", { exact: true })).toBeVisible();
  await expect(chat.getByRole("button", { name: /write access/ })).toHaveCount(0);
  await expect(chat.getByRole("button", { name: "Retry", exact: true })).toHaveCount(0);
  await chat.getByRole("button", { name: "Continue without it" }).click();
  await expect.poll(() => sends.length).toBe(2);
  expect(sends[1].prompt).toBe("Continue without changing files in Coven Cave. Don’t try that again; tell me what you couldn’t do.");
  expect(grantWrites).toEqual([]);
});

test("Cave's private folder is never offered, and the card says why (#7104)", async ({ page }) => {
  const { chat } = await setup(page, {
    send: (route) => route.fulfill(refused(
      { runtime: "Claude Code", ended: false, actions: [{ operation: "change", reason: "private-folder" }] },
      "Claude Code couldn’t change a file in Cave’s private folder.",
    )),
  });
  await send(chat, "Tidy your settings.");
  const card = chat.locator(".cave-chat-error-card");
  await expect(card.locator(".cave-chat-error-card__title")).toHaveText("Claude Code couldn’t change a file in Cave’s private folder");
  await expect(card.getByText("Cave never gives familiars access to its private folder. Continue without it, or ask for something else.", { exact: true })).toBeVisible();
  await card.getByRole("button", { name: "Details", exact: true }).click();
  await expect(card.getByText("The folder holds Cave’s own settings, grants and chats.", { exact: true })).toBeVisible();
  await expect(chat.getByRole("button", { name: /access/ })).toHaveCount(0);
  await expect(chat.getByRole("button", { name: "Continue without it" })).toBeVisible();
});

test("a change refused in Explore offers Build, and Build retries the same message (#7104)", async ({ page }) => {
  const { chat, sends } = await setup(page, {
    access: "read",
    harness: "agy",
    send: (route, count) => count === 1
      ? route.fulfill(stream([
        { kind: "error", code: "action_refused", harness: "agy",
          message: "Antigravity CLI couldn’t change a file in Coven Cave.",
          refusal: { runtime: "Antigravity CLI", ended: false, actions: [{ operation: "change", reason: "explore", projectId: "p1", projectName: "Coven Cave" }] } },
        { kind: "done", sessionId: SESSION_ID, isError: true },
      ]))
      : ok(route),
  });
  await send(chat, "Rename the helper.");
  const card = chat.locator(".cave-chat-error-card");
  await expect(card.locator(".cave-chat-error-card__title")).toHaveText("Antigravity CLI couldn’t change a file in Coven Cave");
  await expect(card.getByText("Nova is in Explore, which only reads. Use Build and retry, or continue without it.", { exact: true })).toBeVisible();
  await expect(chat.getByRole("button", { name: "Retry", exact: true })).toHaveCount(0);
  await expect(chat.getByRole("button", { name: "Continue without it" })).toBeVisible();
  await chat.getByRole("button", { name: "Use Build and retry" }).click();
  expect(sends).toHaveLength(1);
  await chat.getByRole("button", { name: "Confirm Build and send" }).click();
  await expect.poll(() => sends.length).toBe(2);
  expect(sends[1].prompt).toBe(sends[0].prompt);
  expect(sends[1].permissionMode).toBe("full");
});

test("a command Antigravity never runs offers only a way on without it (#7104)", async ({ page }) => {
  const { chat, sends } = await setup(page, {
    harness: "agy",
    send: (route, count) => count === 1
      ? route.fulfill(stream([
        { kind: "error", code: "action_refused", harness: "agy",
          message: "Antigravity CLI couldn’t run a command.",
          refusal: { runtime: "Antigravity CLI", ended: true, actions: [{ operation: "command", reason: "no-commands" }] } },
        { kind: "assistant_chunk", text: "_Antigravity CLI couldn’t run a command, so it stopped without a reply._" },
        { kind: "done", sessionId: SESSION_ID, isError: true },
      ]))
      : ok(route),
  });
  await send(chat, "Run the tests.");
  const card = chat.locator(".cave-chat-error-card");
  await expect(card.getByText("Antigravity CLI doesn’t run commands in Cave. Continue without it, or ask for something else.", { exact: true })).toBeVisible();
  // The card's own row: the composer keeps its access menu.
  const strip = chat.locator(".cave-chat-error-strip");
  await expect(strip.getByRole("button", { name: /access|Build|Explore|Retry/ })).toHaveCount(0);
  await strip.getByRole("button", { name: "Continue without it" }).click();
  await expect.poll(() => sends.length).toBe(2);
  expect(sends[1].prompt).toBe("Continue without running commands. Don’t try that again; tell me what you couldn’t do.");
});

test("Codex's own sandbox names the setting, opens its guide, and offers no grant (#6824)", async ({ page }) => {
  // The guide opens in Cave's Browser surface; never fetch the real page.
  await page.route("https://github.com/**", (route) => route.fulfill({ contentType: "text/html", body: "<title>Guide</title>" }));
  const { chat, sends, grantWrites } = await setup(page, {
    harness: "codex",
    send: (route, count) => count === 1
      ? route.fulfill(stream([
        { kind: "text", text: "I couldn't save the file." },
        { kind: "error", code: "action_refused", harness: "codex",
          message: "Codex’s own sandbox refused a change in Coven Cave.",
          refusal: { runtime: "Codex", ended: false, actions: [{ operation: "change", reason: "runtime-sandbox", projectId: "p1", projectName: "Coven Cave" }] } },
        { kind: "done", sessionId: SESSION_ID, isError: true },
      ]))
      : ok(route),
  });
  await send(chat, "Save the fixture.");
  const card = chat.locator(".cave-chat-error-card");
  await expect(card.locator(".cave-chat-error-card__title")).toHaveText("Codex’s own sandbox refused a change in Coven Cave");
  await expect(card.getByText("Codex is set to read only. Change its sandbox setting and retry, or continue without this change.", { exact: true })).toBeVisible();
  await card.getByRole("button", { name: "Details", exact: true }).click();
  await expect(card.getByText("sandbox_mode in ~/.codex/config.toml", { exact: true })).toBeVisible();
  const strip = chat.locator(".cave-chat-error-strip");
  // Nova already has write access; a grant can't widen Codex's sandbox.
  await expect(strip.getByRole("button", { name: /access/ })).toHaveCount(0);
  await expect(strip.getByRole("button", { name: "Continue without it" })).toBeVisible();
  await strip.getByRole("button", { name: "How to change Codex’s sandbox" }).click();
  // Cave's own Browser surface opens the docs section.
  await expect(page.getByRole("textbox", { name: "Address bar" })).toHaveValue(
    "https://github.com/OpenCoven/coven-cave/blob/main/docs/local-models.md#full-access-and-codexs-sandbox",
  );
  expect(sends).toHaveLength(1);
  expect(grantWrites).toEqual([]);
});

// #7179 review: Grok's Build runs with no sandbox and no permission checks, so
// the confirmation can't stop at "projects where Nova has write access".
test("confirming Build says when the runtime isn't held to the familiar's projects (#7104)", async ({ page }) => {
  const { chat, sends } = await setup(page, { access: "read", harness: "grok", send: ok });
  const bar = chat.getByRole("region", { name: "Chat access" });
  await bar.getByRole("button", { name: "Switch to Build" }).click();
  const confirm = bar.getByRole("group", { name: "Confirm Build" });
  await expect(confirm).toContainText("Cave can’t hold Grok Build to that: in Build it runs without a sandbox or permission checks, so it can change any file you can.");
  await confirm.getByRole("button", { name: "Cancel" }).click();
  await expect(bar).toContainText("Explore · read only");
  expect(sends).toHaveLength(0);
});

// #7179 review: access revoked while a saved chat is open. The history goes,
// Retry and files stay dropped, and the person's own words come back.
for (const status of [401, 403]) test(`a saved chat refused with ${status} gives the words back (#7104)`, async ({ page }) => {
  let deny!: () => void;
  const held = new Promise<void>((resolve) => { deny = resolve; });
  const { chat, sends } = await setup(page, { send: async (route) => {
    await held;
    await route.fulfill({ status, json: { ok: false, error: "Forbidden" } });
  } });
  const input = chat.locator(".cave-composer-input");
  await chat.locator('input[type="file"]').first().setInputFiles({ name: "facts.txt", mimeType: "text/plain", buffer: Buffer.from("two facts") });
  await expect(chat.locator(".cave-composer-panel").getByText("facts.txt")).toBeVisible();
  await send(chat, "Check the facts");
  await expect.poll(() => sends.length).toBe(1);
  await input.fill("and the dates");
  deny();
  await expect(chat.getByText("Chat access changed", { exact: true })).toBeVisible();
  // The message box waits until the chat can be opened again, and says so.
  await expect(chat.getByText("Your message is saved and will be in the message box.", { exact: false })).toBeVisible();
  await expect(input).toHaveCount(0);
  await expect(chat.getByText("Ready for a message.")).toHaveCount(0);
  await chat.getByRole("button", { name: "Retry", exact: true }).click();
  await expect(chat.getByText("Ready for a message.")).toBeVisible();
  await expect(input).toHaveValue("Check the facts\n\nand the dates");
  await expect(chat.getByText("Your message is back in the message box, but its files weren’t kept. Add them again before you send.")).toBeVisible();
  await expect(chat.locator(".cave-composer-panel").getByText("facts.txt")).toHaveCount(0);
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(input).toHaveValue("Check the facts\n\nand the dates");
  // Only the person's own Send sends it again.
  expect(sends).toHaveLength(1);
});

test("a Build turn refused on a project holding Cave's private state never suggests write access (#7104)", async ({ page }) => {
  const { chat, sends } = await setup(page, {
    projectAccess: "read", projectPrivateState: true,
    send: (route) => route.fulfill({ status: 403, json: { ok: false, code: "project_write_access_required", error: "Write access is required." } }),
  });
  await send(chat, "Rename the helper.");
  const card = chat.locator(".cave-chat-error-card");
  await expect(card.getByText("Coven Cave holds Cave’s private state, so it stays read only for Nova and this Build turn didn't run. Retry in Explore, or pick another project.")).toBeVisible();
  await expect(card.getByText("Give write access", { exact: false })).toHaveCount(0);
  await expect(card.getByRole("button", { name: "Use Explore and retry" })).toBeVisible();
  expect(sends).toHaveLength(1);
});
