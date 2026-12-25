import { expect, test, type Page } from "@playwright/test";
import { emptyFlow } from "../src/lib/flow/flow-doc";
import { initialBuilderState, persistBuilderDraft } from "../src/lib/flow/flow-builder-state";
import { createDefaultPreferences } from "../src/lib/preferences-schema";
import { installCompletedFirstUse } from "./fixtures/first-use";

// Workflow builder studio (#6821): opt-in, opened from Routines' New menu.
// Daemon-less: every API the studio touches is mocked, and Test reports the
// unavailable daemon instead of pretending to run.

async function openRoutines(page: Page, { enabled, useFlowApi = false }: { enabled: boolean; useFlowApi?: boolean }) {
  await page.context().addCookies([{ name: "cave_onboarding_dismissed", value: "1", domain: "127.0.0.1", path: "/" }]);
  await installCompletedFirstUse(page, {
    project: { id: "workspace", name: "Workspace", root: "/tmp/workflow-builder-workspace" },
    familiarIds: ["nova"], actingFamiliarId: "nova", seedWorkspaceScope: true,
  });
  await page.addInitScript(() => {
    localStorage.setItem("cave:onboarding:dismissed", "1");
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
    if (useFlowApi) return route.continue();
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

// The production server shares the same disposable flows directory across workers.
// Run the real persistence cases in order so the empty-list assertions are isolated.
test.describe("Routines persistence", () => {
  test.describe.configure({ mode: "default" });
  for (const width of [1440, 390]) {
    test(`saved workflows reopen after reload and in another window at ${width}px`, async ({ page, context }) => {
      await page.setViewportSize({ width, height: 860 });
      const id = `wf-reopen-${width}`;
      const flow = emptyFlow(id, `Morning digest ${width}`, new Date().toISOString());
      await openRoutines(page, { enabled: true, useFlowApi: true });
      const save = await page.evaluate(async (doc) => {
        const response = await fetch("/api/flows", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ flow: doc }) });
        return response.ok;
      }, flow);
      expect(save).toBe(true);
      await page.reload();
      await page.goto("/?mode=inbox", { waitUntil: "domcontentloaded" });
      const open = async (tab: Page) => {
        await tab.getByRole("region", { name: "Saved workflows" }).getByRole("button", { name: flow.name, exact: true }).click();
        return tab.getByRole("textbox", { name: "Workflow name" });
      };
      const name = await open(page);
      await expect(name).toHaveValue(flow.name);
      await name.fill("Unsaved local name");
      await name.press("Enter");
      await page.locator(".wfb-studio__bar").getByRole("button", { name: "Routines" }).click();
      const second = await context.newPage();
      await second.setViewportSize({ width, height: 860 });
      await openRoutines(second, { enabled: true, useFlowApi: true });
      await expect(await open(second)).toHaveValue("Unsaved local name");
      await expect(second.getByRole("status").filter({ hasText: "Showing your local workflow edits" })).toBeVisible();
      await second.close();
      const remove = page.getByRole("button", { name: `Delete ${flow.name}` });
      await remove.press("Enter");
      await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();
      await expect(remove).toBeVisible();
      await expect(remove).toBeFocused();
      await remove.press("Enter");
      await page.keyboard.press("Escape");
      await expect(remove).toBeFocused();
      await remove.press("Enter");
      await page.getByRole("dialog").getByRole("button", { name: "Delete" }).click();
      await expect(remove).toHaveCount(0);
      await expect(page.getByRole("heading", { name: "Saved workflows" })).toBeFocused();
      await page.reload();
      await page.goto("/?mode=inbox", { waitUntil: "domcontentloaded" });
      await expect(page.getByRole("region", { name: "Saved workflows" })).toContainText("No saved workflows");
    });
  }

  test("a delayed save preserves newer changes through reload and retry", async ({ page }) => {
    await page.setViewportSize({ width: 1000, height: 800 });
    await openRoutines(page, { enabled: true, useFlowApi: true });
    await (await openNewMenu(page)).getByRole("menuitem", { name: "Build a workflow with a familiar" }).press("Enter");
    const tab = page.getByRole("tab", { name: "Workflow", exact: true });
    if (await tab.isVisible()) await tab.press("Enter");
    const name = page.getByRole("textbox", { name: "Workflow name" });
    await name.fill("Submitted");
    await name.press("Enter");
    const release = Promise.withResolvers<void>();
    const submitted = Promise.withResolvers<string>();
    await page.route(/\/api\/flows$/, async route => {
      if (route.request().method() !== "POST") return route.fallback();
      const response = await route.fetch();
      submitted.resolve((await response.json()).flow.id);
      await release.promise;
      await route.fulfill({ response });
    }, { times: 1 });
    const save = page.getByRole("button", { name: "Save", exact: true });
    await save.press("Enter");
    const id = await submitted.promise;
    await name.fill("Edited during save");
    await name.press("Enter");
    release.resolve();
    await expect(save).toBeEnabled();
    await expect(name).toHaveValue("Edited during save");
    const read = () => page.evaluate(async id => (await (await fetch("/api/flows?id=" + id)).json()).flow, id);
    expect((await read()).name).toBe("Submitted");
    await name.fill("Last edit before reload");
    await name.press("Enter");
    await page.reload();
    await page.goto("/?mode=inbox");
    await page.getByRole("button", { name: "Submitted", exact: true }).press("Enter");
    await expect(name).toHaveValue("Last edit before reload");
    await page.route(/\/api\/flows$/, async route => {
      await route.fetch();
      await route.abort("failed");
    }, { times: 1 });
    await save.press("Enter");
    const retry = page.getByRole("button", { name: "Try again", exact: true });
    await expect(retry).toBeVisible();
    const written = await read();
    expect(written.name).toBe("Last edit before reload");
    await retry.press("Enter");
    await expect(page.getByRole("button", { name: "Saved", exact: true })).toBeDisabled();
    expect(await read()).toEqual(written);
  });

  test("two open windows preserve the other draft and can keep a separate copy", async ({ page, context }) => {
    await openRoutines(page, { enabled: true, useFlowApi: true });
    const flow = emptyFlow("wf-window-conflict", "Shared draft", new Date().toISOString());
    await page.evaluate(async flow => {
      const result = await fetch("/api/flows", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ flow }) });
      if (!result.ok) throw Error("Fixture save failed");
    }, flow);
    await page.reload();
    const second = await context.newPage();
    await openRoutines(second, { enabled: true, useFlowApi: true });
    for (const window of [page, second]) {
      await window.getByRole("button", { name: flow.name, exact: true }).press("Enter");
      await expect(window.getByRole("textbox", { name: "Workflow name" })).toHaveValue(flow.name);
    }
    const rename = async (window: Page, value: string) => {
      const name = window.getByRole("textbox", { name: "Workflow name" });
      await name.fill(value);
      await name.press("Enter");
    };
    await rename(page, "First window");
    await page.getByRole("button", { name: "Save", exact: true }).press("Enter");
    await expect(page.getByRole("button", { name: "Saved", exact: true })).toBeDisabled();
    await rename(second, "Second window");
    await second.getByRole("button", { name: "Keep a copy" }).press("Enter");
    await expect(second.getByRole("textbox", { name: "Workflow name" })).toHaveValue("Second window (copy)");
    await second.getByRole("button", { name: "Save", exact: true }).press("Enter");
    await expect(second.getByRole("button", { name: "Saved", exact: true })).toBeDisabled();
    const flows = await page.evaluate(async () => (await (await fetch("/api/flows")).json()).flows);
    expect(flows).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: flow.id, name: "First window" }),
      expect.objectContaining({ id: expect.not.stringMatching(/^wf-window-conflict$/), name: "Second window (copy)" }),
    ]));
    await second.close();
  });
});

