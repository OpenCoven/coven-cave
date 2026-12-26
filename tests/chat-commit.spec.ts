import { installCompletedFirstUse } from "./fixtures/first-use";
import { expect, test, type Page } from "@playwright/test";

// Stage, unstage and commit from the chat's git chip (#7104 part 6). /api is
// mocked by a small pretend repository; route-staged.test.ts drives the real
// one. In MOBILE_SURFACE_SPECS, so the same journeys run on a phone.

test.use({ serviceWorkers: "block" });

const FAMILIARS = [
  { id: "nova", display_name: "Nova", role: "Orchestrator", status: "active", harness: "codex", icon: "ph:sparkle-fill" },
];
const PROJECT = { id: "p1", name: "Cave", root: "/repo/cave", access: "write" };
const SESSION = {
  id: "commit-chat",
  title: "Commit from the chat",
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

type Row = { path: string; staged: string | null; unstaged: string | null; conflicted?: true; outside?: true };
type FakeGit = {
  view: Record<string, unknown> & { files: Row[]; token: string; branch: string | null };
  posts: Record<string, unknown>[];
  /** The next commit's refusal. */
  refuse: { status: number; body: Record<string, unknown> } | null;
  readFails: boolean;
};

function fakeGit(over: Record<string, unknown> = {}): FakeGit {
  return {
    view: {
      repoRoot: PROJECT.root, branch: "feat/tidy", detached: false, onDefaultBranch: false, identity: true, operation: null, truncated: false, token: "t1",
      files: [
        { path: "src/app.ts", staged: null, unstaged: "modified" },
        { path: "src/new.ts", staged: null, unstaged: "untracked" },
      ],
      ...over,
    } as FakeGit["view"],
    posts: [], refuse: null, readFails: false,
  };
}

function answer(git: FakeGit, body: Record<string, unknown>) {
  const ok = (json: Record<string, unknown> = {}) => ({ json: { ok: true, ...json } });
  const paths = (body.paths ?? []) as string[];
  if (body.action === "stage" || body.action === "unstage") {
    for (const row of git.view.files) {
      if (!paths.includes(row.path)) continue;
      if (body.action === "stage") [row.staged, row.unstaged] = [row.unstaged === "untracked" ? "added" : row.unstaged, null];
      else [row.staged, row.unstaged] = [null, row.staged === "added" ? "untracked" : row.staged];
    }
    git.view.token += "+";
    return ok();
  }
  if (body.action === "name-branch") {
    Object.assign(git.view, { branch: body.branch, detached: false });
    return ok({ branch: body.branch });
  }
  if (git.refuse) {
    const { status, body: json } = git.refuse;
    git.refuse = null;
    return { status, json: { ok: false, ...json } };
  }
  const files = git.view.files.filter((row) => row.staged).map((row) => row.path);
  git.view.files = git.view.files.filter((row) => !row.staged);
  return ok({ branch: git.view.branch, sha: "abc1234", headOid: "abc1234", files });
}

async function seed(page: Page, git: FakeGit) {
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
  await page.route("**/api/changes**", async (route) => {
    const request = route.request();
    if (request.method() === "POST") {
      const body = request.postDataJSON();
      git.posts.push(body);
      return route.fulfill(answer(git, body));
    }
    const params = new URL(request.url()).searchParams;
    if (params.has("pr")) return route.fulfill({ json: { ok: true, pr: null } });
    if (params.has("staged")) {
      if (git.readFails) return route.fulfill({ status: 500, json: { ok: false, code: "failed", error: "Git couldn't do that." } });
      if (params.has("path")) return route.fulfill({ json: { ok: true, truncated: false, diff: `diff --git a/x b/x\n--- a/x\n+++ b/x\n@@ -1 +1 @@\n-was\n+${params.get("side")} side\n` } });
      return route.fulfill({ json: { ok: true, ...git.view } });
    }
    return route.fulfill({ json: {
      ok: true, repo: true, repoRoot: PROJECT.root, branch: git.view.branch ?? "HEAD", worktree: null,
      files: git.view.files.map((row) => ({ path: row.path, status: row.staged ?? row.unstaged })),
    } });
  });
}

const sheet = (page: Page) => page.getByRole("dialog", { name: /^(Commit changes|Check this commit|Committed)$/ });

/** From the chat's git chip to the sheet, by keyboard: a tap on a phone rests
 *  the composer before the chip can be reached. */
async function openSheet(page: Page, git: FakeGit) {
  await seed(page, git);
  await page.goto(`/?mode=chat#chat-${SESSION.id}`);
  const main = page.getByTestId("chat-main");
  const input = main.getByRole("textbox", { name: "Message", exact: true });
  await expect(input).toBeVisible({ timeout: 30_000 });
  await input.focus();
  const more = main.getByRole("button", { name: "More composer options", exact: true });
  await expect(more).toBeVisible({ timeout: 20_000 });
  await more.focus();
  await page.keyboard.press("Enter");
  const chip = main.getByRole("button", { name: /^Branch: .* — open environment$/ });
  await expect(chip).toBeVisible();
  await chip.focus();
  await page.keyboard.press("Enter");
  await page.getByRole("dialog", { name: "Environment", exact: true }).getByRole("button", { name: "Commit…", exact: true }).click();
  await expect(sheet(page)).toBeVisible();
  return { dialog: sheet(page), chip };
}
const message = (page: Page) => sheet(page).getByRole("textbox", { name: "Commit message" });
const button = (page: Page, name: string | RegExp) => sheet(page).getByRole("button", { name, exact: typeof name === "string" });

test("stage a file, check the commit, and commit it", async ({ page, isMobile }) => {
  const git = fakeGit();
  const { dialog, chip } = await openSheet(page, git);
  const staged = dialog.getByRole("region", { name: "Staged", exact: true });
  const rest = dialog.getByRole("region", { name: "Not staged", exact: true });
  await expect(rest.getByRole("listitem")).toHaveCount(2);
  await expect(dialog.getByText("Stage at least one file to commit.")).toBeVisible();
  await expect(button(page, "Review commit")).toBeDisabled();

  // Each side shows its own diff.
  await rest.getByRole("button", { name: "Show changes in src/app.ts" }).click();
  await expect(rest.getByText("unstaged side")).toBeVisible();
  await rest.getByRole("button", { name: "Hide changes in src/app.ts" }).click();
  await expect(rest.getByText("unstaged side")).toHaveCount(0);

  await rest.getByRole("button", { name: "Stage src/app.ts" }).click();
  await expect(staged.getByRole("listitem")).toHaveCount(1);
  await expect(rest.getByRole("listitem")).toHaveCount(1);
  await expect.poll(() => page.evaluate(() => document.activeElement?.getAttribute("aria-label"))).toBe("Stage src/new.ts");
  await rest.getByRole("button", { name: "Stage src/new.ts" }).click();
  await staged.getByRole("button", { name: "Unstage src/new.ts" }).click();
  await expect(staged.getByRole("listitem")).toHaveCount(1);
  expect(git.posts.map((post) => [post.action, post.paths, post.familiarId])).toEqual([
    ["stage", ["src/app.ts"], "nova"], ["stage", ["src/new.ts"], "nova"], ["unstage", ["src/new.ts"], "nova"],
  ]);

  await expect(dialog.getByText("Write a message to commit.")).toBeVisible();
  await button(page, "Use “Update app.ts”").click();
  await expect(message(page)).toHaveValue("Update app.ts");
  await message(page).fill("Tidy the app");
  await button(page, "Review commit").click();

  // The confirmation: where, which branch, which files, and that it stays here.
  await expect(page.getByRole("dialog", { name: "Check this commit" })).toBeVisible();
  for (const text of [PROJECT.root, "feat/tidy", "src/app.ts", "Tidy the app"]) await expect(dialog.getByText(text, { exact: true })).toBeVisible();
  await expect(dialog.getByText("src/new.ts")).toHaveCount(0);
  await expect(dialog.getByText(/stays on this computer/)).toBeVisible();
  expect(git.posts).toHaveLength(3);
  await button(page, "Commit 1 file").click();
  await expect(page.getByRole("dialog", { name: "Committed" })).toBeVisible();
  await expect(dialog.getByText(/1 file to feat\/tidy as abc1234/)).toBeVisible();
  expect(git.posts.at(-1)).toMatchObject({ action: "commit-staged", message: "Tidy the app", expectedBranch: "feat/tidy", token: "t1+++", familiarId: "nova" });

  await button(page, "Commit more").click();
  await expect(rest.getByRole("listitem")).toHaveCount(1);
  await expect(message(page)).toHaveValue("");
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  // A phone's composer is back at rest by now, with its chips folded away (#5546).
  if (!isMobile) await expect(chip).toBeFocused();
});

test("files that changed since the confirmation opened are said, and nothing is lost", async ({ page }) => {
  const git = fakeGit({ files: [{ path: "src/app.ts", staged: "modified", unstaged: null }], branch: "main", onDefaultBranch: true });
  const { dialog } = await openSheet(page, git);
  await message(page).fill("Mine");
  await button(page, "Review commit").click();
  await expect(dialog.getByText(/default branch/)).toBeVisible();
  git.refuse = { status: 409, body: { code: "changed", stale: true, error: "The staged files changed since you opened this, so nothing was committed." } };
  git.view.files.push({ path: "src/theirs.ts", staged: "added", unstaged: null });
  git.view.token = "t2";
  await button(page, "Commit 1 file").click();
  await expect(dialog.getByRole("alert")).toContainText("The staged files changed since you opened this");
  await expect(message(page)).toHaveValue("Mine");
  await expect(dialog.getByRole("region", { name: "Staged", exact: true }).getByRole("listitem")).toHaveCount(2);
  await button(page, "Review commit").click();
  await button(page, "Commit 2 files").click();
  await expect(page.getByRole("dialog", { name: "Committed" })).toBeVisible();
  expect(git.posts.at(-1)).toMatchObject({ token: "t2" });
});

test("a hook that refuses shows what it said, and can be tried again", async ({ page }) => {
  const git = fakeGit({ files: [{ path: "src/app.ts", staged: "modified", unstaged: null }] });
  const { dialog } = await openSheet(page, git);
  await message(page).fill("wip");
  await button(page, "Review commit").click();
  git.refuse = { status: 422, body: { code: "hook", error: "A commit hook in this repository refused it. Nothing was committed, and your files are still staged.", detail: "lint: src/app.ts is untidy" } };
  await button(page, "Commit 1 file").click();
  const alert = dialog.getByRole("alert");
  await expect(alert).toContainText("A commit hook in this repository refused it");
  await expect(alert).toContainText("lint: src/app.ts is untidy");
  await expect(alert.getByRole("button", { name: "Copy what it said" })).toBeVisible();
  await expect(message(page)).toHaveValue("wip");
  await button(page, "Review commit").click();
  await expect(dialog.getByRole("alert")).toHaveCount(0);
  await button(page, "Commit 1 file").click();
  await expect(page.getByRole("dialog", { name: "Committed" })).toBeVisible();
});

test("each thing that stands in the way says so and offers a way on", async ({ page }) => {
  const staged = [{ path: "src/app.ts", staged: "modified", unstaged: null }] as Row[];
  const git = fakeGit({ files: [...staged], branch: null, detached: true });
  const { dialog } = await openSheet(page, git);
  const again = async (over: Record<string, unknown>) => {
    Object.assign(git.view, { branch: "main", detached: false, identity: true, operation: null, files: [...staged] }, over);
    await button(page, "Check again").click();
  };

  // No branch: name one here.
  await expect(dialog.getByText(/You aren't on a branch/)).toBeVisible();
  await expect(button(page, "Review commit")).toBeDisabled();
  await dialog.getByRole("textbox", { name: "Branch name" }).fill("fix/tidy");
  await button(page, "Create branch").click();
  await expect(dialog.getByText(/You aren't on a branch/)).toHaveCount(0);
  await expect(dialog.getByText("fix/tidy", { exact: true })).toBeVisible();

  await again({ operation: { name: "merge", finish: "git merge --continue", stop: "git merge --abort" } });
  await expect(dialog.getByText(/A merge is part-way through/)).toBeVisible();
  await expect(button(page, "Copy git merge --continue")).toBeVisible();
  await expect(button(page, "Copy git merge --abort")).toBeVisible();

  await again({ files: [{ path: "src/app.ts", staged: null, unstaged: "conflicted", conflicted: true }] });
  await expect(dialog.getByText(/src\/app\.ts still has a conflict/)).toBeVisible();
  await expect(button(page, "Copy git add -- src/app.ts")).toBeVisible();
  await expect(button(page, "Stage src/app.ts")).toHaveCount(0);

  await again({ identity: false });
  await expect(dialog.getByText(/Git doesn't know who is committing/)).toBeVisible();
  await expect(button(page, /^Copy git config --global user\.name/)).toBeVisible();

  await again({ files: [{ path: "other/y.ts", staged: "modified", unstaged: null, outside: true }, ...staged] });
  await expect(dialog.getByText(/other\/y\.ts is outside this chat's project folder/)).toBeVisible();
  await button(page, "Unstage files outside the project").click();
  await expect(dialog.getByText(/is outside this chat's project folder/)).toHaveCount(0);
  await expect(button(page, "Stage other/y.ts")).toHaveCount(0);

  await again({ files: [] });
  await expect(dialog.getByText("Nothing to commit")).toBeVisible();
  git.readFails = true;
  await button(page, "Check again").click();
  await expect(dialog.getByRole("alert")).toContainText("Git couldn't do that.");
  git.readFails = false;
  await again({});
  await expect(dialog.getByRole("region", { name: "Staged", exact: true }).getByRole("listitem")).toHaveCount(1);
});

test("a lost grant sends you to the familiar's project access", async ({ page }) => {
  const git = fakeGit({ files: [{ path: "src/app.ts", staged: "modified", unstaged: null }] });
  const { dialog } = await openSheet(page, git);
  await message(page).fill("m");
  await button(page, "Review commit").click();
  git.refuse = { status: 403, body: { code: "access", error: "This chat's familiar doesn't have the access to this project that this needs." } };
  await button(page, "Commit 1 file").click();
  await expect(dialog.getByRole("alert")).toContainText("doesn't have the access");
  await dialog.getByRole("alert").getByRole("button", { name: "Review project access" }).click();
  await expect(dialog).toBeHidden();
});

test("on a phone the sheet fits, and its buttons are touch targets", async ({ page, isMobile }) => {
  test.skip(!isMobile, "phone-only");
  const files = Array.from({ length: 30 }, (_, i) => ({ path: `src/a/very/long/folder/name/that/will/not/fit/file-${i}.ts`, staged: i % 2 ? "modified" : null, unstaged: i % 2 ? null : "modified" }));
  const { dialog } = await openSheet(page, fakeGit({ files }));
  await expect(dialog.getByRole("listitem")).toHaveCount(30);
  const width = page.viewportSize()!.width;
  const box = (await dialog.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(width + 0.5);
  expect(await dialog.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
  await expect(button(page, "Review commit")).toBeInViewport();
  for (const name of [/^Stage src/, /^Unstage src/, "Stage all", "Unstage all", "Review commit"]) {
    const target = (await button(page, name).first().boundingBox())!;
    expect(Math.round(target.height), String(name)).toBeGreaterThanOrEqual(44);
  }
});
