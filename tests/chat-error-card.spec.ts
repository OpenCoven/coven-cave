import { expect, test, type Page } from "@playwright/test";
import { installCompletedFirstUse } from "./fixtures/first-use";

// #7062: a failed reply says what happened in plain words, offers one action
// that can work, and never leaves the message box claiming to still stream.
const project = { id: "p1", name: "Coven Cave", root: "/tmp/coven-cave" };
const ISO = "2026-10-20T00:00:00.000Z";
const CRASH = "Codex CLI exited with an error (exit code 1) before returning a response. The runtime emitted diagnostic output, which Cave withheld to protect local data. Check the local runtime configuration, then try again.";
test.use({ contextOptions: { reducedMotion: "reduce" }, serviceWorkers: "block" });

type ReplyWindow = Window & { replySends: string[]; finishReply: () => void };

/** The server reports the crash, then keeps the reply open while it saves it. */
async function crashReply(page: Page, { hold = true, before = undefined as (() => Promise<void>) | undefined } = {}) {
  await page.addInitScript(({ message, holdOpen }) => {
    localStorage.setItem("cave:active-familiar", "nova");
    localStorage.setItem("cave:familiar:nova:last-surface", "chat");
    localStorage.setItem("cave:onboarding:dismissed", "1");
    const state = window as unknown as ReplyWindow;
    state.replySends = [];
    const native = window.fetch.bind(window);
    window.fetch = (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (!url.includes("/api/chat/send") || (window as unknown as { passSends?: boolean }).passSends) return native(input, init);
      const first = state.replySends.length === 0;
      state.replySends.push((JSON.parse(String(init?.body)) as { prompt: string }).prompt);
      const line = (event: unknown) => new TextEncoder().encode(`data: ${JSON.stringify(event)}\n\n`);
      return Promise.resolve(new Response(new ReadableStream<Uint8Array>({
        start(controller) {
          if (!first) {
            controller.enqueue(line({ kind: "assistant_chunk", text: "Back on track." }));
            controller.enqueue(line({ kind: "done", isError: false }));
            controller.close();
            return;
          }
          controller.enqueue(line({ kind: "error", code: "runtime_process_failed", message, harness: "codex" }));
          state.finishReply = () => { controller.enqueue(line({ kind: "done", isError: true })); controller.close(); };
          if (!holdOpen) state.finishReply();
          init?.signal?.addEventListener("abort", () => controller.error(new DOMException("Aborted", "AbortError")));
        },
      }), { headers: { "content-type": "text/event-stream" } }));
    };
  }, { message: CRASH, holdOpen: hold });
  await page.route("**/api/familiars**", (route) => route.fulfill({ json: {
    ok: true, familiars: [{ id: "nova", display_name: "Nova", role: "Orchestrator", status: "active", harness: "claude", icon: "ph:sparkle-fill" }],
  } }));
  await page.route("**/api/sessions/list**", (route) => route.fulfill({ json: {
    ok: true, sessions: [{ id: "error-card", title: "Error card", status: "idle", project_root: project.root, harness: "claude", familiarId: "nova", model: "test", runtime: `local:${project.root}`, exit_code: null, archived_at: null, created_at: ISO, updated_at: ISO }],
  } }));
  await page.route("**/api/projects**", (route) => route.fulfill({ json: { ok: true, projects: [{ ...project, access: "write" }] } }));
  await page.route("**/api/chat/conversation/**", (route) => route.fulfill({ json: {
    ok: true, conversation: { activeLeafId: "a1", turns: [{ id: "a1", parentId: null, role: "assistant", text: "Ready for a message.", createdAt: ISO }] },
  } }));
  // The chat moved to Claude Code after Codex ran: Retry follows the chat.
  await page.route("**/api/chat/model-state**", (route) => route.fulfill({ json: {
    ok: true, controls: [], state: { familiarId: "nova", runtime: null, harness: "claude", effectiveModel: null, source: "runtime-default", applicationState: "saved", reason: "e2e" },
  } }));
  await page.route("**/api/chat/stop", (route) => route.fulfill({ json: { ok: true, stopped: true } }));
  await installCompletedFirstUse(page, {
    project, familiarIds: ["nova"], actingFamiliarId: "nova", harness: "claude", permissionMode: "full", seedWorkspaceScope: true,
  });
  await before?.();
  await page.goto("/?mode=chat#chat-error-card", { waitUntil: "domcontentloaded" });
  const chat = page.getByTestId("chat-main");
  const composer = chat.locator(".cave-composer-input");
  await expect(composer).toBeVisible({ timeout: 45_000 });
  await composer.fill("Say hello.");
  await chat.getByRole("button", { name: "Send message" }).click();
  const card = chat.locator(".cave-chat-error-strip");
  await expect(card).toBeVisible();
  const sends = () => page.evaluate(() => (window as unknown as ReplyWindow).replySends);
  return { chat, composer, card, sends };
}

