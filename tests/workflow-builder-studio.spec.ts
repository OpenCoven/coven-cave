import { expect, test, type Page } from "@playwright/test";
import { emptyFlow } from "../src/lib/flow/flow-doc";
import { initialBuilderState, persistBuilderDraft } from "../src/lib/flow/flow-builder-state";
import { createDefaultPreferences } from "../src/lib/preferences-schema";
import { installCompletedFirstUse } from "./fixtures/first-use";

// Workflow builder studio (#6821): opt-in, opened from Routines' New menu.
// Daemon-less: every API the studio touches is mocked, and Test reports the
// unavailable daemon instead of pretending to run.

async function openRoutines(page: Page, { enabled }: { enabled: boolean }) {
  await page.context().addCookies([{ name: "cave_onboarding_dismissed", value: "1", domain: "127.0.0.1", path: "/" }]);
  await installCompletedFirstUse(page, {
    project: { id: "workspace", name: "Workspace", root: "/tmp/workflow-builder-workspace" },
    familiarIds: ["nova"], actingFamiliarId: "nova", seedWorkspaceScope: true,
  });
  await page.addInitScript(() => {
    localStorage.setItem("cave:onboarding:dismissed", "1");
    for (const key of Object.keys(localStorage)) {
      if (key.startsWith("cave:workflow-builder")) localStorage.removeItem(key);
    }
  });
  const preferences = createDefaultPreferences(true);
  preferences.general.workflowBuilder = enabled;
  await page.route("**/api/preferences", route => route.fulfill({ json: { ok: true, preferences } }));
  await page.route(/\/api\/inbox(\?.*)?$/, route => route.fulfill({ json: { ok: true, items: [] } }));
  await page.route("**/api/milestones", route => route.fulfill({ json: { ok: true, awarded: [] } }));
  await page.route("**/api/familiars**", route => route.fulfill({
    json: { ok: true, familiars: [{ id: "nova", display_name: "Nova", role: "Coding familiar", status: "active", icon: "ph:sparkle-fill" }] },
  }));
  await page.route("**/api/sessions/list**", route => route.fulfill({ json: { ok: true, sessions: [] } }));
  await page.route("**/api/codex-automations**", route => route.fulfill({
    json: new URL(route.request().url()).pathname.endsWith("/runs") ? { ok: true, runs: [] } : { ok: true, automations: [] },
  }));
  await page.route("**/api/codex-automation-last-runs**", route => route.fulfill({ json: { ok: true, runs: {} } }));
  await page.route("**/api/coven-automation-*", route => route.fulfill({ json: { kind: "unavailable" } }));
  const saved: unknown[] = [];
  await page.route("**/api/flows/run", route => route.fulfill({ status: 503, json: { ok: false, unavailable: true, error: "daemon unavailable" } }));
  await page.route(/\/api\/flows(\?.*)?$/, async route => {
    if (route.request().method() === "POST") {
      const { flow } = route.request().postDataJSON();
      saved.push(flow);
      await route.fulfill({ json: { ok: true, flow: { ...flow, updatedAt: new Date().toISOString() } } });
      return;
    }
    await route.fulfill({ json: { ok: true, flows: [] } });
  });
  await page.goto("/?mode=inbox", { waitUntil: "domcontentloaded" });
  return { saved };
}

async function openNewMenu(page: Page) {
  await page.locator(".automation-create-chat-btn").click();
  return page.getByRole("menu", { name: "Create routine" });
}

test("the New menu offers no workflow builder while the preference is off", async ({ page }) => {
  await openRoutines(page, { enabled: false });
  const menu = await openNewMenu(page);
  await expect(menu.getByRole("menuitem", { name: "New reminder" })).toBeVisible();
  await expect(menu.getByRole("menuitem", { name: "Build a workflow with a familiar" })).toHaveCount(0);
});

