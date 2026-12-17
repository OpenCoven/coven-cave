import { expect, test, type Page } from "@playwright/test";
import { installCompletedFirstUse } from "./fixtures/first-use";

const FAMILIARS = [
  { id: "cody", display_name: "Cody", role: "Implementer", status: "active", icon: "ph:code" },
  { id: "nova", display_name: "Nova", role: "Orchestrator", status: "active", icon: "ph:sparkle-fill" },
];

const sessions = [
  {
    id: "cody-old",
    project_root: "/repo",
    harness: "copilot",
    title: "Older Cody chat",
    status: "completed",
    exit_code: 0,
    archived_at: null,
    created_at: "2026-08-01T10:00:00.000Z",
    updated_at: "2026-08-07T10:00:00.000Z",
    attention: { state: "none", since: null, reason: null },
    familiarId: "cody",
    hasLocalConversation: true,
  },
  {
    id: "cody-new",
    project_root: "/repo",
    harness: "copilot",
    title: "Newest Cody chat",
    status: "completed",
    exit_code: 0,
    archived_at: null,
    created_at: "2026-08-02T10:00:00.000Z",
    updated_at: "2026-08-08T10:00:00.000Z",
    attention: { state: "none", since: null, reason: null },
    familiarId: "cody",
    hasLocalConversation: true,
  },
  {
    id: "nova-newest",
    project_root: "/repo",
    harness: "copilot",
    title: "Nova must not be selected",
    status: "completed",
    exit_code: 0,
    archived_at: null,
    created_at: "2026-08-03T10:00:00.000Z",
    updated_at: "2026-08-09T10:00:00.000Z",
    attention: { state: "none", since: null, reason: null },
    familiarId: "nova",
    hasLocalConversation: true,
  },
];

async function isolateRuntime(page: Page, sharedRoutes = false) {
  const routes = sharedRoutes ? page.context() : page;
  // Next dev uses its HMR socket for hydration debug data. Block only app sockets.
  await page.context().routeWebSocket((url) => url.pathname !== "/_next/hmr", (socket) => socket.close());
  await page.context().addCookies([
    { name: "cave_onboarding_dismissed", value: "1", domain: "127.0.0.1", path: "/" },
  ]);
  await routes.route("**/api/**", (route) => route.fulfill({
    status: route.request().method() === "GET" ? 200 : 403,
    json: { ok: route.request().method() === "GET" },
  }));
  await routes.route("**/api/daemon/connection", (route) => route.fulfill({
    json: { ok: true, running: true, connected: true, target: { mode: "local" } },
  }));
}

