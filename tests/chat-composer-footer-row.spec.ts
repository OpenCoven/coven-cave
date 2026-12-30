import { expect, test, type Page } from "@playwright/test";
import { contextButton } from "./fixtures/composer-context";

// #7312: the message box has one row of controls on desktop. The project and
// model are one button in it, and Create task sits before Send. A second row
// appears only for linked work. #6014 and #5954: nothing in the row wraps, at
// any width the desktop layout is used.

const SESSION_ID = "composer-footer-row";
const ISO = "2026-10-15T10:00:00.000Z";
const PROJECT_ROOT = "/repo";

/** Returns a way to change the linked task the server answers with. */
async function openChat(page: Page, task: object | null = null, inputTokens = 90_000) {
  await page.addInitScript(() => {
    localStorage.setItem("cave:onboarding:dismissed", "1");
    localStorage.setItem("cave:active-familiar", "nova");
    localStorage.setItem("cave:familiar:nova:last-surface", "chat");
    localStorage.setItem("cave:shell:nav-open", "0");
    localStorage.setItem("cave:shell:nav-open:source", "user");
    localStorage.setItem("cave:chat-rail:open", "true");
  });
  await page.route("**/api/familiars**", (route) => route.fulfill({
    json: { ok: true, familiars: [{ id: "nova", display_name: "Nova", role: "Orchestrator", status: "active", icon: "ph:sparkle-fill" }] },
  }));
  await page.route("**/api/projects**", (route) => route.fulfill({
    json: { ok: true, projects: [{ id: "p1", name: "River Oaks", root: PROJECT_ROOT, access: "write" }] },
  }));
  await page.route("**/api/sessions/list**", (route) => route.fulfill({
    json: { ok: true, sessions: [{
      id: SESSION_ID, title: "Footer row", familiarId: "nova", status: "idle",
      project_root: PROJECT_ROOT, harness: "codex", model: "openai/gpt-6-astra",
      runtime: `local:${PROJECT_ROOT}`, exit_code: null, archived_at: null,
      created_at: ISO, updated_at: ISO,
    }] },
  }));
  await page.route("**/api/chat/model-state**", (route) => route.fulfill({
    json: { ok: true, state: {
      familiarId: "nova", runtime: null, harness: "codex", effectiveModel: "openai/gpt-6-astra",
      source: "session", applicationState: "saved", reason: "e2e",
    } },
  }));
  await page.route("**/api/chat/conversation/**", (route) => route.fulfill({
    json: {
      ok: true,
      context: { task, tasks: task ? [task] : [], github: [] },
      conversation: {
        familiarId: "nova",
        activeLeafId: "answer",
        turns: [
          { id: "request", parentId: null, role: "user", text: "Plan the next step", createdAt: ISO },
          { id: "answer", parentId: "request", role: "assistant", text: "Here is the plan.", createdAt: ISO, usage: { inputTokens, outputTokens: 900 } },
        ],
      },
    },
  }));
  await page.goto(`/?mode=chat#chat-${SESSION_ID}`, { waitUntil: "domcontentloaded" });
  await expect(contextButton(page.getByTestId("chat-main"))).toBeVisible({ timeout: 45_000 });
  return (next: object) => { task = next; };
  await expect(page.locator(".shell-frame")).toHaveAttribute("data-settled", "");
}

