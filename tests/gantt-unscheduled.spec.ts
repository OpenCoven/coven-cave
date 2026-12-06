import { expect, test } from "@playwright/test";
import { installCompletedFirstUse } from "./fixtures/first-use";

test("undated tasks can be scheduled directly from an empty or populated timeline", async ({ page }) => {
  const familiar = { id: "nova", display_name: "Nova", status: "active", harness: "codex" };
  await page.context().addCookies([{ name: "cave_onboarding_dismissed", value: "1", domain: "127.0.0.1", path: "/" }]);
  await installCompletedFirstUse(page, { project: { id: "e2e-project", name: "Workspace", root: "/workspace" }, familiarIds: ["nova"], actingFamiliarId: "nova" });
  await page.route("**/api/familiars**", route => route.fulfill({ json: { ok: true, familiars: [familiar] } }));
  const cards = ["Prepare notes", "Review notes"].map((title, i) => ({
    id: "undated-" + i, title, notes: "", status: "backlog", lifecycle: "todo", priority: "medium",
    projectId: "e2e-project", familiarId: "nova", sessionId: null, cwd: null, links: [], github: [], asana: [],
    labels: [], dependencies: [], steps: [], nextStep: null, primaryBlockerId: null, retryCount: 0, maxRetries: 3,
    startDate: null as string | null, endDate: null as string | null,
    createdAt: "2026-10-20T12:00:00.000Z", updatedAt: "2026-10-20T12:00:00.000Z",
  }));
  await page.route("**/api/board", route => route.fulfill({ json: { ok: true, cards } }));
  await page.route("**/api/board/undated-*", async route => {
    const card = cards.find(entry => route.request().url().endsWith("/" + entry.id))!;
    if (route.request().method() === "PATCH") Object.assign(card, route.request().postDataJSON());
    await route.fulfill({ json: { ok: true, card } });
  });
  await page.addInitScript(() => {
    localStorage.setItem("cave:onboarding:dismissed", "1");
    localStorage.setItem("cave:first-use:suppressed", "1");
  });
  await page.goto("/?mode=board", { waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: "Timeline view" }).click();
  for (const [i, card] of cards.entries()) {
    const remaining = cards.length - i;
    const tray = page.getByRole("region", { name: remaining + (remaining === 1 ? " task" : " tasks") + " without dates" });
    await expect(tray.getByRole("button", { name: card.title })).toBeVisible();
    await expect(tray.getByRole("button", { name: /^(show|hide)/i })).toHaveCount(0);
    await tray.getByRole("button", { name: "This week" }).first().click();
    await expect.poll(() => card.startDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(card.endDate).toBeTruthy();
  }
  await expect(page.getByRole("region", { name: /without dates/ })).toHaveCount(0);
});