test("a crashed reply is explained in plain words, with one main action", async ({ page }, testInfo) => {
  const { chat, card } = await crashReply(page, { hold: false });
  const alert = card.getByRole("alert");
  await expect(alert).toContainText("The reply stopped early");
  await expect(alert.getByText("Codex closed before it finished.", { exact: true })).toBeVisible();
  await expect(alert.getByText("This chat now uses Claude Code, so Retry will use that.", { exact: true })).toBeVisible();
  await expect(card).not.toContainText(/exit code|withheld|runtime_process_failed|Debug/);
  await expect(card.locator(".ui-btn--primary")).toHaveCount(1);
  await expect(card.locator(".ui-btn--primary")).toHaveText("Retry");
  await page.screenshot({ path: testInfo.outputPath("card.png"), animations: "disabled" });

  // Nothing in the composer may cover the card or its buttons.
  const composerTop = async () => Math.min(...await chat.locator(".cave-composer-dock button:visible, .cave-composer-panel").evaluateAll((parts) => parts.map((part) => part.getBoundingClientRect().top)));
  const bottomOf = async (part: ReturnType<typeof card.locator>) => { const box = (await part.boundingBox())!; return box.y + box.height; };
  expect(await bottomOf(card.locator(".cave-chat-error-card"))).toBeLessThanOrEqual(await composerTop());
  await card.getByRole("button", { name: "Retry", exact: true }).click({ trial: true });

  const details = card.getByRole("button", { name: "Details", exact: true });
  await expect(details).toHaveAttribute("aria-expanded", "false");
  // Details ends the same row, level with the main button (#7205). A narrow card
  // gives the main button a full row and puts Details under it.
  const [main, more] = await Promise.all(["Retry", "Details"].map(async (name) => (await card.getByRole("button", { name, exact: true }).boundingBox())!));
  const row = (await card.locator(".cave-chat-error-card__actions").boundingBox())!;
  if (page.viewportSize()!.width < 640) {
    expect(Math.abs(main!.width - row.width)).toBeLessThan(1);
    expect(more!.y).toBeGreaterThanOrEqual(main!.y + main!.height);
  } else {
    expect(Math.abs(main!.y - more!.y)).toBeLessThan(1);
  }
  expect(Math.abs(main!.height - more!.height)).toBeLessThan(1);
  await details.click();
  await expect(card.getByRole("term")).toHaveText(["Why", "Try", "Code"]);
  await expect(card).not.toContainText("no more detail");
  await expect(card.getByText("runtime_process_failed", { exact: true })).toBeVisible();
  await expect(card.getByRole("button", { name: "View activity", exact: true })).toBeVisible();

  const edges = await Promise.all([card.locator(".cave-chat-error-card"), chat.locator(".cave-composer-panel")].map((part) => part.boundingBox()));
  expect(Math.abs(edges[0]!.x - edges[1]!.x)).toBeLessThan(2);
  expect(Math.abs(edges[0]!.width - edges[1]!.width)).toBeLessThan(2);
  const viewport = page.viewportSize()!;
  const phone = viewport.width < 640;
  for (const button of await card.getByRole("button").all()) {
    const box = (await button.boundingBox())!;
    expect(box.x >= 0 && box.x + box.width <= viewport.width + 1).toBe(true);
    if (phone) expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(43.5);
  }
  await page.screenshot({ path: testInfo.outputPath("details.png"), animations: "disabled" });
  const copy = card.getByRole("button", { name: "Copy details", exact: true });
  await copy.scrollIntoViewIfNeeded();
  expect(await bottomOf(copy)).toBeLessThanOrEqual(await composerTop());
  await copy.click({ trial: true });
});

