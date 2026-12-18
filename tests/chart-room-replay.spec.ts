import { expect, test, type Page } from "@playwright/test";
import { installCompletedFirstUse } from "./fixtures/first-use";
import type { ProjectReplay, ReplayStep } from "../src/lib/chart-room-replay";

async function pickReplayOption(page: Page, label: string, option: string) {
  await page.getByRole("region", { name: "Chart Room replay" }).getByRole("button", { name: label, exact: true }).press("Enter");
  await page.getByRole("menu", { name: label + " options" }).getByText(option, { exact: true }).click();
}

async function prepareRoom(page: Page, role: string) {
  const familiar = { id: role, display_name: role, role, status: "active", icon: "ph:sparkle" };
  const project = { id: "room", name: "Room", root: "/workspace/room" };
  await page.addInitScript((id) => {
    localStorage.setItem("cave:onboarding:dismissed", "1");
    localStorage.setItem("cave:active-familiar", id);
    localStorage.setItem("cave:workspace:familiar-filter:v1", JSON.stringify([id]));
  }, familiar.id);
  await page.route("**/api/familiars**", route => route.fulfill({ json: { ok: true, familiars: [familiar] } }));
  await page.route("**/api/projects", route => route.fulfill({ json: { ok: true, projects: [project] } }));
  await page.route("**/api/sessions/list**", route => route.fulfill({ json: { ok: true, sessions: [] } }));
  await page.route("**/api/roles", route => route.fulfill({ json: { ok: true, roles: [] } }));
  await installCompletedFirstUse(page, { project, familiarIds: [familiar.id], actingFamiliarId: familiar.id });
}

