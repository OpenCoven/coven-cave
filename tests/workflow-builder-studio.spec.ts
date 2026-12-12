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
