import { expect, test, type Page } from "@playwright/test";
import { createOnboardingBootstrapState, ONBOARDING_BOOTSTRAP_BOUNDARIES } from "../src/lib/onboarding-bootstrap";
import { installCompletedFirstUse } from "./fixtures/first-use";

// #6927 items 4 and 6 (D2, D7): one run summary. Its line is the whole chat's
// calls and active time, its status is the last run's, and it cannot be
// dismissed. Two runs, so the two scopes differ.

test.use({ serviceWorkers: "block" });

const ISO = "2026-10-18T12:00:00.000Z";
const project = { id: "summary-project", name: "Summary project", root: "/tmp/summary-project", access: "write", createdAt: ISO, updatedAt: ISO };

type FixtureTool = { id: string; name: string; status: string; input: string; output: string; durationMs: number; textOffset: number };


async function openChat(page: Page, turns: object[], width = 1440) {
  await page.setViewportSize({ width, height: 1000 });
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
    if (path === "/api/onboarding/bootstrap") payload = { ...bootstrap, ok: true, complete: true, needsSetup: false, status: "complete", stages: bootstrap.stages.map((stage) => ({ ...stage, status: "complete" })), boundaries: ONBOARDING_BOOTSTRAP_BOUNDARIES };
    else if (path === "/api/onboarding/status") payload = { ok: true, complete: true, steps: {}, tools: [] };
    else if (path === "/api/familiars") payload = { ok: true, familiars: [{ id: "nova", display_name: "Nova", role: "Orchestrator", status: "active", harness: "hermes", icon: "ph:sparkle-fill" }] };
    else if (path === "/api/projects") payload = { ok: true, projects: [project] };
    else if (path === "/api/queue/project") payload = { ok: true, projectId: project.id, project };
    else if (path === "/api/daemon/connection") payload = { ok: true, running: true, connected: true, target: { mode: "local" } };
    else if (path === "/api/inbox") payload = { ok: true, items: [] };
    else if (path === "/api/board") payload = { ok: true, cards: [] };
    else if (path === "/api/memory") payload = { ok: true, entries: [] };
    else if (path === "/api/sessions/list") payload = { ok: true, sessions: [{ id: "summary-6927", title: "Notes chat", status: "completed", origin: "chat", project_root: project.root, harness: "hermes", familiarId: "nova", exit_code: 0, archived_at: null, created_at: ISO, updated_at: ISO }] };
    else if (path.startsWith("/api/chat/conversation/")) payload = { ok: true, context: { task: null, github: [] }, conversation: { familiarId: "nova", activeLeafId: "a2", createdAt: ISO, turns } };
    await route.fulfill({ json: payload });
  });
  await installCompletedFirstUse(page, { project, familiarIds: ["nova"], actingFamiliarId: "nova", permissionMode: "full", harness: "hermes" });
  await page.goto("/?mode=chat#chat-summary-6927", { waitUntil: "domcontentloaded" });
  const summary = page.getByTestId("chat-main").getByRole("button", { name: "Run summary", exact: true });
  await expect(summary).toBeVisible({ timeout: 45_000 });
  return summary;
}

const call = (id: string, name: string, durationMs: number, status = "ok"): FixtureTool => ({ id, name, status, input: "{}", output: "", durationMs, textOffset: 0 });
function runs(last: object) {
  return [
    { id: "r1", parentId: null, role: "user", text: "Read the notes", createdAt: ISO },
    { id: "a1", parentId: "r1", role: "assistant", text: "Read.", createdAt: ISO, lifecycle: "complete", durationMs: 60_000, tools: [call("a", "Read", 20_000), call("b", "Read", 10_000)] },
    { id: "r2", parentId: "a1", role: "user", text: "Write the notes", createdAt: ISO },
    { id: "a2", parentId: "r2", role: "assistant", text: "The notes are written.", createdAt: ISO, lifecycle: "complete", durationMs: 30_000, ...last },
  ];
}

test("the line is the chat's totals and the popover separates the last run from the chat", async ({ page }) => {
  const summary = await openChat(page, runs({ tools: [call("c", "Bash", 10_000)] }));
  // Two runs: 2 reads in 1m, then 1 shell call in 30s.
  await expect(summary).toHaveAccessibleDescription("3 calls · 1m 30s");
  await expect(page.locator(".cave-run-activity")).toHaveClass(/is-ok/);

  await summary.focus();
  await page.keyboard.press("Enter");
  const details = page.getByRole("dialog", { name: "Run details" });
  const regions = details.getByRole("region");
  await expect(regions).toHaveCount(2);
  await expect(regions.nth(0)).toHaveAccessibleName("Last run");
  await expect(regions.nth(0)).toContainText("1 call · ran 1 command");
  await expect(regions.nth(1)).toHaveAccessibleName("This chat");
  for (const text of ["2 calls", "1 call", "1m 30s", "tools", "idle"]) await expect(regions.nth(1)).toContainText(text);
  await page.keyboard.press("Escape");
  await expect(details).toBeHidden();
  await expect(summary).toBeFocused();

  // D2: nothing hides it, and one control opens it.
  await expect(page.getByRole("button", { name: /Dismiss last run/ })).toHaveCount(0);
  await expect(page.locator(".cave-chat-header-status button")).toHaveCount(1);
});

test("the last run's failures and notices tint the summary beside the totals", async ({ page }) => {
  const summary = await openChat(page, runs({
    tools: [call("c", "Bash", 10_000, "error")],
    progress: [{ id: "n", label: "Runtime compatibility notice", status: "notice", createdAt: ISO }],
  }));
  await expect(summary).toHaveAccessibleDescription("Last run needs attention 3 calls · 1m 30s 1 notice 1 issue");
  await expect(page.locator(".cave-run-activity")).toHaveClass(/is-issue/);
});

test("a last run with no recorded activity still shows the chat's totals", async ({ page }) => {
  const summary = await openChat(page, runs({}));
  await expect(summary).toHaveAccessibleDescription("2 calls · 1m 30s");
  await summary.click();
  await expect(page.getByRole("dialog", { name: "Run details" }).getByRole("region", { name: "This chat" })).toBeVisible();
});

for (const width of [390, 1440]) {
  test(`the summary and its details stay inside a ${width}px window`, async ({ page }) => {
    // Usage facts share the row; they must not push the run's status off a phone.
    const summary = await openChat(page, runs({
      tools: [call("c", "Bash", 10_000), call("d", "Bash", 0, "unknown")],
      progress: [{ id: "n", label: "Runtime compatibility notice", status: "notice", createdAt: ISO }],
      usage: { inputTokens: 12_000, outputTokens: 400 }, costUsd: 0.08,
    }), width);
    await expect(summary).toBeInViewport({ ratio: 1 });
    await summary.click();
    const details = page.getByRole("dialog", { name: "Run details" });
    await expect(details.getByRole("region", { name: "This chat" })).toBeVisible();
    // The popover used to clamp before its minWidth applied, then grow off-screen.
    const box = (await details.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(width);
  });
}
