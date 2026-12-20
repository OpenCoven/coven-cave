import { expect, test, type Page } from "@playwright/test";
import { createDefaultPreferences } from "../src/lib/preferences-schema";

// Verifies the chat surface landing: opening chat (home-first boot means via
// ?mode=chat) paints the brand-new-chat dashboard (ChatNewDashboard — the
// no-scroll open-work board relocated off Home — over ChatView's real
// composer) without waiting for /api/sessions/list — the fetch that used to
// gate the boot-compose effect and left users on the ChatList skeleton wall
// for its full duration. Also pins the landing affordances: the live board's
// work surfacing as a tile in the Start-from Tasks band (Chat.dc.html 2b) and
// the hidden-not-disabled pre-session Voice button.
//
// Desktop only (compose-first boot is a desktop affordance — mobile keeps
// the thread list as the chat home). /api/familiars, /api/sessions/list and
// /api/board are mocked; no daemon.

const NOW = Date.now();
const iso = (hoursAgo: number) => new Date(NOW - hoursAgo * 3_600_000).toISOString();

const FAMILIARS = {
  ok: true,
  familiars: [
    { id: "nova", display_name: "Nova", role: "Orchestrator", status: "active", icon: "ph:sparkle-fill" },
  ],
};

// Two familiars, so "whichever sorts first" is an actual choice being made —
// with one, adopting it is indistinguishable from asking.
const FAMILIARS_TWO = {
  ok: true,
  familiars: [
    { id: "aster", display_name: "Aster", role: "Builder", status: "active", icon: "ph:sparkle-fill" },
    { id: "nova", display_name: "Nova", role: "Orchestrator", status: "active", icon: "ph:sparkle-fill" },
  ],
};

const SESSION_S1 = {
  id: "s1",
  title: "Refactor auth flow",
  status: "completed",
  origin: "chat",
  harness: "codex",
  familiarId: "nova",
  project_root: "/repo/alpha",
  exit_code: null,
  archived_at: null,
  created_at: iso(2),
  updated_at: iso(2),
};

// Familiar-owned inbox card — this landing must only surface Nova's work.
const BOARD = {
  ok: true,
  cards: [
    {
      id: "c1",
      title: "Fix login flow",
      status: "inbox",
      priority: "medium",
      familiarId: "nova",
      projectId: null,
      cwd: null,
      createdAt: iso(6),
      updatedAt: iso(5),
    },
  ],
};

// A project both mocked familiars can launch in. Without this the familiar
// picker is racing a completely different surface (cave-pw3l0): FAMILIARS_TWO
// invents `aster`/`nova`, which the E2E harness's seeded project does not grant,
// so `/api/projects?familiarId=` resolves to zero accessible projects and
// resolveFirstProjectGatePolicy opens the first-project gate — whose "Give this
// familiar project access" panel REPLACES the launch surface in <main>.
//
// That made the test a coin flip on fetch ordering: `.cave-launch` renders while
// the accessible-projects fetch is still in flight, and the gate displaces it the
// moment that fetch settles. Locally, 4 of 15 runs under 4 workers lost the race.
// Serving an accessible project keeps the gate shut, so what remains under test
// is the thing the test is named for — whether boot ASKS which familiar or picks
// one for you.
const ACCESSIBLE_PROJECT = {
  ok: true,
  projects: [
    { id: "p1", name: "Queue", root: "/repo/queue", access: "write", workspaceFamiliarIds: ["nova"] },
  ],
};

async function seedCompletedJourney(page: Page) {
  const defaults = { projectId: "p1", familiarIds: ["nova"], actingFamiliarId: "nova" };
  const state = {
    version: 2,
    revision: 1,
    step: "complete",
    setupFamiliarId: "nova",
    outcome: null,
    defaults,
    permissionMode: "read",
    practice: { approvalHeld: false, stopped: false, retried: false, verified: false },
    completedAt: new Date(NOW).toISOString(),
  };
  await page.route("**/api/onboarding/journey", (route) => route.fulfill({ json: {
    ok: true,
    state,
    resolution: { kind: "ready", context: defaults },
    project: ACCESSIBLE_PROJECT.projects[0],
    access: [{ familiarId: "nova", level: "write", direct: "write", groups: [], supreme: false }],
    starterRoot: "/repo/cave-starter",
  } }));
  await page.route("**/api/projects**", (route) => route.fulfill({ json: ACCESSIBLE_PROJECT }));
}

