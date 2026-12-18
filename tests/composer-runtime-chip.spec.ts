import { expect, test, type Page } from "@playwright/test";
import { installCompletedFirstUse } from "./fixtures/first-use";
import {
  runtimeModelInventoryAvailability,
  runtimeModelInventoryFreshness,
  runtimeModelInventoryRefreshState,
  runtimeModelInventoryScope,
} from "../src/lib/runtime-models";

test.use({ serviceWorkers: "block" });

// Verifies the composer runtime · model · control chips (cave-yq5l / cave-v25g
// / cave-bfwk, split-chip grammar since cave-g21f, Runtime and Model split into
// separate chips plus capability-driven Thinking · Speed chips in #5896): the
// chat composer footer always shows the active runtime and the effective model
// as separately labelled chips, each opening its own radio menu; picking a
// runtime rebinds the familiar through /api/config — flipping the Runtime chip,
// chaining straight into the Model menu (the pick isn't complete until a model
// is chosen), refetching the familiar roster (cave:familiars-refresh), and
// catching the new-chat landing's identity line up without a reload. A model
// pick then closes the menu. Once the model-state report carries controls for
// the new runtime, the Thinking and Speed chips appear on their own, a Speed
// pick rides the next send's typed modelControls, and a runtime without
// controls shows no such chips at all.
//
// Desktop and phone recovery use the same composer controls. All APIs are mocked;
// the config mock is stateful so the roster refetch observably changes what
// the app sees — exactly the loop the feature exists to close.

const FAMILIAR_BASE = {
  id: "nova",
  display_name: "Nova",
  role: "Orchestrator",
  status: "active",
  icon: "ph:sparkle-fill",
};

const CODEX_MODEL = { id: "openai/gpt-6.1-sol", label: "GPT-6.1 Sol" };
const CLAUDE_MODEL = { id: "claude-sonnet-5", label: "Claude Sonnet 5" };
// The Antigravity CLI lists families, each with its own efforts (#6851).
const AGY_MODELS = [
  { id: "gemini-4-neon", label: "Gemini 4 Neon", efforts: ["low", "medium", "high", "xhigh"] },
  { id: "gemini-4-carbon", label: "Gemini 4 Carbon", efforts: ["low", "medium", "high"] },
  { id: "gemini-pro-orchestrator", label: "Orchestrator (Carbon)", efforts: [] },
];
const AGY_EFFORT_LABELS: Record<string, string> = { low: "Low", medium: "Medium", high: "High", xhigh: "Extra high" };

// What /api/chat/model-state reports for a local AGY binding: the selected
// family's own efforts as `--effort`, and nothing for the runtime default.
function agyControls(model: string) {
  const efforts = AGY_MODELS.find((family) => family.id === model)?.efforts ?? [];
  return efforts.length === 0 ? [] : [{
    family: "reasoning",
    label: "Reasoning",
    delivery: "runtime-cli",
    parameter: "--effort",
    values: efforts.map((value) => ({ value, label: AGY_EFFORT_LABELS[value] })),
    validation: {},
  }];
}

// The shape /api/chat/model-state reports for a local Claude binding whose
// installed coven CLI advertises `--speed` (see model-control-capabilities).
// A local Codex binding whose direct `codex exec` transport advertises
// `-c, --config` (#5905).
const CODEX_CONTROLS = [
  {
    family: "reasoning",
    label: "Reasoning",
    delivery: "runtime-cli",
    parameter: "model_reasoning_effort",
    values: [
      { value: "minimal", label: "Minimal" },
      { value: "low", label: "Low" },
      { value: "medium", label: "Medium" },
      { value: "high", label: "High" },
      { value: "xhigh", label: "Extra high" },
    ],
    validation: {},
  },
];

const CLAUDE_CONTROLS = [
  {
    family: "reasoning",
    label: "Reasoning guidance",
    delivery: "prompt-only",
    values: [
      { value: "minimal", label: "Minimal" },
      { value: "low", label: "Low" },
      { value: "medium", label: "Medium" },
      { value: "high", label: "High" },
    ],
    validation: {},
  },
  {
    family: "performance",
    label: "Speed",
    delivery: "runtime-cli",
    parameter: "speed",
    values: [
      { value: "fast", label: "Fast" },
      { value: "balanced", label: "Balanced" },
      { value: "thorough", label: "Thorough" },
    ],
    validation: {},
  },
];

// A local Claude binding whose Claude Code reports per-model levels: Thinking
// is applied by the runtime (CLAUDE_CODE_EFFORT_LEVEL) and Speed is gone.
const CLAUDE_LEVELS: Record<string, string[]> = {
  "claude-sonnet-5": ["low", "medium", "high", "xhigh", "max"],
  "claude-sonnet-4-6": ["low", "medium", "high", "max"],
};
const LEVEL_LABELS: Record<string, string> = { low: "Low", medium: "Medium", high: "High", xhigh: "Extra high", max: "Max" };
function claudeNativeControls(model: string) {
  const levels = CLAUDE_LEVELS[model] ?? [];
  return levels.length === 0 ? [] : [{
    family: "reasoning",
    label: "Reasoning",
    delivery: "runtime-cli",
    parameter: "CLAUDE_CODE_EFFORT_LEVEL",
    values: levels.map((value) => ({ value, label: LEVEL_LABELS[value] })),
    validation: {},
  }];
}

