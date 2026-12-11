import { expect, test, type Page } from "@playwright/test";
import { codingSession, openCodeRailChat, openRailSession, REPO_CHAT_ROOT, REPO_CHAT_SESSION, waitForChangesListResponse } from "./fixtures/coding-workbench";

// The code rail (WorkspaceRail) rests CLOSED beside the chat conversation
// (cave-xsq.7 — the conversation owns the pane); a repo-linked session shows
// the slim reopen strip instead. The rail opens on demand (strip / pin /
// explicit focus target); fresh edits nudge the pull tab twice without opening.
// Daemon-less — onboarding dismissed, all endpoints mocked via page.route.

// WorkspaceRail is a client-only chunk. A cold next-dev compile can cross the
// ordinary assertion budget after adjacent Code-surface modules grow, so only
// the lazy mount gets the larger allowance; settled rail assertions stay fast.
const RAIL_MOUNT_TIMEOUT = 60_000;

const PLAIN_SESSION = codingSession({ id: "s-plain", title: "Brainstorm ideas", project_root: "" });

// Mock /api/changes with a mutable file count so the test can flip 0 → N.
async function routeChanges(page: Page, filesRef: { count: number; insertions?: number }) {
  await page.route("**/api/changes**", (route) => {
    const files = Array.from({ length: filesRef.count }, (_, i) => ({
      path: `src/file-${i}.ts`,
      status: "modified",
      insertions: filesRef.insertions ?? 1,
    }));
    route.fulfill({ json: { ok: true, repo: true, repoRoot: REPO_CHAT_ROOT, files } });
  });
}

