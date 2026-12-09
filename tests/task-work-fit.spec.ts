import { expect, test, type Page } from "@playwright/test";
import { installCompletedFirstUse } from "./fixtures/first-use";

// Task Work cockpit fit: the conversation must fill the cockpit at any width,
// and the collapsed code rail must be a full-height strip on the RIGHT edge.
//
// Both regressions were structural, not cosmetic:
//   1. ChatView's root (.cave-chat-linear) carries no width of its own. The
//      cockpit body is a flex ROW, so as a direct flex child the whole chat
//      shrink-wrapped to its 64rem reading measure — on a 1900px cockpit the
//      thread, header actions and composer sat crammed in the left ~1090px
//      with ~800px of dead gutter beside them. A pre-existing stretch rule was
//      scoped to `.task-work-cockpit__group`, which the bridge-backed
//      first-send branch (`initialPrompt`) never renders.
//   2. .workspace-rail-reopen is written against a flex ROW (44px wide, full
//      height, in flow so it reserves its own width). The cockpit ROOT is a
//      flex COLUMN, so hosting it there docked it as a stub in the bottom-left
//      corner under the composer.
//
// Daemon-less like every spec here: onboarding dismissed, all routes mocked.

const ISO = "2026-06-12T10:00:00.000Z";
const WIDE = { width: 1900, height: 1000 };

const FAMILIAR = {
  id: "nova",
  display_name: "Nova",
  role: "Orchestrator",
  status: "active",
  icon: "ph:sparkle-fill",
};

const card = (over: { id: string; title: string; sessionId?: string }) => ({
  notes: "",
  status: "running",
  priority: "high",
  familiarId: "nova",
  sessionId: null,
  cwd: "/repo/alpha",
  links: [],
  github: [],
  asana: [],
  labels: [],
  createdAt: ISO,
  updatedAt: ISO,
  lifecycle: "running",
  lifecycleAt: ISO,
  retryCount: 0,
  maxRetries: 3,
  steps: [],
  ...over,
});

const LINKED_CARD = card({
  id: "card-linked",
  title: "Linked task — resumes an existing work session",
  sessionId: "s-work",
});
const FRESH_CARD = card({ id: "card-fresh", title: "Fresh task — first send goes through the bridge" });

const WORK_SESSION = {
  id: "s-work",
  title: "Phase 1B: spoke protocol",
  status: "running",
  origin: "chat",
  harness: "claude",
  familiarId: "nova",
  model: "openclaw-local",
  runtime: "local",
  project_root: "/repo/alpha",
  exit_code: null,
  archived_at: null,
  created_at: ISO,
  updated_at: ISO,
};

/** All chat sends observed during this task journey. */
type SendLog = { count: number; sessions?: string[] };

async function openBoard(page: Page, cards: unknown[], sessions: unknown[], sends?: SendLog, historyText = "On it.") {
  await page.addInitScript(() => {
    window.localStorage.setItem("cave:active-familiar", "nova");
    window.localStorage.setItem("cave:onboarding:dismissed", "1");
    window.localStorage.setItem("cave:code-rail:pinned:v1", "false");
  });
  await page.route("**/api/familiars**", (route) =>
    route.fulfill({ json: { ok: true, familiars: [FAMILIAR] } }),
  );
  await page.route("**/api/sessions/list**", (route) => route.fulfill({ json: { ok: true, sessions } }));
  // ChatView refuses to auto-send until the card's root resolves to a project
  // this familiar can access (`projectLaunchReady`). Without this the bridge
  // handoff silently never sends — and a re-send assertion would be vacuous.
  const project = { id: "repo-alpha", name: "alpha", root: "/repo/alpha", access: "write", workspaceFamiliarIds: ["nova"], createdAt: ISO, updatedAt: ISO };
  await page.route("**/api/projects**", route => route.fulfill({ json: { ok: true, projects: [project] } }));
  await installCompletedFirstUse(page, { project, actingFamiliarId: "nova", familiarIds: ["nova"], permissionMode: "full" });
  await page.route("**/api/board", (route) =>
    route.request().method() === "GET"
      ? route.fulfill({ json: { ok: true, cards } })
      : route.fulfill({ json: { ok: true, card: cards[0] } }),
  );
  // A repo-linked session makes the code rail AVAILABLE; zero changed files
  // keeps it collapsed, which is exactly when the reopen strip renders.
  await page.route("**/api/changes**", (route) => route.fulfill({ json: { ok: true, files: [] } }));
  await page.route("**/api/chat/conversation/**", (route) =>
    route.fulfill({
      json: {
        ok: true,
        conversation: { turns: historyText ? [{ id: "t1", role: "assistant", text: historyText, createdAt: ISO }] : [] },
        context: {},
      },
    }),
  );
  // The bridge-backed start: board POSTs here, then hands the first prompt to
  // ChatView through TaskWorkCockpit's `initialPrompt` branch.
  await page.route("**/api/board/*/chat", (route) =>
    route.fulfill({
      json: {
        ok: true,
        sessionId: "s-bridge",
        familiarId: "nova",
        bridge: "native-chat",
        initialPrompt: "Add the Coven stateless spoke protocol.",
        card: { ...FRESH_CARD, sessionId: "s-bridge" },
      },
    }),
  );
  await page.route("**/api/chat/send**", (route) => {
    if (sends && route.request().method() === "POST") {
      sends.count += 1;
      sends.sessions?.push(String(route.request().postDataJSON().sessionId));
    }
    return route.fulfill({ json: { ok: true } });
  });

  await page.setViewportSize(WIDE);
  // `#card-<id>` is the board's own deep link into a card drawer — steadier
  // than hunting the kanban tile by its title text.
  await page.goto(`/?mode=board#card-${(cards[0] as { id: string }).id}`);
  await page.waitForSelector(".board-shell", { timeout: 30_000 });
}

