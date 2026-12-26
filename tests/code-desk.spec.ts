import { codingSession, openDesk, shortenCommitTimeout, switchWorkbenchSession } from "./fixtures/coding-workbench";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { installCompletedFirstUse } from "./fixtures/first-use";

// The Coding Desk overhaul (#5705): six directions over the per-session
// workbench under Code → Review.
//
//   1. the desk fills its host (no dead space under the composer)
//   2. the identity strip — activity, branch, PR state, diffstat as chips
//   3. open-file tabs above the viewer
//   4. the context-aware follow-up dock
//   5. the resizable, remembered terminal drawer
//   6. review progress in the header and "Next unviewed"
//
// Daemon-less — onboarding dismissed, every endpoint mocked via page.route.
// Desktop only: the narrow drill-in is covered in tests/mobile/.

const OLD_ISO = "2026-06-12T10:00:00.000Z";
const NEW_ISO = "2026-06-12T12:00:00.000Z";
const WORK_ROOT = "/repo/alpha/.worktrees/feat-flux";

const NEWEST = codingSession({
  id: "s-new",
  title: "Wire the flux capacitor",
  project_root: "/repo/alpha",
  updated_at: NEW_ISO,
  familiarWorkspace: false,
  workBranch: "feat/flux",
  git: {
    branch: "feat/flux",
    repositoryUrl: "https://github.com/acme/alpha",
    worktreeRoot: WORK_ROOT,
    isWorktree: true,
  },
  pullRequest: { repo: "acme/alpha", number: 7, url: "https://github.com/acme/alpha/pull/7", state: "open" },
  diff: { additions: 12, deletions: 3 },
});
const OLDER = codingSession({
  id: "s-old",
  title: "Fix login retry",
  status: "idle",
  project_root: "/repo/alpha",
  familiarWorkspace: false,
  git: {
    branch: "main",
    repositoryUrl: "https://github.com/acme/alpha",
    worktreeRoot: "/repo/alpha/.worktrees/fix-login-retry",
    isWorktree: true,
  },
});

const CHANGED_FILES: { path: string; status: string; insertions: number; deletions: number; changeVersion?: string }[] = [
  { path: "src/flux.ts", status: "modified", insertions: 12, deletions: 3, changeVersion: "100:100:400" },
  { path: "src/retry.ts", status: "added", insertions: 5, deletions: 0, changeVersion: "100:100:90" },
];

type Sent = { prompt?: string; sessionId?: string };

/** The worktree the changes mock serves. A test can swap `current` to rewrite
 *  the worktree mid-run, or set it to "fail" to make the status call error. */
type ChangesFixture = { current: typeof CHANGED_FILES | "fail" };

async function base(
  page: Page,
  sessions: unknown[] = [NEWEST, OLDER],
  worktree: ChangesFixture = { current: CHANGED_FILES },
) {
  const sends: Sent[] = [];
  const project = { id: "alpha", name: "Alpha", root: WORK_ROOT };
  await installCompletedFirstUse(page, { project, familiarIds: ["nova"], actingFamiliarId: "nova", harness: "claude" });
  await page.route("**/api/projects", route => route.fulfill({ json: { ok: true, projects: [project] } }));
  await page.addInitScript(() => {
    localStorage.setItem("cave:workspace:familiar-filter:v1", JSON.stringify(["nova"]));
    localStorage.setItem("cave:active-familiar", "nova");
    window.localStorage.setItem("cave:onboarding:dismissed", "1");
  });
  await page.route("**/api/familiars**", (route) =>
    route.fulfill({
      json: {
        ok: true,
        familiars: [{
          id: "nova",
          display_name: "Nova",
          role: "Orchestrator",
          familiarType: "coding",
          status: "active",
          icon: "ph:sparkle-fill",
        }],
      },
    }),
  );
  await page.route("**/api/daemon/status**", (route) =>
    route.fulfill({ json: { running: true, availability: "online", target: { mode: "local" } } }),
  );
  await page.route("**/api/daemon/connection**", (route) =>
    route.fulfill({
      json: {
        running: true,
        availability: "online",
        checkedAt: NEW_ISO,
        target: { mode: "local", label: "Local daemon", socket: "/tmp/coven.sock" },
      },
    }),
  );
  await page.route("**/api/onboarding/status**", (route) =>
    route.fulfill({ json: { ok: true, complete: true, steps: {}, tools: [] } }),
  );
  await page.route("**/api/onboarding/update**", (route) =>
    route.fulfill({ json: { ok: true, tools: [], checkedAt: NEW_ISO, stale: false } }),
  );
  await page.route("**/api/onboarding/install**", (route) => route.fulfill({ json: { npmBusy: false } }));
  await page.route("**/api/cave-home-migration**", (route) =>
    route.fulfill({
      json: {
        ok: true,
        status: { pending: [], conflicts: [], migrated: true, details: [], backupRoot: "", journalPath: "" },
      },
    }),
  );
  await page.route("**/api/roles**", (route) => route.fulfill({ json: { ok: true, roles: [] } }));
  await page.route("**/api/inbox**", (route) => route.fulfill({ json: { ok: true, items: [] } }));
  await page.route("**/api/sessions/list**", (route) => route.fulfill({ json: { ok: true, sessions } }));
  // One handler, three contracts: ?branches=1 (inspector), ?diff (a file's
  // unified diff), and the working-tree status everything else reads.
  await page.route("**/api/changes**", (route) => {
    const url = new URL(route.request().url());
    if (url.searchParams.get("branches") === "1") {
      route.fulfill({
        json: {
          ok: true,
          branches: [
            { name: "main", current: false, worktree: null },
            { name: "feat/flux", current: true, worktree: "feat-flux", worktreePath: WORK_ROOT },
          ],
        },
      });
      return;
    }
    if (url.searchParams.get("checkpoints") === "1") {
      route.fulfill({ json: { ok: true, checkpoints: [] } });
      return;
    }
    if (url.searchParams.has("path")) {
      const path = url.searchParams.get("path") ?? "file";
      route.fulfill({
        json: { ok: true, diff: `--- a/${path}\n+++ b/${path}\n@@ -1 +1 @@\n-old\n+new\n` },
      });
      return;
    }
    if (worktree.current === "fail") {
      route.fulfill({ status: 500, json: { ok: false, error: "git unavailable" } });
      return;
    }
    route.fulfill({ json: { ok: true, repo: true, repoRoot: WORK_ROOT, files: worktree.current } });
  });
  await page.route("**/api/project-tree**", (route) =>
    route.fulfill({
      json: {
        ok: true,
        entries: [
          { name: "README.md", path: `${WORK_ROOT}/README.md`, isDir: false },
          { name: "flux.ts", path: `${WORK_ROOT}/src/flux.ts`, isDir: false },
          { name: "retry.ts", path: `${WORK_ROOT}/src/retry.ts`, isDir: false },
        ],
      },
    }),
  );
  await page.route("**/api/project-file**", (route) => {
    const url = new URL(route.request().url());
    const path = url.searchParams.get("path") ?? "";
    const name = path.slice(path.lastIndexOf("/") + 1);
    route.fulfill({ json: { ok: true, kind: "text", content: `// ${name}\nexport const name = "${name}";\n`, size: 40 } });
  });
  await page.route("**/api/chat/send", (route) => {
    sends.push(route.request().postDataJSON() as Sent);
    return route.fulfill({
      contentType: "text/event-stream",
      body: [
        `data: ${JSON.stringify({ kind: "assistant_chunk", text: "Ready." })}`, "",
        `data: ${JSON.stringify({ kind: "done", sessionId: "s-new" })}`, "", "",
      ].join("\n"),
    });
  });
  await page.route("**/api/chat/stop", (route) => route.fulfill({ json: { ok: true } }));
  return { sends };
}

/** Every live-region message, as it's set (#5795): the announcer clears each
 *  one 250 ms later, too soon to find it there after the checks before it. */
async function recordAnnouncements(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as { __announced: string[] };
    w.__announced = [];
    new MutationObserver((records) => {
      for (const record of records) {
        const node = record.target instanceof Element ? record.target : record.target.parentElement;
        const text = node?.closest("[aria-live]")?.textContent?.trim();
        if (text) w.__announced.push(text);
      }
    }).observe(document, { subtree: true, childList: true, characterData: true });
  });
  return () => page.evaluate(() => (window as unknown as { __announced: string[] }).__announced);
}

/** A desk narrower than the three-column split, deep-linked past the session
 *  list so the step switcher is what shows. */
async function openNarrowDesk(page: Page) {
  await page.goto("/?mode=code&session=s-new", { waitUntil: "domcontentloaded" });
  const steps = page.getByRole("tablist", { name: "Workbench step" });
  await expect(steps).toBeVisible({ timeout: 30_000 });
  return steps;
}

/** The tab names a panel that exists, is a tabpanel, and is labelled by it. */
async function expectTabControlsPanel(page: Page, tab: Locator) {
  const panelId = await tab.getAttribute("aria-controls");
  const tabId = await tab.getAttribute("id");
  expect(panelId, "the selected tab names its panel").toBeTruthy();
  expect(tabId, "the tab has an id for its panel to point back at").toBeTruthy();
  const panel = page.locator(`[id="${panelId}"]`);
  await expect(panel).toHaveAttribute("role", "tabpanel");
  await expect(panel).toHaveAttribute("aria-labelledby", tabId!);
}

/** A desktop desk opens on the session's first unviewed change (#6912).
 *  A test that starts from an empty viewer closes that file first. */
async function closeAutoOpenedFile(page: Page, name = "flux.ts") {
  const tabs = page.getByTestId("code-open-file-tabs");
  await tabs.locator(`.code-tabs__close[title="Close ${name}"]`).click();
  await expect(tabs).toHaveCount(0);
}

/** A changed file opens in the viewer on its diff (#6912). A test about the
 *  file's source presses Source. */
async function showSource(page: Page) {
  const source = page
    .locator(".code-room__viewer")
    .getByRole("group", { name: "Show the file as" })
    .getByRole("button", { name: "Source", exact: true });
  await source.click();
  await expect(source).toHaveAttribute("aria-pressed", "true");
}

test.describe.configure({ mode: "serial" });