for (const width of [1440, 390]) {
  test(`a person builds, saves and tests a workflow beside the chat at ${width}px`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 860 });
    const { saved } = await openRoutines(page, { enabled: true });
    const menu = await openNewMenu(page);
    await menu.getByRole("menuitem", { name: "Build a workflow with a familiar" }).click();

    const builder = page.getByRole("region", { name: "Workflow builder" });
    if (width < 760) {
      const tabs = page.getByRole("tablist", { name: "Workflow builder panes" });
      await expect(tabs.getByRole("tab", { name: "Chat" })).toHaveAttribute("aria-selected", "true");
      await tabs.getByRole("tab", { name: "Workflow" }).click();
    }
    await expect(builder.getByText("Describe what this workflow should do")).toBeVisible();
    await expect(builder.getByText("Draft", { exact: true })).toBeVisible();
    await expect(builder.getByRole("button", { name: "Test" })).toBeDisabled();

    // Add a trigger by hand, then a step after it.
    await builder.getByRole("button", { name: "Add a trigger yourself" }).click();
    await page.getByRole("menuitem", { name: "Manual Trigger" }).click();
    const trigger = builder.getByRole("button", { name: /^Manual Trigger\./ });
    await expect(trigger).toBeVisible();
    await expect(page.getByRole("complementary", { name: "Manual Trigger" })).toBeVisible();
    await page.getByRole("button", { name: "Close step settings" }).click();
    await trigger.focus();
    await builder.getByRole("button", { name: "Add a step after Manual Trigger" }).click();
    await page.getByRole("searchbox", { name: "Search steps" }).fill("http");
    await page.getByRole("menuitem", { name: "HTTP Request" }).click();
    const http = builder.getByRole("button", { name: /^HTTP Request\./ });
    await expect(http).toHaveAttribute("aria-label", /after Manual Trigger/);

    // Name the workflow and save it.
    const name = builder.getByRole("textbox", { name: "Workflow name" });
    await name.fill("Weekly digest");
    await name.press("Enter");
    // Never saved: still a draft, and Test waits for a first save.
    await expect(builder.getByText("Draft", { exact: true })).toBeVisible();
    await expect(builder.getByRole("button", { name: "Test" })).toBeDisabled();
    await builder.getByRole("button", { name: "Save", exact: true }).click();
    await expect(builder.getByRole("button", { name: "Saved", exact: true })).toBeDisabled();
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({ name: "Weekly digest" });

    // An edit after saving is an unsaved change until the next save.
    await name.fill("Weekly digest v2");
    await name.press("Enter");
    await expect(builder.getByText("Unsaved changes")).toBeVisible();
    await builder.getByRole("button", { name: "Save", exact: true }).click();
    await expect(builder.getByRole("button", { name: "Saved", exact: true })).toBeDisabled();
    expect(saved).toHaveLength(2);

    // Test asks Coven to run it; with no daemon, it says so instead of simulating.
    await builder.getByRole("button", { name: "Test" }).click();
    await expect(page.getByRole("region", { name: "Test run" }).getByRole("alert"))
      .toContainText("couldn’t reach Coven");

    await page.emulateMedia({ reducedMotion: "reduce" });
    for (const [theme, mode] of [["coven", "dark"], ["coven", "light"], ["claymorphism", "dark"]]) {
      await page.evaluate(([theme, mode]) => {
        document.documentElement.dataset.theme = theme;
        document.documentElement.dataset.mode = mode;
      }, [theme, mode]);
      await expect(http).toBeVisible();
      await page.screenshot({ animations: "disabled", path: testInfo.outputPath(`workflow-builder-${width}-${theme}-${mode}.png`) });
    }

    // Back to Routines; the draft stays on this device and reopens.
    await page.locator(".wfb-studio__bar").getByRole("button", { name: "Routines", exact: true }).click();
    await expect(builder).toHaveCount(0);
    await (await openNewMenu(page)).getByRole("menuitem", { name: "Build a workflow with a familiar" }).click();
    if (width < 760) await page.getByRole("tab", { name: "Workflow" }).click();
    await expect(page.getByRole("region", { name: "Workflow builder" }).getByRole("textbox", { name: "Workflow name" })).toHaveValue("Weekly digest v2");
  });
}

