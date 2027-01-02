import { expect, test, type Page } from "@playwright/test";
import { createOnboardingBootstrapState, ONBOARDING_BOOTSTRAP_BOUNDARIES } from "../src/lib/onboarding-bootstrap";
import { installCompletedFirstUse } from "./fixtures/first-use";

// #7104 part 1c: a run that stops says why, and offers a way on. The person's
// own Stop is not an error, a timeout says it timed out, sign-in is blamed only
// when it is the cause, and a path outside the chat's folders is named.

test.use({ serviceWorkers: "block" });

const ISO = "2026-12-01T12:00:00.000Z";
const project = { id: "stops-project", name: "Notes project", root: "/tmp/notes-project", access: "write", createdAt: ISO, updatedAt: ISO };
const FIRST = [
  { id: "r1", parentId: null, role: "user", text: "Read the notes", createdAt: ISO },
  { id: "a1", parentId: "r1", role: "assistant", text: "Read.", createdAt: ISO, lifecycle: "complete", durationMs: 60_000 },
];
type Send = { prompt?: string };

async function openChat(page: Page, options: {
  turns?: object[];
  harness?: string;
  /** What each send streams; `null` leaves the reply running. */
  reply?: object[] | null;
} = {}) {
  const { turns = FIRST, harness = "claude", reply = null } = options;
  const sends: Send[] = [];
  const stops: unknown[] = [];
  await page.context().addCookies([{ name: "cave_onboarding_dismissed", value: "1", domain: "127.0.0.1", path: "/" }]);
  await page.addInitScript(() => {
    localStorage.setItem("cave:onboarding:dismissed", "1");
    localStorage.setItem("cave:active-familiar", "nova");
    localStorage.setItem("cave:familiar:nova:last-surface", "chat");
    localStorage.setItem("cave:shell:nav-open", "0");
    localStorage.setItem("cave:shell:nav-open:source", "user");
  });
  await page.context().routeWebSocket((url) => url.pathname !== "/_next/hmr", (socket) => socket.close());
  await page.route("**/api/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    const bootstrap = createOnboardingBootstrapState(true);
    let payload: object = { ok: true };
    if (path === "/api/chat/send") {
      sends.push(route.request().postDataJSON() as Send);
      if (reply === null) return; // Still running until the person stops it.
      await route.fulfill({ contentType: "text/event-stream", body: [...reply, { kind: "done", sessionId: "stops-7104", isError: reply.some((event) => (event as { kind?: string }).kind === "error") }]
        .map((event) => `data: ${JSON.stringify(event)}\n\n`).join("") });
      return;
    }
    if (path === "/api/chat/stop") stops.push(route.request().postDataJSON());
    if (path === "/api/onboarding/bootstrap") payload = { ...bootstrap, ok: true, complete: true, needsSetup: false, status: "complete", stages: bootstrap.stages.map((stage) => ({ ...stage, status: "complete" })), boundaries: ONBOARDING_BOOTSTRAP_BOUNDARIES };
    else if (path === "/api/onboarding/status") payload = { ok: true, complete: true, steps: {}, tools: [] };
    else if (path === "/api/familiars") payload = { ok: true, familiars: [{ id: "nova", display_name: "Nova", role: "Orchestrator", status: "active", harness, icon: "ph:sparkle-fill" }] };
    else if (path === "/api/projects") payload = { ok: true, projects: [project] };
    else if (path === "/api/queue/project") payload = { ok: true, projectId: project.id, project };
    else if (path === "/api/daemon/connection") payload = { ok: true, running: true, connected: true, target: { mode: "local" } };
    else if (path === "/api/inbox") payload = { ok: true, items: [] };
    else if (path === "/api/board") payload = { ok: true, cards: [] };
    else if (path === "/api/memory") payload = { ok: true, entries: [] };
    else if (path === "/api/sessions/list") payload = { ok: true, sessions: [{ id: "stops-7104", title: "Notes chat", status: "completed", origin: "chat", project_root: project.root, harness, familiarId: "nova", exit_code: 0, archived_at: null, created_at: ISO, updated_at: ISO }] };
    else if (path.startsWith("/api/chat/conversation/")) payload = { ok: true, context: { task: null, github: [] }, conversation: { familiarId: "nova", activeLeafId: (turns.at(-1) as { id: string }).id, createdAt: ISO, turns } };
    await route.fulfill({ json: payload });
  });
  await installCompletedFirstUse(page, { project, familiarIds: ["nova"], actingFamiliarId: "nova", permissionMode: "full", harness });
  await page.goto("/?mode=chat#chat-stops-7104", { waitUntil: "domcontentloaded" });
  const chat = page.getByTestId("chat-main");
  await expect(chat.locator(".cave-composer-input")).toBeVisible({ timeout: 45_000 });
  return { chat, sends, stops };
}