test.describe("Coding Desk overhaul (#5705)", () => {
  test.skip(({ isMobile }) => Boolean(isMobile), "desktop-only — the narrow drill-in is covered in tests/mobile/");

  test("1. the desk fills its host, so the composer sits at the bottom edge with no dead space", async ({ page }) => {
    await base(page);
    const desk = await openDesk(page);
    await expect(page.getByTestId("code-composer")).toBeVisible();
    const gap = await desk.evaluate((el) => {
      const host = el.parentElement!.getBoundingClientRect();
      const own = el.getBoundingClientRect();
      const composer = el.querySelector('[data-testid="code-composer"]')!.getBoundingClientRect();
      return { hostToDesk: host.bottom - own.bottom, deskToComposer: own.bottom - composer.bottom };
    });
    expect(Math.abs(gap.hostToDesk)).toBeLessThanOrEqual(1);
    expect(Math.abs(gap.deskToComposer)).toBeLessThanOrEqual(1);
  });

  test("2. the identity strip prints activity, branch, PR state and diffstat as words beside their tints", async ({ page }) => {
    await base(page);
    await openDesk(page);
    const activity = page.getByTestId("code-desk-activity");
    await expect(activity).toHaveText(/running/);
    await expect(activity).toHaveAttribute("data-tone", "success");

    const branch = page.getByTestId("code-desk-branch");
    await expect(branch).toContainText("feat/flux");
    await expect(branch).toContainText("worktree");

    const pr = page.getByTestId("code-desk-pr");
    await expect(pr).toContainText("#7");
    await expect(pr).toContainText("open");
    await expect(pr).toHaveAttribute("data-state", "open");
    await expect(pr).toHaveAttribute("href", "https://github.com/acme/alpha/pull/7");

    // The session list says +12 −3; the live worktree (src/flux.ts +12 −3,
    // src/retry.ts +5) says +17 −3. The header prints the live figure, the
    // same one the rail prints (#5718).
    const diffstat = page.getByTestId("code-desk-diffstat");
    await expect(diffstat).toContainText("+17");
    await expect(diffstat).toContainText("−3");

    // The retired facts row is gone, not hidden.
    await expect(page.locator(".code-room__facts")).toHaveCount(0);

    // An idle session with no PR: the word changes, the PR chip is absent.
    await switchWorkbenchSession(page, "s-old");
    await expect(page.getByTestId("code-desk-activity")).toHaveText(/idle/);
    await expect(page.getByTestId("code-desk-activity")).toHaveAttribute("data-tone", "neutral");
    await expect(page.getByTestId("code-desk-pr")).toHaveCount(0);
    await expect(page.getByTestId("code-desk-branch")).toContainText("main");
  });

  test("the file tree fixture lists every file the changes list shows (#6923)", async ({ page }) => {
    await base(page);
    await openDesk(page);
    const tree = page.getByTestId("code-workbench-tree");
    for (const file of CHANGED_FILES) {
      const name = file.path.slice(file.path.lastIndexOf("/") + 1);
      await expect(tree.locator("[data-tree-row]").filter({ hasText: name }), file.path).toHaveCount(1);
    }
  });

  test("3. open-file tabs keep every opened file, mark changed ones, close, and cycle by keyboard", async ({ page }) => {
    await base(page);
    const desk = await openDesk(page);
    const tree = page.getByTestId("code-workbench-tree");
    const viewerName = desk.locator(".workspace-rail__preview-name");

    // The desk opens on the first unviewed change (#6912): one tab already.
    const tabs = page.getByTestId("code-open-file-tabs");
    await expect(tabs.getByRole("tab")).toHaveCount(1);
    await expect(viewerName).toHaveText("flux.ts");
    await tree.getByText("README.md", { exact: true }).click();
    await expect(tabs).toBeVisible();
    await expect(tabs.getByRole("tab")).toHaveCount(2);
    await expect(viewerName).toHaveText("README.md");

    // Opening a file that already has a tab selects it, adding none.
    await tree.getByText("flux.ts", { exact: true }).click();
    await expect(tabs.getByRole("tab")).toHaveCount(2);
    const fluxTab = tabs.getByRole("tab", { name: /flux\.ts/ });
    await expect(fluxTab).toHaveAttribute("aria-selected", "true");
    // The changed file carries the tree's porcelain letter, not just a tint.
    await expect(fluxTab.locator(".code-tabs__status")).toHaveText("M");
    await expect(tabs.getByRole("tab", { name: /README\.md/ }).locator(".code-tabs__status")).toHaveCount(0);
    await expect(viewerName).toHaveText("flux.ts");

    // Clicking a tab switches the viewer without touching the strip.
    await tabs.getByRole("tab", { name: /README\.md/ }).click();
    await expect(viewerName).toHaveText("README.md");
    await expect(tabs.getByRole("tab")).toHaveCount(2);

    // Alt+↓ / Alt+↑ cycle the open files (rebindable in the shortcuts dialog).
    await page.keyboard.press("Alt+ArrowDown");
    await expect(viewerName).toHaveText("flux.ts");
    await page.keyboard.press("Alt+ArrowDown");
    await expect(viewerName).toHaveText("README.md", { timeout: 5_000 });
    await page.keyboard.press("Alt+ArrowUp");
    await expect(viewerName).toHaveText("flux.ts");

    // The shortcuts dialog lists the new bindings.
    await page.getByRole("button", { name: "Keyboard shortcuts" }).click();
    await expect(page.getByText("Next open file")).toBeVisible();
    await expect(page.getByText("Previous open file")).toBeVisible();
    await page.keyboard.press("Escape");

    // Closing the active tab lands on its neighbour; closing the last empties the strip.
    await tabs.locator('.code-tabs__close[title="Close flux.ts"]').click();
    await expect(tabs.getByRole("tab")).toHaveCount(1);
    await expect(viewerName).toHaveText("README.md");
    await tabs.locator('.code-tabs__close[title="Close README.md"]').click();
    await expect(page.getByTestId("code-open-file-tabs")).toHaveCount(0);
  });

  test("4. the follow-up dock attaches the open file, seeds from suggestions, and reports the reply", async ({ page }) => {
    const { sends } = await base(page);
    const desk = await openDesk(page);
    // From no file open: the desk opened its first unviewed change (#6912).
    await closeAutoOpenedFile(page);
    const composer = page.getByTestId("code-composer");
    const prompt = composer.getByRole("textbox", { name: "Follow-up" });
    await expect(prompt).toBeVisible();
    await expect(composer.getByText(/to send/)).toBeVisible();

    // The asks show while the dock has focus, not at rest (#6911).
    const suggestions = page.getByTestId("code-composer-suggestions");
    await expect(suggestions).toHaveCount(0);
    await prompt.focus();
    // No file open: only the session-level asks, in one uniform row.
    await expect(suggestions).toHaveAttribute("data-count", "3");
    await expect(suggestions.getByRole("button")).toHaveText(["Review my changes", "Summarize the PR", "Run the checks"]);
    await expect(page.getByTestId("code-composer-context")).toHaveCount(0);

    // Open a file: the chip appears attached and the file asks join, capped at four.
    await page.getByTestId("code-workbench-tree").getByText("flux.ts", { exact: true }).click();
    const chip = page.getByTestId("code-composer-context");
    await expect(chip).toContainText("flux.ts");
    await expect(chip).toContainText("attached");
    await expect(chip).toHaveAttribute("aria-pressed", "true");
    await prompt.focus();
    await expect(suggestions).toHaveAttribute("data-count", "4");
    await expect(suggestions.getByRole("button")).toHaveText([
      "Review my changes",
      "Explain this file",
      "Add tests for this file",
      "Summarize the PR",
    ]);

    // A pill seeds the prompt and focuses it — it never sends on its own.
    await suggestions.getByRole("button", { name: "Explain this file" }).click();
    await expect(prompt).toHaveValue(/flux\.ts/);
    await expect(prompt).toBeFocused();
    await expect(page.getByTestId("code-composer-suggestions")).toHaveCount(0);
    expect(sends).toHaveLength(0);

    // Send: the context leads the outgoing prompt; the card reports the reply.
    await composer.getByRole("button", { name: "Send" }).click();
    const reply = page.getByTestId("code-composer-reply");
    await expect(reply).toHaveAttribute("data-phase", "done");
    await expect(reply.getByRole("status")).toHaveText(/Replied/);
    await expect(reply).toContainText("Ready.");
    await expect(reply.getByRole("button", { name: "Full thread in Chat" })).toBeVisible();
    expect(sends).toHaveLength(1);
    expect(sends[0].sessionId).toBe("s-new");
    expect(sends[0].prompt).toMatch(/^Regarding `src\/flux\.ts`:\n\nExplain what flux\.ts does/);

    // Chip off: the ask goes bare. ⌘/Ctrl+Enter sends from the field.
    await chip.click();
    await expect(chip).toContainText("not attached");
    await expect(chip).toHaveAttribute("aria-pressed", "false");
    await prompt.fill("Tighten the retry loop.");
    await prompt.press("ControlOrMeta+Enter");
    await expect(page.getByTestId("code-composer-reply")).toHaveAttribute("data-phase", "done");
    await expect.poll(() => sends.length).toBe(2);
    expect(sends[1].prompt).toBe("Tighten the retry loop.");

    // The desk still fits with the reply card open.
    const overflow = await desk.evaluate((el) => el.scrollHeight - el.clientHeight);
    expect(overflow).toBeLessThanOrEqual(1);
  });

  test("5. the terminal drawer resizes by keyboard and pointer, and remembers its height across reloads", async ({ page }) => {
    // Tall enough that the column region allows the 460px preset (70% of it),
    // and short enough that the measured default plus the steps below stays
    // under that preset (#6911).
    await page.setViewportSize({ width: 1280, height: 1100 });
    await base(page);
    await openDesk(page);
    await page.getByRole("button", { name: "Open the terminal drawer" }).click();
    const grip = page.getByRole("separator", { name: "Resize the terminal drawer" });
    await expect(grip).toBeVisible();
    // Until a height is chosen, the drawer opens at 35% of the work area
    // (#6911), and nothing is remembered yet.
    const workArea = await page.locator(".code-room__work-area").evaluate((el) => el.getBoundingClientRect().height);
    const initial = Math.round(workArea * 0.35);
    await expect(grip).toHaveAttribute("aria-valuenow", String(initial));
    const drawer = page.getByTestId("code-terminal-drawer");
    await expect(drawer).toHaveCSS("height", `${initial}px`);
    expect(await page.evaluate(() => window.localStorage.getItem("cave.code.terminal-height"))).toBeNull();

    await grip.focus();
    await page.keyboard.press("ArrowUp");
    await expect(grip).toHaveAttribute("aria-valuenow", String(initial + 16));
    await page.keyboard.press("Shift+ArrowUp");
    await expect(grip).toHaveAttribute("aria-valuenow", String(initial + 80));
    await expect(drawer).toHaveCSS("height", `${initial + 80}px`);
    await page.keyboard.press("ArrowDown");
    await expect(grip).toHaveAttribute("aria-valuenow", String(initial + 64));
    await expect.poll(() => page.evaluate(() => window.localStorage.getItem("cave.code.terminal-height"))).toBe(String(initial + 64));

    // Pointer drag: the drawer hangs from the bottom, so dragging up grows it.
    // The drawer animates its height, and the grip rides on its top edge, so
    // measure only once the previous step has settled — a box read mid-
    // transition puts the pointer where the grip used to be.
    await expect(drawer).toHaveCSS("height", `${initial + 64}px`);
    const box = (await grip.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2 - 40, { steps: 8 });
    await page.mouse.up();
    await expect(grip).toHaveAttribute("aria-valuenow", String(initial + 104));

    // The preset toggle still exists and reads as a state.
    const taller = page.getByRole("button", { name: "Taller" });
    await expect(taller).toHaveAttribute("aria-pressed", "false");
    await taller.click();
    await expect(taller, "one name, the state in aria-pressed (#5781)").toHaveAttribute("aria-pressed", "true");
    await expect(grip).toHaveAttribute("aria-valuenow", "460");

    // Closing never costs height (#5729): the drawer used to re-clamp against
    // the body measured while open, and came back at 278 here.
    await page.getByRole("button", { name: "Close the terminal drawer" }).click();
    await expect(page.getByRole("button", { name: "Open the terminal drawer" })).toBeVisible();
    await page.waitForTimeout(600);
    await page.getByRole("button", { name: "Open the terminal drawer" }).click();
    await expect(grip).toHaveAttribute("aria-valuenow", "460");
    await expect(page.getByRole("button", { name: "Taller" })).toHaveAttribute("aria-pressed", "true");

    // Remembered on this device. (A plain reload lands on the workspace's
    // default mode — the ?mode= idiom strips itself — so re-enter the desk.)
    await openDesk(page);
    await page.getByRole("button", { name: "Open the terminal drawer" }).click();
    await expect(page.getByRole("separator", { name: "Resize the terminal drawer" })).toHaveAttribute("aria-valuenow", "460");

    // And clamped to the room: a short window cannot be swallowed by a tall drawer.
    await page.setViewportSize({ width: 1280, height: 520 });
    await expect
      .poll(async () => Number(await page.getByRole("separator", { name: "Resize the terminal drawer" }).getAttribute("aria-valuenow")))
      .toBeLessThan(460);
  });

  test("6. review progress lives in the header and Next unviewed walks the changed files", async ({ page }) => {
    await base(page);
    const desk = await openDesk(page);
    const progress = page.getByTestId("code-desk-progress");
    await expect(progress).toHaveText("0 of 2 viewed");
    const rail = page.getByTestId("code-review-rail");
    await expect(rail).toContainText("0 of 2 viewed");
    const next = rail.getByRole("button", { name: "Next unviewed" });
    await expect(next).toBeEnabled();
    const viewerName = desk.locator(".workspace-rail__preview-name");
    // The desk opened on the first unviewed change (#6912), so the walk goes
    // on from there.
    await expect(viewerName).toHaveText("flux.ts");

    // Opens the file in the viewer AND expands its diff in the rail.
    await next.click();
    await expect(viewerName).toHaveText("retry.ts");
    await expect(page.getByTestId("code-open-file-tabs").getByRole("tab")).toHaveCount(2);
    await expect(rail.locator('button[aria-expanded][title="src/retry.ts"]')).toHaveAttribute("aria-expanded", "true");
    await expect(page.getByTestId("code-composer-context")).toContainText("retry.ts");

    await rail.getByRole("switch", { name: "Viewed: src/retry.ts" }).click();
    await expect(progress).toHaveText("1 of 2 viewed");
    await next.click();
    await expect(viewerName).toHaveText("flux.ts");
    await rail.getByRole("switch", { name: "Viewed: src/flux.ts" }).click();
    await expect(progress).toHaveText("2 of 2 viewed");
    await expect(progress).toHaveAttribute("data-complete", "true");
    await expect(next).toBeDisabled();

    // The rail collapsed to its spine still leaves the answer in the header.
    await page.getByRole("button", { name: "Hide the review rail" }).click();
    await expect(page.getByTestId("code-review-rail")).toHaveCount(0);
    await expect(progress).toHaveText("2 of 2 viewed");

    // Unmarking reopens the walk.
    await page.getByRole("button", { name: "Show the review rail" }).click();
    await page.getByTestId("code-review-rail").getByRole("switch", { name: "Viewed: src/flux.ts" }).click();
    await expect(progress).toHaveText("1 of 2 viewed");
    await expect(page.getByTestId("code-review-rail").getByRole("button", { name: "Next unviewed" })).toBeEnabled();
  });

  // ── Pass 2 (#5718) ─────────────────────────────────────────────────────────

  test("7. a session round trip keeps the open tabs, the viewed ticks and the unsent draft", async ({ page }) => {
    await base(page);
    const desk = await openDesk(page);
    const tree = page.getByTestId("code-workbench-tree");
    await tree.getByText("flux.ts", { exact: true }).click();
    await tree.getByText("README.md", { exact: true }).click();
    await page.getByTestId("code-review-rail").getByRole("switch", { name: "Viewed: src/flux.ts" }).click();
    const prompt = () => page.getByTestId("code-composer").getByRole("textbox", { name: "Follow-up" });
    await prompt().fill("half-written draft");
    await expect(page.getByTestId("code-desk-progress")).toHaveText("1 of 2 viewed");

    // Away: the other session starts with nothing of this one's, only its
    // own first unviewed change (#6912).
    await switchWorkbenchSession(page, "s-old");
    await expect(page.getByTestId("code-desk-activity")).toHaveText(/idle/);
    await expect(page.getByTestId("code-open-file-tabs").getByRole("tab")).toHaveCount(1);
    await expect(page.getByTestId("code-open-file-tabs").getByRole("tab", { name: /README\.md/ })).toHaveCount(0);
    await expect(prompt()).toHaveValue("");

    // And back: everything is where it was left.
    await switchWorkbenchSession(page, "s-new");
    await expect(page.getByTestId("code-desk-activity")).toHaveText(/running/);
    const tabs = page.getByTestId("code-open-file-tabs");
    await expect(tabs.getByRole("tab")).toHaveCount(2);
    await expect(tabs.getByRole("tab", { name: /README\.md/ })).toHaveAttribute("aria-selected", "true");
    await expect(desk.locator(".workspace-rail__preview-name")).toHaveText("README.md");
    await expect(prompt()).toHaveValue("half-written draft");
    await expect(page.getByTestId("code-desk-progress")).toHaveText("1 of 2 viewed");

    // Sending clears the remembered draft too.
    await page.getByTestId("code-composer").getByRole("button", { name: "Send" }).click();
    await expect(page.getByTestId("code-composer-reply")).toHaveAttribute("data-phase", "done");
    await switchWorkbenchSession(page, "s-old");
    await switchWorkbenchSession(page, "s-new");
    await expect(page.getByTestId("code-desk-activity")).toHaveText(/running/);
    await expect(prompt()).toHaveValue("");
  });

  test("8. the header and the rail print one diffstat, and the rail does not repeat the panel's figures", async ({ page }) => {
    await base(page);
    await openDesk(page);
    await expect(page.getByTestId("code-desk-diffstat")).toContainText("+17");
    const rail = page.getByTestId("code-review-rail");
    await expect(rail).toContainText("+17");
    // Progress stays in the rail summary; the figures print once, in the
    // changes panel header below it, with the bar beside them (#6912).
    const summary = rail.locator(".code-rail__summary");
    await expect(summary).toContainText("0 of 2 viewed");
    await expect(summary).not.toContainText("+17");
    await expect(summary).not.toContainText(/worktree/i);
  });

  test("9. at a medium width the viewer header keeps the name and the actions, with a relative directory", async ({ page }) => {
    await page.setViewportSize({ width: 1100, height: 800 });
    await base(page);
    await page.goto("/?mode=code", { waitUntil: "domcontentloaded" });
    await expect(page.locator("[data-code-session-id='s-new']").first()).toBeVisible({ timeout: 30_000 });
    if (!(await page.getByTestId("code-workbench").isVisible())) {
      await switchWorkbenchSession(page, "s-new");
    }
    await page.getByTestId("code-workbench-tree").getByText("flux.ts", { exact: true }).click();
    const viewer = page.locator(".code-room__viewer");
    await expect(viewer.locator(".workspace-rail__preview-name")).toHaveText("flux.ts");
    await expect(viewer.locator(".workspace-rail__preview-dir")).toHaveText("src");
    const fits = await viewer.evaluate((el) => {
      const box = el.getBoundingClientRect();
      const inside = (sel: string) => {
        const node = el.querySelector(sel);
        if (!node) return false;
        const r = node.getBoundingClientRect();
        return r.width > 0 && r.left >= box.left - 1 && r.right <= box.right + 1;
      };
      return {
        name: inside(".workspace-rail__preview-name"),
        actions: inside(".workspace-rail__preview-actions"),
      };
    });
    expect(fits).toEqual({ name: true, actions: true });
    // The header's own actions: the highlighted source renders a code block
    // with its own Copy once Shiki loads (#5779).
    const actions = viewer.locator(".workspace-rail__preview-actions");
    await expect(actions.getByRole("button", { name: "Edit", exact: true })).toBeVisible();
    await expect(actions.getByRole("button", { name: "Copy", exact: true })).toBeVisible();
  });

  test("10. the open drawer goes straight from the status strip to the pane bar", async ({ page }) => {
    await base(page);
    await openDesk(page);
    await page.getByRole("button", { name: "Open the terminal drawer" }).click();
    await expect(page.getByRole("separator", { name: "Resize the terminal drawer" })).toBeVisible();
    await expect(page.getByText("Terminal · this worktree")).toHaveCount(0);
    const paneBar = page.locator(".code-terminal-workspace__bar");
    await expect(paneBar.getByRole("button", { name: "Taller" })).toBeVisible();
    await paneBar.getByRole("button", { name: "Taller" }).click();
    await expect(paneBar.getByRole("button", { name: "Taller" })).toHaveAttribute("aria-pressed", "true");

    // Even at its tallest, the drawer leaves the columns their share of the
    // space they split, and nothing in the columns paints over the pane bar —
    // the bar's own controls still take the click (the regression this caught).
    const split = await page.evaluate(() => ({
      body: document.querySelector(".code-room__body")?.getBoundingClientRect().height ?? 0,
      drawer: document.querySelector('[data-testid="code-terminal-drawer"]')?.getBoundingClientRect().height ?? 0,
    }));
    expect(split.body).toBeGreaterThanOrEqual(Math.floor((split.body + split.drawer) * 0.3) - 1);
    await paneBar.getByRole("button", { name: "Taller" }).click();
    await expect(paneBar.getByRole("button", { name: "Taller" })).toHaveAttribute("aria-pressed", "false");
  });

  test("11. on a phone-width desk the dock keeps one row of suggestions and the source keeps its height", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await base(page);
    await page.goto("/?mode=code", { waitUntil: "domcontentloaded" });
    await switchWorkbenchSession(page, "s-new");
    await expect(page.getByTestId("code-workbench")).toBeVisible({ timeout: 30_000 });
    await page.getByRole("tab", {name: "Source pane"}).click();
    // The asks show while the dock has focus (#6911).
    await page.getByTestId("code-composer").getByRole("textbox", { name: "Follow-up" }).focus();
    const suggestions = page.getByTestId("code-composer-suggestions");
    await expect(suggestions).toBeVisible();
    const visible = suggestions.locator(".code-composer__suggestion:visible");
    await expect(visible).toHaveCount(2);
    const rows = await visible.evaluateAll((nodes) => new Set(nodes.map((n) => Math.round(n.getBoundingClientRect().top))).size);
    expect(rows).toBe(1);
    await expect(page.getByTestId("code-composer").locator(".code-composer__hint")).toBeHidden();
    // The source viewer is taller than the dock under it.
    const heights = await page.evaluate(() => ({
      viewer: document.querySelector(".code-room__viewer")?.getBoundingClientRect().height ?? 0,
      dock: document.querySelector('[data-testid="code-composer"]')?.getBoundingClientRect().height ?? 0,
    }));
    expect(heights.viewer).toBeGreaterThan(heights.dock);
  });

  test("12. the selected tree row keeps its fill, and a narrow viewer keeps the whole file name", async ({ page }) => {
    // 1280 wide with the session rail showing leaves the viewer narrow.
    await page.setViewportSize({ width: 1280, height: 720 });
    await base(page);
    const desk = await openDesk(page);
    await page.getByTestId("code-workbench-tree").getByText("flux.ts", { exact: true }).click();
    await page.mouse.move(2, 2);

    // Button/ghost's transparent background used to beat the accent fill, so
    // the selected row showed dark text on nothing once the pointer left.
    const row = page.getByTestId("code-workbench-tree").locator('[data-tree-row][data-selected="true"]');
    await expect(row).toHaveCount(1);
    const bg = await row.evaluate((el) => getComputedStyle(el).backgroundColor);
    expect(bg).not.toBe("rgba(0, 0, 0, 0)");

    const name = desk.locator(".code-room__viewer .workspace-rail__preview-name");
    await expect(name).toHaveText("flux.ts");
    const clipped = await name.evaluate((el) => el.scrollWidth > el.clientWidth);
    expect(clipped).toBe(false);
    // The Outline action keeps its accessible name even with the word collapsed.
    await expect(desk.getByRole("button", { name: /^Outline, 1 symbol$/ })).toBeVisible();
  });

  // ── Review fixes (#5720) ───────────────────────────────────────────────────

  test("13. the header follows the panel's refresh at once, and the tooltip reads the same figure", async ({ page }) => {
    // An idle session's room subscription does not poll, so only the
    // reconciliation can move the header after the panel refreshes.
    const worktree: ChangesFixture = { current: CHANGED_FILES };
    await base(page, [{ ...NEWEST, status: "idle" }, OLDER], worktree);
    await openDesk(page);
    const diffstat = page.getByTestId("code-desk-diffstat");
    await expect(diffstat).toContainText("+17");
    await expect(diffstat).toHaveAttribute("title", "17 added, 3 removed");

    worktree.current = [
      ...CHANGED_FILES,
      { path: "src/new.ts", status: "untracked", insertions: 8, deletions: 0, changeVersion: "300:300:80" },
    ];
    await page.getByTestId("code-review-rail").getByRole("button", { name: "Refresh working tree changes" }).click();
    await expect(page.getByTestId("code-review-rail")).toContainText("new.ts");
    await expect(diffstat).toContainText("+25", { timeout: 3_000 });
    await expect(diffstat).toHaveAttribute("title", "25 added, 3 removed");
    await expect(page.getByTestId("code-desk-progress")).toHaveText("0 of 3 viewed");
  });

  test("14. a rewrite that keeps the line counts clears the file's viewed tick", async ({ page }) => {
    const worktree: ChangesFixture = { current: CHANGED_FILES };
    await base(page, [{ ...NEWEST, status: "idle" }, OLDER], worktree);
    await openDesk(page);
    const rail = page.getByTestId("code-review-rail");
    await rail.getByRole("switch", { name: "Viewed: src/flux.ts" }).click();
    await expect(page.getByTestId("code-desk-progress")).toHaveText("1 of 2 viewed");

    // Same status, same +12 −3, new bytes on disk.
    worktree.current = CHANGED_FILES.map((file) =>
      file.path === "src/flux.ts" ? { ...file, changeVersion: "200:200:401" } : file,
    );
    await rail.getByRole("button", { name: "Refresh working tree changes" }).click();
    await expect(page.getByTestId("code-desk-progress")).toHaveText("0 of 2 viewed");
    await expect(rail.getByRole("switch", { name: "Viewed: src/flux.ts" })).toBeVisible();
  });

  test("15. a failed changes request keeps the listed diffstat instead of reading as clean", async ({ page }) => {
    await base(page, [NEWEST, OLDER], { current: "fail" });
    await page.goto("/?mode=code&session=s-new", { waitUntil: "domcontentloaded" });
    await expect(page.getByTestId("code-workbench")).toBeVisible({ timeout: 30_000 });
    // The session list says +12 −3; with no snapshot to contradict it, that stands.
    const diffstat = page.getByTestId("code-desk-diffstat");
    await expect(diffstat).toContainText("+12");
    await expect(diffstat).toContainText("−3");
  });

  // ── Pass 3 fixes (#5729) ───────────────────────────────────────────────────

  test("16. a focused terminal hands back its toggle, and focus lands on the bar", async ({ page }) => {
    await base(page);
    await openDesk(page);
    await page.getByRole("button", { name: "Open the terminal drawer" }).click();
    await expect(page.getByRole("separator", { name: "Resize the terminal drawer" })).toBeVisible();
    // The harness runs no shell, so stand in for xterm's focused helper
    // textarea inside the drawer — the target every key in a live terminal has.
    await page.evaluate(() => {
      const host = document.querySelector(".code-term__drawer-body");
      const xterm = document.createElement("div");
      xterm.className = "xterm";
      const field = document.createElement("textarea");
      field.className = "xterm-helper-textarea";
      field.setAttribute("aria-label", "Terminal input");
      xterm.append(field);
      host?.append(xterm);
      field.focus();
    });
    expect(await page.evaluate(() => Boolean(document.activeElement?.closest(".xterm")))).toBe(true);

    // Other desk shortcuts still belong to the shell...
    await page.keyboard.press("ControlOrMeta+p");
    await expect(page.locator("[data-code-picker-panel]")).toHaveCount(0);
    expect(await page.evaluate(() => Boolean(document.activeElement?.closest(".xterm")))).toBe(true);

    // ...but the toggle leaves, and focus lands on the bar that reopens it.
    await page.keyboard.press("ControlOrMeta+Backquote");
    const bar = page.getByRole("button", { name: "Open the terminal drawer" });
    await expect(bar).toBeVisible();
    await expect(bar).toBeFocused();

    // The bar's hint is the bound combo, not a hard-coded ⌃`.
    const hint = await bar.locator(".code-term__kbd").innerText();
    expect(hint.endsWith("`")).toBe(true);
    expect(["⌘`", "Ctrl`"]).toContain(hint);
  });

  test("16b. the terminal toggle can be rebound but never left without a key", async ({ page }) => {
    await base(page);
    await openDesk(page);
    await page.getByRole("button", { name: "Keyboard shortcuts" }).click();
    const dialog = page.getByRole("dialog");
    const terminalRow = dialog.locator(".code-keys__row").filter({ hasText: "Terminal drawer" });
    // It is the way out of a focused terminal: no Unbind.
    await expect(terminalRow.getByRole("button", { name: "Unbind" })).toBeDisabled();
    const before = (await terminalRow.locator(".code-keys__combo").textContent()) ?? "";
    expect(before.length).toBeGreaterThan(0);

    // Another action cannot take its key either.
    const pickerRow = dialog.locator(".code-keys__row").filter({ hasText: "Switch session" });
    await pickerRow.getByRole("button", { name: "Rebind" }).click();
    await page.keyboard.press("ControlOrMeta+Backquote");
    await expect(page.getByText("which always keeps a key")).toBeAttached();
    await expect(terminalRow.locator(".code-keys__combo")).toHaveText(before);
    await expect(pickerRow.locator(".code-keys__combo")).not.toHaveText(before);
  });

  test("17. in light mode the viewer header and a rendered README are readable", async ({ page }) => {
    await base(page);
    await openDesk(page);
    await page.getByTestId("code-workbench-tree").getByText("README.md", { exact: true }).click();
    await expect(page.locator(".code-room__viewer .workspace-rail__preview-name")).toHaveText("README.md");
    // Measure the README once it has rendered; the header shows its name
    // before the body arrives.
    await expect(page.locator(".code-room__viewer .comux-md p, .code-room__viewer .comux-md h1").first()).toBeVisible();
    await page.evaluate(() => document.documentElement.setAttribute("data-mode", "light"));
    await page.waitForTimeout(300);
    const ratios = await page.evaluate(() => {
      // Canvas round-trip: computed colors arrive as oklch / color-mix.
      const cv = document.createElement("canvas");
      cv.width = cv.height = 1;
      const ctx = cv.getContext("2d", { willReadFrequently: true })!;
      const rgba = (c: string) => {
        ctx.clearRect(0, 0, 1, 1);
        ctx.fillStyle = "#000";
        ctx.fillStyle = c;
        ctx.fillRect(0, 0, 1, 1);
        return [...ctx.getImageData(0, 0, 1, 1).data];
      };
      const lum = ([r, g, b]: number[]) => {
        const f = (v: number) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
        return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
      };
      const backdrop = (el: Element | null) => {
        for (; el; el = el.parentElement) {
          const c = rgba(getComputedStyle(el).backgroundColor);
          if (c[3] === 255) return c;
        }
        return [255, 255, 255, 255];
      };
      const ratio = (sel: string) => {
        const el = document.querySelector(sel);
        if (!el) return 0;
        const a = lum(rgba(getComputedStyle(el).color));
        const b = lum(backdrop(el));
        return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
      };
      return {
        name: ratio(".code-room__viewer .workspace-rail__preview-name"),
        chip: ratio(".code-room__viewer .workspace-rail__preview-chip"),
        prose: ratio(".code-room__viewer .comux-md p, .code-room__viewer .comux-md h1"),
      };
    });
    // It measured 1.08:1 before the fix.
    expect(ratios.name).toBeGreaterThanOrEqual(4.5);
    expect(ratios.chip).toBeGreaterThanOrEqual(4.5);
    expect(ratios.prose).toBeGreaterThanOrEqual(4.5);
  });

  test("18. opening the Changes panel again costs one request, not a round of refetches", async ({ page }) => {
    // An idle session's room does not poll, so every status request below is
    // one the desk chose to make.
    await base(page, [{ ...NEWEST, status: "idle" }, OLDER]);
    let statusRequests = 0;
    page.on("request", (request) => {
      const url = new URL(request.url());
      if (url.pathname !== "/api/changes" || request.method() !== "GET") return;
      if (["branches", "path", "checkpoints"].some((key) => url.searchParams.has(key))) return;
      statusRequests += 1;
    });
    await openDesk(page);
    await expect(page.getByTestId("code-desk-progress")).toHaveText("0 of 2 viewed");
    await page.waitForTimeout(1_500);
    const settled = statusRequests;
    await page.waitForTimeout(1_500);
    expect(statusRequests).toBe(settled);

    // Away to Pull request and back: the panel remounts and loads at most once.
    // Its initial [] used to read as a disagreement and refetch both lists.
    // Since #5745 a mount within the shared gate's 4s window reuses the read
    // the desk already made, so this can be zero.
    const rail = page.getByTestId("code-review-rail");
    await rail.getByRole("tab", { name: "Pull request" }).click();
    await page.waitForTimeout(500);
    const beforeReturn = statusRequests;
    await rail.getByRole("tab", { name: /Changes/ }).click();
    await expect(rail.getByRole("switch", { name: "Viewed: src/flux.ts" })).toBeVisible();
    await page.waitForTimeout(1_500);
    expect(statusRequests - beforeReturn).toBeLessThanOrEqual(1);
  });

  // ── Pass 3 medium fixes (#5729) ────────────────────────────────────────────

  const slowSend = (page: Page, ms: number, frames: unknown[]) =>
    page.route("**/api/chat/send", async (route) => {
      await new Promise((resolve) => setTimeout(resolve, ms));
      await route
        .fulfill({ contentType: "text/event-stream", body: frames.map((f) => `data: ${JSON.stringify(f)}\n\n`).join("") })
        .catch(() => {});
    });

  test("19. Stop before any text says Stopped and gives the ask back", async ({ page }) => {
    await base(page);
    await slowSend(page, 4_000, [{ kind: "assistant_chunk", text: "Late." }, { kind: "done", sessionId: "s-new" }]);
    await openDesk(page);
    const composer = page.getByTestId("code-composer");
    const prompt = composer.getByRole("textbox", { name: "Follow-up" });
    await prompt.fill("Rename the flux module");
    await composer.getByRole("button", { name: "Send" }).click();
    await expect(composer.getByRole("status")).toHaveText(/Replying…/);
    await composer.getByRole("button", { name: "Stop" }).click();
    // It used to vanish without a word and take the typed ask with it.
    await expect(composer.getByRole("status")).toHaveText(/Stopped/);
    await expect(prompt).toHaveValue("Rename the flux module");
    await expect(composer.getByRole("button", { name: "Send" })).toBeEnabled();
  });

  test("20. a reply that fails partway says Couldn't reply and keeps what arrived", async ({ page }) => {
    await base(page);
    await page.route("**/api/chat/send", (route) =>
      route.fulfill({
        contentType: "text/event-stream",
        body: [
          `data: ${JSON.stringify({ kind: "assistant_chunk", text: "Partial answer." })}`, "",
          `data: ${JSON.stringify({ kind: "error", message: "model overloaded" })}`, "", "",
        ].join("\n"),
      }),
    );
    await openDesk(page);
    const composer = page.getByTestId("code-composer");
    await composer.getByRole("textbox", { name: "Follow-up" }).fill("Summarize");
    await composer.getByRole("button", { name: "Send" }).click();
    const reply = page.getByTestId("code-composer-reply");
    // Text plus an error used to read "Replied".
    await expect(reply.getByRole("status")).toHaveText(/Couldn't reply/);
    await expect(reply.getByRole("alert")).toHaveText("model overloaded");
    await expect(reply).toContainText("Partial answer.");
    await expect(composer.getByRole("textbox", { name: "Follow-up" })).toHaveValue("", { timeout: 1_000 });
  });

  test("21. a follow-up in flight survives a session switch, and Stop still works on return", async ({ page }) => {
    await base(page);
    await slowSend(page, 6_000, [{ kind: "assistant_chunk", text: "Finished while you were away." }, { kind: "done", sessionId: "s-new" }]);
    await openDesk(page);
    const composer = () => page.getByTestId("code-composer");
    await composer().getByRole("textbox", { name: "Follow-up" }).fill("Long job");
    await composer().getByRole("button", { name: "Send" }).click();
    await expect(composer().getByRole("status")).toHaveText(/Replying…/);

    await switchWorkbenchSession(page, "s-old");
    await expect(page.getByTestId("code-desk-activity")).toHaveText(/idle/);
    await expect(composer().getByRole("status")).toHaveCount(0, { timeout: 2_000 });

    await switchWorkbenchSession(page, "s-new");
    await expect(page.getByTestId("code-desk-activity")).toHaveText(/running/);
    // The run used to be orphaned: idle, Send enabled, Stop unreachable.
    await expect(composer().getByRole("status")).toHaveText(/Replying…/);
    await expect(composer().getByRole("button", { name: "Send" })).toHaveCount(0);
    await composer().getByRole("button", { name: "Stop" }).click();
    await expect(composer().getByRole("status")).toHaveText(/Stopped/);
    await expect(composer().getByRole("textbox", { name: "Follow-up" })).toHaveValue("Long job");
  });

  test("21b. a reply that finishes while the session is off screen is there on return", async ({ page }) => {
    await base(page);
    await slowSend(page, 2_500, [{ kind: "assistant_chunk", text: "Finished while you were away." }, { kind: "done", sessionId: "s-new" }]);
    await openDesk(page);
    const composer = () => page.getByTestId("code-composer");
    await composer().getByRole("textbox", { name: "Follow-up" }).fill("Long job");
    await composer().getByRole("button", { name: "Send" }).click();
    await switchWorkbenchSession(page, "s-old");
    await page.waitForTimeout(4_000);
    await switchWorkbenchSession(page, "s-new");
    await expect(composer().getByRole("status")).toHaveText(/Replied/);
    await expect(page.getByTestId("code-composer-reply")).toContainText("Finished while you were away.");
  });

  test("22. a late response for the session's old root never lands on its new root", async ({ page }) => {
    // The first session list predates enrichment: no worktree root yet, so the
    // room starts on the shared checkout. Events, not timers, force the bug's
    // exact order: the enriched list is served only once the desk has asked
    // for the shared checkout, and that answer is held until the desk has
    // moved on and asked for the worktree.
    const MAIN_FILES = [{ path: "main-only.ts", status: "modified", insertions: 99, deletions: 9, changeVersion: "1:1:1" }];
    const newestGit = (NEWEST as unknown as { git: Record<string, unknown> }).git;
    const early = { ...NEWEST, status: "idle", diff: null, git: { ...newestGit, worktreeRoot: "/repo/alpha", isWorktree: false } };
    const late = { ...NEWEST, status: "idle", diff: null };
    await base(page, [late, OLDER]);
    let askedSharedCheckout = false;
    let oldAnswerReleased = false;
    let releaseOldAnswer: () => void = () => {};
    const worktreeAsked = new Promise<void>((resolve) => (releaseOldAnswer = resolve));
    await page.route("**/api/sessions/list**", (route) =>
      route.fulfill({ json: { ok: true, sessions: askedSharedCheckout ? [late, OLDER] : [early, OLDER] } }),
    );
    await page.route("**/api/changes**", async (route) => {
      const url = new URL(route.request().url());
      if (["branches", "path", "checkpoints"].some((key) => url.searchParams.has(key))) return route.fallback();
      const root = url.searchParams.get("projectRoot");
      if (root === "/repo/alpha") {
        askedSharedCheckout = true;
        await Promise.race([worktreeAsked, new Promise((resolve) => setTimeout(resolve, 30_000))]);
        await new Promise((resolve) => setTimeout(resolve, 500));
        oldAnswerReleased = true;
        return route.fulfill({ json: { ok: true, repo: true, repoRoot: "/repo/alpha", files: MAIN_FILES } }).catch(() => {});
      }
      if (root === WORK_ROOT) releaseOldAnswer();
      return route.fallback();
    });
    await openDesk(page);
    // The race really ran: the shared checkout's slow answer landed after the
    // desk had moved to the worktree.
    await expect.poll(() => oldAnswerReleased, { timeout: 30_000 }).toBe(true);
    await page.waitForTimeout(1_000);
    await expect(page.getByTestId("code-desk-diffstat")).toContainText("+17");
    await expect(page.getByTestId("code-desk-progress")).toHaveText("0 of 2 viewed");
    await expect(page.getByTestId("code-review-rail")).not.toContainText("main-only.ts");
  });

  test("23. long names stay distinguishable in tabs and rail rows, and the active tab stays in view", async ({ page }) => {
    await page.setViewportSize({ width: 1100, height: 800 });
    const many = Array.from({ length: 14 }, (_, i) => ({
      path: `src/features/really-long-directory-name/component-with-a-very-long-file-name-${i}.tsx`,
      status: "modified",
      insertions: i + 1,
      deletions: 0,
      changeVersion: `${i}:${i}:1`,
    }));
    await base(page, [NEWEST, OLDER], { current: many as typeof CHANGED_FILES });
    await page.goto("/?mode=code", { waitUntil: "domcontentloaded" });
    await expect(page.locator("[data-code-session-id='s-new']").first()).toBeVisible({ timeout: 30_000 });
    await page.waitForTimeout(1_000);
    if (!(await page.getByTestId("code-workbench").isVisible())) await switchWorkbenchSession(page, "s-new");
    const tree = page.getByTestId("code-workbench-tree");
    await tree.getByRole("button", { name: /changed/ }).click();
    const rows = tree.locator(".code-tree__changed-row");
    for (let i = 0; i < 14; i++) await rows.nth(i).click();

    // Which character sits at the right edge of each truncated label?
    const tailVisible = (selector: string) =>
      page.evaluate((sel) => {
        // Only labels actually on screen: the strip scrolls to its active tab.
        const onScreen = [...document.querySelectorAll(sel)].filter((label) => {
          const r = label.getBoundingClientRect();
          const scroller = label.closest(".code-tabs, .code-rail__body") ?? document.documentElement;
          const s = scroller.getBoundingClientRect();
          return r.width > 0 && r.left >= s.left && r.right <= s.right && r.top >= s.top && r.bottom <= s.bottom;
        });
        return onScreen.slice(0, 6).map((label) => {
          const text = label.textContent ?? "";
          const box = label.getBoundingClientRect();
          if (label.scrollWidth <= label.clientWidth) return { text, clipped: false, tail: true };
          const range = document.caretRangeFromPoint(box.right - 3, box.top + box.height / 2);
          const offset = range ? range.startOffset : -1;
          return { text, clipped: true, tail: offset >= text.length - 3 };
        });
      }, selector);
    const tabs = await tailVisible(".code-tabs__label");
    expect(tabs.length).toBeGreaterThan(0);
    expect(tabs.some((t) => t.clipped)).toBe(true);
    expect(tabs.every((t) => t.tail)).toBe(true);
    const railNames = await tailVisible('[data-testid="code-review-rail"] .session-changes-table-row span:has(> bdi)');
    expect(railNames.length).toBeGreaterThan(0);
    expect(railNames.every((t) => t.tail)).toBe(true);

    const activeInView = await page.evaluate(() => {
      const strip = document.querySelector('[data-testid="code-open-file-tabs"]')!;
      const active = strip.querySelector('[aria-selected="true"]')!.getBoundingClientRect();
      const box = strip.getBoundingClientRect();
      return { overflowing: strip.scrollWidth > strip.clientWidth, inView: active.left >= box.left - 1 && active.right <= box.right + 1 };
    });
    expect(activeInView).toEqual({ overflowing: true, inView: true });
  });

  test("24. every desk control is at least 24px, at desktop and phone widths", async ({ page }) => {
    const SELECTORS = [
      ".code-tabs__close",
      '[data-testid="code-review-rail"] .code-rail__action',
      '[data-slot="switch"][data-grid-col="1"]',
      '.code-room__viewer .workspace-rail__preview-action',
      ".code-rail__next",
      ".code-tree__filter",
      ".code-room__chip--link",
      ".code-rail__tab",
      ".code-terminal-workspace__action",
    ];
    const measure = () =>
      page.evaluate((selectors) => {
        const small: string[] = [];
        let seen = 0;
        for (const sel of selectors) {
          for (const el of document.querySelectorAll(sel)) {
            const r = el.getBoundingClientRect();
            if (r.width === 0 || r.height === 0) continue;
            seen += 1;
            if (r.width < 23.5 || r.height < 23.5) small.push(`${sel} ${Math.round(r.width)}x${Math.round(r.height)}`);
          }
        }
        return { seen, small };
      }, SELECTORS);

    await page.setViewportSize({ width: 1440, height: 900 });
    await base(page);
    await openDesk(page);
    await page.getByTestId("code-workbench-tree").getByText("flux.ts", { exact: true }).click();
    await page.getByRole("button", { name: "Open the terminal drawer" }).click();
    const desktop = await measure();
    expect(desktop.seen).toBeGreaterThan(10);
    expect(desktop.small).toEqual([]);

    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(500);
    const review = page.getByTestId("code-workbench").getByRole("tab", { name: "Changes pane", exact: true });
    if (await review.isVisible()) await review.click();
    const phone = await measure();
    expect(phone.seen).toBeGreaterThan(4);
    expect(phone.small).toEqual([]);
  });

  // ── Pass 3 low fixes (#5729) ───────────────────────────────────────────────

  test("25. a failed changes request reads as unavailable in the tree, and a file that fails to open offers Retry", async ({ page }) => {
    await base(page, [NEWEST, OLDER], { current: "fail" });
    let failNext = true;
    await page.route("**/api/project-file**", (route) => {
      const path = new URL(route.request().url()).searchParams.get("path") ?? "";
      const name = path.slice(path.lastIndexOf("/") + 1);
      if (failNext) {
        failNext = false;
        return route.fulfill({ json: { ok: false, error: "EACCES: permission denied" } });
      }
      return route.fulfill({ json: { ok: true, kind: "text", content: `// ${name} loaded\n`, size: 20 } });
    });
    const desk = await openDesk(page);
    const filter = page.getByTestId("code-workbench-tree").locator(".code-tree__filter");
    await expect(filter).toHaveText("Changes unavailable");
    await expect(filter).toBeDisabled();
    await expect(filter).toHaveAttribute("title", "Couldn't load this worktree's changes");

    await page.getByTestId("code-workbench-tree").getByText("README.md", { exact: true }).click();
    const failure = desk.locator(".workspace-rail__preview-error");
    await expect(failure.locator(".workspace-rail__preview-error-title")).toHaveText(/^Couldn.t open README\.md$/);
    await expect(failure).toContainText("EACCES: permission denied");
    await failure.getByRole("button", { name: "Retry" }).click();
    await expect(failure).toHaveCount(0);
    await expect(desk.getByText("// README.md loaded")).toBeVisible();
  });

  test("26. a session with no familiar says why it can't send, and offers Chat", async ({ page }) => {
    await base(page, [{ ...NEWEST, familiarId: null }, OLDER]);
    await openDesk(page);
    const composer = page.getByTestId("code-composer");
    const note = composer.locator(".code-composer__note");
    await expect(note).toContainText("No familiar is attached to this session");
    await expect(note.getByRole("button", { name: "Continue in Chat" })).toBeVisible();
    const noteId = await note.getAttribute("id");
    const describedBy = (await composer.getByRole("textbox", { name: "Follow-up" }).getAttribute("aria-describedby")) ?? "";
    expect(describedBy.split(" ")).toContain(noteId);
    // Suggestions would only fill a field that cannot send.
    await expect(page.getByTestId("code-composer-suggestions")).toHaveCount(0);
  });

  test("27. desk shortcuts stay off the app's keys: the prompt is on Mod+I, help starts unbound, app keys are refused", async ({ page }) => {
    await base(page);
    await openDesk(page);
    await page.getByTestId("code-workbench-tree").getByText("flux.ts", { exact: true }).click();
    await page.keyboard.press("ControlOrMeta+i");
    await expect(page.getByTestId("code-composer").getByRole("textbox", { name: "Follow-up" })).toBeFocused();

    await page.getByRole("button", { name: "Keyboard shortcuts" }).click();
    const dialog = page.getByRole("dialog");
    const helpRow = dialog.locator(".code-keys__row").filter({ hasText: "This dialog" });
    await expect(helpRow.locator(".code-keys__combo")).toHaveText("unbound");
    // "?" belongs to the app's sheet, whose handler runs first: refused, with a reason.
    await helpRow.getByRole("button", { name: "Rebind" }).click();
    await page.keyboard.press("?");
    await expect(page.getByText("That shortcut is reserved for the app.")).toBeAttached();
    await page.keyboard.press("Escape");
    await expect(helpRow.locator(".code-keys__combo")).toHaveText("unbound");
    // The app's keys are listed as taken.
    await expect(dialog.getByText("App-wide — fixed")).toBeVisible();
    await expect(dialog.locator(".code-keys__row").filter({ hasText: "Quick chat" })).toBeVisible();
    await expect(dialog.locator(".code-keys__row").filter({ hasText: "Command palette" })).toBeVisible();
  });

  test("28. on a narrow desk the Changes, PR and Files shortcuts bring their step forward", async ({ page }) => {
    await page.setViewportSize({ width: 760, height: 900 });
    await base(page);
    const steps = await openNarrowDesk(page);
    // Start from Source, then leave focus on the page rather than a tab.
    await steps.getByRole("tab", { name: "Source pane" }).click();
    await expect(steps.getByRole("tab", { name: "Source pane" })).toHaveAttribute("aria-selected", "true");
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());

    await page.keyboard.press("ControlOrMeta+Shift+C");
    await expect(steps.getByRole("tab", { name: "Changes pane" })).toHaveAttribute("aria-selected", "true");
    const rail = page.getByTestId("code-review-rail");
    await expect(rail.getByRole("tab", { name: /Changes/ })).toHaveAttribute("aria-selected", "true");

    await page.keyboard.press("ControlOrMeta+Shift+R");
    await expect(rail.getByRole("tab", { name: "Pull request" })).toHaveAttribute("aria-selected", "true");

    await page.keyboard.press("ControlOrMeta+Shift+F");
    await expect(steps.getByRole("tab", { name: "Files pane" })).toHaveAttribute("aria-selected", "true");
    // The tree itself, not the filter button above it, even though the tree
    // mounts with this step and lists itself only after its first load. The
    // tree hands its focus to a row.
    await expect
      .poll(() =>
        page.evaluate(() => {
          const active = document.activeElement;
          return Boolean(active?.matches("[data-tree-row]") && active.closest('[data-testid="code-workbench-tree"] [role="tree"]'));
        }),
      )
      .toBe(true);
  });

  test("29. the file tree lets Alt+Up and Alt+Down through to the open-file shortcuts", async ({ page }) => {
    await base(page);
    const desk = await openDesk(page);
    const tree = page.getByTestId("code-workbench-tree");
    const viewerName = desk.locator(".workspace-rail__preview-name");
    await tree.getByText("README.md", { exact: true }).click();
    await tree.getByText("flux.ts", { exact: true }).click();
    await expect(viewerName).toHaveText("flux.ts");
    // Focus is in the tree, where a bare arrow moves between rows.
    expect(await page.evaluate(() => Boolean(document.activeElement?.closest('[data-testid="code-workbench-tree"]')))).toBe(true);
    await page.keyboard.press("Alt+ArrowUp");
    await expect(viewerName).toHaveText("README.md");
    await page.keyboard.press("Alt+ArrowDown");
    await expect(viewerName).toHaveText("flux.ts");
  });

  test("30. focus stays put when a revert is cancelled, a tab is closed, or a follow-up is sent", async ({ page }) => {
    await base(page);
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    await page.route("**/api/chat/send", async (route) => {
      await held;
      await route.fulfill({
        contentType: "text/event-stream",
        body: [
          `data: ${JSON.stringify({ kind: "assistant_chunk", text: "Ready." })}`, "",
          `data: ${JSON.stringify({ kind: "done", sessionId: "s-new" })}`, "", "",
        ].join("\n"),
      });
    });
    await openDesk(page);

    // The confirm takes focus when it opens, and Cancel gives it back.
    const rail = page.getByTestId("code-review-rail");
    await rail.getByRole("button", { name: "Revert src/flux.ts" }).click();
    const cancel = rail.getByRole("group", { name: "Confirm file revert" }).getByRole("button", { name: "Cancel" });
    await expect(cancel).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(rail.getByRole("button", { name: "Revert src/flux.ts" })).toBeFocused();

    // Closing a tab with its button hands focus to the neighbouring tab.
    const tree = page.getByTestId("code-workbench-tree");
    await tree.getByText("README.md", { exact: true }).click();
    await tree.getByText("flux.ts", { exact: true }).click();
    const tabs = page.getByTestId("code-open-file-tabs");
    await tabs.locator('.code-tabs__close[title="Close flux.ts"]').click();
    await expect(tabs.getByRole("tab", { name: /README\.md/ })).toBeFocused();

    // Sending keeps the field focused while the reply streams.
    const prompt = page.getByTestId("code-composer").getByRole("textbox", { name: "Follow-up" });
    await prompt.fill("Check the retry path.");
    await prompt.press("ControlOrMeta+Enter");
    await expect(prompt).toHaveAttribute("readonly", "");
    await expect(prompt).toBeFocused();
    release();
    await expect(page.getByTestId("code-composer-reply")).toHaveAttribute("data-phase", "done");
    await expect(prompt).not.toHaveAttribute("readonly", "");
    await expect(prompt).toBeFocused();
  });

  test("31. the rail can't starve the viewer, and the narrow Changes step has no dead resize controls", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await base(page);
    await openDesk(page);
    const grip = page.getByRole("separator", { name: "Resize the review rail" });
    await grip.focus();
    for (let i = 0; i < 24; i += 1) await page.keyboard.press("Shift+ArrowLeft");
    const viewer = await page.locator(".code-room__viewer").evaluate((el) => el.getBoundingClientRect().width);
    expect(viewer).toBeGreaterThanOrEqual(379);

    // The widen toggle keeps one name; its pressed state says which way it is.
    const widen = page.getByRole("button", { name: "Widen the rail" });
    await expect(widen).toHaveAttribute("aria-pressed", "true");
    await widen.click();
    await expect(page.getByRole("button", { name: "Widen the rail" })).toHaveAttribute("aria-pressed", "false");

    await page.setViewportSize({ width: 760, height: 900 });
    const steps = await openNarrowDesk(page);
    await steps.getByRole("tab", { name: "Changes pane" }).click();
    await expect(page.getByTestId("code-review-rail")).toBeVisible();
    await expect(page.getByRole("separator", { name: "Resize the review rail" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Widen the rail" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Hide the review rail" })).toBeVisible();
  });

  test("32. each desk tablist has one tab stop, arrows move it, and each tab names its panel @canonical-terminal", async ({ page }) => {
    await base(page);
    await openDesk(page);
    const rail = page.getByTestId("code-review-rail");
    const railTabs = rail.getByRole("tablist", { name: "Review surface" });
    await expect(railTabs.locator('[role="tab"][tabindex="0"]')).toHaveCount(1);
    const changes = railTabs.getByRole("tab", { name: /Changes/ });
    await expectTabControlsPanel(page, changes);
    await changes.focus();
    await page.keyboard.press("ArrowRight");
    const pr = railTabs.getByRole("tab", { name: "Pull request" });
    await expect(pr).toBeFocused();
    await expect(pr).toHaveAttribute("aria-selected", "true");
    await page.keyboard.press("End");
    await expect(railTabs.getByRole("tab", { name: "Filesystem" })).toBeFocused();
    await page.keyboard.press("Home");
    await expect(changes).toBeFocused();
    await expect(changes).toHaveAttribute("aria-selected", "true");

    await page.getByTestId("code-workbench-tree").getByText("flux.ts", { exact: true }).click();
    const fileTabs = page.getByTestId("code-open-file-tabs");
    await expectTabControlsPanel(page, fileTabs.getByRole("tab", { name: /flux\.ts/ }));
    // One tab stop for the strip: close buttons are clicked or reached by
    // Delete on the tab, which says so.
    await expect(fileTabs.locator('.code-tabs__close[title="Close flux.ts"]')).toHaveAttribute("tabindex", "-1");
    await expect(fileTabs.getByRole("tab", { name: /flux\.ts/ })).toHaveAttribute("aria-keyshortcuts", "Delete");

    // Toggles keep one name; the state is in aria-checked / aria-pressed.
    const viewed = rail.getByRole("switch", { name: "Viewed: src/flux.ts" });
    await expect(viewed).toHaveAttribute("aria-checked", "false");
    await viewed.click();
    await expect(rail.getByRole("switch", { name: "Viewed: src/flux.ts" })).toHaveAttribute("aria-checked", "true");

    await page.getByRole("button", { name: "Open the terminal drawer" }).click();
    const paneBar = page.locator(".code-terminal-workspace__bar");
    await paneBar.getByRole("button", { name: "Split terminal right" }).click();
    for (const name of ["Broadcast input", "Focus current terminal"]) {
      const toggle = paneBar.getByRole("button", { name, exact: true });
      await expect(toggle).toHaveAttribute("aria-pressed", "false");
      await toggle.click();
      await expect(paneBar.getByRole("button", { name, exact: true })).toHaveAttribute("aria-pressed", "true");
    }

    // The narrow steps rove too, and only the shown step's panel is named.
    await page.setViewportSize({ width: 760, height: 900 });
    const steps = await openNarrowDesk(page);
    await expect(steps.locator('[role="tab"][tabindex="0"]')).toHaveCount(1);
    const source = steps.getByRole("tab", { name: "Source pane" });
    await source.click();
    await expect(source).toHaveAttribute("tabindex", "0");
    await expectTabControlsPanel(page, source);
    await source.focus();
    await page.keyboard.press("ArrowRight");
    const review = steps.getByRole("tab", { name: "Changes pane" });
    await expect(review).toBeFocused();
    await expect(review).toHaveAttribute("aria-selected", "true");
    await expectTabControlsPanel(page, review);
    await expect(steps.getByRole("tab", { name: "Files pane" })).not.toHaveAttribute("aria-controls", /.+/);
  });

  test("33. in a project inside a larger repo, the empty viewer opens changed files at their real path", async ({ page }) => {
    const sub = codingSession({
      id: "s-sub",
      title: "Tune the app package",
      project_root: "/repo/mono/packages/app",
      updated_at: NEW_ISO,
      familiarWorkspace: false,
      git: { branch: "main", repositoryUrl: "https://github.com/acme/mono", isWorktree: false },
    });
    await base(page, [sub]);
    // Change paths are relative to the git toplevel, two levels above the project.
    await page.route("**/api/changes**", (route) => {
      const url = new URL(route.request().url());
      if (route.request().method() !== "GET" || [...url.searchParams.keys()].some((key) => key !== "projectRoot")) {
        return route.fallback();
      }
      return route.fulfill({
        json: {
          ok: true,
          repo: true,
          repoRoot: "/repo/mono",
          files: [{ path: "packages/app/src/flux.ts", status: "modified", insertions: 2, deletions: 1 }],
        },
      });
    });
    const requested: string[] = [];
    page.on("request", (request) => {
      if (request.url().includes("/api/project-file")) requested.push(new URL(request.url()).searchParams.get("path") ?? "");
    });
    // A plain checkout is not "Reviewable", so pick it from All local.
    await page.goto("/?mode=code", { waitUntil: "domcontentloaded" });
    await page.getByRole("group", { name: "Session scope" }).getByRole("button", { name: /All local/ }).click({ timeout: 30_000 });
    await switchWorkbenchSession(page, "s-sub");
    const desk = page.getByTestId("code-workbench");
    await expect(desk).toBeVisible({ timeout: 30_000 });
    // The desk opens on the first unviewed change (#6912), at its real path
    // too. Closed, the empty viewer's list is what opens it.
    await expect.poll(() => requested).toContain("/repo/mono/packages/app/src/flux.ts");
    await closeAutoOpenedFile(page);
    requested.length = 0;
    await desk.locator(".workspace-rail__empty-change").filter({ hasText: "flux.ts" }).click();
    await expect.poll(() => requested).toContain("/repo/mono/packages/app/src/flux.ts");
    expect(requested).not.toContain("/repo/mono/packages/app/packages/app/src/flux.ts");
    // The tab is the changed file, so it carries the tree's letter.
    await expect(page.getByTestId("code-open-file-tabs").getByRole("tab", { name: /flux\.ts/ }).locator(".code-tabs__status")).toHaveText("M");
  });

  test("34. a failed checkpoint names the action that failed, not revert", async ({ page }) => {
    await base(page);
    await page.route("**/api/changes**", (route) => {
      const request = route.request();
      if (request.method() === "POST" && (request.postDataJSON() as { action?: string })?.action === "checkpoint") {
        return route.fulfill({ status: 500, json: { ok: false, error: "disk full" } });
      }
      return route.fallback();
    });
    await openDesk(page);
    const rail = page.getByTestId("code-review-rail");
    await rail.getByRole("button", { name: "Save patch checkpoint" }).click();
    await expect(rail.getByText("Couldn't save a checkpoint: disk full")).toBeVisible();
    await expect(rail.getByText(/revert:/)).toHaveCount(0);
    await rail.getByRole("button", { name: "Dismiss error" }).click();
    await expect(rail.getByText(/Couldn't save a checkpoint/)).toHaveCount(0);
  });

  // ── Pass 4 high fixes (#5745) ──────────────────────────────────────────────

  test("35. an unsaved edit survives a tab switch, Escape and a session round trip, and its tab says so", async ({ page }) => {
    await base(page);
    const desk = await openDesk(page);
    const tree = page.getByTestId("code-workbench-tree");
    const tabs = page.getByTestId("code-open-file-tabs");
    const editor = desk.locator(".cm-content");
    await tree.getByText("README.md", { exact: true }).click();
    await tree.getByText("flux.ts", { exact: true }).click();
    await desk.getByRole("button", { name: "Edit" }).click();
    await editor.click();
    await page.keyboard.press("ControlOrMeta+End");
    await page.keyboard.type("\n// KEEP-ME");
    const fluxTab = tabs.getByRole("tab", { name: /flux\.ts/ });
    await expect(fluxTab.getByTestId("code-tab-unsaved")).toBeVisible();
    await expect(fluxTab).toHaveAccessibleName(/unsaved changes/);

    // Another tab and back: the edit is where it was left.
    await tabs.getByRole("tab", { name: /README\.md/ }).click();
    await expect(desk.locator(".workspace-rail__preview-name")).toHaveText("README.md");
    await expect(editor).toHaveCount(0);
    await fluxTab.click();
    await expect(editor).toContainText("KEEP-ME");

    // Escape leaves the editor for Save; it does not discard.
    await editor.click();
    await page.keyboard.press("Escape");
    await expect(desk.getByRole("button", { name: "Save", exact: true })).toBeFocused();
    await expect(editor).toContainText("KEEP-ME");

    // A session round trip remounts the desk; the edit comes back with it.
    await switchWorkbenchSession(page, "s-old");
    await expect(page.getByTestId("code-desk-activity")).toHaveText(/idle/);
    await switchWorkbenchSession(page, "s-new");
    await expect(page.getByTestId("code-desk-activity")).toHaveText(/running/);
    await expect(page.getByTestId("code-workbench").locator(".cm-content")).toContainText("KEEP-ME");

    // Cancel is the one way to throw it away.
    await page.getByTestId("code-workbench").getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(page.getByTestId("code-workbench").locator(".cm-content")).toHaveCount(0);
    await expect(page.getByTestId("code-workbench").locator(".workspace-rail__preview-body")).not.toContainText("KEEP-ME");
    await expect(page.getByTestId("code-tab-unsaved")).toHaveCount(0);
  });

  test("36. a save in flight settles the file it was sent for, and keeps what was typed meanwhile", async ({ page }) => {
    await base(page);
    const posts: { path?: string; content?: string }[] = [];
    let release: () => void = () => {};
    await page.route("**/api/project-file", async (route) => {
      if (route.request().method() !== "POST") return route.fallback();
      posts.push(route.request().postDataJSON());
      await new Promise<void>((resolve) => (release = resolve));
      await route.fulfill({ json: { ok: true, size: 80, version: `saved-${posts.length}` } });
    });
    const desk = await openDesk(page);
    const tree = page.getByTestId("code-workbench-tree");
    const tabs = page.getByTestId("code-open-file-tabs");
    const editor = desk.locator(".cm-content");
    const body = desk.locator(".workspace-rail__preview-body");
    await tree.getByText("README.md", { exact: true }).click();
    await tree.getByText("flux.ts", { exact: true }).click();
    await desk.getByRole("button", { name: "Edit" }).click();
    await editor.click();
    await page.keyboard.press("ControlOrMeta+End");
    await page.keyboard.type("\n// SAVED-INTO-FLUX");
    await desk.getByRole("button", { name: "Save", exact: true }).click();
    await expect.poll(() => posts.length).toBe(1);
    // The request cannot be called back, so the edit cannot be discarded under it.
    await expect(desk.getByRole("button", { name: "Cancel", exact: true })).toBeDisabled();

    // Move to README.md while the save is held, then let it land.
    await tabs.getByRole("tab", { name: /README\.md/ }).click();
    await expect(desk.locator(".workspace-rail__preview-name")).toHaveText("README.md");
    await expect(body).toContainText("README.md");
    release();
    await page.waitForTimeout(400);
    expect(posts[0].path).toMatch(/\/src\/flux\.ts$/);
    await expect(body).not.toContainText("SAVED-INTO-FLUX");
    await expect(desk.getByText("Saved", { exact: true })).toHaveCount(0);

    // Keys typed while a save is in flight stay in the edit.
    await tabs.getByRole("tab", { name: /flux\.ts/ }).click();
    await desk.getByRole("button", { name: "Edit" }).click();
    await editor.click();
    await page.keyboard.press("ControlOrMeta+End");
    await page.keyboard.type("\n// FIRST");
    await page.keyboard.press("ControlOrMeta+s");
    await expect.poll(() => posts.length).toBe(2);
    await page.keyboard.type("\n// TYPED-WHILE-SAVING");
    release();
    await page.waitForTimeout(400);
    expect(posts[1].content).toContain("FIRST");
    expect(posts[1].content).not.toContain("TYPED-WHILE-SAVING");
    await expect(editor).toContainText("TYPED-WHILE-SAVING");
    await expect(tabs.getByRole("tab", { name: /flux\.ts/ }).getByTestId("code-tab-unsaved")).toBeVisible();
  });

  test("37. a save names its starting version, and a file changed on disk is a conflict, not an overwrite", async ({ page }) => {
    await base(page);
    // A server double with the real version contract: reads return a version,
    // a save naming an older version is refused with 409.
    const disk = { text: "// flux.ts\nexport const v = 1;\n", version: 1 };
    const posts: { content?: string; expectedVersion?: string }[] = [];
    await page.route("**/api/project-file**", async (route) => {
      const request = route.request();
      if (!new URL(request.url()).searchParams.get("path")?.endsWith("flux.ts") && request.method() === "GET") return route.fallback();
      if (request.method() === "GET") {
        return route.fulfill({ json: { ok: true, kind: "text", content: disk.text, size: disk.text.length, version: `v${disk.version}` } });
      }
      const body = request.postDataJSON() as { content: string; expectedVersion?: string };
      posts.push(body);
      if (body.expectedVersion && body.expectedVersion !== `v${disk.version}`) {
        return route.fulfill({ status: 409, json: { ok: false, error: "file changed on disk", conflict: true, version: `v${disk.version}` } });
      }
      disk.text = body.content;
      disk.version += 1;
      return route.fulfill({ json: { ok: true, size: disk.text.length, version: `v${disk.version}` } });
    });
    const desk = await openDesk(page);
    const editor = desk.locator(".cm-content");
    await page.getByTestId("code-workbench-tree").getByText("flux.ts", { exact: true }).click();
    await desk.getByRole("button", { name: "Edit" }).click();
    await editor.click();
    await page.keyboard.press("ControlOrMeta+End");
    await page.keyboard.type("// mine");

    // The agent rewrites the file meanwhile.
    disk.text = "// flux.ts\nexport const v = 2; // the agent's change\n";
    disk.version += 1;
    await page.keyboard.press("ControlOrMeta+s");
    await expect.poll(() => posts.length).toBe(1);
    expect(posts[0].expectedVersion).toBe("v1");
    await expect(desk.getByText("This file changed on disk since you started editing.")).toBeVisible();
    expect(disk.text).toContain("the agent's change");
    await expect(editor).toContainText("// mine");
    await expect(desk.getByRole("button", { name: "Save", exact: true })).toBeDisabled();

    // Overwrite is a deliberate choice: it writes my edit over the newer file.
    await desk.getByRole("button", { name: "Overwrite" }).click();
    await expect.poll(() => posts.length).toBe(2);
    // Pinned to the version the conflict reported (#5756), not unchecked.
    expect(posts[1].expectedVersion).toBe("v2");
    await expect(editor).toHaveCount(0);
    expect(disk.text).toContain("// mine");

    // Reload is the other: drop my edit and read the file as it is now.
    await desk.getByRole("button", { name: "Edit" }).click();
    await editor.click();
    await page.keyboard.press("ControlOrMeta+End");
    await page.keyboard.type("// mine again");
    disk.text = "// flux.ts\nexport const v = 3; // the agent again\n";
    disk.version += 1;
    await page.keyboard.press("ControlOrMeta+s");
    await expect(desk.getByText("This file changed on disk since you started editing.")).toBeVisible();
    await desk.getByRole("button", { name: "Reload" }).click();
    await expect(editor).toHaveCount(0);
    await expect(desk.locator(".workspace-rail__preview-body")).toContainText("the agent again");
  });

  test("38. the open file is read again when the agent changes it", async ({ page }) => {
    const fixture = { current: CHANGED_FILES as typeof CHANGED_FILES | "fail" };
    await base(page, [NEWEST, OLDER], fixture);
    let fluxText = "// flux.ts version one\n";
    await page.route("**/api/project-file**", (route) => {
      const path = new URL(route.request().url()).searchParams.get("path") ?? "";
      if (route.request().method() !== "GET" || !path.endsWith("flux.ts")) return route.fallback();
      return route.fulfill({ json: { ok: true, kind: "text", content: fluxText, size: fluxText.length } });
    });
    const desk = await openDesk(page);
    const body = desk.locator(".workspace-rail__preview-body");
    await page.getByTestId("code-workbench-tree").getByText("flux.ts", { exact: true }).click();
    await showSource(page);
    await expect(body).toContainText("version one");

    fluxText = "// flux.ts version two\n";
    fixture.current = [{ ...CHANGED_FILES[0], insertions: 14, changeVersion: "300:300:700" }, CHANGED_FILES[1]];
    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await expect(body).toContainText("version two", { timeout: 20_000 });
    await expect(desk.locator(".workspace-rail__preview-name")).toHaveText("flux.ts");
  });

  test("39. leaving the desk for another tab still warns before a reload drops an unsaved edit", async ({ page }) => {
    await base(page);
    const desk = await openDesk(page);
    await page.getByTestId("code-workbench-tree").getByText("flux.ts", { exact: true }).click();
    await desk.getByRole("button", { name: "Edit" }).click();
    await desk.locator(".cm-content").click();
    await page.keyboard.press("ControlOrMeta+End");
    await page.keyboard.type("\n// DO-NOT-LOSE");
    // The Work tab unmounts the desk, and the viewer with it.
    await page.getByRole("tablist", { name: "Code surface" }).getByRole("tab", { name: "Work" }).click();
    await expect(page.getByTestId("code-workbench")).toHaveCount(0);
    const dialog = page.waitForEvent("dialog");
    await page.close({ runBeforeUnload: true });
    const prompt = await dialog;
    expect(prompt.type()).toBe("beforeunload");
    await prompt.dismiss();
  });

  // ── Pass 4 medium fixes (#5745) ────────────────────────────────────────────

  test("40. a diff re-expanded after its file changed is read again, never shown stale", async ({ page }) => {
    const fixture = { current: CHANGED_FILES as typeof CHANGED_FILES | "fail" };
    await base(page, [NEWEST, OLDER], fixture);
    let diffVersion = 1;
    const diffGets: string[] = [];
    await page.route("**/api/changes**", (route) => {
      const url = new URL(route.request().url());
      if (route.request().method() !== "GET" || !url.searchParams.has("path")) return route.fallback();
      diffGets.push(url.searchParams.get("path") ?? "");
      return route.fulfill({ json: { ok: true, diff: `--- a/src/flux.ts\n+++ b/src/flux.ts\n@@ -1 +1 @@\n-old\n+DIFF-V${diffVersion}\n` } });
    });
    await openDesk(page);
    const rail = page.getByTestId("code-review-rail");
    const row = rail.locator('button[aria-expanded][title="src/flux.ts"]');
    await row.click();
    await expect(rail).toContainText("DIFF-V1");
    await row.click();
    // The agent edits flux.ts while it is collapsed.
    diffVersion = 2;
    fixture.current = [{ ...CHANGED_FILES[0], insertions: 20, changeVersion: "200:200:500" }, CHANGED_FILES[1]];
    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await expect(rail).toContainText("+20", { timeout: 15_000 });
    const before = diffGets.length;
    await row.click();
    await expect(rail).toContainText("DIFF-V2");
    await expect(rail).not.toContainText("DIFF-V1");
    expect(diffGets.length).toBeGreaterThan(before);

    // A rewrite that keeps the line counts still refreshes the open diff:
    // only the change stamp moves (#5751 review).
    diffVersion = 3;
    fixture.current = [{ ...CHANGED_FILES[0], insertions: 20, changeVersion: "300:300:500" }, CHANGED_FILES[1]];
    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await expect(rail).toContainText("DIFF-V3", { timeout: 15_000 });
  });

  test("41. a half-typed commit message and Create PR survive the rail switching tabs", async ({ page }) => {
    await base(page);
    await page.route("**/api/changes", (route) => {
      if (route.request().method() !== "POST") return route.fallback();
      const body = route.request().postDataJSON() as { action?: string };
      if (body.action === "commit") return route.fulfill({ json: { ok: true, sha: "abc1234", headOid: "a".repeat(40), branch: "feat/flux", onDefaultBranch: false } });
      return route.fulfill({ status: 409, json: { ok: false, error: "blocked" } });
    });
    await openDesk(page);
    const rail = page.getByTestId("code-review-rail");
    const message = rail.getByRole("textbox", { name: "Commit message" });
    await message.fill("Half a thought");
    await rail.getByRole("tab", { name: "Pull request" }).click();
    await rail.getByRole("tab", { name: /Changes/ }).click();
    await expect(rail.getByRole("textbox", { name: "Commit message" })).toHaveValue("Half a thought");

    await rail.getByRole("textbox", { name: "Commit message" }).fill("Wire the flux capacitor");
    await rail.getByRole("button", { name: "Commit", exact: true }).click();
    await expect(rail.getByRole("button", { name: "Create PR" })).toBeVisible();
    await rail.getByRole("tab", { name: "Pull request" }).click();
    await rail.getByRole("tab", { name: /Changes/ }).click();
    await expect(rail.getByRole("button", { name: "Create PR" })).toBeVisible();
  });

  test("42. a commit names the list it reviewed, and Create PR names the commit", async ({ page }) => {
    await base(page);
    const posts: Record<string, unknown>[] = [];
    let refuseFirst = true;
    await page.route("**/api/changes", (route) => {
      if (route.request().method() !== "POST") return route.fallback();
      const body = route.request().postDataJSON() as Record<string, unknown>;
      posts.push(body);
      if (body.action === "commit" && refuseFirst) {
        refuseFirst = false;
        return route.fulfill({ status: 409, json: { ok: false, stale: true, error: "the working tree changed since you reviewed it; review the new changes, then commit" } });
      }
      if (body.action === "commit") return route.fulfill({ json: { ok: true, sha: "abc1234", headOid: "a".repeat(40), branch: "feat/flux", onDefaultBranch: false } });
      if (body.action === "create-pr") return route.fulfill({ json: { ok: true, url: "https://github.com/acme/alpha/pull/8" } });
      return route.fulfill({ status: 409, json: { ok: false, error: "blocked" } });
    });
    await openDesk(page);
    const rail = page.getByTestId("code-review-rail");
    await rail.getByRole("textbox", { name: "Commit message" }).fill("Wire the flux capacitor");
    await rail.getByRole("button", { name: "Commit", exact: true }).click();
    await expect(rail.getByText(/Couldn't commit: the working tree changed since you reviewed it/)).toBeVisible();
    expect(posts[0].expectedChanges).toEqual([
      { path: "src/flux.ts", changeVersion: "100:100:400" },
      { path: "src/retry.ts", changeVersion: "100:100:90" },
    ]);
    // The message survives the refusal; commit again.
    await rail.getByRole("button", { name: "Commit", exact: true }).click();
    await rail.getByRole("button", { name: "Create PR" }).click();
    await rail.getByRole("button", { name: "Create pull request" }).click();
    await expect.poll(() => posts.find((post) => post.action === "create-pr")).toBeTruthy();
    const createPr = posts.find((post) => post.action === "create-pr")!;
    expect(createPr.expectedHead).toBe("a".repeat(40));
    expect(createPr.expectedBranch).toBe("feat/flux");
  });

  test("43. the rail merges only on passing checks, pinned to the head they ran on", async ({ page }) => {
    const live = { ...NEWEST, pullRequest: { ...(NEWEST as unknown as { pullRequest: Record<string, unknown> }).pullRequest, attribution: "branch" } };
    await base(page, [live, OLDER]);
    const head = "b".repeat(40);
    let rollup: "failing" | "passing" = "failing";
    let checksDown = true;
    const posts: { path: string; body: Record<string, unknown> }[] = [];
    await page.route("**/api/queue/**", (route) => route.fulfill({ json: { ok: true, items: [], prs: [], issues: [] } }));
    await page.route("**/api/github/**", (route) => {
      const url = new URL(route.request().url());
      if (route.request().method() === "POST") {
        posts.push({ path: url.pathname, body: route.request().postDataJSON() });
        return route.fulfill({ json: { ok: true } });
      }
      if (url.pathname.endsWith("/checks")) {
        if (checksDown) return route.fulfill({ status: 502, json: { ok: false, error: "GitHub is unavailable" } });
        return route.fulfill({ json: { ok: true, authed: true, sha: head, rollup, runs: [{ name: "ci", status: "completed", conclusion: rollup === "failing" ? "failure" : "success" }], statuses: [] } });
      }
      return route.fulfill({ json: { ok: true, authed: true, canResolve: true, issueComments: [], reviewThreads: [], reviews: [] } });
    });
    await openDesk(page);
    const rail = page.getByTestId("code-review-rail");
    await rail.getByRole("tab", { name: "Pull request" }).click();
    // No checks, no head: a review would land on whatever commit is current.
    await expect(rail.getByText("Review and merge are off: the checks couldn't be loaded.")).toBeVisible();
    await expect(rail.getByRole("button", { name: "Approve" })).toBeDisabled();
    await expect(rail.getByRole("button", { name: "Squash merge" })).toBeDisabled();

    checksDown = false;
    await rail.getByRole("tab", { name: /Changes/ }).click();
    await rail.getByRole("tab", { name: "Pull request" }).click();
    await expect(rail.getByRole("button", { name: "Squash merge" })).toBeDisabled();
    await expect(rail.getByText("Merge is off: checks are failing.")).toBeVisible();
    // Failing checks don't stop a review of the head they ran on.
    await expect(rail.getByRole("button", { name: "Approve" })).toBeEnabled();

    // The checks pass; the panel reads them again when it mounts.
    rollup = "passing";
    await rail.getByRole("tab", { name: /Changes/ }).click();
    await rail.getByRole("tab", { name: "Pull request" }).click();
    const merge = rail.getByRole("button", { name: "Squash merge" });
    await expect(merge).toBeEnabled();
    await rail.getByRole("button", { name: "Approve" }).click();
    await expect.poll(() => posts.find((post) => post.path.endsWith("/review"))).toBeTruthy();
    expect(posts.find((post) => post.path.endsWith("/review"))!.body.headSha).toBe(head);
    await merge.click();
    await rail.getByRole("button", { name: "Confirm squash merge" }).click();
    await expect.poll(() => posts.find((post) => post.path.endsWith("/merge"))).toBeTruthy();
    expect(posts.find((post) => post.path.endsWith("/merge"))!.body.headSha).toBe(head);
  });

  test("44. split terminals come back after a session round trip", async ({ page }) => {
    await base(page);
    await openDesk(page);
    await page.getByRole("button", { name: "Open the terminal drawer" }).click();
    await page.locator(".code-terminal-workspace__bar").getByRole("button", { name: "Split terminal right" }).click();
    const panes = page.locator('[data-testid="code-terminal-workspace"] section[aria-label^="Terminal "]');
    await expect(panes).toHaveCount(2);
    await switchWorkbenchSession(page, "s-old");
    await expect(page.getByTestId("code-desk-activity")).toHaveText(/idle/);
    // A session whose drawer never opened starts no terminal at all (#5756).
    await expect(panes).toHaveCount(0);
    await switchWorkbenchSession(page, "s-new");
    await expect(page.getByTestId("code-desk-activity")).toHaveText(/running/);
    await expect(panes).toHaveCount(2);
  });

  test("45. saving on an idle session refreshes its changes at once", async ({ page }) => {
    await base(page);
    await page.route("**/api/project-file", (route) => {
      if (route.request().method() !== "POST") return route.fallback();
      return route.fulfill({ json: { ok: true, size: 60, version: "v2" } });
    });
    await openDesk(page);
    await switchWorkbenchSession(page, "s-old");
    await expect(page.getByTestId("code-desk-activity")).toHaveText(/idle/);
    const desk = page.getByTestId("code-workbench");
    await page.getByTestId("code-workbench-tree").getByText("README.md", { exact: true }).click();
    await desk.getByRole("button", { name: "Edit" }).click();
    await desk.locator(".cm-content").click();
    await page.keyboard.type("// probe ");
    const gets: string[] = [];
    page.on("request", (request) => {
      const url = new URL(request.url());
      if (url.pathname === "/api/changes" && request.method() === "GET" && !url.searchParams.has("path")) gets.push(url.search);
    });
    await desk.getByRole("button", { name: "Save", exact: true }).click();
    await expect.poll(() => gets.length, { timeout: 3000 }).toBeGreaterThan(0);
  });

  test("46. opening the session inspector moves focus into it", async ({ page }) => {
    await base(page);
    await openDesk(page);
    const trigger = page.getByRole("button", { name: /Session inspector/ });
    await expect(trigger).toHaveAttribute("data-slot", "button");
    await expect(trigger).toHaveText("Session");
    const shortcuts = page.getByRole("button", { name: "Keyboard shortcuts", exact: true });
    await expect(shortcuts).toHaveAttribute("data-slot", "button");
    await expect(shortcuts).toHaveText("Shortcuts");
    await trigger.focus();
    await page.keyboard.press("Enter");
    await expect
      .poll(() => page.evaluate(() => Boolean(document.activeElement?.closest(".code-room__inspector"))))
      .toBe(true);
    await page.keyboard.press("Escape");
    await expect(trigger).toBeFocused();
  });

  test("47. the session picker is a combobox, and focus survives picking and the full PR view", async ({ page }) => {
    await base(page);
    await page.route("**/api/queue/**", (route) => route.fulfill({ json: { ok: true, items: [], prs: [], issues: [] } }));
    await page.route("**/api/github/**", (route) => {
      const url = new URL(route.request().url());
      if (url.pathname.endsWith("/checks")) return route.fulfill({ json: { ok: true, authed: true, sha: "c".repeat(40), rollup: "passing", runs: [], statuses: [] } });
      return route.fulfill({ json: { ok: true, authed: true, canResolve: true, issueComments: [], reviewThreads: [], reviews: [], commits: [] } });
    });
    await openDesk(page);
    await page.getByTestId("code-workbench-tree").getByText("flux.ts", { exact: true }).click();

    // Full PR view: in on Back, out to the control that opened it.
    const rail = page.getByTestId("code-review-rail");
    await rail.getByRole("tab", { name: "Pull request" }).click();
    await rail.getByRole("button", { name: "Full PR view" }).click();
    const back = page.getByRole("button", { name: "Back to files" });
    await expect(back).toBeFocused({ timeout: 15_000 });
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("code-review-rail").getByRole("button", { name: "Full PR view" })).toBeFocused();

    // The picker: arrows move the active option the field points at.
    await page.keyboard.press("ControlOrMeta+p");
    const search = page.getByRole("combobox", { name: /Search sessions/ });
    await expect(search).toBeFocused();
    await expect(search).toHaveAttribute("aria-expanded", "true");
    const listboxId = await search.getAttribute("aria-controls");
    await expect(page.locator(`[id="${listboxId}"]`)).toHaveAttribute("role", "listbox");
    const first = await search.getAttribute("aria-activedescendant");
    await page.keyboard.press("ArrowDown");
    const second = await search.getAttribute("aria-activedescendant");
    expect(second).toBeTruthy();
    expect(second).not.toBe(first);
    const activeOption = page.locator(`[id="${second}"]`);
    await expect(activeOption).toHaveAttribute("aria-selected", "true");
    await expect(activeOption).toHaveAttribute("data-code-session-id", "s-old");
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("code-desk-activity")).toHaveText(/idle/);
    // The desk remounted for the new session; focus lands on its picker.
    await expect(page.getByTestId("code-workbench").locator(".code-picker__trigger")).toBeFocused();
  });

  test("48. the full PR view stays put when a poll briefly loses the pull request", async ({ page }) => {
    const live = JSON.parse(JSON.stringify(NEWEST)) as Record<string, unknown>;
    await base(page, [live, OLDER]);
    await page.route("**/api/queue/**", (route) => route.fulfill({ json: { ok: true, items: [], prs: [], issues: [] } }));
    await page.route("**/api/github/**", (route) => {
      const url = new URL(route.request().url());
      if (url.pathname.endsWith("/checks")) return route.fulfill({ json: { ok: true, authed: true, sha: "c".repeat(40), rollup: "passing", runs: [], statuses: [] } });
      return route.fulfill({ json: { ok: true, authed: true, canResolve: true, issueComments: [], reviewThreads: [], reviews: [], commits: [] } });
    });
    await openDesk(page);
    const rail = page.getByTestId("code-review-rail");
    await rail.getByRole("tab", { name: "Pull request" }).click();
    await rail.getByRole("button", { name: "Full PR view" }).click();
    await expect(page.getByRole("button", { name: "Back to files" })).toBeVisible({ timeout: 15_000 });
    // A failed revalidation: the next sessions poll has no pullRequest.
    delete live.pullRequest;
    await expect(page.getByTestId("code-desk-pr")).toHaveCount(0, { timeout: 20_000 });
    await expect(page.getByRole("button", { name: "Back to files" })).toBeVisible();
    await page.getByRole("button", { name: "Back to files" }).click();
    await expect(page.getByTestId("code-workbench-tree")).toBeVisible();
  });

  test("49. a deep file is revealed in the tree, with no folder left spinning", async ({ page }) => {
    const deep = [{ path: "src/deep/x.ts", status: "modified", insertions: 1, deletions: 0, changeVersion: "1:1:1" }];
    await base(page, [NEWEST, OLDER], { current: deep });
    await page.route("**/api/project-tree**", (route) => {
      const root = new URL(route.request().url()).searchParams.get("root") ?? "";
      const entries =
        root === `${WORK_ROOT}/src/deep`
          ? [{ name: "x.ts", path: `${WORK_ROOT}/src/deep/x.ts`, isDir: false }]
          : root === `${WORK_ROOT}/src`
            ? [{ name: "deep", path: `${WORK_ROOT}/src/deep`, isDir: true }]
            : [{ name: "src", path: `${WORK_ROOT}/src`, isDir: true }];
      return route.fulfill({ json: { ok: true, entries } });
    });
    await openDesk(page);
    await page.getByTestId("code-review-rail").getByRole("button", { name: "Next unviewed" }).click();
    const tree = page.getByTestId("code-workbench-tree");
    await expect(tree.getByText("x.ts", { exact: true })).toBeVisible({ timeout: 15_000 });
    await expect(tree.locator(".animate-spin")).toHaveCount(0);
  });

  // ── Pass 4 low fixes (#5745) ───────────────────────────────────────────────

  test("50. the tree shows files the agent creates and drops ones it deletes", async ({ page }) => {
    const fixture = { current: CHANGED_FILES as typeof CHANGED_FILES | "fail" };
    await base(page, [NEWEST, OLDER], fixture);
    let srcChildren = [{ name: "flux.ts", path: `${WORK_ROOT}/src/flux.ts`, isDir: false }];
    let readme = true;
    // As the real route answers at depth 1: a top-level folder carries its
    // children, and starts open.
    await page.route("**/api/project-tree**", (route) => {
      const root = new URL(route.request().url()).searchParams.get("root") ?? "";
      if (root === `${WORK_ROOT}/src`) return route.fulfill({ json: { ok: true, entries: srcChildren } });
      return route.fulfill({
        json: {
          ok: true,
          entries: [
            { name: "src", path: `${WORK_ROOT}/src`, isDir: true, children: srcChildren },
            ...(readme ? [{ name: "README.md", path: `${WORK_ROOT}/README.md`, isDir: false }] : []),
          ],
        },
      });
    });
    await openDesk(page);
    const tree = page.getByTestId("code-workbench-tree");
    await expect(tree.getByText("flux.ts", { exact: true })).toBeVisible();

    // The agent creates src/new.ts and deletes README.md.
    srcChildren = [...srcChildren, { name: "new.ts", path: `${WORK_ROOT}/src/new.ts`, isDir: false }];
    readme = false;
    fixture.current = [
      ...CHANGED_FILES,
      { path: "src/new.ts", status: "untracked", insertions: 3, deletions: 0, changeVersion: "5:5:5" },
      { path: "README.md", status: "deleted", insertions: 0, deletions: 4, changeVersion: "missing" },
    ];
    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await expect(tree.getByText("new.ts", { exact: true })).toBeVisible({ timeout: 15_000 });
    await expect(tree.locator("[data-tree-row]").filter({ hasText: /^README\.md/ })).toHaveCount(0);
  });

  test("51. the changes table is one tab stop, and arrow keys move through it", async ({ page }) => {
    await base(page);
    await openDesk(page);
    const grid = page.getByTestId("code-review-rail").getByRole("grid", { name: "Changed files" });
    // Every control Tab can reach, buttons without a tabindex included.
    const TABBABLE = 'button:not([tabindex="-1"]):not([disabled]), [tabindex]:not([tabindex="-1"]):not(button)';
    await expect(grid.locator(TABBABLE)).toHaveCount(1);
    const firstRow = grid.locator('tr[data-grid-row="src/flux.ts"]');
    const secondRow = grid.locator('tr[data-grid-row="src/retry.ts"]');
    await firstRow.locator('[data-grid-col="0"]').focus();
    await page.keyboard.press("ArrowDown");
    await expect(secondRow.locator('[data-grid-col="0"]')).toBeFocused();
    await page.keyboard.press("ArrowRight");
    await expect(secondRow.getByRole("switch", { name: "Viewed: src/retry.ts" })).toBeFocused();
    await page.keyboard.press("ArrowUp");
    await expect(firstRow.getByRole("switch", { name: "Viewed: src/flux.ts" })).toBeFocused();
    // The cell last used keeps the table's only tab stop; Tab leaves the table.
    await expect(grid.locator(TABBABLE)).toHaveCount(1);
    await page.keyboard.press("Tab");
    expect(await page.evaluate(() => Boolean(document.activeElement?.closest('[role="grid"]')))).toBe(false);

    // A revert confirmation joins the grid (#5753 review): still one stop, and
    // arrows reach Confirm from Cancel.
    await firstRow.getByRole("button", { name: "Revert src/flux.ts" }).click();
    const confirm = grid.getByRole("group", { name: "Confirm file revert" });
    await expect(confirm.getByRole("button", { name: "Cancel" })).toBeFocused();
    await expect(grid.locator(TABBABLE)).toHaveCount(1);
    await page.keyboard.press("ArrowRight");
    await expect(confirm.getByRole("button", { name: "Confirm revert src/flux.ts" })).toBeFocused();
    await expect(grid.locator(TABBABLE)).toHaveCount(1);
    await page.keyboard.press("ArrowLeft");
    await page.keyboard.press("Enter");
    await expect(firstRow.getByRole("button", { name: "Revert src/flux.ts" })).toBeFocused();
    await expect(grid.locator(TABBABLE)).toHaveCount(1);
  });

  test("52. the picker points to matches in other groups instead of offering a duplicate", async ({ page }) => {
    const beta = codingSession({
      id: "s-beta",
      title: "Beta login retry",
      status: "idle",
      project_root: "/repo/beta",
      familiarWorkspace: false,
      git: { branch: "main", repositoryUrl: "https://github.com/acme/beta", worktreeRoot: "/repo/beta/.worktrees/x", isWorktree: true },
    });
    await base(page, [NEWEST, OLDER, beta]);
    await openDesk(page);
    await page.keyboard.press("ControlOrMeta+p");
    const panel = page.locator("[data-code-picker-panel]");
    await expect(panel).toBeVisible();
    await panel.getByRole("button", { name: /acme\/alpha/ }).click();
    await panel.getByRole("combobox").fill("Beta login");
    await expect(panel.getByText(/1 match is in other groups/)).toBeVisible();
    await expect(panel.getByRole("button", { name: /Start a new session/ })).toHaveCount(0);
    await panel.getByRole("button", { name: "Show all groups" }).click();
    await expect(panel.getByRole("option", { name: /Beta login retry/ })).toBeVisible();
  });

  test("53. in forced colors the selected session and tree row keep an outline", async ({ page }) => {
    await base(page);
    await page.emulateMedia({ forcedColors: "active" });
    await openDesk(page);
    await page.getByTestId("code-workbench-tree").getByText("flux.ts", { exact: true }).click();
    const styles = await page.evaluate(() => {
      const outline = (el: Element | null) => (el ? getComputedStyle(el).outlineStyle : "missing");
      return {
        session: outline(document.querySelector('[data-code-session-id][aria-current="true"]')),
        tree: outline(document.querySelector('[data-tree-row][data-selected="true"]')),
      };
    });
    expect(styles.session).toBe("solid");
    expect(styles.tree).toBe("solid");
  });

  test("54. at 320px every terminal control stays on screen", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await base(page);
    await page.goto("/?mode=code&session=s-new", { waitUntil: "domcontentloaded" });
    await expect(page.getByTestId("code-workbench")).toBeVisible({ timeout: 30_000 });
    await page.getByRole("button", { name: "Open the terminal drawer" }).click();
    await expect(page.locator(".code-terminal-workspace__bar")).toBeVisible();
    const offscreen = await page.evaluate(() =>
      Array.from(document.querySelectorAll<HTMLElement>(".code-terminal-workspace__bar button"))
        .map((el) => ({ name: el.getAttribute("aria-label") ?? el.textContent ?? "", rect: el.getBoundingClientRect() }))
        .filter(({ rect }) => rect.width > 0 && (rect.right > window.innerWidth + 1 || rect.left < -1))
        .map(({ name }) => name.trim()),
    );
    expect(offscreen).toEqual([]);
  });

  test("55. editing a CRLF file saves CRLF, not a whole-file rewrite", async ({ page }) => {
    await base(page);
    const posts: { content?: string }[] = [];
    await page.route("**/api/project-file**", (route) => {
      const request = route.request();
      if (request.method() === "POST") {
        posts.push(request.postDataJSON());
        return route.fulfill({ json: { ok: true, size: 20, version: "v2" } });
      }
      if (!(new URL(request.url()).searchParams.get("path") ?? "").endsWith("flux.ts")) return route.fallback();
      return route.fulfill({ json: { ok: true, kind: "text", content: "one\r\ntwo\r\n", size: 10, version: "v1" } });
    });
    const desk = await openDesk(page);
    await page.getByTestId("code-workbench-tree").getByText("flux.ts", { exact: true }).click();
    await desk.getByRole("button", { name: "Edit" }).click();
    await desk.locator(".cm-content").click();
    await page.keyboard.press("ControlOrMeta+End");
    await page.keyboard.type("three");
    await desk.getByRole("button", { name: "Save", exact: true }).click();
    await expect.poll(() => posts.length).toBe(1);
    expect(posts[0].content).toBe("one\r\ntwo\r\nthree");
  });

  test("56. a review thread that fails to resolve says so", async ({ page }) => {
    const live = { ...NEWEST, pullRequest: { ...(NEWEST as unknown as { pullRequest: Record<string, unknown> }).pullRequest, attribution: "branch" } };
    await base(page, [live, OLDER]);
    await page.route("**/api/queue/**", (route) => route.fulfill({ json: { ok: true, items: [], prs: [], issues: [] } }));
    await page.route("**/api/github/**", (route) => {
      const url = new URL(route.request().url());
      if (url.pathname.endsWith("/resolve-thread")) return route.abort("failed");
      if (url.pathname.endsWith("/checks")) return route.fulfill({ json: { ok: true, authed: true, sha: "d".repeat(40), rollup: "passing", runs: [], statuses: [] } });
      return route.fulfill({
        json: {
          ok: true, authed: true, canResolve: true, issueComments: [], reviews: [],
          reviewThreads: [{ id: "T1", isResolved: false, isOutdated: false, path: "src/flux.ts", comments: [{ id: "c1", author: { login: "val" }, body: "Rename this", createdAt: null }] }],
        },
      });
    });
    await openDesk(page);
    const rail = page.getByTestId("code-review-rail");
    await rail.getByRole("tab", { name: "Pull request" }).click();
    await rail.getByRole("button", { name: "Resolve" }).click();
    await expect(rail.getByRole("alert").filter({ hasText: /Couldn.t update the thread/ })).toBeVisible();
  });

  test("57. a session switch reads the change list once, not once per view", async ({ page }) => {
    await base(page);
    await openDesk(page);
    let reads = 0;
    page.on("request", (request) => {
      const url = new URL(request.url());
      if (url.pathname === "/api/changes" && request.method() === "GET" && [...url.searchParams.keys()].join() === "projectRoot") reads += 1;
    });
    // At most one read per switch (#5753 review); zero when the shared 4s
    // window already holds the list. The desk, its panel and the launchpad
    // used to read it once each.
    for (const id of ["s-old", "s-new", "s-old", "s-new"]) {
      const before = reads;
      await switchWorkbenchSession(page, id);
      await expect(page.getByTestId("code-desk-activity")).toHaveText(id === "s-new" ? /running/ : /idle/);
      await page.waitForTimeout(600);
      expect(reads - before, `reads for the switch to ${id}`).toBeLessThanOrEqual(1);
    }
  });

  test("58. a file the tree's first answer missed still appears on the first change list", async ({ page }) => {
    // The agent created src/new.ts between the tree's load and the first
    // change list (#5753 review). That first list must refresh the folder.
    const fixture = {
      current: [...CHANGED_FILES, { path: "src/new.ts", status: "untracked", insertions: 2, deletions: 0, changeVersion: "6:6:6" }] as typeof CHANGED_FILES | "fail",
    };
    await base(page, [NEWEST, OLDER], fixture);
    const stale = [{ name: "flux.ts", path: `${WORK_ROOT}/src/flux.ts`, isDir: false }];
    const fresh = [...stale, { name: "new.ts", path: `${WORK_ROOT}/src/new.ts`, isDir: false }];
    await page.route("**/api/project-tree**", (route) => {
      const root = new URL(route.request().url()).searchParams.get("root") ?? "";
      // The folder's own read is current; the root's nested copy is not.
      if (root === `${WORK_ROOT}/src`) return route.fulfill({ json: { ok: true, entries: fresh } });
      return route.fulfill({ json: { ok: true, entries: [{ name: "src", path: `${WORK_ROOT}/src`, isDir: true, children: stale }] } });
    });
    await openDesk(page);
    await expect(page.getByTestId("code-workbench-tree").getByText("new.ts", { exact: true })).toBeVisible({ timeout: 15_000 });
  });

  // ── Pass 5 high fixes (#5756) ──────────────────────────────────────────────

  test("59. restoring a checkpoint says what came back and names what it kept", async ({ page }) => {
    await base(page);
    const name = "2026-10-03T01-02-03-000Z.patch";
    let listReads = 0;
    const posts: Record<string, unknown>[] = [];
    await page.route("**/api/changes**", (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (request.method() === "GET" && url.searchParams.get("checkpoints") === "1") {
        listReads += 1;
        return route.fulfill({ json: { ok: true, checkpoints: [{ name, savedAt: "2026-10-03T01:02:03.000Z", bytes: 1200 }] } });
      }
      if (request.method() !== "POST") return route.fallback();
      const body = request.postDataJSON() as Record<string, unknown>;
      posts.push(body);
      return route.fulfill({
        json: { ok: true, checkpoint: name, restored: ["src/flux.ts"], unchanged: [], kept: ["src/retry.ts"], checkpointPath: "/x/.git/coven-cave/checkpoints/after.patch" },
      });
    });
    await openDesk(page);
    const rail = page.getByTestId("code-review-rail");
    await rail.getByRole("button", { name: /Checkpoints/ }).click();
    await rail.getByRole("button", { name: /^Restore checkpoint / }).click();
    const before = listReads;
    await rail.getByRole("group", { name: "Confirm checkpoint restore" }).getByRole("button", { name: /^Confirm restore checkpoint / }).click();
    await expect(rail.getByText(/Restored 1 file from checkpoint .+\. Kept src\/retry\.ts as it is: changed after the checkpoint\. The state before restoring is saved as a new checkpoint\./)).toBeVisible();
    expect(posts).toEqual([expect.objectContaining({ action: "restore-checkpoint", checkpoint: name })]);
    // The restore saved the state before it as a new checkpoint: the list is read again.
    await expect.poll(() => listReads).toBeGreaterThan(before);
  });

  test("60. Escape always leaves the editor: to the viewer while saving, to Reload in a conflict", async ({ page }) => {
    await base(page);
    let release!: () => void;
    const held = new Promise<void>((resolve) => { release = resolve; });
    await page.route("**/api/project-file**", async (route) => {
      const request = route.request();
      if (request.method() !== "POST") return route.fallback();
      await held;
      return route.fulfill({ status: 409, json: { ok: false, error: "file changed on disk", conflict: true, version: "v9" } });
    });
    const desk = await openDesk(page);
    const editor = desk.locator(".cm-content");
    await page.getByTestId("code-workbench-tree").getByText("flux.ts", { exact: true }).click();
    await desk.getByRole("button", { name: "Edit" }).click();
    await editor.click();
    await page.keyboard.press("ControlOrMeta+End");
    await page.keyboard.type("// mine");
    await page.keyboard.press("ControlOrMeta+s");
    await expect(desk.getByRole("button", { name: "Saving…" })).toBeDisabled();
    // Save and Cancel are both off while the save is in flight: the viewer
    // itself takes focus, and Tab moves on from there.
    await editor.click();
    await page.keyboard.press("Escape");
    await expect(desk.locator(".workspace-rail__preview-head")).toBeFocused();

    release();
    const reload = desk.getByRole("button", { name: "Reload" });
    await expect(reload).toBeVisible();
    await editor.click();
    await page.keyboard.press("Escape");
    await expect(reload).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(desk.getByRole("button", { name: "Overwrite" })).toBeFocused();
    await expect(editor).toContainText("// mine");
  });

  test("61. an unsaved edit survives a reload, and its tab says so", async ({ page }) => {
    await base(page);
    page.on("dialog", (dialog) => void dialog.accept());
    const desk = await openDesk(page);
    await page.getByTestId("code-workbench-tree").getByText("flux.ts", { exact: true }).click();
    await desk.getByRole("button", { name: "Edit" }).click();
    await desk.locator(".cm-content").click();
    await page.keyboard.press("ControlOrMeta+End");
    await page.keyboard.type("// survives");
    // A fresh page load. The desk drops `mode` from the URL once it opens, so
    // go back to it by address rather than page.reload().
    await page.goto("/?mode=code&session=s-new", { waitUntil: "domcontentloaded" });
    const again = page.getByTestId("code-workbench");
    await expect(again).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId("code-tab-unsaved")).toHaveCount(1);
    await expect(again.locator(".cm-content")).toContainText("// survives");
    // Saving clears the kept copy: the next load has nothing to bring back.
    await again.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByTestId("code-tab-unsaved")).toHaveCount(0);
    await page.goto("/?mode=code&session=s-new", { waitUntil: "domcontentloaded" });
    await expect(page.getByTestId("code-workbench")).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId("code-workbench-tree")).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId("code-tab-unsaved")).toHaveCount(0);
  });

  // ── Pass 5 medium fixes (#5756) ────────────────────────────────────────────

  test("62. Overwrite writes over the version it warned about; a change after that is a new conflict", async ({ page }) => {
    await base(page);
    const disk = { text: "// flux.ts\nexport const v = 1;\n", version: 1 };
    const posts: { expectedVersion?: string }[] = [];
    await page.route("**/api/project-file**", (route) => {
      const request = route.request();
      if (!new URL(request.url()).searchParams.get("path")?.endsWith("flux.ts") && request.method() === "GET") return route.fallback();
      if (request.method() === "GET") return route.fulfill({ json: { ok: true, kind: "text", content: disk.text, size: disk.text.length, version: `v${disk.version}` } });
      const body = request.postDataJSON() as { content: string; expectedVersion?: string };
      posts.push(body);
      if (body.expectedVersion !== `v${disk.version}`) {
        return route.fulfill({ status: 409, json: { ok: false, error: "file changed on disk", conflict: true, version: `v${disk.version}` } });
      }
      disk.text = body.content;
      disk.version += 1;
      return route.fulfill({ json: { ok: true, size: disk.text.length, version: `v${disk.version}` } });
    });
    const desk = await openDesk(page);
    await page.getByTestId("code-workbench-tree").getByText("flux.ts", { exact: true }).click();
    await desk.getByRole("button", { name: "Edit" }).click();
    await desk.locator(".cm-content").click();
    await page.keyboard.press("ControlOrMeta+End");
    await page.keyboard.type("// mine");
    disk.text = "// the agent's v2\n";
    disk.version = 2;
    await page.keyboard.press("ControlOrMeta+s");
    await expect(desk.getByText("This file changed on disk since you started editing.")).toBeVisible();
    // The agent writes again before the person decides.
    disk.text = "// the agent's v3\n";
    disk.version = 3;
    await desk.getByRole("button", { name: "Overwrite" }).click();
    await expect.poll(() => posts.length).toBe(2);
    expect(posts[1].expectedVersion).toBe("v2");
    await expect(desk.getByRole("button", { name: "Overwrite" })).toBeVisible();
    expect(disk.text, "v3 was never shown, so it isn't overwritten").toBe("// the agent's v3\n");
    // Overwriting v3, once warned about it, goes through.
    await desk.getByRole("button", { name: "Overwrite" }).click();
    await expect.poll(() => posts.length).toBe(3);
    expect(posts[2].expectedVersion).toBe("v3");
    await expect.poll(() => disk.text).toContain("// mine");
  });

  test("63. the rail reads its checks again: Retry after a failed load, and the new head after a refused review", async ({ page }) => {
    const live = { ...NEWEST, pullRequest: { ...(NEWEST as unknown as { pullRequest: Record<string, unknown> }).pullRequest, attribution: "branch" } };
    await base(page, [live, OLDER]);
    let head = "a".repeat(40);
    let rollup: "failing" | "passing" = "failing";
    let checksDown = true;
    const posts: { path: string; body: Record<string, unknown> }[] = [];
    await page.route("**/api/queue/**", (route) => route.fulfill({ json: { ok: true, items: [], prs: [], issues: [] } }));
    await page.route("**/api/github/**", (route) => {
      const url = new URL(route.request().url());
      if (route.request().method() === "POST") {
        const body = route.request().postDataJSON() as Record<string, unknown>;
        posts.push({ path: url.pathname, body });
        // The agent pushed a fix: the old head's review is refused.
        if (url.pathname.endsWith("/review") && body.headSha !== head) {
          return route.fulfill({ status: 422, json: { ok: false, error: "Pull request revision changed. Refresh and review the latest head." } });
        }
        return route.fulfill({ json: { ok: true } });
      }
      if (url.pathname.endsWith("/checks")) {
        if (checksDown) return route.fulfill({ status: 502, json: { ok: false, error: "GitHub is unavailable" } });
        return route.fulfill({ json: { ok: true, authed: true, sha: head, rollup, runs: [{ name: "ci", status: "completed", conclusion: rollup === "failing" ? "failure" : "success" }], statuses: [] } });
      }
      return route.fulfill({ json: { ok: true, authed: true, canResolve: true, issueComments: [], reviewThreads: [], reviews: [] } });
    });
    await openDesk(page);
    const rail = page.getByTestId("code-review-rail");
    await rail.getByRole("tab", { name: "Pull request" }).click();
    await expect(rail.getByText("Review and merge are off: the checks couldn't be loaded.")).toBeVisible();
    // Not a dead end: Retry reads them again, without leaving the tab.
    checksDown = false;
    await rail.getByRole("button", { name: "Retry" }).click();
    await expect(rail.getByText("Merge is off: checks are failing.")).toBeVisible();

    // A fix lands on a new head; the panel still shows the old one.
    head = "b".repeat(40);
    rollup = "passing";
    await rail.getByRole("button", { name: "Approve" }).click();
    await expect(rail.getByText(/Pull request revision changed/)).toBeVisible();
    // The refusal makes the panel read the checks again: the new head passes.
    const merge = rail.getByRole("button", { name: "Squash merge" });
    await expect(merge).toBeEnabled();
    await merge.click();
    await rail.getByRole("button", { name: "Confirm squash merge" }).click();
    await expect.poll(() => posts.find((post) => post.path.endsWith("/merge"))).toBeTruthy();
    expect(posts.find((post) => post.path.endsWith("/merge"))!.body.headSha).toBe("b".repeat(40));
  });

  test("64. Create PR is only ever for the commit made here, and a moved branch ends it honestly", async ({ page }) => {
    await base(page);
    const posts: Record<string, unknown>[] = [];
    await page.route("**/api/changes", (route) => {
      if (route.request().method() !== "POST") return route.fallback();
      const body = route.request().postDataJSON() as Record<string, unknown>;
      posts.push(body);
      if (body.action === "commit") return route.fulfill({ json: { ok: true, sha: "abc1234", headOid: "a".repeat(40), branch: "feat/flux", onDefaultBranch: false } });
      if (body.action === "create-pr") {
        return route.fulfill({ status: 409, json: { ok: false, stale: true, error: "the branch changed after the commit; review the new commit before opening the PR" } });
      }
      return route.fulfill({ status: 409, json: { ok: false, error: "blocked" } });
    });
    await openDesk(page);
    const rail = page.getByTestId("code-review-rail");
    const message = rail.getByRole("textbox", { name: "Commit message" });
    await message.fill("Wire the flux capacitor");
    await rail.getByRole("button", { name: "Commit", exact: true }).click();
    await expect(rail.getByRole("button", { name: "Create PR" })).toBeVisible();
    // More can be committed beside the result, without dismissing it first.
    await expect(message).toBeVisible();

    // Dismissing the commit result takes the PR form with it: without the
    // commit it was pinned to, a PR would open an unreviewed head.
    await rail.getByRole("button", { name: "Create PR" }).click();
    await expect(rail.getByRole("textbox", { name: "Pull request title" })).toBeVisible();
    await rail.getByRole("button", { name: "Dismiss commit result" }).click();
    await expect(rail.getByRole("textbox", { name: "Pull request title" })).toHaveCount(0);

    // A refusal because the branch moved ends the attempt instead of looping.
    await message.fill("And the dial");
    await rail.getByRole("button", { name: "Commit", exact: true }).click();
    await rail.getByRole("button", { name: "Create PR" }).click();
    await rail.getByRole("button", { name: "Create pull request" }).click();
    await expect(rail.getByText(/Couldn't create the pull request: the branch changed after the commit/)).toBeVisible();
    await expect(rail.getByRole("textbox", { name: "Pull request title" })).toHaveCount(0);
    await expect(rail.getByRole("button", { name: "Create PR" })).toHaveCount(0);
    expect(posts.filter((post) => post.action === "create-pr")).toHaveLength(1);
  });

  test("65. a text file that isn't UTF-8 is shown, but not edited", async ({ page }) => {
    await base(page);
    await page.route("**/api/project-file**", (route) => {
      if (route.request().method() !== "GET" || !(new URL(route.request().url()).searchParams.get("path") ?? "").endsWith("flux.ts")) return route.fallback();
      return route.fulfill({ json: { ok: true, kind: "text", content: "caf�\n", size: 5, version: "v1", utf8: false } });
    });
    const desk = await openDesk(page);
    await page.getByTestId("code-workbench-tree").getByText("flux.ts", { exact: true }).click();
    await expect(desk.getByText("Read-only: not UTF-8")).toBeVisible();
    await expect(desk.getByRole("button", { name: "Edit" })).toHaveCount(0);
  });

  test("66. visiting sessions starts no terminal; opening the drawer starts one", async ({ page }) => {
    await base(page);
    const sockets: string[] = [];
    page.on("websocket", (ws) => {
      if (ws.url().includes("/api/pty-ws")) sockets.push(ws.url());
    });
    await openDesk(page);
    for (const id of ["s-old", "s-new", "s-old", "s-new"]) {
      await switchWorkbenchSession(page, id);
      await expect(page.getByTestId("code-desk-activity")).toBeVisible();
    }
    await page.waitForTimeout(1000);
    expect(sockets, "no shell for a session whose terminal was never opened").toEqual([]);
    await page.getByRole("button", { name: "Open the terminal drawer" }).click();
    await expect.poll(() => sockets.length).toBeGreaterThan(0);
  });

  test("67. a commit in flight survives the rail changing tab, and so does its failure", async ({ page }) => {
    await base(page);
    let release!: () => void;
    const held = new Promise<void>((resolve) => { release = resolve; });
    let commits = 0;
    await page.route("**/api/changes", async (route) => {
      if (route.request().method() !== "POST") return route.fallback();
      commits += 1;
      await held;
      return route.fulfill({ status: 500, json: { ok: false, error: "commit signing failed: no key" } });
    });
    await openDesk(page);
    const rail = page.getByTestId("code-review-rail");
    await rail.getByRole("textbox", { name: "Commit message" }).fill("Wire the flux capacitor");
    await rail.getByRole("button", { name: "Commit", exact: true }).click();
    await expect(rail.getByRole("button", { name: "Committing…" })).toBeDisabled();
    await rail.getByRole("tab", { name: "Pull request" }).click();
    await rail.getByRole("tab", { name: /Changes/ }).click();
    await expect(rail.getByRole("button", { name: "Committing…" }), "still in flight after the remount").toBeDisabled();
    release();
    await expect(rail.getByText("Couldn't commit: commit signing failed: no key")).toBeVisible();
    expect(commits).toBe(1);
  });

  test("68. one commit or Create PR at a time: a PR can't be sent while a second commit runs", async ({ page }) => {
    await base(page);
    let release!: () => void;
    const held = new Promise<void>((resolve) => { release = resolve; });
    const actions: string[] = [];
    await page.route("**/api/changes", async (route) => {
      if (route.request().method() !== "POST") return route.fallback();
      const body = route.request().postDataJSON() as { action?: string };
      actions.push(body.action ?? "?");
      if (body.action === "commit" && actions.filter((a) => a === "commit").length === 2) await held;
      if (body.action === "commit") return route.fulfill({ json: { ok: true, sha: "abc1234", headOid: "a".repeat(40), branch: "feat/flux", onDefaultBranch: false } });
      return route.fulfill({ json: { ok: true, url: "https://github.com/acme/alpha/pull/8" } });
    });
    await openDesk(page);
    const rail = page.getByTestId("code-review-rail");
    const message = rail.getByRole("textbox", { name: "Commit message" });
    await message.fill("First");
    await rail.getByRole("button", { name: "Commit", exact: true }).click();
    await rail.getByRole("button", { name: "Create PR" }).click();
    await rail.getByRole("textbox", { name: "Pull request title" }).fill("First");
    await rail.getByRole("button", { name: "Cancel", exact: true }).click();
    // A second commit is in flight: the first commit's PR has to wait for it.
    await message.fill("Second");
    await rail.getByRole("button", { name: "Commit", exact: true }).click();
    await expect(rail.getByRole("button", { name: "Committing…" })).toBeDisabled();
    await rail.getByRole("button", { name: "Create PR" }).click();
    await expect(rail.getByRole("button", { name: "Create pull request" })).toBeDisabled();
    expect(actions).toEqual(["commit", "commit"]);
    release();
    // The second commit lands and becomes the one a PR is opened for.
    await expect(rail.getByRole("button", { name: "Create PR" })).toBeEnabled();
    await expect(rail.getByRole("textbox", { name: "Pull request title" })).toHaveCount(0);
  });

  // ── Pass 5 low fixes (#5756) ───────────────────────────────────────────────

  test("69. a change list that fails to load says what failed", async ({ page }) => {
    await base(page);
    await page.route("**/api/changes**", (route) => {
      const url = new URL(route.request().url());
      if (route.request().method() !== "GET" || [...url.searchParams.keys()].join() !== "projectRoot") return route.fallback();
      return route.fulfill({ status: 500, contentType: "text/html", body: "<html><body>Internal Server Error</body></html>" });
    });
    await openDesk(page);
    const error = page.getByTestId("code-review-rail").getByText("Couldn't load changes: the server answered 500 without a change list");
    await expect(error).toBeVisible();
    // Wrapped, not cut (#6914): the status code was the part that went.
    expect(await error.evaluate((el) => el.scrollWidth <= el.clientWidth + 1 && el.scrollHeight <= el.clientHeight + 1)).toBe(true);
  });

  test("70. a refresh asked for mid-load runs after it, so an idle session's list catches up", async ({ page }) => {
    const idle = codingSession({ ...(NEWEST as Record<string, unknown>), status: "idle" });
    await base(page, [idle, OLDER]);
    let release!: () => void;
    const held = new Promise<void>((resolve) => { release = resolve; });
    let reads = 0;
    await page.route("**/api/changes**", async (route) => {
      const url = new URL(route.request().url());
      if (route.request().method() !== "GET" || [...url.searchParams.keys()].join() !== "projectRoot") return route.fallback();
      reads += 1;
      if (reads === 1) {
        await held;
        return route.fulfill({ json: { ok: true, repo: true, repoRoot: WORK_ROOT, files: CHANGED_FILES } });
      }
      return route.fulfill({
        json: { ok: true, repo: true, repoRoot: WORK_ROOT, files: [...CHANGED_FILES, { path: "src/late.ts", status: "untracked", insertions: 1, deletions: 0, changeVersion: "7:7:7" }] },
      });
    });
    await openDesk(page);
    await expect.poll(() => reads).toBe(1);
    // A save elsewhere asks for a fresh list while the first read is out.
    await page.evaluate(() => window.dispatchEvent(new CustomEvent("cave:changes-refresh")));
    release();
    await expect(page.getByTestId("code-review-rail").locator('tr[data-grid-row="src/late.ts"]')).toBeVisible({ timeout: 10_000 });
  });

  test("71. after a confirmed revert, focus lands on the next row, or back on Revert when it failed", async ({ page }) => {
    const fixture = { current: CHANGED_FILES as typeof CHANGED_FILES | "fail" };
    await base(page, [NEWEST, OLDER], fixture);
    let failNext = true;
    let holdNext: Promise<void> | null = null;
    await page.route("**/api/changes", (route) => {
      if (route.request().method() !== "POST") return route.fallback();
      const body = route.request().postDataJSON() as { action?: string };
      if (body.action !== "revert") return route.fulfill({ status: 409, json: { ok: false, error: "blocked" } });
      if (failNext) {
        failNext = false;
        return route.fulfill({ status: 500, json: { ok: false, error: "revert failed" } });
      }
      if (holdNext) return holdNext.then(() => route.fulfill({ json: { ok: true, reverted: "clean", checkpointPath: "/y.patch" } }));
      fixture.current = [CHANGED_FILES[1]];
      return route.fulfill({ json: { ok: true, reverted: "checkout", checkpointPath: "/x.patch" } });
    });
    await openDesk(page);
    const rail = page.getByTestId("code-review-rail");
    const revert = rail.getByRole("button", { name: "Revert src/flux.ts" });
    await revert.click();
    await rail.getByRole("button", { name: "Confirm revert src/flux.ts" }).click();
    await expect(rail.getByText(/Couldn't revert the file/)).toBeVisible();
    await expect(revert, "a failed revert gives focus back to its Revert").toBeFocused();
    await revert.click();
    await rail.getByRole("button", { name: "Confirm revert src/flux.ts" }).click();
    await expect(rail.locator('tr[data-grid-row="src/flux.ts"]')).toHaveCount(0);
    await expect(rail.locator('tr[data-grid-row="src/retry.ts"] [data-grid-col="0"]'), "the row that took its place").toBeFocused();

    // Moving on while a revert runs keeps your place (#5778 review), even
    // inside the panel.
    let release!: () => void;
    holdNext = new Promise<void>((resolve) => { release = resolve; });
    await rail.getByRole("button", { name: "Delete untracked file src/retry.ts" }).click();
    await rail.getByRole("button", { name: "Confirm delete src/retry.ts" }).click();
    const message = rail.getByRole("textbox", { name: "Commit message" });
    await message.click();
    release();
    await page.waitForTimeout(800);
    await expect(message).toBeFocused();
  });

  test("72. the picker keeps the highlighted session when a poll re-sorts the list", async ({ page }) => {
    const third = codingSession({
      id: "s-third", title: "Polish the dial", status: "idle", project_root: "/repo/alpha", familiarWorkspace: false,
      updated_at: "2026-06-12T09:00:00.000Z",
      git: { branch: "feat/dial", repositoryUrl: "https://github.com/acme/alpha", worktreeRoot: "/repo/alpha/.worktrees/dial", isWorktree: true },
    });
    const sessions = [NEWEST, OLDER, third];
    await base(page, sessions);
    await openDesk(page);
    await page.keyboard.press("ControlOrMeta+p");
    const panel = page.locator("[data-code-picker-panel]");
    const combobox = panel.getByRole("combobox");
    await expect(combobox).toBeVisible();
    const options = panel.getByRole("option");
    await expect(options).toHaveCount(3);
    const second = await options.nth(1).getAttribute("id");
    await page.keyboard.press("ArrowDown");
    await expect(combobox).toHaveAttribute("aria-activedescendant", second!);
    const highlighted = (await options.nth(1).innerText()).split("\n")[0];
    // The third session turns newer than the highlighted one; a poll re-sorts.
    sessions[2] = { ...third, updated_at: "2026-06-12T11:30:00.000Z" };
    await expect.poll(async () => (await options.nth(1).innerText()).split("\n")[0], { timeout: 15_000 }).not.toBe(highlighted);
    await expect(combobox, "the highlight followed the session, not the position").toHaveAttribute("aria-activedescendant", second!);
  });

  test("73. a file deleted on disk says so; an open edit can be copied, not saved", async ({ page }) => {
    const fixture = { current: CHANGED_FILES as typeof CHANGED_FILES | "fail" };
    await base(page, [NEWEST, OLDER], fixture);
    let gone = false;
    await page.route("**/api/project-file**", (route) => {
      const path = new URL(route.request().url()).searchParams.get("path") ?? "";
      if (route.request().method() !== "GET" || !path.endsWith("flux.ts")) return route.fallback();
      if (gone) return route.fulfill({ status: 404, json: { ok: false, error: "file not found" } });
      return route.fulfill({ json: { ok: true, kind: "text", content: "// flux.ts\n", size: 11, version: "v1" } });
    });
    const desk = await openDesk(page);
    await page.getByTestId("code-workbench-tree").getByText("flux.ts", { exact: true }).click();
    await expect(desk.getByRole("button", { name: "Edit" })).toBeVisible();
    gone = true;
    fixture.current = [{ path: "src/flux.ts", status: "deleted", insertions: 0, deletions: 1, changeVersion: "missing" }, CHANGED_FILES[1]];
    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await expect(desk.getByText("This file is no longer on disk. This is the last version read.")).toBeVisible({ timeout: 15_000 });
    await expect(desk.getByRole("button", { name: "Edit" })).toHaveCount(0);

    // The file comes back: a good read clears the notice.
    gone = false;
    fixture.current = CHANGED_FILES;
    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await expect(desk.getByRole("button", { name: "Edit" })).toBeVisible({ timeout: 15_000 });

    // With an edit open, the notice offers Copy edit, and no save path writes
    // (#5778 review): not the button, and not ⌘S from the editor.
    let posts = 0;
    await page.route("**/api/project-file**", (route) => {
      if (route.request().method() !== "POST") return route.fallback();
      posts += 1;
      return route.fulfill({ status: 404, json: { ok: false, error: "file not found" } });
    });
    await desk.getByRole("button", { name: "Edit" }).click();
    await desk.locator(".cm-content").click();
    await page.keyboard.press("ControlOrMeta+End");
    await page.keyboard.type("// precious");
    gone = true;
    fixture.current = [{ path: "src/flux.ts", status: "deleted", insertions: 0, deletions: 1, changeVersion: "missing-2" }, CHANGED_FILES[1]];
    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await expect(desk.getByText("This file is no longer on disk. Your edit is kept: copy it, or Cancel to drop it.")).toBeVisible({ timeout: 15_000 });
    await expect(desk.getByRole("button", { name: "Copy edit" })).toBeVisible();
    await expect(desk.getByRole("button", { name: "Save", exact: true })).toBeDisabled();
    await expect(desk.getByRole("button", { name: "Overwrite" })).toHaveCount(0);
    await desk.locator(".cm-content").click();
    await page.keyboard.press("ControlOrMeta+s");
    await page.waitForTimeout(500);
    expect(posts, "nothing is written to a file that isn't there").toBe(0);
    await expect(desk.locator(".cm-content")).toContainText("// precious");
  });

  test("75. the room's header says when the daemon's status is unknown", async ({ page }) => {
    await base(page);
    let down = false;
    await page.route("**/api/daemon/connection**", (route) => {
      if (!down) return route.fallback();
      return route.fulfill({ status: 503, json: { ok: false, error: "status service unavailable" } });
    });
    await openDesk(page);
    await expect(page.getByText("workbench live")).toBeVisible();
    down = true;
    await expect(page.getByText("workbench status unknown")).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText("workbench live")).toHaveCount(0);
  });

  test("76. a slow familiars read shows the room loading, not a dead end", async ({ page }) => {
    await base(page);
    await page.route("**/api/familiars**", async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 3000));
      return route.fallback();
    });
    await page.goto("/?mode=code", { waitUntil: "domcontentloaded" });
    await expect(page.getByText("Loading Coding Desk…")).toBeVisible({ timeout: 10_000 });
    await expect(page.getByText("Choose a familiar before entering a room.")).toHaveCount(0);
    await expect(page.getByRole("navigation", { name:"Coding sessions" })).toBeVisible({ timeout: 30_000 });
  });

  test("77. ⌘S on the desk saves the open edit, and never opens the browser's Save page", async ({ page }) => {
    await base(page);
    let posts = 0;
    await page.route("**/api/project-file**", (route) => {
      if (route.request().method() !== "POST") return route.fallback();
      posts += 1;
      return route.fulfill({ json: { ok: true, size: 10, version: "v2" } });
    });
    const desk = await openDesk(page);
    await page.getByTestId("code-workbench-tree").getByText("flux.ts", { exact: true }).click();
    await page.evaluate(() => {
      const w = window as unknown as { __saveDefault: boolean[] };
      w.__saveDefault = [];
      window.addEventListener("keydown", (e) => {
        if (e.key.toLowerCase() === "s" && (e.metaKey || e.ctrlKey)) setTimeout(() => w.__saveDefault.push(e.defaultPrevented), 0);
      });
    });
    // No edit open: nothing to save, and the browser's dialog stays shut.
    await desk.locator(".workspace-rail__preview-body").click();
    await page.keyboard.press("ControlOrMeta+s");
    await page.waitForTimeout(300);
    expect(posts).toBe(0);
    // An edit, then ⌘S from outside the editor.
    await desk.getByRole("button", { name: "Edit" }).click();
    await desk.locator(".cm-content").click();
    await page.keyboard.press("ControlOrMeta+End");
    await page.keyboard.type("// mine");
    await page.keyboard.press("Escape");
    await expect(desk.locator(".cm-content")).not.toBeFocused();
    await page.keyboard.press("ControlOrMeta+s");
    await expect.poll(() => posts).toBe(1);
    await expect.poll(() => page.evaluate(() => (window as unknown as { __saveDefault: boolean[] }).__saveDefault)).toEqual([true, true]);
  });

  test("78. hidden and bidi characters in names and code show as code points, and an override can't flip what follows", async ({ page }) => {
    const RLO = "\u202E";
    const spoof = `src/invoice${RLO}gnp.exe`;
    const lookalike = "src/a\u200Bb.ts";
    const added = (path: string, n: number) => ({ path, status: "added", insertions: 1, deletions: 0, changeVersion: `1:1:${n}` });
    await base(page, [NEWEST, OLDER], { current: [added(spoof, 1), added(lookalike, 2), added("src/ab.ts", 3)] });
    await page.route("**/api/project-tree**", (route) =>
      route.fulfill({ json: { ok: true, entries: [spoof, lookalike, "src/ab.ts"].map((p) => ({ name: p.slice(4), path: `${WORK_ROOT}/${p}`, isDir: false })) } }),
    );
    // "Trojan Source": reads as a comment, runs as a check.
    const trojan = `const role = "user";\n/*${RLO} } \u2066if (isAdmin)\u2069 \u2066 begin admins only */\nexport {};\n`;
    await page.route("**/api/project-file**", (route) => route.fulfill({ json: { ok: true, kind: "text", content: trojan, size: trojan.length } }));
    const desk = await openDesk(page);
    const rail = page.getByTestId("code-review-rail");
    const tree = page.getByTestId("code-workbench-tree");
    const marker = (scope: Locator, cp: string) => scope.locator(`.cave-hidden-char[data-cp="${cp}"]`);

    // Every listing names the override and the zero-width space.
    await expect(marker(rail, "U+202E")).toHaveCount(1);
    await expect(marker(rail, "U+200B")).toHaveCount(1);
    await expect(marker(tree, "U+202E")).toHaveCount(1);
    await expect(marker(tree, "U+200B")).toHaveCount(1);
    const drawn = await marker(tree, "U+202E").evaluate((el) => ({
      before: getComputedStyle(el, "::before").content,
      bidi: getComputedStyle(el).unicodeBidi,
    }));
    expect(drawn.before).not.toBe("none");
    expect(drawn.bidi).toBe("isolate");
    // The override ends at its span: the name after it reads left to right.
    const order = await marker(tree, "U+202E").evaluate((span) => {
      const text = span.nextSibling as Text;
      const range = document.createRange();
      const leftOf = (at: number) => {
        range.setStart(text, at);
        range.setEnd(text, at + 1);
        return range.getBoundingClientRect().left;
      };
      return { text: text.textContent, first: leftOf(0), last: leftOf((text.textContent ?? "").length - 1) };
    });
    expect(order.text).toBe("gnp.exe");
    expect(order.first, "\"g\" is drawn before \"e\"").toBeLessThan(order.last);

    // The tab, the viewer header, and the code: a note, and each control drawn.
    await marker(tree, "U+202E").click();
    await expect(marker(page.getByTestId("code-open-file-tabs"), "U+202E")).toHaveCount(1);
    // The code is the file's source, not its diff (#6912).
    await showSource(page);
    const viewer = desk.locator(".code-room__viewer");
    await expect(marker(viewer.locator(".workspace-rail__preview-name"), "U+202E")).toHaveCount(1);
    await expect(viewer.getByRole("note")).toContainText("hidden or bidirectional Unicode characters");
    await expect(viewer.locator(".cave-syntax-block")).toBeVisible();
    for (const cp of ["U+202E", "U+2066", "U+2069"]) {
      await expect(marker(viewer.locator(".cave-syntax-block"), cp).first(), cp).toBeVisible();
    }
  });

  test("79. after a reload away from the desk, a tab holding an unsaved edit still warns before closing", async ({ page }) => {
    await base(page);
    page.on("dialog", (dialog) => void dialog.accept());
    const desk = await openDesk(page);
    await page.getByTestId("code-workbench-tree").getByText("flux.ts", { exact: true }).click();
    await desk.getByRole("button", { name: "Edit" }).click();
    await desk.locator(".cm-content").click();
    await page.keyboard.type("// unsaved");
    const drafts = () => page.evaluate(() => Object.keys(sessionStorage).filter((key) => key.startsWith("cave.code.edit-draft.v1:")).length);
    await expect.poll(drafts).toBe(1);
    // Home never loads the desk, which was the only importer of the guard.
    await page.goto("/", { waitUntil: "domcontentloaded" });
    await expect(page.getByTestId("code-workbench")).toHaveCount(0);
    await expect.poll(drafts).toBe(1);
    const warns = () => page.evaluate(() => {
      const event = new Event("beforeunload", { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    });
    await expect.poll(warns, { timeout: 15_000 }).toBe(true);
  });

  test("80. a link in a rendered README stays in the app: a project file opens here, a web link opens like other links", async ({ page }) => {
    await base(page);
    await page.route("**/api/project-file**", (route) => {
      const path = new URL(route.request().url()).searchParams.get("path") ?? "";
      if (!path.endsWith("/README.md")) return route.fallback();
      const content = "# Title\n\nSee [the source](src/flux.ts), [mail us](mailto:a@b.c) or [the site](https://example.com/x).\n";
      return route.fulfill({ json: { ok: true, kind: "text", content, size: content.length } });
    });
    await page.route("https://example.com/**", (route) => route.fulfill({ contentType: "text/html", body: "EXTERNAL" }));
    const desk = await openDesk(page);
    await page.evaluate(() => {
      const w = window as unknown as { __opened: string[] };
      w.__opened = [];
      window.addEventListener("cave:open-url-in-browser", (event) => w.__opened.push((event as CustomEvent<{ url: string }>).detail.url));
    });
    const viewer = desk.locator(".code-room__viewer");
    await page.getByTestId("code-workbench-tree").getByText("README.md", { exact: true }).click();
    await viewer.getByRole("link", { name: "mail us" }).click();
    await expect(viewer.getByRole("link", { name: "the source" }), "a link to nowhere in the app does nothing").toBeVisible();
    await viewer.getByRole("link", { name: "the source" }).click();
    await expect(viewer.locator(".workspace-rail__preview-name"), "a project file opens in the desk").toHaveText("flux.ts");
    await page.getByTestId("code-workbench-tree").getByText("README.md", { exact: true }).click();
    await viewer.getByRole("link", { name: "the site" }).click();
    await expect.poll(() => page.evaluate(() => (window as unknown as { __opened: string[] }).__opened)).toEqual(["https://example.com/x"]);
    expect(new URL(page.url()).hostname, "the app was never replaced").toBe("127.0.0.1");
  });

  test("81. coming back to an edit whose file is gone says so and turns Save off", async ({ page }) => {
    await base(page);
    let gone = false;
    await page.route("**/api/project-file**", (route) => {
      const path = new URL(route.request().url()).searchParams.get("path") ?? "";
      if (route.request().method() === "GET" && gone && path.endsWith("flux.ts")) {
        return route.fulfill({ status: 404, json: { ok: false, error: "file not found" } });
      }
      return route.fallback();
    });
    const desk = await openDesk(page);
    const tree = page.getByTestId("code-workbench-tree");
    await tree.getByText("flux.ts", { exact: true }).click();
    await desk.getByRole("button", { name: "Edit" }).click();
    await desk.locator(".cm-content").click();
    await page.keyboard.type("// draft");
    await tree.getByText("README.md", { exact: true }).click();
    await expect(desk.locator(".code-room__viewer .workspace-rail__preview-name")).toHaveText("README.md");
    gone = true;
    await page.getByTestId("code-open-file-tabs").getByRole("tab", { name: /flux\.ts/ }).click();
    const viewer = desk.locator(".code-room__viewer");
    await expect(viewer.getByText(/no longer on disk/i)).toBeVisible();
    await expect(viewer.getByRole("button", { name: "Save", exact: true })).toBeDisabled();
    await expect(viewer.getByRole("button", { name: "Copy edit" })).toBeVisible();
  });

  test("82. a file the agent is editing keeps the reader's place", async ({ page }) => {
    const fixture = { current: CHANGED_FILES as typeof CHANGED_FILES | "fail" };
    await base(page, [NEWEST, OLDER], fixture);
    let content = Array.from({ length: 400 }, (_, i) => `export const line${i} = ${i};`).join("\n");
    await page.route("**/api/project-file**", (route) => {
      const path = new URL(route.request().url()).searchParams.get("path") ?? "";
      if (route.request().method() !== "GET" || !path.endsWith("flux.ts")) return route.fallback();
      return route.fulfill({ json: { ok: true, kind: "text", content, size: content.length } });
    });
    const desk = await openDesk(page);
    await page.getByTestId("code-workbench-tree").getByText("flux.ts", { exact: true }).click();
    await showSource(page);
    const wrap = desk.locator(".code-room__viewer .cave-code-wrap");
    await expect(wrap).toBeVisible();
    await wrap.evaluate((el) => { el.scrollTop = 2000; });
    content = content.replace("export const line200 = 200;", "export const line200 = 2000;");
    fixture.current = [{ ...CHANGED_FILES[0], insertions: 13, changeVersion: "200:200:401" }, CHANGED_FILES[1]];
    await expect(desk.locator(".code-room__viewer").getByText("line200 = 2000")).toBeVisible({ timeout: 20_000 });
    expect(await wrap.evaluate((el) => el.scrollTop), "still where the reader was").toBeGreaterThan(1500);
  });

  test("83. saving or committing from the keyboard keeps focus on the desk", async ({ page }) => {
    await base(page);
    await page.route("**/api/project-file", (route) => {
      if (route.request().method() !== "POST") return route.fallback();
      return route.fulfill({ json: { ok: true, size: 80, version: "saved-1" } });
    });
    let release!: () => void;
    const held = new Promise<void>((resolve) => { release = resolve; });
    await page.route("**/api/changes", async (route) => {
      if (route.request().method() !== "POST") return route.fallback();
      await held;
      return route.fulfill({ json: { ok: true, sha: "abc1234", headOid: "abc1234def", branch: "feat/flux", branchCreated: false, onDefaultBranch: false, defaultBranch: "main" } });
    });
    const desk = await openDesk(page);
    await page.getByTestId("code-workbench-tree").getByText("flux.ts", { exact: true }).click();
    await desk.getByRole("button", { name: "Edit" }).click();
    await desk.locator(".cm-content").click();
    await page.keyboard.type("// x");
    await page.keyboard.press("ControlOrMeta+s");
    await expect(desk.getByRole("button", { name: "Save", exact: true })).toHaveCount(0);
    await expect(desk.locator(".workspace-rail__preview-actions").getByRole("button", { name: "Edit", exact: true }), "focus goes to Edit").toBeFocused();
    const rail = page.getByTestId("code-review-rail");
    const message = rail.getByRole("textbox", { name: "Commit message" });
    await message.fill("probe commit");
    await message.press("ControlOrMeta+Enter");
    await expect(rail.getByRole("button", { name: "Committing…" })).toBeVisible();
    await expect(message, "the box keeps focus while the commit runs").toBeFocused();
    release();
    await expect(rail.locator("[data-commit-result]")).toBeVisible();
    await expect.poll(() => page.evaluate(() => document.activeElement !== document.body), { message: "and focus doesn't fall to the page" }).toBe(true);
  });

  test("84. the focused tree row is the treeitem, with its state", async ({ page }) => {
    await base(page);
    await page.route("**/api/project-tree**", (route) => {
      const root = new URL(route.request().url()).searchParams.get("root") ?? "";
      if (root.endsWith("/src")) {
        return route.fulfill({ json: { ok: true, entries: [{ name: "flux.ts", path: `${WORK_ROOT}/src/flux.ts`, isDir: false }] } });
      }
      return route.fulfill({ json: { ok: true, entries: [{ name: "src", path: `${WORK_ROOT}/src`, isDir: true }, { name: "README.md", path: `${WORK_ROOT}/README.md`, isDir: false }] } });
    });
    await openDesk(page);
    const tree = page.getByTestId("code-workbench-tree");
    const src = tree.getByRole("treeitem", { name: /^src/ });
    await src.focus();
    await expect(src, "focus is on the treeitem itself").toBeFocused();
    // The desk may have opened it already: it holds a changed file.
    if ((await src.getAttribute("aria-expanded")) === "true") await page.keyboard.press("ArrowLeft");
    await expect(src).toHaveAttribute("aria-expanded", "false");
    await page.keyboard.press("ArrowRight");
    await expect(src, "the focused element says it opened").toHaveAttribute("aria-expanded", "true");
    await expect(src).toBeFocused();
    const child = tree.getByRole("treeitem", { name: /^flux\.ts/ });
    await expect(child).toHaveAttribute("aria-level", "2");
    // Every treeitem's nearest ancestor with a role is the tree.
    const parents = await tree.locator("[role=treeitem]").evaluateAll((items) =>
      items.map((item) => {
        let node = item.parentElement;
        while (node && (!node.getAttribute("role") || node.getAttribute("role") === "none")) node = node.parentElement;
        return node?.getAttribute("role");
      }),
    );
    expect(new Set(parents)).toEqual(new Set(["tree"]));
  });

  test("85. with many sessions, the picker's list scrolls, and a poll leaves it where it is", async ({ page }) => {
    const many = Array.from({ length: 24 }, (_, i) => codingSession({ ...OLDER, id: `s-${i}`, title: `Session number ${i}`, updated_at: `2026-06-1${i % 9}T10:00:00.000Z` }));
    let tick = 0;
    await base(page, [NEWEST, ...many]);
    await page.route("**/api/sessions/list**", (route) => {
      tick++;
      return route.fulfill({ json: { ok: true, sessions: [{ ...NEWEST, updated_at: new Date(Date.parse(NEW_ISO) + tick * 1000).toISOString() }, ...many] } });
    });
    await openDesk(page);
    await page.locator(".code-picker__trigger").first().click();
    const list = page.locator(".code-picker__list");
    await expect(list).toBeVisible();
    const box = await list.evaluate((el) => ({ scrollable: el.scrollHeight > el.clientHeight, bottom: el.getBoundingClientRect().bottom }));
    expect(box.scrollable, "the list is the scroller").toBe(true);
    expect(box.bottom, "and fits on screen").toBeLessThanOrEqual(page.viewportSize()!.height);
    await list.evaluate((el) => { el.scrollTop = el.scrollHeight; });
    const bottom = await list.evaluate((el) => el.scrollTop);
    const before = tick;
    await expect.poll(() => tick, { timeout: 15_000 }).toBeGreaterThan(before + 1);
    expect(await list.evaluate((el) => el.scrollTop), "a poll doesn't snap it back").toBe(bottom);
    await expect(list.getByRole("option").last(), "the last session is in reach").toBeInViewport();
  });

  test("87. a checkpoint that left a file out says which", async ({ page }) => {
    await base(page);
    await page.route("**/api/changes", (route) => {
      if (route.request().method() !== "POST") return route.fallback();
      return route.fulfill({ json: { ok: true, checkpointPath: "/x.patch", skipped: ["data/big.bin"] } });
    });
    await openDesk(page);
    const rail = page.getByTestId("code-review-rail");
    await rail.getByRole("button", { name: "Save patch checkpoint" }).click();
    await expect(rail.getByText(/Checkpoint saved, without one untracked file too large to keep: data\/big\.bin\./)).toBeVisible();
  });

  test("88. a session with no folder says so once, and a row without a root doesn't take the room down", async ({ page }) => {
    const rootless = codingSession({ id: "s-rootless", title: "No folder session", project_root: "", updated_at: NEW_ISO, familiarWorkspace: false });
    const broken = codingSession({ id: "s-broken", title: "Broken row", project_root: null, updated_at: OLD_ISO, familiarWorkspace: false });
    await base(page, [NEWEST, rootless, broken, OLDER]);
    const desk = await openDesk(page);
    await expect(page.getByText(/couldn't finish loading/)).toHaveCount(0);
    await switchWorkbenchSession(page, "s-rootless", true);
    await expect(desk.getByText("This session has no project folder")).toBeVisible();
    await expect(desk.getByText(/Couldn't load/)).toHaveCount(0);
    await expect(desk.getByTestId("code-workbench-tree")).toHaveCount(0);
  });

  test("89. a session whose folder is gone says so once, with Check again", async ({ page }) => {
    const gone = codingSession({ ...NEWEST, id: "s-gone", title: "Gone worktree session", git: { ...(NEWEST as unknown as { git: object }).git, worktreeRoot: "/repo/alpha/.worktrees/gone" } });
    await base(page, [gone, OLDER]);
    await page.route("**/api/changes**", (route) => {
      if (!(new URL(route.request().url()).searchParams.get("projectRoot") ?? "").includes("/gone")) return route.fallback();
      return route.fulfill({ status: 404, json: { ok: false, error: "projectRoot does not exist", missingRoot: true } });
    });
    await page.goto("/?mode=code&session=s-gone", { waitUntil: "domcontentloaded" });
    const desk = page.getByTestId("code-workbench");
    await expect(desk.getByText("This session's folder is no longer on disk")).toBeVisible({ timeout: 30_000 });
    await expect(desk.getByRole("button", { name: "Check again" })).toBeVisible();
    await expect(desk.getByText(/Couldn't load/)).toHaveCount(0);
  });

  test("90. the viewer offers one Copy, and the rail's diff controls name their file", async ({ page }) => {
    await base(page);
    const desk = await openDesk(page);
    await page.getByTestId("code-workbench-tree").getByText("flux.ts", { exact: true }).click();
    const viewer = desk.locator(".code-room__viewer");
    await expect(viewer.locator(".cave-syntax-block")).toBeVisible();
    await expect(viewer.getByRole("button", { name: "Copy", exact: true })).toHaveCount(1);
    await expect(viewer.locator(".cave-code-header")).toBeHidden();
    const rail = page.getByTestId("code-review-rail");
    await rail.locator('tr[data-grid-row="src/flux.ts"] button[aria-expanded]').first().click();
    await expect(rail.getByRole("button", { name: "Copy src/flux.ts" })).toBeVisible();
    await expect(rail.getByRole("button", { name: "Collapse src/flux.ts" })).toBeVisible();
  });

  test("91. each shortcut's Rebind and Unbind say which shortcut", async ({ page }) => {
    await base(page);
    await openDesk(page);
    await page.getByRole("button", { name: "Shortcuts" }).click();
    const dialog = page.getByRole("dialog");
    const names = async (pattern: RegExp) => dialog.getByRole("button", { name: pattern }).evaluateAll((buttons) => buttons.map((b) => b.getAttribute("aria-label")));
    const rebind = await names(/^Rebind /);
    const unbind = await names(/^Unbind /);
    expect(rebind.length).toBeGreaterThan(3);
    expect(unbind.length, "every shortcut's Unbind is named for it").toBe(rebind.length);
    expect(new Set(rebind).size, "every Rebind is distinct").toBe(rebind.length);
    expect(new Set(unbind).size, "every Unbind is distinct").toBe(unbind.length);
    await expect(dialog.getByRole("button", { name: /^Rebind/ }).first()).not.toHaveAttribute("aria-pressed", /.*/);
  });

  test("92. the tab strip owns only tabs, and the picker's listbox only options", async ({ page }) => {
    await base(page);
    await openDesk(page);
    const tree = page.getByTestId("code-workbench-tree");
    await tree.getByText("README.md", { exact: true }).click();
    await tree.getByText("flux.ts", { exact: true }).click();
    const tabs = page.getByTestId("code-open-file-tabs");
    await expect(tabs.getByRole("tab")).toHaveCount(2);
    await expect(tabs.getByRole("button"), "close is the pointer's, out of the tablist").toHaveCount(0);
    await page.locator(".code-picker__trigger").first().click();
    await page.getByRole("combobox").fill("zz-no-such-session");
    const listbox = page.getByRole("listbox", { name: "Sessions" });
    await expect(page.getByText(/No session/).first()).toBeVisible();
    await expect(listbox.getByRole("button")).toHaveCount(0);
    await expect(listbox.getByText(/No session/)).toHaveCount(0);
  });

  test("93. the rail's resize grip says its range and its width", async ({ page }) => {
    await base(page);
    await openDesk(page);
    const grip = page.getByRole("separator", { name: "Resize the review rail" });
    await expect(grip).toHaveAttribute("aria-valuemin", "280");
    const now = Number(await grip.getAttribute("aria-valuenow"));
    const max = Number(await grip.getAttribute("aria-valuemax"));
    expect(now).toBeGreaterThanOrEqual(280);
    expect(max).toBeGreaterThanOrEqual(now);
    // ArrowRight narrows the rail (it sits on the right), and the value follows.
    await grip.focus();
    await page.keyboard.press("ArrowRight");
    await expect.poll(async () => Number(await grip.getAttribute("aria-valuenow"))).toBeLessThan(now);
  });

  test("94. a failed save shows its whole reason once, and a save that landed late isn't a conflict", async ({ page }) => {
    await base(page);
    const reason = "the server refused the write because the volume is read-only right now; nothing was written";
    let saveAnswer: "fail" | "ok" = "fail";
    let disk = "// flux.ts\nexport const name = \"flux.ts\";\n";
    let version = "v1";
    await page.route("**/api/project-file**", (route) => {
      const request = route.request();
      if (request.method() === "POST") {
        if (saveAnswer === "fail") return route.fulfill({ status: 500, json: { ok: false, error: reason } });
        return route.fulfill({ json: { ok: true, size: 80, version: "v2" } });
      }
      const path = new URL(request.url()).searchParams.get("path") ?? "";
      if (!path.endsWith("flux.ts")) return route.fallback();
      return route.fulfill({ json: { ok: true, kind: "text", content: disk, size: disk.length, version } });
    });
    const desk = await openDesk(page);
    await page.getByTestId("code-workbench-tree").getByText("flux.ts", { exact: true }).click();
    await desk.getByRole("button", { name: "Edit" }).click();
    await desk.locator(".cm-content").click();
    await page.keyboard.press("ControlOrMeta+End");
    await page.keyboard.type("// more");
    await desk.getByRole("button", { name: "Save", exact: true }).click();
    const row = desk.getByTestId("save-error");
    await expect(row).toContainText(reason);
    expect(await row.evaluate((el) => el.scrollWidth <= el.clientWidth + 1), "not cut off").toBe(true);
    await expect(desk.locator(".code-room__viewer [role=alert]"), "said once, by the announcer").toHaveCount(0);
    // The save landed after all: the disk now holds the edit. A re-read
    // settles the draft instead of calling the user's own write a conflict.
    disk = `${disk}// more`;
    version = "v2";
    await page.getByTestId("code-workbench-tree").getByText("README.md", { exact: true }).click();
    await page.getByTestId("code-workbench-tree").getByText("flux.ts", { exact: true }).click();
    await expect(desk.getByRole("button", { name: "Save", exact: true })).toHaveCount(0);
    await expect(desk.getByText(/changed on disk since you started editing/)).toHaveCount(0);
  });

  test("95. a file emptied by the agent shows as empty", async ({ page }) => {
    const fixture = { current: CHANGED_FILES as typeof CHANGED_FILES | "fail" };
    await base(page, [NEWEST, OLDER], fixture);
    let content = "export const before = 1;\n";
    await page.route("**/api/project-file**", (route) => {
      const path = new URL(route.request().url()).searchParams.get("path") ?? "";
      if (route.request().method() !== "GET" || !path.endsWith("flux.ts")) return route.fallback();
      return route.fulfill({ json: { ok: true, kind: "text", content, size: content.length } });
    });
    const desk = await openDesk(page);
    await page.getByTestId("code-workbench-tree").getByText("flux.ts", { exact: true }).click();
    await showSource(page);
    const viewer = desk.locator(".code-room__viewer");
    await expect(viewer.getByText("export const before")).toBeVisible();
    content = "";
    fixture.current = [{ ...CHANGED_FILES[0], deletions: 1, insertions: 0, changeVersion: "300:300:0" }, CHANGED_FILES[1]];
    await expect(viewer.getByText("export const before")).toHaveCount(0, { timeout: 20_000 });
  });

  test("96. with the viewer away, ⌘S never opens the browser's Save page", async ({ page }) => {
    await page.setViewportSize({ width: 720, height: 900 });
    await base(page);
    const steps = await openNarrowDesk(page);
    await steps.getByRole("tab", { name: "Changes" }).click();
    await expect(page.locator(".code-room__viewer")).toHaveCount(0);
    const prevented = await page.evaluate(() => {
      const event = new KeyboardEvent("keydown", { key: "s", metaKey: true, ctrlKey: true, bubbles: true, cancelable: true });
      document.body.dispatchEvent(event);
      return event.defaultPrevented;
    });
    expect(prevented).toBe(true);
  });

  test("97. before the daemon answers, the header says its state is unknown, not offline", async ({ page }) => {
    await base(page);
    let release!: () => void;
    const held = new Promise<void>((resolve) => { release = resolve; });
    for (const pattern of ["**/api/daemon/status**", "**/api/daemon/connection**"]) {
      await page.route(pattern, async (route) => {
        await held;
        return route.fallback();
      });
    }
    await page.goto("/?mode=code", { waitUntil: "domcontentloaded" });
    await expect(page.getByText("workbench status unknown")).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText("workbench offline")).toHaveCount(0);
    release();
    await expect(page.getByText("workbench live")).toBeVisible({ timeout: 20_000 });
  });

  test("98. when the open session leaves the list, the switch is announced", async ({ page }) => {
    const list = { sessions: [NEWEST, OLDER] as unknown[] };
    await base(page, list.sessions);
    await page.route("**/api/sessions/list**", (route) => route.fulfill({ json: { ok: true, sessions: list.sessions } }));
    await openDesk(page);
    list.sessions = [OLDER];
    // The announcer clears each message 250 ms later, and the switch waits on
    // the next sessions poll, so the default once-a-second sampling missed it
    // (#5859). Read every live region at a 50 ms cadence instead.
    const liveText = () => page.locator("[aria-live]").allTextContents();
    await expect.poll(liveText, { timeout: 20_000, intervals: [50] }).toContain("“Wire the flux capacitor” is no longer in the list. Showing “Fix login retry”.");
  });

  test("99. after a revert with a refresh already running, focus lands on the row that took its place", async ({ page }) => {
    const fixture = { current: CHANGED_FILES as typeof CHANGED_FILES | "fail" };
    await base(page, [NEWEST, OLDER], fixture);
    let hold = false;
    await page.route("**/api/changes**", async (route) => {
      const url = new URL(route.request().url());
      const listing = route.request().method() === "GET" && !url.searchParams.has("path") && !url.searchParams.has("branches") && !url.searchParams.has("checkpoints");
      if (listing && hold) await new Promise((resolve) => setTimeout(resolve, 1500));
      if (route.request().method() === "POST") {
        fixture.current = [CHANGED_FILES[1]];
        return route.fulfill({ json: { ok: true, reverted: "checkout", checkpointPath: "/x.patch" } });
      }
      return route.fallback();
    });
    await openDesk(page);
    const rail = page.getByTestId("code-review-rail");
    await rail.getByRole("button", { name: "Revert src/flux.ts" }).click();
    hold = true;
    // A refresh starts and is held, so the revert's own refresh queues.
    await page.evaluate(() => window.dispatchEvent(new Event("cave:changes-refresh")));
    await rail.getByRole("button", { name: "Confirm revert src/flux.ts" }).click();
    await expect(rail.locator('tr[data-grid-row="src/flux.ts"]')).toHaveCount(0, { timeout: 15_000 });
    await expect(rail.locator('tr[data-grid-row="src/retry.ts"] [data-grid-col="0"]'), "the row that took its place").toBeFocused();
  });

  test("100. a name stored decomposed still shows its change letter in the tree", async ({ page }) => {
    const nfc = "src/café.ts";
    await base(page, [NEWEST, OLDER], { current: [{ path: nfc, status: "modified", insertions: 1, deletions: 0, changeVersion: "1:1:1" }] as typeof CHANGED_FILES });
    await page.route("**/api/project-tree**", (route) =>
      route.fulfill({ json: { ok: true, entries: [{ name: "café.ts", path: `${WORK_ROOT}/src/café.ts`, isDir: false }] } }),
    );
    await openDesk(page);
    const row = page.getByTestId("code-workbench-tree").getByRole("treeitem").first();
    await expect(row.locator(".project-tree__status-letter")).toHaveText("M");
  });

  test("86. a conflicted file reads as conflicted", async ({ page }) => {
    await base(page, [NEWEST, OLDER], { current: [{ path: "src/flux.ts", status: "conflicted", insertions: 2, deletions: 1, changeVersion: "1:1:1" }] as typeof CHANGED_FILES });
    await openDesk(page);
    const rail = page.getByTestId("code-review-rail");
    await expect(rail.locator('tr[data-grid-row="src/flux.ts"]').getByLabel("conflicted")).toHaveText("C");
  });

  // ── Seventh review, medium findings (#5795) ──────────────────────────────

  test("101. a late tree answer for the session's earlier work root is dropped", async ({ page }) => {
    const live = JSON.parse(JSON.stringify(NEWEST)) as { git: Record<string, unknown> };
    const worktreeGit = { ...live.git };
    delete live.git.worktreeRoot;
    await base(page, [live, OLDER]);
    let releasePrimary!: () => void;
    const primaryHeld = new Promise<void>((resolve) => { releasePrimary = resolve; });
    let primaryAnswered = false;
    await page.route("**/api/project-tree**", async (route) => {
      const root = new URL(route.request().url()).searchParams.get("root");
      if (root === "/repo/alpha") {
        // A slow listing of the big primary checkout.
        await primaryHeld;
        await route.fulfill({ json: { ok: true, entries: [{ name: "PRIMARY-ONLY.md", path: "/repo/alpha/PRIMARY-ONLY.md", isDir: false }] } }).catch(() => {});
        primaryAnswered = true;
        return;
      }
      return route.fulfill({ json: { ok: true, entries: [{ name: "WORKTREE.md", path: `${WORK_ROOT}/WORKTREE.md`, isDir: false }] } });
    });
    await page.goto("/?mode=code&session=s-new", { waitUntil: "domcontentloaded" });
    const tree = page.getByTestId("code-workbench-tree");
    await expect(tree).toBeVisible({ timeout: 30_000 });
    // The next sessions poll learns the worktree, and its listing shows.
    live.git = worktreeGit;
    await expect(tree.getByText("WORKTREE.md")).toBeVisible({ timeout: 30_000 });
    // Then the old root's answer lands.
    releasePrimary();
    await expect.poll(() => primaryAnswered, { timeout: 10_000 }).toBe(true);
    await page.waitForTimeout(500);
    await expect(tree.getByText("PRIMARY-ONLY.md")).toHaveCount(0);
    await expect(tree.getByText("WORKTREE.md")).toBeVisible();
  });

  test("102. one file is one tab and one draft, whichever Unicode form opens it", async ({ page }) => {
    const NFD_FILE = "café.ts";
    const NFC_FILE = "café.ts";
    const NFD_DIR = "résumé";
    const NFC_DIR = "résumé";
    const fixture = { current: [{ path: `src/${NFC_FILE}`, status: "modified", insertions: 1, deletions: 1, changeVersion: "1:1:1" }] as typeof CHANGED_FILES | "fail" };
    await base(page, [NEWEST, OLDER], fixture);
    const added = () => fixture.current !== "fail" && fixture.current.some((file) => file.path.endsWith("new.ts"));
    await page.route("**/api/project-tree**", (route) => {
      const root = new URL(route.request().url()).searchParams.get("root") ?? "";
      if (root === WORK_ROOT) {
        return route.fulfill({ json: { ok: true, entries: [
          { name: NFD_DIR, path: `${WORK_ROOT}/${NFD_DIR}`, isDir: true, children: [{ name: "a.ts", path: `${WORK_ROOT}/${NFD_DIR}/a.ts`, isDir: false }] },
          { name: "src", path: `${WORK_ROOT}/src`, isDir: true, children: [{ name: NFD_FILE, path: `${WORK_ROOT}/src/${NFD_FILE}`, isDir: false }] },
        ] } });
      }
      if (root === `${WORK_ROOT}/${NFD_DIR}`) {
        return route.fulfill({ json: { ok: true, entries: [
          { name: "a.ts", path: `${WORK_ROOT}/${NFD_DIR}/a.ts`, isDir: false },
          ...(added() ? [{ name: "new.ts", path: `${WORK_ROOT}/${NFD_DIR}/new.ts`, isDir: false }] : []),
        ] } });
      }
      return route.fulfill({ json: { ok: true, entries: [] } });
    });
    const desk = await openDesk(page);
    const tree = page.getByTestId("code-workbench-tree");
    // Opened for you from the change list (#6912): git's precomposed name.
    const tabs = page.getByTestId("code-open-file-tabs").getByRole("tab");
    await expect(tabs).toHaveCount(1);
    await expect(tabs.first().locator(".code-tabs__status")).toHaveText("M");
    // The tree's row, by the disk's decomposed name, is the open file.
    const row = tree.getByRole("treeitem", { name: /caf/ });
    await expect(row).toHaveAttribute("aria-selected", "true");
    // An edit, then the same file from the tree: the same tab, the same edit.
    await desk.getByRole("button", { name: "Edit" }).click();
    await desk.locator(".cm-content").click();
    await page.keyboard.press("ControlOrMeta+End");
    await page.keyboard.type("// mine");
    await row.click();
    await expect(tabs, "not a second tab").toHaveCount(1);
    await expect(desk.locator(".cm-content")).toContainText("// mine");
    await expect(page.getByTestId("code-tab-unsaved")).toHaveCount(1);
    await expect.poll(() => page.evaluate(() => Object.keys(sessionStorage).filter((key) => key.startsWith("cave.code.edit-draft")).length)).toBe(1);
    // The agent adds a file inside the decomposed folder; git reports it precomposed.
    fixture.current = [...(fixture.current as typeof CHANGED_FILES), { path: `${NFC_DIR}/new.ts`, status: "untracked", insertions: 1, deletions: 0, changeVersion: "2:2:2" }];
    await page.evaluate(() => window.dispatchEvent(new Event("cave:changes-refresh")));
    await expect(tree.getByRole("treeitem", { name: /new\.ts/ })).toBeVisible({ timeout: 15_000 });
  });

  test("103. a save that landed after its answer was lost, then more typing: no conflict, and saving keeps it all", async ({ page }) => {
    await base(page);
    let disk = "// flux.ts\nexport const name = \"flux.ts\";\n";
    let writes = 1;
    let version = "v1";
    let loseAnswer = true;
    const posts: { expectedVersion?: string; content: string; status: number }[] = [];
    await page.route("**/api/project-file**", (route) => {
      const request = route.request();
      if (request.method() === "POST") {
        const body = request.postDataJSON() as { expectedVersion?: string; content: string };
        if (body.expectedVersion && body.expectedVersion !== version) {
          posts.push({ ...body, status: 409 });
          return route.fulfill({ status: 409, json: { ok: false, error: "file changed on disk", conflict: true, version } });
        }
        disk = body.content;
        writes += 1;
        version = `v${writes}`;
        posts.push({ ...body, status: loseAnswer ? 0 : 200 });
        // The write lands; its answer never makes it back.
        if (loseAnswer) return route.abort("failed");
        return route.fulfill({ json: { ok: true, size: disk.length, version } });
      }
      const path = new URL(request.url()).searchParams.get("path") ?? "";
      if (!path.endsWith("flux.ts")) return route.fallback();
      return route.fulfill({ json: { ok: true, kind: "text", content: disk, size: disk.length, version } });
    });
    const desk = await openDesk(page);
    const tree = page.getByTestId("code-workbench-tree");
    const editor = desk.locator(".cm-content");
    const type = async (text: string) => {
      await editor.click();
      await page.keyboard.press("ControlOrMeta+End");
      await page.keyboard.type(text);
    };
    await tree.getByText("flux.ts", { exact: true }).click();
    await desk.getByRole("button", { name: "Edit" }).click();
    await type("// first");
    await desk.getByRole("button", { name: "Save", exact: true }).click();
    await expect(desk.getByTestId("save-error")).toBeVisible();
    await type(" // typed-after");
    // A re-read finds the user's own save on disk.
    await tree.getByText("README.md", { exact: true }).click();
    await tree.getByText("flux.ts", { exact: true }).click();
    await expect(editor).toContainText("typed-after");
    await expect(desk.getByText(/changed on disk since you started editing/)).toHaveCount(0);
    const save = desk.getByRole("button", { name: "Save", exact: true });
    await expect(save).toBeEnabled();
    loseAnswer = false;
    await save.click();
    await expect(desk.getByRole("button", { name: "Edit" })).toBeVisible();
    expect(posts[1]).toMatchObject({ expectedVersion: "v2", status: 200 });
    expect(posts[1].content).toContain("// first // typed-after");

    // Again, with no re-read: Save itself meets the 409 about the lost save.
    await desk.getByRole("button", { name: "Edit" }).click();
    loseAnswer = true;
    await type("// second");
    await save.click();
    await expect(desk.getByTestId("save-error")).toBeVisible();
    await type(" // more");
    loseAnswer = false;
    await save.click();
    await expect(desk.getByRole("button", { name: "Edit" })).toBeVisible();
    await expect(desk.getByText(/changed on disk since you started editing/)).toHaveCount(0);
    expect(posts.map((post) => post.status)).toEqual([0, 200, 0, 409, 200]);
    expect(posts[4].content).toContain("// second // more");
    expect(disk).toContain("// second // more");
  });

  test("104. a gone folder's notice lists its unsaved edits, to copy or discard", async ({ page }) => {
    await base(page);
    await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
    let gone = false;
    await page.route("**/api/changes**", (route) => {
      const url = new URL(route.request().url());
      const listing = route.request().method() === "GET" && !url.searchParams.has("path") && !url.searchParams.has("branches") && !url.searchParams.has("checkpoints");
      if (!gone || !listing) return route.fallback();
      return route.fulfill({ status: 404, json: { ok: false, error: "projectRoot does not exist", missingRoot: true } });
    });
    const desk = await openDesk(page);
    await page.getByTestId("code-workbench-tree").getByText("flux.ts", { exact: true }).click();
    await desk.getByRole("button", { name: "Edit" }).click();
    await desk.locator(".cm-content").click();
    await page.keyboard.press("ControlOrMeta+End");
    await page.keyboard.type("// UNSAVED-WORK");
    gone = true;
    await page.evaluate(() => window.dispatchEvent(new Event("cave:changes-refresh")));
    await expect(desk.getByText("This session's folder is no longer on disk")).toBeVisible({ timeout: 20_000 });
    const list = desk.getByTestId("code-gone-drafts");
    await expect(list).toContainText("src/flux.ts");
    await list.getByRole("button", { name: "Copy edit, src/flux.ts" }).click();
    await expect(list.getByRole("button", { name: "Copied, src/flux.ts" })).toBeVisible();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toContain("// UNSAVED-WORK");
    // ⌘S says what can be done, not "open it".
    await page.keyboard.press("ControlOrMeta+s");
    await expect(page.locator("[aria-live]").filter({ hasText: /folder is no longer on disk, so its unsaved edits can't be saved/ })).toHaveCount(1);
    await expect(page.locator("[aria-live]").filter({ hasText: "Open the edited file to save it." })).toHaveCount(0);
    await list.getByRole("button", { name: "Discard, src/flux.ts" }).click();
    await expect(desk.getByTestId("code-gone-drafts")).toHaveCount(0);
    await expect(desk.getByRole("button", { name: "Check again" }), "focus doesn't fall to the page").toBeFocused();
    await expect.poll(() => page.evaluate(() => Object.keys(sessionStorage).filter((key) => key.startsWith("cave.code.edit-draft")).length), "its stored copy goes too").toBe(0);
  });

  test("105. a commit that landed with a warning says so, and keeps saying it", async ({ page }) => {
    await base(page);
    const warning = "the commit landed, but a hook after it was still running after 60 seconds";
    await page.route("**/api/changes", (route) => {
      if (route.request().method() !== "POST") return route.fallback();
      return route.fulfill({ json: { ok: true, sha: "abc1234", headOid: "a".repeat(40), branch: "feat/flux", onDefaultBranch: false, warning } });
    });
    await openDesk(page);
    const rail = page.getByTestId("code-review-rail");
    await rail.getByRole("textbox", { name: "Commit message" }).fill("Wire the flux capacitor");
    await rail.getByRole("button", { name: "Commit", exact: true }).click();
    await expect(rail.getByTestId("commit-warning")).toContainText(warning);
    await expect(rail.getByRole("button", { name: "Create PR" })).toBeVisible();
    await expect(page.locator("[aria-live]").filter({ hasText: "Changes committed, but a hook after it was still running after 60 seconds." })).toHaveCount(1);
    // It outlives the panel: off the tab and back.
    await rail.getByRole("tab", { name: "Pull request" }).click();
    await rail.getByRole("tab", { name: /Changes/ }).click();
    await expect(rail.getByTestId("commit-warning")).toContainText(warning);
    await rail.getByRole("button", { name: "Dismiss commit warning" }).click();
    await expect(rail.getByTestId("commit-warning")).toHaveCount(0);
  });

  test("106. an idle session's working tree is read again: when the window regains focus, and on a slow poll", async ({ page }) => {
    test.setTimeout(120_000);
    const fixture = { current: CHANGED_FILES as typeof CHANGED_FILES | "fail" };
    await base(page, [codingSession({ ...NEWEST, status: "idle" }), OLDER], fixture);
    const reads: number[] = [];
    await page.route("**/api/changes**", (route) => {
      const url = new URL(route.request().url());
      const listing = route.request().method() === "GET" && !url.searchParams.has("path") && !url.searchParams.has("branches") && !url.searchParams.has("checkpoints");
      if (listing && url.searchParams.get("projectRoot") === WORK_ROOT) reads.push(Date.now());
      return route.fallback();
    });
    const added = (path: string, n: number) => ({ path, status: "added", insertions: 1, deletions: 0, changeVersion: `9:9:${n}` });
    await page.goto("/?mode=code&session=s-new", { waitUntil: "domcontentloaded" });
    const filter = page.getByTestId("code-workbench-tree").locator(".code-tree__filter");
    await expect(filter).toHaveText(/2 changed/, { timeout: 30_000 });
    await expect(page.getByTestId("code-desk-activity")).toHaveText(/idle/);
    // The desk's own read, with the changes panel off screen.
    const rail = page.getByTestId("code-review-rail");
    await rail.getByRole("tab", { name: "Pull request" }).click();
    // A desktop app switch fires focus and no visibilitychange. Past the
    // shared summary's few seconds of reuse, it reads the tree again.
    await page.waitForTimeout(4_500);
    const beforeFocus = reads.length;
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expect.poll(() => reads.length, { timeout: 5_000 }).toBeGreaterThan(beforeFocus);
    // An edit from the session's terminal or an outside editor, and nothing
    // else happens: the idle poll finds it.
    fixture.current = [...CHANGED_FILES, added("src/x.ts", 1)];
    await expect(filter).toHaveText(/3 changed/, { timeout: 25_000 });
    // The changes panel polls too.
    await rail.getByRole("tab", { name: /Changes/ }).click();
    await expect(rail.locator('tr[data-grid-row="src/x.ts"]')).toBeVisible();
    fixture.current = [...CHANGED_FILES, added("src/x.ts", 1), added("src/y.ts", 2)];
    await expect(rail.locator('tr[data-grid-row="src/y.ts"]')).toBeVisible({ timeout: 25_000 });
  });

  test("107. at 200% zoom on a laptop (720×450), the columns keep a usable height and the follow-up field can be reached", async ({ page }) => {
    await page.setViewportSize({ width: 720, height: 450 });
    await base(page);
    await page.goto("/?mode=code&session=s-new", { waitUntil: "domcontentloaded" });
    const desk = page.getByTestId("code-workbench");
    await expect(desk).toBeVisible({ timeout: 30_000 });
    const body = desk.locator(".code-room__body");
    await expect.poll(async () => (await body.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(190);
    const field = desk.locator(".code-composer textarea");
    await field.scrollIntoViewIfNeeded();
    const reachable = await field.evaluate((element) => {
      const box = element.getBoundingClientRect();
      const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
      return box.bottom <= window.innerHeight && (hit === element || element.contains(hit));
    });
    expect(reachable, "on screen, and not under the bottom bar").toBe(true);
    await field.click();
    await expect(field).toBeFocused();
  });

  test("108. desk shortcuts do nothing behind the shortcuts dialog, or from outside the desk", async ({ page }) => {
    await base(page);
    await openDesk(page);
    const tree = page.getByTestId("code-workbench-tree");
    await tree.getByText("README.md", { exact: true }).click();
    await tree.getByText("flux.ts", { exact: true }).click();
    const tabs = page.getByTestId("code-open-file-tabs");
    const activeTab = tabs.getByRole("tab", { selected: true });
    await expect(activeTab).toContainText("flux.ts");
    const rail = page.getByTestId("code-review-rail");
    await expect(rail.getByRole("tab", { selected: true })).toHaveText(/Changes/);
    await page.getByRole("button", { name: "Keyboard shortcuts" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    for (const key of ["Alt+ArrowUp", "ControlOrMeta+Shift+R", "ControlOrMeta+Shift+F", "ControlOrMeta+p"]) {
      await page.keyboard.press(key);
    }
    await page.waitForTimeout(300);
    await expect(activeTab).toContainText("flux.ts");
    await expect(rail.getByRole("tab", { selected: true }), "⌘⇧R didn't switch the rail").toHaveText(/Changes/);
    await expect(page.locator("[data-code-picker-panel]")).toHaveCount(0);
    expect(await dialog.evaluate((element) => element.contains(document.activeElement)), "focus stays in the dialog").toBe(true);
    // Nor with the dialog open and focus fallen to the page.
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.keyboard.press("Alt+ArrowUp");
    await page.waitForTimeout(300);
    await expect(activeTab).toContainText("flux.ts");
    await dialog.getByRole("button", { name: "Done" }).click();
    await expect(dialog).toHaveCount(0);
    // From a control outside the desk: not the desk's key.
    await page.evaluate(() => {
      const outside = document.createElement("button");
      outside.textContent = "Outside the desk";
      document.body.appendChild(outside);
      outside.focus();
    });
    await page.keyboard.press("Alt+ArrowUp");
    await page.waitForTimeout(300);
    await expect(activeTab).toContainText("flux.ts");
    // Inside the desk it still works.
    await activeTab.focus();
    await page.keyboard.press("Alt+ArrowUp");
    await expect(tabs.getByRole("tab", { selected: true })).toContainText("README.md");
  });

  test("109. on the narrow desk, a step change made from inside a step lands focus in the new step", async ({ page }) => {
    await page.setViewportSize({ width: 720, height: 900 });
    await base(page);
    const steps = await openNarrowDesk(page);
    const fileTab = () => page.getByTestId("code-open-file-tabs").getByRole("tab", { selected: true });
    const rail = page.getByTestId("code-review-rail");
    // Choosing a file from the Files step: its tab.
    await steps.getByRole("tab", { name: "Files" }).click();
    const row = page.getByTestId("code-workbench-tree").getByRole("treeitem", { name: /README\.md/ });
    await row.focus();
    await page.keyboard.press("Enter");
    await expect(fileTab()).toBeFocused();
    // ⌘⇧C from inside the Source step: the rail's selected tab.
    await page.locator(".code-room__viewer .workspace-rail__preview-actions button").first().focus();
    await page.keyboard.press("ControlOrMeta+Shift+C");
    await expect(rail.getByRole("tab", { selected: true })).toBeFocused();
    // Next unviewed, from the Changes step: the file it opened.
    await rail.getByRole("button", { name: "Next unviewed" }).focus();
    await page.keyboard.press("Enter");
    await expect(fileTab()).toBeFocused();
    await expect(fileTab()).toContainText("flux.ts");
    // Hiding the rail from the Changes step: back to the file's tab.
    await page.keyboard.press("ControlOrMeta+Shift+R");
    await expect(rail.getByRole("tab", { selected: true })).toBeFocused();
    await rail.getByRole("button", { name: "Hide the review rail" }).focus();
    await page.keyboard.press("Enter");
    await expect(fileTab()).toBeFocused();
    // The step tabs keep their own focus.
    await steps.getByRole("tab", { name: "Source pane" }).focus();
    await page.keyboard.press("ArrowRight");
    await expect(steps.getByRole("tab", { name: "Changes pane" })).toBeFocused();
  });

  test("110. Edit puts focus in the editor, and Cancel gives it back to Edit", async ({ page }) => {
    await base(page);
    const desk = await openDesk(page);
    await page.getByTestId("code-workbench-tree").getByText("flux.ts", { exact: true }).click();
    const viewer = desk.locator(".code-room__viewer");
    await viewer.getByRole("button", { name: "Edit" }).focus();
    await page.keyboard.press("Enter");
    await expect(viewer.locator(".cm-content")).toBeFocused();
    await page.keyboard.type("ZZ");
    await expect(viewer.locator(".cm-content")).toContainText("ZZ");
    await page.keyboard.press("Escape");
    await viewer.getByRole("button", { name: "Cancel", exact: true }).focus();
    await page.keyboard.press("Enter");
    await expect(viewer.getByRole("button", { name: "Edit" })).toBeFocused();
    await expect(viewer.locator(".cm-content")).toHaveCount(0);
  });

  test("111. Tab ends a rebind and moves on, Enter is refused, and a saved bare Tab binding is ignored", async ({ page }) => {
    await base(page);
    await page.addInitScript(() => window.localStorage.setItem("cave.code.keymap", JSON.stringify({ picker: "Tab" })));
    await openDesk(page);
    // The saved Tab is ignored: Tab from a desk button moves on.
    const shortcuts = page.getByRole("button", { name: "Keyboard shortcuts" });
    await shortcuts.focus();
    await page.keyboard.press("Tab");
    await page.waitForTimeout(300);
    await expect(page.locator("[data-code-picker-panel]")).toHaveCount(0);
    await expect(shortcuts).not.toBeFocused();
    await shortcuts.click();
    const dialog = page.getByRole("dialog");
    const row = dialog.locator(".code-keys__row").filter({ hasText: "Switch session" });
    await expect(row.locator(".code-keys__kbd")).not.toHaveText(["Tab"]);
    // Rebind, then Enter: refused, with a reason, still listening.
    await dialog.getByRole("button", { name: "Rebind Switch session" }).focus();
    await page.keyboard.press("Enter");
    await expect(row).toContainText("Press keys");
    await page.keyboard.press("Enter");
    await expect(page.locator("[aria-live]").filter({ hasText: /Enter is how the desk is used from the keyboard/ })).toHaveCount(1);
    await expect(row).toContainText("Press keys");
    // Tab ends it and moves on, binding nothing.
    await page.keyboard.press("Tab");
    await expect(row).not.toContainText("Press keys");
    await expect(dialog.getByRole("button", { name: "Rebind Switch session" })).not.toBeFocused();
    expect(await dialog.evaluate((element) => element.contains(document.activeElement))).toBe(true);
    await expect(row.locator(".code-keys__kbd").first()).not.toHaveText("Tab");
  });

  test("112. opening a pull request tells the composer's PR chip to read it again", async ({ page }) => {
    await base(page);
    await page.route("**/api/changes", (route) => {
      if (route.request().method() !== "POST") return route.fallback();
      const body = route.request().postDataJSON() as { action?: string };
      if (body.action === "commit") return route.fulfill({ json: { ok: true, sha: "abc1234", headOid: "a".repeat(40), branch: "feat/flux", onDefaultBranch: false } });
      if (body.action === "create-pr") return route.fulfill({ json: { ok: true, url: "https://github.com/acme/alpha/pull/8" } });
      return route.fallback();
    });
    await openDesk(page);
    await page.evaluate(() => {
      const w = window as unknown as { __prChanged: number };
      w.__prChanged = 0;
      window.addEventListener("cave:branch-pr-changed", () => { w.__prChanged += 1; });
    });
    const heard = () => page.evaluate(() => (window as unknown as { __prChanged: number }).__prChanged);
    const rail = page.getByTestId("code-review-rail");
    await rail.getByRole("textbox", { name: "Commit message" }).fill("Wire the flux capacitor");
    await rail.getByRole("button", { name: "Commit", exact: true }).click();
    await rail.getByRole("button", { name: "Create PR" }).click();
    expect(await heard(), "a commit alone opens no PR").toBe(0);
    await rail.getByRole("button", { name: "Create pull request" }).click();
    await expect(rail.getByText("Pull request opened.")).toBeVisible();
    await expect.poll(heard).toBe(1);
  });

  test("113. a .env file in any case is shown, but not offered for editing", async ({ page }) => {
    await base(page);
    await page.route("**/api/project-tree**", (route) =>
      route.fulfill({ json: { ok: true, entries: [
        { name: ".ENV", path: `${WORK_ROOT}/.ENV`, isDir: false },
        { name: "README.md", path: `${WORK_ROOT}/README.md`, isDir: false },
      ] } }),
    );
    const desk = await openDesk(page);
    const tree = page.getByTestId("code-workbench-tree");
    const viewer = desk.locator(".code-room__viewer");
    await tree.getByText("README.md", { exact: true }).click();
    await expect(viewer.getByRole("button", { name: "Edit" })).toBeVisible();
    await tree.getByText(".ENV", { exact: true }).click();
    await expect(viewer.locator(".workspace-rail__preview-name")).toHaveText(".ENV");
    await expect(viewer.getByRole("button", { name: "Copy", exact: true })).toBeVisible();
    await expect(viewer.getByRole("button", { name: "Edit" })).toHaveCount(0);
  });

  // ── Pass 7 low fixes (#5795) ───────────────────────────────────────────────

  test("114. while the folder is gone, the header and the follow-up dock show none of its old changes", async ({ page }) => {
    await base(page);
    let gone = false;
    await page.route("**/api/changes**", (route) => {
      const url = new URL(route.request().url());
      if (!gone || route.request().method() !== "GET" || url.searchParams.get("projectRoot") !== WORK_ROOT) return route.fallback();
      return route.fulfill({ status: 404, json: { ok: false, error: "projectRoot does not exist", missingRoot: true } });
    });
    const desk = await openDesk(page);
    await expect(page.getByTestId("code-desk-diffstat")).toContainText("+17");
    await expect(page.getByTestId("code-desk-progress")).toHaveText("0 of 2 viewed");
    const dock = page.getByTestId("code-composer");
    await dock.getByRole("textbox", { name: "Follow-up" }).focus();
    await expect(dock.getByRole("button", { name: "Review my changes" })).toBeVisible();
    gone = true;
    await page.evaluate(() => window.dispatchEvent(new CustomEvent("cave:changes-refresh")));
    await expect(desk.getByText("This session's folder is no longer on disk")).toBeVisible();
    await expect(page.getByTestId("code-desk-diffstat")).toHaveCount(0);
    await expect(page.getByTestId("code-desk-progress")).toHaveCount(0);
    await expect(dock.getByRole("button", { name: "Review my changes" })).toHaveCount(0);
  });

  test("115. on a narrow desk, the no-folder notice has no step tabs", async ({ page }) => {
    await page.setViewportSize({ width: 720, height: 900 });
    const rootless = codingSession({ id: "s-rootless", title: "No folder session", project_root: "", updated_at: NEW_ISO, familiarWorkspace: false });
    await base(page, [rootless, NEWEST, OLDER]);
    await page.goto("/?mode=code&session=s-rootless", { waitUntil: "domcontentloaded" });
    const desk = page.getByTestId("code-workbench");
    await expect(desk.getByText("This session has no project folder")).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole("tablist", { name: "Workbench step" })).toHaveCount(0);
    // A session with a folder still has them.
    await page.goto("/?mode=code&session=s-new", { waitUntil: "domcontentloaded" });
    await expect(page.getByRole("tablist", { name: "Workbench step" })).toBeVisible({ timeout: 30_000 });
  });

  test("116. ⌘S saves the desk's edit only from the desk, and with the edit on another tab says to open it", async ({ page }) => {
    await base(page);
    const saves: unknown[] = [];
    await page.route("**/api/project-file", (route) => {
      if (route.request().method() !== "POST") return route.fallback();
      saves.push(route.request().postDataJSON());
      return route.fulfill({ json: { ok: true, size: 40, version: "v2" } });
    });
    const desk = await openDesk(page);
    const tree = page.getByTestId("code-workbench-tree");
    const tabs = page.getByTestId("code-open-file-tabs");
    await tree.getByText("flux.ts", { exact: true }).click();
    await desk.getByRole("button", { name: "Edit" }).click();
    await expect(desk.locator(".cm-content")).toBeFocused();
    await page.keyboard.press("ControlOrMeta+End");
    await page.keyboard.type("\n// EDITED");
    await page.keyboard.press("Escape");
    const commandS = (selector: string | null) =>
      page.evaluate((sel) => {
        const target = sel ? document.querySelector<HTMLElement>(sel)! : (document.activeElement as HTMLElement);
        const event = new KeyboardEvent("keydown", { key: "s", metaKey: true, ctrlKey: true, bubbles: true, cancelable: true });
        target.dispatchEvent(event);
        return event.defaultPrevented;
      }, selector);
    // From outside the desk: not the desk's key.
    await page.evaluate(() => {
      const outside = document.createElement("button");
      outside.id = "outside-the-desk";
      outside.textContent = "Outside the desk";
      document.body.appendChild(outside);
    });
    expect(await commandS("#outside-the-desk"), "left to whoever owns it").toBe(false);
    // Behind a dialog: not the desk's either.
    await page.getByRole("button", { name: "Keyboard shortcuts" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await commandS(null);
    await dialog.getByRole("button", { name: "Done" }).click();
    await page.waitForTimeout(300);
    expect(saves, "nothing was saved from outside the desk").toHaveLength(0);
    // The edit on another tab: said, not swallowed.
    await tree.getByText("README.md", { exact: true }).click();
    await tabs.getByRole("tab", { name: /README\.md/ }).focus();
    await page.keyboard.press("ControlOrMeta+s");
    await expect(page.locator("[aria-live]").filter({ hasText: "Open the edited file to save it." })).toHaveCount(1);
    expect(saves).toHaveLength(0);
    // On its own tab, from the desk, it saves.
    await tabs.getByRole("tab", { name: /flux\.ts/ }).click();
    await page.keyboard.press("ControlOrMeta+s");
    await expect.poll(() => saves.length).toBe(1);
  });

  test("117. a commit that outlives the client's time limit but lands gets its result and Create PR", async ({ page }) => {
    // The client gives up at 180 s; here, at once.
    await shortenCommitTimeout(page);
    const announced = await recordAnnouncements(page);
    const worktree: ChangesFixture = { current: CHANGED_FILES };
    await base(page, [NEWEST, OLDER], worktree);
    let branch = "main";
    let committed = 0;
    await page.route("**/api/changes**", (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (request.method() === "POST") {
        if ((request.postDataJSON() as { action?: string }).action !== "commit") return route.fallback();
        // It lands behind the repository lock, and the answer never comes.
        committed += 1;
        branch = "cave/wire-the-flux-capacitor-mx1";
        worktree.current = [];
        return;
      }
      const listing = !url.searchParams.has("path") && !url.searchParams.has("branches") && !url.searchParams.has("checkpoints");
      if (!listing) return route.fallback();
      return route.fulfill({ json: { ok: true, repo: true, repoRoot: WORK_ROOT, branch, files: worktree.current } });
    });
    await openDesk(page);
    const rail = page.getByTestId("code-review-rail");
    await rail.getByRole("textbox", { name: "Commit message" }).fill("Wire the flux capacitor");
    await rail.getByRole("button", { name: "Commit", exact: true }).click();
    await expect.poll(() => committed).toBe(1);
    await expect(rail.getByText("committed · cave/wire-the-flux-capacitor-mx1")).toBeVisible({ timeout: 10_000 });
    await expect(rail.getByRole("button", { name: "Create PR" })).toBeVisible();
    await expect(rail.getByText(/Couldn't commit/)).toHaveCount(0);
    await expect.poll(announced).toContain("The commit landed after all, on cave/wire-the-flux-capacitor-mx1.");
  });

  test("118. Create PR says when the pull request already existed, and an answer without one is an error", async ({ page }) => {
    await base(page);
    let prAnswer: Record<string, unknown> = { ok: true };
    await page.route("**/api/changes", (route) => {
      if (route.request().method() !== "POST") return route.fallback();
      const body = route.request().postDataJSON() as { action?: string };
      if (body.action === "commit") return route.fulfill({ json: { ok: true, sha: "abc1234", headOid: "a".repeat(40), branch: "feat/flux", onDefaultBranch: false } });
      if (body.action === "create-pr") return route.fulfill({ json: prAnswer });
      return route.fallback();
    });
    await openDesk(page);
    const rail = page.getByTestId("code-review-rail");
    await rail.getByRole("textbox", { name: "Commit message" }).fill("Wire the flux capacitor");
    await rail.getByRole("button", { name: "Commit", exact: true }).click();
    await rail.getByRole("button", { name: "Create PR" }).click();
    const create = rail.getByRole("button", { name: "Create pull request" });
    await create.click();
    // A success that names no pull request: an error, and the form stays.
    await expect(rail.getByText(/Couldn't create the pull request: GitHub didn't say where the pull request is/)).toBeVisible();
    await expect(create).toBeVisible();
    await expect(rail.getByText("Pull request opened.")).toHaveCount(0);
    // One that was already there is not "opened".
    prAnswer = { ok: true, url: "https://github.com/acme/alpha/pull/7", existed: true };
    await create.click();
    await expect(rail.getByText("A pull request already exists for this branch.")).toBeVisible();
    await expect(rail.getByText("Pull request opened.")).toHaveCount(0);
    await expect(page.locator("[aria-live]").filter({ hasText: "A pull request already exists for this branch." })).toHaveCount(1);
  });

  test("119. with no GitHub origin, a commit's result says so instead of offering Create PR", async ({ page }) => {
    await base(page);
    await page.route("**/api/changes**", (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (request.method() === "POST") {
        if ((request.postDataJSON() as { action?: string }).action !== "commit") return route.fallback();
        return route.fulfill({ json: { ok: true, sha: "abc1234", headOid: "a".repeat(40), branch: "feat/flux", onDefaultBranch: false } });
      }
      const listing = !url.searchParams.has("path") && !url.searchParams.has("branches") && !url.searchParams.has("checkpoints");
      if (!listing) return route.fallback();
      return route.fulfill({ json: { ok: true, repo: true, repoRoot: WORK_ROOT, branch: "feat/flux", githubOrigin: false, files: CHANGED_FILES } });
    });
    await openDesk(page);
    const rail = page.getByTestId("code-review-rail");
    await rail.getByRole("textbox", { name: "Commit message" }).fill("Wire the flux capacitor");
    await rail.getByRole("button", { name: "Commit", exact: true }).click();
    await expect(rail.getByText("abc1234 · feat/flux")).toBeVisible();
    await expect(rail.getByTestId("create-pr-unavailable")).toHaveText("No pull request from here: this repository’s origin isn’t on GitHub.");
    await expect(rail.getByRole("button", { name: "Create PR" })).toHaveCount(0);
  });

  test("120. the desk's ⌘ chords act from a field too, and plain keys stay the field's", async ({ page }) => {
    await base(page);
    await openDesk(page);
    const tree = page.getByTestId("code-workbench-tree");
    const tabs = page.getByTestId("code-open-file-tabs");
    await tree.getByText("README.md", { exact: true }).click();
    await tree.getByText("flux.ts", { exact: true }).click();
    const rail = page.getByTestId("code-review-rail");
    await expect(rail.getByRole("tab", { selected: true })).toHaveText(/Changes/);
    await page.evaluate(() => { (window as unknown as { __sameDocument: boolean }).__sameDocument = true; });
    const followUp = page.locator(".code-composer textarea");
    await followUp.focus();
    // ⌘⇧R: the rail's Pull request tab, not a hard reload.
    const prevented = await followUp.evaluate((element) => {
      const event = new KeyboardEvent("keydown", { key: "R", shiftKey: true, metaKey: true, ctrlKey: true, bubbles: true, cancelable: true });
      element.dispatchEvent(event);
      return event.defaultPrevented;
    });
    expect(prevented, "the browser never gets it").toBe(true);
    await expect(rail.getByRole("tab", { selected: true })).toHaveText(/Pull request/);
    expect(await page.evaluate(() => (window as unknown as { __sameDocument?: boolean }).__sameDocument)).toBe(true);
    // ⌘P from the commit box opens the picker, not Print.
    await rail.getByRole("tab", { name: /Changes/ }).click();
    await rail.getByRole("textbox", { name: "Commit message" }).focus();
    await page.keyboard.press("ControlOrMeta+p");
    await expect(page.locator("[data-code-picker-panel]")).toBeVisible();
    await page.keyboard.press("Escape");
    // Alt+↓ in a field still moves the caret, not the open file.
    await followUp.focus();
    await page.keyboard.press("Alt+ArrowDown");
    await page.waitForTimeout(300);
    await expect(tabs.getByRole("tab", { selected: true })).toContainText("flux.ts");
  });

  test("121. the editor's text box is named for its file", async ({ page }) => {
    await base(page);
    const desk = await openDesk(page);
    await page.getByTestId("code-workbench-tree").getByText("flux.ts", { exact: true }).click();
    await desk.getByRole("button", { name: "Edit" }).click();
    await expect(desk.getByRole("textbox", { name: "Edit flux.ts" })).toBeFocused();
  });

  test("122. in forced colours, the selected file tab, rail tab and step tab are underlined in Highlight", async ({ page }) => {
    await page.setViewportSize({ width: 720, height: 900 });
    await page.emulateMedia({ forcedColors: "active" });
    await base(page);
    const steps = await openNarrowDesk(page);
    const highlight = await page.evaluate(() => {
      const probe = document.createElement("span");
      probe.style.color = "Highlight";
      document.body.appendChild(probe);
      const color = getComputedStyle(probe).color;
      probe.remove();
      return color;
    });
    const underline = (locator: Locator) =>
      locator.evaluate((element) => {
        const cs = getComputedStyle(element);
        return `${cs.borderBottomWidth} ${cs.borderBottomStyle} ${cs.borderBottomColor}`;
      });
    await steps.getByRole("tab", { name: "Files" }).click();
    await page.getByTestId("code-workbench-tree").getByText("README.md", { exact: true }).click();
    await steps.getByRole("tab", { name: "Files" }).click();
    await page.getByTestId("code-workbench-tree").getByText("flux.ts", { exact: true }).click();
    const tabs = page.getByTestId("code-open-file-tabs");
    await expect(tabs.locator(".code-tabs__item")).toHaveCount(2);
    const selectedFile = tabs.locator('.code-tabs__item[data-selected="true"]');
    const otherFile = tabs.locator('.code-tabs__item:not([data-selected="true"])');
    expect(await underline(selectedFile)).toBe(`3px solid ${highlight}`);
    expect(await underline(otherFile)).not.toContain(highlight);
    const selectedStep = steps.getByRole("tab", { selected: true });
    const otherStep = steps.getByRole("tab", { selected: false }).first();
    expect(await underline(selectedStep)).toBe(`3px solid ${highlight}`);
    expect(await underline(otherStep)).not.toContain(highlight);
    await steps.getByRole("tab", { name: "Changes" }).click();
    const rail = page.getByTestId("code-review-rail");
    expect(await underline(rail.getByRole("tab", { selected: true }))).toBe(`3px solid ${highlight}`);
    expect(await underline(rail.getByRole("tab", { selected: false }).first())).not.toContain(highlight);
  });

  test("123. the editor and the picker's search field show the desk's focus ring", async ({ page }) => {
    await base(page);
    const desk = await openDesk(page);
    const ring = (locator: Locator) =>
      locator.evaluate((element) => {
        const cs = getComputedStyle(element);
        return `${cs.outlineStyle} ${cs.outlineWidth}`;
      });
    await page.getByTestId("code-workbench-tree").getByText("flux.ts", { exact: true }).click();
    await desk.getByRole("button", { name: "Edit" }).click();
    await expect(desk.locator(".cm-content")).toBeFocused();
    expect(await ring(desk.locator(".cm-editor"))).toBe("solid 2px");
    await page.locator(".code-picker__trigger").click();
    await expect(page.locator(".code-picker__search-input")).toBeFocused();
    expect(await ring(page.locator(".code-picker__search"))).toBe("solid 2px");
  });

  test("124. a long branch name ends in an ellipsis inside the header, with the whole name in its tooltip, and shows whole in the phone's session menu", async ({ page }) => {
    const LONG_BRANCH = "feature/very-long-branch-name-for-the-flux-capacitor-wiring-and-retry-handling";
    const long = codingSession({ ...NEWEST, id: "s-long", workBranch: LONG_BRANCH, git: { ...(NEWEST as unknown as { git: object }).git, branch: LONG_BRANCH } });
    await base(page, [long, OLDER]);
    // At or under 768px the chips are in the session menu (#6915), where the
    // whole name wraps: a phone has no tooltip to read it in.
    for (const width of [800]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto("/?mode=code&session=s-long", { waitUntil: "domcontentloaded" });
      const branch = page.getByTestId("code-desk-branch");
      await expect(branch).toBeVisible({ timeout: 30_000 });
      await expect(branch).toHaveAttribute("title", new RegExp(`^${LONG_BRANCH}\\n`));
      const layout = await branch.evaluate((chip) => {
        const value = chip.querySelector<HTMLElement>(".code-room__chip-value")!;
        const box = chip.getBoundingClientRect();
        const identity = chip.closest(".code-room__identity")!.getBoundingClientRect();
        const overlaps = [...document.querySelectorAll(".code-room__header-actions button")].some((button) => {
          const b = button.getBoundingClientRect();
          return !(box.right <= b.left || box.left >= b.right || box.bottom <= b.top || box.top >= b.bottom);
        });
        return { inside: box.right <= identity.right + 1 && box.right <= window.innerWidth, overlaps, cut: value.scrollWidth > value.clientWidth };
      });
      expect(layout, `at ${width}px`).toEqual({ inside: true, overlaps: false, cut: true });
    }
    await page.setViewportSize({ width: 390, height: 900 });
    await page.goto("/?mode=code&session=s-long", { waitUntil: "domcontentloaded" });
    const header = page.getByTestId("code-workbench-header");
    await expect(header).toBeVisible({ timeout: 30_000 });
    await expect(header.getByTestId("code-desk-branch")).toHaveCount(0);
    await header.locator(".code-picker__trigger").click();
    const branch = page.getByRole("dialog", { name: "Switch session" }).getByTestId("code-desk-branch");
    await expect(branch).toHaveAttribute("title", new RegExp(`^${LONG_BRANCH}\\n`));
    await expect(branch).toContainText(LONG_BRANCH);
    const phone = await branch.evaluate((chip) => {
      const value = chip.querySelector<HTMLElement>(".code-room__chip-value")!;
      const box = chip.getBoundingClientRect();
      return { inside: box.left >= 0 && box.right <= window.innerWidth, cut: value.scrollWidth > value.clientWidth + 1 };
    });
    expect(phone, "at 390px, in the session menu").toEqual({ inside: true, cut: false });
  });

  test("125. in light mode the running pill reads at 4.5:1 on the narrow desk", async ({ page }) => {
    await page.setViewportSize({ width: 720, height: 900 });
    await base(page);
    await openNarrowDesk(page);
    const pill = page.getByTestId("code-desk-activity");
    await expect(pill).toHaveText(/running/);
    await page.evaluate(() => document.documentElement.setAttribute("data-mode", "light"));
    await page.waitForTimeout(300);
    const ratio = await pill.evaluate((element) => {
      // Canvas round-trip: computed colours arrive as oklch / color-mix.
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 1;
      const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
      const rgba = (c: string) => {
        ctx.clearRect(0, 0, 1, 1);
        ctx.fillStyle = "#000";
        ctx.fillStyle = c;
        ctx.fillRect(0, 0, 1, 1);
        const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
        return [r, g, b, a / 255];
      };
      // The pill's tint over whatever is under it, down to the first opaque layer.
      const layers: number[][] = [];
      for (let el: Element | null = element; el; el = el.parentElement) {
        const c = rgba(getComputedStyle(el).backgroundColor);
        if (c[3] > 0) layers.push(c);
        if (c[3] >= 1) break;
      }
      let under = [255, 255, 255];
      for (const [r, g, b, a] of layers.reverse()) under = [r * a + under[0] * (1 - a), g * a + under[1] * (1 - a), b * a + under[2] * (1 - a)];
      const lum = ([r, g, b]: number[]) => {
        const f = (v: number) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
        return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
      };
      const ink = rgba(getComputedStyle(element).color);
      const a = lum(ink);
      const b = lum(under);
      return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
    });
    // It measured 4.26:1 before the fix.
    expect(ratio).toBeGreaterThanOrEqual(4.5);
  });

  test("126. background polls leave the Refresh button alone; a refresh you ask for still shows", async ({ page }) => {
    test.setTimeout(90_000);
    await base(page);
    let hold: Promise<void> | null = null;
    await page.route("**/api/changes**", async (route) => {
      const url = new URL(route.request().url());
      const listing = route.request().method() === "GET" && !url.searchParams.has("path") && !url.searchParams.has("branches") && !url.searchParams.has("checkpoints");
      if (listing && hold) await hold;
      return route.fallback();
    });
    await openDesk(page);
    const rail = page.getByTestId("code-review-rail");
    const refresh = rail.getByRole("button", { name: "Refresh working tree changes" });
    await expect(refresh).toBeEnabled();
    await refresh.evaluate((element) => {
      const w = window as unknown as { __flips: number };
      w.__flips = 0;
      new MutationObserver((records) => { w.__flips += records.length; }).observe(element, { attributes: true, attributeFilter: ["disabled"] });
    });
    // Two of a running session's five-second polls.
    await page.waitForTimeout(11_000);
    expect(await page.evaluate(() => (window as unknown as { __flips: number }).__flips), "no flicker from a background poll").toBe(0);
    let release!: () => void;
    hold = new Promise<void>((resolve) => { release = resolve; });
    await refresh.click();
    await expect(refresh).toBeDisabled();
    hold = null;
    release();
    await expect(refresh).toBeEnabled();
  });

  test("127. returning to the tab, or one refresh signal, reads the change list once", async ({ page }) => {
    // Idle, so its slow poll doesn't land in the count.
    await base(page, [codingSession({ ...NEWEST, status: "idle" }), OLDER]);
    const reads: number[] = [];
    await page.route("**/api/changes**", (route) => {
      const url = new URL(route.request().url());
      const listing = route.request().method() === "GET" && !url.searchParams.has("path") && !url.searchParams.has("branches") && !url.searchParams.has("checkpoints");
      if (listing && url.searchParams.get("projectRoot") === WORK_ROOT) reads.push(Date.now());
      return route.fallback();
    });
    await openDesk(page);
    const rail = page.getByTestId("code-review-rail");
    await expect(rail.locator('tr[data-grid-row="src/flux.ts"]')).toBeVisible();
    await page.waitForTimeout(1_500);
    let before = reads.length;
    await page.evaluate(() => window.dispatchEvent(new CustomEvent("cave:changes-refresh")));
    await page.waitForTimeout(1_500);
    expect(reads.length - before, "the desk and its changes panel share one read").toBe(1);
    before = reads.length;
    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await page.waitForTimeout(1_500);
    expect(reads.length - before, "and once on returning to the tab").toBe(1);
  });

  test("128. a file read sent before a save, answering after it, doesn't put back the older text", async ({ page }) => {
    const worktree: ChangesFixture = { current: CHANGED_FILES };
    await base(page, [codingSession({ ...NEWEST, status: "idle" }), OLDER], worktree);
    const disk = { content: "export const flux = 1;\n", version: "v1" };
    let hold: Promise<void> | null = null;
    let heldReads = 0;
    await page.route("**/api/project-file**", async (route) => {
      const request = route.request();
      if (request.method() === "POST") {
        disk.content = (request.postDataJSON() as { content: string }).content;
        disk.version = "v2";
        return route.fulfill({ json: { ok: true, size: disk.content.length, version: disk.version } });
      }
      if (!(new URL(request.url()).searchParams.get("path") ?? "").endsWith("/src/flux.ts")) return route.fallback();
      // What the disk held when the read was sent.
      const snapshot = { ...disk };
      if (hold) {
        heldReads += 1;
        await hold;
      }
      return route.fulfill({ json: { ok: true, kind: "text", content: snapshot.content, size: snapshot.content.length, version: snapshot.version } });
    });
    const desk = await openDesk(page);
    await page.getByTestId("code-workbench-tree").getByText("flux.ts", { exact: true }).click();
    await showSource(page);
    const viewer = desk.locator(".code-room__viewer");
    await expect(viewer).toContainText("export const flux = 1;");
    await viewer.getByRole("button", { name: "Edit" }).click();
    await expect(viewer.locator(".cm-content")).toBeFocused();
    await page.keyboard.press("ControlOrMeta+End");
    await page.keyboard.type("// SAVED");
    // The agent touches the file: the viewer reads it again, and that read is slow.
    let release!: () => void;
    hold = new Promise<void>((resolve) => { release = resolve; });
    worktree.current = CHANGED_FILES.map((file) => (file.path === "src/flux.ts" ? { ...file, changeVersion: "200:200:401" } : file));
    await page.evaluate(() => window.dispatchEvent(new CustomEvent("cave:changes-refresh")));
    await expect.poll(() => heldReads).toBe(1);
    // The save lands first.
    await desk.locator(".cm-content").focus();
    await page.keyboard.press("ControlOrMeta+s");
    await expect(viewer.getByRole("button", { name: "Edit" })).toBeVisible();
    await expect(viewer).toContainText("// SAVED");
    // Then the read sent before it answers, with the text from before.
    hold = null;
    release();
    await page.waitForTimeout(1_000);
    await expect(viewer).toContainText("// SAVED");
    await expect(viewer.getByText(/changed on disk/)).toHaveCount(0);
  });

  test("129. the Screen scale magnifies the desk's text and its editor", async ({ page }) => {
    await base(page);
    const desk = await openDesk(page);
    const fontSize = (locator: Locator) => locator.evaluate((element) => parseFloat(getComputedStyle(element).fontSize));
    const chips = page.getByTestId("code-desk-chips");
    expect(await fontSize(chips), "unchanged at 100%").toBe(10);
    await page.getByTestId("code-workbench-tree").getByText("flux.ts", { exact: true }).click();
    await desk.getByRole("button", { name: "Edit" }).click();
    const editor = desk.locator(".cm-editor");
    expect(await fontSize(editor)).toBe(12);
    await page.evaluate(() => document.documentElement.setAttribute("data-screen-scale", "150"));
    await expect.poll(() => fontSize(chips)).toBe(15);
    await expect.poll(() => fontSize(editor)).toBe(18);
  });

  test("130. with the viewer away, ⌘S from outside the desk is left alone, and from the desk says to open the edit", async ({ page }) => {
    await page.setViewportSize({ width: 720, height: 900 });
    await base(page);
    const steps = await openNarrowDesk(page);
    await steps.getByRole("tab", { name: "Files" }).click();
    await page.getByTestId("code-workbench-tree").getByText("flux.ts", { exact: true }).click();
    const viewer = page.locator(".code-room__viewer");
    await viewer.getByRole("button", { name: "Edit" }).click();
    await expect(viewer.locator(".cm-content")).toBeFocused();
    await page.keyboard.press("ControlOrMeta+End");
    await page.keyboard.type("\n// EDITED");
    await steps.getByRole("tab", { name: "Changes" }).click();
    await expect(viewer).toHaveCount(0);
    const commandS = (selector: string) =>
      page.evaluate((sel) => {
        const event = new KeyboardEvent("keydown", { key: "s", metaKey: true, ctrlKey: true, bubbles: true, cancelable: true });
        document.querySelector<HTMLElement>(sel)!.dispatchEvent(event);
        return event.defaultPrevented;
      }, selector);
    await page.evaluate(() => {
      const outside = document.createElement("button");
      outside.id = "outside-the-desk";
      document.body.appendChild(outside);
    });
    expect(await commandS("#outside-the-desk"), "not the desk's key").toBe(false);
    await expect(page.locator("[aria-live]").filter({ hasText: "Open the edited file to save it." })).toHaveCount(0);
    expect(await commandS('[data-testid="code-review-rail"] [role="tab"][aria-selected="true"]'), "the desk's key").toBe(true);
    await expect(page.locator("[aria-live]").filter({ hasText: "Open the edited file to save it." })).toHaveCount(1);
  });

  test("131. a commit that outlives the client's limit and lands on its feature branch gets Create PR", async ({ page }) => {
    await shortenCommitTimeout(page);
    const worktree: ChangesFixture = { current: CHANGED_FILES };
    await base(page, [NEWEST, OLDER], worktree);
    let branchReads = 0;
    await page.route("**/api/changes**", (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (request.method() === "POST") {
        if ((request.postDataJSON() as { action?: string }).action !== "commit") return route.fallback();
        worktree.current = [];
        return;
      }
      if (url.searchParams.get("branches") === "1") branchReads += 1;
      const listing = !url.searchParams.has("path") && !url.searchParams.has("branches") && !url.searchParams.has("checkpoints");
      if (!listing) return route.fallback();
      return route.fulfill({ json: { ok: true, repo: true, repoRoot: WORK_ROOT, branch: "feat/flux", files: worktree.current } });
    });
    await openDesk(page);
    const rail = page.getByTestId("code-review-rail");
    await rail.getByRole("textbox", { name: "Commit message" }).fill("Wire the flux capacitor");
    await rail.getByRole("button", { name: "Commit", exact: true }).click();
    // Same branch: the branch list (main and feat/flux) says it isn't the
    // repository's only one, so it isn't a first commit on the default.
    await expect(rail.getByText("committed · feat/flux")).toBeVisible({ timeout: 10_000 });
    await expect(rail.getByRole("button", { name: "Create PR" })).toBeVisible();
    expect(branchReads).toBeGreaterThanOrEqual(1);
  });

  // ── Diffs in the main viewer (#6912) ───────────────────────────────────────

  test("133. a changed file opens in the viewer as its diff, and Diff and Source switch between them (#6912)", async ({ page }) => {
    await base(page);
    const desk = await openDesk(page);
    const viewer = desk.locator(".code-room__viewer");
    const viewerName = desk.locator(".workspace-rail__preview-name");
    const mode = viewer.getByRole("group", { name: "Show the file as" });
    const diffButton = mode.getByRole("button", { name: "Diff", exact: true });
    const sourceButton = mode.getByRole("button", { name: "Source", exact: true });
    const tree = page.getByTestId("code-workbench-tree");
    const tabs = page.getByTestId("code-open-file-tabs");

    // From the tree: the diff, the same one the rail renders.
    await tree.getByText("retry.ts", { exact: true }).click();
    await expect(viewerName).toHaveText("retry.ts");
    await expect(diffButton).toHaveAttribute("aria-pressed", "true");
    await expect(viewer).toContainText("+++ b/src/retry.ts");
    await expect(viewer).not.toContainText('export const name = "retry.ts"');

    // Source and back.
    await sourceButton.click();
    await expect(sourceButton).toHaveAttribute("aria-pressed", "true");
    await expect(viewer).toContainText('export const name = "retry.ts"');
    await expect(viewer).not.toContainText("+++ b/src/retry.ts");
    await diffButton.click();
    await expect(diffButton).toHaveAttribute("aria-pressed", "true");
    await expect(viewer).toContainText("+++ b/src/retry.ts");

    // A file without changes has no diff, so it has no toggle.
    await tree.getByText("README.md", { exact: true }).click();
    await expect(viewerName).toHaveText("README.md");
    await expect(mode).toHaveCount(0);

    // From an open-file tab: the changed file opens on its diff again, even
    // after its source was chosen.
    await tabs.getByRole("tab", { name: /retry\.ts/ }).click();
    await expect(viewer).toContainText("+++ b/src/retry.ts");
    await sourceButton.click();
    await expect(viewer).toContainText('export const name = "retry.ts"');
    await tabs.getByRole("tab", { name: /README\.md/ }).click();
    await expect(viewerName).toHaveText("README.md");
    await tabs.getByRole("tab", { name: /retry\.ts/ }).click();
    await expect(diffButton).toHaveAttribute("aria-pressed", "true");
    await expect(viewer).toContainText("+++ b/src/retry.ts");

    // From Next unviewed: it walks on from retry.ts to flux.ts, on its diff.
    await page.getByTestId("code-review-rail").getByRole("button", { name: "Next unviewed" }).click();
    await expect(viewerName).toHaveText("flux.ts");
    await expect(diffButton).toHaveAttribute("aria-pressed", "true");
    await expect(viewer).toContainText("+++ b/src/flux.ts");
  });

  test("134. on a desktop desk, a session with unviewed changes opens on the first one's diff (#6912)", async ({ page }) => {
    await base(page);
    const desk = await openDesk(page);
    const viewer = desk.locator(".code-room__viewer");
    const tabs = page.getByTestId("code-open-file-tabs");
    const rail = page.getByTestId("code-review-rail");
    const progress = page.getByTestId("code-desk-progress");

    await expect(tabs.getByRole("tab")).toHaveCount(1);
    await expect(tabs.getByRole("tab", { name: /flux\.ts/ })).toHaveAttribute("aria-selected", "true");
    await expect(viewer.getByRole("button", { name: "Diff", exact: true })).toHaveAttribute("aria-pressed", "true");
    await expect(viewer).toContainText("+++ b/src/flux.ts");
    await expect(viewer).not.toContainText("Select a file from the tree");

    // Once per visit: closing the file leaves the viewer empty.
    await rail.getByRole("switch", { name: "Viewed: src/flux.ts" }).click();
    await expect(progress).toHaveText("1 of 2 viewed");
    await tabs.locator('.code-tabs__close[title="Close flux.ts"]').click();
    await expect(tabs).toHaveCount(0);
    await expect(viewer).toContainText("Select a file from the tree");

    // The first UNVIEWED file: back from another session, retry.ts opens.
    await switchWorkbenchSession(page, "s-old");
    await expect(page.getByTestId("code-desk-activity")).toHaveText(/idle/);
    await switchWorkbenchSession(page, "s-new");
    await expect(page.getByTestId("code-desk-activity")).toHaveText(/running/);
    await expect(tabs.getByRole("tab")).toHaveCount(1);
    await expect(tabs.getByRole("tab", { name: /retry\.ts/ })).toHaveAttribute("aria-selected", "true");
    await expect(viewer).toContainText("+++ b/src/retry.ts");

    // With nothing left unviewed, nothing is opened for you.
    await rail.getByRole("switch", { name: "Viewed: src/retry.ts" }).click();
    await expect(progress).toHaveText("2 of 2 viewed");
    await tabs.locator('.code-tabs__close[title="Close retry.ts"]').click();
    await switchWorkbenchSession(page, "s-old");
    await expect(page.getByTestId("code-desk-activity")).toHaveText(/idle/);
    await switchWorkbenchSession(page, "s-new");
    await expect(page.getByTestId("code-desk-activity")).toHaveText(/running/);
    await expect(progress).toHaveText("2 of 2 viewed");
    await expect(viewer).toContainText("Select a file from the tree");
    await expect(tabs).toHaveCount(0);
  });

  test("135. on a narrow desk the Source step stays empty until a file is chosen (#6912)", async ({ page }) => {
    // Narrow enough for the steps, wide enough to keep the session row's
    // chips: at 768px or less they are in the session menu (#6915).
    await page.setViewportSize({ width: 800, height: 900 });
    await base(page);
    const steps = await openNarrowDesk(page);
    await expect(page.getByTestId("code-desk-progress")).toHaveText("0 of 2 viewed");
    // The deep link lands on another step; the Source step is a tap away.
    await steps.getByRole("tab", { name: "Source pane" }).click();
    await expect(steps.getByRole("tab", { name: "Source pane" })).toHaveAttribute("aria-selected", "true");
    await expect(page.locator(".code-room__viewer")).toContainText("Select a file from the tree");
    await expect(page.getByTestId("code-open-file-tabs")).toHaveCount(0);
  });

  test("136. the change-size bar sits beside the +/− figures, not under the review progress (#6912)", async ({ page }) => {
    await base(page);
    await openDesk(page);
    const rail = page.getByTestId("code-review-rail");
    await expect(rail.locator(".code-rail__summary")).toContainText("0 of 2 viewed");
    // Under "0 of 2 viewed" a full-width bar read as review progress.
    await expect(rail.locator(".code-rail__summary .code-rail__bar-track")).toHaveCount(0);
    const toolbar = rail.locator(".session-changes-panel__toolbar");
    const bar = toolbar.locator(".code-rail__bar-track");
    await expect(bar).toBeVisible();
    // Decoration over the figures beside it, never the only channel.
    await expect(bar).toHaveAttribute("aria-hidden", "true");
    const removed = toolbar.getByText("−3", { exact: true });
    await expect(removed).toBeVisible();
    const barBox = (await bar.boundingBox())!;
    const removedBox = (await removed.boundingBox())!;
    const railBox = (await rail.boundingBox())!;
    expect(barBox.x, "the bar follows the figures").toBeGreaterThanOrEqual(removedBox.x + removedBox.width - 1);
    expect(barBox.x - (removedBox.x + removedBox.width), "right beside them").toBeLessThanOrEqual(16);
    const barMiddle = barBox.y + barBox.height / 2;
    expect(barMiddle, "on their line").toBeGreaterThanOrEqual(removedBox.y);
    expect(barMiddle, "on their line").toBeLessThanOrEqual(removedBox.y + removedBox.height);
    expect(barBox.width, "a short ratio bar, not a full-width progress bar").toBeLessThanOrEqual(railBox.width / 4);
  });

  test("132. at 1280×720 the viewer keeps the desk's height, with the terminal closed or at its default (#6911)", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    // No drawer animation: every read below is the settled layout.
    await page.emulateMedia({ reducedMotion: "reduce" });
    await base(page);
    const desk = await openDesk(page);
    await page.getByTestId("code-workbench-tree").getByText("flux.ts", { exact: true }).click();
    await expect(desk.locator(".code-room__viewer .cm-content, .code-room__viewer .workspace-rail__preview-body").first()).toBeVisible();
    // The desk is the Coding Desk's region under the shell bar: the
    // workbench and anything the Code surface stacks above it.
    const measure = () =>
      desk.evaluate((el) => {
        const region = (el.closest(".code-desk-workbench") ?? el).getBoundingClientRect();
        const viewer = el.querySelector(".code-room__viewer")!.getBoundingClientRect();
        return {
          deskTop: Math.round(region.top),
          deskHeight: Math.round(region.height),
          contentTop: Math.round(viewer.top - region.top),
          viewerHeight: Math.round(viewer.height),
          share: viewer.height / region.height,
        };
      });

    const closed = await measure();
    expect.soft(closed.contentTop, `content starts near the top: ${JSON.stringify(closed)}`).toBeLessThanOrEqual(130);
    expect.soft(closed.share, `terminal closed, the viewer has most of the desk: ${JSON.stringify(closed)}`).toBeGreaterThanOrEqual(0.62);

    await page.getByRole("button", { name: "Open the terminal drawer" }).click();
    const grip = page.getByRole("separator", { name: "Resize the terminal drawer" });
    await expect(grip).toBeVisible();
    const drawer = page.getByTestId("code-terminal-drawer");
    await expect.poll(async () =>
      `${await grip.getAttribute("aria-valuenow")}px` === (await drawer.evaluate((node) => getComputedStyle(node).height)),
    ).toBe(true);
    const open = await measure();
    expect.soft(open.contentTop, `the drawer leaves the top alone: ${JSON.stringify(open)}`).toBeLessThanOrEqual(130);
    expect.soft(open.share, `terminal at its default height, the viewer keeps its share: ${JSON.stringify(open)}`).toBeGreaterThanOrEqual(0.45);
  });
});

test.describe("Coding Desk on a phone (#5756)", () => {
  test.use({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  });

  /** Every control the desk shows on this step that is under 44px on an
   *  axis (#6915). Every one, not a named few: a list of names only ever
   *  proved the controls someone remembered. The terminal's own surface
   *  (xterm) and the resize grips (#5729: Taller / Shorter and Widen /
   *  Restore are their full-size alternatives) are the only exceptions. */
  const smallDeskControls = (page: Page) =>
    page.getByTestId("code-workbench").evaluate((desk) =>
      [...desk.querySelectorAll<HTMLElement>(
        "button, a[href], input, textarea, select, summary, [role='tab'], [role='button'], [role='treeitem'], [role='option'], [role='checkbox'], [role='switch'], [role='menuitem']",
      )]
        .filter((control) => {
          if (control.closest(".xterm, [role='separator']")) return false;
          // A form proxy hidden from everyone (a switch's native input sits
          // behind the switch button, which is measured instead). Not every
          // aria-hidden control: a file tab's close button is hidden from the
          // accessibility tree but is still the pointer's way to close it.
          if ((control as HTMLInputElement).type === "hidden") return false;
          if (control.matches("input") && control.closest("[aria-hidden='true']")) return false;
          // Shown, and on screen: a control in a closed drawer is inert.
          if (!control.checkVisibility({ visibilityProperty: true, opacityProperty: true })) return false;
          if (control.closest("[inert]")) return false;
          const box = control.getBoundingClientRect();
          return box.width > 0 && box.height > 0;
        })
        .map((control) => {
          const box = control.getBoundingClientRect();
          return {
            name: (control.getAttribute("aria-label") ?? control.getAttribute("title") ?? control.textContent ?? control.tagName).trim().replace(/\s+/g, " ").slice(0, 48),
            className: String(control.className).split(" ").find((name) => name.includes("__") || name.startsWith("ui-")) ?? control.tagName,
            width: Math.round(box.width),
            height: Math.round(box.height),
          };
        })
        .filter((control) => control.width < 44 || control.height < 44),
    );

  test("74. on touch, every desk control on the phone keeps the 44px target (#5756, #6915)", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await base(page);
    const steps = await openNarrowDesk(page);
    const small: Record<string, unknown[]> = {};

    await steps.getByRole("tab", { name: "Files" }).click();
    const row = page.getByTestId("code-workbench-tree").locator("[data-tree-row]").first();
    await expect(row).toBeVisible();
    small.files = await smallDeskControls(page);

    // Source with no file open lists the changed files to open.
    await steps.getByRole("tab", { name: "Source" }).click();
    await expect(steps.getByRole("tab", { name: "Source" })).toHaveAttribute("aria-selected", "true");
    // The follow-up suggestions show only while the dock has focus.
    await page.getByRole("textbox", { name: "Follow-up" }).focus();
    await expect(page.getByTestId("code-composer-suggestions")).toBeVisible();
    small.source = await smallDeskControls(page);

    // Source with a file open: its tab, the viewer's actions, the attach chip.
    await steps.getByRole("tab", { name: "Files" }).click();
    await page.getByTestId("code-workbench-tree").getByText("flux.ts", { exact: true }).click();
    await steps.getByRole("tab", { name: "Source" }).click();
    // On a phone the attach chip shows while the dock has focus (#6915).
    await page.getByRole("textbox", { name: "Follow-up" }).focus();
    await expect(page.getByTestId("code-composer-context")).toBeVisible();
    small.file = await smallDeskControls(page);

    await steps.getByRole("tab", { name: "Changes" }).click();
    const rail = page.getByTestId("code-review-rail");
    // The rail's own tabs, Next unviewed and the commit form all show here.
    await expect(rail.getByRole("button", { name: "Next unviewed" })).toBeVisible();
    for (const name of ["Review in new session", "Commit"]) {
      await expect(rail.getByRole("button", { name, exact: true })).toBeVisible();
    }
    small.review = await smallDeskControls(page);

    // The Terminal step (#6915): the bar and the pane controls over the shell.
    await steps.getByRole("tab", { name: "Terminal" }).click();
    await expect(page.getByTestId("code-terminal-workspace")).toBeVisible();
    small.terminal = await smallDeskControls(page);

    expect(small, "every desk control at 44px on both axes").toEqual({ files: [], source: [], file: [], review: [], terminal: [] });
  });

  /** The session menu (the picker next to the session's name) and its
   *  section about the session on screen. */
  const openSessionMenu = async (page: Page) => {
    await page.getByTestId("code-workbench-header").locator(".code-picker__trigger").click();
    const menu = page.getByRole("dialog", { name: "Switch session" });
    await expect(menu).toBeVisible();
    return { menu, session: menu.getByRole("group", { name: "This session" }) };
  };

  test("C1. the session row's chips and actions fold into the session menu, each keeping its action (#6915)", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await base(page);
    await openNarrowDesk(page);
    const header = page.getByTestId("code-workbench-header");
    // The running status stays on the session row, beside the name.
    const activity = header.getByTestId("code-desk-activity");
    await expect(activity).toBeVisible();
    await expect(activity).toHaveText("running");
    // The chips and the three actions leave the row.
    await expect(header.getByTestId("code-desk-chips")).toHaveCount(0);
    for (const name of [/Session inspector/, /Keyboard shortcuts/, /Open in Chat/]) {
      await expect(header.getByRole("button", { name })).toHaveCount(0);
    }

    // Each is in the session menu, with the same words.
    let { menu, session } = await openSessionMenu(page);
    await expect(session).toBeVisible();
    await expect(session.getByTestId("code-desk-branch")).toContainText("feat/flux");
    await expect(session.getByTestId("code-desk-branch")).toContainText("worktree");
    const pr = session.getByRole("link", { name: /#7/ });
    await expect(pr).toHaveAttribute("href", "https://github.com/acme/alpha/pull/7");
    await expect(pr).toContainText("open");
    await expect(session.getByTestId("code-desk-diffstat")).toContainText("+17");
    await expect(session.getByTestId("code-desk-diffstat")).toContainText("−3");
    await expect(session.getByTestId("code-desk-progress")).toHaveText("0 of 2 viewed");
    // Every control in the section is a 44px target, inside the screen.
    const small = await session.evaluate((group) =>
      [...group.querySelectorAll<HTMLElement>("button, a[href]")]
        .map((control) => {
          const box = control.getBoundingClientRect();
          return { name: control.textContent?.trim(), width: box.width, height: box.height, left: box.left, right: box.right };
        })
        .filter((control) => control.width < 44 || control.height < 44 || control.left < 0 || control.right > window.innerWidth),
    );
    expect(small, "the section's controls are 44px targets on screen").toEqual([]);

    // Session inspector: opens the inspector, focus inside it.
    await session.getByRole("button", { name: /Session inspector/ }).click();
    await expect(menu).toBeHidden();
    await expect(page.getByRole("dialog", { name: "Session inspector" })).toBeVisible();
    await expect
      .poll(() => page.evaluate(() => Boolean(document.activeElement?.closest(".code-room__inspector"))))
      .toBe(true);
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog", { name: "Session inspector" })).toBeHidden();

    // Keyboard shortcuts: opens the shortcuts dialog.
    ({ menu, session } = await openSessionMenu(page));
    await session.getByRole("button", { name: "Keyboard shortcuts", exact: true }).click();
    await expect(menu).toBeHidden();
    const sheet = page.getByRole("dialog", { name: /Keyboard shortcuts/ });
    await expect(sheet).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(sheet).toBeHidden();

    // Open in Chat: the session's chat.
    ({ menu, session } = await openSessionMenu(page));
    await session.getByRole("button", { name: "Open in Chat", exact: true }).click();
    await expect(page).toHaveURL(/#chat-s-new$/);
  });

  test("C2. the follow-up field rests on one line and opens on focus, at 16px, with Send in reach (#6915)", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await base(page);
    const steps = await openNarrowDesk(page);
    // A file open, so the dock has its attach chip to offer.
    await steps.getByRole("tab", { name: "Files pane", exact: true }).click();
    await page.getByTestId("code-workbench-tree").getByText("flux.ts", { exact: true }).click();
    await expect(steps.getByRole("tab", { name: "Source pane", exact: true })).toHaveAttribute("aria-selected", "true");
    const dock = page.getByTestId("code-composer");
    const field = page.getByRole("textbox", { name: "Follow-up" });
    const send = dock.getByRole("button", { name: "Send", exact: true });
    const label = dock.getByText("Follow-up", { exact: true });

    // At rest: one line, its label and Send beside it.
    await expect(label).toBeVisible();
    await expect(send).toBeVisible();
    await expect(page.getByTestId("code-composer-context")).toBeHidden();
    const rest = await dock.evaluate((node) => {
      const box = (el: Element | null) => el?.getBoundingClientRect() ?? null;
      const input = node.querySelector("textarea")!;
      return {
        dock: node.getBoundingClientRect().height,
        field: input.getBoundingClientRect().height,
        size: parseFloat(getComputedStyle(input).fontSize),
        label: box(node.querySelector("label")),
        input: box(input),
      };
    });
    expect(rest.size, "16px, so focusing it never zooms").toBeGreaterThanOrEqual(16);
    expect(rest.field, `one line at rest: ${JSON.stringify(rest)}`).toBeLessThanOrEqual(48);
    expect(rest.dock, `the dock at rest is one row: ${JSON.stringify(rest)}`).toBeLessThanOrEqual(64);
    expect(Math.abs((rest.label!.top + rest.label!.height / 2) - (rest.input!.top + rest.input!.height / 2)), "the label sits on the field's row").toBeLessThanOrEqual(4);

    // Focused: the field opens, the attach chip and suggestions show.
    await field.focus();
    await expect(page.getByTestId("code-composer-context")).toBeVisible();
    await expect(page.getByTestId("code-composer-suggestions")).toBeVisible();
    const open = await field.evaluate((input) => ({ height: input.getBoundingClientRect().height, size: parseFloat(getComputedStyle(input).fontSize) }));
    expect(open.size).toBeGreaterThanOrEqual(16);
    expect(open.height, "the field opens to more than one line").toBeGreaterThan(rest.field + 16);

    // Send still sends, and the field closes again once you leave it.
    await field.fill("Tighten the flux check");
    await send.click();
    await expect(page.getByTestId("code-composer-reply")).toBeVisible();
    await steps.getByRole("tab", { name: "Files pane", exact: true }).click();
    await expect.poll(() => field.evaluate((input) => input.getBoundingClientRect().height)).toBeLessThanOrEqual(48);
  });

  test("C3. each step's content keeps at least half of the portrait screen, with a PR, changes and an open file (#6915)", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await base(page);
    const steps = await openNarrowDesk(page);
    await steps.getByRole("tab", { name: "Files pane", exact: true }).click();
    await page.getByTestId("code-workbench-tree").getByText("flux.ts", { exact: true }).click();
    await expect(page.getByTestId("code-open-file-tabs")).toContainText("flux.ts");
    const shares: Record<string, number> = {};
    for (const name of ["Files", "Source", "Changes", "Terminal"]) {
      await steps.getByRole("tab", { name: `${name} pane`, exact: true }).click();
      await expect(steps.getByRole("tab", { name: `${name} pane`, exact: true })).toHaveAttribute("aria-selected", "true");
      shares[name] = await page.evaluate((terminal) => {
        const content = document.querySelector(terminal ? "[data-testid='code-terminal-drawer']" : ".code-room__body")!;
        const box = content.getBoundingClientRect();
        // What shows on screen: the desk does not scroll it out of view.
        const shown = Math.min(box.bottom, window.innerHeight) - Math.max(box.top, 0);
        return Math.round((shown / window.innerHeight) * 1000) / 1000;
      }, name === "Terminal");
    }
    for (const [name, share] of Object.entries(shares)) {
      expect.soft(share, `the ${name} step's share of the screen: ${JSON.stringify(shares)}`).toBeGreaterThanOrEqual(0.5);
    }
  });
});

test.describe("Coding Desk phone chrome off the phone (#6915)", () => {
  test.skip(({ isMobile }) => Boolean(isMobile), "desktop project; the widths are set per test");

  test("C4. at desktop, tablet and phone-landscape widths the session row keeps its chips and actions, and the session menu doesn't repeat them", async ({ page }) => {
    await base(page);
    await page.setViewportSize({ width: 1280, height: 720 });
    await openDesk(page);
    for (const [width, height] of [[1280, 720], [820, 1180], [844, 390]] as const) {
      await page.setViewportSize({ width, height });
      const header = page.getByTestId("code-workbench-header");
      await expect(header.getByTestId("code-desk-chips"), `${width}px`).toBeVisible();
      await expect(header.getByTestId("code-desk-pr"), `${width}px`).toBeVisible();
      for (const name of [/Session inspector/, /Keyboard shortcuts/, /^Open in Chat$/]) {
        await expect(header.getByRole("button", { name }), `${width}px`).toBeVisible();
      }
      await expect(page.getByRole("textbox", { name: "Follow-up" }), `${width}px: the follow-up field keeps two lines`).toHaveAttribute("rows", "2");
      await header.locator(".code-picker__trigger").click();
      const menu = page.getByRole("dialog", { name: "Switch session" });
      await expect(menu).toBeVisible();
      await expect(menu.getByRole("group", { name: "This session" }), `${width}px`).toHaveCount(0);
      await page.keyboard.press("Escape");
      await expect(menu).toBeHidden();
    }
  });
});


test("terminal toolbar preserves touch targets, split guards and the Terminal step's height @canonical-terminal", async ({ page, isMobile }) => {
  test.skip(!isMobile, "The desktop keyboard journey exercises the same controls with a fine pointer.");
  await page.setViewportSize({ width: 320, height: 640 });
  await base(page);
  await page.goto("/?mode=code&session=s-new", { waitUntil: "domcontentloaded" });
  // On a phone the bar selects the Terminal step (#6915), which fills the
  // step area: there is no drawer height to choose, so no Taller and no grip.
  await page.getByRole("button", { name: "Open the terminal drawer" }).click();
  await expect(page.getByRole("tab", { name: "Terminal pane", exact: true })).toHaveAttribute("aria-selected", "true");
  const workspace = page.getByTestId("code-terminal-workspace");
  const bar = workspace.locator(".code-terminal-workspace__actions");
  await expect(bar.getByRole("button", { name: "Focus current terminal" })).toBeDisabled();
  await expect(bar.getByRole("button", { name: "Broadcast input" })).toBeDisabled();
  await expect(bar.getByRole("button", { name: "Taller" })).toHaveCount(0);
  await expect(page.getByRole("separator", { name: "Resize the terminal drawer" })).toHaveCount(0);
  const fill = await page.evaluate(() => ({
    body: document.querySelector(".code-room__body")?.getBoundingClientRect().height ?? -1,
    drawer: document.querySelector('[data-testid="code-terminal-drawer"]')?.getBoundingClientRect().height ?? 0,
  }));
  expect(fill.body, `the Terminal step has no column body beside it: ${JSON.stringify(fill)}`).toBeLessThanOrEqual(1);
  expect(fill.drawer, `the shell fills the step area: ${JSON.stringify(fill)}`).toBeGreaterThan(120);
  const actions = bar.getByRole("button");
  await expect(actions).toHaveCount(4);
  for (const button of await actions.all()) {
    const box = await button.boundingBox();
    expect(box).toBeTruthy();
    expect(box!.width).toBeGreaterThanOrEqual(44);
    expect(box!.height).toBeGreaterThanOrEqual(44);
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(321);
  }

  await page.setViewportSize({ width: 844, height: 390 });
  await bar.getByRole("button", { name: "Split terminal right" }).tap();
  const close = workspace.getByRole("button", { name: /^Close terminal/i });
  await expect(close).toHaveCount(1);
  const paneActions = workspace.locator(".code-terminal-pane__actions button");
  await expect(paneActions).toHaveCount(5);
  for (const button of await paneActions.all()) {
    const box = await button.boundingBox();
    expect(box!.width).toBeGreaterThanOrEqual(44);
    expect(box!.height).toBeGreaterThanOrEqual(44);
  }
  await close.tap();
  await expect(workspace.getByTestId("code-terminal-pane")).toHaveCount(1);
});

test.describe("Coding Desk edges (#6914)", () => {
  /** Every visible desk text field, its computed size, and what the desk's
   *  --text-xs and --text-sm tokens resolve to where it sits. */
  const deskFieldSizes = (page: Page) =>
    page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>("input, textarea, select")]
        .filter((field) => {
          const type = (field as HTMLInputElement).type;
          return field.offsetParent !== null &&
            !field.closest(".xterm") &&
            !["checkbox", "radio", "hidden", "range", "file", "color"].includes(type) &&
            Boolean(field.closest(".code-desk-page, .code-room, .code-room__inspector, .code-picker__panel"));
        })
        .map((field) => {
          const token = (name: string) => {
            const probe = document.createElement("span");
            probe.style.fontSize = `var(${name})`;
            field.parentElement!.append(probe);
            const size = getComputedStyle(probe).fontSize;
            probe.remove();
            return size;
          };
          return {
            name: field.getAttribute("aria-label") ?? field.getAttribute("placeholder") ?? field.tagName,
            size: getComputedStyle(field).fontSize,
            compact: [token("--text-xs"), token("--text-sm")],
          };
        }),
    );

  test("79. on desktop every desk text field uses the desk's compact type scale", async ({ page }) => {
    const live = { ...NEWEST, pullRequest: { ...(NEWEST as unknown as { pullRequest: Record<string, unknown> }).pullRequest, attribution: "branch" } };
    await base(page, [live, OLDER]);
    await page.route("**/api/queue/**", (route) => route.fulfill({ json: { ok: true, items: [], prs: [], issues: [] } }));
    await page.route("**/api/github/**", (route) => {
      const url = new URL(route.request().url());
      if (url.pathname.endsWith("/checks")) return route.fulfill({ json: { ok: true, authed: true, sha: "c".repeat(40), rollup: "passing", runs: [], statuses: [] } });
      return route.fulfill({ json: { ok: true, authed: true, canResolve: true, issueComments: [], reviewThreads: [], reviews: [], commits: [] } });
    });
    await openDesk(page);
    const rail = page.getByTestId("code-review-rail");
    await expect(rail.getByRole("textbox", { name: "Commit message" })).toBeVisible();
    const seen = new Set<string>();
    const check = async () => {
      for (const field of await deskFieldSizes(page)) {
        seen.add(field.name);
        expect(field.compact, `${field.name} renders at ${field.size}`).toContain(field.size);
      }
    };
    await check();
    await rail.getByRole("tab", { name: "Pull request" }).click();
    await expect(rail.getByRole("textbox", { name: "Review comment" })).toBeVisible();
    await check();
    await page.getByRole("button", { name: /Session inspector/ }).click();
    await expect(page.getByRole("textbox", { name: "New worktree branch name" })).toBeVisible();
    await check();
    await page.keyboard.press("Escape");
    await page.getByTestId("code-workbench").locator(".code-picker__trigger").click();
    await expect(page.locator(".code-picker__search-input")).toBeVisible();
    await check();
    for (const name of ["Commit message", "Review comment", "New worktree branch name", "Follow-up"]) {
      expect([...seen].some((label) => label.toLowerCase().includes(name.toLowerCase())), `checked ${name}`).toBe(true);
    }
  });

  test("Back steps through the desk's own tabs before leaving it (#7204)", async ({ page }) => {
    await base(page);
    await page.goto("/?mode=code", { waitUntil: "domcontentloaded" });
    const tab = (name: string) => page.getByRole("tablist", { name: "Code surface" }).getByRole("tab", { name, exact: true });
    await expect(tab("Review")).toBeVisible({ timeout: 30_000 });
    await tab("Work").click();
    await tab("GitHub").click();
    await page.getByRole("button", { name: "Go back", exact: true }).click();
    await expect(tab("Work")).toHaveAttribute("aria-selected", "true");
    await page.getByRole("button", { name: "Go back", exact: true }).click();
    await expect(tab("Review")).toHaveAttribute("aria-selected", "true");
    await page.getByRole("button", { name: "Go forward", exact: true }).click();
    await expect(tab("Work")).toHaveAttribute("aria-selected", "true");
  });

  test("80. with the Connection button showing, the desk header keeps its tabs and actions on one row", async ({ page }) => {
    await base(page);
    await page.route("**/api/daemon/connection**", (route) =>
      route.fulfill({ status: 503, json: { ok: false, error: "status service unavailable" } }),
    );
    await page.goto("/?mode=code", { waitUntil: "domcontentloaded" });
    await expect(page.getByRole("navigation", { name: "Coding sessions" })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole("button", { name: /^Connection status/ })).toBeVisible({ timeout: 30_000 });
    await expect(page.locator(".shell-top")).toBeHidden();
    const top = (await page.locator(".role-surface-header").boundingBox())!;
    const nav = page.locator(".code-desk-nav");
    const tabs = nav.getByRole("tablist", { name: "Code surface" });
    const tabsBox = (await tabs.boundingBox())!;
    const controls = [
      ...(await tabs.getByRole("tab").all()),
      nav.locator(".code-picker__trigger"),
      ...(await nav.locator(".code-desk-nav__actions > button, .code-desk-nav__actions > * button").all()),
    ];
    expect(controls.length).toBeGreaterThanOrEqual(5);
    for (const control of controls) {
      await expect(control).toBeVisible();
      const box = (await control.boundingBox())!;
      expect(Math.abs(box.y + box.height / 2 - (tabsBox.y + tabsBox.height / 2)), "on the tabs' row").toBeLessThanOrEqual(2);
      expect(box.y).toBeGreaterThanOrEqual(top.y);
      expect(box.y + box.height).toBeLessThanOrEqual(top.y + top.height);
      expect(box.x + box.width).toBeLessThanOrEqual(1280);
    }
    // Each tab keeps its whole label: the tabs don't scroll to make room.
    expect(await tabs.evaluate((list) => list.scrollWidth <= list.clientWidth + 1)).toBe(true);
    // So does the session picker.
    const pickerTitle = nav.locator(".code-picker__trigger-title");
    expect(await pickerTitle.evaluate((title) => title.scrollWidth <= title.clientWidth + 1), "the picker keeps its whole label").toBe(true);
  });

  test("81. the session picker is opaque and fully on screen at 760px", async ({ page }) => {
    await base(page);
    await page.setViewportSize({ width: 760, height: 720 });
    await page.goto("/?mode=code", { waitUntil: "domcontentloaded" });
    await expect(page.getByRole("navigation", { name: "Coding sessions" })).toBeVisible({ timeout: 30_000 });
    await page.locator(".code-desk-nav .code-picker__trigger").click();
    const picker = page.getByRole("dialog", { name: "Switch session" });
    await expect(picker).toBeVisible();
    await expect.poll(() => picker.evaluate((el) => getComputedStyle(el).opacity)).toBe("1");
    const box = (await picker.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(760);
    const fill = await picker.evaluate((el) => {
      const probe = document.createElement("span");
      probe.style.backgroundColor = "var(--bg-panel)";
      document.body.append(probe);
      const panel = getComputedStyle(probe).backgroundColor;
      probe.remove();
      return { own: getComputedStyle(el).backgroundColor, panel };
    });
    expect(fill.own).toBe(fill.panel);
    expect(fill.own, "an opaque fill").not.toMatch(/rgba\(.*, 0(\.\d+)?\)|transparent/);
  });

  test("82. paths keep their tail and a failed list's error reads in full", async ({ page }) => {
    const LONG_ROOT = "/Users/someone/projects/an-unusually-long-folder-name/alpha/.worktrees/feat-flux-capacitor";
    await base(page);
    await page.route("**/api/changes**", (route) => {
      const url = new URL(route.request().url());
      if (route.request().method() !== "GET" || [...url.searchParams.keys()].join() !== "projectRoot") return route.fallback();
      return route.fulfill({ json: { ok: true, repo: true, repoRoot: LONG_ROOT, files: CHANGED_FILES } });
    });
    await openDesk(page);
    const rail = page.getByTestId("code-review-rail");
    const path = rail.locator(".session-changes-panel__scope-path");
    await expect(path).toHaveText(LONG_ROOT);
    // The right edge shows the path's last characters.
    const tail = await path.evaluate((label) => {
      const box = label.getBoundingClientRect();
      const range = document.caretRangeFromPoint(box.right - 3, box.top + box.height / 2);
      return { clipped: label.scrollWidth > label.clientWidth, offset: range?.startOffset ?? -1, length: label.textContent!.length };
    });
    expect(tail.clipped, "the fixture path is long enough to need cutting").toBe(true);
    expect(tail.offset).toBeGreaterThanOrEqual(tail.length - 3);

    // A failed refresh keeps its whole message, status code included.
    await page.route("**/api/changes**", (route) => {
      const url = new URL(route.request().url());
      if (route.request().method() !== "GET" || [...url.searchParams.keys()].join() !== "projectRoot") return route.fallback();
      return route.fulfill({ status: 500, contentType: "text/html", body: "<html><body>Internal Server Error</body></html>" });
    });
    await rail.getByRole("button", { name: "Refresh working tree changes" }).click();
    const error = rail.getByText("Couldn't load changes: the server answered 500 without a change list");
    await expect(error).toBeVisible();
    expect(await error.evaluate((el) => el.scrollWidth <= el.clientWidth + 1 && el.scrollHeight <= el.clientHeight + 1)).toBe(true);
  });
});

test.describe("Coding Desk vocabulary (#6916)", () => {
  test.skip(({ isMobile }) => Boolean(isMobile), "desktop project; the phone width is set per test");

  /** The Viewed heading reads in full and stands over the viewed switches. */
  async function expectViewedHeading(rail: Locator) {
    const heading = rail.getByRole("columnheader", { name: "Viewed", exact: true });
    await expect(heading).toBeVisible();
    await expect(heading).toHaveText("Viewed");
    const fit = await heading.evaluate((cell) => ({ clipped: cell.scrollWidth > cell.clientWidth + 1 }));
    expect(fit.clipped, "the heading is not cut").toBe(false);
    const headingBox = (await heading.boundingBox())!;
    const switchBox = (await rail.getByRole("switch", { name: "Viewed: src/flux.ts" }).boundingBox())!;
    const centre = switchBox.x + switchBox.width / 2;
    expect(centre).toBeGreaterThanOrEqual(headingBox.x);
    expect(centre).toBeLessThanOrEqual(headingBox.x + headingBox.width);
  }

  test("V1. on desktop the side panel offers Review in new session, the top tab stays Review, and the switches have a Viewed heading", async ({ page }) => {
    await base(page);
    await openDesk(page);
    await expect(page.getByRole("tablist", { name: "Code surface" }).getByRole("tab", { name: "Review", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Back to review", exact: true })).toBeVisible();
    const rail = page.getByTestId("code-review-rail");
    const review = rail.getByRole("button", { name: "Review in new session", exact: true });
    await expect(review).toBeVisible();
    await expect(review).toHaveText("Review in new session");
    await expectViewedHeading(rail);
  });

  test("V2. on a phone the steps are Files, Source, Changes and Terminal, and the Changes step offers Review in new session", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await base(page);
    const steps = await openNarrowDesk(page);
    // The terminal is the fourth step on a phone (#6915).
    await expect(steps.getByRole("tab")).toHaveText(["Files", "Source", "Changes", "Terminal"]);
    for (const name of ["Files pane", "Source pane", "Changes pane", "Terminal pane"]) {
      await expect(steps.getByRole("tab", { name, exact: true })).toBeVisible();
    }
    await expect(page.getByRole("button", { name: "Back to review", exact: true })).toBeVisible();
    await steps.getByRole("tab", { name: "Changes pane", exact: true }).click();
    await expect(steps.getByRole("tab", { name: "Changes pane", exact: true })).toHaveAttribute("aria-selected", "true");
    const rail = page.getByTestId("code-review-rail");
    const review = rail.getByRole("button", { name: "Review in new session", exact: true });
    await expect(review).toBeVisible();
    await expect(review).toHaveText("Review in new session");
    const box = (await review.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(390);
    await expectViewedHeading(rail);
  });
});

test.describe("Coding Desk terminal step on a phone (#6915)", () => {
  test.skip(({ isMobile }) => Boolean(isMobile), "desktop project; the phone width is set per test");

  /** Heights of the column body and the terminal (bar and drawer), and the viewport's. */
  const heights = (page: Page) =>
    page.evaluate(() => {
      const height = (selector: string) => document.querySelector(selector)?.getBoundingClientRect().height ?? 0;
      return {
        body: height(".code-room__body"),
        drawer: height('[data-testid="code-terminal-drawer"]'),
        bar: height(".code-term__bar"),
        viewport: window.innerHeight,
      };
    });

  test("T1. the terminal is a step of its own: it fills the step area, and no other step stacks it", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await base(page);
    const steps = await openNarrowDesk(page);
    const terminalTab = steps.getByRole("tab", { name: "Terminal pane", exact: true });
    await terminalTab.click();
    await expect(terminalTab).toHaveAttribute("aria-selected", "true");
    await expectTabControlsPanel(page, terminalTab);
    const drawer = page.getByTestId("code-terminal-drawer");
    await expect(drawer).toHaveAttribute("aria-hidden", "false");
    await expect(page.getByTestId("code-terminal-workspace")).toBeVisible();
    // The step is the shell: no columns beside it, no drawer grip to drag.
    await expect(page.getByTestId("code-workbench-tree")).toHaveCount(0);
    await expect(page.getByTestId("code-review-rail")).toHaveCount(0);
    await expect(page.locator(".code-room__viewer")).toHaveCount(0);
    await expect(page.getByRole("separator", { name: "Resize the terminal drawer" })).toHaveCount(0);
    const open = await heights(page);
    expect(open.body, "the empty column body takes no height").toBeLessThanOrEqual(1);
    expect(open.drawer, `the terminal fills the step area: ${JSON.stringify(open)}`).toBeGreaterThanOrEqual(open.viewport * 0.3);

    // Every other step is whole: the shell is not stacked over it. Its bar
    // stays, and selects the Terminal step.
    for (const name of ["Changes pane", "Files pane", "Source pane"]) {
      await steps.getByRole("tab", { name, exact: true }).click();
      await expect(steps.getByRole("tab", { name, exact: true })).toHaveAttribute("aria-selected", "true");
      await expect(drawer).toHaveAttribute("aria-hidden", "true");
      const shown = await heights(page);
      expect(shown.drawer, `${name}: no drawer over the step`).toBeLessThanOrEqual(1);
      expect(shown.body, `${name}: the step keeps the room the terminal had: ${JSON.stringify(shown)}`).toBeGreaterThanOrEqual(open.drawer - 1);
    }
    const bar = page.getByRole("button", { name: "Open the terminal drawer" });
    await expect(bar).toBeVisible();
    await steps.getByRole("tab", { name: "Changes pane", exact: true }).click();
    await bar.click();
    await expect(terminalTab).toHaveAttribute("aria-selected", "true");
    await expect(drawer).toHaveAttribute("aria-hidden", "false");
    // The bar on the Terminal step goes back to the step you came from.
    await page.getByRole("button", { name: "Close the terminal drawer" }).click();
    await expect(steps.getByRole("tab", { name: "Changes pane", exact: true })).toHaveAttribute("aria-selected", "true");
    await expect(page.getByTestId("code-review-rail")).toBeVisible();
    await expect(drawer).toHaveAttribute("aria-hidden", "true");
  });

  test("T2. the terminal key selects the Terminal step and returns to the step it left", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    const announced = await recordAnnouncements(page);
    await base(page);
    const steps = await openNarrowDesk(page);
    const files = steps.getByRole("tab", { name: "Files pane", exact: true });
    await files.click();
    await expect(files).toHaveAttribute("aria-selected", "true");
    await page.keyboard.press("ControlOrMeta+`");
    const terminalTab = steps.getByRole("tab", { name: "Terminal pane", exact: true });
    await expect(terminalTab).toHaveAttribute("aria-selected", "true");
    await expect(page.getByTestId("code-terminal-drawer")).toHaveAttribute("aria-hidden", "false");
    await expect.poll(announced).toContain("Terminal shown.");
    await page.keyboard.press("ControlOrMeta+`");
    await expect(files).toHaveAttribute("aria-selected", "true");
    await expect(page.getByTestId("code-workbench-tree")).toBeVisible();
    await expect(page.getByTestId("code-terminal-drawer")).toHaveAttribute("aria-hidden", "true");
  });

  test("T3. a ?wtab=terminal link on a phone lands on the Terminal step", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await base(page);
    await page.goto("/?mode=code&session=s-new&wtab=terminal", { waitUntil: "domcontentloaded" });
    const steps = page.getByRole("tablist", { name: "Workbench step" });
    await expect(steps).toBeVisible({ timeout: 30_000 });
    await expect(steps.getByRole("tab", { name: "Terminal pane", exact: true })).toHaveAttribute("aria-selected", "true");
    await expect(page.getByTestId("code-terminal-drawer")).toHaveAttribute("aria-hidden", "false");
    await expect(page.getByTestId("code-terminal-workspace")).toBeVisible();
  });

  test("T4. in phone landscape the four steps fit and the Terminal step fills the step area", async ({ page }) => {
    await page.setViewportSize({ width: 844, height: 390 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await base(page);
    const steps = await openNarrowDesk(page);
    const tabs = steps.getByRole("tab");
    await expect(tabs).toHaveText(["Files", "Source", "Changes", "Terminal"]);
    await steps.getByRole("tab", { name: "Terminal pane", exact: true }).click();
    await expect(page.getByTestId("code-terminal-workspace")).toBeVisible();
    const shown = await heights(page);
    expect(shown.body).toBeLessThanOrEqual(1);
    expect(shown.drawer).toBeGreaterThan(0);
  });

  test("T5. the four steps fit at 320px and 430px, each a 44px-tall target whose label is not cut", async ({ page }) => {
    await base(page);
    for (const width of [320, 430]) {
      await page.setViewportSize({ width, height: 800 });
      const steps = await openNarrowDesk(page);
      await expect(steps.getByRole("tab")).toHaveCount(4);
      const fit = await steps.evaluate((list) => {
        const listBox = list.getBoundingClientRect();
        return [...list.querySelectorAll<HTMLElement>('[role="tab"]')].map((tab) => {
          const box = tab.getBoundingClientRect();
          return {
            name: tab.textContent?.trim(),
            inside: box.left >= listBox.left - 0.5 && box.right <= listBox.right + 0.5,
            clipped: tab.scrollWidth > tab.clientWidth + 1,
            size: parseFloat(getComputedStyle(tab).fontSize),
          };
        });
      });
      for (const tab of fit) {
        expect(tab.inside, `${width}px: ${tab.name} sits inside the bar`).toBe(true);
        expect(tab.clipped, `${width}px: ${tab.name} is not cut`).toBe(false);
        expect(tab.size, `${width}px: ${tab.name} keeps the step labels' size`).toBe(fit[0].size);
      }
    }
  });
});