test("a long saved workflow name stays inside the phone list", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 860 });
  await openRoutines(page, { enabled: true });
  const flow = emptyFlow("wf-long", "Weekly " + "notes".repeat(21), new Date().toISOString());
  await page.route(/\/api\/flows$/, route => route.fulfill({ json: { ok: true, flows: [flow] } }));
  await page.goto("/?mode=inbox", { waitUntil: "domcontentloaded" });
  const list = page.getByRole("region", { name: "Saved workflows" });
  await expect(list.getByRole("button", { name: flow.name, exact: true })).toBeVisible();
  await expect(list.getByRole("button", { name: `Delete ${flow.name}` })).toBeInViewport();
  expect(await list.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
});

test("saved workflows expose loading, failure and retry states", async ({ page }) => {
  await openRoutines(page, { enabled: true });
  let release!: () => void;
  const pending = new Promise<void>((resolve) => { release = resolve; });
  await page.route(/\/api\/flows$/, async route => {
    await pending;
    await route.fulfill({ status: 503, json: { ok: false } });
  });
  await page.goto("/?mode=inbox", { waitUntil: "domcontentloaded" });
  const list = page.getByRole("region", { name: "Saved workflows" });
  await expect(list.getByRole("status", { name: "Loading saved workflows" })).toBeVisible();
  release();
  await expect(list.getByRole("alert")).toContainText("Couldn’t load saved workflows");
  await page.route(/\/api\/flows$/, route => route.fulfill({ json: { ok: true, flows: [] } }));
  await list.getByRole("button", { name: "Reload workflows" }).click();
  await expect(list.getByText("No saved workflows")).toBeVisible();
});