/** Take the open card drawer's Work action into the cockpit. */
async function openCockpit(page: Page, action: "Start work" | "linked") {
  await page.waitForSelector(".board-drawer-field", { timeout: 30_000 });
  if (action === "Start work") {
    await page.locator(".board-drawer-chat-cta").first().click();
  } else {
    await page.locator(".board-drawer-chat-card--linked").click();
  }
  await page.waitForSelector(".task-work-cockpit .cave-chat-linear", { timeout: 30_000 });
}

/** Geometry of the cockpit body row and the chat that should fill it. */
function fit(page: Page) {
  return page.evaluate(() => {
    const rect = (el: Element | null | undefined) => {
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { left: Math.round(r.left), right: Math.round(r.right), width: Math.round(r.width), top: Math.round(r.top), bottom: Math.round(r.bottom) };
    };
    const box = (selector: string) => rect(document.querySelector(selector));
    const body = document.querySelector(".task-work-cockpit__body");
    const chat = document.querySelector(".task-work-cockpit .cave-chat-linear");
    // The rightmost edge anything in the body row reaches. Short of the body's
    // own right edge means a dead gutter — the exact regression under test.
    const rowRight = body
      ? Math.round(Math.max(...[...body.children].map((c) => c.getBoundingClientRect().right)))
      : null;
    return {
      body: rect(body),
      chat: rect(chat),
      // Whatever directly hosts the chat — the Group's conversation Panel for
      // both entry paths since cave-6une3 unified them.
      chatHost: rect(chat?.parentElement),
      header: box(".task-work-cockpit__header"),
      reopen: box(".task-work-cockpit .workspace-rail-reopen"),
      rowRight,
    };
  });
}

