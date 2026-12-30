import { expect, test } from "@playwright/test";
import { installCompletedFirstUse } from "./fixtures/first-use";

test.beforeEach(async ({ page }) => {
  await installCompletedFirstUse(page, {
    project: { id: "project-repo", name: "repo", root: "/repo" },
    familiarIds: ["nova"],
    actingFamiliarId: "nova",
    harness: "claude",
  });
});

// #5572: a closed turn-activity disclosure mounts no tool groups, a collapsed
// tool group mounts no tool cards, and a collapsed tool card mounts no body. Each SyntaxBlock detects a
// language and highlights on mount, and a long thread carries thousands of
// collapsed cards, so the body (input, output, edit diff) mounts on first open
// and stays mounted after that.

const ISO = new Date().toISOString();
const OUTPUT_MARKER = "lazy-tool-output-marker-5572";
const DIFF_MARKER = "lazy-edit-diff-marker-5572";

test("turn activity, tool groups and tool cards mount only once opened (#5572)", async ({ page }) => {
  await page.addInitScript(() => {
    window.localStorage.setItem("cave:active-familiar", "nova");
    window.localStorage.setItem("cave:onboarding:dismissed", "1");
  });
  await page.route("**/api/familiars**", (route) =>
    route.fulfill({ json: { ok: true, familiars: [{ id: "nova", display_name: "Nova", role: "Orchestrator", status: "active", icon: "ph:sparkle-fill" }] } }),
  );
  // A registered project, so the first-project gate doesn't cover the chat.
  await page.route("**/api/projects**", (route) =>
    route.fulfill({
      json: { ok: true, projects: [{ id: "project-repo", name: "repo", root: "/repo", createdAt: ISO, updatedAt: ISO }] },
    }),
  );
  await page.route("**/api/sessions/list**", (route) =>
    route.fulfill({
      json: {
        ok: true,
        sessions: [{
          id: "tools-1", title: "Tool cards", status: "completed", origin: "chat", project_root: "/repo",
          harness: "claude", familiarId: "nova", exit_code: 0, archived_at: null,
          created_at: ISO, updated_at: ISO, attention: { state: "none", since: null, reason: null },
        }],
      },
    }),
  );
  await page.route("**/api/chat/conversation/**", (route) => route.fulfill({
    json: {
      ok: true,
      context: { task: null, github: [] },
      conversation: {
        familiarId: "nova",
        activeLeafId: "t2",
        turns: [
          { id: "t1", parentId: null, role: "user", text: "Run the checks", createdAt: ISO },
          {
            id: "t2",
            parentId: "t1",
            role: "assistant",
            text: "The checks ran.",
            createdAt: ISO,
            tools: [
              {
                id: "tool-bash",
                name: "Bash",
                status: "ok",
                durationMs: 40,
                input: JSON.stringify({ command: "pnpm test" }),
                output: `${OUTPUT_MARKER}\nall green`,
              },
              {
                id: "tool-edit",
                name: "Edit",
                status: "ok",
                durationMs: 20,
                input: JSON.stringify({ file_path: "/repo/a.ts", old_string: "a", new_string: DIFF_MARKER }),
              },
            ],
          },
        ],
      },
    },
  }));

  await page.goto("/#chat-tools-1", { waitUntil: "domcontentloaded" });
  // Scoped to the primary chat panel: an unscoped query also matches the
  // hidden auxiliary panel's copy of the transcript.
  const main = page.getByTestId("chat-main");
  await expect(main.getByText("The checks ran.")).toBeVisible({ timeout: 45_000 });

  // A finished turn's activity disclosure starts closed and mounts nothing.
  const activity = main.locator(".streaming-turn-activity").first();
  await expect(activity).toBeVisible();
  await expect(main.locator(".cave-tool-group")).toHaveCount(0);
  await activity.locator(":scope > .ui-disclosure__header > button[aria-expanded]").click();

  // The turn's collapsed tool group mounts no tool cards until it is opened.
  const group = main.locator(".cave-tool-group").first();
  await expect(group).toBeVisible();
  // (Edit cards render inline outside the group by design; they stay compact
  // summaries until opened, checked below.)
  await expect(main.locator(".cave-tool-block:not(.cave-edit-card)")).toHaveCount(0);
  await group.locator(":scope > .ui-disclosure__header > button[aria-expanded]").click();

  const bash = main.locator(".cave-tool-block").filter({ has: page.locator("button.ui-disclosure__trigger", { hasText: "Run pnpm test" }) }).first();
  const edit = main.locator(".cave-tool-block.cave-edit-card").first();
  await expect(bash).toBeVisible();
  await expect(edit).toBeVisible();
  // Closed: no body in the DOM at all, not merely hidden.
  await expect(bash.locator(".tool-card")).toHaveCount(0);
  await expect(edit.locator(".tool-card")).toHaveCount(0);
  await expect(main.getByText(OUTPUT_MARKER)).toHaveCount(0);

  await bash.locator(":scope > .ui-disclosure__header > button.ui-disclosure__trigger").click();
  await expect(bash.getByText(OUTPUT_MARKER)).toBeVisible();

  // Closing keeps the body mounted, so re-opening doesn't highlight again.
  await bash.locator(":scope > .ui-disclosure__header > button.ui-disclosure__trigger").click();
  await expect(bash.locator(".tool-card")).not.toHaveCount(0);

  await edit.locator(":scope > .ui-disclosure__header > button.ui-disclosure__trigger").click();
  await expect(edit.locator(".tool-card").first()).toBeVisible();
  await expect(edit.getByText(DIFF_MARKER).first()).toBeVisible();
});

