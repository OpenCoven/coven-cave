import { expect, test, type Page } from "@playwright/test";
import { installCompletedFirstUse } from "./fixtures/first-use";

// #7104 part 6: open a file a familiar mentions or changed, in the chat.
// Every API answer is mocked; no file or repository on this computer is read.
test.use({ contextOptions: { reducedMotion: "reduce" }, serviceWorkers: "block" });

const PROJECT = { id: "p1", name: "Cave", root: "/repo/cave", access: "write" };
const ISO = "2026-06-12T10:00:00.000Z";
const SOURCE = Array.from({ length: 60 }, (_, i) => `export const line${i + 1} = ${i + 1};`).join("\n");
const DIFF = [
  "diff --git a/src/app.ts b/src/app.ts", "--- a/src/app.ts", "+++ b/src/app.ts",
  "@@ -1,2 +1,2 @@", " export const line1 = 1;", "-export const line2 = 'before';", "+export const line2 = 2;", "",
].join("\n");

type Fixture = { reads: string[]; fileStatus: number; changed: boolean; changesFail: boolean };

async function open(page: Page): Promise<Fixture> {
  const fixture: Fixture = { reads: [], fileStatus: 200, changed: true, changesFail: false };
  await page.addInitScript(() => {
    localStorage.setItem("cave:onboarding:dismissed", "1");
    localStorage.setItem("cave:active-familiar", "nova");
    localStorage.setItem("cave:workspace:project-scope:v1", "null");
  });
  await page.route("**/api/familiars**", (route) => route.fulfill({ json: { ok: true, familiars: [
    { id: "nova", display_name: "Nova", role: "Orchestrator", status: "active", harness: "claude", icon: "ph:sparkle-fill" },
  ] } }));
  await page.route("**/api/familiars/*/backdrop", (route) => route.fulfill({ status: 204 }));
  await page.route("**/api/projects**", (route) => route.fulfill({ json: { ok: true, projects: [PROJECT] } }));
  await page.route("**/api/inbox**", (route) => route.fulfill({ json: { ok: true, items: [] } }));
  await page.route("**/api/sessions/list**", (route) => route.fulfill({ json: { ok: true, sessions: [{
    id: "s-one", title: "Login page redirect", familiarId: "nova", project_root: PROJECT.root, harness: "claude", status: "completed",
    exit_code: 0, hasLocalConversation: true, archived_at: null, created_at: ISO, updated_at: ISO,
  }] } }));
  await page.route("**/api/project/files**", (route) => route.fulfill({ json: {
    ok: true, repo: true, root: PROJECT.root, files: ["src/app.ts", "docs/plan.md"], truncated: false,
  } }));
  await page.route("**/api/project-file**", (route) => {
    const path = new URL(route.request().url()).searchParams.get("path")!;
    fixture.reads.push(path);
    if (fixture.fileStatus !== 200) {
      return route.fulfill({ status: fixture.fileStatus, json: { ok: false, error: fixture.fileStatus === 404 ? "file not found" : "path not allowed" } });
    }
    return route.fulfill({ json: { ok: true, kind: "text", content: path.endsWith(".md") ? "# The plan\n\nShip it." : SOURCE, size: 100, version: "v1", utf8: true } });
  });
  await page.route("**/api/changes**", (route) => {
    const params = new URL(route.request().url()).searchParams;
    if (params.has("path")) return route.fulfill({ json: { ok: true, diff: DIFF, truncated: false } });
    if (params.has("pr")) return route.fulfill({ json: { ok: true, pr: null } });
    if (fixture.changesFail) return route.fulfill({ status: 500, json: { ok: false, error: "git unavailable" } });
    return route.fulfill({ json: { ok: true, repo: true, repoRoot: PROJECT.root, branch: "feature", worktree: null, files: fixture.changed
      ? [{ path: "src/app.ts", status: "modified", insertions: 1, deletions: 1, changeVersion: "1" }, { path: "docs/plan.md", status: "modified", insertions: 1, deletions: 1, changeVersion: "1" }]
      : [] } });
  });
  await page.route("**/api/chat/conversation/**", (route) => route.fulfill({ json: { ok: true, context: {}, conversation: { turns: [
    { id: "t1", role: "user", text: "Fix the redirect.", createdAt: ISO },
    { id: "t2", role: "assistant", text: "Done in `src/app.ts:42`. The plan is in `docs/plan.md`.", createdAt: ISO, tools: [
      { id: "e1", name: "Edit", status: "ok", input: JSON.stringify({ file_path: "/repo/cave/src/app.ts", old_string: "a", new_string: "b" }) },
      { id: "e2", name: "Edit", status: "ok", input: JSON.stringify({ file_path: "/repo/cave/src/new.ts", old_string: "a", new_string: "b" }) },
    ] },
  ] } } }));
  await installCompletedFirstUse(page, { project: PROJECT, familiarIds: ["nova"], actingFamiliarId: "nova", permissionMode: "full", seedWorkspaceScope: false });
  await page.goto("/?mode=chat");
  await expect(page.locator(".chat-surface")).toBeVisible({ timeout: 45_000 });
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("cave:agents-open-session", { detail: { sessionId: "s-one", familiarId: "nova" } })));
  await expect(page.locator("code.cave-file-link").first()).toBeVisible({ timeout: 45_000 });
  return fixture;
}

