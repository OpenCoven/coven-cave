import { expect, test, type Page } from "@playwright/test";

// Code surface mobile drill-in (cave-k0ua, extended cave-k3a9u; flow as of
// #6915): on a narrow Coding Desk the session list IS the landing screen, with
// no auto-pick of the newest session. Choosing a session shows its detail in
// place; "Open workbench" replaces the list with the full-width workbench.
//
// Below split width the workbench shows one thing at a time, chosen by the
// Files / Source / Changes / Terminal step switcher (the terminal became a
// step in #6915: as a drawer over a step it left that step about 60px). The
// terminal's bar stays on every other step and selects the Terminal step.
// Hiding the review rail steps back to Source. "Back to review", the icon button that leads the
// session row (#6911), returns to the list, which stays put.
//
// Lives under tests/mobile/ because Playwright's mobile projects
// (pixel-5 / iphone-13) only match specs there (see playwright.config.ts
// testMatch); guarded mobile-only so the desktop project self-skips (the
// desktop three-pane path is covered in tests/code-surface.spec.ts).
// Daemon-less: onboarding dismissed, APIs mocked, flag ON via webServer env.

const ISO = "2026-06-12T10:00:00.000Z";

const SESSION = {
  id: "s-repo",
  title: "Refactor auth flow",
  project_root: "/repo/alpha",
  status: "running",
  origin: "chat",
  harness: "claude",
  familiarId: "nova",
  model: "openclaw-local",
  runtime: "local",
  exit_code: null,
  archived_at: null,
  created_at: ISO,
  updated_at: ISO,
  familiarWorkspace: false,
  workBranch: "feat/auth-flow",
  git: {
    branch: "feat/auth-flow",
    repositoryUrl: "https://github.com/acme/alpha",
    worktreeRoot: "/repo/alpha",
    repositoryRoot: null,
    isWorktree: false,
  },
};

async function base(page: Page) {
  await page.addInitScript(() => {
    window.localStorage.setItem("cave:active-familiar", "nova");
    window.localStorage.setItem("cave:onboarding:dismissed", "1");
  });
  await page.route("**/api/familiars**", (route) =>
    route.fulfill({ json: { ok: true, familiars: [{ id: "nova", display_name: "Nova", role: "Orchestrator", familiarType: "coding", status: "active", icon: "ph:sparkle-fill" }] } }),
  );
  await page.route("**/api/roles**", (route) => route.fulfill({ json: { ok: true, roles: [] } }));
  await page.route("**/api/sessions/list**", (route) =>
    route.fulfill({ json: { ok: true, sessions: [SESSION] } }),
  );
  await page.route("**/api/changes**", (route) =>
    route.fulfill({ json: { ok: true, repo: true, repoRoot: "/repo/alpha", files: [] } }),
  );
}

