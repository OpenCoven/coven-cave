import { expect, test, type Page } from "@playwright/test";
import { createOnboardingBootstrapState, ONBOARDING_BOOTSTRAP_BOUNDARIES } from "../src/lib/onboarding-bootstrap";
import { installCompletedFirstUse } from "./fixtures/first-use";

// #6927 item 13 (D4): a turn's activity is one bordered block, and the tool
// group inside it is a row, not a second card. Container only: what opens and
// when stays with the disclosure (#5765). 1920 wide, as in the screenshots.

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
    else if (path === "/api/sessions/list") payload = { ok: true, sessions: [{ id: "flat-6927", title: "Call counts", status: "completed", origin: "chat", project_root: project.root, harness: "hermes", familiarId: "nova", exit_code: 0, archived_at: null, created_at: ISO, updated_at: ISO }] };
    else if (path.startsWith("/api/chat/conversation/")) payload = { ok: true, context: { task: null, github: [] }, conversation: { familiarId: "nova", activeLeafId: "answer", createdAt: ISO, turns: [
      { id: "request", parentId: null, role: "user", text: "Write the notes", createdAt: ISO },
      { id: "answer", parentId: "request", role: "assistant", text: "The notes are written.", createdAt: ISO, lifecycle: "complete", tools },
    ] } };
    await route.fulfill({ json: payload });
  });
  await installCompletedFirstUse(page, { project, familiarIds: ["nova"], actingFamiliarId: "nova", permissionMode: "full", harness: "hermes" });
  await page.goto("/?mode=chat#chat-flat-6927", { waitUntil: "domcontentloaded" });
  const rail = page.getByRole("complementary", { name: "Activity map" });
  await expect(rail.locator(".cave-runrail__counters")).toBeVisible({ timeout: 45_000 });
  return rail;
}
const OK = (id: string, durationMs: number): FixtureTool => ({ id, name: "Bash", status: "ok", input: JSON.stringify({ command: `echo ${id}` }), output: `output of ${id}`, durationMs, textOffset: 0 });
const RUN: FixtureTool[] = [OK("a", 10_000), OK("b", 20_000), OK("c", 26_000), { ...OK("d", 0), status: "unknown" }];

/** Boxes drawn around the calls: every element from the activity block down to
 *  the first call row that has its own border on all four sides. */
function framedBoxes(page: Page) {
  return page.getByTestId("chat-main").locator(".streaming-turn-activity").first().evaluate((activity) => {
    const row = activity.querySelector(".cave-tool-summary") ?? activity.querySelector(".cave-work-line");
    const chain: string[] = [];
    for (let el = row?.parentElement ?? null; el; el = el.parentElement) {
      const cs = getComputedStyle(el);
      const boxed = ["top", "right", "bottom", "left"].every((side) => parseFloat(cs.getPropertyValue(`border-${side}-width`)) > 0 && cs.getPropertyValue(`border-${side}-style`) !== "none");
      if (boxed) chain.push([...el.classList].filter((c) => c.startsWith("cave-") || c.startsWith("ui-") || c.startsWith("streaming-")).join("."));
      if (el === activity) break;
    }
    return chain;
  });
}

test("a turn's activity is one bordered block, with its calls as rows inside it", async ({ page }) => {
  await openRail(page, RUN);
  const main = page.getByTestId("chat-main");
  const trigger = main.getByRole("button", { name: "4 activity updates" });
  await trigger.click();
  await expect(trigger).toHaveAttribute("aria-expanded", "true");
  const group = main.getByRole("button", { name: /^Tool activity: 4 calls/ });
  await expect(group).toBeVisible();
  // One frame around the open activity: the activity block itself.
  expect(await framedBoxes(page)).toEqual(["ui-disclosure.streaming-turn-activity"]);

  await group.click();
  await expect(group).toHaveAttribute("aria-expanded", "true");
  await expect(main.locator(".cave-tool-summary").first()).toBeVisible();
  // Still one frame once the group opens: the group is a row, not a card.
  expect(await framedBoxes(page)).toEqual(["ui-disclosure.streaming-turn-activity"]);

  // Each call is a row as well; an opened call's output keeps its frame.
  await main.locator(".cave-tool-run > .cave-tool-summary").first().click();
  const rows = main.locator(".cave-tool-block__summary");
  await expect(rows).toHaveCount(4);
  for (const color of await rows.evaluateAll((els) => els.map((el) => getComputedStyle(el).borderTopColor))) {
    expect(color).toMatch(/rgba\(0, 0, 0, 0\)|transparent/);
  }
  await rows.first().click();
  await expect(rows.first()).toHaveAttribute("aria-expanded", "true");
  await expect(main.locator(".cave-tool-block").first().locator(":scope > .ui-disclosure__body")).toBeVisible();
  expect(await framedBoxes(page)).toEqual(["ui-disclosure.streaming-turn-activity"]);

  // The header rows carry no box of their own, and Show/Hide still toggles.
  for (const button of [trigger, group]) {
    expect(await button.evaluate((el) => getComputedStyle(el).borderTopStyle === "none" || parseFloat(getComputedStyle(el).borderTopWidth) === 0)).toBe(true);
  }
  await group.click();
  await expect(group).toHaveAttribute("aria-expanded", "false");
  await trigger.click();
  await expect(trigger).toHaveAttribute("aria-expanded", "false");
});
