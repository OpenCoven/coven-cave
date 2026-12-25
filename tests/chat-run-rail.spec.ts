import { expect, test, type Page } from "@playwright/test";
import { createOnboardingBootstrapState, ONBOARDING_BOOTSTRAP_BOUNDARIES } from "../src/lib/onboarding-bootstrap";
import { installCompletedFirstUse } from "./fixtures/first-use";

// #6927 items 9–11: the run rail's readouts. The rail mounts beside the
// transcript only when its row is at least 1280px wide, so these run at 1920
// with the navigation closed.

test.use({ serviceWorkers: "block" });

const ISO = "2026-10-18T12:00:00.000Z";
const project = { id: "rail-project", name: "Rail project", root: "/tmp/rail-project", access: "write", createdAt: ISO, updatedAt: ISO };
const HEREDOC = ["cat <<'EOF' > notes.md", "first line of the note", "second line of the note", "EOF"].join("\n");

type FixtureTool = { id: string; name: string; status: string; input: string; output: string; durationMs: number; textOffset: number };

const READ: FixtureTool = { id: "read-1", name: "Read", status: "ok", input: '{"file_path":"/tmp/rail-project/a.md"}', output: "A", durationMs: 1200, textOffset: 0 };
const SHELL: FixtureTool = { id: "shell-1", name: "Bash", status: "ok", input: JSON.stringify({ command: HEREDOC }), output: "", durationMs: 10_000, textOffset: 0 };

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
    else if (path === "/api/sessions/list") payload = { ok: true, sessions: [{ id: "rail-6927", title: "Rail readouts", status: "completed", origin: "chat", project_root: project.root, harness: "hermes", familiarId: "nova", exit_code: 0, archived_at: null, created_at: ISO, updated_at: ISO }] };
    else if (path.startsWith("/api/chat/conversation/")) payload = { ok: true, context: { task: null, github: [] }, conversation: { familiarId: "nova", activeLeafId: "answer", createdAt: ISO, turns: [
      { id: "request", parentId: null, role: "user", text: "Write the notes", createdAt: ISO },
      { id: "answer", parentId: "request", role: "assistant", text: "The notes are written.", createdAt: ISO, lifecycle: "complete", tools },
    ] } };
    await route.fulfill({ json: payload });
  });
  await installCompletedFirstUse(page, { project, familiarIds: ["nova"], actingFamiliarId: "nova", permissionMode: "full", harness: "hermes" });
  await page.goto("/?mode=chat#chat-rail-6927", { waitUntil: "domcontentloaded" });
  const rail = page.getByRole("complementary", { name: "Activity map" });
  await expect(rail.locator(".cave-runrail__counters")).toBeVisible({ timeout: 45_000 });
  return rail;
}

test("the rail names its timeline, previews the last command and labels the chat's age", async ({ page }) => {
  const rail = await openRail(page, [READ, SHELL]);

  // Item 9: the axis starts at 0s and every segment names category, time, outcome.
  await expect(rail.locator(".cave-runrail__axis > span").first()).toHaveText("0s");
  await expect(rail.locator(".cave-runrail__timeline > .cave-runrail__seg").last()).toHaveAttribute("title", "shell · 10s · Succeeded");
  // Two categories: the mix bar earns its place.
  await expect(rail.locator(".cave-runrail__mixbar")).toBeVisible();

  // Item 10: the heredoc previews its first line; the rest is one click away.
  const step = rail.locator(".cave-runrail__now");
  await expect(step.locator(".cave-runrail__tool")).toHaveText("Run a command");
  await expect(step.locator(".cave-runrail__command")).toHaveText("cat <<'EOF' > notes.md");
  const disclose = step.getByRole("button", { name: "Show full command", exact: true });
  await expect(disclose).toHaveAttribute("aria-expanded", "false");
  await disclose.click();
  await expect(step.locator(".cave-runrail__command")).toHaveText(HEREDOC);
  await expect(step.getByRole("button", { name: "Show first line", exact: true })).toHaveAttribute("aria-expanded", "true");
  await page.evaluate(() => {
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (text: string) => { (window as unknown as { copiedStep: string }).copiedStep = text; } } });
  });
  await step.getByRole("button", { name: "Copy command", exact: true }).click();
  await expect(step.getByRole("button", { name: "Copied command", exact: true })).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as { copiedStep: string }).copiedStep)).toBe(HEREDOC);
  await expect(page.getByText("Command copied", { exact: true })).toBeAttached();

  // Item 11: the age is the chat's, with its start time as the tooltip.
  const foot = rail.locator(".cave-runrail__foot");
  await expect(foot).toContainText(/chat open/i);
  await expect(foot).toHaveAttribute("title", /^Chat started /);
  await expect(foot.locator("time")).toHaveAttribute("datetime", ISO);

  await rail.screenshot({ path: test.info().outputPath("run-rail-expanded.png") });
});

test("one tool category shows its legend without repeating it as a bar", async ({ page }) => {
  const rail = await openRail(page, [READ, { ...READ, id: "read-2", durationMs: 800 }]);
  await expect(rail.locator(".cave-runrail__legend")).toContainText("read 2");
  await expect(rail.locator(".cave-runrail__mixbar")).toHaveCount(0);
  // A path-only call has no multi-line command, so there is nothing to disclose.
  await expect(rail.locator(".cave-runrail__now").getByRole("button", { name: "Show full command" })).toHaveCount(0);
});

test("counters quiet their zeros and count unknown outcomes beside the rest", async ({ page }) => {
  const rail = await openRail(page, [READ, { ...SHELL, id: "shell-unknown", status: "unknown" }]);
  const counters = rail.locator(".cave-runrail__counters");
  // Item 8: an unknown outcome is a counter, not a loose line under the boxes.
  await expect(counters.locator(".cave-runrail__counter")).toHaveCount(4);
  const unknown = counters.locator(".cave-runrail__counter--unknown");
  await expect(unknown).toContainText("1");
  await expect(unknown).toContainText("no result");
  await expect(rail.getByText(/without a result|no result reported/)).toHaveCount(0);
  // Zero counts stay in place but recede.
  for (const label of ["running", "failed"]) {
    await expect(counters.locator(".cave-runrail__counter").filter({ hasText: label })).toHaveClass(/cave-runrail__counter--zero/);
  }
  await expect(counters.locator(".cave-runrail__counter").filter({ hasText: "done" })).not.toHaveClass(/cave-runrail__counter--zero/);
});

test("no unknown outcome means three counters", async ({ page }) => {
  const rail = await openRail(page, [READ, SHELL]);
  await expect(rail.locator(".cave-runrail__counters .cave-runrail__counter")).toHaveCount(3);
});