type Mutable = {
  /** Serve Claude's per-model native levels instead of guidance + Speed. */
  claudeNative?: boolean;
  harness: string;
  /** Opt the Codex fixture into reporting its Thinking control (#5905). */
  codexControls?: boolean;
  modelSaveGate?: Promise<void>;
  effectiveModel: string;
  familiarsServed: number;
  modelStateServed: number;
  configPatches: Array<Record<string, unknown>>;
  sendBodies: Array<Record<string, unknown>>;
};

async function seed(page: Page, inventoryAvailable = true, harness = "codex"): Promise<Mutable> {
  const state: Mutable = {
    harness,
    effectiveModel: harness === "codex" ? CODEX_MODEL.id : "",
    familiarsServed: 0,
    modelStateServed: 0,
    configPatches: [],
    sendBodies: [],
  };
  await page.addInitScript(() => {
    window.localStorage.setItem("cave:active-familiar", "nova");
    window.localStorage.setItem("cave:onboarding:dismissed", "1");
  });
  await page.route("**/api/daemon/connection**", (route) => route.fulfill({ json: { running: true, availability: "online", target: { mode: "local" } } }));
  await page.route("**/api/projects**", (route) => route.fulfill({ json: { ok: true, projects: [{ id: "home", name: "Nova workspace", access: "write", root: "/tmp/nova", workspaceFamiliarIds: ["nova"] }, { id: "p1", name: "Cave", root: "/tmp/cave-models-fixture", access: "full", familiarIds: ["nova"], defaultFamiliarId: "nova" }] } }));
  await page.route("**/api/familiars**", (route) => {
    state.familiarsServed += 1;
    return route.fulfill({
      json: { ok: true, familiars: [{ ...FAMILIAR_BASE, harness: state.harness }] },
    });
  });
  // Runtime switching must not compile a live inventory route or probe an
  // installed CLI inside this otherwise-hermetic picker test.
  await page.route(/\/api\/runtime-models\/([^/?]+)(?:\?.*)?$/, (route) => {
    expect(route.request().method()).toBe("GET");
    const url = new URL(route.request().url());
    const runtime = decodeURIComponent(url.pathname.split("/").pop() ?? "");
    const models = inventoryAvailable
      ? runtime === "codex" ? [CODEX_MODEL] : runtime === "claude" ? [CLAUDE_MODEL] : runtime === "agy" ? AGY_MODELS : []
      : [];
    const provenance = models.length > 0 ? "live" : "unavailable";
    return route.fulfill({
      json: {
        ok: true,
        runtime,
        models,
        provenance,
        freshness: runtimeModelInventoryFreshness(provenance),
        refreshState: runtimeModelInventoryRefreshState(provenance),
        availability: runtimeModelInventoryAvailability(provenance),
        defaultOwner: "runtime",
        allowCustom: false,
        scope: runtimeModelInventoryScope(runtime, url.searchParams.get("familiarId")),
      },
    });
  });
  await page.route("**/api/sessions/list**", (route) =>
    route.fulfill({ json: { ok: true, sessions: [] } }),
  );
  await page.route("**/api/board**", (route) => route.fulfill({ json: { ok: true, cards: [] } }));
  await page.route("**/api/chat/model-state**", async (route) => {
    if (route.request().method() === "PATCH") {
      const body = route.request().postDataJSON() as { model?: string };
      if (state.modelSaveGate) await state.modelSaveGate;
      if (typeof body?.model === "string") state.effectiveModel = body.model;
    } else {
      state.modelStateServed += 1;
    }
    return route.fulfill({
      json: {
        ok: true,
        state: {
          familiarId: "nova",
          runtime: null,
          harness: state.harness,
          effectiveModel: state.effectiveModel,
          source: "familiar-default",
          applicationState: "saved",
          reason: "e2e",
        },
        // Controls follow the runtime: Claude reports Thinking guidance and
        // the runtime Speed flag; Codex reports its native reasoning level only
        // when the test opts in (the real route gates it on the direct
        // transport), so the default Codex fixture shows no chips.
        controls: state.harness === "claude" && state.claudeNative ? claudeNativeControls(state.effectiveModel)
          : state.harness === "claude" ? CLAUDE_CONTROLS
          : state.harness === "codex" && state.codexControls ? CODEX_CONTROLS
          : state.harness === "agy" ? agyControls(state.effectiveModel)
          : [],
      },
    });
  });
  await page.route("**/api/config", async (route) => {
    if (route.request().method() === "PATCH") {
      const body = route.request().postDataJSON() as {
        familiars?: Record<string, { harness?: string; model?: string }>;
      };
      state.configPatches.push(body);
      const fam = body?.familiars?.nova;
      if (fam?.harness) state.harness = fam.harness;
      // Empty is the explicit runtime-default sentinel. Preserve it in the
      // stateful mock so the follow-up model-state GET cannot resurrect the
      // previous runtime's model.
      if (fam && Object.prototype.hasOwnProperty.call(fam, "model")) {
        state.effectiveModel = fam.model ?? "";
      }
      return route.fulfill({ json: { ok: true } });
    }
    return route.fulfill({ json: { ok: true, config: {} } });
  });
  // Capture what a send would carry; no turn actually runs.
  await page.route("**/api/chat/send", (route) => {
    state.sendBodies.push(route.request().postDataJSON() as Record<string, unknown>);
    return route.fulfill({ status: 403, json: { ok: false, error: "Synthetic send forbidden" } });
  });
  await installCompletedFirstUse(page, {
    familiarIds: ["nova"], actingFamiliarId: "nova", seedWorkspaceScope: true,
    project: { id: "p1", name: "Cave", root: "/tmp/cave-models-fixture" },
  });
  return state;
}

