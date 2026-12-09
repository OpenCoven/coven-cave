import { expect, test, type Page } from "@playwright/test";
import { installCompletedFirstUse } from "./fixtures/first-use";

async function openJobs(page: Page) {
  await page.context().addCookies([{ name: "cave_onboarding_dismissed", value: "1", domain: "127.0.0.1", path: "/" }]);
  await installCompletedFirstUse(page, {
    project: { id: "workspace", name: "Workspace", root: "/tmp/routines-workspace" },
    familiarIds: ["nova", "sage"], actingFamiliarId: "nova", seedWorkspaceScope: true,
  });
  await page.addInitScript(() => {
    localStorage.setItem("cave:onboarding:dismissed", "1");
    localStorage.setItem("cave:shell:right-chat-open", "0");
  });
  await page.route(/\/api\/inbox(\?.*)?$/, route => route.fulfill({ json: { ok: true, items: [] } }));
  await page.route("**/api/milestones", route => route.fulfill({ json: { ok: true, awarded: [] } }));
  const familiars = ["Nova", "Sage"].map(display_name => ({
    id: display_name.toLowerCase(), display_name, role: "Coding familiar", status: "active", icon: "ph:sparkle-fill",
  }));
  await page.route("**/api/familiars**", route => route.fulfill({ json: { ok: true, familiars } }));
  const job = {
    id: "workspace-check", name: "Workspace check-in", kind: "cron", status: "ACTIVE",
    rrule: "RRULE:FREQ=DAILY;BYHOUR=11;BYMINUTE=30", scheduleHuman: "Daily at 11:30", prompt: "Check the workspace.",
    model: null, reasoningEffort: null, executionEnvironment: null, skillPath: null, cwds: [], tags: [], familiars: ["nova"],
  };
  await page.route("**/api/codex-automations**", route => route.fulfill({
    json: new URL(route.request().url()).pathname.endsWith("/runs") ? { ok: true, runs: [] } : { ok: true, automations: [job] },
  }));
  await page.route("**/api/codex-automation-last-runs**", route => route.fulfill({ json: { ok: true, runs: {} } }));
  await page.route("**/api/coven-automation-*", route => route.fulfill({ json: { kind: "unavailable" } }));
  await page.goto("/?mode=inbox", { waitUntil: "domcontentloaded" });
  await page.getByRole("tab", { name: "Scheduled jobs" }).click();
}

for (const width of [1440, 390]) {
  test(`scheduled jobs keep their filters, status and cadence reachable at ${width}px`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 820 });
    await openJobs(page);
    const scopes = page.getByRole("group", { name: "Filter jobs by familiar" });
    const nova = scopes.getByRole("button", { name: /^Nova/ });
    const note = page.getByRole("note").filter({ hasText: "Live run status is unavailable." });
    const row = page.getByRole("listitem").filter({ has: page.getByRole("button", { name: "Open Workspace check-in details", exact: true }) });
    await expect(note).toBeVisible();
    await expect(row.getByText("Daily at 11:30")).toBeVisible();
    await expect(row.getByRole("img", { name: "Not verified" })).toBeVisible();
    await expect(row).not.toHaveClass(/rituals-cron-row--paused/);
    const toolbar = page.locator(".rituals-crons-header");
    const search = toolbar.getByRole("searchbox");
    const create = toolbar.getByRole("button", { name: "New job" });
    const focus = toolbar.locator(".rituals-search-actions button").last();
    const boxes = await Promise.all([search, create, focus].map(control => control.boundingBox()));
    const centres = boxes.map(box => box!.y + box!.height / 2);
    expect(Math.max(...centres) - Math.min(...centres)).toBeLessThan(2);
    const before = await note.boundingBox();
    await nova.hover();
    await nova.focus();
    await expect(nova).toBeFocused();
    const chip = await nova.boundingBox();
    expect(chip!.y + chip!.height).toBeLessThanOrEqual(before!.y);
    expect((await note.boundingBox())!.y).toBe(before!.y);
    await nova.press("Enter");
    await expect(nova).toHaveAttribute("aria-pressed", "true");
    await search.fill("missing job");
    await expect(scopes).toBeVisible();
    await page.getByRole("button", { name: "Clear filters", exact: true }).click();
    await expect(search).toBeFocused();
    await expect(search).toHaveValue("");
    await expect(scopes.getByRole("button", { name: /^All familiars/ })).toHaveAttribute("aria-pressed", "true");
    await expect(row).toBeVisible();
    await page.emulateMedia({ reducedMotion: "reduce" });
    for (const [theme, mode] of [["coven", "dark"], ["coven", "light"], ["claymorphism", "dark"]]) {
      await page.evaluate(([theme, mode]) => {
        document.documentElement.dataset.theme = theme;
        document.documentElement.dataset.mode = mode;
      }, [theme, mode]);
      await expect(row.getByText("Daily at 11:30")).toBeVisible();
      await page.screenshot({ animations: "disabled", path: testInfo.outputPath(`jobs-${width}-${theme}-${mode}.png`) });
    }
  });
}
