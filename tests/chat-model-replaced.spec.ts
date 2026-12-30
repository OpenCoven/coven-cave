import { expect, test, type Page } from "@playwright/test";
import { contextButton } from "./fixtures/composer-context";
import { installCompletedFirstUse } from "./fixtures/first-use";
import {
  runtimeModelInventoryAvailability,
  runtimeModelInventoryFreshness,
  runtimeModelInventoryRefreshState,
  runtimeModelInventoryScope,
} from "../src/lib/runtime-models";

// #7192: a chat keeps its runtime when its familiar moves to another one. The
// familiar's model can't run there, so Cave uses one that can and says so.
const project = { id: "p1", name: "Coven Cave", root: "/tmp/coven-cave" };
const ISO = "2026-12-01T00:00:00.000Z";
const DEFAULT = { id: "openai/gpt-6.3-astra", label: "GPT-6.3 Astra", runtimeDefault: true };
const OTHER = { id: "openai/gpt-6.2-sol", label: "GPT-6.2 Sol" };
const MESSAGE = "Opus 5.6 can’t run on Codex, so this chat now uses GPT-6.3 Astra.";
test.use({ contextOptions: { reducedMotion: "reduce" }, serviceWorkers: "block" });

async function openMovedChat(page: Page, { existing = true } = {}) {
  let picked: string | null = null;
  const sends: Array<Record<string, unknown>> = [];
  const saves: Array<Record<string, unknown>> = [];
  await page.addInitScript(() => {
    localStorage.setItem("cave:active-familiar", "nova");
    localStorage.setItem("cave:familiar:nova:last-surface", "chat");
    localStorage.setItem("cave:onboarding:dismissed", "1");
  });
  await page.route("**/api/familiars**", (route) => route.fulfill({ json: {
    ok: true, familiars: [{ id: "nova", display_name: "Nova", role: "Orchestrator", status: "active", harness: "codex", icon: "ph:sparkle-fill" }],
  } }));
  await page.route("**/api/sessions/list**", (route) => route.fulfill({ json: {
    ok: true, sessions: existing ? [{ id: "moved", title: "Older Codex chat", status: "idle", project_root: project.root, harness: "codex", familiarId: "nova", model: null, runtime: `local:${project.root}`, exit_code: null, archived_at: null, created_at: ISO, updated_at: ISO }] : [],
  } }));
  await page.route("**/api/projects**", (route) => route.fulfill({ json: { ok: true, projects: [{ ...project, access: "write" }] } }));
  await page.route("**/api/chat/conversation/**", (route) => route.fulfill({ json: {
    ok: true, conversation: { activeLeafId: "a1", turns: [{ id: "a1", parentId: null, role: "assistant", text: "Ready for a message.", createdAt: ISO }] },
  } }));
  await page.route(/\/api\/runtime-models\/([^/?]+)(?:\?.*)?$/, (route) => {
    const url = new URL(route.request().url());
    const runtime = decodeURIComponent(url.pathname.split("/").pop() ?? "");
    const models = runtime === "codex" ? [DEFAULT, OTHER] : [];
    const provenance = models.length > 0 ? "live" : "unavailable";
    return route.fulfill({ json: {
      ok: true, runtime, models, provenance, defaultOwner: "runtime", allowCustom: true,
      freshness: runtimeModelInventoryFreshness(provenance),
      refreshState: runtimeModelInventoryRefreshState(provenance),
      availability: runtimeModelInventoryAvailability(provenance),
      scope: runtimeModelInventoryScope(runtime, url.searchParams.get("familiarId")),
    } });
  });
  await page.route("**/api/chat/model-state**", (route) => {
    if (route.request().method() === "PATCH") {
      const body = route.request().postDataJSON() as { model: string };
      saves.push(body);
      picked = body.model;
    }
    return route.fulfill({ json: { ok: true, controls: [], state: {
      familiarId: "nova", runtime: null, harness: "codex", familiarDefaultModel: null, applicationState: "saved", reason: "e2e",
      ...(picked === null
        ? { effectiveModel: DEFAULT.id, source: "runtime-default", replacedModel: { model: "anthropic/claude-opus-5-6" } }
        : { effectiveModel: picked, source: existing ? "session" : "familiar-default" }),
    } } });
  });
  await page.route("**/api/chat/send", (route) => {
    sends.push(route.request().postDataJSON());
    return route.fulfill({ contentType: "text/event-stream", body: [
      { kind: "assistant_chunk", text: "Still here." }, { kind: "done", isError: false },
    ].map((event) => `data: ${JSON.stringify(event)}\n\n`).join("") });
  });
  await installCompletedFirstUse(page, {
    project, familiarIds: ["nova"], actingFamiliarId: "nova", harness: "codex", permissionMode: "full", seedWorkspaceScope: true,
  });
  await page.goto(existing ? "/?mode=chat#chat-moved" : "/?mode=chat", { waitUntil: "domcontentloaded" });
  if (!existing && page.viewportSize()!.width < 640) await page.getByRole("button", { name: "New session", exact: true }).click();
  const chat = page.getByTestId("chat-main");
  const composer = chat.locator(".cave-composer-input");
  await expect(composer).toBeVisible({ timeout: 45_000 });
  const notice = chat.getByRole("region", { name: "Model changed" });
  await expect(notice.getByRole("status")).toHaveText(MESSAGE);
  return { chat, composer, notice, sends, saves, modelChip: contextButton(chat) };
}