test("the message box stops saying it streams, and Retry waits for the failed reply to be saved", async ({ page }) => {
  const { chat, composer, card, sends } = await crashReply(page);
  await expect(composer).not.toHaveAttribute("placeholder", /Streaming/);
  await expect(chat.getByRole("button", { name: "Cancel response" })).toHaveCount(0);
  await card.getByRole("button", { name: "Retry", exact: true }).focus();
  await page.keyboard.press("Enter");
  await expect(card.getByRole("button", { name: "Retrying…", exact: true })).toBeFocused();
  // The server would refuse a second turn now, so nothing has been sent yet.
  expect(await sends()).toHaveLength(1);
  await page.evaluate(() => (window as unknown as ReplyWindow).finishReply());
  await expect(chat.getByText("Back on track.", { exact: true })).toBeVisible();
  await expect(card).toHaveCount(0);
  await expect(composer).toBeFocused();
  expect(await sends()).toEqual(["Say hello.", "Say hello."]);
});

test("a server that never finishes the failed reply doesn't strand Retry", async ({ page }) => {
  const { chat, card, sends } = await crashReply(page);
  await card.getByRole("button", { name: "Retry", exact: true }).click();
  await expect(chat.getByText("Back on track.", { exact: true })).toBeVisible({ timeout: 20_000 });
  expect(await sends()).toHaveLength(2);
});

test("dismissing the card from the keyboard returns to the message box", async ({ page }) => {
  const { composer, card } = await crashReply(page, { hold: false });
  await card.getByRole("button", { name: "Dismiss error" }).focus();
  await page.keyboard.press("Enter");
  await expect(card).toHaveCount(0);
  await expect(composer).toBeFocused();
});

/** The saved chat runs Claude Code and the message box asks for a Codex model. */
async function refuseModel(page: Page, { box = "claude", failSwitch = false } = {}) {
  const state = { chat: "claude", box, sends: [] as Array<Record<string, unknown>>, writes: [] as string[], failSwitch };
  const started = await crashReply(page, {
    hold: false,
    before: async () => {
      await page.addInitScript(() => { (window as unknown as { passSends: boolean }).passSends = true; });
      await page.route("**/api/chat/model-state**", (route) => {
        if (route.request().method() === "PATCH") {
          const body = route.request().postDataJSON() as { scope: string; runtime?: string };
          state.writes.push(body.scope);
          if (state.failSwitch) return route.fulfill({ status: 409, json: { ok: false, error: "Not saved" } });
          if (body.runtime) { state.chat = body.runtime; state.box = body.runtime; }
        }
        return route.fulfill({ json: { ok: true, controls: [], state: {
          familiarId: "nova", runtime: null, harness: state.box, effectiveModel: "openai/gpt-6.3-astra", source: "session", applicationState: "saved", reason: "e2e",
        } } });
      });
      await page.route("**/api/config", (route) => {
        if (route.request().method() === "PATCH") state.writes.push("config");
        return route.fulfill({ json: { ok: true, config: {} } });
      });
      await page.route("**/api/chat/send", (route) => {
        const body = route.request().postDataJSON() as Record<string, unknown>;
        state.sends.push(body);
        // Like the server: "runtime-default" ignores the saved model, which an
        // omitted model falls back to.
        const asked = body.modelOverrideScope === "runtime-default" ? "" : String(body.modelOverride ?? "openai/gpt-6.3-astra");
        if (state.chat === "claude" && asked.startsWith("openai/")) {
          return route.fulfill({ status: 400, json: {
            ok: false, code: "model_runtime_mismatch", harness: "claude", requestedModel: "openai/gpt-6.3-astra",
            error: "This chat runs on Claude Code, which only serves Anthropic models, so it cannot run openai/gpt-6.3-astra. Pick an Anthropic model for this chat, or move the chat to a runtime that serves OpenAI models.",
          } });
        }
        return route.fulfill({ contentType: "text/event-stream", body: `data: ${JSON.stringify({ kind: "assistant_chunk", text: "Back on track." })}\n\ndata: ${JSON.stringify({ kind: "done", isError: false })}\n\n` });
      });
    },
  });
  return { ...started, state };
}