// #5581: an older tool output arrives omitted (only its length), and the card
// fetches it when opened, with a Retry after a failed fetch.
test("an omitted tool output loads when its card opens, with Retry on failure (#5581)", async ({ page }) => {
  const ISO_NOW = new Date().toISOString();
  const FULL = "omitted-output-marker-5581 full body";
  await page.addInitScript(() => {
    window.localStorage.setItem("cave:active-familiar", "nova");
    window.localStorage.setItem("cave:onboarding:dismissed", "1");
  });
  await page.route("**/api/familiars**", (route) =>
    route.fulfill({ json: { ok: true, familiars: [{ id: "nova", display_name: "Nova", role: "Orchestrator", status: "active", icon: "ph:sparkle-fill" }] } }),
  );
  await page.route("**/api/projects**", (route) =>
    route.fulfill({ json: { ok: true, projects: [{ id: "project-repo", name: "repo", root: "/repo", createdAt: ISO_NOW, updatedAt: ISO_NOW }] } }),
  );
  await page.route("**/api/sessions/list**", (route) =>
    route.fulfill({
      json: {
        ok: true,
        sessions: [{
          id: "tools-2", title: "Omitted output", status: "completed", origin: "chat", project_root: "/repo",
          harness: "claude", familiarId: "nova", exit_code: 0, archived_at: null,
          created_at: ISO_NOW, updated_at: ISO_NOW, attention: { state: "none", since: null, reason: null },
        }],
      },
    }),
  );
  let outputRequests = 0;
  const conversationUrls: string[] = [];
  await page.route("**/api/chat/conversation/**", (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith("/tool-output")) {
      outputRequests += 1;
      expect(url.searchParams.get("toolId")).toBe("tool-old");
      return outputRequests === 1
        ? route.fulfill({ status: 503, json: { ok: false, error: "unavailable" } })
        : route.fulfill({ json: { ok: true, output: FULL } });
    }
    conversationUrls.push(url.search);
    return route.fulfill({
      json: {
        ok: true,
        context: { task: null, github: [] },
        conversation: {
          familiarId: "nova",
          activeLeafId: "t2",
          turns: [
            { id: "t1", parentId: null, role: "user", text: "Show the old output", createdAt: ISO_NOW },
            {
              id: "t2", parentId: "t1", role: "assistant", text: "Here it is.", createdAt: ISO_NOW,
              tools: [{ id: "tool-old", name: "Bash", status: "ok", durationMs: 5, input: JSON.stringify({ command: "cat log" }), outputChars: FULL.length }],
            },
          ],
        },
      },
    });
  });

  await page.goto("/#chat-tools-2", { waitUntil: "domcontentloaded" });
  const main = page.getByTestId("chat-main");
  await expect(main.getByText("Here it is.")).toBeVisible({ timeout: 45_000 });
  expect(conversationUrls.some((search) => search.includes("toolOutputs=recent"))).toBe(true);
  expect(outputRequests).toBe(0);

  await main.locator(".streaming-turn-activity").first().locator(":scope > .ui-disclosure__header > button[aria-expanded]").click();
  await main.locator(".cave-tool-group").first().locator(":scope > .ui-disclosure__header > button[aria-expanded]").click();
  const card = main.locator(".cave-tool-block").filter({ has: page.locator("button.ui-disclosure__trigger", { hasText: "Run cat log" }) }).first();
  await card.locator(":scope > .ui-disclosure__header > button.ui-disclosure__trigger").click();

  // The first fetch fails: the card says so and offers Retry.
  await expect(card.getByRole("alert")).toContainText("Couldn't load this output.");
  const retry = card.getByRole("button", { name: "Retry" });
  await retry.focus();
  await expect(retry).toBeFocused();
  await retry.press("Enter");
  await expect(card.getByText(FULL)).toBeVisible();
  expect(outputRequests).toBe(2);
});

