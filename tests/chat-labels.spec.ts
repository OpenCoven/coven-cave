import { expect, test, type Page } from "@playwright/test";
import { createOnboardingBootstrapState, ONBOARDING_BOOTSTRAP_BOUNDARIES } from "../src/lib/onboarding-bootstrap";
import { installCompletedFirstUse } from "./fixtures/first-use";

// #7104 part 1d: a label names what Cave knows or doesn't, in plain words. A
// real uncertainty is always still on screen.

test.use({ serviceWorkers: "block" });

const ISO = "2026-12-01T12:00:00.000Z";
const project = { id: "labels-project", name: "Notes project", root: "/tmp/notes-project", access: "write", createdAt: ISO, updatedAt: ISO };
const metadata = {
  familiarId: "nova", harness: "claude", model: "anthropic/claude-fable-5-1", runtime: `local:${project.root}`,
  runtimeIdentity: { schemaVersion: 1, harness: "claude", version: "2.1.288", model: null, activity: { schemaVersion: 1, path: "coven", tools: "supported", reasoning: "supported" } },
  desiredModel: "anthropic/claude-fable-5-1", modelApplicationState: "pending", modelSource: "familiar-default",
};
const request = { id: "r1", parentId: null, role: "user", text: "Read the notes", createdAt: ISO };
const reply = {
  id: "a1", parentId: "r1", role: "assistant", text: "The notes are read.", createdAt: ISO, lifecycle: "complete", durationMs: 60_000, responseMetadata: metadata,
  tools: [
    { id: "read", name: "Read", status: "ok", durationMs: 40, input: JSON.stringify({ file_path: `${project.root}/notes.md` }), output: "notes" },
    { id: "lost", name: "Bash", status: "unknown", input: JSON.stringify({ command: "pnpm test" }) },
  ],
};
const FIRST = [request, reply];
type Send = { prompt?: string };

async function openChat(page: Page, options: {
  turns?: object[];
  harness?: string;
  /** What a send is refused with. */
  refusal?: { status: number; json: object };
  permissionMode?: "read" | "full";
  access?: "read" | "write";
  projectName?: string;
} = {}) {
  const { turns = FIRST, harness = "claude", refusal, permissionMode = "full", access = "write", projectName = project.name } = options;
  const sends: Send[] = [];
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
      await route.fulfill(refusal ?? { status: 500, json: { ok: false } });
      return;
    }
    if (path === "/api/onboarding/bootstrap") payload = { ...bootstrap, ok: true, complete: true, needsSetup: false, status: "complete", stages: bootstrap.stages.map((stage) => ({ ...stage, status: "complete" })), boundaries: ONBOARDING_BOOTSTRAP_BOUNDARIES };
    else if (path === "/api/onboarding/status") payload = { ok: true, complete: true, steps: {}, tools: [] };
    else if (path === "/api/familiars") payload = { ok: true, familiars: [{ id: "nova", display_name: "Nova", role: "Orchestrator", status: "active", harness, icon: "ph:sparkle-fill" }] };
    else if (path === "/api/projects") payload = { ok: true, projects: [{ ...project, access, name: projectName }] };
    else if (path === "/api/queue/project") payload = { ok: true, projectId: project.id, project };
    else if (path === "/api/daemon/connection") payload = { ok: true, running: true, connected: true, target: { mode: "local" } };
    else if (path === "/api/inbox") payload = { ok: true, items: [] };
    else if (path === "/api/board") payload = { ok: true, cards: [] };
    else if (path === "/api/memory") payload = { ok: true, entries: [] };
    else if (path === "/api/sessions/list") payload = { ok: true, sessions: [{ id: "labels-7104", title: "Notes chat", status: "completed", origin: "chat", project_root: project.root, harness, familiarId: "nova", exit_code: 0, archived_at: null, created_at: ISO, updated_at: ISO }] };
    else if (path.startsWith("/api/chat/conversation/")) payload = { ok: true, context: { task: null, github: [] }, conversation: { familiarId: "nova", activeLeafId: (turns.at(-1) as { id: string }).id, createdAt: ISO, turns } };
    await route.fulfill({ json: payload });
  });
  await installCompletedFirstUse(page, { project, familiarIds: ["nova"], actingFamiliarId: "nova", permissionMode, harness });
  await page.goto("/?mode=chat#chat-labels-7104", { waitUntil: "domcontentloaded" });
  const chat = page.getByTestId("chat-main");
  await expect(chat.locator(".cave-composer-input")).toBeVisible({ timeout: 45_000 });
  return { chat, sends };
}

async function send(chat: ReturnType<Page["getByTestId"]>, sends: Send[], text: string) {
  await chat.locator(".cave-composer-input").fill(text);
  await chat.getByRole("button", { name: "Send message" }).click();
  await expect.poll(() => sends.length).toBe(1);
}

const VAGUE = /unverified|model pending|outcome unknown|check reply source|unavailable for this observation|confirmation unavailable/i;