test("the chat says which model it moved to, and the message goes through", async ({ page }, testInfo) => {
  const { chat, composer, notice, sends, saves, modelChip } = await openMovedChat(page);
  const phone = page.viewportSize()!.width < 640;
  // An open phone chat folds the model chip away until the box is in use.
  if (!phone) await expect(modelChip).toContainText(/GPT-6\.3 Astra|gpt-6\.3-astra/);
  const dockTop = await chat.locator(".cave-composer-edge-actions button:visible, .cave-composer-panel").evaluateAll((parts) => Math.min(...parts.map((part) => part.getBoundingClientRect().top)));
  const box = (await notice.boundingBox())!;
  expect(box.y + box.height, "the notice ends before the message box starts").toBeLessThanOrEqual(dockTop);
  for (const name of ["Change model", "Keep this model"]) {
    const button = notice.getByRole("button", { name, exact: true });
    await button.click({ trial: true });
    if (phone) expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(43.5);
  }
  for (const mode of ["dark", "light"]) {
    await page.evaluate((next) => { document.documentElement.dataset.mode = next; }, mode);
    await page.screenshot({ path: testInfo.outputPath(`notice-${mode}.png`), animations: "disabled" });
  }
  await composer.fill("Still there?");
  await chat.getByRole("button", { name: "Send message" }).click();
  await expect(chat.getByText("Still here.", { exact: true })).toBeVisible();
  // The server applies the same rule, so the message carries no model of its
  // own and nothing saved is rewritten.
  expect(sends).toHaveLength(1);
  expect(sends[0].modelOverride ?? null).toBeNull();
  expect(saves).toEqual([]);
});

test("turning a phone doesn't open the model menu again", async ({ page }) => {
  const { chat, notice } = await openMovedChat(page);
  await notice.getByRole("button", { name: "Change model", exact: true }).click();
  const menu = page.getByRole("menu", { name: "Model", exact: true });
  await expect(menu).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  const { width, height } = page.viewportSize()!;
  // Across the phone width and back, which draws the button in its other place.
  for (const next of [width < 768 ? 1000 : 700, width]) {
    await page.setViewportSize({ width: next, height });
    await expect(chat.locator(next < 768 ? ".cave-composer-footer-band .cave-context-button" : ".cave-composer-control-row .cave-context-button")).toBeAttached();
    await expect(contextButton(chat).or(chat.locator('.cave-context-button[aria-expanded="false"]')).first()).toHaveAttribute("aria-expanded", "false");
    await expect(menu).toHaveCount(0);
  }
});

test("Change model opens the model menu, and a pick clears the notice", async ({ page }, testInfo) => {
  const { chat, composer, notice, sends, saves } = await openMovedChat(page);
  await notice.getByRole("button", { name: "Change model", exact: true }).click();
  const menu = page.getByRole("menu", { name: "Model", exact: true });
  await expect(menu).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("menu.png"), animations: "disabled" });
  const viewport = page.viewportSize()!;
  const area = (await menu.boundingBox())!;
  if (viewport.width < 640) {
    const from = (await notice.getByRole("button", { name: "Change model", exact: true }).boundingBox())!;
    expect(Math.min(Math.abs(area.y + area.height - from.y), Math.abs(area.y - from.y - from.height)), "the menu opens beside the button").toBeLessThan(24);
  }
  expect(area.x >= 0 && area.y >= 0 && area.x + area.width <= viewport.width && area.y + area.height <= viewport.height, "the whole menu is on screen").toBe(true);
  await menu.getByRole("menuitemradio", { name: new RegExp(OTHER.label.replace(".", "\\.")) }).click();
  await expect(notice).toHaveCount(0);
  await expect.poll(() => saves).toMatchObject([{ model: OTHER.id, scope: "session" }]);
  await composer.fill("Use this one.");
  await chat.getByRole("button", { name: "Send message" }).click();
  await expect.poll(() => sends.length).toBe(1);
  expect(sends[0].modelOverride).toBe(OTHER.id);
});

test("Keep this model saves it for the chat, so the notice stays away", async ({ page }) => {
  const { composer, notice, saves } = await openMovedChat(page);
  await notice.getByRole("button", { name: "Keep this model", exact: true }).click();
  await expect(notice).toHaveCount(0);
  await expect.poll(() => saves).toMatchObject([{ model: DEFAULT.id, scope: "session" }]);
  if (page.viewportSize()!.width >= 640) await expect(composer).toBeFocused();
  const reread = page.waitForResponse((response) => response.url().includes("/api/chat/model-state"));
  await page.reload();
  await reread;
  await expect(page.getByTestId("chat-main").getByText("Ready for a message.", { exact: true })).toBeVisible({ timeout: 45_000 });
  await expect(notice).toHaveCount(0);
});

test("a new chat can dismiss the notice without changing the familiar", async ({ page }) => {
  const { notice, saves } = await openMovedChat(page, { existing: false });
  await notice.getByRole("button", { name: "Dismiss", exact: true }).click();
  await expect(notice).toHaveCount(0);
  expect(saves).toEqual([]);
});