test("a saved chat says when a request or result was held back (#6064)", async ({ page }) => {
  const HELD_BACK = "[tool payload omitted: disclosure limit exceeded]";
  await page.addInitScript(() => {
    window.localStorage.setItem("cave:active-familiar", "nova");
    window.localStorage.setItem("cave:onboarding:dismissed", "1");
  });
  await page.route("**/api/familiars**", (route) =>
    route.fulfill({ json: { ok: true, familiars: [{ id: "nova", display_name: "Nova", role: "Orchestrator", status: "active", icon: "ph:sparkle-fill" }] } }),
  );
  await page.route("**/api/projects**", (route) =>
    route.fulfill({ json: { ok: true, projects: [{ id: "project-repo", name: "repo", root: "/repo", createdAt: ISO, updatedAt: ISO }] } }),
  );
  await page.route("**/api/sessions/list**", (route) =>
    route.fulfill({
      json: {
        ok: true,
        sessions: [{
          id: "tools-3", title: "Held back", status: "completed", origin: "chat", project_root: "/repo",
          harness: "claude", familiarId: "nova", exit_code: 0, archived_at: null,
          created_at: ISO, updated_at: ISO, attention: { state: "none", since: null, reason: null },
        }],
      },
    }),
  );
  await page.route("**/api/chat/conversation/**", (route) => route.fulfill({
    json: {
      ok: true,
      context: { task: null, github: [] },
      conversation: {
        familiarId: "nova",
        activeLeafId: "t2",
        turns: [
          { id: "t1", parentId: null, role: "user", text: "Read the log", createdAt: ISO },
          {
            id: "t2", parentId: "t1", role: "assistant", text: "The log was long.", createdAt: ISO,
            tools: [
              { id: "tool-both", name: "Bash", status: "ok", durationMs: 40, input: HELD_BACK, output: HELD_BACK },
              { id: "tool-none", name: "Read", status: "ok", durationMs: 20, input: JSON.stringify({ file_path: "/repo/a.ts" }) },
            ],
          },
        ],
      },
    },
  }));

  await page.goto("/#chat-tools-3", { waitUntil: "domcontentloaded" });
  const main = page.getByTestId("chat-main");
  await expect(main.getByText("The log was long.")).toBeVisible({ timeout: 45_000 });
  await main.locator(".streaming-turn-activity > .ui-disclosure__header > button[aria-expanded]").first().click();
  for (const group of await main.locator(".cave-tool-group > .ui-disclosure__header > button[aria-expanded=false]").all()) await group.click();

  const heldBack = main.locator(".cave-tool-block").filter({ hasText: "Result not shown" });
  await expect(heldBack).toHaveCount(1);
  await heldBack.locator(":scope > .ui-disclosure__header > button.ui-disclosure__trigger").click();
  await expect(heldBack.getByRole("region", { name: "Result", exact: true })).toHaveText("This result is too large to check for private details, so Cave doesn’t show it.");
  await expect(heldBack.getByRole("region", { name: "Request", exact: true })).toContainText("This request is too large to check for private details, so Cave doesn’t show it.");

  // A call that really reported nothing still says so.
  const none = main.locator(".cave-tool-block").filter({ hasText: "a.ts" });
  await none.locator(":scope > .ui-disclosure__header > button.ui-disclosure__trigger").click();
  await expect(none.getByText("The runtime reported no output for this action.")).toBeVisible();
  await expect(main.getByText("tool payload omitted")).toHaveCount(0);
});
