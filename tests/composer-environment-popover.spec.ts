import { installCompletedFirstUse } from "./fixtures/first-use";
import { contextButton, contextRow, openContext } from "./fixtures/composer-context";
import { expect, test, type Page } from "@playwright/test";

// The composer's Environment popover (#5958): the Branch row opens the chat's
// environment card — Changes `+N −N`, Local/ssh + worktree, Branch ▸, Commit…,
// and the branch's pull request — at EVERY width. It replaced the
// floating HUD that sat at the transcript's top-right on panes ≥1536px.
//
// Lives at the root (not tests/mobile/) and is listed in the config's
// MOBILE_SURFACE_SPECS so the same journeys run on desktop, pixel-5 and
// iphone-13: the phone cases (the button at rest, viewport containment, 44px
// rows) only exist there. Daemon-less: onboarding dismissed, APIs mocked.

test.use({ serviceWorkers: "block" });

const FAMILIARS = [
  { id: "nova", display_name: "Nova", role: "Orchestrator", status: "active", harness: "codex", icon: "ph:sparkle-fill" },
];
const PROJECT = { id: "p1", name: "Cave", root: "/repo/cave", access: "write" };
const SESSION = {
  id: "env-recent",
  title: "Open the environment from the message box",
  familiarId: "nova",
  project_root: PROJECT.root,
  runtime: `local:${PROJECT.root}`,
  harness: "codex",
  status: "idle",
  hasLocalConversation: true,
  archived_at: null,
  created_at: "2026-09-01T12:00:00.000Z",
  updated_at: "2026-09-01T12:00:00.000Z",
};
// Not a github.com URL on purpose: the shell routes GitHub items into the
// Code desk; anything else opens in the in-app browser pane, which is the
// observable effect this spec asserts.
const PR_URL = "https://forge.example.test/cave/cave/pull/42";
const CHANGED_FILES = [
  { path: "src/a.ts", status: "modified", insertions: 12, deletions: 3 },
  { path: "src/b.ts", status: "modified", insertions: 5, deletions: 1 },
];

async function seed(page: Page) {
  await installCompletedFirstUse(page, {
    project: PROJECT, familiarIds: ["nova"], actingFamiliarId: "nova", seedWorkspaceScope: true,
  });
  await page.addInitScript(() => {
    localStorage.setItem("cave:onboarding:dismissed", "1");
    localStorage.setItem("cave:workspace:project-scope:v1", JSON.stringify("p1"));
    localStorage.setItem("cave:active-familiar", "nova");
    localStorage.setItem("cave:familiar:nova:last-surface", "chat");
    localStorage.setItem("cave:code-rail:pinned:v1", "false");
  });
  await page.route("**/api/familiars**", (route) => route.fulfill({ json: { ok: true, familiars: FAMILIARS } }));
  await page.route("**/api/projects**", (route) => route.fulfill({ json: { ok: true, projects: [PROJECT] } }));
  await page.route("**/api/sessions/list**", (route) => route.fulfill({ json: { ok: true, sessions: [SESSION] } }));
  await page.route("**/api/board**", (route) => route.fulfill({ json: { ok: true, cards: [] } }));
  await page.route("**/api/inbox**", (route) => route.fulfill({ json: { ok: true, items: [], unreadCount: 0 } }));
  await page.route("**/api/github/review-requests**", (route) => route.fulfill({ json: { ok: true, rows: [] } }));
  await page.route("**/api/onboarding/status**", (route) => route.fulfill({ json: { ok: true, complete: true, steps: {}, tools: [] } }));
  await page.route("**/api/daemon/connection**", (route) => route.fulfill({ json: { running: true, availability: "online", target: { mode: "local" } } }));
  await page.route("**/api/daemon/status**", (route) => route.fulfill({ json: { running: true, availability: "online", target: { mode: "local" } } }));
  await page.route("**/api/chat/conversation/**", (route) => route.fulfill({
    json: {
      ok: true,
      conversation: { turns: [{ id: "t1", role: "assistant", text: "On it.", createdAt: SESSION.created_at }] },
      context: { task: null, github: [] },
    },
  }));
  await page.route("**/api/chat/model-state**", (route) => route.fulfill({
    json: { ok: true, state: {
      familiarId: "nova", runtime: null, harness: "codex", effectiveModel: "unknown",
      source: "runtime-default", applicationState: "saved", reason: "e2e",
    } },
  }));
  // One handler for the whole /api/changes family: the 5s summary poll, the
  // branch PR probe (?pr=1) and the branch list (?branches=1).
  await page.route("**/api/changes**", (route) => {
    const url = new URL(route.request().url());
    if (url.searchParams.has("pr")) {
      return route.fulfill({ json: { ok: true, pr: { number: 42, url: PR_URL, html_url: PR_URL, state: "OPEN", isDraft: false } } });
    }
    if (url.searchParams.has("branches")) {
      return route.fulfill({ json: { ok: true, branches: [
        { name: "main", current: true, worktree: null },
        { name: "feat/env-popover", current: false, worktree: null },
      ] } });
    }
    return route.fulfill({ json: {
      ok: true, repo: true, repoRoot: PROJECT.root, branch: "main", worktree: "wt-cave", files: CHANGED_FILES,
    } });
  });
}

