import { expect, test, type Page } from "@playwright/test";
import { measureThemeContrast } from "./fixtures/theme-contrast";
import { installCompletedFirstUse } from "./fixtures/first-use";

// GitHub chat cards end-to-end (cave-fpqx.9 / cave-076kh, design
// docs/chat-github-integration.md §8 + "Final Card Components.dc.html" §01):
// a conversation turn carrying a bare-line PR URL renders a hydrated PRCard
// resting on its reply pill; opening the composer, switching to the Merge verb
// and ARMING the field is the only path to a merge, which posts to
// /api/github/merge (mocked) and re-hydrates the card into the merged state.
// An assistant-emitted <coven:github-action> marker renders a proposal card
// that never auto-fires. Daemon-less: every API surface is page.route-mocked.

const ISO = new Date().toISOString();

const FAMILIARS = {
  ok: true,
  familiars: [
    { id: "nova", display_name: "Nova", role: "Orchestrator", status: "active", icon: "ph:sparkle-fill" },
  ],
};

const SESSION = {
  id: "s1",
  title: "Ship the thing",
  status: "completed",
  origin: "chat",
  harness: "codex",
  familiarId: "nova",
  project_root: null,
  exit_code: 0,
  archived_at: null,
  created_at: ISO,
  updated_at: ISO,
};

function itemPayload(merged: boolean, viewerIsAuthor = false) {
  return {
    ok: true,
    title: "feat: ship the thing",
    number: 7,
    state: merged ? "closed" : "open",
    isPull: true,
    merged,
    draft: false,
    body: "body",
    author: { login: "buns", avatarUrl: null, url: null },
    assignees: [],
    labels: [{ name: "chat", color: "aa66ff" }],
    createdAt: ISO,
    updatedAt: ISO,
    htmlUrl: "https://github.com/acme/rocket/pull/7",
    comments: 2,
    // The `pull=1` block the composer's merge + gate sections read.
    pull: {
      headRef: "feat/thing",
      baseRef: "main",
      headSha: "abc1234",
      commits: 3,
      additions: 10,
      deletions: 2,
      changedFiles: 2,
      mergeable: true,
      mergeableState: "clean",
      reviews: { approved: 1, changesRequested: 0, commented: 0 },
      // #5930: the token's login wrote this PR (GitHub refuses the author's
      // approve and request-changes).
      viewerIsAuthor,
    },
  };
}

async function boot(
  page: Page,
  opts: { mergedRef: { merged: boolean }; mergeCalls: unknown[]; viewerIsAuthor?: boolean; proposal?: string },
) {
  await page.addInitScript(() => {
    window.localStorage.setItem("cave:active-familiar", "nova");
    // This session-list fixture browses across projects, independent of saved defaults.
    window.localStorage.setItem("cave:workspace:project-scope:v1", "null");
    window.localStorage.setItem("cave:familiar:nova:last-surface", "chat");
    window.localStorage.setItem("cave:onboarding:dismissed", "1");
    // Nav is minimized-by-default; keep it expanded so the sidebar thread
    // titles are clickable (code-rail.spec idiom).
    window.localStorage.setItem("cave:shell:min-applied:cave.shell.widths.v3", "1");
    window.localStorage.setItem("cave:shell:min-applied:cave.shell.widths.v3.two-pane", "1");
  });
  await page.route("**/api/familiars", (route) => route.fulfill({ json: FAMILIARS }));
  await page.route("**/api/sessions/list**", (route) => route.fulfill({ json: { ok: true, sessions: [SESSION] } }));
  await page.route("**/api/board**", (route) => route.fulfill({ json: { ok: true, cards: [] } }));
  await page.route("**/api/chat/conversation/**", (route) =>
    route.fulfill({
      json: {
        ok: true,
        conversation: {
          turns: [
            { id: "t1", role: "user", text: "https://github.com/acme/rocket/pull/7", createdAt: ISO },
            {
              id: "t2",
              role: "assistant",
              text:
                opts.proposal ??
                'Looking good.\n<coven:github-action kind="merge" repo="acme/rocket" number="7" note="checks are green" />',
              createdAt: ISO,
            },
          ],
        },
        context: {},
      },
    }),
  );
  await page.route("**/api/github/item**", (route) =>
    route.fulfill({ json: itemPayload(opts.mergedRef.merged, opts.viewerIsAuthor === true) }),
  );
  await page.route("**/api/github/checks**", (route) =>
    route.fulfill({
      json: {
        ok: true,
        authed: true,
        sha: "abc1234",
        rollup: "passing",
        runs: [
          { id: "1", name: "Frontend build", status: "completed", conclusion: "success", startedAt: ISO, completedAt: ISO, detailsUrl: null, appName: null, appAvatarUrl: null },
        ],
        statuses: [],
      },
    }),
  );
  // Open-PR cards also pull review threads (gate) and reactions (rest row).
  await page.route("**/api/github/comments**", (route) =>
    route.fulfill({ json: { ok: true, authed: true, canResolve: true, issueComments: [], reviewThreads: [] } }),
  );
  await page.route("**/api/github/reactions**", (route) => route.fulfill({ json: { ok: true, reactions: [] } }));
  await page.route("**/api/github/merge", async (route) => {
    opts.mergeCalls.push(route.request().postDataJSON());
    opts.mergedRef.merged = true;
    await route.fulfill({ json: { ok: true, merged: true, sha: "deadbee" } });
  });

  await installCompletedFirstUse(page, {
    project: { id: "alpha", name: "Alpha", root: "/repo/alpha" },
    familiarIds: ["nova"],
    actingFamiliarId: "nova",
  });
  await page.goto("/?mode=chat");
  await page.waitForTimeout(400);
  await page.keyboard.press("Meta+2");
  await page.waitForSelector(".chat-surface", { timeout: 30_000 });
}