async function bootFixThread(page: Page, options: { selectedProjectId?: string | null; denyNovaAlpha?: boolean; sharedRoutes?: boolean } = {}) {
  const routes = options.sharedRoutes ? page.context() : page;
  await isolateRuntime(page, options.sharedRoutes);
  await installCompletedFirstUse(page, {
    project: { id: "fix-project", name: "Fix project", root: "/repo" },
    familiarIds: ["cody"], actingFamiliarId: "cody", permissionMode: "full",
  });
  const selectedProjectId = options.selectedProjectId === undefined ? "fix-project" : options.selectedProjectId;
  const sends: Array<Record<string, unknown>> = [];
  const projectAuthorityReads: Array<string | null> = [];
  let sessionListReads = 0;
  const report = {
    id: "fix-thread-report",
    familiarId: "cody",
    sessionId: "cody-new",
    threadTitle: "Newest Cody chat",
    reportedAt: "2026-09-09T00:00:00.000Z",
    overallConfidence: 90,
    overallConfidenceReason: "One tool needs repair.",
    toolReliability: { score: 90, failedTools: [], unreliableTools: [] },
    contextPressure: "adequate",
    skillsUsed: [],
    skillsNeedingClarity: [],
    skillsNeedingAccess: [],
    capabilitiesLacking: [],
    capabilitiesVital: [],
    memoryRecallScore: 90,
    fileLocatabilityScore: 90,
    persistentBlockers: [{
      id: "lookup",
      title: "Broken lookup",
      category: "tooling",
      impact: "blocking",
      detail: "The lookup tool cannot find project files.",
    }],
  };
  let sweepReceipt: string | null = null;
  await routes.route("**/api/chat/signal-sweeps**", (route) => {
    if (route.request().method() === "GET") return route.fulfill({ json: { ok: true, available: true } });
    const body = route.request().postDataJSON();
    if (body.action === "prepare") {
      expect(body.familiarId).toBe("cody");
      expect(body.sourceReportId).toBe(report.id);
      expect(body.identities).toEqual(["blocker:lookup"]);
      if (sweepReceipt && body.expectedPrevious?.["blocker:lookup"] !== sweepReceipt) {
        return route.fulfill({ status: 409, json: { ok: false, error: "Review the existing fix before retrying.", receipts: { "blocker:lookup": sweepReceipt } } });
      }
      sweepReceipt = crypto.randomUUID();
      return route.fulfill({ json: { ok: true, requestId: sweepReceipt, accepted: ["blocker:lookup"], receipts: { "blocker:lookup": sweepReceipt } } });
    }
    if (body.action === "release" && body.requestId === sweepReceipt) sweepReceipt = null;
    return route.fulfill({ json: { ok: true } });
  });
  const fixtureSessionId = "fix-thread-new";
  const fixtureReply = "Fix response complete.";
  await page.addInitScript(({ selectedProjectId }) => {
    localStorage.setItem("cave:onboarding:dismissed", "1");
    localStorage.setItem("cave:active-familiar", "cody");
    localStorage.setItem("cave:workspace:project-scope:v1", JSON.stringify(selectedProjectId));
    localStorage.setItem("cave:workspace:familiar-scope-by-project:v1", JSON.stringify({ "fix-project": ["cody"], "__all-projects__": ["cody"] }));
  }, { selectedProjectId });
  await routes.route("**/api/familiars**", (route) =>
    route.fulfill({ json: { ok: true, familiars: FAMILIARS } }));
  await routes.route("**/api/projects**", (route) => {
    const familiarId = new URL(route.request().url()).searchParams.get("familiarId");
    projectAuthorityReads.push(familiarId);
    const projects = [
      { id: "fix-project", name: "Fix project", root: "/repo", access: "write" },
      { id: "nova-work", name: "Nova", root: "/nova", access: "write", workspaceFamiliarIds: ["nova"] },
      { id: "alpha", name: "Alpha", root: "/repo/alpha", access: "write" },
    ].filter((project) => !(options.denyNovaAlpha && familiarId === "nova" && project.id === "alpha"));
    return route.fulfill({ json: { ok: true, projects } });
  });
  await routes.route("**/api/sessions/list**", (route) => {
    sessionListReads += 1;
    const fixSessions = sends.length ? [{
      ...sessions[0],
      id: fixtureSessionId,
      title: "Fix thread",
      familiarId: sends[0].familiarId,
      project_root: sends[0].projectRoot ?? "",
      noProject: sends[0].noProject === true,
      updated_at: "2026-09-09T00:00:00.000Z",
    }] : [];
    return route.fulfill({ json: { ok: true, sessions: [...sessions, ...fixSessions] } });
  });
  await routes.route("**/api/chat/conversation**", (route) => {
    if (route.request().method() !== "GET") return route.fulfill({ json: { ok: true } });
    const isFix = route.request().url().includes(fixtureSessionId);
    return route.fulfill({
      json: {
        ok: true,
        conversation: {
          sessionId: isFix ? fixtureSessionId : "cody-new",
          familiarId: isFix ? sends[0]?.familiarId : "cody",
          activeLeafId: "assistant-fixture",
          turns: [
            { id: "user-fixture", parentId: null, role: "user", text: isFix ? sends[0]?.prompt : "Keep this main conversation.", createdAt: report.reportedAt },
            { id: "assistant-fixture", parentId: "user-fixture", role: "assistant", text: isFix ? fixtureReply : "Main conversation stays here.", createdAt: report.reportedAt },
          ],
        },
      },
    });
  });
  await routes.route("**/api/chat/model-state**", (route) =>
    route.fulfill({ json: { ok: true, state: { harness: "copilot", effectiveModel: "unknown", source: "runtime-default", applicationState: "saved", reason: "e2e" } } }));
  await routes.route("**/api/chat/generate/enhance", (route) =>
    route.fulfill({
      contentType: "text/event-stream",
      body: `data: ${JSON.stringify({ kind: "assistant_chunk", text: JSON.stringify(report) })}\n\ndata: {"kind":"done"}\n\n`,
    }));
  await routes.route("**/api/familiars/cody/self-report", (route) =>
    route.fulfill({ json: { ok: true, report } }));
  await routes.route("**/api/chat/send", (route) => {
    sends.push(route.request().postDataJSON());
    return route.fulfill({
      contentType: "text/event-stream",
      body: [
        { kind: "assistant_chunk", text: fixtureReply },
        { kind: "done", sessionId: fixtureSessionId },
      ].map((frame) => `data: ${JSON.stringify(frame)}\n\n`).join(""),
    });
  });
  await page.goto("/?mode=chat#chat-cody-new", { waitUntil: "domcontentloaded" });
  const main = page.getByTestId("chat-main");
  await expect(main.getByText("Main conversation stays here.", { exact: true })).toBeVisible({ timeout: 45_000 });
  await main.getByRole("textbox", { name: "Message", exact: true }).fill("Unsent main draft");
  return { sends, main, projectAuthorityReads, sessionListReads: () => sessionListReads, fixtureSessionId, fixtureReply };
}

