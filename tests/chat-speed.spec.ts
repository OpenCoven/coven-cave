import { expect, test, type Page } from "@playwright/test";
import { createOnboardingBootstrapState, ONBOARDING_BOOTSTRAP_BOUNDARIES } from "../src/lib/onboarding-bootstrap";
import {
  runtimeModelInventoryAvailability,
  runtimeModelInventoryFreshness,
  runtimeModelInventoryRefreshState,
  runtimeModelInventoryScope,
} from "../src/lib/runtime-models";
import { CLAUDE_FAST_COST_NOTE } from "../src/lib/chat-speed";
import { installCompletedFirstUse } from "./fixtures/first-use";

// #7104 part 5: one panel holds the thinking slider and, under it, a separate
// speed switch. A speed that can cost more says so before its first use, is
// kept for that chat alone, and is never offered by a model that lacks it.

test.use({ serviceWorkers: "block" });

const ISO = "2026-12-01T12:00:00.000Z";
const project = { id: "speed-project", name: "Notes project", root: "/tmp/notes-project", access: "write", createdAt: ISO, updatedAt: ISO };
const ASTRA = { id: "openai/gpt-6.3-astra", label: "GPT-6.3 Astra" };
const PLAIN = { id: "openai/gpt-plain", label: "GPT Plain" };
const THINKING = {
  family: "reasoning", label: "Reasoning", delivery: "runtime-cli", parameter: "model_reasoning_effort",
  values: [{ value: "low", label: "Low" }, { value: "medium", label: "Medium" }, { value: "high", label: "High" }], validation: {},
};
const SPEED = {
  label: "Speed", defaultValue: "standard",
  values: [{ value: "standard", label: "Standard" }, { value: "priority", label: "Fast", description: "2x speed, increased usage", mayCostMore: true }],
};
const COST = "Codex describes Fast as “2x speed, increased usage”. It can use more of your plan’s allowance or credits.";
const RESET = "Speed is back to Standard. Fast isn’t available for this chat’s model right now.";
const OPUS = { id: "anthropic/claude-opus-5-5", label: "Opus 5.5" };
const CLAUDE_SPEED = {
  label: "Speed", defaultValue: "standard",
  values: [{ value: "standard", label: "Standard" }, { value: "fast-mode", label: "Fast", mayCostMore: true, cost: CLAUDE_FAST_COST_NOTE }],
};
const TURNS = [
  { id: "r1", parentId: null, role: "user", text: "Read the notes", createdAt: ISO },
  { id: "a1", parentId: "r1", role: "assistant", text: "Read.", createdAt: ISO, lifecycle: "complete", durationMs: 60_000 },
];
type Send = { prompt?: string; sessionId?: string; modelControls?: Record<string, string> };

