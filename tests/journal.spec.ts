import { expect, test, type Page, type Route } from "@playwright/test";

const today = (() => {
  const value = new Date();
  const pad = (part: number) => String(part).padStart(2, "0");
  return `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())}`;
})();

const longReflection = Array.from(
  { length: 45 },
  (_, index) => `Paragraph ${index + 1}: Sage kept the coven's memory coherent and reviewable.`,
).join("\n\n");

type JournalScenario = {
  schedulerOffline?: boolean;
  automation?: (route: Route) => Promise<void>;
  reflection?: string;
  reflectedBy?: string;
  dayStatus?: number;
  saveStatus?: number;
  saveError?: string;
  listResponses?: Array<{ status: number; delayMs?: number; error?: string }>;
};

type JournalState = JournalScenario & {
  listRequestCount: number;
  modified: string | null;
};

async function fulfillJournal(route: Route, scenario: JournalState) {
  const request = route.request();
  const url = new URL(request.url());
  if (request.method() === "POST") {
    const status = scenario.saveStatus ?? 200;
    if (status < 400) {
      const body = request.postDataJSON() as { reflection?: string; reflectedBy?: string };
      scenario.reflection = body.reflection ?? "";
      scenario.reflectedBy = body.reflectedBy ?? scenario.reflectedBy;
      scenario.modified = "2026-07-26T09:00:00.000Z";
    }
    return route.fulfill({
      status,
      json: status >= 400
        ? { ok: false, error: scenario.saveError ?? "Journal store unavailable." }
        : { ok: true, date: today, modified: scenario.modified },
    });
  }
  const date = url.searchParams.get("date");
  if (!date) {
    const response = scenario.listResponses?.[scenario.listRequestCount];
    scenario.listRequestCount += 1;
    if (response?.delayMs) {
      await new Promise((resolve) => setTimeout(resolve, response.delayMs));
    }
    if (response && response.status >= 400) {
      return route.fulfill({
        status: response.status,
        json: { ok: false, error: response.error ?? "Journal list unavailable." },
      });
    }
    return route.fulfill({
      json: {
        ok: true,
        days: scenario.reflection
          ? [{
              date: today,
              preview: scenario.reflection.slice(0, 80),
              reflectedBy: scenario.reflectedBy ?? "sage",
              modified: scenario.modified,
            }]
          : [],
      },
    });
  }
  if (url.searchParams.has("stats")) {
    return route.fulfill({
      json: {
        ok: true,
        date,
        stats: { covenOrigin: 3, externalRuntimes: 1, runtimeMemory: 2 },
        context: `${date}: Sage reviewed the day's memory.`,
        sources: [],
      },
    });
  }
  if ((scenario.dayStatus ?? 200) >= 400) {
    return route.fulfill({
      status: scenario.dayStatus,
      json: { ok: false, error: "Journal entry unavailable." },
    });
  }

  // Mirror the real route's familiar filter. Entries are per familiar, so a
  // day read names the familiar whose entry it wants; a read that carries the
  // active familiar "nova" for Sage's row would hide Sage's entry.
  const requestedFamiliar = url.searchParams.get("familiar");
  const reflectedBy = scenario.reflectedBy ?? "sage";
  const hiddenByScope = Boolean(requestedFamiliar && requestedFamiliar !== reflectedBy);
  return route.fulfill({
    json: {
      ok: true,
      date,
      exists: Boolean(scenario.reflection) && !hiddenByScope,
      entry: hiddenByScope
        ? { reflectedBy: null, generatedAt: null, reflection: "" }
        : {
            reflectedBy,
            generatedAt: "2026-07-26T08:00:00.000Z",
            reflection: scenario.reflection ?? "",
          },
      modified: scenario.reflection && !hiddenByScope ? scenario.modified : null,
    },
  });
}