test.describe("code rail beside chat", () => {
  test.describe.configure({ timeout: 90_000 });

  test("(a) plain chat with no project_root → no code rail", async ({ page }) => {
    const filesRef = { count: 0 };
    await routeChanges(page, filesRef);
    await openCodeRailChat(page, [PLAIN_SESSION]);
    await openRailSession(page, "Brainstorm ideas");
    // Give the hash-derivation + rail resolution a beat to settle.
    await page.waitForTimeout(800);
    await expect(page.locator(".workspace-rail")).toHaveCount(0);
  });

  test("collapsed Code overlays only a discreet tab; hover and focus reveal details and updates stay bounded", async ({ page }, testInfo) => {
    const filesRef = { count: 0, insertions: 1 };
    await routeChanges(page, filesRef);
    const initialChangesResponse = waitForChangesListResponse(page, REPO_CHAT_ROOT);
    await openCodeRailChat(page, [REPO_CHAT_SESSION]);
    await openRailSession(page, "Refactor auth flow");
    expect(await initialChangesResponse.then((response) => response.json())).toMatchObject({
      ok: true,
      files: [],
    });

    // (b) Closed by default (cave-xsq.7): a repo-linked session offers the slim
    // reopen strip, but the conversation owns the pane — no rail at rest.
    const reopen = page.locator(".workspace-rail-reopen");
    await expect(reopen).toBeVisible({ timeout: 30_000 });
    await expect(reopen).toHaveAttribute("data-change-count", "0");
    await expect(page.locator(".workspace-rail")).toHaveCount(0);
    await expect(reopen.locator(".workspace-rail-reopen__label")).toHaveText("Code");
    expect((await reopen.boundingBox())?.width).toBe(28);
    expect((await reopen.boundingBox())?.height).toBeLessThanOrEqual(64);
    await expect(reopen).toHaveCSS("position", "absolute");
    await expect(reopen).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
    const label = reopen.locator(".workspace-rail-reopen__label");
    await expect(label).toHaveCSS("opacity", "0");
    await reopen.hover();
    await expect(label).toHaveCSS("opacity", "1");
    await page.mouse.move(0, 0);
    await expect(label).toHaveCSS("opacity", "0");
    await page.keyboard.press("Tab");
    await reopen.focus();
    await expect(label).toHaveCSS("opacity", "1");
    await expect(reopen).toBeFocused();
    await reopen.evaluate(el => el.blur());
    await expect(label).toHaveCSS("opacity", "0");
    const cue = reopen.locator(".workspace-rail-reopen__tab");
    await expect(cue).not.toHaveAttribute("data-notifying", "true");
    await page.screenshot({ path: testInfo.outputPath("code-pull-tab.png") });

    const rail = page.locator(".workspace-rail");
    await page.evaluate(() => {
      const events: string[] = [];
      Object.assign(window, { codeNudgeEvents: events });
      for (const name of ["animationstart", "animationiteration", "animationend"]) {
        document.addEventListener(name, (event) => {
          if ((event as AnimationEvent).animationName === "code-rail-change-nudge") events.push(name);
        });
      }
    });
    filesRef.count = 2;
    const populatedChangesResponse = waitForChangesListResponse(page, REPO_CHAT_ROOT);
    await page.evaluate(() => window.dispatchEvent(new CustomEvent("cave:changes-refresh")));
    expect(await populatedChangesResponse.then((response) => response.json())).toMatchObject({
      ok: true,
      files: [{ path: "src/file-0.ts" }, { path: "src/file-1.ts" }],
    });
    await expect(reopen).toHaveAttribute("data-change-count", "2");
    await expect(rail).toHaveCount(0);
    await expect.poll(() => page.evaluate(() => Reflect.get(window, "codeNudgeEvents"))).toEqual([
      "animationstart", "animationiteration", "animationend",
    ]);
    const nonce = await reopen.getAttribute("data-change-nonce");
    await page.evaluate(() => window.dispatchEvent(new CustomEvent("cave:changes-refresh")));
    await expect(reopen).toHaveAttribute("data-change-nonce", nonce!);
    await expect(cue).not.toHaveAttribute("data-notifying", "true");
    filesRef.insertions = 3;
    await page.evaluate(() => window.dispatchEvent(new CustomEvent("cave:changes-refresh")));
    await expect(reopen).not.toHaveAttribute("data-change-nonce", nonce!);
    await expect(rail).toHaveCount(0);

    await reopen.click();
    await expect(rail).toBeVisible({ timeout: RAIL_MOUNT_TIMEOUT });
    await expect(rail.locator(".workspace-rail__badge")).toHaveText("2", { timeout: 15_000 });
    await expect(rail.getByRole("button", { name: "Changes", exact: true })).toHaveAttribute("aria-pressed", "true");
    await page.mouse.move(0, 0);
    for (const name of ["Pin code rail open", "Expand code rail fullscreen", "Collapse code rail"]) {
      const control = rail.getByRole("button", { name, exact: true });
      await expect(control).toBeVisible();
      await expect(control).toHaveCSS("opacity", "1");
    }
    await page.screenshot({ path: testInfo.outputPath("code-header-controls.png") });

    // (d) Collapsing hides the rail and surfaces the slim reopen strip.
    await rail.getByRole("button", { name: "Collapse code rail" }).click();
    await expect(page.locator(".workspace-rail")).toHaveCount(0);
    await expect(reopen).toBeVisible();

    // And the strip reopens the rail.
    await reopen.click();
    await expect(page.locator(".workspace-rail")).toBeVisible();
  });

  test("reduced motion keeps new-code indication static in a light non-default theme", async ({ page }, testInfo) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    const filesRef = { count: 0 };
    await routeChanges(page, filesRef);
    await openCodeRailChat(page, [REPO_CHAT_SESSION]);
    await openRailSession(page, "Refactor auth flow");
    const reopen = page.locator(".workspace-rail-reopen");
    await expect(reopen).toHaveAttribute("data-change-count", "0");
    await page.evaluate(() => {
      document.documentElement.dataset.theme = "claymorphism";
      document.documentElement.dataset.mode = "light";
    });
    filesRef.count = 1;
    await page.evaluate(() => window.dispatchEvent(new CustomEvent("cave:changes-refresh")));
    await expect(reopen).toHaveAttribute("data-change-count", "1");
    await expect(reopen.locator(".workspace-rail-reopen__tab")).toHaveCSS("animation-name", "none");
    await expect(page.locator(".workspace-rail")).toHaveCount(0);
    expect((await reopen.boundingBox())?.width).toBe(28);
    await page.screenshot({ path: testInfo.outputPath("code-pull-tab-tide-light.png") });
  });

  test("(e) Files tab → project tree + read-only preview", async ({ page }) => {
    const filesRef = { count: 0 };
    await routeChanges(page, filesRef);
    // Mock the file tree: a single readme file at the project root.
    await page.route("**/api/project-tree**", (route) =>
      route.fulfill({
        json: {
          ok: true,
          entries: [{ name: "README.md", path: "/repo/alpha/README.md", isDir: false }],
        },
      }),
    );
    // Mock the read-only preview payload for that file.
    await page.route("**/api/project-file**", (route) =>
      route.fulfill({
        json: { ok: true, kind: "text", content: "# Alpha\n\nHello world.", size: 22 },
      }),
    );

    await openCodeRailChat(page, [REPO_CHAT_SESSION]);
    await openRailSession(page, "Refactor auth flow");

    // Closed at rest (cave-xsq.7) — open the rail via the reopen strip.
    await page.locator(".workspace-rail-reopen").click({ timeout: 30_000 });
    const rail = page.locator(".workspace-rail");
    await expect(rail).toBeVisible({ timeout: RAIL_MOUNT_TIMEOUT });

    // Switch to the Files tab — the placeholder is gone and the tree appears.
    await rail.getByRole("button", { name: "Files" }).click();
    await expect(rail.locator(".workspace-rail__files")).toBeVisible();
    await expect(rail.locator(".workspace-rail__soon")).toHaveCount(0);
    await expect(rail.locator('[role="tree"]')).toBeVisible({ timeout: 15_000 });

    // Empty preview until a file is picked, then read-only content renders.
    await expect(rail.locator(".workspace-rail__files-empty")).toBeVisible();
    await rail.getByText("README.md", { exact: false }).first().click();
    await expect(rail.locator(".workspace-rail__preview")).toBeVisible({ timeout: 15_000 });
    await expect(rail.locator(".workspace-rail__preview-name")).toContainText("README.md");

    // Expanded Files tab should behave like an IDE: file tree left, open file
    // in the main/code pane, and worktree diffs/changes on the far right.
    await rail.getByRole("button", { name: "Expand code rail fullscreen" }).click();
    await expect(rail).toHaveAttribute("data-fullscreen", "true");
    await expect(rail.locator(".workspace-rail__files--ide")).toBeVisible();
    const treePane = rail.locator(".workspace-rail__files-tree-pane");
    const editorPane = rail.locator(".workspace-rail__files-editor");
    const diffsPane = rail.locator(".workspace-rail__files-diffs");
    await expect(treePane).toBeVisible();
    await expect(editorPane).toBeVisible();
    await expect(diffsPane).toBeVisible();
    await expect(editorPane.locator(".workspace-rail__preview-name")).toContainText("README.md");
    await expect(diffsPane.getByText("Worktree")).toBeVisible({ timeout: 15_000 });
    const treeBox = await treePane.boundingBox();
    const editorBox = await editorPane.boundingBox();
    const diffsBox = await diffsPane.boundingBox();
    expect(treeBox && editorBox && diffsBox).toBeTruthy();
    expect(treeBox!.x).toBeLessThan(editorBox!.x);
    expect(editorBox!.x).toBeLessThan(diffsBox!.x);
    expect(treeBox!.width).toBeGreaterThan(180);
    expect(diffsBox!.width).toBeGreaterThan(220);
    expect(editorBox!.width).toBeGreaterThan(treeBox!.width);
    expect(editorBox!.width).toBeGreaterThan(diffsBox!.width);

    // The expanded panel can collapse back to the compact chat/code rail.
    await rail.getByRole("button", { name: "Exit code rail fullscreen" }).click();
    await expect(rail).not.toHaveAttribute("data-fullscreen", "true");
    await expect(rail.locator(".workspace-rail__files--ide")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Terminal", exact: true })).toBeVisible();
  });

  // PR 3 / Task 3: below the mobile breakpoint there's no room for the
  // third-column rail Panel, so the rail is presented as a right-edge
  // slide-over sheet opened by an explicit toggle button. Desktop-project runs
  // must NOT see the toggle (the Panel path owns the rail there); mobile
  // projects (pixel-5 / iphone-13) must.
  test("(g) desktop → no mobile rail toggle (third-column Panel path owns it)", async ({ page, isMobile }) => {
    test.skip(!!isMobile, "desktop-only");
    const filesRef = { count: 0 };
    await routeChanges(page, filesRef);
    await openCodeRailChat(page, [REPO_CHAT_SESSION]);
    await openRailSession(page, "Refactor auth flow");
    // Closed at rest (cave-xsq.7) — the strip reopens the third-column Panel…
    await page.locator(".workspace-rail-reopen").click({ timeout: 30_000 });
    await expect(page.locator(".workspace-rail")).toBeVisible({ timeout: RAIL_MOUNT_TIMEOUT });
    // …and the mobile toggle affordance is absent on desktop.
    await expect(page.locator(".mobile-code-rail-toggle")).toHaveCount(0);
  });

  // The mobile slide-over-sheet path lives in tests/mobile/code-rail-sheet.spec.ts
  // because Playwright's mobile projects (pixel-5 / iphone-13) only match specs
  // under tests/mobile/ (see playwright.config.ts testMatch). A mobile-only test
  // placed here would only ever run under the desktop project and self-skip.

  test("(f) the footer opens the terminal on demand without expanding the code rail", async ({ page }) => {
    const filesRef = { count: 0 };
    await routeChanges(page, filesRef);

    await openCodeRailChat(page, [REPO_CHAT_SESSION]);
    await openRailSession(page, "Refactor auth flow");

    // Closed at rest (cave-xsq.7) — open the rail via the reopen strip.
    await page.locator(".workspace-rail-reopen").click({ timeout: 30_000 });
    const rail = page.locator(".workspace-rail");
    await expect(rail).toBeVisible({ timeout: RAIL_MOUNT_TIMEOUT });

    // The footer keeps the terminal available alongside the compact Files rail.
    const terminalTab = page.getByRole("button", { name: "Terminal", exact: true });
    await expect(terminalTab).toBeVisible();
    await expect(rail).not.toHaveAttribute("data-fullscreen", "true");

    // Its host container is absent before the first click (genuine laziness —
    // the pty must not start early).
    const panel = page.getByRole("region", { name: "Chat terminal", includeHidden: true });
    await expect(panel).toBeHidden();
    await expect(panel.locator(".xterm")).toHaveCount(0);

    // Clicking Terminal mounts the host without forcing fullscreen. In
    // daemon-less e2e there is no live pty websocket bridge, so assert the host
    // wrapper mounts (not a working shell) and the placeholder is gone.
    await terminalTab.click();
    await expect(panel).toBeVisible();
    await expect(panel.locator(".xterm")).toBeVisible({ timeout: 15_000 });
    await expect(rail).not.toHaveAttribute("data-fullscreen", "true");
    await expect(rail.locator(".workspace-rail__soon")).toHaveCount(0);
  });

  test("(g) Changes tab Review button starts a new session carrying the commit-review prompt", async ({ page }) => {
    const filesRef = { count: 2 };
    await routeChanges(page, filesRef);

    // Capture the auto-sent opening prompt of the review session. The button
    // dispatches cave:agents-new-chat; ChatSurface opens a NEW chat whose
    // initialPrompt auto-sends through /api/chat/send — the honest end of the
    // wire. Reply with a minimal SSE stream so the chat settles.
    const sends: Array<{ prompt?: string }> = [];
    await page.route("**/api/chat/send", (route) => {
      sends.push(JSON.parse(route.request().postData() ?? "{}"));
      route.fulfill({
        contentType: "text/event-stream",
        body: 'data: {"type":"done"}\n\n',
      });
    });

    await openCodeRailChat(page, [REPO_CHAT_SESSION]);
    await openRailSession(page, "Refactor auth flow");

    await page.locator(".workspace-rail-reopen").click({ timeout: 30_000 });
    const rail = page.locator(".workspace-rail");
    await expect(rail).toBeVisible({ timeout: RAIL_MOUNT_TIMEOUT });

    await rail.getByRole("button", { name: "Changes", exact: true }).click();
    const review = rail.getByRole("button", { name: "Review in new session", exact: true });
    await expect(review).toBeVisible({ timeout: 15_000 });
    await expect(review).toBeEnabled();

    await review.click();

    // Background work (for example, the daily journal narrative) may share the
    // chat endpoint, so wait for the review send rather than assuming it is the
    // first request captured by this route.
    await expect
      .poll(
        () => sends.find(({ prompt }) => prompt?.includes("Review the uncommitted changes in /repo/alpha"))?.prompt,
        { timeout: 15_000 },
      )
      .toBeTruthy();
    const prompt =
      sends.find(({ prompt }) => prompt?.includes("Review the uncommitted changes in /repo/alpha"))?.prompt ?? "";
    expect(prompt).toContain("Review the uncommitted changes in /repo/alpha");
    expect(prompt).toContain("Changed files (2):");
    expect(prompt).toContain("src/file-0.ts");
    expect(prompt).toContain("git diff");
  });

  test("Chat's changes panel keeps neighbouring file names distinguishable (#6914)", async ({ page }) => {
    await page.route("**/api/changes**", (route) =>
      route.fulfill({
        json: {
          ok: true,
          repo: true,
          repoRoot: REPO_CHAT_ROOT,
          files: [
            { path: "src/components/session-changes-panel.tsx", status: "modified", insertions: 120, deletions: 30 },
            { path: "src/components/session-changes-rows.tsx", status: "modified", insertions: 4, deletions: 1 },
          ],
        },
      }),
    );
    await openCodeRailChat(page, [REPO_CHAT_SESSION]);
    await openRailSession(page, "Refactor auth flow");
    await page.locator(".workspace-rail-reopen").click({ timeout: 30_000 });
    const rail = page.locator(".workspace-rail");
    await expect(rail).toBeVisible({ timeout: RAIL_MOUNT_TIMEOUT });
    await rail.getByRole("button", { name: "Changes", exact: true }).click();
    const names = rail.locator(".session-changes-table-row bdi").filter({ hasText: /\.tsx$/ });
    await expect(names).toHaveCount(2, { timeout: 15_000 });
    // Names are cut from the start, so what shows is each name's tail. A
    // monospace label shows about (visible width / glyph width) characters.
    const shown = await names.evaluateAll((labels) =>
      labels.map((bdi) => {
        const label = bdi.parentElement!;
        const text = bdi.textContent ?? "";
        const glyph = label.scrollWidth / text.length;
        const visible = Math.min(text.length, Math.floor(label.clientWidth / glyph));
        return text.slice(text.length - visible);
      }),
    );
    expect(shown[0].length, `shows ${shown[0]}`).toBeGreaterThanOrEqual(10);
    expect(shown[1].length, `shows ${shown[1]}`).toBeGreaterThanOrEqual(10);
    expect(shown[0]).not.toBe(shown[1]);
  });
});