test("what the runtime didn't report is named in the header, the run summary and Run details", async ({ page }) => {
  const { chat } = await openChat(page);
  const gap = chat.locator(".cave-chat-meta-line__unverified").first();
  await expect(gap).toHaveText("model not reported");
  await expect(gap).toHaveAttribute("title", "The runtime didn’t report its model.");

  const details = chat.locator("[data-turn-run-details]").first();
  const trigger = details.locator("button.ui-disclosure__trigger");
  // One disclosure per reply (#6588): the activity count leads the same facts.
  await expect(trigger).toHaveAccessibleName("Run details 2 activity updates · claude 2.1.288 · not confirmed: model");
  await expect(chat.locator(".streaming-turn-response > .ui-disclosure, [data-main-chat-supplementary-content] > .ui-disclosure")).toHaveCount(1);
  await trigger.click();
  await expect(details.locator("dd", { hasText: "anthropic/claude-fable-5-1 · not confirmed by the runtime · familiar default" })).toBeVisible();

  const summary = chat.getByRole("button", { name: "Run summary", exact: true });
  await expect(summary).toContainText("1 without a result");
  await summary.click();
  const popover = page.getByRole("dialog", { name: "Run details" });
  await expect(popover.getByText("The runtime didn’t report its model.")).toBeVisible();
  await expect(popover).not.toContainText(VAGUE);
  await page.keyboard.press("Escape");
  await expect(chat).not.toContainText(VAGUE);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "nothing spills sideways").toBe(true);
});

test("a tool card says who reported the call, and what it can't show", async ({ page }) => {
  const { chat } = await openChat(page);
  // Two calls in one finished turn: open the activity, then each card.
  const card = chat.locator(".cave-tool-block").filter({ hasText: "pnpm test" }).first();
  for (const closed of [".streaming-turn-activity", ".cave-tool-group"]) {
    if (await card.isVisible()) break;
    const trigger = chat.locator(`${closed} .ui-disclosure__trigger`).first();
    if (await trigger.isVisible()) await trigger.click();
  }
  await expect(card).toContainText("No result reported");
  await card.locator(".ui-disclosure__trigger").first().click();
  // Where it came from is one step away, below what came back (#7260).
  await expect(card.getByText("Tool name:")).toBeHidden();
  await card.getByRole("button", { name: "Details" }).click();
  await expect(card.getByText("Cave has no record of what reported this call.")).toBeVisible();
  await expect(card.getByText("This card can’t show who approved this call, or confirm what it changed.")).toBeVisible();
  await expect(card.getByText("Cave can't tell whether this ran", { exact: false })).toBeVisible();
  // A short command stays on one line, however little room the card has.
  expect((await card.locator(".tool-card__mono").first().boundingBox())!.height).toBeLessThan(30);
  await expect(card).not.toContainText(VAGUE);
});

test("the authorship check says what it found, and only a written reply offers it", async ({ page }) => {
  const stopped = { ...reply, id: "a2", parentId: "r2", text: "(cancelled)", cancelled: true, lifecycle: undefined, tools: [] };
  const { chat } = await openChat(page, { turns: [request, reply, { ...request, id: "r2", parentId: "a1", text: "And the rest" }, stopped] });
  // It waits in the reply's More menu, not under every reply (#7312).
  await expect(chat.getByText("Check who wrote this")).toHaveCount(0);
  const menus = chat.getByRole("button", { name: "More response actions" });
  await expect(menus).toHaveCount(2);
  const check = page.getByRole("menuitem", { name: "Check who wrote this" });
  await menus.last().click();
  await expect(page.getByRole("menuitem", { name: "Open reader" })).toBeVisible();
  await expect(check).toHaveCount(0);
  await page.keyboard.press("Escape");
  await menus.first().click();
  // An answer that confirms nobody, then no answer at all.
  let answer = true;
  await page.route("**/api/chat/conversation/*/attribution**", (route) => answer ? route.fulfill({ json: { label: "unverified" } }) : route.abort());
  await check.click();
  await expect(chat.getByRole("status").filter({ hasText: "Cave couldn’t confirm who wrote this." })).toBeVisible();
  answer = false;
  await chat.getByRole("button", { name: "Check again" }).click();
  await expect(chat.getByRole("status").filter({ hasText: "Cave couldn’t check just now. Try again." })).toBeVisible();
});

test("a chat folder Build can't use says so, not that the message wasn't sent", async ({ page }) => {
  const error = "This chat’s folder (~/.coven) is Cave’s private state, so Cave won’t start a Full access turn. Start the chat in another project, then retry. Read only turns still work.";
  const { chat, sends } = await openChat(page, { refusal: { status: 409, json: { ok: false, code: "scoped_write_unavailable", reason: "cave_private_state_overlap", overlap: { source: "chat-folder", root: "/tmp/notes-project" }, error } } });
  await send(chat, sends, "Write the notes");
  const card = chat.locator(".cave-chat-error-strip");
  await expect(card).toContainText("Build can’t use that folder");
  await expect(card).toContainText(error);
  await expect(card).not.toContainText("Your message wasn’t sent");
});

test("a grant from Explore says its retry runs in Build", async ({ page }) => {
  const { chat, sends } = await openChat(page, { permissionMode: "read", access: "read", projectName: "Quarterly notes and plans", refusal: { status: 409, json: { ok: false, code: "read_only_unavailable", error: "Claude Code can’t run in Explore here." } } });
  await send(chat, sends, "Write the notes");
  const strip = chat.locator(".cave-chat-error-strip");
  const grant = strip.getByRole("button", { name: "Give Nova write access to Quarterly notes and plans and retry in Build", exact: true });
  await expect(grant).toBeVisible();
  // The label may be longer than the row it sits in: it wraps, never spills.
  const spill = await grant.evaluate((button) => {
    const row = button.parentElement!;
    return button.getBoundingClientRect().right - (row.getBoundingClientRect().right - parseFloat(getComputedStyle(row).paddingRight));
  });
  expect(spill, "the button ends inside its row").toBeLessThanOrEqual(1);
  expect(sends).toHaveLength(1);
});