test("upgraded Chat reclaims the rail and restores its unsent draft @canonical-chat-handoff", async ({ page }) => {
  await page.addInitScript(() => {
    const scope = JSON.stringify(["session", "cody", "cody-new"]);
    localStorage.setItem("cave:shell:right-chat-open", "1");
    localStorage.setItem("cave:shell:right-chat-width", "480");
    localStorage.setItem("cave:keyboard-shortcuts:panels", JSON.stringify({
      toggleRightPanel: { key: "b", primary: true, shift: true, alt: false },
    }));
    localStorage.setItem(`cave:right-chat-composer-draft:v1:cody:scoped:${scope}`, "Unsent rail draft");
  });
  const fixture = await bootFixThread(page);
  const message = fixture.main.getByRole("textbox", { name: "Message", exact: true });
  const restore = fixture.main.getByRole("button", { name: "Restore Chat panel draft" });
  await expect(restore).toHaveCount(0);
  await message.fill("");
  await expect(restore).toBeVisible();
  await expect.poll(() => page.evaluate(() => localStorage.getItem(
    `cave:chat-composer-draft:v1:scoped:${JSON.stringify(["session", "cody", "cody-new"])}`,
  ))).toBeNull();
  await restore.click();
  await expect(message).toHaveValue("Unsent rail draft");
  await page.keyboard.press("Control+Shift+B");
  await expect(page.getByRole("button", { name: /(?:Open|Close) Chat panel/ })).toHaveCount(0);
  await expect(page.locator("#right-chat, #shell-right-chat-drawer")).toHaveCount(0);
  await expect.poll(() => page.locator(".shell-detail-panel").evaluate((detail) => {
    const bounds = detail.getBoundingClientRect();
    const group = detail.parentElement!.getBoundingClientRect();
    return Math.abs(bounds.right - group.right);
  })).toBeLessThan(2);
  expect(fixture.sends).toHaveLength(0);
});

test("source-project handoff sends exactly once in main Chat @canonical-chat-handoff", async ({ page }) => {
  const fixture = await bootFixThread(page, { selectedProjectId: null });
  const accepted = await page.evaluate(() => !window.dispatchEvent(new CustomEvent("cave:agents-new-chat", {
    cancelable: true,
    detail: { familiarId: "cody", sourceSessionId: "cody-new", initialPrompt: "Repair the source.", origin: "chat" },
  })));
  expect(accepted).toBe(true);
  await expect(fixture.main.getByText(fixture.fixtureReply, { exact: true })).toBeVisible();
  expect(fixture.sends).toHaveLength(1);
  expect(fixture.sends[0]).toMatchObject({ familiarId: "cody", projectRoot: "/repo", prompt: "Repair the source." });
});