async function seedWithoutActiveFamiliar(page: Page) {
  await seedCompletedJourney(page);
  await page.addInitScript(() => {
    window.localStorage.setItem("cave:onboarding:dismissed", "1");
    // An explicit browsing choice keeps this fixture actor-free even when the
    // installation has a configured default familiar for new work.
    window.localStorage.setItem("cave:workspace:project-scope:v1", "null");
    window.localStorage.setItem("cave:workspace:familiar-scope-by-project:v1", JSON.stringify({ "__all-projects__": [] }));
  });
  await page.route("**/api/familiars/*/backdrop", route => route.fulfill({ status: 204 }));
  await page.route(/\/api\/familiars(\?|$)/, (route) => route.fulfill({ json: FAMILIARS_TWO }));
  await page.route("**/api/board**", (route) => route.fulfill({ json: BOARD }));
  await page.route("**/api/sessions/list**", (route) => route.fulfill({ json: { ok: true, sessions: [] } }));
}

async function seed(page: Page) {
  await seedCompletedJourney(page);
  await page.addInitScript(() => {
    window.localStorage.setItem("cave:active-familiar", "nova");
    window.localStorage.setItem("cave:onboarding:dismissed", "1");
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: {
        getUserMedia: () => new Promise(() => {}),
      },
    });
  });
  await page.route("**/api/familiars/*/backdrop", route => route.fulfill({ status: 204 }));
  await page.route(/\/api\/familiars(\?|$)/, (route) => route.fulfill({ json: FAMILIARS }));
  await page.route("**/api/board**", (route) => route.fulfill({ json: BOARD }));
}