for (const missing of ["familiar", "thread"]) {
  test(`a deleted ${missing} opens a fresh chat without losing the graph`, async ({ page }) => {
    await openRoutines(page, { enabled: true });
    const now = new Date().toISOString();
    const doc = emptyFlow("wf-unavailable", "Recovery", now);
    const record = persistBuilderDraft(initialBuilderState(doc, doc), {
      familiarId: missing === "familiar" ? "gone" : "nova", sessionId: "deleted-chat", now,
    });
    await page.evaluate(record => {
      localStorage.setItem("cave:workflow-builder:last", record.doc.id);
      localStorage.setItem(`cave:workflow-builder:draft:${record.doc.id}`, JSON.stringify(record));
    }, record);
    await (await openNewMenu(page)).getByRole("menuitem", { name: "Build a workflow with a familiar" }).press("Enter");
    await expect(page.getByRole("textbox", { name: "Workflow name" })).toHaveValue(doc.name);
    await expect(page.locator(".wfb-studio__chat").getByRole("textbox", { name: "Message", exact: true })).toHaveValue("");
    await expect.poll(() => page.evaluate(() => {
      const draft = localStorage.getItem("cave:workflow-builder:draft:wf-unavailable");
      return draft && JSON.parse(draft);
    })).toMatchObject({ familiarId: "nova", sessionId: null, doc });
  });
}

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

for (const width of [1440, 980, 390]) {
  test(`parallel branches remain readable and reachable at ${width}px`, async ({ page }) => {
    const { applyFlowOps, parseFlowOpsPayload } = await import("../src/lib/flow/flow-ops");
    const { connect } = await import("../src/lib/flow/flow-doc");
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.setViewportSize({ width, height: 860 });
    await openRoutines(page, { enabled: true });
    const id = "wf-parallel";
    const now = new Date().toISOString();
    const ops = parseFlowOpsPayload(JSON.stringify({ flow_id: id, ops: [
      { op: "set_trigger", type: "trigger.manual" },
      { op: "add_node", type: "logic.if", name: "Check", after: "manual" },
      { op: "add_node", type: "http", name: "Fetch", after: "Check", port: "true" },
      { op: "add_node", type: "http", name: "Side", after: "Check", port: "false" },
    ] }));
    if (!ops.ok) throw new Error(ops.error);
    const base = applyFlowOps(emptyFlow(id, "Parallel", now), ops.payload).doc;
    const doc = connect(base, base.nodes[1].id, "false", base.nodes[2].id, "in");
    const record = persistBuilderDraft(initialBuilderState(doc), { familiarId: "nova", sessionId: null, now });
    await page.evaluate(record => {
      localStorage.setItem("cave:workflow-builder:last", record.doc.id);
      localStorage.setItem(`cave:workflow-builder:draft:${record.doc.id}`, JSON.stringify(record));
    }, record);
    await (await openNewMenu(page)).getByRole("menuitem", { name: "Build a workflow with a familiar" }).press("Enter");
    await expect(page.locator(".wfb-studio")).toBeVisible();
    if (width === 390) await page.getByRole("tab", { name: "Workflow", exact: true }).press("Enter");
    const canvas = page.locator(".wfb-canvas");
    await expect(canvas.locator(".wfb-canvas__branch")).toHaveCount(3);
    const zoomOut = page.getByRole("button", { name: "Zoom out" });
    while (await zoomOut.isEnabled()) await zoomOut.press("Enter");
    for (let level = 0; level < 6; level++) {
      const geometry = await canvas.evaluate(el => {
        const boxes = Array.from(el.querySelectorAll(".wfb-canvas__branch"), node => node.getBoundingClientRect());
        const cards = Array.from(el.querySelectorAll(".wfb-step"), node => node.getBoundingClientRect());
        return {
          overlap: boxes.some((a, i) => boxes.some((b, j) => j > i && a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom)),
          left: Math.min(...cards.map(card => card.left)) - el.getBoundingClientRect().left + el.scrollLeft,
        };
      });
      expect(geometry.overlap).toBe(false);
      expect(geometry.left).toBeGreaterThanOrEqual(0);
      if (level < 5) await page.getByRole("button", { name: "Zoom in" }).press("Enter");
    }
    const side = canvas.locator(".wfb-step").filter({ has: page.getByText("Side", { exact: true }) });
    await side.press("Enter");
    await page.getByRole("button", { name: "Close step settings" }).press("Escape");
    await expect(side).toBeFocused();
    await side.press("Enter");
    await page.getByRole("button", { name: "Remove step", exact: true }).press("Enter");
    await expect(canvas.locator(".wfb-step:focus")).toHaveCount(1);
    await page.keyboard.press("Control+z");
    await expect(side).toBeVisible();
  });
}