test("replay recovers from a history gap and follows recorded dependencies with the keyboard", async ({ page }) => {
  await prepareRoom(page, "navigator");
  const at = "2026-12-01T12:00:00.000Z";
  const review: ReplayStep = {
    id: "review", title: "Review proposal", projectId: "room", status: "backlog",
    owner: null, needsHuman: false, requiresApproval: false, nextActor: null,
    startDate: null, endDate: null, dependencies: [],
  };
  const submit: ReplayStep = {
    ...review, id: "submit", title: "Submit proposal", startDate: "2026-12-16", endDate: "2027-01-13",
    handoff: { id: "proposal-handoff", sender: "Planner", recipient: "Reviewer", state: "prepared", instruction: "Review the proposal", preparedAt: at },
    dependencies: [{
      id: "approval", kind: "task", state: "unresolved", taskId: review.id,
      primary: true, label: "Proposal review", evidence: null,
    }],
  };
  const stream: ProjectReplay = {
    projectId: "room", epoch: "synthetic-history",
    baseline: { sequence: 0, at, steps: [{ ...review, incompleteDependencies: true, dependencies: [{
      id: "future", kind: "task", state: "unresolved", taskId: submit.id,
      primary: false, label: "Referenced before first appearance", evidence: null,
    }] }] },
    changes: [{ sequence: 1, at, steps: [submit, { ...review, owner: "Reviewer", dependencies: [{ id: "future", kind: "task", state: "unresolved", taskId: submit.id, primary: false, label: "Referenced before first appearance", evidence: null }] }] }],
  };
  let gap = true;
  await page.route("**/api/board", route => route.fulfill({ json: { ok: true, cards: [] } }));
  await page.route("**/api/board/replay?project=room", route => route.fulfill({
    json: { stream: gap ? { ...stream, changes: [{ ...stream.changes[0], sequence: 2 }] } : stream },
  }));
  await page.goto("/?mode=surface:navigator-chart-room");
  await page.getByRole("button", { name: "Replay", exact: true }).click();
  const replay = page.getByRole("region", { name: "Chart Room replay" });
  await pickReplayOption(page, "Project", "Room");
  await expect(replay.getByRole("alert")).toContainText("history has a gap");
  await expect(replay.getByRole("slider")).toHaveCount(0);
  gap = false;
  await replay.getByRole("button", { name: "Retry history" }).click();
  const slider = replay.getByRole("slider", { name: "Replay position" });
  await slider.press("Home");
  await expect(slider).toHaveAttribute("aria-valuetext", /^Revision 0 · /);
  await expect(replay.locator("svg").getByText("Referenced before first appearance · unresolved", { exact: true })).toHaveCount(0);
  await expect(replay.getByText(/Arrows point to dependent tasks/)).toHaveCount(0);
  const picker = replay.getByLabel("Inspect a step");
  await pickReplayOption(page, "Inspect a step", review.title);
  const unavailable = replay.getByText(/Prerequisite details are unavailable at this revision/);
  const partial = replay.getByText("Some dependency records were unreadable at this revision.", { exact: true });
  await expect(partial).toBeVisible();
  await expect(replay.getByRole("list", { name: "Dependencies", exact: true })).toContainText("Referenced before first appearance");
  await expect(unavailable).toBeVisible();
  await expect(replay.getByRole("button", { name: /^Inspect prerequisite/ })).toHaveCount(0);
  await slider.press("ArrowRight");
  await expect(partial).toHaveCount(0);
  await expect(unavailable).toHaveCount(0);
  await expect(replay.getByRole("button", { name: "Inspect prerequisite · Submit proposal" })).toBeVisible();
  await expect(replay.locator("svg").getByText("Referenced before first appearance · unresolved", { exact: true })).toHaveCount(1);
  await expect(slider).toHaveAttribute("aria-valuetext", /^Revision 1 · /);
  const graph = replay.getByRole("group", { name: "Historical graph with 2 tasks" });
  await graph.getByRole("button", { name: "Inspect Review proposal" }).press("ArrowRight");
  const submitNode = graph.getByRole("button", { name: "Inspect Submit proposal" });
  await expect(submitNode).toBeFocused();
  await submitNode.press("Enter");
  await expect(picker).toBeFocused();
  await expect(submitNode).toHaveAttribute("aria-pressed", "true");
  await replay.getByText("Handoff reference", { exact: true }).click();
  await expect(replay.getByText("proposal-handoff", { exact: true })).toBeVisible();
  const schedule = replay.getByLabel("Recorded schedule");
  await expect(schedule.locator("time")).toHaveText(["2026-12-16", "2027-01-13"]);
  await replay.getByRole("button", { name: "Inspect prerequisite · Review proposal" }).press("Enter");
  await expect(picker).toBeFocused();
  await expect(picker).toHaveText(review.title);
  await expect(schedule).toHaveCount(0);
  await expect(replay.getByText("Handoff reference", { exact: true })).toHaveCount(0);
  await replay.getByRole("button", { name: "Dependent tasks (1)", exact: true }).press("Enter");
  await expect(replay.getByText("· Proposal review (unresolved)", { exact: true })).toBeVisible();
  await page.keyboard.press("Tab");
  await expect(replay.getByRole("button", { name: submit.title, exact: true })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(picker).toHaveText(submit.title);
  await expect(picker).toBeFocused();
  await slider.press("Home");
  await replay.getByText("Voyage log", { exact: true }).click();
  await replay.getByRole("button", { name: /^Revision 1 · Review proposal · Dependency records are readable again/ }).click();
  await expect(picker).toHaveText(review.title);
  await replay.getByRole("button", { name: /^Revision 1 · Submit proposal · Added task/ }).click();
  await expect(picker).toBeFocused();
  await expect(picker).toHaveText(submit.title);
  await expect(replay.locator("output")).toContainText("Revision 1");
  const stepHistory = replay.getByRole("region", { name: "Step history" });
  await stepHistory.getByRole("button", { name: "Step history", exact: true }).click();
  await stepHistory.getByLabel("From date").fill("2027-01-01");
  await expect(stepHistory.getByRole("status")).toHaveText("No changes to this step match these filters.");
  await expect(stepHistory.getByRole("listitem")).toHaveCount(0);
  await stepHistory.getByRole("button", { name: "Clear history filters" }).click();
  await expect(stepHistory.getByRole("button", { name: /^Revision 1 · Added task/ })).toBeVisible();
  await stepHistory.getByRole("button", { name: "Change type" }).press("Enter");
  await page.getByRole("menu", { name: "Change type options" }).getByText("Handoff", { exact: true }).click();
  await expect(stepHistory.getByRole("button", { name: /Revision 1 · Prepared for Reviewer/ })).toBeVisible();
  await expect(stepHistory.getByRole("listitem")).toHaveCount(1);
  await stepHistory.getByRole("button", { name: "Clear history filters" }).click();
  await page.clock.install();
  await replay.getByRole("button", { name: "Play", exact: true }).press("Enter");
  await expect(replay.getByRole("button", { name: "Pause", exact: true })).toBeVisible();
  const firstNode = replay.getByRole("group", { name: "Historical graph with 1 task" }).getByRole("button");
  await firstNode.focus();
  await expect(replay.getByRole("button", { name: "Play", exact: true })).toBeVisible();
  await page.clock.runFor(1200);
  await expect(slider).toHaveAttribute("aria-valuetext", /^Revision 0 · /);
  await expect(firstNode).toBeFocused();
});

test("project inactivity threshold persists and opens the matching task", async ({ page }) => {
  await prepareRoom(page, "navigator");
  const at = new Date(Date.now() - 10 * 86_400_000).toISOString();
  const card = {
    id: "draft", title: "Review synthetic draft", projectId: "room", status: "backlog",
    priority: "medium", familiarId: "navigator", createdAt: at, updatedAt: at,
    notes: "", labels: [], steps: [], links: [], github: [], asana: [], dependencies: [],
  };
  await page.route("**/api/board", route => route.fulfill({ json: { ok: true, cards: [card] } }));
  await page.goto("/?mode=surface:navigator-chart-room");
  const scope = page.getByRole("navigation", { name: "Project scope" });
  await scope.getByRole("button").first().click();
  await scope.getByRole("option", { name: /Room/ }).click();
  await page.getByRole("button", { name: "Voyage log", exact: true }).click();
  await page.getByText("Inactive work", { exact: true }).click();
  await expect(page.getByText("No inactivity threshold set for this scope.")).toBeVisible();
  const days = page.getByLabel("Days without an update in Room");
  await days.fill("30");
  await page.getByRole("button", { name: "Save threshold" }).click();
  await expect(page.getByText("No dated open tasks meet the configured thresholds.")).toBeVisible();
  await days.fill("7");
  await page.getByRole("button", { name: "Save threshold" }).click();
  await expect(page.getByText("10 days since update · 7-day threshold", { exact: true })).toBeVisible();
  await page.goto("/?mode=surface:navigator-chart-room");
  await page.getByText("Inactive work (1)", { exact: true }).click();
  await expect(days).toHaveValue("7");
  await expect(page.getByRole("button", { name: `Briefing Room · ${card.title} · 10 days since update · 7-day threshold` })).toBeVisible();
  await page.getByRole("button", { name: "Inspect inactive task" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
});

test("replay distinguishes unavailable and empty history and rejects a wrong-project response", async ({ page }) => {
  await prepareRoom(page, "navigator");
  await page.route("**/api/board", route => route.fulfill({ json: { ok: true, cards: [] } }));
  let response = 0;
  const cases = [
    { status: 503, json: { error: "Unavailable" } },
    { status: 200, json: {} },
    { status: 200, json: { stream: { projectId: "another-project", epoch: "foreign",
      baseline: { sequence: 0, at: "2026-12-01T12:00:00Z", steps: [] }, changes: [] } } },
    { status: 200, json: { stream: { projectId: "room", epoch: "invalid-time",
      baseline: { sequence: 0, at: "unavailable", steps: [] }, changes: [] } } },
    { status: 200, json: { stream: { projectId: "room", epoch: "invalid-dependency",
      baseline: { sequence: 0, at: "2026-12-01T12:00:00Z", steps: [
        { id: "partial", title: "Partial task", projectId: "room", dependencies: [null] },
      ] }, changes: [] } } },
    { status: 200, json: { stream: null } },
  ];
  await page.route("**/api/board/replay?*", route => route.fulfill(cases[response]));
  await page.goto("/?mode=surface:navigator-chart-room");
  await page.getByRole("button", { name: "Replay", exact: true }).click();
  const replay = page.getByRole("region", { name: "Chart Room replay" });
  await expect(replay.getByRole("heading", { name: "Chart Room replay" })).toBeFocused();
  await pickReplayOption(page, "Project", "Room");
  for (let next = 1; next < cases.length; next++) {
    await expect(replay.getByRole("alert")).toContainText("could not be verified");
    await expect(replay.getByRole("slider")).toHaveCount(0);
    response = next;
    await replay.getByRole("button", { name: "Retry", exact: true }).click();
  }
  await expect(replay.getByText(/No recorded history for this scope/)).toBeVisible();
  await expect(replay.getByRole("alert")).toHaveCount(0);
  await replay.getByRole("button", { name: "Return to live" }).click();
  await expect(replay).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Replay", exact: true })).toBeFocused();
});

test("retained history begins at its actual revision and cannot seek earlier", async ({ page }) => {
  await prepareRoom(page, "navigator");
  const at = "2026-12-01T12:00:00Z";
  await page.route("**/api/board", route => route.fulfill({ json: { ok: true, cards: [] } }));
  let baseline = 42;
  await page.route("**/api/board/replay?project=room", route => route.fulfill({ json: { stream: {
    epoch: "retained", projectId: "room", baseline: { sequence: baseline, at, steps: [] },
    changes: [{ sequence: baseline + 1, at, steps: [] }],
  } } }));
  await page.goto("/?mode=surface:navigator-chart-room");
  await page.getByRole("button", { name: "Replay", exact: true }).click();
  const replay = page.getByRole("region", { name: "Chart Room replay" });
  await pickReplayOption(page, "Project", "Room");
  await expect(replay.getByText("Earlier revisions have expired. Replay starts at revision 42.")).toBeVisible();
  await replay.getByRole("slider").press("Home");
  await expect(replay.getByText("Earliest retained snapshot", { exact: true })).toBeVisible();
  await expect(replay.getByRole("slider")).toHaveAttribute("aria-valuetext", /^Revision 42 · /);
  await expect(replay.getByRole("button", { name: "Previous change" })).toBeDisabled();
  await replay.getByText("Review progress", { exact: true }).click();
  await replay.getByRole("button", { name: "Mark reviewed through this revision" }).click();
  await page.goto("/?mode=surface:navigator-chart-room");
  await page.getByRole("button", { name: "Replay", exact: true }).click();
  await pickReplayOption(page, "Project", "Room");
  await replay.getByText("Review progress", { exact: true }).click();
  await expect(replay.getByText(/Reviewed through revision 42/)).toBeVisible();
  await replay.getByRole("button", { name: "Go to first unreviewed revision" }).click();
  await expect(replay.getByRole("slider")).toHaveAttribute("aria-valuetext", /^Revision 43 · /);
  baseline = 46;
  await page.goto("/?mode=surface:navigator-chart-room");
  await page.getByRole("button", { name: "Replay", exact: true }).click();
  await pickReplayOption(page, "Project", "Room");
  await replay.getByText("Review progress", { exact: true }).click();
  await expect(replay.getByText("Unreviewed revisions have expired. The earliest available revision is 46.")).toBeVisible();
  await replay.getByRole("button", { name: "Go to earliest available revision" }).click();
  await expect(replay.getByRole("slider")).toHaveAttribute("aria-valuetext", /^Revision 46 · /);
});

test("an isolated graph task opens its inspector and returns keyboard focus", async ({ page }) => {
  await prepareRoom(page, "navigator");
  const at = "2026-12-01T12:00:00Z";
  const card = {
    id: "independent", title: "Review independent proposal", projectId: "room", status: "backlog",
    priority: "medium", familiarId: "navigator", createdAt: at, updatedAt: at,
    notes: "", labels: [], steps: [], links: [], github: [], asana: [], dependencies: [],
  };
  await page.route("**/api/board", route => route.fulfill({ json: { ok: true, cards: [card] } }));
  await page.goto("/?mode=surface:navigator-chart-room");
  const task = page.locator('button[data-step-id="independent"]');
  await task.press("Enter");
  await expect(page.getByRole("dialog", { name: "Step — Review independent proposal" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(task).toBeFocused();
  const canvas = page.locator(".cr-graph__canvas");
  await page.getByRole("button", { name: "Zoom in" }).click();
  const saved = await canvas.getAttribute("style");
  await page.goto("/?mode=surface:navigator-chart-room");
  await expect(task).toBeVisible();
  await expect(canvas).toHaveAttribute("style", saved!);
});

test("arrow keys traverse a branched graph without changing selection", async ({ page }) => {
  await prepareRoom(page, "navigator");
  const createdAt = "2026-12-01T12:00:00Z";
  const cards = ["Prepare", "Review", "Submit"].map((title, index) => ({
    id: title, title, createdAt, updatedAt: createdAt, projectId: "room", familiarId: "navigator",
    status: "backlog", priority: "medium", notes: "", labels: [], steps: [], links: [], github: [], asana: [],
    dependencies: index ? [{ id: "requires-draft", kind: "task", taskId: "Prepare", label: "Draft",
      origin: "human", state: "unresolved", createdAt }] : [],
  }));
  await page.route("**/api/board", route => route.fulfill({ json: { ok: true, cards } }));
  await page.goto("/?mode=surface:navigator-chart-room");
  const root = page.locator('button[data-step-id="Prepare"]');
  const branches = page.locator('button[data-step-id="Review"], button[data-step-id="Submit"]');
  const help = page.getByRole("button", { name: "Help", exact: true });
  await help.click();
  await expect(page.getByText(/Use the arrow keys to move between cards/)).toBeVisible();
  await help.click();
  await root.press("ArrowRight");
  const upper = branches.and(page.locator(":focus"));
  await expect(upper).toHaveCount(1);
  const upperId = await upper.getAttribute("data-step-id");
  await page.keyboard.press("ArrowDown");
  const lower = branches.and(page.locator(":focus"));
  await expect(lower).toHaveCount(1);
  const lowerId = await lower.getAttribute("data-step-id");
  expect(lowerId).not.toBe(upperId);
  await page.keyboard.press("ArrowDown");
  await expect(lower).toHaveAttribute("data-step-id", lowerId!);
  await expect(lower).toHaveAttribute("aria-pressed", "false");
  await page.keyboard.press("ArrowUp");
  await expect(upper).toHaveAttribute("data-step-id", upperId!);
  await page.keyboard.press("ArrowLeft");
  await expect(root).toBeFocused();
  await root.press("Enter");
  await expect(root).toHaveAttribute("aria-pressed", "true");
  const lowerCard = page.locator(`button[data-step-id="${lowerId}"]`);
  await lowerCard.press("Enter");
  await page.getByText("Hide", { exact: true }).click();
  await expect(page.locator(`button[data-step-id="${upperId}"]`)).toBeHidden();
  await root.press("ArrowRight");
  await expect(lowerCard).toBeFocused();
});

test("returning to a historical step rechecks its live project and preserves the frame on failure", async ({ page }) => {
  await prepareRoom(page, "navigator");
  const at = "2026-12-01T12:00:00Z";
  const step: ReplayStep = {
    id: "review", title: "Review brief", projectId: "room", status: "backlog", owner: null,
    needsHuman: false, requiresApproval: false, nextActor: null, startDate: null, endDate: null, dependencies: [],
  };
  let liveState: "missing" | "moved" | "offline" | "restored" = "missing";
  const boardWrites: string[] = [];
  page.on("request", request => {
    if (request.url().includes("/api/board") && request.method() !== "GET") boardWrites.push(request.method());
  });
  await page.route("**/api/board", route => {
    if (liveState === "offline") return route.fulfill({ status: 503, json: { error: "Unavailable" } });
    const card = {
      ...step, projectId: liveState === "moved" ? "another-project" : step.projectId,
      title: liveState === "moved" ? "Title in another project" : "Restored brief", priority: "medium",
      createdAt: at, updatedAt: at, notes: "", labels: [], steps: [], links: [], github: [], asana: [],
    };
    return route.fulfill({ json: { ok: true, cards: liveState === "missing" ? [] : [card] } });
  });
  let firstRetained = 7;
  await page.route("**/api/board/replay?project=room", route => route.fulfill({ json: { stream: {
    projectId: "room", epoch: "deleted", baseline: { sequence: firstRetained, at, steps: [step] },
    changes: [{ sequence: firstRetained + 1, at, steps: [{ ...step, title: "Later brief" }] }],
  } } }));
  await page.goto("/?mode=surface:navigator-chart-room");
  await page.getByRole("button", { name: "Replay", exact: true }).click();
  const replay = page.getByRole("region", { name: "Chart Room replay" });
  await pickReplayOption(page, "Project", "Room");
  await pickReplayOption(page, "Inspect a step", "Later brief");
  await replay.getByRole("slider").press("Home");
  const play = replay.getByRole("button", { name: "Play", exact: true });
  await play.click();
  await expect(replay.getByRole("button", { name: "Pause", exact: true })).toBeVisible();
  await replay.getByRole("button", { name: "Step history", exact: true }).focus();
  await expect(play).toBeVisible();
  await expect(replay.getByRole("slider")).toHaveAttribute("aria-valuetext", /^Revision 7 · /);
  const openLive = replay.getByRole("button", { name: "Inspect live task" });
  await openLive.click();
  await expect(replay.getByRole("alert")).toContainText("This step has been removed");
  liveState = "moved";
  await openLive.click();
  await expect(replay.getByRole("alert")).toContainText("no longer in the recorded project");
  await expect(replay.getByRole("slider")).toHaveAttribute("aria-valuetext", /^Revision 7 · /);
  await expect(replay.getByRole("region", { name: "Recorded step" })).toContainText(step.title);
  await expect(replay.getByText("Title in another project")).toHaveCount(0);
  liveState = "offline";
  await openLive.click();
  await expect(replay.getByRole("alert")).toContainText("live Board could not be refreshed");
  await expect(replay.getByLabel("Inspect a step")).toHaveText(step.title);
  liveState = "restored";
  await openLive.click();
  await expect(replay).toHaveCount(0);
  await expect(page.getByRole("dialog", { name: "Step — Restored brief" })).toBeVisible();
  await page.getByRole("dialog").getByRole("button", { name: "Close", exact: true }).click();
  await page.getByRole("button", { name: "Replay", exact: true }).click();
  await expect(replay.getByRole("slider")).toHaveAttribute("aria-valuetext", /^Revision 7 · /);
  await expect(replay.getByLabel("Inspect a step")).toHaveText(step.title);
  await expect(replay.getByRole("region", { name: "Recorded step" }).getByRole("heading")).toHaveText(step.title);
  await replay.getByRole("button", { name: "Return to live", exact: true }).click();
  firstRetained = 10;
  await page.getByRole("button", { name: "Replay", exact: true }).click();
  await expect(replay.getByText("Your saved revision 7 has expired. The earliest retained revision is 10.")).toBeVisible();
  await expect(replay.getByRole("slider")).toHaveAttribute("aria-valuetext", /^Revision 10 · /);
  expect(boardWrites).toEqual([]);
});

test("the cycle briefing opens its members and restores keyboard focus", async ({ page }) => {
  await prepareRoom(page, "navigator");
  const at = "2026-12-01T12:00:00Z";
  const cards = ["Prepare proposal", "Review proposal"].map((title, index) => ({
    id: String(index), title, projectId: "room", status: "backlog", priority: "medium",
    familiarId: "navigator", createdAt: at, updatedAt: at, notes: "", labels: [], steps: [], links: [], github: [], asana: [],
    dependencies: [{ id: "prerequisite", kind: "task", taskId: String(1 - index), label: "Proposal prerequisite",
      state: "unresolved", origin: "human", createdAt: at }],
  }));
  await page.route("**/api/board", route => route.fulfill({ json: { ok: true, cards } }));
  await page.goto("/?mode=surface:navigator-chart-room");
  const briefing = page.getByRole("button", { name: /^Briefing/ });
  await briefing.click();
  await page.getByRole("button", { name: "Why this?", exact: true }).press("Enter");
  await expect(page.getByText("Task owner: navigator", { exact: true })).toBeVisible();
  await expect(page.getByText(/Tier: Dependency cycle.*Impact and time tied.*Task ID “0” came first in lexical order/)).toBeVisible();
  await page.getByRole("button", { name: "Affected tasks (1)", exact: true }).press("Enter");
  await expect(page.getByRole("listitem").filter({ hasText: "Review proposal" }).first()).toBeVisible();
  await briefing.click();
  const inspect = page.getByRole("button", { name: "Inspect cycle", exact: true });
  await inspect.press("Enter");
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Dependency cycle (2)", exact: true }).press("Enter");
  await expect(dialog.getByRole("list", { name: "Dependency cycle members" }).getByRole("listitem")).toHaveCount(2);
  await page.keyboard.press("Escape");
  const cycleToggle = dialog.getByRole("button", { name: "Dependency cycle (2)", exact: true });
  await expect(cycleToggle).toHaveAttribute("aria-expanded", "false");
  await expect(cycleToggle).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(inspect).toBeFocused();
});

test("the closing-date briefing opens the recorded window for the earliest open task", async ({ page }) => {
  await prepareRoom(page, "navigator");
  await page.clock.setFixedTime(new Date("2026-12-30T12:00:00Z"));
  const at = "2026-12-01T12:00:00Z";
  const draft = {
    id: "draft", title: "Submit proposal", projectId: "room", status: "backlog", priority: "medium",
    familiarId: "navigator", createdAt: at, updatedAt: at, startDate: "2026-12-20", endDate: "2027-01-02",
    nextStep: { summary: "Confirm the submission window", actorFamiliarId: "reviewer", origin: "human", requiresApproval: false, updatedAt: at },
    notes: "", labels: [], steps: [], links: [], github: [], asana: [], dependencies: [],
  };
  const cards = [
    { ...draft, id: "done", title: "Closed proposal", status: "done", endDate: "2026-12-30" },
    { ...draft, id: "later", title: "Submit report", endDate: "2027-01-05" },
    draft,
  ];
  await page.route("**/api/board", route => route.fulfill({ json: { ok: true, cards } }));
  await page.goto("/?mode=surface:navigator-chart-room");
  await expect(page.getByRole("button", { name: /^Briefing/ })).toContainText("Room · Submit proposal · Scheduled to close 2027-01-02");
  const briefing = page.getByRole("button", { name: /^Briefing/ });
  await briefing.click();
  await page.getByRole("button", { name: "Why this?", exact: true }).press("Enter");
  await expect(page.getByText(/recorded window closes in 3 local calendar days/)).toBeVisible();
  await expect(page.getByText("Task owner: navigator", { exact: true })).toBeVisible();
  const next = page.getByRole("group", { name: "Recorded next step" });
  await expect(next).toContainText("Confirm the submission window");
  await expect(next).toContainText("Assigned to: reviewer");
  await briefing.click();
  const inspect = page.getByRole("button", { name: "Inspect schedule" });
  await inspect.press("Enter");
  const schedule = page.getByRole("dialog", { name: "Step — Submit proposal" }).getByLabel("Task schedule");
  await expect(schedule.locator("time")).toHaveText(["2026-12-20", "2027-01-02"]);
  await page.keyboard.press("Escape");
  await expect(inspect).toBeFocused();
});

test("a scheduled task with an unavailable prerequisite routes to Board review", async ({ page }) => {
  await prepareRoom(page, "navigator");
  await page.clock.setFixedTime(new Date("2026-12-30T12:00:00Z"));
  const at = "2026-12-01T12:00:00Z";
  const draft = {
    id: "draft", title: "Review synthetic proposal", projectId: "room", status: "backlog", priority: "medium",
    familiarId: "navigator", createdAt: at, updatedAt: at, endDate: "2027-01-02",
    notes: "", labels: [], steps: [], links: [], github: [], asana: [],
    dependencies: ["landed", "absent"].map(taskId => ({
      id: "dependency-" + taskId, kind: "task", taskId, label: "Prerequisite", origin: "human",
      state: "resolved", createdAt: at,
    })),
  };
  const landed = { ...draft, id: "landed", title: "Prepare proposal", status: "done", dependencies: [] };
  await page.route("**/api/board", route => route.fulfill({ json: { ok: true, cards: [draft, landed] } }));
  await page.goto("/?mode=surface:navigator-chart-room");
  await expect(page.locator('button[data-step-id="draft"]')).toContainText("Prerequisite unavailable");
  await page.getByRole("button", { name: "Inspect schedule" }).press("Enter");
  const dialog = page.getByRole("dialog", { name: "Step — Review synthetic proposal" });
  await expect(dialog.getByText(/A prerequisite is unavailable in this view/)).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Review in Board", exact: true })).toBeEnabled();
  await expect(dialog.getByRole("button", { name: "Move to Inbox", exact: true })).toHaveCount(0);
});

test("Board review rechecks a gated task's project before navigating", async ({ page }) => {
  await prepareRoom(page, "navigator");
  const at = "2026-12-01T12:00:00Z";
  const task = {
    id: "approval", title: "Authorize proposal", projectId: "room", status: "blocked", priority: "medium",
    familiarId: "navigator", createdAt: at, updatedAt: at, notes: "", labels: [], steps: [], links: [], github: [], asana: [],
    nextStep: { summary: "Review proposal", requiresApproval: true, origin: "human", updatedAt: at },
    dependencies: [],
  };
  const writes: string[] = [];
  await page.route("**/api/board**", async route => {
    const request = route.request();
    if (!["HEAD", "GET"].includes(request.method())) {
      writes.push(request.method());
      await route.fulfill({ status: 405 });
    } else if (new URL(request.url()).pathname === "/api/board") {
      await route.fulfill({ json: { ok: true, cards: [task] } });
    } else {
      await route.fallback();
    }
  });
  await page.goto("/?mode=surface:navigator-chart-room");
  const review = page.getByRole("button", { name: "Review in Board", exact: true }).first();
  await expect(review).toBeVisible();
  task.projectId = "transferred";
  await review.click();
  await expect(page.getByText("This task is no longer in its original project.", { exact: true }).first()).toBeVisible();
  await expect(page.getByRole("region", { name: "Chart", exact: true })).toBeVisible();
  expect(writes).toEqual([]);
});

test("replay distinguishes waiving a prerequisite from resolving it across revisions", async ({ page }) => {
  await prepareRoom(page, "navigator");
  const at = "2026-12-01T12:00:00Z";
  const parent: ReplayStep = {
    id: "review", title: "Review proposal", projectId: "room", status: "backlog",
    owner: null, needsHuman: false, requiresApproval: false, nextActor: null,
    startDate: null, endDate: null, dependencies: [],
  };
  const dependent = (state: "unresolved" | "waived" | "resolved"): ReplayStep => ({
    ...parent, id: "submit", title: "Submit proposal",
    nextActor: "Reviewer", nextInstruction: state === "waived" ? "Record the waiver" : null,
    dependencies: [{ id: "approval", kind: "task", state, taskId: parent.id,
      primary: true, label: "Proposal review", evidence: null, ...(state === "waived" ? { resolvedBy: "Review coordinator", resolvedAt: at } : {}) }],
  });
  const stream: ProjectReplay = {
    projectId: "room", epoch: "waiver-review",
    baseline: { sequence: 0, at, steps: [parent, dependent("unresolved")] },
    changes: [{ sequence: 1, at, steps: [dependent("waived")] }, { sequence: 2, at, steps: [dependent("resolved")] }],
  };
  await page.route("**/api/board", route => route.fulfill({ json: { ok: true, cards: [] } }));
  await page.route("**/api/board/replay?project=room", route => route.fulfill({ json: { stream } }));
  await page.goto("/?mode=surface:navigator-chart-room");
  await page.getByRole("button", { name: "Replay", exact: true }).click();
  const replay = page.getByRole("region", { name: "Chart Room replay" });
  await pickReplayOption(page, "Project", "Room");
  const slider = replay.getByRole("slider", { name: "Replay position" });
  const waiverLegend = replay.getByText(/Dotted lines show waived dependencies/);
  await slider.press("Home");
  await expect(replay.locator('line[data-state="unresolved"]')).toHaveCSS("stroke-dasharray", "5px, 4px");
  await expect(waiverLegend).toHaveCount(0);
  await slider.press("ArrowRight");
  await expect(replay.locator('line[data-state="waived"]')).toHaveCSS("stroke-dasharray", "1px, 4px");
  await expect(waiverLegend).toBeVisible();
  await pickReplayOption(page, "Inspect a step", "Submit proposal");
  await expect(replay.getByRole("list", { name: "Dependencies", exact: true })).toContainText("Resolution recorded by Review coordinator");
  const nextStep = replay.getByRole("group", { name: "Recorded next step" });
  await expect(nextStep).toContainText("Record the waiver");
  await expect(nextStep).toContainText("Assigned to: Reviewer");
  await slider.press("ArrowRight");
  await expect(nextStep).not.toContainText("Record the waiver");
  await expect(replay.locator('line[data-state="resolved"]')).toHaveCSS("stroke-dasharray", "none");
  await expect(waiverLegend).toHaveCount(0);
});

test("copying a prepared handoff for relay preserves its marker and delivery state", async ({ page }) => {
  await prepareRoom(page, "navigator");
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", { value: {
      writeText: async (text: string) => { document.documentElement.dataset.copiedHandoff = text; },
    } });
  });
  const at = "2026-12-01T12:00:00Z";
  const card = {
    id: "draft", title: "Review proposal", projectId: "room", status: "backlog", priority: "medium",
    familiarId: "navigator", createdAt: at, updatedAt: at, notes: "", labels: [], steps: [], links: [], github: [], asana: [], dependencies: [],
    handoff: { id: "handoff-7", marker: "marker-7", sender: "Planner", recipient: "Reviewer", state: "prepared", instruction: "Check dates", preparedAt: at },
  };
  const writes: string[] = [];
  page.on("request", request => {
    if (request.url().includes("/api/board") && request.method() !== "GET") writes.push(request.method());
  });
  await page.route("**/api/board", route => route.fulfill({ json: { ok: true, cards: [card] } }));
  await page.goto("/?mode=surface:navigator-chart-room");
  await page.getByRole("button", { name: "Inspect handoff", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Copy handoff for relay" }).click();
  await expect(dialog.getByText("Handoff copied for relay. Delivery is still pending.")).toBeVisible();
  const packet = await page.locator("html").getAttribute("data-copied-handoff");
  for (const field of ["Review proposal (draft)", "From: Planner", "To: Reviewer", "Requested action: Check dates", "Handoff ID: handoff-7", "Receipt marker: marker-7"]) {
    expect(packet).toContain(field);
  }
  await expect(dialog.getByText("Handoff · Prepared, unsent")).toBeVisible();
  await page.evaluate(() => {
    navigator.clipboard.writeText = async () => { throw new Error("Clipboard unavailable"); };
    document.execCommand = () => false;
  });
  await dialog.getByRole("button", { name: "Copy handoff for relay" }).click();
  await expect(dialog.getByRole("textbox", { name: "Relay text" })).toHaveValue(packet!);
  await expect(dialog.getByText("Copy failed. Select and copy the relay text below.")).toBeVisible();
  expect(writes).toEqual([]);
});

test("clearing human attention leaves an unresolved human dependency awaiting approval", async ({ page }) => {
  await prepareRoom(page, "navigator");
  const at = "2026-12-06T09:00:00Z";
  const task = {
    id: "funding", projectId: "room", familiarId: "navigator", title: "Funding release", status: "blocked",
    needsHuman: false, createdAt: at, updatedAt: at, labels: [], steps: [], links: [], github: [], asana: [],
    dependencies: [{ id: "review", kind: "human", state: "unresolved", origin: "human", label: "Budget decision", createdAt: at }],
    primaryBlockerId: "review", nextStep: { summary: "Review budget", requiresApproval: false, origin: "human", updatedAt: at },
  };
  await page.route("**/api/board", route => route.fulfill({ json: { ok: true, cards: [task] } }));
  await page.goto("/?mode=surface:navigator-chart-room");
  await page.locator('[data-step-id="funding"]').click();
  const inspector = page.getByRole("dialog", { name: "Step — Funding release" });
  await expect(inspector.getByText("Budget decision · Awaiting approval")).toBeVisible();
  await expect(inspector.getByText(/Approved — recorded by/)).toHaveCount(0);
});