test("reopening a workflow restores its Chat session and unsent draft", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 860 });
  await openRoutines(page, { enabled: true });
  const flowId = "wf-chat-restore";
  const sessionId = "workflow-thread";
  const timestamp = "2026-12-01T00:00:00.000Z";
  const draft = persistBuilderDraft(initialBuilderState(emptyFlow(flowId, "Saved workflow", timestamp)), {
    familiarId: "nova", sessionId, now: timestamp,
  });
  await page.evaluate(({ flowId, sessionId, draft }) => {
    localStorage.setItem("cave:workflow-builder:last", flowId);
    localStorage.setItem(`cave:workflow-builder:draft:${flowId}`, JSON.stringify(draft));
    const scope = JSON.stringify(["session", "nova", sessionId]);
    localStorage.setItem(`cave:workflow-builder-composer:v1:${flowId}:nova:scoped:${scope}`, "Unsent workflow draft");
  }, { flowId, sessionId, draft });
  await page.route("**/api/sessions/list**", (route) => route.fulfill({
    json: { ok: true, sessions: [{
      id: sessionId, familiarId: "nova", project_root: "/tmp/workflow-builder-workspace",
      title: "Workflow design conversation", status: "completed", hasLocalConversation: true,
      created_at: timestamp, updated_at: timestamp,
    }] },
  }));
  await page.route("**/api/chat/conversation**", (route) => route.fulfill({
    json: { ok: true, conversation: {
      sessionId, familiarId: "nova", activeLeafId: "workflow-turn",
      turns: [{ id: "workflow-turn", role: "assistant", text: "Workflow context restored.", createdAt: timestamp }],
    } },
  }));
  const openBuilder = async () => {
    await (await openNewMenu(page)).getByRole("menuitem", { name: "Build a workflow with a familiar" }).click();
  };
  await openBuilder();
  const chat = page.locator(".wfb-studio__chat");
  await expect(chat.getByText("Workflow context restored.", { exact: true })).toBeVisible();
  await expect(chat.getByRole("textbox", { name: "Message", exact: true })).toHaveValue("Unsent workflow draft");
  await page.locator(".wfb-studio__bar").getByRole("button", { name: "Routines", exact: true }).click();
  await openBuilder();
  await expect(chat.getByRole("textbox", { name: "Message", exact: true })).toHaveValue("Unsent workflow draft");
});