async function openModelChat(page: Page, isMobile: boolean) {
  const startsOnList = isMobile || (page.viewportSize()?.width ?? 1024) <= 767;
  if (startsOnList) {
    // Phone starts on the list. Its New session action requires an explicit
    // project, matching the fixture's authorized crew and send permission.
    await page.addInitScript(() => localStorage.setItem("cave:workspace:project-scope:v1", JSON.stringify("p1")));
  }
  await page.goto("/?mode=chat");
  if (startsOnList) await page.getByRole("button", { name: "New session", exact: true }).click();
}

test.describe("composer runtime picker (context chips)", () => {
  test("runtime and model are separate chips, each with its own radio menu", async ({ page }) => {
    await seed(page);
    await page.goto("/?mode=chat");
    const main = page.getByTestId("chat-main");
    const runtimeChip = main.getByRole("button", { name: /Choose harness, current selection/ });
    const modelChip = main.getByRole("button", { name: /change model/ });
    await expect(runtimeChip).toBeVisible({ timeout: 45_000 });
    await expect(runtimeChip).toContainText("Codex");
    // toContainText retries — the chip settles once model-state hydrates.
    await expect(modelChip).toContainText(CODEX_MODEL.id, { timeout: 15_000 });
    await expect(modelChip).not.toContainText("Codex");

    await runtimeChip.click();
    const runtimeMenu = page.getByRole("menu", { name: "Harness", exact: true });
    await expect(runtimeMenu).toBeVisible();
    for (const name of ["Codex", "Claude Code", "Hermes", "OpenClaw"]) {
      await expect(runtimeMenu.getByRole("menuitemradio", { name, exact: true })).toBeVisible();
    }
    await expect(runtimeMenu.getByRole("menuitemradio", { name: "Codex", exact: true })).toHaveAttribute("aria-checked", "true");
    // The runtime menu is runtime-only: no model rows ride along any more.
    await expect(runtimeMenu.getByRole("menuitemradio", { name: /GPT-6\.1 Sol/ })).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(runtimeMenu).not.toBeVisible();

    await modelChip.click();
    const modelMenu = page.getByRole("menu", { name: "Model", exact: true });
    await expect(modelMenu).toBeVisible();
    await expect(modelMenu.getByRole("menuitemradio", { name: `${CODEX_MODEL.label} · ${CODEX_MODEL.id}`, exact: true })).toHaveAttribute("aria-checked", "true");
    await expect(modelMenu.getByRole("menuitemradio", { name: "Codex", exact: true })).toHaveCount(0);

    // Codex reports no selected-model controls, so no Thinking / Speed chips.
    await expect(main.getByRole("button", { name: /change thinking/ })).toHaveCount(0);
    await expect(main.getByRole("button", { name: /change speed/ })).toHaveCount(0);
  });

  test("the harness picker is singular, and its Tools row says it opens a picker (#6772)", async ({ page }) => {
    await seed(page);
    await page.goto("/?mode=chat");
    const main = page.getByTestId("chat-main");
    await expect(main.getByRole("button", { name: /Choose harness, current selection/ })).toContainText("Codex", { timeout: 45_000 });
    await main.getByRole("button", { name: "Tools" }).click();
    const tools = page.getByRole("menu", { name: "Tools" });
    const harnessRow = tools.getByRole("menuitem", { name: /^Harness…/ });
    await expect(harnessRow).toBeVisible();
    await expect(tools.getByRole("menuitem", { name: /Harnesses/ })).toHaveCount(0);
    await expect(tools.getByRole("menuitem", { name: "Model & tuning…" })).toBeVisible();
    await harnessRow.click();
    const runtimeMenu = page.getByRole("menu", { name: "Harness", exact: true });
    await expect(runtimeMenu).toBeVisible();
    await expect(runtimeMenu.getByText("Harness", { exact: true })).toBeVisible();
    await expect(runtimeMenu.getByRole("menuitemradio", { name: "Codex", exact: true })).toHaveAttribute("aria-checked", "true");
  });

  test("picking a runtime rebinds via /api/config, chains into the Model menu, refreshes the roster, and reveals the reported control chips", async ({ page }) => {
    const state = await seed(page);
    await page.goto("/?mode=chat");
    const main = page.getByTestId("chat-main");
    const runtimeChip = main.getByRole("button", { name: /Choose harness, current selection/ });
    const modelChip = main.getByRole("button", { name: /change model/ });
    await expect(runtimeChip).toBeVisible({ timeout: 45_000 });
    await expect(modelChip).toContainText(CODEX_MODEL.id, { timeout: 15_000 });
    await expect(runtimeChip).toContainText("Codex");
    const servedBefore = state.familiarsServed;
    const modelStateGetsBefore = state.modelStateServed;

    await runtimeChip.click();
    const runtimeMenu = page.getByRole("menu", { name: "Harness", exact: true });
    await runtimeMenu.getByRole("menuitemradio", { name: "Claude Code", exact: true }).click();

    // The runtime menu closes and the Model menu opens on the model chip —
    // the switch isn't done until a model is picked, and the Model menu lists
    // the new runtime's reported inventory (cave-bfwk).
    await expect(runtimeMenu).not.toBeVisible();
    const modelMenu = page.getByRole("menu", { name: "Model", exact: true });
    await expect(modelMenu).toBeVisible();
    await expect(modelMenu.getByRole("menuitemradio", { name: `${CLAUDE_MODEL.label} · ${CLAUDE_MODEL.id}`, exact: true })).toBeVisible();

    // The PATCH carries the harness + explicit runtime-default intent. A
    // reported model is selectable, never an implicit launch override.
    await expect(() => {
      const fam = state.configPatches.at(-1)?.familiars as
        | Record<string, { harness?: string; model?: string }>
        | undefined;
      expect(fam?.nova?.harness).toBe("claude");
      expect(Object.prototype.hasOwnProperty.call(fam?.nova ?? {}, "model")).toBe(true);
      expect(fam?.nova?.model).toBe("");
    }).toPass({ timeout: 10_000 });

    // Runtime chip flips (optimistic, then reconciled by the model-state refetch).
    await expect(runtimeChip).toContainText("Claude Code", { timeout: 10_000 });

    // cave:familiars-refresh refetched the roster…
    await expect(() => expect(state.familiarsServed).toBeGreaterThan(servedBefore)).toPass({ timeout: 10_000 });
    expect(state.harness).toBe("claude");

    // Let the runtime pick's reconciling model-state refetch land before the
    // model pick, so a stale in-flight GET can't overwrite the model PATCH.
    await expect(() => expect(state.modelStateServed).toBeGreaterThan(modelStateGetsBefore)).toPass({ timeout: 10_000 });

    // Picking a model completes the runtime→model switch and closes the menu.
    await modelMenu.getByRole("menuitemradio", { name: `${CLAUDE_MODEL.label} · ${CLAUDE_MODEL.id}`, exact: true }).click();
    await expect(modelMenu).not.toBeVisible();
    await expect(modelChip).toContainText(CLAUDE_MODEL.id, { timeout: 10_000 });

    await modelChip.click();
    await expect(modelMenu.getByRole("menuitemradio", { name: new RegExp(CLAUDE_MODEL.label) })).toHaveAttribute("aria-checked", "true");
    await page.keyboard.press("Escape");

    // The model-state report for Claude carries controls, so the Thinking and
    // Speed chips appear on their own, unset (Auto) until picked.
    await main.getByRole("button", { name: "More composer options", exact: true }).click();
    const thinkingChip = main.getByRole("button", { name: /change thinking/ });
    const speedChip = main.getByRole("button", { name: /change speed/ });
    await expect(thinkingChip).toBeVisible({ timeout: 10_000 });
    await expect(thinkingChip).toContainText("Thinking · Auto");
    await expect(speedChip).toBeVisible();
    await expect(speedChip).toContainText("Speed · Auto");
    await expect(speedChip).toHaveAttribute("title", /Applied by the runtime/);
    await expect(thinkingChip).toHaveAttribute("title", /Sent as prompt guidance/);

    await speedChip.click();
    const speedMenu = page.getByRole("menu", { name: "Speed", exact: true });
    await expect(speedMenu).toBeVisible();
    await expect(speedMenu.getByRole("menuitemradio", { name: "Auto", exact: true })).toHaveAttribute("aria-checked", "true");
    for (const name of ["Fast", "Balanced", "Thorough"]) {
      await expect(speedMenu.getByRole("menuitemradio", { name, exact: true })).toBeVisible();
    }
    await speedMenu.getByRole("menuitemradio", { name: "Thorough", exact: true }).click();
    await expect(speedMenu).not.toBeVisible();
    await expect(speedChip).toContainText("Speed · Thorough");

    // The pick rides the next send as a typed control, nothing else.
    const composer = main.getByRole("textbox", { name: "Message", exact: true });
    await composer.fill("Run with the thorough speed");
    await composer.press("Enter");
    await expect(() => expect(state.sendBodies.length).toBeGreaterThan(0)).toPass({ timeout: 10_000 });
    expect(state.sendBodies).toHaveLength(1);
    expect(state.sendBodies[0].familiarId).toBe("nova");
    expect(state.harness).toBe("claude");
    expect(state.sendBodies[0].modelOverride ?? state.effectiveModel).toBe(CLAUDE_MODEL.id);
    const sent = state.sendBodies.at(-1) as { modelControls?: Record<string, string>; responseSpeed?: unknown };
    expect(sent.modelControls).toEqual({ performance: "thorough" });
    expect(sent.responseSpeed).toBeUndefined();
  });

  test("Chat context pickers preserve the draft and keyboard focus", { tag: "@composer-options" }, async ({ page, isMobile }) => {
    await seed(page);
    await installCompletedFirstUse(page, { familiarIds: ["nova"], actingFamiliarId: "nova", seedWorkspaceScope: true, project: { id: "p1", name: "Cave", root: "/tmp/cave-models-fixture" } });
    await openModelChat(page, isMobile);
    const main = page.getByTestId("chat-main");
    const draft = main.locator("textarea:visible").first();
    await draft.fill("Keep this draft while inspecting context");
    const runtime = main.getByRole("button", { name: /Choose harness, current selection/ });
    await expect(runtime).toBeVisible();
    await expect(runtime).toHaveAttribute("data-slot", "button");
    await expect(runtime).toHaveAttribute("data-variant", "ghost");
    await expect(runtime).toHaveAttribute("data-density", "compact");
    const project = main.getByRole("button", { name: /change project/ });
    await expect(project).toContainText("Nova workspace");
    await project.click();
    const filter = page.getByRole("textbox", { name: "Filter projects" });
    await expect(filter).toBeFocused();
    await page.keyboard.type("Cave");
    await expect(filter).toHaveValue("Cave");
    await filter.press("Enter");
    await expect(project).toContainText("Cave");
    await expect(project).toBeFocused();
    // Chat stores drafts per familiar and project. Moving to Cave loads
    // its draft; returning to the familiar workspace restores the first.
    await expect(draft).toHaveValue("");
    await draft.fill("Project-specific draft");
    await runtime.focus();
    await runtime.press("Enter");
    const menu = page.getByRole("menu", { name: "Harness", exact: true });
    await expect(menu.getByRole("menuitemradio", { checked: true })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(menu).toBeHidden();
    await expect(runtime).toBeFocused();
    if (isMobile) {
      const target = await runtime.boundingBox();
      expect(target).not.toBeNull();
      expect(Math.round(target!.height * 1000) / 1000).toBeGreaterThanOrEqual(44);
    }
    await expect(draft).toHaveValue("Project-specific draft");
    await project.focus();
    await project.press("Enter");
    await expect(filter).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(project).toBeFocused();
    await project.press("Enter");
    await expect(filter).toBeFocused();
    await page.getByRole("menuitemradio", { name: /Nova workspace/ }).click();
    await expect(draft).toHaveValue("Keep this draft while inspecting context");
  });

  test("Chat response options wrap a saved model missing from inventory", { tag: "@composer-options" }, async ({ page, isMobile }) => {
    const state = await seed(page, false);
    await installCompletedFirstUse(page, {
      familiarIds: ["nova"], actingFamiliarId: "nova", seedWorkspaceScope: true,
      project: { id: "p1", name: "Cave", root: "/tmp/cave-models-fixture" },
    });
    const model = "provider/" + "uninterruptedmodelidentifier".repeat(5);
    state.effectiveModel = model;
    await openModelChat(page, isMobile);
    await page.getByTestId("chat-main").getByRole("button", { name: "Tools" }).click();
    const options = page.getByRole("menuitem", { name: /Response options/ });
    if (isMobile) await options.tap();
    else await options.hover();
    const panel = page.getByRole("dialog", { name: "Response options", exact: true });
    const group = panel.getByRole("radiogroup", { name: /^Model/ });
    const saved = group.getByRole("radio", { name: `Current selection · ${model} (not in current inventory)`, exact: true });
    await expect(saved).toBeChecked();
    expect(await saved.evaluate(element => {
      const bounds = element.getBoundingClientRect();
      const panel = element.closest('[role="dialog"]')!.getBoundingClientRect();
      return element.scrollWidth <= element.clientWidth + 1 && bounds.left >= panel.left - 1 &&
        bounds.right <= Math.min(panel.right, innerWidth) + 1;
    })).toBe(true);
    expect(await panel.evaluate(element => {
      const sample = document.createElement("span");
      sample.style.backgroundColor = "var(--popover)";
      element.appendChild(sample);
      const expected = getComputedStyle(sample).backgroundColor;
      sample.remove();
      return getComputedStyle(element).backgroundColor === expected;
    })).toBe(true);
    expect(state.configPatches).toHaveLength(0);
    const reset = page.waitForRequest(request => request.method() === "PATCH" &&
      new URL(request.url()).pathname === "/api/chat/model-state");
    await saved.press("End");
    expect((await reset).postDataJSON()).toMatchObject({ familiarId: "nova", model: "", scope: "familiar-default" });
    const runtimeDefault = group.getByRole("radio", { name: "Harness default", exact: true });
    await expect(runtimeDefault).toBeFocused();
    await expect(runtimeDefault).toBeChecked();
    await expect.poll(() => state.effectiveModel).toBe("");
  });

  test("unavailable inventory preserves the stored ID without offering it as a model", async ({ page }) => {
    await seed(page, false);
    await page.goto("/?mode=chat");
    const chip = page.getByTestId("chat-main").getByRole("button", { name: /change model/ });
    await expect(chip).toContainText(CODEX_MODEL.id, { timeout: 45_000 });
    await chip.click();
    const menu = page.getByRole("menu", { name: "Model", exact: true });
    await expect(menu.getByText(/Couldn’t load Codex models/)).toBeVisible();
    const selection = menu.getByRole("menuitemradio", {
      name: `Current selection · ${CODEX_MODEL.id} (not in current inventory)`, exact: true,
    });
    await expect(selection).toHaveAttribute("aria-checked", "true");
    await expect(selection).toBeDisabled();
    await expect(menu.getByRole("menuitemradio", {
      name: `${CODEX_MODEL.label} · ${CODEX_MODEL.id}`, exact: true,
    })).toHaveCount(0);
    await expect(menu.getByRole("menuitemradio", { name: "Harness default", exact: true })).toBeEnabled();
  });
  test("switching onto the Antigravity CLI offers its families, and Thinking holds only the picked family's efforts (#6855)", async ({ page }) => {
    const state = await seed(page);
    await page.goto("/?mode=chat");
    const main = page.getByTestId("chat-main");
    const runtimeChip = main.getByRole("button", { name: /Choose harness, current selection/ });
    const modelChip = main.getByRole("button", { name: /change model/ });
    await expect(runtimeChip).toContainText("Codex", { timeout: 45_000 });

    await runtimeChip.click();
    const runtimeMenu = page.getByRole("menu", { name: "Harness", exact: true });
    await runtimeMenu.getByRole("menuitemradio", { name: "Antigravity CLI", exact: true }).click();
    const modelMenu = page.getByRole("menu", { name: "Model", exact: true });
    await expect(modelMenu).toBeVisible();
    await expect(() => {
      const fam = state.configPatches.at(-1)?.familiars as Record<string, { harness?: string; model?: string }> | undefined;
      expect(fam?.nova?.harness).toBe("agy");
      expect(fam?.nova?.model).toBe("");
    }).toPass({ timeout: 10_000 });
    await expect(runtimeChip).toContainText("Antigravity CLI", { timeout: 10_000 });

    // Each family appears once: no effort-suffixed ids in the menu.
    for (const family of AGY_MODELS) {
      await expect(modelMenu.getByRole("menuitemradio", { name: `${family.label} · ${family.id}`, exact: true })).toBeVisible();
    }
    await expect(modelMenu.getByRole("menuitemradio", { name: /gemini-4-neon-low/ })).toHaveCount(0);
    await modelMenu.getByRole("menuitemradio", { name: "Gemini 4 Neon · gemini-4-neon", exact: true }).click();
    await expect(modelChip).toContainText("gemini-4-neon", { timeout: 10_000 });

    await main.getByRole("button", { name: "More composer options", exact: true }).click();
    const thinkingChip = main.getByRole("button", { name: /change thinking/ });
    await expect(thinkingChip).toBeVisible({ timeout: 10_000 });
    await expect(thinkingChip).toHaveAttribute("title", /Applied by the runtime/);
    // AGY has no Speed control.
    await expect(main.getByRole("button", { name: /change speed/ })).toHaveCount(0);
    await thinkingChip.click();
    // The slider's stops are Auto plus only this family's efforts: End lands
    // on Extra high, never a Max the family does not list.
    const slider = page.getByRole("slider", { name: "Thinking", exact: true });
    await expect(slider).toBeFocused();
    await expect(slider).toHaveAttribute("aria-valuemax", "4");
    await slider.press("End");
    await expect(slider).toHaveAttribute("aria-valuetext", /^Extra high/);
    await expect(thinkingChip).toContainText("Thinking · Extra high");
    await slider.press("Enter");
    await expect(slider).toHaveCount(0);
    await expect(thinkingChip).toBeFocused();

    const composer = main.getByRole("textbox", { name: "Message", exact: true });
    await composer.fill("Plan the release");
    await composer.press("Enter");
    await expect(() => expect(state.sendBodies.length).toBeGreaterThan(0)).toPass({ timeout: 10_000 });
    const sent = state.sendBodies.at(-1) as { modelControls?: Record<string, string> };
    expect(state.harness).toBe("agy");
    expect(sent.modelControls).toEqual({ reasoning: "xhigh" });
  });

  test("an AGY chat's Response options list its families and only the selected family's efforts (#6855)", { tag: "@composer-options" }, async ({ page, isMobile }) => {
    const state = await seed(page, true, "agy");
    state.effectiveModel = "gemini-4-carbon";
    await openModelChat(page, isMobile);
    const main = page.getByTestId("chat-main");
    await main.getByRole("button", { name: "Tools" }).click();
    const options = page.getByRole("menuitem", { name: /Response options/ });
    if (isMobile) await options.tap();
    else await options.hover();
    const panel = page.getByRole("dialog", { name: "Response options", exact: true });
    const models = panel.getByRole("radiogroup", { name: /^Model/ });
    for (const family of AGY_MODELS) {
      await expect(models.getByRole("radio", { name: family.label, exact: true })).toBeVisible();
    }
    await expect(models.getByRole("radio", { name: "Gemini 4 Carbon", exact: true })).toBeChecked();
    // Carbon lists Low to High: no Extra high, which Neon has.
    const efforts = panel.getByRole("radiogroup", { name: /^Reasoning/ });
    for (const name of ["Not set", "Low", "Medium", "High"]) {
      await expect(efforts.getByRole("radio", { name, exact: true })).toBeVisible();
    }
    await expect(efforts.getByRole("radio", { name: "Extra high", exact: true })).toHaveCount(0);
  });

  test("Claude's Thinking slider offers the model's own levels, applies them, and carries a pick to the next model's nearest level", async ({ page }) => {
    const state = await seed(page, true, "claude");
    state.claudeNative = true;
    state.effectiveModel = "claude-sonnet-5";
    await page.route("**/api/runtime-models/claude**", (route) => route.fulfill({
      json: {
        ok: true, runtime: "claude", models: [CLAUDE_MODEL, { id: "claude-sonnet-4-6", label: "Claude Sonnet 4.6" }],
        provenance: "live", freshness: runtimeModelInventoryFreshness("live"), refreshState: runtimeModelInventoryRefreshState("live"),
        availability: runtimeModelInventoryAvailability("live"), defaultOwner: "runtime", allowCustom: false,
        scope: runtimeModelInventoryScope("claude", "nova"),
      },
    }));
    await page.goto("/?mode=chat");
    const main = page.getByTestId("chat-main");
    await main.getByRole("button", { name: "More composer options", exact: true }).click();
    const thinkingChip = main.getByRole("button", { name: /change thinking/ });
    await expect(thinkingChip).toBeVisible({ timeout: 45_000 });
    await expect(thinkingChip).toHaveAttribute("title", /Applied by the runtime/);
    await expect(main.getByRole("button", { name: /change speed/ })).toHaveCount(0);

    await thinkingChip.click();
    const slider = page.getByRole("slider", { name: "Thinking", exact: true });
    await expect(slider).toHaveAttribute("aria-valuemax", "5");
    // A pointer drag across the bars picks the stop under the pointer.
    const box = (await slider.boundingBox())!;
    await page.mouse.move(box.x + box.width * 0.1, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.75, box.y + box.height / 2, { steps: 6 });
    await page.mouse.up();
    await expect(slider).toHaveAttribute("aria-valuetext", /^Extra high/);
    await expect(page.getByText("Deeper reasoning, slower replies")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(thinkingChip).toContainText("Thinking · Extra high");

    // Sonnet 4.6 has no Extra high: the pick moves to High, never up to Max.
    await main.getByRole("button", { name: /change model/ }).click();
    await page.getByRole("menuitemradio", { name: /Claude Sonnet 4\.6/ }).click();
    await expect(thinkingChip).toContainText("Thinking · High", { timeout: 10_000 });

    const composer = main.getByRole("textbox", { name: "Message", exact: true });
    await composer.fill("Think hard");
    await composer.press("Enter");
    await expect(() => expect(state.sendBodies.length).toBeGreaterThan(0)).toPass({ timeout: 10_000 });
    expect((state.sendBodies.at(-1) as { modelControls?: Record<string, string> }).modelControls).toEqual({ reasoning: "high" });
  });

  test("Codex gets a Thinking chip when its direct transport reports the control, and the pick rides the send (#5905)", async ({ page }) => {
    const state = await seed(page);
    state.codexControls = true;
    await page.goto("/?mode=chat");
    const main = page.getByTestId("chat-main");
    const thinkingChip = main.getByRole("button", { name: /change thinking/ });
    await main.getByRole("button", { name: "More composer options", exact: true }).click();
    await expect(thinkingChip).toBeVisible({ timeout: 45_000 });
    await expect(thinkingChip).toContainText("Thinking · Auto");
    await expect(thinkingChip).toHaveAttribute("title", /Applied by the runtime/);
    // Codex reports no Speed control: that chip stays absent.
    await expect(main.getByRole("button", { name: /change speed/ })).toHaveCount(0);

    await thinkingChip.click();
    const slider = page.getByRole("slider", { name: "Thinking", exact: true });
    await expect(slider).toHaveAttribute("aria-valuetext", /^Auto/);
    await slider.press("End");
    await expect(slider).toHaveAttribute("aria-valuetext", /^Extra high/);
    await slider.press("ArrowLeft");
    await expect(slider).toHaveAttribute("aria-valuetext", /^High/);
    await expect(thinkingChip).toContainText("Thinking · High");
    await page.keyboard.press("Escape");

    const composer = main.getByRole("textbox", { name: "Message", exact: true });
    await composer.fill("Think it through");
    await composer.press("Enter");
    await expect(() => expect(state.sendBodies.length).toBeGreaterThan(0)).toPass({ timeout: 10_000 });
    const sent = state.sendBodies.at(-1) as { modelControls?: Record<string, string> };
    expect(sent.modelControls).toEqual({ reasoning: "high" });
  });
});


for (const [runtime, modelId] of [
  ["codex", "openai/gpt-6-astra"],
  ["claude", "anthropic/claude-opus-5-5"],
  ["copilot", "github/future-model"],
  ["grok", "xai/future-model"],
  ["hermes", "openrouter/provider/future-model"],
  ["opencode", "provider/future-model"],
]) {
  test(`${runtime} recovers model discovery in place and carries the reported ID into send`, async ({ page, isMobile }, testInfo) => {
    const state = await seed(page, false, runtime);
    let requests = 0;
    let retryRequested = false;
    let release!: () => void;
    const recoveryGate = new Promise<void>(resolve => { release = resolve; });
    await page.route(`**/api/runtime-models/${runtime}?*`, async (route) => {
      // Development Strict Mode can replay the initial discovery effect.
      // Every mount request fails until the user explicitly asks to retry.
      if (!retryRequested) return route.fulfill({ status: 503, json: { ok: false } });
      requests += 1;
      await recoveryGate;
      return route.fulfill({ json: {
        ok: true, runtime, models: [{ id: modelId, label: "Latest reported model" }],
        provenance: "live", freshness: "fresh", refreshState: "ready", availability: "available",
        defaultOwner: "runtime", allowCustom: true, scope: runtimeModelInventoryScope(runtime, "nova"),
      } });
    });
    await openModelChat(page, isMobile);
    const main = page.getByTestId("chat-main");
    const draft = main.getByRole("textbox", { name: "Message", exact: true });
    await draft.fill("Preserve this draft while recovering models");
    const chip = main.getByRole("button", { name: /change model/ });
    await chip.click();
    const menu = page.getByRole("menu", { name: "Model", exact: true });
    await expect(menu.getByText(/Couldn’t load .* models/)).toBeVisible();
    if (runtime === "codex") {
      for (const [theme, mode] of [["coven", "dark"], ["coven", "light"], ["claymorphism", "dark"]]) {
        await page.evaluate(({ theme, mode }) => {
          document.documentElement.dataset.theme = theme;
          document.documentElement.dataset.mode = mode;
        }, { theme, mode });
        await page.screenshot({ animations: "disabled", path: testInfo.outputPath(`model-recovery-${theme}-${mode}.png`) });
      }
    }
    retryRequested = true;
    await menu.getByRole("menuitem", { name: "Retry model discovery", exact: true }).click();
    await expect(menu.getByText(/Loading .* models/)).toBeVisible();
    await expect(menu.getByRole("menuitem", { name: "Refreshing models…", exact: true })).toBeDisabled();
    await expect(draft).toHaveValue("Preserve this draft while recovering models");
    await expect.poll(() => requests).toBe(1);
    release();
    // Hold persistence so this proves the immediate next send carries the
    // chosen ID even before the familiar default has finished saving.
    let releaseSave!: () => void;
    state.modelSaveGate = new Promise<void>(resolve => { releaseSave = resolve; });
    try {
      await menu.getByRole("menuitemradio", { name: `Latest reported model · ${modelId}`, exact: true }).click();
      await expect(chip).toContainText(modelId);
      await expect(draft).toHaveValue("Preserve this draft while recovering models");
      await main.getByRole("button", { name: "Send message", exact: true }).click();
      await expect.poll(() => state.sendBodies.length).toBe(1);
      expect(state.sendBodies[0].modelOverride).toBe(modelId);
    } finally {
      releaseSave();
    }
  });
}

test("OpenClaw explains managed models without claiming local discovery", async ({ page, isMobile }) => {
  await seed(page, false, "openclaw");
  await openModelChat(page, isMobile);
  if (isMobile) await page.getByTestId("chat-main").getByRole("textbox", { name: "Message", exact: true }).fill("Keep runtime default");
  await page.getByTestId("chat-main").getByRole("button", { name: /change model/ }).click();
  const menu = page.getByRole("menu", { name: "Model", exact: true });
  await expect(menu.getByText(/OpenClaw manages its own models/)).toBeVisible();
  await expect(menu.getByRole("menuitem", { name: "Retry model discovery" })).toHaveCount(0);
  await expect(menu.getByRole("menuitemradio", { name: "Harness default", exact: true })).toBeEnabled();
});

test("refresh retains scoped models on transport failure and accepts an authoritative empty list", async ({ page }) => {
  await seed(page);
  await openModelChat(page, false);
  await page.getByTestId("chat-main").getByRole("button", { name: /change model/ }).click();
  const menu = page.getByRole("menu", { name: "Model", exact: true });
  const model = menu.getByRole("menuitemradio", { name: CODEX_MODEL.label, exact: false });
  await expect(model).toBeVisible();
  // Background reads share this route and carry no refresh flag, so record
  // what arrives and assert after the click, not inside the handler.
  const refreshFlags: (string | null)[] = [];
  await page.route("**/api/runtime-models/codex?*", route => {
    refreshFlags.push(new URL(route.request().url()).searchParams.get("refresh"));
    return route.fulfill({ status: 503, json: { ok: false } });
  });
  await menu.getByRole("menuitem", { name: "Refresh models", exact: true }).click();
  await expect(menu.getByRole("status")).toContainText(/cached/i);
  expect(refreshFlags).toContain("1");
  await expect(model).toBeVisible();
  await page.route("**/api/runtime-models/codex?*", route => route.fulfill({ json: {
    ok: true, runtime: "codex", models: [], provenance: "runtime-managed", freshness: "runtime-managed", availability: "degraded", discoveryIssue: "no-models",
    refreshState: "degraded", defaultOwner: "runtime", allowCustom: true, scope: runtimeModelInventoryScope("codex", "nova"),
  } }));
  await menu.getByRole("menuitem", { name: /refresh models|retry model discovery/i }).click();
  await expect(menu.getByRole("status")).toContainText(/reported no models/i);
  // #6772: the menu owns only items, so the explanation rides inside the one
  // disabled current-selection item instead of a paragraph that repeats it.
  const saved = menu.getByRole("menuitemradio", {
    name: /^Current selection · .+ \(not in current inventory\)\s*Still selected for the next message\. Choose another model to change it\.$/,
  });
  await expect(saved).toBeVisible();
  await expect(saved).toBeDisabled();
  await expect(saved).toHaveAttribute("aria-checked", "true");
  // The item grows to hold its second line instead of spilling onto its neighbours.
  expect(await saved.evaluate(element => element.scrollHeight <= element.clientHeight + 1)).toBe(true);
  await expect(menu.getByText(/still selected for the next message/i)).toHaveCount(1);
  await expect(menu.locator(":scope > p:not([role=status])")).toHaveCount(0);
  await expect(model).toHaveCount(0);
  await page.keyboard.press("Escape");
  const chip = page.getByRole("button", { name: /change model/ });
  await expect(chip).toHaveAccessibleDescription(/still selected for the next message/);
  // aria-describedby to visually hidden text, not the draft aria-description.
  await expect(chip).not.toHaveAttribute("aria-description", /.*/);
  const describedBy = await chip.getAttribute("aria-describedby");
  expect(describedBy).toBeTruthy();
  await expect(page.locator(`[id="${describedBy}"]`)).toHaveClass(/\bsr-only\b/);
});

test("switching back during discovery keeps the current harness and model options", async ({ page }) => {
  await seed(page);
  let release!: () => void;
  const slow = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/api/runtime-models/claude?*", async route => {
    await slow;
    await route.fallback();
  });
  await openModelChat(page, false);
  const main = page.getByTestId("chat-main");
  const harness = main.getByRole("button", { name: /Choose harness, current selection/ });
  const menu = page.getByRole("menu", { name: "Model", exact: true });
  try {
    await harness.click();
    await page.getByRole("menuitemradio", { name: "Claude Code", exact: true }).click();
    await expect(menu.getByRole("status")).toContainText("Loading");
    await page.keyboard.press("Escape");
    await harness.click();
    await page.getByRole("menuitemradio", { name: "Codex", exact: true }).click();
    await expect(menu.getByRole("menuitemradio", { name: new RegExp(CODEX_MODEL.label) })).toBeVisible();
  } finally {
    release();
  }
  await expect(harness).toHaveAccessibleName("Choose harness, current selection Codex");
  await expect(menu.getByRole("menuitemradio", { name: new RegExp(CLAUDE_MODEL.label) })).toHaveCount(0);
});
