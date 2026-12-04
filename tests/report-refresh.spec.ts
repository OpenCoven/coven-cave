import { expect, test, type Locator, type Page } from "@playwright/test";

test.use({ serviceWorkers: "block" });

const familiar = { id: "sage", display_name: "Sage", role: "General", status: "active" };

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => { resolve = done; });
  return { promise, resolve };
}

async function seedReports(page: Page) {
  const time = new Date().toISOString();
  const session = {
    id: "sample-review", title: "Review a change", familiarId: "sage", status: "completed",
    project_root: "/fixture/report", created_at: time, updated_at: time, archived_at: null,
    harness: "codex", model: "fixture", runtime: "local", origin: "chat", exit_code: 0,
    attention: { state: "none", since: null, reason: null },
  };
  const responses: Record<string, unknown> = {
    "/api/familiars": { ok: true, familiars: [familiar] },
    "/api/sessions/list": { ok: true, sessions: [session] },
    "/api/memory": { ok: true, entries: [] },
    "/api/retro-runs": { ok: true, snapshot: { generatedAt: time, familiars: [], runs: [], summary: {
      totalRuns: 0, accepted: 0, reverted: 0, runningFamiliars: 0, familiarsWithData: 0,
      trackCounts: { synthesis: 0, prompt: 0, memory: 0 }, lastRun: null,
    } } },
  };
  await page.route("**/api/**", (route) => route.fulfill({ json: responses[new URL(route.request().url()).pathname] ?? { ok: false } }));
}

async function expectRefreshButton(page: Page, button: Locator) {
  await expect(button).toHaveAttribute("data-slot", "button");
  if (await page.evaluate(() => matchMedia("(pointer: coarse)").matches)) {
    // The portaled dialog scales into view. Measure its settled hit area.
    await expect.poll(async () => {
      const bounds = await button.boundingBox();
      return bounds ? Math.min(bounds.width, bounds.height) : 0;
    }).toBeGreaterThanOrEqual(44);
  }
}

test("Growth refresh keeps the last successful timestamp through a failed refresh and retries", async ({ page }) => {
  await seedReports(page);
  await page.goto("/dashboard/familiars/growth");
  const refresh = page.getByRole("button", { name: "Refresh familiar growth" });
  const updated = page.locator(".growth-hero__updated time");
  await expect(updated).toBeVisible();
  const previous = await updated.getAttribute("datetime");
  expect(previous).toBeTruthy();

  const pending = deferred();
  await page.route("**/api/memory", async (route) => {
    await pending.promise;
    await route.fulfill({ status: 503, json: { ok: false } });
  }, { times: 1 });
  try {
    await refresh.press("Enter");
    await expect(refresh).toBeDisabled();
  } finally {
    pending.resolve();
  }
  await expect(page.getByRole("alert").filter({ hasText: "HTTP 503" })).toBeVisible();
  await expect(updated).toHaveAttribute("datetime", previous!);
  await expect(page.getByRole("status").filter({ hasText: "Growth data refreshed." })).toHaveCount(0);
  await refresh.click();
  await expect(page.getByRole("status").filter({ hasText: "Growth data refreshed." })).toBeVisible();
  await expect(updated).not.toHaveAttribute("datetime", previous!);
  await expect(page.getByRole("alert").filter({ hasText: "HTTP 503" })).toHaveCount(0);
  await expectRefreshButton(page, refresh);
});

test("session trace refresh resumes after the last event and suppresses repeat requests", async ({ page }) => {
  await seedReports(page);
  const pending = deferred();
  const cursors: string[] = [];
  await page.route("**/api/sessions/sample-review/events?**", async (route) => {
    const cursor = new URL(route.request().url()).searchParams.get("afterSeq")!;
    cursors.push(cursor);
    if (cursor === "1") await pending.promise;
    const seq = Number(cursor) + 1;
    await route.fulfill({ json: { ok: true, events: [{
      id: "event-" + seq, seq, session_id: "sample-review", kind: seq === 1 ? "session.started" : "session.completed",
      payload_json: "{}", created_at: new Date().toISOString(),
    }] } });
  });
  await page.goto("/dashboard/familiars/sage/analytics");
  const opener = page.getByRole("button", { name: "Trace Review a change", exact: true }).first();
  await opener.focus();
  await opener.press("Enter");
  const dialog = page.getByRole("dialog");
  const refresh = dialog.getByRole("button", { name: "Refresh session trace" });
  await expect(dialog.getByText("session.started", { exact: true })).toBeVisible();
  try {
    await refresh.press("Enter");
    await expect(refresh).toBeDisabled();
    await expect(refresh).toHaveAttribute("aria-busy", "true");
    await page.keyboard.press("Enter");
  } finally {
    pending.resolve();
  }
  await expect(dialog.getByText("session.completed", { exact: true })).toBeVisible();
  await expect(dialog.getByRole("listitem")).toHaveCount(2);
  expect(cursors).toEqual(["0", "1"]);
  await expect(refresh).toBeEnabled();
  await expectRefreshButton(page, refresh);
  await page.keyboard.press("Escape");
  await expect(opener).toBeFocused();
});