async function gotoJournal(page: Page, scenario: JournalScenario = {}) {
  const state: JournalState = {
    ...scenario,
    listRequestCount: 0,
    modified: scenario.reflection ? "2026-07-26T08:00:00.000Z" : null,
  };
  await page.addInitScript(() => {
    window.localStorage.setItem("cave:onboarding:dismissed", "1");
    // The day rail deliberately includes entries written by every familiar.
    window.localStorage.setItem("cave:workspace:project-scope:v1", "null");
    window.localStorage.setItem("cave:workspace:familiar-scope-by-project:v1", JSON.stringify({ "__all-projects__": [] }));
  });
  await page.route("**/api/familiars**", (route) =>
    route.fulfill({
      json: {
        ok: true,
        familiars: [
          { id: "nova", display_name: "Nova", role: "Orchestrator", status: "active" },
          { id: "sage", display_name: "Sage", role: "Archivist", status: "active" },
        ],
      },
    }),
  );
  await page.route("**/api/daemon/status**", (route) =>
    route.fulfill({
      json: {
        running: false,
        availability: "offline",
        reason: "daemon offline",
        target: { mode: "local" },
      },
    }),
  );
  await page.route("**/api/onboarding/status**", (route) =>
    route.fulfill({ json: { ok: true, complete: true, steps: {}, tools: [] } }),
  );
  await page.route("**/api/sessions/list**", (route) => route.fulfill({ json: { ok: true, sessions: [] } }));
  await page.route("**/api/knowledge/collections**", (route) =>
    route.fulfill({ json: { ok: true, collections: [] } }),
  );
  await page.route("**/api/knowledge**", (route) => route.fulfill({ json: { ok: true, entries: [] } }));
  await page.route("**/api/memory", (route) => route.fulfill({ json: { ok: true, entries: [] } }));
  await page.route("**/api/grimoire/graph**", (route) =>
    route.fulfill({ json: { ok: true, graph: { nodes: [], edges: [] } } }),
  );
  // Automation mounts alongside the entry. It must not consume a response
  // reserved for the list race, regardless of effect/request ordering.
  await page.route(/\/api\/journal(?:\?|$)/, (route) => fulfillJournal(route, state));
  await page.route("**/api/journal/automation**", scenario.automation ?? ((route) =>
    route.fulfill(scenario.schedulerOffline ? { status: 503, json: { available: false, error: "Scheduler offline" } } : { json: { ok: true, available: true, routine: null } })),
  );
  await page.route("**/api/chat/generate/journal", (route) =>
    route.fulfill({
      status: 200,
      contentType: "text/event-stream",
      body: [
        'id: 1\ndata: {"kind":"assistant_chunk","text":"Generated reflection from Sage."}\n\n',
        'id: 2\ndata: {"kind":"done","sessionId":"journal-e2e","isError":false}\n\n',
      ].join(""),
    }),
  );

  await page.goto("/?mode=journal", { waitUntil: "domcontentloaded" });
  await expect(page.locator(".journal-list")).toBeVisible({ timeout: 45_000 });
  return state;
}

