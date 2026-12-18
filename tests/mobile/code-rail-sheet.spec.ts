import { expect, test, type Page } from "@playwright/test";
import { measureThemeContrast } from "../fixtures/theme-contrast";

// PR 3 / Task 3: below the mobile breakpoint the code rail (WorkspaceRail) has
// no room for the third-column Panel, so it is presented as a full-height
// right-edge slide-over sheet over the full-screen chat, opened by an explicit
// toggle button in the chat scope-tabs header and dismissed by backdrop tap /
// Escape / the rail's own collapse control.
//
// This spec lives under tests/mobile/ because Playwright's mobile projects
// (pixel-5 / iphone-13) only match specs there (see playwright.config.ts
// testMatch). It is guarded mobile-only so the desktop project — which also
// matches this path — self-skips (the desktop third-column path is covered in
// tests/code-rail.spec.ts). Daemon-less: onboarding dismissed, APIs mocked.

// This journey supplies its own repository and change list through page routes.
test.use({ serviceWorkers: "block" });

const ISO = "2026-06-12T10:00:00.000Z";

const REPO_SESSION = {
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
};

async function base(page: Page) {
  await page.addInitScript(() => {
    window.localStorage.setItem("cave:active-familiar", "nova");
    // This list fixture explicitly browses all projects using the shared scope.
    window.localStorage.setItem("cave:workspace:project-scope:v1", "null");
    window.localStorage.setItem("cave:familiar:nova:last-surface", "chat");
    window.localStorage.setItem("cave:onboarding:dismissed", "1");
    localStorage.setItem("cave:first-use:suppressed", "1");
    window.localStorage.setItem("cave:code-rail:pinned:v1", "false");
  });
  await page.route("**/api/familiars**", (route) =>
    route.fulfill({ json: { ok: true, familiars: [{ id: "nova", display_name: "Nova", role: "Orchestrator", status: "active", icon: "ph:sparkle-fill" }] } }),
  );
  // Dismissed onboarding still probes startup status on every boot. Left
  // unmocked, the real handler's cold compile + probes race the lazy
  // code-rail chunk on the slowest mobile project and the sheet renders
  // empty past the expect window. Mock it like the queue specs do.
  await page.route("**/api/onboarding/status**", (route) =>
    route.fulfill({ json: { ok: true, complete: true, steps: {}, tools: [] } }),
  );
  await page.route("**/api/sessions/list**", (route) =>
    route.fulfill({ json: { ok: true, sessions: [REPO_SESSION] } }),
  );
  await page.route("**/api/chat/conversation/**", (route) =>
    route.fulfill({
      json: {
        ok: true,
        conversation: { turns: [{ id: "t1", role: "assistant", text: "On it.", createdAt: ISO }] },
        context: {},
      },
    }),
  );
  // /api/changes returns two modified files so the rail is available (repo-linked)
  // and the change-count badge shows.
  await page.route(url => url.pathname === "/api/changes", (route) =>
    route.fulfill({
      json: {
        ok: true,
        repo: true,
        repoRoot: "/repo/alpha",
        files: [
          { path: "src/a.ts", status: "modified" },
          { path: "src/b.ts", status: "modified" },
        ],
      },
    }),
  );
  await page.goto("/");
  await page.waitForSelector(".shell-frame", { timeout: 30_000 });
}

// Navigate to the standalone chat surface and open the repo session. On mobile
// the surface switch is driven by the cave:navigate-mode custom event (there's
// no Meta+2). Re-dispatch inside the poll — on a cold mobile load the Workspace
// listener can attach after .shell-frame appears.
async function openRepoChat(page: Page) {
  await page.waitForFunction(
    () => {
      window.dispatchEvent(new CustomEvent("cave:navigate-mode", { detail: { mode: "chat" } }));
      return document.querySelector(".chat-surface") !== null;
    },
    undefined,
    { timeout: 25_000 },
  );
  // The chat surface's main region shows the Sessions list; open the repo
  // session from there (the left sidebar's copy is off-screen on mobile). The
  // session card's accessible name embeds the title.
  const surface = page.locator(".chat-surface");
  await surface
    .getByRole("button", { name: /^Reorder chat Refactor auth flow/ })
    .first()
    .click();
  await page.waitForTimeout(700);
}