test.describe("Task Work cockpit fit", () => {
  test("the bridge-backed first-send conversation fills the cockpit", async ({ page }) => {
    await openBoard(page, [FRESH_CARD], []);
    await openCockpit(page, "Start work");

    const { body, chat, chatHost, header, rowRight } = await fit(page);
    expect(body).not.toBeNull();
    expect(chat).not.toBeNull();
    // ChatView mounts inside the Group's conversation Panel (cave-6une3 unified
    // both entry paths onto one tree), so its host is the Panel — the body row
    // without a collapsed-rail gutter.
    expect(chatHost!.width).toBe(body!.width);
    // The chat starts at the body's left edge and ends at the body's right edge
    // without reserving space for the tab. Before the fix the chat was
    // ~1090px inside a ~1900px body — a ~800px dead gutter.
    expect(chat!.left).toBe(body!.left);
    expect(body!.width - chat!.width).toBe(0);
    // Nothing is left over on the right.
    expect(rowRight).toBe(body!.right);
    // And the conversation spans the same measure as the full-bleed header.
    expect(body!.width).toBe(header!.width);
  });

  test("the collapsed Code tab overlays only the cockpit's right edge", async ({ page }) => {
    await openBoard(page, [FRESH_CARD], []);
    await openCockpit(page, "Start work");

    const { body, chat, reopen } = await fit(page);
    expect(reopen, "the repo-linked cockpit shows the collapsed code rail").not.toBeNull();
    // Right edge of the body, not the bottom-left corner.
    expect(reopen!.right).toBe(body!.right);
    expect(reopen!.top).toBeGreaterThan(body!.top);
    expect(reopen!.bottom).toBeLessThan(body!.bottom);
    // The chat keeps the full row width beneath the small edge affordance.
    expect(chat!.right).toBe(body!.right);
  });

  test("a resumed work session fills the cockpit too", async ({ page }) => {
    await openBoard(page, [LINKED_CARD], [WORK_SESSION]);
    await openCockpit(page, "linked");

    // A resumed session mounts the Group, and the cockpit auto-reopens the code
    // rail beside the conversation — so the chat fills its PANEL rather than the
    // whole row, and the row itself is still fully consumed.
    const { body, chat, chatHost, header, rowRight } = await fit(page);
    expect(chat!.left).toBe(chatHost!.left);
    expect(chat!.width).toBe(chatHost!.width);
    expect(chatHost!.left).toBe(body!.left);
    expect(rowRight).toBe(body!.right);
    expect(body!.width).toBe(header!.width);
  });

  test("the cockpit conversation still fills a narrow window", async ({ page }) => {
    await openBoard(page, [FRESH_CARD], []);
    await openCockpit(page, "Start work");
    await page.setViewportSize({ width: 900, height: 900 });
    await page.waitForTimeout(300);

    const { body, chat } = await fit(page);
    expect(chat!.left).toBe(body!.left);
    expect(chat!.right).toBe(body!.right);
    // No horizontal overflow off the cockpit.
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });

  // cave-6une3: the reopen strip used to be a dead end on the bridge-start
  // path — that branch mounted no rail Panel, so clicking Code hid the strip
  // and showed nothing, for the whole first work session.
  test("the code rail opens during a bridge-start work session", async ({ page }) => {
    await openBoard(page, [FRESH_CARD], []);
    await openCockpit(page, "Start work");

    const strip = page.locator(".task-work-cockpit .workspace-rail-reopen");
    await expect(strip).toBeVisible();
    await strip.click();

    // The rail actually mounts, and the strip yields to it.
    await expect(page.locator(".task-work-cockpit .workspace-rail")).toBeVisible({ timeout: 15_000 });
    await expect(strip).toHaveCount(0);

    // The conversation still fills what is left of the row — the rail reserves
    // its own width beside it rather than covering it.
    const { body, chat, chatHost, rowRight } = await fit(page);
    expect(chat!.width).toBe(chatHost!.width);
    expect(chatHost!.left).toBe(body!.left);
    expect(rowRight).toBe(body!.right);
    expect(chatHost!.width).toBeLessThan(body!.width);
  });

  // The initial task handoff remains one-shot while inspecting linked work.
  test("opening the code rail does not re-send the task's first prompt", async ({ page }) => {
    const sends: SendLog = { count: 0, sessions: [] };
    await openBoard(page, [FRESH_CARD], [], sends);
    await openCockpit(page, "Start work");

    await expect.poll(() => sends.count, { timeout: 15_000 }).toBe(1);

    await page.locator(".task-work-cockpit .workspace-rail-reopen").click();
    await expect(page.locator(".task-work-cockpit .workspace-rail")).toBeVisible({ timeout: 15_000 });
    // Collapse again, then reopen the same live handoff.
    await page.getByLabel("Collapse code rail").click();
    await expect(page.locator(".task-work-cockpit .workspace-rail-reopen")).toBeFocused({ timeout: 15_000 });
    await page.locator(".task-work-cockpit .workspace-rail-reopen").click();
    await expect(page.locator(".task-work-cockpit .workspace-rail")).toBeVisible({ timeout: 15_000 });
    await page.waitForTimeout(800);

    expect(sends.count).toBe(1);
    expect(sends.sessions).toEqual(["s-bridge"]);
  });
});