test("GitHub picker choices preserve selection, draft and focus @canonical-review-picker", async ({ page, isMobile }) => {
  const writes: Record<string, unknown>[] = [];
  const mergeCalls: unknown[] = [];
  await boot(page, { mergedRef: { merged: false }, mergeCalls });
  await page.route("**/api/github/issue", async route => {
    expect(route.request().method()).toBe("PATCH");
    writes.push(route.request().postDataJSON());
    await route.fulfill({ json: { ok: true } });
  });
  await page.route("**/api/github/labels?**", route => route.fulfill({ json: { ok: true, labels: [{ name: "chat", color: "aa66ff" }] } }));
  if (isMobile) await page.getByRole("button", { name: "Show chat list", exact: true }).click();
  const threads = isMobile ? page.getByRole("dialog", { name: "Chat threads" }) : page.locator(".chat-sidebar");
  await threads.getByText("Ship the thing").first().click();
  const card = page.locator('[data-gh-kind="pr"]').first();
  await card.getByRole("button", { name: "Reply to acme/rocket#7" }).click();
  const draft = card.getByRole("textbox", { name: "Reply to acme/rocket#7" });
  await draft.fill("/check");
  const suggested = card.locator('button[data-suggested="true"]');
  await expect(suggested).toHaveAttribute("data-slot", "button");
  await suggested.press("Space");
  await expect(draft).toHaveValue("/checks ");
  await expect(draft).toBeFocused();

  await draft.fill("Please review @");
  await card.getByRole("button", { name: "buns author" }).press("Enter");
  await expect(draft).toHaveValue("Please review @buns ");
  await expect(draft).toBeFocused();
  await card.getByRole("button", { name: "Assignees and labels" }).press("Space");
  const addAssignee = card.getByRole("button", { name: "Add assignee" });
  await addAssignee.press("Space");
  const person = card.getByRole("button", { name: "buns author" });
  await expect(person).toHaveAttribute("aria-pressed", "false");
  await person.press("Space");
  await expect(person).toHaveAttribute("aria-pressed", "true");
  await expect(person).toBeFocused();
  await card.getByRole("button", { name: "Unassign buns" }).press("Enter");
  await expect(addAssignee).toBeFocused();
  await expect(person).toHaveAttribute("aria-pressed", "false");

  const addLabel = card.getByRole("button", { name: "Add label" });
  await addLabel.click();
  const label = card.getByRole("button", { name: "chat", exact: true });
  await expect(label).toHaveAttribute("aria-pressed", "true");
  const colors = await measureThemeContrast(label, { name: ".ghc-pal__name", state: ".ghc-pal__state" });
  expect(colors.filter(sample => sample.ratio < 4.5)).toEqual([]);
  await label.click();
  await expect(label).toHaveAttribute("aria-pressed", "false");
  await expect(draft).toHaveValue("Please review @buns ");
  await expect.poll(() => writes).toEqual([
    { repo: "acme/rocket", number: 7, assignees: ["buns"] },
    { repo: "acme/rocket", number: 7, assignees: [] },
    { repo: "acme/rocket", number: 7, labels: [] },
  ]);
  expect(mergeCalls).toHaveLength(0);
});