const branchCases = [
  { type: "logic.if", initial: "true", other: "false" },
  { type: "logic.switch", initial: "0", other: "2" },
];
for (const { width, branch } of [1440, 390].flatMap((width) => branchCases.map((branch) => ({ width, branch })))) {
  test(`edit workflow branches and chain order for ${branch.type} with the keyboard at ${width}px`, async ({ page }) => {
    const { applyFlowOps, parseFlowOpsPayload } = await import("../src/lib/flow/flow-ops");
    await page.setViewportSize({ width, height: 860 });
    await openRoutines(page, { enabled: true });
    const flowId = "wf-edit-branches";
    const time = "2026-12-01T00:00:00.000Z";
    const ops = parseFlowOpsPayload(JSON.stringify({ flow_id: flowId, ops: [
      { op: "set_trigger", type: "trigger.manual" },
      { op: "add_node", type: branch.type, name: "Check", after: "manual" },
      { op: "add_node", type: "http", name: "Fetch", after: "Check", port: branch.initial },
      { op: "add_node", type: "familiar", name: "Draft", after: "Fetch" },
    ] }));
    if (!ops.ok) throw new Error(ops.error);
    const doc = applyFlowOps(emptyFlow(flowId, "Editing", time), ops.payload).doc;
    const record = persistBuilderDraft(initialBuilderState(doc), { familiarId: "nova", sessionId: null, now: time });
    await page.evaluate(({ id, record }) => {
      localStorage.setItem("cave:workflow-builder:last", id);
      localStorage.setItem(`cave:workflow-builder:draft:${id}`, JSON.stringify(record));
    }, { id: flowId, record });
    // The adjacent chat may resolve its session list after a person has
    // already entered the canvas. Exercise that order without a timer.
    const chatReady = Promise.withResolvers<void>();
    if (width >= 760) {
      await page.route("**/api/sessions/list**", async (route) => {
        await chatReady.promise;
        await route.fulfill({ json: { ok: true, sessions: [] } });
      });
    }
    await (await openNewMenu(page)).getByRole("menuitem", { name: "Build a workflow with a familiar" }).click();
    if (width < 760) await page.getByRole("tab", { name: "Workflow" }).click();
    const builder = page.getByRole("region", { name: "Workflow builder" });
    const card = (name: string) => builder.locator(".wfb-step").filter({ has: page.getByText(name, { exact: true }) });
    const announced = await page.evaluateHandle(() => {
      const messages: string[] = [];
      const observer = new MutationObserver((records) => {
        for (const record of records) {
          const target = record.target instanceof Element ? record.target : record.target.parentElement;
          const message = target?.closest('[aria-live="polite"]')?.textContent;
          if (message) messages.push(message);
        }
      });
      observer.observe(document.body, { subtree: true, childList: true, characterData: true });
      return messages;
    });
    await card("Draft").focus();
    chatReady.resolve();
    if (width >= 760) {
      await expect(page.locator(".wfb-studio__chat").getByRole("textbox", { name: "Message", exact: true })).toBeVisible();
      await expect(card("Draft")).toBeFocused();
    }
    await page.keyboard.press("Enter");
    await page.getByRole("button", { name: "Move earlier" }).press("Enter");
    await expect(card("Draft")).toHaveAttribute("aria-label", /after Check/);
    await page.keyboard.press("Control+z");
    await expect(card("Draft")).toHaveAttribute("aria-label", /after Fetch/);
    await page.keyboard.press("Control+Shift+z");
    await expect(card("Draft")).toHaveAttribute("aria-label", /after Check/);
    await page.getByRole("button", { name: "Close step settings" }).press("Enter");
    await card("Check").press("Enter");
    await page.getByRole("button", { name: `Connect ${branch.other} to` }).press("Enter");
    await page.getByRole("menuitemradio", { name: "Fetch" }).press("Enter");
    const disconnect = page.getByRole("button", { name: "Disconnect Fetch" });
    await expect(disconnect).toBeVisible();
    await page.keyboard.press("Control+z");
    await expect(disconnect).toHaveCount(0);
    await page.keyboard.press("Control+Shift+z");
    await expect(disconnect).toBeVisible();
    await disconnect.press("Enter");
    await expect(disconnect).toHaveCount(0);
    await expect(page.getByRole("group", { name: `${branch.other} output` })).toBeFocused();
    await page.keyboard.press("Control+z");
    await expect(disconnect).toBeVisible();
    await page.keyboard.press("Control+Shift+z");
    await expect(disconnect).toHaveCount(0);
    await page.getByRole("button", { name: "Close step settings" }).press("Enter");

    expect(await announced.jsonValue()).toEqual(expect.arrayContaining([
      "Moved Draft earlier", `Connected ${branch.other} to Fetch`, `Disconnected ${branch.other} from Fetch`,
      "Undid the last change.", "Redid the last change.",
    ]));

    const zoomOut = page.getByRole("button", { name: "Zoom out" });
    while (await zoomOut.isEnabled()) await zoomOut.click();
    const zoomIn = page.getByRole("button", { name: "Zoom in" });
    for (let level = 0; level < 6; level++) {
      const distance = await builder.evaluate((root) => {
        const cards = [...root.querySelectorAll(".wfb-step")].map((el) => el.getBoundingClientRect());
        const deviations = [...root.querySelectorAll<SVGPathElement>(".wfb-canvas__wire")].flatMap((path) => {
          const transform = path.getScreenCTM()!;
          return [0, path.getTotalLength()].map((length, end) => {
            const point = path.getPointAtLength(length).matrixTransform(transform);
            return Math.min(...cards.map((card) => Math.hypot(card.x + card.width / 2 - point.x, (end ? card.top : card.bottom) - point.y)));
          });
        });
        return deviations.length === 6 ? Math.max(...deviations) : Infinity;
      });
      expect(distance, `connector endpoints at zoom level ${level}`).toBeLessThan(3);
      if (level < 5) await zoomIn.click();
    }
  });
}