test("source-project denial stays unsent and can be retried in main Chat @canonical-chat-handoff", async ({ page }) => {
  const fixture = await bootFixThread(page, { selectedProjectId: null });
  let rejectSource = true;
  let sourceLookups = 0;
  await page.route("**/api/sessions/list**", (route) => {
    const sourceLookup = new URL(route.request().url()).searchParams.get("includeArchived") === "1";
    if (sourceLookup) sourceLookups += 1;
    if (rejectSource && sourceLookup) {
      return route.fulfill({ status: 503, json: { ok: false } });
    }
    return route.fallback();
  });
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("cave:agents-new-chat", {
    cancelable: true,
    detail: { familiarId: "cody", sourceSessionId: "cody-new", initialPrompt: "Retry this repair.", origin: "chat" },
  })));
  const retry = page.getByRole("region", { name: "Chat waiting to start" }).getByRole("button", { name: "Try again", exact: true });
  await expect(retry).toBeVisible();
  expect(fixture.sends).toHaveLength(0);
  await expect(fixture.main.getByRole("textbox", { name: "Message", exact: true })).toHaveValue("Unsent main draft");
  // A failed launch waits for Retry instead of relaunching itself, and Retry
  // launches once (#7055). Give a stray relaunch time to reach the network.
  await page.waitForTimeout(500);
  expect(sourceLookups).toBe(1);
  rejectSource = false;
  await retry.click();
  await expect(fixture.main.getByText(fixture.fixtureReply, { exact: true })).toBeVisible();
  await page.waitForTimeout(500);
  expect(sourceLookups).toBe(2);
  expect(fixture.sends).toHaveLength(1);
});

test("Open in new window restores the requested session and its detached draft", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop");
  const fixture = await bootFixThread(page, { sharedRoutes: true });
  await page.evaluate(() => {
    const scope = JSON.stringify(["session", "cody", "cody-new"]);
    localStorage.setItem(`cave:chat-window-composer-draft:v1:cody:scoped:${scope}`, "Unsent detached draft");
  });
  await fixture.main.getByRole("button", { name: "Session options", exact: true }).click();
  const [detached] = await Promise.all([
    page.waitForEvent("popup"),
    page.getByRole("menuitem", { name: "Open in new window", exact: true }).click(),
  ]);
  await expect(detached.getByText("Main conversation stays here.", { exact: true })).toBeVisible();
  await expect(detached.getByRole("textbox", { name: "Message", exact: true })).toHaveValue("Unsent detached draft");
  await expect(fixture.main.getByRole("textbox", { name: "Message", exact: true })).toHaveValue("Unsent main draft");
  expect(fixture.sends).toHaveLength(0);
  await detached.close();
});

test("primed main Chat requests keep their actor and enforce the target project grant", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop");
  const fixture = await bootFixThread(page, { selectedProjectId: "fix-project", denyNovaAlpha: true });
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("cave:agents-new-chat", {
    cancelable: true,
    detail: { familiarId: "nova", projectRoot: "/repo/alpha", initialPrompt: "Repair Alpha.", origin: "chat" },
  })));
  await expect(page.getByRole("region", { name: "Chat waiting to start" }).getByRole("button", { name: "Try again", exact: true })).toBeVisible();
  expect(fixture.projectAuthorityReads).toContain("nova");
  expect(fixture.sends).toHaveLength(0);
  await expect(fixture.main.getByRole("textbox", { name: "Message", exact: true })).toHaveValue("Unsent main draft");
  await page.route("**/api/projects**", async (route) => {
    if (new URL(route.request().url()).searchParams.get("familiarId") !== "nova") return route.fallback();
    return route.fulfill({ json: { ok: true, projects: [{ id: "alpha", name: "Alpha", root: "/repo/alpha", access: "write" }] } });
  });
  await page.getByRole("region", { name: "Chat waiting to start" }).getByRole("button", { name: "Try again", exact: true }).click();
  await expect.poll(() => fixture.sends.length).toBe(1);
  expect(fixture.sends[0]).toMatchObject({ familiarId: "nova", projectRoot: "/repo/alpha", prompt: "Repair Alpha." });
});

async function openBrokenLookupSignal(page: Page, main: Awaited<ReturnType<typeof bootFixThread>>["main"]) {
  await main.getByRole("button", { name: "Session options", exact: true }).click();
  await page.getByRole("menuitem", { name: "Reflect on this thread", exact: true }).click();
  const card = page.getByRole("article", { name: "Thread Signal" });
  await card.getByRole("button", { name: /Broken lookup/ }).click();
  return card;
}