async function send(chat: ReturnType<Page["getByTestId"]>, sends: Send[], text: string) {
  await chat.locator(".cave-composer-input").fill(text);
  await chat.getByRole("button", { name: "Send message" }).click();
  await expect.poll(() => sends.length).toBe(1);
}

test("your own Stop is not an error, and Continue sends one message when you press it", async ({ page }) => {
  const { chat, sends, stops } = await openChat(page);
  await send(chat, sends, "Write the notes");
  await chat.getByRole("button", { name: "Stop response" }).first().click();
  await expect.poll(() => stops.length).toBeGreaterThan(0);

  await expect(chat.getByText("You stopped this before a reply came back.")).toBeVisible();
  await expect(chat.getByText("(cancelled)")).toHaveCount(0);
  await expect(chat.getByText("Last run needs attention")).toHaveCount(0);
  await expect(chat.locator(".cave-chat-error-strip")).toHaveCount(0);

  // What is in the message box stays there, and nothing is sent on its own.
  await chat.locator(".cave-composer-input").fill("A draft to keep");
  const onward = chat.getByRole("button", { name: "Continue response" });
  await expect(onward).toBeVisible();
  if (test.info().project.name !== "desktop") expect((await onward.boundingBox())!.height, "easy to tap").toBeGreaterThanOrEqual(44);
  expect(sends).toHaveLength(1);
  // Two presses in a row are still one message.
  await onward.evaluate((button: HTMLButtonElement) => { button.click(); button.click(); });
  await expect.poll(() => sends.length).toBe(2);
  expect(sends[1]?.prompt).toContain("Continue from where you stopped.");
  await expect(chat.locator(".cave-composer-input")).toHaveValue("A draft to keep");
  await page.waitForTimeout(500);
  expect(sends).toHaveLength(2);
});

test("a reply stopped earlier still offers Continue, only as the chat's last reply", async ({ page }) => {
  const stopped = { role: "assistant", text: "(cancelled)", cancelled: true, createdAt: ISO, durationMs: 4_000 };
  const { chat, sends } = await openChat(page, { turns: [
    ...FIRST,
    { id: "r2", parentId: "a1", role: "user", text: "Write the notes", createdAt: ISO },
    { ...stopped, id: "a2", parentId: "r2" },
    { id: "r3", parentId: "a2", role: "user", text: "Try again", createdAt: ISO },
    { ...stopped, id: "a3", parentId: "r3" },
  ] });
  await expect(chat.getByText("You stopped this before a reply came back.").last()).toBeVisible();
  await expect(chat.getByRole("button", { name: "Continue response" })).toHaveCount(1);
  expect(sends).toHaveLength(0);
});

test("a timeout says it timed out", async ({ page }) => {
  const message = "Antigravity CLI ran out of time before it finished this reply. Anything it wrote is kept above. Retry, or ask for a smaller step.";
  const { chat, sends } = await openChat(page, { harness: "agy", reply: [{ kind: "error", code: "runtime_timed_out", harness: "agy", message }] });
  await send(chat, sends, "Write the notes");
  const card = chat.locator(".cave-chat-error-strip");
  await expect(card).toContainText("The reply ran out of time");
  await expect(card).toContainText(message);
  await expect(card.getByRole("button", { name: "Retry", exact: true })).toBeVisible();
  await expect(card.getByText(/sign[- ]?in/i)).toHaveCount(0);
});