test.describe("Journal tab", () => {
  test("opens coven-wide entries and scrolls the full review surface", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    await gotoJournal(page, { reflection: longReflection, reflectedBy: "sage" });

    // Entries are per familiar: the pane opens on the active familiar's day,
    // and any familiar's row in the (unscoped) rail opens that familiar's entry.
    await page.locator(".journal-day").filter({ hasText: "Paragraph 1" }).first().click();
    await expect(page.locator(".journal-entry__reflection")).toContainText("Paragraph 45");
    const detail = page.locator(".journal-detail");
    const metrics = await detail.evaluate((element) => {
      const style = getComputedStyle(element);
      return {
        overflowY: style.overflowY,
        scrollHeight: element.scrollHeight,
        clientHeight: element.clientHeight,
      };
    });
    expect(metrics.overflowY).toBe("auto");
    expect(metrics.scrollHeight).toBeGreaterThan(metrics.clientHeight);
  });

  test("collapses and restores the journal day rail", async ({ page }) => {
    await gotoJournal(page, { reflection: "Sage reviewed the day's work.", reflectedBy: "sage" });

    const rail = page.locator(".journal-list__rail");
    await page.getByRole("button", { name: "Collapse journal entries" }).click();
    await expect(rail).toHaveAttribute("data-collapsed", "true");
    await expect.poll(async () => (await rail.boundingBox())?.width ?? Number.POSITIVE_INFINITY).toBeLessThan(80);

    await page.goto("/?mode=journal", { waitUntil: "domcontentloaded" });
    await expect(page.getByRole("button", { name: "Expand journal entries" })).toBeVisible({ timeout: 45_000 });
    await page.getByRole("button", { name: "Expand journal entries" }).click();
    await expect(rail).not.toHaveAttribute("data-collapsed", "true");
    await expect.poll(async () => (await rail.boundingBox())?.width ?? 0).toBeGreaterThan(200);
  });

  test("shows a retryable error instead of stale or endless loading content", async ({ page }) => {
    await gotoJournal(page, { dayStatus: 503 });

    await expect(page.locator(".journal-detail .ui-error-state")).toContainText("Couldn't load this journal entry");
    await expect(
      page
        .getByRole("region", { name: "Journal entry" })
        .getByRole("button", { name: "Retry" }),
    ).toBeVisible();
  });

  test("does not announce generation success when the journal save fails", async ({ page }) => {
    await gotoJournal(page, {
      saveStatus: 503,
      saveError: "Journal store unavailable.",
    });

    await page.getByRole("button", { name: "Collapse journal entries" }).click();
    await page.locator(".journal-detail").getByRole("button", { name: "Generate today's entry" }).click();
    // The failure reads as a retryable error card; the raw message stays
    // available under Details.
    const genError = page.locator(".journal-detail .journal-gen-error");
    await expect(genError).toContainText("Journal store unavailable.");
    await expect(genError.getByRole("button", { name: "Retry" })).toBeVisible();
    await expect(page.getByText("Reflection generated.")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Expand journal entries" })).toBeVisible();
  });

  test("persists a generated reflection and reloads it from the journal API", async ({ page }) => {
    await gotoJournal(page);

    await page.locator(".journal-entry-gen").click();

    await expect(page.locator(".journal-entry__reflection")).toContainText("Generated reflection from Sage.");
    await expect(page.locator(".journal-day")).toContainText("Generated reflection from Sage.");
  });

  test("retries a failed day request", async ({ page }) => {
    const state = await gotoJournal(page, { dayStatus: 503 });
    await expect(page.locator(".journal-detail .ui-error-state")).toContainText("Couldn't load this journal entry");

    state.dayStatus = 200;
    await page.locator(".journal-detail").getByRole("button", { name: "Retry" }).click();

    await expect(page.locator(".journal-detail .ui-empty-state")).toContainText(/hasn't reflected on this day yet/);
  });

  test("drops a stale list failure after a newer post-generation refresh", async ({ page }) => {
    await gotoJournal(page, {
      listResponses: [{ status: 503, delayMs: 1_500, error: "Obsolete list failure." }],
    });

    await page.locator(".journal-entry-gen").click();
    await expect(page.locator(".journal-day")).toContainText("Generated reflection from Sage.");

    await page.waitForTimeout(1_700);
    await expect(page.getByText("Obsolete list failure.")).toHaveCount(0);
    await expect(page.locator(".journal-entry__reflection")).toContainText("Generated reflection from Sage.");
  });
});

test("unavailable schedules keep retry in view and reveal full-width diagnostics", async ({ page }) => {
  await gotoJournal(page, { schedulerOffline: true });
  const schedule = page.locator(".journal-auto");
  const disclosure = schedule.getByRole("button", { name: "Technical details" });
  await expect(disclosure).toHaveAttribute("aria-expanded", "false");
  await disclosure.click();
  await expect(schedule.locator("code")).toContainText("Scheduler offline");
  for (const width of [1450, 740, 390]) {
    await page.setViewportSize({ width, height: 900 });
    const reveal = await schedule.locator(".journal-details").boundingBox();
    const row = await schedule.locator(".journal-auto__degraded").boundingBox();
    expect(reveal && row && Math.abs(reveal.width - row.width) < 2).toBeTruthy();
    await expect(schedule.getByRole("button", { name: "Retry" })).toBeVisible();
  }
});

test("Journal announces a missing entry and verifies a retry without accepting the previous run", async ({ page }) => {
  const reason = "failed: the journal-context.sh command needed approval and did not run; nothing written";
  await page.setViewportSize({ width: 390, height: 850 });
  let retry = false;
  let reads = 0;
  const startedAt = new Date().toISOString();
  await gotoJournal(page, {
    reflection: "Previously saved reflection",
    automation: async (route) => {
      if (route.request().method() === "POST") {
        expect(route.request().postDataJSON().action).toBe("run");
        retry = true;
        return route.fulfill({ json: { ok: true, run: { runId: "retry" } } });
      }
      const written = retry && ++reads > 2;
      return route.fulfill({ json: {
        ok: true, available: true,
        routine: { id: "journal", status: "ACTIVE", hour: 8, minute: 0 },
        lastRun: { id: written ? "retry" : "previous", startedAt, status: written ? "succeeded" : "failed" },
        lastRunEntry: { date: today, written },
        lastRunFailure: written ? null : { kind: "other", message: reason, hint: "Review the approval request in the session before choosing Run now." },
      } });
    },
  });
  const card = page.getByRole("region", { name: "Daily schedule" });
  const failure = card.getByRole("status").filter({ hasText: reason });
  await expect(failure).toContainText("Review the approval request in the session before choosing Run now.");
  const message = await failure.getByText(reason, { exact: false }).boundingBox();
  const guidance = await failure.getByText("Review the approval request", { exact: false }).boundingBox();
  expect(message && guidance && message.y + message.height <= guidance.y).toBeTruthy();
  expect(await failure.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
  await expect(card.locator("[data-run-status]")).toHaveText("Failed");
  const run = card.getByRole("button", { name: "Run now" });
  await run.click();
  await expect(run).toBeDisabled();
  await expect(card.locator("[data-run-status]")).toHaveText("Succeeded", { timeout: 15_000 });
  await expect(card.getByText(reason, { exact: false })).toHaveCount(0);
  await expect(run).toBeEnabled();
  await expect(page.locator(".journal-day").filter({ hasText: "Previously saved reflection" })).toBeVisible();
});
