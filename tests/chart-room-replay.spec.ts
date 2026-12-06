import { expect, test, type Page } from "@playwright/test";
import { installCompletedFirstUse } from "./fixtures/first-use";
import type { ProjectReplay, ReplayStep } from "../src/lib/chart-room-replay";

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
    dependencies: [{
      id: "approval", kind: "task", state: "unresolved", taskId: review.id,
      primary: true, label: "Proposal review", evidence: null,
    }],
  };
  const stream: ProjectReplay = {
    projectId: "room", epoch: "synthetic-history",
    baseline: { sequence: 0, at, steps: [review] },
    changes: [{ sequence: 1, at, steps: [submit] }],
  };
  let gap = true;
  await page.route("**/api/board", route => route.fulfill({ json: { ok: true, cards: [] } }));
  await page.route("**/api/board/replay?project=room", route => route.fulfill({
    json: { stream: gap ? { ...stream, changes: [{ ...stream.changes[0], sequence: 2 }] } : stream },
  }));
  await page.goto("/?mode=surface:navigator-chart-room");
  await page.getByRole("button", { name: "Replay", exact: true }).click();
  const replay = page.getByRole("region", { name: "Chart Room replay" });
  await replay.getByRole("combobox", { name: "Project", exact: true }).selectOption("room");
  await expect(replay.getByRole("alert")).toContainText("history has a gap");
  await expect(replay.getByRole("slider")).toHaveCount(0);
  gap = false;
  await replay.getByRole("button", { name: "Retry history" }).click();
  const picker = replay.getByLabel("Inspect a step");
  await picker.selectOption(submit.id);
  const schedule = replay.getByLabel("Recorded schedule");
  await expect(schedule.locator("time")).toHaveText(["2026-12-16", "2027-01-13"]);
  await replay.getByRole("button", { name: "Inspect prerequisite · Review proposal" }).press("Enter");
  await expect(picker).toBeFocused();
  await expect(picker).toHaveValue(review.id);
  await expect(schedule).toHaveCount(0);
  await replay.getByText("Dependent tasks (1)").press("Enter");
  await page.keyboard.press("Tab");
  await expect(replay.getByRole("button", { name: submit.title })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(picker).toHaveValue(submit.id);
  await expect(picker).toBeFocused();
  await expect(replay.locator("output")).toContainText("Revision 1");
});
