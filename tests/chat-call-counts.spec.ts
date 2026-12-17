import { expect, test, type Page } from "@playwright/test";
import { createOnboardingBootstrapState, ONBOARDING_BOOTSTRAP_BOUNDARIES } from "../src/lib/onboarding-bootstrap";
import { installCompletedFirstUse } from "./fixtures/first-use";

// #6927 item 5 (D3): one count of tool calls on every surface. The rail mounts
// beside the transcript only on a row at least 1280px wide, so this runs at
// 1920 with the navigation closed.

test.use({ serviceWorkers: "block" });

const ISO = "2026-10-18T12:00:00.000Z";
const project = { id: "calls-project", name: "Calls project", root: "/tmp/calls-project", access: "write", createdAt: ISO, updatedAt: ISO };

type FixtureTool = { id: string; name: string; status: string; input: string; output: string; durationMs: number; textOffset: number };


async function openRail(page: Page, tools: FixtureTool[]) {
  await page.setViewportSize({ width: 1920, height: 1000 });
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
    else if (path === "/api/sessions/list") payload = { ok: true, sessions: [{ id: "calls-6927", title: "Call counts", status: "completed", origin: "chat", project_root: project.root, harness: "hermes", familiarId: "nova", exit_code: 0, archived_at: null, created_at: ISO, updated_at: ISO }] };
    else if (path.startsWith("/api/chat/conversation/")) payload = { ok: true, context: { task: null, github: [] }, conversation: { familiarId: "nova", activeLeafId: "answer", createdAt: ISO, turns: [
      { id: "request", parentId: null, role: "user", text: "Write the notes", createdAt: ISO },
      { id: "answer", parentId: "request", role: "assistant", text: "The notes are written.", createdAt: ISO, lifecycle: "complete", tools },
    ] } };
    await route.fulfill({ json: payload });
  });
  await installCompletedFirstUse(page, { project, familiarIds: ["nova"], actingFamiliarId: "nova", permissionMode: "full", harness: "hermes" });
  await page.goto("/?mode=chat#chat-calls-6927", { waitUntil: "domcontentloaded" });
  const rail = page.getByRole("complementary", { name: "Activity map" });
  await expect(rail.locator(".cave-runrail__counters")).toBeVisible({ timeout: 45_000 });
  return rail;
}

// #6927 item 5 (D3): the screenshots' run — three shell calls succeeded and
// one outcome is unknown — reads as the same "calls" on every surface.
const OK = (id: string, durationMs: number): FixtureTool => ({ id, name: "Bash", status: "ok", input: JSON.stringify({ command: `echo ${id}` }), output: "", durationMs, textOffset: 0 });
const RUN: FixtureTool[] = [OK("a", 10_000), OK("b", 20_000), OK("c", 26_000), { ...OK("d", 0), status: "unknown" }];

test("header, last-run summary and rail count the same calls", async ({ page }) => {
  const rail = await openRail(page, RUN);
  const main = page.getByTestId("chat-main");

  const stat = main.locator(".cave-chat-context-stat").filter({ hasText: "calls" });
  await expect(stat).toContainText("4");
  await expect(stat).toHaveAttribute("title", "4 tool calls · 1 outcome unknown");
  await expect(main.locator(".cave-chat-context-row")).not.toContainText("steps");

  const counts = main.locator(".cave-run-activity__counts");
  await expect(counts).toContainText("4 calls");
  await expect(counts).toContainText("1 outcome unknown");
  await expect(counts).not.toContainText("done");

  await expect(rail.locator(".cave-runrail__panel").filter({ hasText: "Tool mix" })).toContainText("4 calls");

  await stat.click();
  const breakdown = page.getByRole("dialog", { name: "Calls details" });
  await expect(breakdown).toContainText("shell");
  await expect(breakdown).toContainText("outcome unknown");
});
