import { expect, test, type Page } from "@playwright/test";
import { installCompletedFirstUse } from "./fixtures/first-use";

const ISO = "2026-10-03T00:00:00.000Z";
test.use({ contextOptions: { reducedMotion: "reduce" } });

async function setup(page: Page, configuration: boolean, empty = false, agy = false, saved?: { text: string; harness: string; runtime?: string }) {
  const sends: Array<Record<string, unknown>> = [];
  const project = { id: "p1", name: "Coven Cave", root: "/tmp/coven-cave" };
  await installCompletedFirstUse(page, {
    project, familiarIds: ["nova"], actingFamiliarId: "nova", harness: "claude",
    permissionMode: "full", seedWorkspaceScope: true,
  });
  await page.addInitScript(() => {
    localStorage.setItem("cave:onboarding:dismissed", "1");
    localStorage.setItem("cave:active-familiar", "nova");
    localStorage.setItem("cave:familiar:nova:last-surface", "chat");
  });
  await page.route("**/api/familiars**", (route) => route.fulfill({ json: {
    ok: true,
    // The current default differs from the runtime that actually failed.
    familiars: [{ id: "nova", display_name: "Nova", role: "Orchestrator", status: "active", harness: agy ? "agy" : "claude", icon: "ph:sparkle-fill" }],
  } }));
  await page.route("**/api/sessions/list**", (route) => route.fulfill({ json: {
    ok: true,
    sessions: [{ id: "auth-recovery", title: "Auth recovery", status: "idle", project_root: "/tmp/coven-cave", harness: saved?.harness ?? (agy ? "agy" : "copilot"), familiarId: "nova", model: "test", runtime: saved?.runtime ?? "local:/tmp/coven-cave", exit_code: null, archived_at: null, created_at: ISO, updated_at: ISO }],
  } }));
  await page.route("**/api/projects**", (route) => route.fulfill({ json: {
    ok: true, projects: [{ ...project, access: "write" }],
  } }));
  if (saved) await page.route("**/api/chat/model-state**", (route) => route.fulfill({ json: { ok: true, state: {
    familiarId: "nova", runtime: saved.runtime ?? null, harness: saved.harness, effectiveModel: "unknown",
    source: "runtime-default", applicationState: "saved", reason: "e2e",
  } } }));
  await page.route("**/api/chat/conversation/**", (route) => route.fulfill({ json: {
    ok: true, conversation: { activeLeafId: "a1", turns: [{ id: "a1", parentId: null, role: "assistant", text: saved?.text ?? "Ready for a message.", createdAt: ISO, ...(saved ? { isError: true, responseMetadata: { harness: saved.harness, runtime: saved.runtime ?? "local:/tmp/coven-cave" } } : {}) }] },
  } }));
  await page.route("**/api/vault**", (route) => route.fulfill({ json: { ok: true, mappings: [] } }));
  await page.route("**/api/chat/send", (route) => {
    sends.push(route.request().postDataJSON());
    // The Antigravity CLI's sign-in preflight refuses before any turn (#6857).
    if (agy) return route.fulfill({ status: 409, json: { ok: false, code: "runtime_signed_out",
      error: "Antigravity CLI is signed out. Run `agy` in a terminal to sign in, then retry." } });
    const code = empty ? "harness_empty_response" : configuration ? "harness_auth_configuration_required" : "harness_auth_required";
    const message = empty ? "The runtime returned no reply. Check its setup, then retry." : configuration ? "Codex needs its API key repaired in this familiar's Vault." : "Codex needs sign-in. Connect it, then retry.";
    return route.fulfill({ contentType: "text/event-stream", body: [
      { kind: "error", code, message, harness: "codex" },
      { kind: "done", sessionId: "auth-recovery", isError: true },
    ].map((event) => `data: ${JSON.stringify(event)}\n\n`).join("") });
  });
  await page.goto("/?mode=chat#chat-auth-recovery", { waitUntil: "domcontentloaded" });
  const chat = page.getByTestId("chat-main");
  await expect(chat.locator(".cave-composer-input")).toBeVisible({ timeout: 45_000 });
  if (saved) return { chat, sends };
  await chat.locator(".cave-composer-input").fill("Keep this exact message for retry.");
  await chat.getByRole("button", { name: "Send message" }).click();
  await expect.poll(() => sends.length).toBe(1);
  return { chat, sends };
}