test.describe("code surface mobile drill-in", () => {
  test("list first (no auto-pick), inspect a session, enter the workbench, and return to the list", async ({ page, isMobile }) => {
    test.skip(!isMobile, "mobile-only (desktop path in tests/code-surface.spec.ts)");
    await base(page);
    await page.goto("/?mode=code");

    // Landing: the session list owns the screen; nothing was auto-selected,
    // so the workbench (and its Back bar) is absent.
    const rail = page.getByRole("navigation", { name: "Coding sessions" });
    await expect(rail).toBeVisible({ timeout: 30_000 });
    const railRow = rail.getByText("Refactor auth flow");
    await expect(railRow).toBeVisible();
    await expect(page.getByRole("button", { name: "Back to review" })).toHaveCount(0);
    await expect(page.getByRole("tablist", { name: "Workbench step" })).toHaveCount(0);

    // Inspect the session first, then open its files in the workbench.
    await railRow.click();
    await expect(page.getByRole("heading", { name: "Refactor auth flow", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Open workbench", exact: true }).click();
    const header = page.getByTestId("code-workbench-header");
    await expect(header.getByRole("button", { name: /Refactor auth flow/ })).toBeVisible({ timeout: 15_000 });
    await expect(railRow).toBeHidden();

    const steps = page.getByRole("tablist", { name: "Workbench step" });
    await expect(steps).toBeVisible();
    await expect(steps.getByRole("tab", { name: "Files" })).toHaveAttribute("aria-selected", "true");
    await steps.getByRole("tab", { name: "Source" }).click();
    await expect(steps.getByRole("tab", { name: "Source" })).toHaveAttribute("aria-selected", "true");
    // Only one column shows at this width — three would each be ~130px.
    await expect(page.getByTestId("code-workbench-tree")).toHaveCount(0);
    await expect(page.getByTestId("code-review-rail")).toHaveCount(0);

    // The shell is never out of reach: its bar is present on every step, and
    // on a phone it is the fourth step (#6915) rather than a drawer stacked
    // over the one you are reading.
    await expect(steps.getByRole("tab")).toHaveText(["Files", "Source", "Changes", "Terminal"]);
    const drawerBar = page.getByRole("button", { name: /the terminal drawer/ });
    await expect(drawerBar).toBeVisible();
    await drawerBar.click();
    await expect(steps.getByRole("tab", { name: "Terminal" })).toHaveAttribute("aria-selected", "true");
    await expect(page.getByTestId("code-terminal-workspace")).toBeVisible();
    await expect(page.locator(".code-room__viewer")).toHaveCount(0);
    // Its bar there goes back to the step it came from.
    await drawerBar.click();
    await expect(steps.getByRole("tab", { name: "Source" })).toHaveAttribute("aria-selected", "true");
    await expect(page.getByTestId("code-terminal-drawer")).toHaveAttribute("aria-hidden", "true");

    // Files and Review are reached explicitly, and each replaces the source.
    await steps.getByRole("tab", { name: "Files" }).click();
    await expect(page.getByTestId("code-workbench-tree")).toBeVisible();
    await expect(drawerBar).toBeVisible();

    await steps.getByRole("tab", { name: "Changes" }).click();
    const reviewRail = page.getByTestId("code-review-rail");
    await expect(reviewRail).toBeVisible();
    // A rail closed while the room was wide must not survive into this step:
    // it would be a 28px sliver with no control to recover it. The narrow step
    // always renders it open, so the hide control is what shows here.
    await expect(page.getByRole("button", { name: "Show the review rail" })).toHaveCount(0);
    await expect(drawerBar).toBeVisible();

    // Hiding the rail on a narrow room steps back to the source rather than
    // leaving the step empty.
    await page.getByRole("button", { name: "Hide the review rail" }).click();
    await expect(steps.getByRole("tab", { name: "Source" })).toHaveAttribute("aria-selected", "true");

    // Back: the list returns and stays (no auto-pick re-selects the session).
    await page.getByRole("button", { name: "Back to review" }).click();
    await expect(railRow).toBeVisible();
    await expect(steps).toHaveCount(0);
    await page.waitForTimeout(600);
    await expect(steps).toHaveCount(0);
  });

  test("the page header gives the 44px targets their room back: no row of icons alone, and each step's content keeps its share of the screen (#6915)", async ({ page, isMobile }) => {
    test.skip(!isMobile, "mobile-only (the desktop header sits in the shell bar)");
    // The iPhone 13's portrait screen. Before the desk's 44px targets
    // (#6915) a step's content had 32% of it (273px, with a PR and an
    // attached file in the header and dock); the targets alone left 23%,
    // and the terminal as a step 33%. Half of it (decision 16 on #6910)
    // takes the session row's chips and actions in the session menu and a
    // follow-up field that rests on one line.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await base(page);
    // A connected daemon, so the room's status reads "workbench live".
    await page.route("**/api/daemon/status**", (route) =>
      route.fulfill({ json: { running: true, availability: "online", target: { mode: "local" } } }),
    );
    await page.route("**/api/daemon/connection**", (route) =>
      route.fulfill({ json: { running: true, availability: "online", checkedAt: ISO, target: { mode: "local", label: "Local daemon", socket: "/tmp/coven.sock" } } }),
    );
    await page.goto("/?mode=code");
    const rail = page.getByRole("navigation", { name: "Coding sessions" });
    await expect(rail).toBeVisible({ timeout: 30_000 });
    await rail.getByText("Refactor auth flow").click();
    await page.getByRole("button", { name: "Open workbench", exact: true }).click();
    const steps = page.getByRole("tablist", { name: "Workbench step" });
    await expect(steps).toBeVisible({ timeout: 15_000 });
    await expect(page.locator(".role-surface-header-status")).toHaveText("workbench live");

    // The room's settings and focus buttons and its live status share the
    // title's row; a row holding only two icons cost a line of height.
    const rows = await page.locator(".role-surface-host[data-surface-id='code'] .role-surface-header").evaluate((header) => {
      const middle = (selector: string) => {
        const box = header.querySelector(selector)!.getBoundingClientRect();
        return Math.round(box.top + box.height / 2);
      };
      return {
        title: middle(".role-surface-header-title"),
        actions: middle(".code-desk-nav__actions"),
        status: middle(".role-surface-header-status"),
        tabs: middle("[role='tablist']"),
      };
    });
    expect.soft(Math.abs(rows.actions - rows.title), `the buttons share the title's row: ${JSON.stringify(rows)}`).toBeLessThanOrEqual(4);
    expect.soft(Math.abs(rows.status - rows.title), `the live status shares the title's row: ${JSON.stringify(rows)}`).toBeLessThanOrEqual(4);

    // The terminal is a step (#6915): selecting it once must not leave it
    // stacked over the other steps, and it gets the same share they do.
    await steps.getByRole("tab", { name: "Terminal" }).click();
    await expect(page.getByTestId("code-terminal-workspace")).toBeVisible();
    for (const name of ["Files", "Source", "Changes", "Terminal"]) {
      await steps.getByRole("tab", { name }).click();
      await expect(steps.getByRole("tab", { name })).toHaveAttribute("aria-selected", "true");
      const share = await page.evaluate((terminal) => {
        const content = document.querySelector(terminal ? "[data-testid='code-terminal-drawer']" : ".code-room__body")!;
        return content.getBoundingClientRect().height / window.innerHeight;
      }, name === "Terminal");
      expect.soft(share, `the ${name} step's share of the screen`).toBeGreaterThanOrEqual(0.5);
    }
  });

  test("on touch every desk text field stays at 16px or more, so focusing one never zooms (#6914)", async ({ page, isMobile }) => {
    test.skip(!isMobile, "mobile-only (desktop sizes in tests/code-desk.spec.ts)");
    await base(page);
    await page.goto("/?mode=code");
    const rail = page.getByRole("navigation", { name: "Coding sessions" });
    await expect(rail).toBeVisible({ timeout: 30_000 });
    await rail.getByText("Refactor auth flow").click();
    await page.getByRole("button", { name: "Open workbench", exact: true }).click();
    const steps = page.getByRole("tablist", { name: "Workbench step" });
    await expect(steps).toBeVisible({ timeout: 15_000 });
    await steps.getByRole("tab", { name: "Changes" }).click();
    await expect(page.getByTestId("code-review-rail").getByRole("textbox", { name: "Commit message" })).toBeVisible();
    const sizes = await page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>("input, textarea, select")]
        .filter((field) => field.offsetParent !== null && !field.closest(".xterm") &&
          !["checkbox", "radio", "hidden", "range", "file", "color"].includes((field as HTMLInputElement).type) &&
          Boolean(field.closest(".code-desk-page, .code-room, .code-room__inspector, .code-picker__panel")))
        .map((field) => ({ name: field.getAttribute("aria-label") ?? field.getAttribute("placeholder") ?? field.tagName, size: parseFloat(getComputedStyle(field).fontSize) })),
    );
    expect(sizes.map((field) => field.name)).toEqual(expect.arrayContaining(["Commit message"]));
    expect(sizes.length).toBeGreaterThanOrEqual(2);
    for (const field of sizes) expect(field.size, `${field.name}`).toBeGreaterThanOrEqual(16);
  });
});