test.describe("github chat cards", () => {
  test.skip(({ isMobile }) => isMobile, "desktop transcript flow");
  // The composer's chunk compiles on demand under `next dev`; the suite's 60s
  // default was set before the card had a lazy boundary in its critical path.
  test.setTimeout(150_000);

  test("review sections expose their summaries and one keyboard-controlled panel @canonical-review", async ({ page }) => {
    const mergeCalls: unknown[] = [];
    // This review has an empty inbox so its status summary stays visible.
    await page.route(/\/api\/inbox\/daily-summary(?:\?.*)?$/, (route) => route.fulfill({ json: { ok: true, created: false, updated: false } }));
    await page.route(/\/api\/milestones(?:\?.*)?$/, (route) => route.fulfill({ json: { ok: true, awarded: ["summon:first"] } }));
    await page.route(/\/api\/inbox\/stream(?:\?.*)?$/, (route) => route.fulfill({
      status: 200,
      contentType: "text/event-stream",
      headers: { "cache-control": "no-cache" },
      body: `data: ${JSON.stringify({ type: "snapshot", items: [] })}\n\n`,
    }));
    await boot(page, { mergedRef: { merged: false }, mergeCalls });
    await page.locator(".chat-sidebar").getByText("Ship the thing", { exact: false }).first().click();
    const card = page.locator('[data-gh-kind="pr"]').first();
    await card.getByRole("button", { name: "Reply to acme/rocket#7" }).click();
    const sections = [
      card.getByRole("button", { name: "Gate — checks, reviews and threads" }),
      card.getByRole("button", { name: "Merge — method, commit and branch" }),
      card.getByRole("button", { name: "Assignees and labels" }),
      card.getByRole("button", { name: /Draft with the .+ familiar/ }),
    ];
    for (const section of sections) {
      await expect(section).toHaveAttribute("data-slot", "button");
      await expect(section).toHaveAccessibleDescription(/\S/);
      await expect(section.locator(".ui-disclosure__preview")).toHaveText(/\S/);
      await section.press("Space");
      await expect(section).toHaveAttribute("aria-expanded", "true");
      await expect(section).toBeFocused();
      const panel = await section.getAttribute("aria-controls");
      expect(panel).toBeTruthy();
      await expect(card.locator('[id="' + panel + '"]')).toBeVisible();
      await expect(card.locator('.ui-disclosure__trigger[aria-expanded="true"]')).toHaveCount(1);
    }
    await page.setViewportSize({ width: 1080, height: 800 });
    for (const section of sections) {
      const title = await section.locator(".ui-disclosure__label").boundingBox();
      const preview = await section.locator(".ui-disclosure__preview").boundingBox();
      expect(title).toBeTruthy();
      expect(preview).toBeTruthy();
      expect(title!.x + title!.width).toBeLessThanOrEqual(preview!.x + 1);
    }
    await card.locator(".ghc-sheet").screenshot({ path: test.info().outputPath("review-sections.png"), animations: "disabled" });
    await sections[3].press("Enter");
    await expect(sections[3]).toHaveAttribute("aria-expanded", "false");
    await sections[0].scrollIntoViewIfNeeded();
    await card.locator(".ghc-sheet").screenshot({ path: test.info().outputPath("review-summaries.png"), animations: "disabled" });
    expect(mergeCalls).toHaveLength(0);
  });

  test("PR URL → hydrated card → armed merge → merged morph; proposals never auto-fire", async ({ page }) => {
    const mergedRef = { merged: false };
    const mergeCalls: unknown[] = [];
    await boot(page, { mergedRef, mergeCalls });

    // Open the seeded conversation from the sidebar.
    await page.locator(".chat-sidebar").getByText("Ship the thing", { exact: false }).first().click();
    const prCard = page.locator('[data-gh-kind="pr"]').first();
    await expect(prCard).toBeVisible({ timeout: 15_000 });
    await expect(prCard).toContainText("feat: ship the thing");
    await expect(prCard).toContainText("acme/rocket #7");

    // The agent's merge proposal renders as a card and does NOT auto-fire.
    const proposal = page.locator('[data-gh-action-kind="merge"]');
    await expect(proposal).toBeVisible();
    await expect(proposal).toContainText("Proposed: Merge acme/rocket#7 via squash");
    await expect(proposal).toContainText("checks are green");
    expect(mergeCalls.length).toBe(0);

    // At rest the card offers only a reply pill — no bare Merge button to mis-tap.
    // The composer is a lazy chunk (it owns gh-card-composer.css, which has to
    // stay out of the home first load). The webServer is `next dev`, so that
    // chunk compiles on demand the first time any test reaches it, and that
    // compile can outlast a default action timeout — hence an explicit wait on
    // the lazy boundary rather than letting .click() absorb it.
    const replyPill = prCard.getByRole("button", { name: "Reply to acme/rocket#7" });
    await expect(replyPill).toBeVisible({ timeout: 60_000 });

    const restHeight = (await prCard.boundingBox())?.height ?? 0;
    expect(restHeight).toBeGreaterThan(0);
    await replyPill.click();
    await expect(prCard.getByRole("tab", { name: "Preview" })).toBeVisible();
    // The sheet is out of flow, so opening it must not move the card at all.
    expect((await prCard.boundingBox())?.height ?? 0).toBeCloseTo(restHeight, 0);

    // Choosing the Merge verb opens the merge section but arms nothing.
    await prCard.getByRole("button", { name: "Merge", exact: true }).click();
    await expect(prCard.getByLabel("Type merge to arm the merge button")).toBeVisible();
    await expect(prCard).toContainText("feat/thing");
    expect(mergeCalls.length).toBe(0);

    // The CTA is inert until the arm field literally reads "merge".
    const cta = prCard.getByRole("button", { name: /and merge on acme\/rocket#7/ });
    await cta.click();
    await expect(prCard).toContainText("type merge in the Merge section to arm this");
    expect(mergeCalls.length).toBe(0);

    // Arm it, then fire. The branch toggle defaults on, so the tidy is requested
    // — but the body carries NO branch name: the route reads that back from
    // GitHub instead of trusting the caller (CodeQL js/request-forgery).
    await prCard.getByLabel("Type merge to arm the merge button").fill("merge");
    await cta.click();
    await expect.poll(() => mergeCalls.length).toBe(1);
    expect(mergeCalls[0]).toEqual({
      repo: "acme/rocket",
      number: 7,
      method: "squash",
      deleteBranch: true,
    });
    await expect(prCard.getByLabel(/Merged:/)).toBeVisible({ timeout: 10_000 });
  });

  test("an uncertain proposal offers checking without another write", async ({ page }, testInfo) => {
    const mergeCalls: unknown[] = [];
    await boot(page, { mergedRef: { merged: false }, mergeCalls });
    await page.route("**/api/github/merge", async (route) => {
      mergeCalls.push(route.request().postDataJSON());
      await route.fulfill({ json: { ok: false, error: { message: "drifted envelope" } } });
    });
    await page.locator(".chat-sidebar").getByText("Ship the thing", { exact: false }).first().click();
    const proposal = page.locator('[data-gh-action-kind="merge"]');
    await expect(proposal).toBeVisible();
    await proposal.getByRole("button", { name: /Run proposed action/ }).click();
    await expect(proposal.locator('[data-gh-action-uncertain="true"]')).toBeVisible();
    await expect(proposal.getByRole("link", { name: "Check on GitHub" })).toHaveAttribute("href", "https://github.com/acme/rocket/pull/7");
    await expect(proposal.getByRole("button", { name: "Retry", exact: true })).toHaveCount(0);
    await expect(proposal.getByRole("button", { name: /Send again anyway/ })).toBeVisible();
    expect(mergeCalls).toHaveLength(1);
    await proposal.screenshot({ path: testInfo.outputPath("uncertain-proposal.png") });
    expect(mergeCalls).toHaveLength(1);
  });

  test("an uncertain review preserves its draft and refresh never resends", async ({ page }, testInfo) => {
    await boot(page, { mergedRef: { merged: false }, mergeCalls: [] });
    const writes: unknown[] = [];
    await page.route("**/api/github/review", async (route) => {
      writes.push(route.request().postDataJSON());
      await route.fulfill({ status: 200, body: '{"ok":', contentType: "application/json" });
    });
    await page.locator(".chat-sidebar").getByText("Ship the thing", { exact: false }).first().click();
    const prCard = page.locator('[data-gh-kind="pr"]').first();
    await prCard.getByRole("button", { name: "Reply to acme/rocket#7" }).click();
    await prCard.getByRole("textbox", { name: "Reply to acme/rocket#7" }).fill("Keep this review draft");
    await prCard.getByRole("button", { name: "Approve", exact: true }).click();
    await prCard.getByRole("button", { name: "Approve on acme/rocket#7", exact: true }).click();
    await expect(prCard.getByRole("alert")).toContainText("This may have gone through");
    await expect(prCard.getByRole("button", { name: "Send as comment instead" })).toHaveCount(0);
    await prCard.screenshot({ path: testInfo.outputPath("uncertain-review.png") });
    await prCard.getByRole("button", { name: "Refresh to check" }).click();
    await expect(prCard.getByRole("textbox", { name: "Reply to acme/rocket#7" })).toHaveValue("Keep this review draft");
    expect(writes).toHaveLength(1);
  });

  test("the command palette only offers what the card can fire", async ({ page }) => {
    const mergedRef = { merged: false };
    const mergeCalls: unknown[] = [];
    await boot(page, { mergedRef, mergeCalls });
    await page.locator(".chat-sidebar").getByText("Ship the thing", { exact: false }).first().click();
    const prCard = page.locator('[data-gh-kind="pr"]').first();
    await expect(prCard).toBeVisible({ timeout: 15_000 });

    const pill = prCard.getByRole("button", { name: "Reply to acme/rocket#7" });
    await expect(pill).toBeVisible({ timeout: 60_000 });
    await pill.click();
    const input = prCard.getByLabel("Reply to acme/rocket#7");
    await input.fill("/");
    await expect(prCard).toContainText("COMMANDS");
    await expect(prCard).toContainText("/review");
    await expect(prCard).toContainText("/merge");
    // No unresolved threads were mocked, so /thread must be absent.
    await expect(prCard).not.toContainText("/thread");

    // Tab completes the highlighted row rather than firing it.
    await input.press("Tab");
    await expect(input).toHaveValue("/review ");
    await expect(prCard).toContainText("SUBCOMMAND");
    await expect(prCard).toContainText("request-changes");

    // Esc drops the slash and keeps the text as prose — never a stray command.
    await input.press("Escape");
    await expect(input).toHaveValue("review ");
    await expect(prCard).not.toContainText("SUBCOMMAND");
    expect(mergeCalls.length).toBe(0);
  });

  // #5930: GitHub rejects APPROVE and REQUEST_CHANGES from a PR's author, so
  // on your own PR the composer offers Comment (and Merge) only, says why, and
  // its palette cannot reach the refused verbs.
  test("your own PR offers Comment only and says why", async ({ page }, testInfo) => {
    const mergedRef = { merged: false };
    const mergeCalls: unknown[] = [];
    await boot(page, { mergedRef, mergeCalls, viewerIsAuthor: true });
    await page.locator(".chat-sidebar").getByText("Ship the thing", { exact: false }).first().click();
    const prCard = page.locator('[data-gh-kind="pr"]').first();
    await expect(prCard).toBeVisible({ timeout: 15_000 });

    const pill = prCard.getByRole("button", { name: "Reply to acme/rocket#7" });
    await expect(pill).toBeVisible({ timeout: 60_000 });
    await pill.click();

    await expect(prCard.getByRole("button", { name: "Comment", exact: true })).toBeVisible();
    await expect(prCard.getByRole("button", { name: "Merge", exact: true })).toBeVisible();
    await expect(prCard.getByRole("button", { name: "Approve", exact: true })).toHaveCount(0);
    await expect(prCard.getByRole("button", { name: "Request changes", exact: true })).toHaveCount(0);
    await expect(prCard).toContainText("GitHub doesn't let its author approve or request changes");
    for (const [theme, mode] of [["coven", "dark"], ["coven", "light"], ["tide", "light"]]) {
      await page.evaluate(({ theme, mode }) => {
        document.documentElement.dataset.theme = theme;
        document.documentElement.dataset.mode = mode;
      }, { theme, mode });
      const note = prCard.locator(".ghc-own-note");
      await note.scrollIntoViewIfNeeded();
      await expect(note).toBeVisible();
      // The note and the footer's actions, which sit together at the sheet's foot.
      await note.locator("xpath=..").screenshot({ animations: "disabled", path: testInfo.outputPath(`own-pr-composer-${theme}-${mode}.png`) });
    }

    const input = prCard.getByLabel("Reply to acme/rocket#7");
    await input.fill("/review ");
    await expect(prCard).toContainText("SUBCOMMAND");
    await expect(prCard).toContainText("review comment, no verdict");
    await expect(prCard).not.toContainText("request-changes");
    await expect(prCard).not.toContainText("approve with no changes requested");
    expect(mergeCalls.length).toBe(0);
  });

  // #5930 (20 Nov finding): the PR card already said "You wrote this pull
  // request" while an agent's proposal card on the same PR offered a runnable
  // Approve and sent it. The proposal now offers only its text as a comment.
  test("an agent's Approve proposal on your own PR can only be sent as a comment", async ({ page }, testInfo) => {
    const reviews: Record<string, unknown>[] = [];
    await boot(page, {
      mergedRef: { merged: false },
      mergeCalls: [],
      viewerIsAuthor: true,
      proposal:
        'Ready to go.\n<coven:github-action kind="review" repo="acme/rocket" number="7" event="APPROVE" body="Ship it." />',
    });
    await page.route("**/api/github/review", async (route) => {
      reviews.push(route.request().postDataJSON());
      await route.fulfill({ json: { ok: true } });
    });
    await page.locator(".chat-sidebar").getByText("Ship the thing", { exact: false }).first().click();
    const proposal = page.locator('[data-gh-action-kind="review"]');
    await expect(proposal).toBeVisible({ timeout: 30_000 });
    await expect(proposal).toContainText("Approve acme/rocket#7");
    await expect(proposal).toContainText("GitHub doesn't let its author approve or request changes");
    await expect(proposal.getByRole("button", { name: /Run proposed action/ })).toHaveCount(0);
    const instead = proposal.getByRole("button", { name: /Comment instead/ });
    await expect(instead).toBeEnabled();
    // Light, dark and a non-default theme: the reason stays readable and the
    // card keeps only the comment action in each.
    for (const [theme, mode] of [["coven", "dark"], ["coven", "light"], ["tide", "light"]]) {
      await page.evaluate(({ theme, mode }) => {
        document.documentElement.dataset.theme = theme;
        document.documentElement.dataset.mode = mode;
      }, { theme, mode });
      await expect(proposal.locator("[data-gh-action-own-pr]")).toBeVisible();
      await expect(proposal.getByRole("button", { name: /Run proposed action/ })).toHaveCount(0);
      await proposal.screenshot({ animations: "disabled", path: testInfo.outputPath(`own-pr-approve-proposal-${theme}-${mode}.png`) });
    }
    await instead.click();
    await expect(proposal).toContainText("Done: Review-comment on acme/rocket#7");
    expect(reviews).toEqual([{ repo: "acme/rocket", number: 7, event: "COMMENT", body: "Ship it." }]);
  });

  test("someone else's PR keeps the agent's Approve proposal", async ({ page }) => {
    const reviews: Record<string, unknown>[] = [];
    await boot(page, {
      mergedRef: { merged: false },
      mergeCalls: [],
      proposal: '<coven:github-action kind="review" repo="acme/rocket" number="7" event="APPROVE" body="Ship it." />',
    });
    await page.route("**/api/github/review", async (route) => {
      reviews.push(route.request().postDataJSON());
      await route.fulfill({ json: { ok: true } });
    });
    await page.locator(".chat-sidebar").getByText("Ship the thing", { exact: false }).first().click();
    const proposal = page.locator('[data-gh-action-kind="review"]');
    const run = proposal.getByRole("button", { name: /Run proposed action: Approve acme\/rocket#7/ });
    await expect(run).toBeEnabled({ timeout: 30_000 });
    await run.click();
    await expect.poll(() => reviews.length).toBe(1);
    expect(reviews[0].event).toBe("APPROVE");
  });
});