// Since the shared Button owns button styles (#6618), the card's bare fix
// buttons with only its class names rendered unstyled, icon above label (#7104).
test("a sign-in card's fix buttons are Cave's buttons, each icon beside its label", async ({ page }) => {
  const { chat } = await setup(page, false);
  const card = chat.locator(".cave-chat-error-strip");
  await expect(card.getByRole("button", { name: "Sign in to Codex", exact: true })).toBeVisible();
  // The card's own Retry is the shared Button: every other button matches it.
  const retry = await card.getByRole("button", { name: "Retry", exact: true }).evaluate((button) => {
    const style = getComputedStyle(button);
    return { height: Math.round(button.getBoundingClientRect().height), font: style.fontSize };
  });
  const shapes = await card.locator(".cave-chat-error-card__actions button").evaluateAll((buttons) => buttons.map((button) => {
    const box = button.getBoundingClientRect();
    const icon = button.querySelector("svg")?.getBoundingClientRect();
    const style = getComputedStyle(button);
    return {
      name: button.textContent?.trim(),
      iconBeside: icon ? Math.abs((icon.top + icon.height / 2) - (box.top + box.height / 2)) <= 2 && (icon.right <= box.left + box.width / 2 || icon.left >= box.left + box.width / 2) : true,
      // Themes paint a button as a colour or a gradient.
      painted: style.backgroundColor !== "rgba(0, 0, 0, 0)" || style.backgroundImage !== "none",
      height: Math.round(box.height),
      font: style.fontSize,
    };
  }));
  // One row holds them all, and only the best next step is filled (#7205).
  // Details still wears Cave's shared disclosure style.
  expect(shapes.map((shape) => shape.name)).toEqual(["Sign in to Codex", "Copy command", "Retry", "Details"]);
  expect(shapes.filter((shape) => shape.painted && shape.name !== "Details").map((shape) => shape.name)).toEqual(["Sign in to Codex"]);
  for (const shape of shapes) {
    expect(shape.iconBeside, shape.name).toBe(true);
    // At Retry's height and text size (#7104).
    expect(shape.height, shape.name).toBe(retry.height);
    expect(shape.font, shape.name).toBe(retry.font);
  }
});

test("Connect uses the failed runtime and reaps its temporary terminal", async ({ page }) => {
  const frames: Buffer[] = [];
  await page.routeWebSocket("**/api/pty-ws**", (socket) => {
    socket.onMessage((message) => frames.push(Buffer.from(message)));
  });
  const { chat, sends } = await setup(page, false);
  const connect = chat.getByRole("button", { name: "Sign in to Codex", exact: true });
  await expect(connect).toBeVisible();
  await expect(chat.getByRole("button", { name: "Sign in to Claude", exact: true })).toHaveCount(0);
  // WebKit pointer activation can leave focus on the preceding control.
  await chat.locator(".cave-composer-input").focus();
  await connect.dispatchEvent("click");
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await expect.poll(() => frames.filter((frame) => frame[0] === 0x03).map((frame) => frame.subarray(1).toString()).join("")).toBe("codex login\r");
  await dialog.getByRole("button", { name: "Sign in on another device" }).click();
  await expect.poll(() => frames.filter((frame) => frame[0] === 0x03).map((frame) => frame.subarray(1).toString())).toEqual(["codex login\r", "codex login --device-auth\r"]);
  await dialog.getByRole("button", { name: "Close terminal" }).click();
  await expect(dialog).toHaveCount(0);
  await expect.poll(() => frames.filter((frame) => frame[0] === 0x05).length).toBe(2);
  await expect(connect).toBeFocused();
  await chat.getByRole("button", { name: "Retry", exact: true }).click();
  await expect.poll(() => sends.length).toBe(2);
  expect(sends[1].prompt).toBe(sends[0].prompt);
});

for (const [theme, mode] of [["coven", "dark"], ["coven", "light"], ["claymorphism", "dark"]]) {
  test(`Vault recovery keeps Chat mounted in ${theme}/${mode}`, async ({ page }, testInfo) => {
    const { chat, sends } = await setup(page, true);
    await page.evaluate(([theme, mode]) => {
      document.documentElement.dataset.theme = theme;
      document.documentElement.dataset.mode = mode;
    }, [theme, mode]);
    const open = chat.getByRole("button", { name: "Open familiar Vault", exact: true });
    await expect(open).toBeVisible();
    await expect(chat.getByText("harness_auth_configuration_required", { exact: true })).toHaveCount(0);
    await expect(chat.getByRole("button", { name: /^Sign in to / })).toHaveCount(0);
    const url = page.url();
    await chat.locator(".cave-composer-input").focus();
    await open.dispatchEvent("click");
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText("Save your credentials, then close the Vault and retry your message.")).toBeVisible();
    await expect(dialog.getByText("No keys yet", { exact: true })).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath(`vault-${theme}-${mode}.png`), animations: "disabled" });
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(open).toBeFocused();
    expect(page.url()).toBe(url);
    await chat.getByRole("button", { name: "Retry", exact: true }).click();
    await expect.poll(() => sends.length).toBe(2);
    expect(sends[1].prompt).toBe(sends[0].prompt);
  });
}