async function openThread(page: Page) {
  // `#chat-<sessionId>` is the chat deep link (CHAT-D9-01): the thread opens
  // with its docked composer, where the Branch row carries session context.
  await page.goto(`/?mode=chat#chat-${SESSION.id}`);
  const main = page.getByTestId("chat-main");
  await expect(main.getByRole("textbox", { name: "Message", exact: true })).toBeVisible({ timeout: 30_000 });
  // Attached, not visible: on a phone the button rests hidden until the
  // composer is engaged (#5546), which the phone journey below exercises.
  await expect(main.getByRole("group", { name: "Session context", exact: true, includeHidden: true })).toBeAttached({ timeout: 30_000 });
  return main;
}

test("opening from the menu lands on the first row and arrows rove", async ({ page, isMobile }) => {
  test.skip(isMobile, "phone journeys are below");
  await seed(page);
  await page.setViewportSize({ width: 1600, height: 1000 });
  const main = await openThread(page);
  // The HUD is gone at the width that used to show it.
  await expect(page.locator("[data-chat-env-panel]")).toHaveCount(0);

  // By pointer first, then by keyboard: both put focus on the first row.
  const button = contextButton(main);
  await button.click();
  await contextRow(page, "Branch").click();
  const environment = page.getByRole("dialog", { name: "Environment", exact: true });
  await expect(environment).toBeVisible();
  await expect(button).toHaveAttribute("aria-expanded", "true");
  await expect(environment.getByRole("button", { name: /^Changes/ })).toBeFocused();

  const changes = environment.getByRole("button", { name: /^Changes/ });
  await expect(changes).toHaveText(/\+17\s*−4/);
  await expect(environment.getByText("Local", { exact: true })).toBeVisible();
  await expect(environment.getByText("wt-cave", { exact: true })).toBeVisible();
  await expect(environment.getByRole("button", { name: "Commit…", exact: true })).toBeVisible();
  await expect(environment.getByRole("button", { name: "Pull request #42", exact: true })).toBeVisible();

  await page.keyboard.press("Escape");
  await expect(environment).toBeHidden();
  await expect(button).toBeFocused();
  await expect(button).toHaveAttribute("aria-expanded", "false");

  await openContext(page, main, "Branch");
  await expect(environment).toBeVisible();
  await expect(changes).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(environment.getByRole("button", { name: "main", exact: true })).toBeFocused();
  await page.keyboard.press("End");
  await expect(environment.getByRole("button", { name: "Pull request #42", exact: true })).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(changes).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(environment.getByRole("button", { name: "Pull request #42", exact: true })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(environment).toBeHidden();
  await expect(contextButton(main)).toBeFocused();
});

test("rows launch the Changes rail, the pull request and the branch list; Escape returns to the button", async ({ page, isMobile }) => {
  test.skip(isMobile, "phone journeys are below");
  await seed(page);
  await page.setViewportSize({ width: 1600, height: 1000 });
  const main = await openThread(page);
  const environment = page.getByRole("dialog", { name: "Environment", exact: true });

  // Changes → cave:changes-open → the code rail opens on its Changes tab.
  // Commit… opens its own sheet, which chat-commit.spec.ts covers.
  await openContext(page, main, "Branch");
  await environment.getByRole("button", { name: /^Changes/ }).click();
  await expect(environment).toBeHidden();
  const rail = page.locator(".workspace-rail");
  await expect(rail).toBeVisible({ timeout: 60_000 });
  await expect(rail.getByRole("button", { name: "Changes", exact: true })).toHaveAttribute("aria-pressed", "true");

  // Branch row → Branches menu on the same anchor → Escape returns to the button.
  await openContext(page, main, "Branch");
  await expect(environment).toBeVisible();
  await environment.getByRole("button", { name: "main", exact: true }).click();
  await expect(environment).toBeHidden();
  const branches = page.getByRole("menu", { name: "Branches", exact: true });
  await expect(branches).toBeVisible();
  await expect(branches.getByRole("menuitemradio", { name: "feat/env-popover" })).toBeVisible();
  await expect(branches.getByRole("menuitemradio").and(page.locator(":focus"))).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(branches).toBeHidden();
  await expect(contextButton(main)).toBeFocused();

  // PR row → the open pull request, in the app's browser pane.
  await openContext(page, main, "Branch");
  await expect(environment).toBeVisible();
  await environment.getByRole("button", { name: "Pull request #42", exact: true }).click();
  await expect(environment).toBeHidden();
  await expect(page.locator(".browser-pane")).toBeVisible({ timeout: 30_000 });
  await expect(page.locator(".browser-address-input")).toHaveValue(PR_URL, { timeout: 30_000 });
});

test("on a phone the popover opens from the engaged composer, stays in the viewport, and its rows are touch targets", async ({ page, isMobile }) => {
  test.skip(!isMobile, "phone-only");
  await seed(page);
  const main = await openThread(page);
  const chat = page.locator(".cave-chat-linear");
  const input = main.getByRole("textbox", { name: "Message", exact: true });
  const context = main.locator(".cave-context-controls");

  // #5546: at rest the button is hidden; focusing the input brings it back.
  await expect(chat).toHaveAttribute("data-composer-rest", "true");
  await expect(context).toBeHidden();
  await input.focus();
  await expect(chat).not.toHaveAttribute("data-composer-rest", "true");
  await expect(context).toBeVisible();

  // Focus moves into the body portal twice here (the menu, then the popover);
  // the composer must NOT read either as leaving it.
  const button = contextButton(main);
  await openContext(page, main, "Branch");
  const environment = page.getByRole("dialog", { name: "Environment", exact: true });
  await expect(environment).toBeVisible();
  const changes = environment.getByRole("button", { name: /^Changes/ });
  await expect(changes).toBeFocused();
  await expect(changes).toHaveText(/\+17\s*−4/);
  // Focus is in the portal with an empty draft: still engaged, button still there.
  await expect(chat).not.toHaveAttribute("data-composer-rest", "true");
  await expect(button).toBeVisible();
  await expect(button).toHaveAttribute("aria-expanded", "true");

  const viewport = page.viewportSize()!;
  const box = (await environment.boundingBox())!;
  expect(box.x, "left edge inside the viewport").toBeGreaterThanOrEqual(0);
  expect(box.y, "top edge inside the viewport").toBeGreaterThanOrEqual(0);
  expect(box.x + box.width, "right edge inside the viewport").toBeLessThanOrEqual(viewport.width + 0.5);
  expect(box.y + box.height, "bottom edge inside the viewport").toBeLessThanOrEqual(viewport.height + 0.5);

  const rows = environment.locator(".ui-popover-item");
  expect(await rows.count()).toBeGreaterThanOrEqual(4);
  for (const row of await rows.all()) {
    const rowBox = (await row.boundingBox())!;
    // Rounded: Pixel 5 (DPR 2.75) reports a 44px min-height as 43.99997.
    expect(Math.round(rowBox.height), `row "${await row.innerText()}" is a touch target`).toBeGreaterThanOrEqual(44);
  }

  // Escape closes and hands focus back to the button, composer still engaged.
  await page.keyboard.press("Escape");
  await expect(environment).toBeHidden();
  await expect(contextButton(main)).toBeFocused();
  await expect(chat).not.toHaveAttribute("data-composer-rest", "true");

  // Changes opens the code rail as the phone's slide-over sheet.
  await openContext(page, main, "Branch");
  await expect(environment).toBeVisible();
  await environment.getByRole("button", { name: /^Changes/ }).click();
  await expect(environment).toBeHidden();
  await expect(page.getByRole("dialog", { name: "Code rail" })).toBeVisible({ timeout: 60_000 });
});