for (const [name, inputTokens] of [["with room left in the context", 90_000], ["with the context filling", 150_000], ["with the context nearly full", 195_000]] as const) {
  test(`every control shares one row and nothing overlaps, ${name}`, async ({ page, isMobile }) => {
    test.skip(isMobile, "desktop message box");
    await page.setViewportSize({ width: 1440, height: 800 });
    await openChat(page, null, inputTokens);
    const panel = page.locator(".cave-composer-panel").first();
    await expect(contextButton(panel)).toHaveAccessibleName("Project and model: River Oaks · Full, Codex, openai/gpt-6-astra");
    await expect(panel.locator(".cave-composer-footer-band")).toHaveCount(0);
    await expect(panel.locator(".cave-composer-edge-actions button")).toHaveCount(0);
    const meter = panel.locator(".cave-composer-context-meter");
    await expect(meter).toHaveAttribute("data-level", inputTokens > 180_000 ? "high" : inputTokens > 100_000 ? "warn" : "ok");

    const widths: number[] = [];
    for (const width of [1440, 1340, 1280, 1220, 1180, 1140, 1100, 1060, 1040, 1020, 900, 800]) {
      await page.setViewportSize({ width, height: 800 });
      await expect.poll(() => page.evaluate(() => innerWidth)).toBe(width);
      const row = await panel.evaluate((element) => {
        const parts = [...element.querySelectorAll(".cave-composer-tools-tab, .hc-modes, .cave-context-button, .cave-composer-context-meter, .cave-chat-linked-chip--create-task, .cave-composer-submit-row > button, .composer-enhance-control")]
          .filter((part) => part.getClientRects().length > 0 && !part.parentElement!.closest(".composer-enhance-control"));
        const boxes = parts.map((part) => part.getBoundingClientRect());
        const controls = element.querySelector(".cave-composer-control-row")!.getBoundingClientRect();
        const middles = boxes.map((box) => box.top + box.height / 2);
        return {
          width: Math.round(controls.width),
          oneRow: Math.max(...middles) - Math.min(...middles) <= 4,
          overlaps: boxes.flatMap((a, i) => boxes.slice(i + 1).filter((b) => a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1).map(() => parts[i]!.className)),
          outside: boxes.filter((box) => box.left < controls.left - 1 || box.right > controls.right + 1).length,
          access: element.querySelector(".cave-context-button__access")!.getClientRects().length > 0,
          project: element.querySelector(".cave-context-button__project")!.clientWidth >= 19,
        };
      });
      widths.push(row.width);
      expect(row, `at ${width}px`).toMatchObject({ overlaps: [], outside: 0, access: true, project: true });
      // A filling context stays in view, so its row may wrap a little sooner.
      if (row.width > (inputTokens > 100_000 ? 608 : 544)) expect(row.oneRow, `one row at ${width}px`).toBe(true);
      if (inputTokens > 100_000) await expect(meter).toBeVisible();
    }
    expect(Math.min(...widths), "the narrowest rows were measured").toBeLessThan(570);
    expect(Math.max(...widths)).toBeGreaterThan(900);
  });
}

test("a linked task gets its own row, and Create task leaves the first", async ({ page, isMobile }) => {
  test.skip(isMobile, "phones keep the task on the panel's edge");
  await openChat(page, { id: "t1", title: "Ship the importer", status: "running", priority: "high" });
  const panel = page.locator(".cave-composer-panel").first();
  await expect(panel.locator(".cave-composer-footer-band").getByRole("button", { name: /^Ship the importer/ })).toBeVisible();
  await expect(panel.locator(".cave-composer-submit-row").getByRole("button", { name: "Create a task from this conversation" })).toHaveCount(0);
  await expect(contextButton(panel.locator(".cave-composer-control-row"))).toBeVisible();
});

test("creating a task by keyboard moves focus to it", async ({ page, isMobile }) => {
  test.skip(isMobile, "phones have no Create task button in the message box");
  const link = await openChat(page);
  const card = { id: "t9", title: "Plan the next step", status: "backlog", priority: "medium", notes: "", labels: [], steps: [], links: [], github: [], endDate: null };
  await page.route("**/api/board**", (route) => {
    if (route.request().method() !== "POST") return route.fulfill({ json: { ok: true, cards: [] } });
    link(card);
    return route.fulfill({ json: { ok: true, card } });
  });
  const panel = page.locator(".cave-composer-panel").first();
  await panel.getByRole("button", { name: "Create a task from this conversation" }).press("Enter");
  const created = panel.locator(".cave-composer-footer-band").getByRole("button", { name: /^Plan the next step/ });
  await expect(created).toBeVisible();
  await expect(created).toBeFocused();
});