test("an unclassified empty reply provides Setup without claiming a missing login", async ({ page }) => {
  const { chat } = await setup(page, false, true);
  await expect(chat.getByRole("button", { name: "Sign in to Codex" })).toHaveCount(0);
  await chat.getByRole("button", { name: "Open Setup", exact: true }).click();
  await expect(page.getByRole("dialog").last()).toBeVisible();
});

test("a signed-out Antigravity CLI offers its sign-in terminal, then retries the same message (#6857)", async ({ page }) => {
  const frames: Buffer[] = [];
  await page.routeWebSocket("**/api/pty-ws**", (socket) => {
    socket.onMessage((message) => frames.push(Buffer.from(message)));
  });
  const { chat, sends } = await setup(page, false, false, true);
  // Said once, in the card's own words (#7205).
  await expect(chat.getByText("Antigravity CLI isn’t signed in. Sign in, then retry.", { exact: true })).toBeVisible();
  await expect(chat.getByText("runtime_signed_out", { exact: false })).toHaveCount(0);
  await expect(chat.getByText("Antigravity CLI is signed out.", { exact: false })).toHaveCount(0);
  const connect = chat.getByRole("button", { name: "Sign in to Antigravity CLI", exact: true });
  await expect(connect).toBeVisible();
  await expect(chat.getByRole("button", { name: "Copy command", exact: true })).toBeVisible();
  await chat.locator(".cave-composer-input").focus();
  await connect.dispatchEvent("click");
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText(/Open the sign-in address the Antigravity CLI prints, then paste the authorization code here\./)).toBeVisible();
  await expect.poll(() => frames.filter((frame) => frame[0] === 0x03).map((frame) => frame.subarray(1).toString()).join("")).toBe("agy\r");
  await dialog.getByRole("button", { name: "Close terminal" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(connect).toBeFocused();
  await chat.getByRole("button", { name: "Retry", exact: true }).click();
  await expect.poll(() => sends.length).toBe(2);
  expect(sends[1].prompt).toBe(sends[0].prompt);
});

const typed = (frames: Buffer[]) => frames.filter((frame) => frame[0] === 0x03).map((frame) => frame.subarray(1).toString()).join("");

test("a saved \"please run /login\" reply offers the sign-in window instead (#7201)", async ({ page }) => {
  const frames: Buffer[] = [];
  await page.routeWebSocket("**/api/pty-ws**", (socket) => { socket.onMessage((message) => frames.push(Buffer.from(message))); });
  const { chat } = await setup(page, false, false, false, { text: "Not logged in · Please run /login", harness: "claude" });
  await expect(chat.getByText("Claude Code wasn’t signed in, so it couldn’t reply. Sign in, then send your message again.")).toBeVisible();
  await expect(chat.getByText("Please run /login")).toHaveCount(0);
  const signIn = chat.getByRole("button", { name: "Sign in to Claude Code", exact: true });
  await chat.locator(".cave-composer-input").focus();
  await signIn.click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText(/Your browser opens the sign-in page\./)).toBeVisible();
  await expect.poll(() => typed(frames)).toBe("claude auth login\r");
  await dialog.getByRole("button", { name: "Close terminal" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(signIn).toBeFocused();
});

test("/login opens this chat's runtime sign-in and sends nothing (#7201)", async ({ page }) => {
  const frames: Buffer[] = [];
  await page.routeWebSocket("**/api/pty-ws**", (socket) => { socket.onMessage((message) => frames.push(Buffer.from(message))); });
  const { chat, sends } = await setup(page, false, false, false, { text: "Earlier reply.", harness: "claude" });
  const composer = chat.locator(".cave-composer-input");
  await composer.fill("/log");
  await expect(page.getByRole("option", { name: /\/login/ })).toBeVisible();
  await composer.press("Enter");
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await expect.poll(() => typed(frames)).toBe("claude auth login\r");
  await dialog.getByRole("button", { name: "Close terminal" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(composer).toBeFocused();
  await expect(composer).toHaveValue("");
  expect(sends).toHaveLength(0);
});

test("a chat on another computer is told to sign in there (#7201)", async ({ page }) => {
  const { chat, sends } = await setup(page, false, false, false, { text: "Not logged in · Please run /login", harness: "claude", runtime: "ssh:studio:/srv/work" });
  await expect(chat.getByText("Not logged in · Please run /login")).toBeVisible();
  await expect(chat.getByRole("button", { name: /^Sign in to / })).toHaveCount(0);
  const composer = chat.locator(".cave-composer-input");
  await composer.fill("/login");
  await composer.press("Enter");
  await expect(chat.getByText("This chat runs on studio. Sign in to Claude Code in a terminal on that computer.")).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(sends).toHaveLength(0);
});