const mention = (page: Page, text: string) => page.locator("code.cave-file-link", { hasText: text });
const reader = (page: Page) => page.getByRole("dialog", { name: /app\.ts|new\.ts|plan/i });

test("a file named in a reply opens in the chat, highlighted, at its line", async ({ page }) => {
  await open(page);
  await mention(page, "src/app.ts").click();
  await expect(reader(page)).toBeVisible();
  await expect(reader(page).locator(".shiki, .cave-code-wrap").first()).toBeVisible();
  await expect(reader(page).locator('.cave-line[data-line="42"]')).toHaveClass(/cave-line--active/);
  await expect(reader(page).locator('.cave-line[data-line="42"]')).toBeInViewport();
  expect(new URL(page.url()).searchParams.get("mode"), "the chat stays put").not.toBe("code");

  // What changed is one press away, and so is the way back.
  await reader(page).getByRole("button", { name: "Diff", exact: true }).click();
  await expect(reader(page).getByText("line2 = 'before'")).toBeVisible();
  await reader(page).getByRole("button", { name: "Source", exact: true }).click();
  await expect(reader(page).locator('.cave-line[data-line="60"]')).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(reader(page)).toHaveCount(0);
  await expect(mention(page, "src/app.ts"), "focus returns to the link").toBeFocused();
});

test("a file the familiar changed opens on its diff", async ({ page }) => {
  await open(page);
  await page.getByRole("button", { name: /^Review/ }).filter({ hasNotText: "all" }).first().click();
  await expect(reader(page).getByText("line2 = 'before'")).toBeVisible();
  await expect(reader(page).getByRole("button", { name: "Diff", exact: true })).toHaveAttribute("aria-pressed", "true");
});

test("a document opens as a document, with its changes one press away", async ({ page }) => {
  await open(page);
  await mention(page, "docs/plan.md").click();
  await expect(reader(page).getByRole("heading", { name: "The plan" }).last()).toBeVisible();
  await reader(page).getByRole("button", { name: "See changes" }).click();
  await expect(reader(page).getByText("line2 = 'before'")).toBeVisible();
});

test("a file with nothing uncommitted says so and shows the file", async ({ page }) => {
  const fixture = await open(page);
  fixture.changed = false;
  await page.waitForTimeout(4_500); // past the shared change-list cache
  await page.getByRole("button", { name: /^Review/ }).filter({ hasNotText: "all" }).first().click();
  await expect(reader(page).getByText(/no uncommitted changes/i)).toBeVisible();
  await expect(reader(page).locator('.cave-line[data-line="1"]')).toBeVisible();
});

test("a missing file and an unreadable change list each say so, with a way to try again", async ({ page }) => {
  const fixture = await open(page);
  fixture.fileStatus = 404;
  fixture.changesFail = true;
  await page.waitForTimeout(4_500);
  await mention(page, "src/app.ts").click();
  await expect(reader(page).getByText(/Couldn.t open app\.ts/)).toBeVisible();
  await expect(reader(page).getByText(/couldn.t read what changed/i)).toBeVisible();
  fixture.fileStatus = 200;
  fixture.changesFail = false;
  await reader(page).getByRole("button", { name: "Retry" }).click();
  await expect(reader(page).locator('.cave-line[data-line="1"]')).toBeAttached();
  await reader(page).getByRole("button", { name: "Check again" }).click();
  await expect(reader(page).getByRole("button", { name: "Diff", exact: true })).toBeVisible();
});