async function openChat(page: Page, options: { chat?: string | null; thinking?: boolean; harness?: "codex" | "claude"; metadata?: object } = {}) {
  const { chat: opened = "one", thinking = true, harness = "codex", metadata } = options;
  const sends: Send[] = [];
  let model = harness === "claude" ? OPUS.id : ASTRA.id;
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
      const body = route.request().postDataJSON() as Send;
      sends.push(body);
      const sessionId = body.sessionId ?? "minted";
      await route.fulfill({ contentType: "text/event-stream", body: [
        { kind: "session", sessionId }, { kind: "assistant_chunk", text: "Done." }, { kind: "done", sessionId, isError: false },
      ].map((event) => `data: ${JSON.stringify(event)}\n\n`).join("") });
      return;
    }
    if (path === "/api/chat/model-state") {
      if (route.request().method() === "PATCH") model = (route.request().postDataJSON() as { model: string }).model;
      payload = {
        ok: true,
        state: { familiarId: "nova", harness, runtime: null, effectiveModel: model, source: "session", applicationState: "saved", reason: "e2e" },
        controls: thinking ? [THINKING] : [],
        speed: model === ASTRA.id ? SPEED : model === OPUS.id ? CLAUDE_SPEED : null,
      };
    } else if (path.startsWith("/api/runtime-models/")) payload = {
      ok: true, runtime: harness, models: harness === "claude" ? [OPUS] : [ASTRA, PLAIN], provenance: "live", freshness: runtimeModelInventoryFreshness("live"),
      refreshState: runtimeModelInventoryRefreshState("live"), availability: runtimeModelInventoryAvailability("live"),
      defaultOwner: "runtime", allowCustom: false, scope: runtimeModelInventoryScope(harness, "nova"),
    };
    else if (path === "/api/onboarding/bootstrap") payload = { ...bootstrap, ok: true, complete: true, needsSetup: false, status: "complete", stages: bootstrap.stages.map((stage) => ({ ...stage, status: "complete" })), boundaries: ONBOARDING_BOOTSTRAP_BOUNDARIES };
    else if (path === "/api/onboarding/status") payload = { ok: true, complete: true, steps: {}, tools: [] };
    else if (path === "/api/familiars") payload = { ok: true, familiars: [{ id: "nova", display_name: "Nova", role: "Orchestrator", status: "active", harness, icon: "ph:sparkle-fill" }] };
    else if (path === "/api/projects") payload = { ok: true, projects: [project] };
    else if (path === "/api/queue/project") payload = { ok: true, projectId: project.id, project };
    else if (path === "/api/daemon/connection") payload = { ok: true, running: true, connected: true, target: { mode: "local" } };
    else if (path === "/api/inbox") payload = { ok: true, items: [] };
    else if (path === "/api/board") payload = { ok: true, cards: [] };
    else if (path === "/api/memory") payload = { ok: true, entries: [] };
    else if (path === "/api/sessions/list") payload = { ok: true, sessions: ["one", "two"].map((id) => ({ id, title: `Chat ${id}`, status: "completed", origin: "chat", project_root: project.root, harness, familiarId: "nova", exit_code: 0, archived_at: null, created_at: ISO, updated_at: ISO })) };
    else if (path.startsWith("/api/chat/conversation/")) payload = { ok: true, context: { task: null, github: [] }, conversation: { familiarId: "nova", activeLeafId: "a1", createdAt: ISO, turns: TURNS.map((turn) => turn.role === "assistant" && metadata ? { ...turn, responseMetadata: metadata } : turn) } };
    await route.fulfill({ json: payload });
  });
  await installCompletedFirstUse(page, { project, familiarIds: ["nova"], actingFamiliarId: "nova", permissionMode: "full", harness, seedWorkspaceScope: true });
  const visit = async (id: string | null) => {
    // Leaving the page first makes each visit a fresh load of that chat.
    await page.goto("about:blank");
    await page.goto(`/?mode=chat${id ? `#chat-${id}` : ""}`, { waitUntil: "domcontentloaded" });
    if (!id && test.info().project.name !== "desktop") await page.getByRole("button", { name: "New session", exact: true }).click();
    const main = page.getByTestId("chat-main");
    await expect(main.locator(".cave-composer-input")).toBeVisible({ timeout: 45_000 });
    if (id) await expect(page).toHaveURL((url) => url.hash === `#chat-${id}`);
  };
  await visit(opened);
  const chat = page.getByTestId("chat-main");
  const chip = chat.getByRole("button", { name: thinking ? /change thinking/ : /change speed/ });
  return { chat, sends, visit, chip };
}
type Chat = ReturnType<Page["getByTestId"]>;

/** The chip's row. On a phone it rests hidden until the message box is used. */
async function showChips(chat: Chat) {
  await chat.locator(".cave-composer-input").focus();
  const more = chat.getByRole("button", { name: "More composer options", exact: true });
  await expect(more).toBeVisible({ timeout: 20_000 });
  if (await more.getAttribute("aria-expanded") !== "true") {
    await more.focus();
    await more.press("Enter");
  }
}

async function setMode(page: Page, mode: "dark" | "light") {
  await page.evaluate((next) => {
    document.documentElement.setAttribute("data-mode", next);
    window.dispatchEvent(new CustomEvent("cave:theme-changed", { detail: { themeId: document.documentElement.dataset.theme, mode: next } }));
  }, mode);
}

async function openPanel(page: Page, chat: Chat, chip: ReturnType<Page["getByRole"]>) {
  await showChips(chat);
  await chip.focus();
  await chip.press("Enter");
  return page.getByRole("dialog", { name: /^(Thinking|Speed)/ });
}

async function send(chat: Chat, sends: Send[], text: string) {
  const before = sends.length;
  await chat.locator(".cave-composer-input").fill(text);
  await chat.getByRole("button", { name: "Send message" }).click();
  await expect.poll(() => sends.length).toBe(before + 1);
  return sends[before]!;
}