test("a signed-out Grok offers its sign-in", async ({ page }) => {
  const { chat, sends } = await openChat(page, { harness: "grok", reply: [{ kind: "error", code: "harness_auth_required", harness: "grok", message: "Grok Build needs sign-in. Connect it, then retry." }] });
  await send(chat, sends, "Write the notes");
  const card = chat.locator(".cave-chat-error-strip");
  await expect(card.getByRole("button", { name: /^Sign in to Grok/ })).toBeVisible();
  await expect(card.getByRole("button", { name: "Copy command" })).toBeVisible();
  // The window runs it for you, so the command waits in Details (#7205).
  await expect(card.getByText("grok login", { exact: true })).toHaveCount(0);
  await card.getByRole("button", { name: "Details", exact: true }).click();
  await expect(card.getByText("grok login", { exact: true })).toBeVisible();
});

test("an unexplained Grok exit is not called a sign-in problem", async ({ page }) => {
  const { chat, sends } = await openChat(page, { harness: "grok", reply: [{ kind: "error", code: "runtime_process_failed", harness: "grok",
    message: "Grok Build CLI exited with an error (exit code 3) before returning a response. The runtime did not emit an error message. Check the local runtime configuration, then try again." }] });
  await send(chat, sends, "Write the notes");
  const card = chat.locator(".cave-chat-error-strip");
  await expect(card).toContainText("The reply stopped early");
  await expect(card.getByRole("button", { name: /^Sign in/ })).toHaveCount(0);
  await expect(card.getByRole("button", { name: "Retry", exact: true })).toBeVisible();
});

test("a signed-out Hermes offers the command Cave can't run for you", async ({ page }) => {
  const { chat, sends } = await openChat(page, { harness: "hermes", reply: [{ kind: "error", code: "harness_auth_required", harness: "hermes", message: "Hermes needs sign-in. Run `hermes setup` in a terminal, then retry." }] });
  await send(chat, sends, "Write the notes");
  const card = chat.locator(".cave-chat-error-strip");
  await expect(card.getByText("hermes setup", { exact: true })).toBeVisible();
  await expect(card.getByRole("button", { name: /^Sign in to/ })).toHaveCount(0);
  await expect(card.getByRole("button", { name: "Copy command" })).toBeVisible();
});

test("a path outside the chat's folders is named, and Projects is one press away", async ({ page }) => {
  const boundary = { id: "boundary-sentinel", label: "Used ~/Other/plan.md, outside this chat’s folders", status: "error",
    detail: "~/Other/plan.md (Read)\n\nAdd the folder in Projects, or give this familiar access to it there, to allow this.\n\nCave reminds the familiar of its folders with your next message." };
  const { chat, sends } = await openChat(page, { turns: [...FIRST.slice(0, 1), { ...FIRST[1], progress: [boundary] }] });
  const summary = chat.getByRole("button", { name: "Run summary", exact: true });
  await expect(summary).toContainText("Last run needs attention");
  await summary.click();
  const details = page.getByRole("dialog", { name: "Run details" });
  await expect(details.getByText(boundary.label)).toBeVisible();
  await details.getByText(boundary.label).click();
  await expect(details.getByText(/Add the folder in Projects/)).toBeVisible();
  const open = details.getByRole("button", { name: "Open Projects" });
  await expect(open).toBeVisible();
  if (test.info().project.name !== "desktop") expect((await open.boundingBox())!.height, "easy to tap").toBeGreaterThanOrEqual(44);
  const box = await open.boundingBox();
  expect(box!.x + box!.width).toBeLessThanOrEqual(page.viewportSize()!.width);
  await open.click();
  await expect(details).toBeHidden();
  expect(sends).toHaveLength(0);
});