for (const width of [1440, 980, 390]) {
  test(`review is cancellable and only confirms the reviewed revision at ${width}px`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 860 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await openRoutines(page, { enabled: true });
    const flow = emptyFlow("wf-review", "Weekly " + "notes".repeat(21), new Date().toISOString());
    await page.route(/\/api\/flows(\?.*)?$/, route => route.fulfill({ json: { ok: true, flows: [flow], flow } }));
    const proposal = { name: flow.name, familiarId: "nova", runtime: "codex", cwd: "/tmp/weekly", prompt: "Draft local notes.", timezone: "America/Chicago", rrule: "FREQ=WEEKLY;BYDAY=MO;BYHOUR=9" };
    const commands: string[] = [];
    let offline = false;
    let failed = false;
    let revised = false;
    let status = "absent";
    await page.route("**/api/flows/automation", route => {
      const { command, token, id } = route.request().postDataJSON();
      expect(id).toBe(flow.id);
      if (offline) return route.fulfill({ status: 503, json: { error: "Offline" } });
      if (command !== "review") {
        expect(token).toBe("review-" + commands.length);
        commands.push(command);
        status = command === "pause" ? "paused" : command === "disable" ? "disabled" : "active";
      }
      return route.fulfill({ json: {
        id: "workflow-review", updatedAt: flow.updatedAt, revision: commands.length, token: "review-" + commands.length,
        status, current: status !== "absent" && !revised, proposal,
        previous: commands.length ? { ...proposal, prompt: revised ? "Keep the earlier note." : proposal.prompt } : undefined,
        health: { consecutiveFailures: failed ? 1 : 0, nextDueAt: null }, last: failed ? { status: "failed", at: flow.updatedAt } : null,
      } });
    });
    await page.goto("/?mode=inbox", { waitUntil: "domcontentloaded" });
    await page.getByRole("region", { name: "Saved workflows" }).getByRole("button", { name: flow.name, exact: true }).click();
    const more = page.getByRole("button", { name: "More workflow actions" });
    const open = async () => {
      await more.click();
      await page.getByRole("menuitem", { name: "Review activation" }).click();
    };
    const dialog = page.getByRole("dialog");
    const button = (name: string) => dialog.getByRole("button", { name, exact: true });
    const capture = async (name: string) => {
      expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().right <= innerWidth)).toBe(true);
      await page.screenshot({ path: testInfo.outputPath(name + ".png") });
    };
    await open();
    await expect(button("Approve and activate")).toBeVisible();
    await capture("review");
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    expect(commands).toEqual([]);
    await open();
    await button("Approve and activate").press("Enter");
    await expect(button("Pause automation")).toBeVisible();
    await capture("active");
    revised = true;
    await button("Refresh status").click();
    const prompt = button("Current automation prompt");
    await expect(prompt).toHaveAttribute("aria-expanded", "false");
    await prompt.press("Enter");
    await expect(prompt).toHaveAttribute("aria-expanded", "true");
    await expect(dialog.getByText("Keep the earlier note.")).toBeVisible();
    await capture("revised");
    await prompt.press("Space");
    await expect(dialog.getByText("Keep the earlier note.")).toBeHidden();
    revised = false;
    failed = true;
    await button("Refresh status").click();
    await expect(dialog.getByRole("alert")).toContainText("consecutive failures");
    await capture("failed");
    await button("Pause automation").click();
    await expect(button("Resume automation")).toBeVisible();
    await capture("paused");
    offline = true;
    await button("Refresh status").click();
    await expect(dialog.getByRole("alert")).toContainText("connection");
    await expect(button("Resume automation")).toHaveCount(0);
    await capture("offline");
    offline = failed = false;
    await button("Refresh status").click();
    await button("Resume automation").click();
    await expect(button("Pause automation")).toBeVisible();
    await capture("recovery");
    await button("Deactivate automation").click();
    await button("Confirm deactivation").click();
    await expect(dialog.getByRole("status")).toContainText("Deactivated");
    await expect(button("Resume automation")).toHaveCount(0);
    expect(commands).toEqual(["activate", "pause", "activate", "disable"]);
  });
}