test("the cost comes before the first use, the choice rides each message, and it belongs to one chat", async ({ page }) => {
  const { chat, sends, visit, chip } = await openChat(page);
  const panel = await openPanel(page, chat, chip);
  await expect(panel.getByRole("slider", { name: "Thinking", exact: true })).toBeVisible();
  const speed = panel.getByRole("radiogroup", { name: "Speed", exact: true });
  await expect(speed.getByRole("radio")).toHaveText(["Standard", "Fast"]);
  const standard = speed.getByRole("radio", { name: "Standard", exact: true });
  const fast = speed.getByRole("radio", { name: "Fast", exact: true });
  await expect(standard).toHaveAttribute("aria-checked", "true");
  await expect(panel.getByText(COST)).toHaveCount(0);

  await fast.click();
  await expect(panel.getByText(COST)).toBeVisible();
  await expect(standard).toHaveAttribute("aria-checked", "true");
  if (test.info().project.name !== "desktop") {
    for (const target of [standard, fast, panel.getByRole("button", { name: "Use Fast" }), panel.getByRole("button", { name: "Keep Standard" })]) {
      expect((await target.boundingBox())!.height, "easy to tap").toBeGreaterThanOrEqual(44);
    }
  }
  await panel.getByRole("button", { name: "Keep Standard" }).click();
  await expect(panel.getByText(COST)).toHaveCount(0);
  await expect(standard).toBeFocused();

  await fast.click();
  await panel.getByRole("button", { name: "Use Fast" }).click();
  await expect(fast).toHaveAttribute("aria-checked", "true");
  await expect(fast).toBeFocused();
  await expect(panel.getByText(COST), "the cost stays in view while it is on").toBeVisible();
  await page.keyboard.press("Escape");
  await expect(chip).toContainText("Thinking · Auto · Fast");
  await expect(chip).toHaveAccessibleName("Thinking: Auto, Speed: Fast — change thinking and speed");
  expect((await send(chat, sends, "Quickly")).modelControls).toEqual({ performance: "priority" });

  // The same chat keeps it after a reload. Another chat never had it.
  await visit("one");
  await expect((await openPanel(page, chat, chip)).getByRole("radio", { name: "Fast", exact: true })).toHaveAttribute("aria-checked", "true");
  await page.keyboard.press("Escape");
  await visit("two");
  const other = await openPanel(page, chat, chip);
  await expect(other.getByRole("radio", { name: "Standard", exact: true })).toHaveAttribute("aria-checked", "true");
  await page.keyboard.press("Escape");
  expect((await send(chat, sends, "At the usual speed")).modelControls ?? {}).toEqual({});
});

test("Claude's Fast says it uses credits before it is turned on, in light and dark", async ({ page }) => {
  const { chat, sends, chip } = await openChat(page, { harness: "claude" });
  const panel = await openPanel(page, chat, chip);
  await panel.getByRole("radio", { name: "Fast", exact: true }).click();
  const cost = panel.getByText(CLAUDE_FAST_COST_NOTE);
  await expect(cost).toBeVisible();
  await expect(panel.getByText(/Codex/)).toHaveCount(0);
  const use = panel.getByRole("button", { name: "Use Fast" });
  const background = () => panel.evaluate((element) => getComputedStyle(element).backgroundColor);
  const backgrounds = new Set<string>();
  for (const mode of ["dark", "light"] as const) {
    await setMode(page, mode);
    await expect.poll(async () => !backgrounds.has(await background()), { message: `the panel follows the ${mode} theme` }).toBe(true);
    backgrounds.add(await background());
    await use.scrollIntoViewIfNeeded();
    const box = (await use.boundingBox())!;
    const { width, height } = page.viewportSize()!;
    expect(box.x + box.width).toBeLessThanOrEqual(width);
    expect(box.y + box.height, "the answer stays on screen under the longer note").toBeLessThanOrEqual(height);
    await page.screenshot({ path: test.info().outputPath(`claude-fast-${mode}.png`), animations: "disabled" });
  }
  await use.click();
  await expect(cost, "the cost stays in view while it is on").toBeVisible();
  await page.keyboard.press("Escape");
  await expect(chip).toContainText("Fast");
  expect((await send(chat, sends, "Quickly")).modelControls).toEqual({ performance: "fast-mode" });
});

test("a reply Claude couldn't run at Fast says so, and what to do", async ({ page }) => {
  // What a real run without usage credits left: fast mode on, replied at standard.
  const { chat } = await openChat(page, { harness: "claude", metadata: {
    familiarId: "nova", harness: "claude", model: OPUS.id, runtime: `local:${project.root}`,
    requestedControls: { performance: "fast-mode" }, forwardedControls: { performance: "fast-mode" },
    claudeFast: { served: "standard", reason: "credits" },
  } });
  const details = chat.locator("[data-turn-run-details]").first();
  const trigger = details.locator("button.ui-disclosure__trigger");
  await expect(trigger).toHaveAccessibleName(/ran at Standard speed/);
  await trigger.click();
  const reason = details.getByText("Your Claude account is out of usage credits. Add credits to use Fast, or switch back to Standard.");
  await expect(reason).toBeVisible();
  await reason.scrollIntoViewIfNeeded();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "nothing spills sideways").toBe(true);
  await setMode(page, "light");
  await page.screenshot({ path: test.info().outputPath("claude-credits-light.png"), animations: "disabled" });
  await setMode(page, "dark");
  await page.screenshot({ path: test.info().outputPath("claude-credits-dark.png"), animations: "disabled" });
});