test("Thread Signal Fix in Build runs in its own chat and leaves this one open (#7061)", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "Reflect opens from the desktop options menu.");
  const fixture = await bootFixThread(page);
  const card = await openBrokenLookupSignal(page, fixture.main);
  await card.getByRole("button", { name: "Fix in Build", exact: true }).click();
  await expect(card.getByText("The fix started in its own chat.", { exact: false })).toBeVisible();
  await expect(page.getByText("The fix finished", { exact: true })).toBeVisible();
  // One status row: the started message replaces the explanation.
  await expect(card.getByText("Fixes start in Build", { exact: false })).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath("background-fix-started.png"), animations: "disabled" });
  // Nothing on this page moved: same chat, same draft.
  expect(new URL(page.url()).hash).toBe("#chat-cody-new");
  await expect(fixture.main.getByText("Main conversation stays here.", { exact: true })).toBeVisible();
  await expect(fixture.main.getByRole("textbox", { name: "Message", exact: true })).toHaveValue("Unsent main draft");
  expect(fixture.sends).toHaveLength(1);
  expect(fixture.sends[0]).toMatchObject({ familiarId: "cody", projectRoot: "/repo", permissionMode: "full" });

  await card.getByRole("button", { name: "Open chat", exact: true }).click();
  await expect(fixture.main.getByText(fixture.fixtureReply, { exact: true })).toBeVisible();
  expect(new URL(page.url()).hash).toBe(`#chat-${fixture.fixtureSessionId}`);
  expect(fixture.sends).toHaveLength(1);
});

test("a refused background fix says why and can be tried again (#7061)", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "Reflect opens from the desktop options menu.");
  const fixture = await bootFixThread(page);
  let refuse = true;
  await page.route("**/api/chat/send", (route) => refuse
    ? route.fulfill({ status: 403, json: { ok: false, error: "Cody can't write to Fix project." } })
    : route.fallback());
  const card = await openBrokenLookupSignal(page, fixture.main);
  const fix = card.getByRole("button", { name: "Fix in Build", exact: true });
  await fix.click();
  await expect(card.getByRole("alert").getByText("Cody can't write to Fix project.")).toBeVisible();
  await expect(card.getByRole("button", { name: "Open chat", exact: true })).toHaveCount(0);
  await expect(fixture.main.getByRole("textbox", { name: "Message", exact: true })).toHaveValue("Unsent main draft");
  refuse = false;
  await fix.click();
  await expect(card.getByText("The fix started in its own chat.", { exact: false })).toBeVisible();
  await expect(card.getByText("Cody can't write to Fix project.")).toHaveCount(0);
  expect(fixture.sends).toHaveLength(1);
});

test("a superseded source lookup cannot send or surface a stale failure", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop");
  const fixture = await bootFixThread(page);
  const blocked = Promise.withResolvers<void>();
  const responded = Promise.withResolvers<void>();
  let resolving = false;
  await page.route("**/api/sessions/list**", async (route) => {
    if (new URL(route.request().url()).searchParams.get("includeArchived") !== "1") return route.fallback();
    resolving = true;
    await blocked.promise;
    await route.fulfill({ status: 503, json: { ok: false } });
    responded.resolve();
  });
  const open = (detail: { sourceSessionId?: string; projectRoot?: string; initialPrompt: string }) =>
    page.evaluate((request) => window.dispatchEvent(new CustomEvent("cave:agents-new-chat", {
      cancelable: true,
      detail: { familiarId: "cody", origin: "chat", ...request },
    })), detail);
  try {
    await open({ sourceSessionId: "cody-new", initialPrompt: "Superseded request." });
    await expect.poll(() => resolving).toBe(true);
    await open({ projectRoot: "/repo", initialPrompt: "Replacement request." });
    await expect(fixture.main.getByText(fixture.fixtureReply, { exact: true })).toBeVisible();
    blocked.resolve();
    await responded.promise;
    await expect(page.getByRole("region", { name: "Chat waiting to start" }).getByRole("button", { name: "Try again", exact: true })).toHaveCount(0);
    expect(fixture.sends.map((send) => send.prompt)).toEqual(["Replacement request."]);
  } finally {
    blocked.resolve();
  }
});