// The saved chat ran Claude Code, but Antigravity refused this send: sign in
// to the runtime that refused, which the refusal names (#7104).
test("a signed-out runtime's card signs in to the runtime that refused", async ({ page }) => {
  const { card } = await crashReply(page, {
    hold: false,
    before: async () => {
      await page.addInitScript(() => { (window as unknown as { passSends: boolean }).passSends = true; });
      await page.route("**/api/chat/send", (route) => route.fulfill({ status: 409, json: {
        ok: false, code: "runtime_signed_out", harness: "agy",
        error: "Antigravity CLI is signed out. Run `agy` in a terminal to sign in, then retry.",
      } }));
    },
  });
  await expect(card).toContainText("Sign in to continue");
  await expect(card.getByRole("button", { name: "Sign in to Antigravity CLI", exact: true })).toBeVisible();
  await expect(card.getByRole("button", { name: "Sign in to Claude Code", exact: true })).toHaveCount(0);
});

// A runtime that is installed but won't start: Setup repairs it, like a
// missing one, and the tip already says so (#7104).
test("a runtime that failed to start offers Setup", async ({ page }) => {
  const { card } = await crashReply(page, {
    hold: false,
    before: async () => {
      await page.addInitScript(() => { (window as unknown as { passSends: boolean }).passSends = true; });
      await page.route("**/api/chat/send", (route) => route.fulfill({ contentType: "text/event-stream", body: [
        { kind: "error", code: "runtime_launch_failed", harness: "codex", message: "Codex CLI failed to start. Check its installation and try again." },
        { kind: "done", isError: true },
      ].map((event) => `data: ${JSON.stringify(event)}\n\n`).join("") }));
    },
  });
  await expect(card).toContainText("The runtime couldn’t start");
  await card.getByRole("button", { name: "Open Setup", exact: true }).click();
  await expect(page.getByRole("dialog").last()).toBeVisible();
});

// The same start failure refused before any turn arrives as a plain JSON
// refusal; its code still names the fix, so the card offers Setup (#7104).
test("a runtime refused before any turn offers Setup", async ({ page }) => {
  const { card } = await crashReply(page, {
    hold: false,
    before: async () => {
      await page.addInitScript(() => { (window as unknown as { passSends: boolean }).passSends = true; });
      await page.route("**/api/chat/send", (route) => route.fulfill({ status: 409, json: {
        ok: false, code: "runtime_coven_missing",
        error: "Coven CLI was not found in Cave's launch environment. Install or repair @opencoven/cli, restart Cave, and try again." } }));
    },
  });
  await expect(card).toContainText("Coven isn’t installed");
  await card.getByRole("button", { name: "Open Setup", exact: true }).click();
  await expect(page.getByRole("dialog").last()).toBeVisible();
});