test("switching chats in the list switches speed with them", async ({ page }) => {
  test.skip(test.info().project.name !== "desktop", "the list sits beside the chat on desktop");
  const { chat, sends, chip } = await openChat(page);
  const panel = await openPanel(page, chat, chip);
  await panel.getByRole("radio", { name: "Fast", exact: true }).click();
  await panel.getByRole("button", { name: "Use Fast" }).click();
  await page.keyboard.press("Escape");
  await expect(chip).toContainText("Fast");

  const list = page.getByRole("complementary").or(page.getByRole("navigation"));
  await list.getByText("Chat two", { exact: true }).first().click();
  await expect(page).toHaveURL(/#chat-two$/);
  await showChips(chat);
  await expect(chip).toHaveAccessibleName(/Speed: Standard/);
  expect((await send(chat, sends, "At the usual speed")).modelControls ?? {}).toEqual({});

  await list.getByText("Chat one", { exact: true }).first().click();
  await expect(page).toHaveURL(/#chat-one$/);
  await showChips(chat);
  await expect(chip).toHaveAccessibleName(/Speed: Fast/);
  const quick = await send(chat, sends, "Quickly");
  expect(quick.sessionId).toBe("one");
  expect(quick.modelControls).toEqual({ performance: "priority" });
});

test("a model that lacks the chosen speed goes back to Standard and says so", async ({ page }) => {
  await page.addInitScript(() => {
    if (!sessionStorage.getItem("seeded")) localStorage.setItem("cave:chat-speed:one", JSON.stringify({ value: "priority", label: "Fast" }));
    sessionStorage.setItem("seeded", "1");
  });
  const { chat, sends, chip } = await openChat(page);
  await showChips(chat);
  await expect(chip).toContainText("Fast");
  await expect(chat.getByRole("region", { name: "Speed changed" })).toHaveCount(0);

  await chat.getByRole("button", { name: /change model/ }).press("Enter");
  await page.getByRole("menuitemradio", { name: /GPT Plain/ }).click();
  const notice = chat.getByRole("region", { name: "Speed changed" });
  await expect(notice).toContainText(RESET);
  await expect(notice.getByRole("button", { name: "Change model" })).toBeVisible();
  await expect(chip).not.toContainText("Fast");
  expect((await send(chat, sends, "Carry on")).modelControls ?? {}).toEqual({});

  const panel = await openPanel(page, chat, chip);
  await expect(panel.getByRole("slider", { name: "Thinking", exact: true })).toBeVisible();
  await expect(panel.getByRole("radiogroup", { name: "Speed" }), "a speed the model lacks isn't offered").toHaveCount(0);
  await page.keyboard.press("Escape");
  await notice.getByRole("button", { name: "Keep Standard" }).click();
  await expect(notice).toHaveCount(0);
});

test("a new chat keeps its speed once its first message starts it", async ({ page }) => {
  const { chat, sends, chip } = await openChat(page, { chat: null });
  await showChips(chat);
  await chat.getByRole("button", { name: /change project/ }).press("Enter");
  await page.getByRole("option", { name: /Notes project/ }).or(page.getByRole("menuitemradio", { name: /Notes project/ })).first().click();
  const panel = await openPanel(page, chat, chip);
  await panel.getByRole("radio", { name: "Fast", exact: true }).click();
  await panel.getByRole("button", { name: "Use Fast" }).click();
  await page.keyboard.press("Escape");
  expect((await send(chat, sends, "Start quickly")).modelControls).toEqual({ performance: "priority" });
  await expect(chat.getByText("Done.").first()).toBeVisible();
  const next = await send(chat, sends, "And again");
  expect(next.sessionId).toBe("minted");
  expect(next.modelControls).toEqual({ performance: "priority" });
});

test("the keyboard alone can choose a speed, for a model with no thinking levels too", async ({ page }) => {
  test.skip(test.info().project.name !== "desktop", "a hardware keyboard");
  const { chat, sends, chip } = await openChat(page, { thinking: false });
  const panel = await openPanel(page, chat, chip);
  await expect(chip).toContainText("Speed · Standard");
  await expect(panel.getByRole("slider")).toHaveCount(0);
  await expect(panel.getByRole("radio", { name: "Standard", exact: true })).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(panel.getByText(COST)).toBeVisible();
  await page.keyboard.press("Tab");
  await expect(panel.getByRole("button", { name: "Use Fast" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(panel.getByRole("radio", { name: "Fast", exact: true })).toHaveAttribute("aria-checked", "true");
  await page.keyboard.press("Escape");
  await expect(chip).toBeFocused();
  expect((await send(chat, sends, "Quickly")).modelControls).toEqual({ performance: "priority" });
});