test.describe("chat boot landing", () => {
  test("dismissed E2E baseline keeps onboarding closed with the seeded Queue project", async ({ page }) => {
    await page.route("**/api/preferences", route => route.fulfill({ json: { ok: true, preferences: createDefaultPreferences(true) } }));
    await seed(page);
    await page.route("**/api/sessions/list**", (route) => route.fulfill({ json: { ok: true, sessions: [] } }));

    await page.goto("/?mode=chat");
    // Scoped to the primary chat panel: the shell also mounts a persistent,
    // closed-by-default auxiliary Chat panel (data-testid="right-chat") that
    // renders its own ChatNewDashboard while unopened, so an unscoped
    // page-wide `chat-new-dashboard` query now matches two elements.
    await expect(page.getByTestId("chat-main").getByTestId("chat-new-dashboard")).toBeVisible({ timeout: 45_000 });
    await expect(page.getByTestId("chat-main").locator(".cave-chat-transcript")).toHaveCSS("background-image", /^radial-gradient/);
    await expect(page.locator(".cave-backdrop-layer canvas, [data-empty-workspace] .cave-ripple")).toHaveCount(0);
    await expect(page.getByRole("dialog")).toHaveCount(0);
  });

  test("compose view paints before the sessions list resolves", async ({ page }) => {
    await seed(page);
    // Hold the sessions fetch hostage until the landing has painted — this
    // proves the boot-compose path is independent of it, with zero timing
    // flake (no fixed delays to outrun a cold-compile CI run).
    let sessionsFulfilled = false;
    let releaseSessions!: () => void;
    const sessionsGate = new Promise<void>((resolve) => {
      releaseSessions = resolve;
    });
    await page.route("**/api/sessions/list**", async (route) => {
      await sessionsGate;
      sessionsFulfilled = true;
      await route.fulfill({ json: { ok: true, sessions: [SESSION_S1] } });
    });

    await page.goto("/?mode=chat");
    // Scoped to the primary chat panel — see the boot-baseline test above
    // for why an unscoped page-wide query now matches the auxiliary panel too.
    await expect(page.getByTestId("chat-main").getByTestId("chat-new-dashboard")).toBeVisible({ timeout: 45_000 });
    expect(sessionsFulfilled).toBe(false);

    // Unblock the fetch and confirm the settled landing is intact. (The
    // headline, not the eyebrow: short panes shed the eyebrow to stay
    // scroll-free, and the desktop e2e viewport is 1280×720.)
    releaseSessions();
    await expect(page.locator(".home-dash__headline")).toBeVisible();
  });

  test("a #chat deep link still shows the Opening-chat takeover until sessions settle", async ({ page }) => {
    await seed(page);
    let releaseSessions!: () => void;
    const sessionsGate = new Promise<void>((resolve) => {
      releaseSessions = resolve;
    });
    await page.route("**/api/sessions/list**", async (route) => {
      await sessionsGate;
      await route.fulfill({ json: { ok: true, sessions: [SESSION_S1] } });
    });

    await page.goto("/#chat-s1");
    // The takeover owns the boot while the deep link is unresolved — the
    // loosened compose gate must not flash a compose view over it.
    const takeover = page.getByRole("status").filter({ hasText: "Opening chat…" });
    await expect(takeover).toBeVisible({ timeout: 45_000 });
    // Scoped to the primary chat panel — see the boot-baseline test above for
    // why an unscoped page-wide query would also match the auxiliary panel.
    await expect(page.getByTestId("chat-main").getByTestId("chat-new-dashboard")).toHaveCount(0);
    await expect(page.locator(".cave-chat-empty")).toHaveCount(0);

    releaseSessions();
    await expect(takeover).toHaveCount(0, { timeout: 15_000 });
  });

  test("landing surfaces board work and voice call from turn zero", async ({ page }) => {
    await seed(page);
    let voiceConversationCreateCalls = 0;
    await page.route("**/api/sessions/list**", (route) =>
      route.fulfill({ json: { ok: true, sessions: [] } }),
    );
    // Deterministic needs-you tier: the dashboard also reads the inbox.
    await page.route("**/api/inbox", (route) => route.fulfill({ json: { ok: true, items: [] } }));
    await page.route("**/api/chat/conversation", (route) => {
      if (route.request().method() !== "POST") return route.continue();
      voiceConversationCreateCalls += 1;
      return route.fulfill({ json: { ok: true, sessionId: "voice-s1" } });
    });
    await page.route("**/api/chat/conversation/**", (route) => {
      if (route.request().method() === "DELETE") {
        return route.fulfill({ json: { ok: true, deleted: true } });
      }
      return route.fulfill({ json: { ok: true, conversation: { turns: [] }, context: { task: null, github: [] } } });
    });

    const scopedProjectsLoaded = page.waitForResponse((response) => {
      const url = new URL(response.url());
      return (
        url.pathname === "/api/projects" &&
        url.searchParams.get("familiarId") === "nova" &&
        response.request().method() === "GET" &&
        response.ok()
      );
    });
    await page.goto("/?mode=chat");
    await scopedProjectsLoaded;
    // Scoped to the primary chat panel — see the boot-baseline test above for
    // why an unscoped page-wide query would also match the auxiliary panel.
    const dash = page.getByTestId("chat-main").getByTestId("chat-new-dashboard");
    await expect(dash).toBeVisible({ timeout: 45_000 });

    // Chat.dc.html 2b: the launcher is a tabbed deck — one source switcher over
    // a single active band — and the live board's inbox card surfaces as a tile
    // in the Tasks source…
    const tasksSource = dash.locator('.cave-sf__source[data-kind="tasks"]');
    await expect(tasksSource).toBeVisible();
    const tasksDeck = dash.locator('.cave-sf__deck[data-kind="tasks"]');
    await expect(tasksDeck).toBeVisible();
    const workTile = tasksDeck.locator(".cave-sf__tile", { hasText: "Fix login flow" });
    await expect(workTile).toBeVisible();
    // …badged with its column, since a medium priority is too quiet to spend
    // the tile's one badge on (taskTileBadge).
    await expect(workTile.locator(".cave-sf__tile-badge")).toHaveText("inbox");
    // The source switcher states how much of the source there is, so the hero
    // no longer repeats a count that is already there.
    await expect(tasksSource.locator(".cave-sf__source-count")).toHaveText("1");
    await expect(dash.locator(".home-dash__headline")).toContainText("Chat with ");

    // The context rail is retired: no quick-start rows, no rail project
    // picker — the composer owns those affordances.
    await expect(dash.locator(".home-dash__quick-row")).toHaveCount(0);
    await expect(dash.locator(".home-dash__rail")).toHaveCount(0);

    // Voice no longer needs a session: the call action is a direct button from
    // turn zero, while the overflow has moved to the dedicated Chat options trigger.
    const voiceCall = page.getByRole("button", { name: "Voice call" });
    await expect(voiceCall).toBeVisible();
    await expect(voiceCall).toBeEnabled();
    const createVoiceConversation = page.waitForResponse(
      (response) => response.url().endsWith("/api/chat/conversation") && response.request().method() === "POST",
    );
    await voiceCall.click();
    await createVoiceConversation;
    expect(voiceConversationCreateCalls).toBe(1);
    const voiceDialog = page.getByRole("dialog", { name: "Nova" });
    await expect(voiceDialog).toBeVisible();
    await expect(page.getByText("Requesting microphone…")).toBeVisible();
    await voiceDialog.getByRole("button", { name: "End call" }).click();
    await expect(voiceDialog).toHaveCount(0);
    // The enhance affordance is no longer behind an overflow menu on the landing
    // surface: the composer surfaces it directly (composer-enhance.tsx), so there
    // is no "Chat options"/"Session options" trigger to click here — the page
    // snapshot at turn zero shows `button "Enhance prompt"` and
    // `button "Enhance options"` inline, both disabled until there is a prompt.
    // Assert the affordance where it now lives (cave-ktvy0).
    await expect(page.getByRole("button", { name: "Enhance prompt" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Enhance options" })).toBeVisible();
  });
});

// Boot with NO active familiar in an explicitly saved All projects / All
// familiars overview. The configured launch default must not replace that
// browsing choice with a composer bound to one actor. It must ask instead.
test("booting with no active familiar asks which one instead of picking", async ({ page }) => {
  await seedWithoutActiveFamiliar(page);
  // Armed BEFORE navigating so the response cannot be missed. The gate policy
  // cannot decide until this familiar-scoped read lands (it is the
  // `accessibleProjects` input), so every assertion about the gate has to wait
  // for it — a bare toHaveCount(0) beforehand passes vacuously against a page
  // that has simply not rendered the gate YET, which is the exact race this
  // test is being fixed for.
  const projectScopeResolved = page.waitForResponse(
    (res) => res.url().includes("/api/projects?familiarId="),
    { timeout: 45_000 },
  );
  await page.goto("/?mode=chat", { waitUntil: "domcontentloaded" });

  // Let saved introduction state restore before asserting that it did not
  // replace the explicit actor-free browsing choice with its configured actor.
  await expect(page.getByRole("complementary", { name: "Getting started" })).toContainText("Your workspace is ready.", { timeout: 45_000 });

  // The chat-first landing still happens — we did not fall back to the list.
  const launch = page.locator(".cave-launch");
  await expect(launch).toBeVisible({ timeout: 45_000 });

  await projectScopeResolved;

  // Named explicitly so a regression here reports the surface that TOOK OVER
  // rather than an absent heading. This is what cave-pw3l0 actually was: the
  // first-project gate displacing the picker once accessible projects resolved
  // empty, which reads as "element(s) not found" and sends you hunting a
  // rendering delay that does not exist.
  await expect(
    page.getByRole("heading", { name: "Give this familiar project access" }),
    "the first-project gate displaced the familiar picker — is /api/projects still mocked?",
  ).toHaveCount(0);
  // Still standing AFTER the policy had its data — the displacement window is
  // shut, not merely not-yet-open.
  await expect(launch).toBeVisible();
  await expect(page.getByRole("heading", { name: "Start a new chat" })).toBeVisible();
  await expect(launch).toHaveCSS("background-image", /^radial-gradient/);

  // The launcher shows every familiar as a card (#7075), and that is all it
  // does: each card is a button that starts a chat only when pressed. What
  // this test exists for still holds: it chose nobody. No card is marked
  // current, and no composer is bound to a familiar.
  const cards = launch.getByRole("list", { name: "Familiars" }).getByRole("button", { name: /^Start a chat with / });
  await expect(cards).toHaveCount(2);
  await expect(launch.locator('[aria-current], [aria-pressed="true"], [aria-selected="true"]')).toHaveCount(0);

  // And no composer is sitting there already bound to one of them.
  await expect(page.getByTestId("chat-new-dashboard")).toHaveCount(0);
});

// The chat start page (#6846, #7075): familiar cards in one row, and a resume
// list with faces that opens and archives from each row.
test("the start page resumes and archives recent chats from their rows", async ({ page }) => {
  await seedWithoutActiveFamiliar(page);
  const archived: string[] = [];
  const at = (msAgo: number) => new Date(Date.now() - msAgo).toISOString();
  const sessions = [
    { id: "s-rail", title: "Rail refactor pairing", status: "completed", familiarId: "nova", project_root: "/repo/cave-starter", harness: "claude", archived_at: null, created_at: at(60_000), updated_at: at(60_000), attention: { state: "none", since: null, reason: null } },
    { id: "s-docs", title: "Docs pass", status: "completed", familiarId: "aster", project_root: "/repo/cave-starter", harness: "claude", archived_at: null, created_at: at(3_600_000), updated_at: at(3_600_000), attention: { state: "none", since: null, reason: null } },
  ];
  await page.route("**/api/sessions/list**", (route) =>
    route.fulfill({ json: { ok: true, sessions: sessions.filter((s) => !archived.includes(s.id)) } }),
  );
  await page.route("**/api/sessions/s-*", async (route) => {
    if (route.request().method() !== "PATCH") return route.fallback();
    const id = new URL(route.request().url()).pathname.split("/").pop() ?? "";
    if ((route.request().postDataJSON() as { archived?: boolean }).archived) archived.push(id);
    return route.fulfill({ json: { ok: true } });
  });
  await page.goto("/?mode=chat", { waitUntil: "domcontentloaded" });

  const launch = page.locator(".cave-launch");
  await expect(launch).toBeVisible({ timeout: 45_000 });
  const cards = launch.getByRole("list", { name: "Familiars" }).getByRole("button", { name: /^Start a chat with / });
  await expect(cards).toHaveCount(2);
  const [first, second] = [await cards.nth(0).boundingBox(), await cards.nth(1).boundingBox()];
  expect(Math.abs((first?.y ?? 0) - (second?.y ?? 1)), "the cards share one row").toBeLessThanOrEqual(1);
  // The familiar from the latest chat is marked on its card.
  await expect(launch.getByRole("button", { name: "Start a chat with Nova" })).toHaveAccessibleDescription(/Your latest chat/);

  const rows = launch.locator(".cave-launch__recent");
  await expect(rows).toHaveCount(2);
  const face = await rows.first().locator(".cave-launch__recent-face").boundingBox();
  expect(face?.width).toBeGreaterThanOrEqual(24);
  expect(face?.width).toBeLessThanOrEqual(28);

  await launch.getByRole("button", { name: "Archive “Docs pass”" }).click();
  await expect(rows).toHaveCount(1);
  await expect.poll(() => archived).toEqual(["s-docs"]);
  await expect(launch.getByRole("button", { name: "Open “Rail refactor pairing”" })).toBeVisible();
});
