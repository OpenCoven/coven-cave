import { expect, test } from "@playwright/test";

test.use({ serviceWorkers: "block" });

test.beforeEach(async ({ page }) => {
  const blocker = {
    id: "fixture-access", title: "Review workspace access", category: "permission", impact: "blocking",
    detail: "The source thread recorded a workspace access issue.", suggestedResolution: "Review access",
  };
  const report = {
    id: "fixture-report", familiarId: "cody", sessionId: "fixture-source", threadTitle: "Workspace access review",
    reportedAt: new Date().toISOString(), overallConfidence: 85, contextPressure: "adequate",
    toolReliability: { score: 90, failedTools: [], unreliableTools: [] },
    memoryRecallScore: 80, fileLocatabilityScore: 80, skillsUsed: [], skillsNeedingAccess: [],
    skillsNeedingClarity: [], capabilitiesVital: [], capabilitiesLacking: [], persistentBlockers: [blocker],
  };
  const responses: Record<string, unknown> = {
    "/api/familiars": { ok: true, familiars: [{ id: "cody", display_name: "Cody", role: "General", status: "active" }] },
    "/api/familiars/cody/self-reports": { ok: true, reports: [report], total: 1 },
    "/api/familiars/cody/contract": { ok: true, report: { specVersion: "0.1.0", pass: false, properties: [], warnings: [],
      violations: [{ file: "SOUL.md", field: "purpose", message: "Supply a purpose for this familiar." }] } },
    "/api/sessions/fixture-source/events": { ok: true, events: [] },
  };
  await page.route("**/api/**", (route) => route.fulfill({ json: responses[new URL(route.request().url()).pathname] ?? { ok: false } }));
  await page.goto("/dashboard/familiars/cody/analytics");
  await page.getByRole("tab", { name: /^Requests/ }).click();
});

test("recovery strip has one review action and traces the originating session", async ({ page }) => {
  const strip = page.getByRole("region", { name: "Self-heal requests" });
  const traced = strip.getByRole("listitem", { name: "Review workspace access" });
  const review = traced.getByRole("button", { name: /^Review access/ });
  const trace = traced.getByRole("button", { name: "Trace Review workspace access" });
  await expect(traced.getByRole("button")).toHaveCount(2);
  await review.focus();
  await page.keyboard.press("Tab");
  await expect(trace).toBeFocused();
  const fetched = page.waitForRequest((request) => new URL(request.url()).pathname === "/api/sessions/fixture-source/events");
  await page.keyboard.press("Enter");
  await fetched;
  await expect(page.getByRole("dialog").getByText("Workspace access review", { exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(trace).toBeFocused();
  const contract = strip.getByRole("listitem", { name: "SOUL.md contract violation" });
  await expect(contract.getByRole("button")).toHaveCount(1);
  await contract.getByText("SOUL.md contract violation", { exact: true }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText("Supply a purpose for this familiar.", { exact: true })).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Trace thread" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(contract.getByRole("button")).toBeFocused();
});

test("recovery board distinguishes requests with sources and preserves their next action", async ({ page }, testInfo) => {
  const opener = page.getByRole("region", { name: "Self-heal requests" }).getByRole("button", { name: "Board" });
  await opener.click();
  const board = page.getByRole("dialog");
  const contract = board.getByRole("article", { name: "SOUL.md contract violation" });
  const traced = board.getByRole("article", { name: "Review workspace access" });
  await expect(contract.getByRole("button")).toHaveCount(1);
  await expect(contract.getByText("No source thread")).toBeVisible();
  await expect(traced.getByRole("button")).toHaveCount(2);
  await expect(traced.getByRole("button", { name: "Trace Review workspace access" })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("recovery-board.png"), animations: "disabled" });
  await traced.getByRole("button", { name: /^Review access/ }).click();
  await expect(page.getByRole("dialog").getByText("The source thread recorded a workspace access issue.", { exact: true })).toBeVisible();
  await expect(page.getByRole("dialog").getByRole("button", { name: "Trace thread" })).toBeVisible();
});

test("dragging on a request leaves it closed and the next click still opens it", async ({ page }) => {
  const card = page.getByRole("listitem", { name: "Review workspace access" });
  const title = card.getByText("Review workspace access", { exact: true });
  await title.scrollIntoViewIfNeeded();
  const bounds = await title.boundingBox();
  if (!bounds) throw new Error("Request title has no rendered bounds");
  const x = bounds.x + 4;
  const y = bounds.y + bounds.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 9, y, { steps: 4 });
  await page.mouse.up();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await title.click();
  await expect(page.getByRole("dialog").getByText("The source thread recorded a workspace access issue.", { exact: true })).toBeVisible();
});

for (const action of ["self-heal", "contract repair"]) {
  test(`Analytics ${action} stages a main Chat handoff in the same tab`, async ({ page, context }) => {
    await page.route(/\/$/, (route) => route.fulfill({
      contentType: "text/html",
      body: "<!doctype html><title>Workspace handoff fixture</title>",
    }));
    if (action === "self-heal") {
      const request = page.getByRole("listitem", { name: "Review workspace access" });
      await request.getByRole("button", { name: /^Review access/ }).click();
      await page.getByRole("dialog").getByRole("button", { name: "Open a thread", exact: true }).click();
    } else {
      await page.getByRole("button", { name: "Review and resolve", exact: true }).first().click();
    }
    await page.waitForURL("**/");
    expect(context.pages()).toHaveLength(1);
    const pending = await page.evaluate(() => JSON.parse(sessionStorage.getItem("cave:pending-agents-new-chat")!));
    expect(pending).toMatchObject({ familiarId: "cody", origin: "chat" });
    expect(pending.initialPrompt).toContain("Analytics source: /dashboard/familiars/cody/analytics");
    if (action === "self-heal") expect(pending.sourceSessionId).toBe("fixture-source");
    else expect(pending.initialPrompt).toContain("SOUL.md");
  });
}