for (const [width, height] of [[1440, 900], [1024, 768], [740, 820]]) {
  test(`resumed task keeps its draft and reading position at ${width}px`, async ({ page }) => {
    const title = "Review the task conversation and its linked work across the workspace ".repeat(3).trim();
    const sends = { count: 0 };
    const text = Array.from({ length: 80 }, (_, index) => `Review paragraph ${index + 1}.`).join("\n\n");
    const github = [{ id: "linked-repo", kind: "repo", repo: "example/task", title: "Related repository", url: "https://github.com/example/task" }];
    await openBoard(page, [{ ...LINKED_CARD, title, github }], [{ ...WORK_SESSION, title }], sends, text);
    await page.setViewportSize({ width, height });
    await openCockpit(page, "linked");
    const cockpit = page.locator(".task-work-cockpit");
    const transcript = cockpit.locator(".cave-chat-transcript");
    const composer = cockpit.getByRole("textbox", { name: /message/i }).first();
    const details = cockpit.getByRole("button", { name: "Task details" });
    await expect(cockpit).toHaveAttribute("data-task-id", LINKED_CARD.id);
    await expect(cockpit).toHaveAttribute("data-session-id", WORK_SESSION.id);
    await expect(cockpit.getByText(title, { exact: true })).toHaveCount(1);
    await expect(cockpit.getByRole("region", { name: "Linked GitHub work" })).toContainText("Related repository");
    await expect(transcript).toContainText("Review paragraph 80.");
    await composer.fill("Keep this draft with the task");
    await transcript.hover();
    await page.mouse.wheel(0, -12000);
    await expect.poll(() => transcript.evaluate(el => el.scrollTop)).toBe(0);
    await transcript.hover();
    await page.mouse.wheel(0, 160);
    await expect.poll(() => transcript.evaluate(el => el.scrollTop)).toBe(160);
    const inlineClose = cockpit.getByRole("button", { name: "Collapse code rail" });
    const showCode = cockpit.getByRole("button", { name: "Show code rail" }).first();
    await expect(inlineClose.or(showCode).first()).toBeVisible();
    if (await inlineClose.isVisible()) await inlineClose.press("Enter");
    await showCode.press("Enter");
    const sheet = page.getByRole("dialog", { name: "Code rail" });
    if (await sheet.isVisible()) await page.keyboard.press("Escape");
    else await inlineClose.click();
    await expect(showCode).toBeFocused();
    await expect(composer).toHaveValue("Keep this draft with the task");
    await expect.poll(() => transcript.evaluate(el => el.scrollTop)).toBe(160);
    await details.click();
    const inspector = page.getByRole("dialog", { name: "Card inspector" });
    await expect(inspector.getByRole("button", { name: /Open conversation/ })).toBeInViewport();
    await expect(inspector.getByRole("button", { name: /Links and files.*1 link/ })).toHaveAttribute("aria-expanded", "true");
    const model = inspector.getByRole("button", { name: /Runtime model/ });
    await expect(model).toHaveAttribute("aria-expanded", "false");
    await model.press("Enter");
    await expect(inspector.getByText("This task's linked work session keeps its current model.")).toBeVisible();
    await model.press("Escape");
    await expect(model).toBeFocused();
    await expect(model).toHaveAttribute("aria-expanded", "false");
    expect(await inspector.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    await page.keyboard.press("Escape");
    await expect(details).toBeFocused();
    await expect(composer).toHaveValue("Keep this draft with the task");
    await expect.poll(() => transcript.evaluate(el => el.scrollTop)).toBe(160);
    // The header reflows across this breakpoint. Track the actual passage
    // being read, since its scrollTop can change while the text stays put.
    const passage = transcript.getByText("Review paragraph 9.", { exact: true });
    await expect(passage).toBeInViewport();
    await page.setViewportSize({ width: width === 740 ? 1024 : 740, height });
    await expect(composer).toHaveValue("Keep this draft with the task");
    await expect(cockpit).toHaveAttribute("data-session-id", WORK_SESSION.id);
    await expect(passage).toBeInViewport();
    await cockpit.getByRole("button", { name: "Tasks", exact: true }).click();
    await expect(page.locator(`[data-card-id="${LINKED_CARD.id}"]`).first()).toBeFocused();
    expect(sends.count).toBe(0);
  });
}

test("an empty linked task opens a reachable composer without sending", async ({ page }) => {
  const sends = { count: 0 };
  await openBoard(page, [LINKED_CARD], [WORK_SESSION], sends, "");
  await page.setViewportSize({ width: 740, height: 820 });
  await openCockpit(page, "linked");
  const cockpit = page.locator(".task-work-cockpit");
  await expect(cockpit).toHaveAttribute("data-session-id", WORK_SESSION.id);
  const composer = cockpit.getByRole("textbox", { name: /message/i }).first();
  await expect(composer).toBeInViewport();
  await composer.fill("My first message");
  await expect(composer).toHaveValue("My first message");
  expect(sends.count).toBe(0);
});

for (const refusal of [
  { code: "project_access_denied", status: 403, error: "Access denied", action: /Retry/, explanation: /restore its grant/ },
  { code: "project_root_unconfirmed", status: 409, error: "Confirm folder", action: /Confirm folder/, explanation: /folder to continue/ },
  { code: "unsupported_harness", status: 503, error: "Unsupported harness copilot. Configured harnesses: codex.", action: /Use Codex/, explanation: /Unsupported harness copilot/ },
]) {
  test(`a linked task explains ${refusal.code} in its inspector before sending`, async ({ page }) => {
    const sends = { count: 0 };
    await openBoard(page, [{ ...LINKED_CARD, projectId: "repo-alpha" }], [WORK_SESSION], sends);
    await page.route("**/api/board/*/chat", route => route.fulfill({
      status: refusal.status, json: { ok: false, code: refusal.code, error: refusal.error, projectId: "repo-alpha" },
    }));
    const drawer = page.getByRole("dialog", { name: "Card inspector" });
    await drawer.locator(".board-drawer-chat-card--linked").click();
    await expect(drawer).toContainText(refusal.explanation);
    await expect(drawer.getByRole("button", { name: refusal.action })).toBeVisible();
    await expect(page.locator(".task-work-cockpit")).toHaveCount(0);
    expect(sends.count).toBe(0);
  });
}