test.describe("mobile code-rail slide-over sheet", () => {
  test("toggle opens the sheet; no inline rail; backdrop closes it", async ({ page }, testInfo) => {
    test.skip(testInfo.project.name === "desktop", "mobile-only");
    await base(page);
    await openRepoChat(page);

    // On mobile the third-column rail Panel is NOT rendered (no room). Instead
    // the toggle affordance appears for the repo-linked session. The toggle's
    // accessible name flips Show↔Hide with open state, so match either.
    const toggle = page.getByRole("button", { name: /^(Show|Hide) code rail$/ });
    await expect(toggle).toBeVisible({ timeout: 30_000 });
    await expect(page.locator(".workspace-rail")).toHaveCount(0);
    await expect(toggle).toHaveAttribute("aria-expanded", "false");

    await expect(toggle).toHaveAttribute("data-slot", "button");
    await expect(toggle).toHaveAccessibleDescription("2 changed files");
    const count = toggle.locator('[data-slot="badge"]');
    await expect(count).toHaveText("2");
    const triggerBox = await toggle.boundingBox();
    const badgeBox = await count.boundingBox();
    expect(Math.abs(badgeBox!.x + badgeBox!.width - (triggerBox!.x + triggerBox!.width))).toBeLessThanOrEqual(6);

    // Opening: the toggle reveals the slide-over sheet (role=dialog) hosting the
    // WorkspaceRail, and aria-expanded flips true.
    await toggle.click();
    const sheet = page.getByRole("dialog", { name: "Code rail" });
    await expect(sheet).toBeVisible();
    // WorkspaceRail is code-split; wait for an in-rail control that appears
    // only after the lazy chunk mounts inside the already-open dialog.
    await expect(sheet.getByRole("button", { name: "Collapse code rail" })).toBeVisible({ timeout: 15_000 });
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    // The pin control is meaningless in a transient sheet → hidden.
    await expect(sheet.getByRole("button", { name: /Pin code rail/ })).toHaveCount(0);

    const files = sheet.getByRole("button", { name: "Files", exact: true });
    await expect(files).toHaveAttribute("data-slot", "button");
    const controls = sheet.locator(".workspace-rail__strip button, .workspace-rail__actions button");
    for (const control of await controls.all()) {
      const box = await control.boundingBox();
      // WebKit can measure a 44 CSS pixel target as 43.999996 after a transform.
      expect(Math.round(box!.width * 100) / 100).toBeGreaterThanOrEqual(44);
      expect(Math.round(box!.height * 100) / 100).toBeGreaterThanOrEqual(44);
    }
    await files.click();
    await expect(files).toHaveAttribute("aria-pressed", "true");
    expect(await files.evaluate(button => getComputedStyle(button, "::before").content)).toBe('""');
    const changes = sheet.getByRole("button", { name: "Changes", exact: true });
    await expect(changes).toHaveAttribute("aria-pressed", "false");
    await changes.click();
    await expect(changes).toHaveAttribute("aria-pressed", "true");
    await expect(changes).toHaveAccessibleDescription("2 changed files");
    const expand = sheet.getByRole("button", { name: "Expand code rail fullscreen" });
    await expand.click();
    await sheet.getByRole("button", { name: "Exit code rail fullscreen" }).click();

    await page.mouse.move(0, 0);
    const samples = await measureThemeContrast(changes, { icon: null, badge: '[data-slot="badge"]' });
    await testInfo.attach("rail-contrast", { body: JSON.stringify(samples), contentType: "application/json" });
    // The Tasks opener uses the same selected ink for its visible Code label.
    expect(samples.filter(sample => sample.ratio < 4.5)).toEqual([]);
    await sheet.screenshot({ path: testInfo.outputPath("open-code-rail.png"), animations: "disabled" });

    // Dismiss: tapping the backdrop closes the sheet and restores aria-expanded.
    // The backdrop button spans the full viewport but the sheet panel overlays
    // its right portion, so click the exposed top-left strip (center would land
    // on the panel and be intercepted).
    const backdrop = page.getByRole("button", { name: "Close code rail" });
    await expect(backdrop).toHaveAttribute("data-slot", "dialog-backdrop");
    await backdrop.click({ position: { x: 8, y: 8 } });
    await expect(page.getByRole("dialog", { name: "Code rail" })).toHaveCount(0);
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
  });
});