// An Antigravity CLI older than Cave supports is refused before any turn: the
// card says what it needs and opens its update in Settings (#7104).
test("an outdated runtime says it needs an update and opens it", async ({ page }) => {
  const outdated = "Antigravity CLI 1.5.2 is older than 1.5.22, the oldest version Cave supports. Update it the way it was installed (for Homebrew: `brew upgrade --cask antigravity-cli`), then retry.";
  const { card } = await crashReply(page, {
    hold: false,
    before: async () => {
      await page.addInitScript(() => { (window as unknown as { passSends: boolean }).passSends = true; });
      await page.route("**/api/chat/send", (route) => route.fulfill({ status: 409, json: {
        ok: false, code: "runtime_outdated", harness: "agy", error: outdated,
      } }));
    },
  });
  await expect(card).toContainText("The runtime needs an update");
  await expect(card).not.toContainText(/wasn’t sent|HTTP 409|request failed/);
  await expect(card).toContainText("brew upgrade --cask antigravity-cli");
  await card.getByRole("button", { name: "Update Antigravity CLI" }).click();
  await expect(page).toHaveURL(/\/settings#agy$/);
  // The message waits as this chat's draft for after the update.
  await page.goBack();
  await expect(page.getByTestId("chat-main").locator(".cave-composer-input")).toHaveValue("Say hello.", { timeout: 45_000 });
});

test("a model the chat's runtime can't use offers a runtime that can", async ({ page }, testInfo) => {
  const { chat, card, composer, state } = await refuseModel(page);
  await expect(card).toContainText("This chat’s runtime can’t use that model");
  await expect(card).toContainText("Codex can run it.");
  await expect(card).not.toContainText(/HTTP 400|model_runtime_mismatch|request failed/);
  await expect(card.getByRole("button", { name: "Retry", exact: true })).toHaveCount(0);
  await composer.fill("Another thought");
  await expect(card).toContainText("What you’re typing now stays here.");
  await page.screenshot({ path: testInfo.outputPath("model-card.png"), animations: "disabled" });
  await card.getByRole("button", { name: "Send with Codex" }).click();
  await expect(chat.getByText("Back on track.", { exact: true })).toBeVisible();
  await expect(card).toHaveCount(0);
  expect(state.sends).toHaveLength(2);
  expect(state.sends[1]).toMatchObject({ prompt: state.sends[0].prompt, modelOverride: "openai/gpt-6.3-astra", modelOverrideScope: "session" });
  expect(state.writes).toContain("runtime-handoff");
  await expect(composer).toHaveValue("Another thought");
});

test("staying on the runtime sends a model it can use", async ({ page }) => {
  const { chat, card, state } = await refuseModel(page);
  await card.getByRole("button", { name: "Stay on Claude Code" }).click();
  await expect(chat.getByText("Back on track.", { exact: true })).toBeVisible();
  expect(state.sends).toHaveLength(2);
  expect(state.sends[1]).toMatchObject({ prompt: state.sends[0].prompt, modelOverrideScope: "runtime-default" });
  expect(state.sends[1].modelOverride ?? "").toBe("");
  expect(state.writes).not.toContain("runtime-handoff");
});

test("a message box already on Codex brings the chat with it, and a failed switch keeps the choice", async ({ page }) => {
  const { chat, card, state } = await refuseModel(page, { box: "codex", failSwitch: true });
  await expect(card).toContainText("The message box is already set to Codex.");
  await card.getByRole("button", { name: "Send with Codex" }).click();
  await expect(card).toContainText("The switch to Codex wasn’t saved, so nothing was sent. Try again.");
  expect(state.sends).toHaveLength(1);
  state.failSwitch = false;
  await card.getByRole("button", { name: "Send with Codex" }).click();
  await expect(chat.getByText("Back on track.", { exact: true })).toBeVisible();
  expect(state.sends).toHaveLength(2);
});
