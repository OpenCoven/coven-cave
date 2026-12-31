import { defineConfig, devices } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join } from "node:path";
import { resolvePort } from "./scripts/ports.mjs";
import { SOAK_PERFORMANCE_PROFILE } from "./tests/fixtures/soak-performance.ts";

// Playwright config — three viewport projects so the same specs in
// tests/mobile/ run against desktop AND two real mobile presets.
// Desktop hits the spec at 1280×720 (typical laptop); pixel-5 and
// iphone-13 use Playwright's bundled device descriptors so user-agent,
// viewport, devicePixelRatio, hasTouch, and isMobile all match the
// real device.
//
// CI builds and serves the production app: a long-lived Turbopack dev graph
// can abort while restoring evicted tasks (#6114). Local runs retain the dev
// server for quick iteration. Both are owned by `webServer`, so tests can run
// without a separate terminal. The port is fixed at the e2e
// entry of the shared contract (scripts/ports.mjs) so e2e runs collide
// neither with `pnpm dev` on 3000 nor with a packaged build on 3020.
//
// COVEN_CAVE_E2E=1 is set in the env so the daemon path can short-
// circuit to a deterministic test stub (today: no-op; tests that
// need a daemon should mock /api/*).

const PORT = resolvePort("e2e", process.env);
// The browser performance gates (stream, shell boot) always run the production
// server against an isolated state root their launcher created; a bare
// `playwright test` cannot opt into them.
const streamPerformance = process.env.CAVE_STREAM_PERFORMANCE === "1";
const shellPerformance = process.env.CAVE_SHELL_PERFORMANCE === "1";
const doctorPerformance = process.env.CAVE_DOCTOR_PERFORMANCE === "1";
const soakPerformance = process.env.CAVE_SOAK_PERFORMANCE === "1";
const journeyPerformance = process.env.CAVE_JOURNEY_PERFORMANCE === "1";
const browserPerformance = streamPerformance || shellPerformance || doctorPerformance || soakPerformance || journeyPerformance;
const performanceStateRoot = streamPerformance
  ? process.env.CAVE_STREAM_STATE_ROOT
  : shellPerformance
    ? process.env.CAVE_SHELL_STATE_ROOT
    : doctorPerformance
      ? process.env.CAVE_DOCTOR_STATE_ROOT
      : journeyPerformance
        ? process.env.CAVE_JOURNEY_STATE_ROOT
        : process.env.CAVE_SOAK_STATE_ROOT;
if (browserPerformance && (!performanceStateRoot || !isAbsolute(performanceStateRoot) || !existsSync(performanceStateRoot))) {
  throw new Error("Run the browser performance gates with pnpm performance:stream, pnpm performance:shell, pnpm performance:doctor, pnpm performance:soak or pnpm performance:journeys for isolated state");
}
// The soak lane's duration is its only input (#6347). The launcher validates
// it; a direct spec invocation is refused here rather than after the build.
const soakMinutes = soakPerformance ? Number(process.env.CAVE_SOAK_MINUTES) : 0;
if (soakPerformance && (!Number.isInteger(soakMinutes)
  || soakMinutes < SOAK_PERFORMANCE_PROFILE.minimumMinutes || soakMinutes > SOAK_PERFORMANCE_PROFILE.maximumMinutes)) {
  throw new Error(`Run the soak lane with pnpm performance:soak [--minutes N]; CAVE_SOAK_MINUTES must be an integer from ${SOAK_PERFORMANCE_PROFILE.minimumMinutes} to ${SOAK_PERFORMANCE_PROFILE.maximumMinutes}`);
}
const fixtureTmpRoot = browserPerformance ? performanceStateRoot! : tmpdir();
const productionE2E = !!process.env.CI || browserPerformance;
// Multi-shard CI workflows build `.next/standalone` once and pass
// `CAVE_E2E_SKIP_BUILD=1` to shards that already extracted that artifact.
const reusePrebuiltE2E = productionE2E && process.env.CAVE_E2E_SKIP_BUILD === "1";
const BASE_URL = `http://127.0.0.1:${PORT}`;
const E2E_RUN_ID = randomUUID();
const E2E_PROJECTS_PATH = join(fixtureTmpRoot, `cave-e2e-projects-${E2E_RUN_ID}.json`);
const E2E_QUEUE_PROJECT_PATH = join(fixtureTmpRoot, `cave-e2e-queue-project-${E2E_RUN_ID}.json`);
const E2E_PROJECT_PERMISSIONS_PATH = join(fixtureTmpRoot, `cave-e2e-project-permissions-${E2E_RUN_ID}.json`);
const fixtureUserHome = browserPerformance ? join(fixtureTmpRoot, "home") : join(fixtureTmpRoot, `cave-e2e-home-${E2E_RUN_ID}`);
if (!browserPerformance) mkdirSync(join(fixtureUserHome, ".coven"), { recursive: true });
const E2E_COVEN_HOME = join(fixtureTmpRoot, `cave-e2e-coven-${E2E_RUN_ID}`);
const E2E_CAVE_HOME = join(fixtureTmpRoot, `cave-e2e-cave-${E2E_RUN_ID}`);
const E2E_COVEN_SOCKET = join(fixtureTmpRoot, `cave-e2e-socket-${E2E_RUN_ID}.sock`);
const E2E_LOCAL_PEER_FIXTURE = "cave-e2e-local-peer-fixture";
const E2E_MOBILE_ACCESS_FIXTURE = "test-fixture";
const E2E_AGENTIC_RECOMMENDATIONS =
  process.env.NEXT_PUBLIC_CAVE_AGENTIC_RECOMMENDATIONS ?? "false";

const PERSISTED_SCREEN_SCALE_TEST = /persisted screen magnification scales the app without window scroll$/;
// Every `*-charts` spec runs on the phone projects as well (#6738): a chart
// moved onto the chart base has to be shown readable at phone width on the
// surface that draws it. Kept apart from MOBILE_SURFACE_SPECS, so a new chart
// spec needs no edit to that list.
const CHART_SURFACE_SPECS = /[a-z-]+-charts\.spec\.ts/;
// #6521: composer pre-fill rows must pass in WebKit too (the macOS app runs
// in WKWebView, whose undo grouping differs from Chromium's).
const COMPOSER_PREFILL_TESTS = /pre-fill into|undo no longer restores the earlier draft/;
const SETUP_FOCUS_VISIBILITY_TEST =
  /keeps setup (?:controls focus-visible|diagnostics focus contained) in WebKit$/;
const MOBILE_FOUNDATIONS_SPEC = /mobile\/foundations\.spec\.ts/;
// inbox-toast-chrome-clearance lives at the root rather than in tests/mobile/
// on purpose: the toast-over-chrome collision it guards exists at desktop
// widths too (cave-lcxc6), so it has to run on all three viewport projects —
// tests/mobile/ is excluded from the desktop project.
// composer-environment-popover joins it for the same reason (#5958): the
// branch chip's Environment popover opens at every width, and the phone
// cases (rest-state chips, 44px rows, viewport containment) only run there.
// history-state-restore joins too (#6442): browser Back must restore the page
// on phones as well as desktop. private-state-access joins too (#6451): the
// grant flags and Chat's Open projects action must work at phone width.
// chat-access-escape joins too (#6445): the access bar and refusal actions
// must work in the phone composer as well as on desktop.
// project-folder-confirm joins too (#6560): Chat's Confirm folder action must
// stay reachable in the wrapped error strip at phone width.
// chat-error-card joins too (#7062): the failure card must line up with the
// phone composer and keep full-size touch targets.
// chart-gallery joins too (#6733): every chart variant has to fit a 390px
// viewport without sideways scrolling, and the phone projects are the only
// ones that measure it.
// familiar-runtime-charts joins too (#6735): the runtime performance charts
// draw model names and figures in SVG, which does not wrap or clip itself, so
// they are measured at phone width as well. familiar-stat-band-charts joins
// for the same page's pulse chart and trust ring, which sit in the narrowest
// tiles the page has, and familiar-signal-charts for the Confidence panel's
// radar, whose side labels are the widest thing in it.
// projects-page joins too (#6811): the Projects page folds its columns by
// its own width, which only a phone-width run can measure.
// chat-archive-restore joins too (#7104): finding and restoring an archived
// chat has to work with a finger as well as a mouse.
// chat-model-replaced joins too (#7192): the notice sits right above the phone
// message box, and its buttons have to stay reachable there.
// interface-polish joins too (#7195): the squeezed header, clipped titles and
// small targets it guards only exist at phone width.
// chat-terminal, chat-files and chat-commit join too (#7104): the terminal must
// leave the phone message box usable, and a file's change and a commit's
// confirmation have to be readable and reachable there.
// chat-pdf-attachments joins too (#7352): a page has to fit a phone without
// scrolling sideways, and its zoom and close buttons have to be tappable.
const MOBILE_SURFACE_SPECS =
  /(?:mobile\/.*|projects-page|project-settings|chat-local-preview|composer-markdown-live|familiar-studio-layout|quiet-primary-buttons|new-chat-page|chart-gallery|familiar-runtime-charts|familiar-stat-band-charts|familiar-signal-charts|canvas-viewport|main-chat-handoff|inbox-toast-chrome-clearance|composer-environment-popover|history-state-restore|nav-history-order|chat-access-escape|chat-first-workspace|first-use-journey|private-state-access|chat-stops|chat-error-card|chat-model-replaced|marketplace-logos|marketplace-knowledge-pack|project-folder-confirm|signal-sweep-recovery|canonical-ui-consumer|marketplace-skill-builder|canonical-role-controls|weaves-controls|canonical-switch|canonical-file-picker|board-github-identity|x-publish-recovery|familiar-heal-cards|report-refresh|new-chat-launch|familiar-attachments|chat-pdf-attachments|chat-archive-restore|interface-polish|familiar-tabs|chat-terminal|chat-files|chat-commit|chat-labels|chat-speed|chat-tool-clarity)\.spec\.ts/;
// Not a `.spec.ts`, so no ordinary project's testMatch picks it up.
const WARMUP_SETUP = /warmup\.setup\.ts/;

// Most existing specs exercise an already-onboarded workspace. Seed that
// baseline explicitly now that chat/home correctly block an empty registry;
// first-project tests can still route /api/projects to an empty response.
writeFileSync(
  E2E_PROJECTS_PATH,
  JSON.stringify({
    version: 1,
    projects: [{
      id: "e2e-project",
      name: "E2E Project",
      root: process.cwd(),
      // This disposable baseline models an explicitly registered folder;
      // legacy confirmation is exercised by its own regression fixtures.
      rootRealpath: realpathSync.native(process.cwd()),
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    }],
  }),
);
writeFileSync(
  E2E_PROJECT_PERMISSIONS_PATH,
  JSON.stringify({
    version: 2,
    projectGrants: [{
      familiarId: "nova",
      projectId: "e2e-project",
      access: "write",
      source: "human",
      grantedAt: "2026-01-01T00:00:00.000Z",
    }],
    accessGroups: [],
    grantProposals: [],
    permissionAudit: [],
  }),
);
// Queue selection is a separate durable preference. Seed it alongside the
// existing project registry so dismissed-onboarding specs remain an already
// configured baseline; dedicated onboarding tests still mock no/stale-project
// responses explicitly.
writeFileSync(E2E_QUEUE_PROJECT_PATH, JSON.stringify({ version: 1, projectId: "e2e-project" }));
// Ordinary browser specs exercise an already-introduced installation. The
// dedicated journey spec overrides this API with fresh/interrupted state.
// Seed real durable progress rather than adding a production test bypass.
mkdirSync(E2E_CAVE_HOME, { recursive: true });
const firstFamiliarGate = process.env.CAVE_FIRST_FAMILIAR_E2E === "1";
// The pull-request suite runs desktop Chromium, the targeted WebKit/iPhone
// projects and only the chart specs on Pixel 5 and iPhone 13, so a chart PR
// still proves phone-width readability (#6738). The full phone projects run
// nightly, at release candidate and with the ci:full label (#6804), and when
// a pull request runs just the specs it changed (#6822). Unset keeps every
// project whole.
const phoneProjectsSetting = process.env.CAVE_E2E_PHONE_PROJECTS ?? "true";
if (phoneProjectsSetting !== "true" && phoneProjectsSetting !== "false") {
  throw new Error(`CAVE_E2E_PHONE_PROJECTS must be "true" or "false", got ${JSON.stringify(phoneProjectsSetting)}`);
}
const FULL_PHONE_PROJECTS = new Set(["pixel-5", "iphone-13"]);
const narrowPhoneProjects = phoneProjectsSetting === "false";
if (!firstFamiliarGate) writeFileSync(join(E2E_CAVE_HOME, "first-use.json"), JSON.stringify({
  version: 1, revision: 8, step: "complete", outcome: "plan",
  defaults: { projectId: "e2e-project", familiarIds: ["nova"], actingFamiliarId: "nova" },
  practice: { approvalHeld: true, stopped: true, retried: true, verified: true },
  completedAt: "2026-01-01T00:00:00.000Z",
}));

export default defineConfig({
  testDir: "./tests",
  fullyParallel: true,
  // The global timeout covers the production build (the server readiness
  // budget is 20 minutes) plus the measurement. The shell gate runs two modes
  // of up to 15 minutes each; the doctor gate's worst case is 100 trials at
  // the 6 s ceiling plus the route's termination grace (about 12 minutes); the
  // stream gate's two patterns fit its original 20 minutes; the soak lane runs
  // for its requested minutes after the build (#6347).
  // The journey gate runs twelve journey-viewport pairs of ten trials each.
  globalTimeout: soakPerformance
    ? (soakMinutes + 35) * 60_000
    : journeyPerformance ? 90 * 60_000
    : shellPerformance || doctorPerformance ? 35 * 60_000 : streamPerformance ? 20 * 60_000 : undefined,
  forbidOnly: !!process.env.CI,
  // Retry once everywhere: the dev server compiles routes on first hit, so under
  // parallel load a cold route can exceed a test's timeout on the first try and
  // pass once warm. A genuinely broken spec still fails both attempts.
  retries: 1,
  workers: process.env.CI ? 2 : undefined,
  // The webServer is `next dev`, which compiles routes on demand; under parallel
  // load the first interactive paint can run past Playwright's 30s default. Give
  // each test 60s so a busy machine doesn't read slow-compile as a real failure.
  timeout: 60_000,
  reporter: process.env.CI ? "github" : "list",
  use: {
    baseURL: BASE_URL,
    trace: "on-first-retry",
    // next dev has no outer server.ts TCP peer stamper. Give ordinary E2E
    // pages the equivalent deterministic local-peer proof; the paired-mobile
    // boundary spec deliberately overrides it with an invalid value and a
    // synthetic mobile credential so proxy.ts owns the ingress marker.
    extraHTTPHeaders: {
      "x-coven-cave-local-peer": E2E_LOCAL_PEER_FIXTURE,
      // COVEN_CAVE_ACCESS_TOKEN is armed on the webServer, so it is armed for
      // EVERY project — and since loopback stopped counting as identity
      // (cave-ruw4z), every e2e client is an access-gated client. The
      // local-peer stamp marks a request direct rather than forwarded, which
      // is routing, not a credential.
      //
      // Scoping this to only the mutating `preferences-*` chain was wrong and
      // failed loudly: every other project's page loads sat on the gate for
      // their full 45s timeout, and the job was cancelled at ~63 minutes.
      // The paired-mobile boundary spec still owns its own ingress, because it
      // overrides `extraHTTPHeaders` wholesale rather than inheriting this.
      authorization: `Bearer ${E2E_MOBILE_ACCESS_FIXTURE}`,
    },
  },
  projects: ([
    // Canonical preferences are process-wide rather than browser-origin state.
    // Run the one mutating persistence case in an explicit chain, restore its
    // prior value, then release the normal fully-parallel projects. This keeps
    // the desktop/Chromium-mobile/WebKit coverage without leaking scale=125
    // into unrelated tests or racing another project's cleanup.
    // Under `next dev` a `next/dynamic` chunk is COMPILED on first open, so the
    // first test to open a lazy surface pays that cold compile inside its own
    // assertion budget — 28.3s cold vs 2-3s warm, against 30s timeouts, which
    // is exactly why keyboard-shortcuts and task-work-fit rotated between
    // "flaky" and "failed" on CI (cave-ct2k7). Pay it once here instead.
    {
      name: "warmup",
      testMatch: WARMUP_SETUP,
      use: { ...devices["Desktop Chrome"] },
    },
    {
      name: "preferences-desktop",
      dependencies: ["warmup"],
      testMatch: MOBILE_FOUNDATIONS_SPEC,
      grep: PERSISTED_SCREEN_SCALE_TEST,
      use: { ...devices["Desktop Chrome"] },
    },
    {
      name: "preferences-pixel-5",
      dependencies: ["preferences-desktop"],
      testMatch: MOBILE_FOUNDATIONS_SPEC,
      grep: PERSISTED_SCREEN_SCALE_TEST,
      use: { ...devices["Pixel 5"] },
    },
    {
      name: "preferences-iphone-13",
      dependencies: ["preferences-pixel-5"],
      testMatch: MOBILE_FOUNDATIONS_SPEC,
      grep: PERSISTED_SCREEN_SCALE_TEST,
      use: { ...devices["iPhone 13"] },
    },
    {
      name: "desktop",
      dependencies: ["preferences-iphone-13"],
      testMatch: firstFamiliarGate ? /first-familiar\.gate\.ts/ : /.*\.spec\.ts/,
      // tests/mobile/** belongs to the pixel-5 and iphone-13 projects below.
      // Without this, `/.*\.spec\.ts/` also matches them and every mobile spec
      // runs a THIRD time under Desktop Chrome. That was survivable only while
      // mobile specs happened to be viewport-agnostic; the first one that
      // genuinely is not (tests/mobile/workspace-half-split.spec.ts, asserting
      // the container-width tab fallback) fails all 22 of its cases there and
      // burns ~4.5 minutes locally. Doubled by `retries: 1` and multiplied on
      // CI's slower runners, that is what pushed the job past its 60-minute cap
      // so every PR reported a bare "cancelled" with no failing test (cave-3wmla).
      //
      // Anchor on the `tests/mobile/` SEGMENT, not a bare `mobile/`: Playwright
      // matches testIgnore against the ABSOLUTE path, so a loose pattern also
      // matches any checkout whose own directory contains "mobile" — a worktree
      // named `…-ignores-mobile` silently ignored EVERY desktop spec and the
      // project collected 0 tests. That would still have looked green on CI,
      // whose runner path has no such segment.
      testIgnore: /[\\/]tests[\\/]mobile[\\/]/,
      grepInvert: PERSISTED_SCREEN_SCALE_TEST,
      use: { ...devices["Desktop Chrome"] },
    },
    {
      name: "shared-overlay-iphone",
      dependencies: ["preferences-iphone-13"],
      testMatch: /(?:chat-activity-acceptance|chat-sidebar-nav|code-rail-sheet)\.spec\.ts/,
      grep: /reasoning toggle during streaming|sheet closes from its own header|backdrop closes it|pending broadcast/,
      use: { ...devices["iPhone 13"] },
    },
    {
      name: "canonical-terminal-iphone",
      dependencies: ["preferences-iphone-13"],
      testMatch: /code-desk\.spec\.ts/,
      grep: /terminal toolbar preserves touch targets/,
      use: { ...devices["iPhone 13"] },
    },
    {
      name: "canonical-checkbox-iphone",
      dependencies: ["preferences-iphone-13"],
      testMatch: /(?:canonical-checkbox|device-access|projects-access|first-use-journey|signal-sweep-recovery|familiar-studio-destinations|marketplace-crafts)\.spec\.ts/,
      grep: /@canonical-checkbox/,
      use: { ...devices["iPhone 13"] },
    },
    {
      name: "canonical-files-iphone",
      dependencies: ["preferences-iphone-13"],
      use: { ...devices["iPhone 13"] },
      testMatch: /familiar-studio-destinations\.spec\.ts/,
      grep: /@canonical-file-picker/,
    },
    {
      name: "automations-webkit",
      dependencies: ["preferences-iphone-13"],
      testMatch: /automations-occurrence-reader\.spec\.ts/,
      use: { ...devices["Desktop Safari"] },
    },
    {
      name: "voice-webkit",
      dependencies: ["preferences-iphone-13"],
      testMatch: /voice-call\.spec\.ts/,
      use: { ...devices["Desktop Safari"] },
    },
    {
      name: "canonical-search-iphone",
      dependencies: ["preferences-iphone-13"],
      testMatch: /(?:projects-access|command-palette-reliability|memories-scale|search-field-layout|chat-sessions-surface|chat-composer-access)\.spec\.ts/,
      grep: /@canonical-search/,
      use: { ...devices["iPhone 13"] },
    },
    {
      name: "composer-options-iphone",
      dependencies: ["preferences-iphone-13"],
      testMatch: /(?:chat-composer-access|composer-runtime-chip|chat-response-output|chat-ui-block|github-chat-cards)\.spec\.ts/,
      grep: /@composer-options|@chat-feedback|@composer-submit|@canonical-review-picker/,
      use: { ...devices["iPhone 13"] },
    },
    {
      name: "canonical-dialog-iphone",
      dependencies: ["preferences-iphone-13"],
      testMatch: /(?:image-carousel-fill|marketplace-crafts)\.spec\.ts/,
      grep: /@canonical-dialog/,
      use: { ...devices["iPhone 13"] },
    },
    {
      name: "composer-prefill-webkit",
      dependencies: ["preferences-iphone-13"],
      testMatch: /chat-ui-block\.spec\.ts/,
      grep: COMPOSER_PREFILL_TESTS,
      use: { ...devices["Desktop Safari"] },
    },
    {
      name: "setup-focus-webkit",
      dependencies: ["preferences-iphone-13"],
      testMatch: /onboarding-wizard\.spec\.ts/,
      grep: SETUP_FOCUS_VISIBILITY_TEST,
      use: { ...devices["Desktop Safari"] },
    },
    {
      name: "pixel-5",
      dependencies: ["preferences-iphone-13"],
      testMatch: [MOBILE_SURFACE_SPECS, CHART_SURFACE_SPECS],
      grepInvert: PERSISTED_SCREEN_SCALE_TEST,
      use: { ...devices["Pixel 5"] },
    },
    {
      name: "iphone-13",
      dependencies: ["preferences-iphone-13"],
      testMatch: [MOBILE_SURFACE_SPECS, CHART_SURFACE_SPECS],
      grepInvert: PERSISTED_SCREEN_SCALE_TEST,
      use: { ...devices["iPhone 13"] },
    },
    {
      // Keep a tablet-width check for upgrades from the former Chat drawer.
      name: "tablet",
      dependencies: ["preferences-iphone-13"],
      testMatch: /main-chat-handoff\.spec\.ts/,
      grep: /@canonical-chat-handoff/,
      use: { ...devices["iPad Mini"] },
    },
  ]).map((project) =>
    narrowPhoneProjects && FULL_PHONE_PROJECTS.has(project.name)
      ? { ...project, testMatch: CHART_SURFACE_SPECS }
      : project,
  ),
  webServer: {
    command: productionE2E
      ? reusePrebuiltE2E
        ? `node scripts/start-playwright-production.mjs ${PORT}`
        : `pnpm build && node scripts/start-playwright-production.mjs ${PORT}`
      : `pnpm exec next dev -H 127.0.0.1 -p ${PORT}`,
    url: BASE_URL,
    stdout: productionE2E ? "pipe" : "ignore",
    // The availability probe waits on the FIRST dev compile of "/", which can
    // run past two minutes on a loaded machine (observed 2m51s cold /
    // 1m51s warm on 2026-07-19); 120s read slow-compile as a dead server.
    // CI readiness includes the full production build and its budget/trace
    // gates. This does not increase any browser test or assertion timeout.
    timeout: productionE2E ? 1_200_000 : 240_000,
    // Preference tests mutate the canonical app-owned store. Never attach them
    // to an arbitrary server that may be using the developer's real ~/.coven.
    reuseExistingServer: false,
    env: {
      HOME: fixtureUserHome,
      USERPROFILE: fixtureUserHome,
      ...(browserPerformance ? {
        XDG_CONFIG_HOME: join(fixtureTmpRoot, "config"),
        XDG_CACHE_HOME: join(fixtureTmpRoot, "cache"),
        XDG_DATA_HOME: join(fixtureTmpRoot, "data"),
        COVEN_CAVE_ENV_FILE: join(fixtureTmpRoot, "cave.env"),
        COVEN_VAULT_FILE: join(fixtureTmpRoot, "vault.yaml"),
        COVEN_GITHUB_SUBSCRIPTIONS_PATH: join(fixtureTmpRoot, "subscriptions.json"),
        COVEN_RESEARCH_ENABLED: "0",
      } : {}),
      COVEN_CAVE_E2E: "1",
      // The existing suite covers every registered room, as next dev did.
      // Keep that explicit in fixture builds; released apps keep their allowlist.
      // Only the stream benchmark may measure another visibility (#6338); its
      // runner validates CAVE_STREAM_ROOMS and records it with the evidence.
      NEXT_PUBLIC_CAVE_ROOMS: (streamPerformance && process.env.CAVE_STREAM_ROOMS) || "all",
      // Local dev-mode E2E only; the CI production server has no compiler.
      // Full Turbopack eviction only runs after a filesystem-cache snapshot.
      // Next 16.3's own eviction fixture removes the minimum active window and
      // shortens the idle checkpoint so a cold multi-surface compile can be
      // persisted and reclaimed before the next one. Without these timings,
      // shard 3 reached 19.67 GiB across next-server and its compiler children
      // before the first eviction; with them it repeatedly reclaimed at a
      // 12.70 GiB combined peak and completed all 51 tests.
      TURBO_ENGINE_SNAPSHOT_IDLE_TIMEOUT_MILLIS: "1000",
      TURBO_ENGINE_SNAPSHOT_MIN_ACTIVE_TIME_MILLIS: "0",
      // Crafts stay hidden in production by default. Their dedicated E2E
      // specs exercise the explicitly enabled surface through this fixture.
      NEXT_PUBLIC_CAVE_CRAFTS: "1",
      // Agentic recommendations stay disabled by default. Their E2E journeys
      // require an explicit NEXT_PUBLIC_CAVE_AGENTIC_RECOMMENDATIONS=1 opt-in,
      // so ordinary browser coverage exercises the production-safe default.
      NEXT_PUBLIC_CAVE_AGENTIC_RECOMMENDATIONS: E2E_AGENTIC_RECOMMENDATIONS,
      // Keep app-owned preferences and backdrop bytes out of the developer's
      // real ~/.coven directory. A per-config UUID prevents concurrent runs or
      // later PID reuse from sharing stale state while remaining stable for
      // every request in this run.
      COVEN_PREFERENCES_PATH: join(fixtureTmpRoot, `cave-e2e-preferences-${E2E_RUN_ID}.json`),
      // Route every remaining server-side home/socket lookup into this run's
      // synthetic state. Targeted browser routes mock memory payloads, but
      // project dependencies and shell boot probes must also never inspect a
      // maintainer's genuine Coven/Cave homes.
      COVEN_HOME: E2E_COVEN_HOME,
      COVEN_CAVE_HOME: E2E_CAVE_HOME,
      COVEN_SOCKET: E2E_COVEN_SOCKET,
      COVEN_CAVE_LOCAL_PEER_SECRET: E2E_LOCAL_PEER_FIXTURE,
      COVEN_CAVE_ACCESS_TOKEN: E2E_MOBILE_ACCESS_FIXTURE,
      CAVE_PROJECTS_PATH_OVERRIDE: E2E_PROJECTS_PATH,
      CAVE_PROJECT_PERMISSIONS_PATH_OVERRIDE: E2E_PROJECT_PERMISSIONS_PATH,
      CAVE_QUEUE_PROJECT_PATH_OVERRIDE: E2E_QUEUE_PROJECT_PATH,
      COVEN_BACKDROP_PATH: join(fixtureTmpRoot, `cave-e2e-backdrop-${E2E_RUN_ID}.jpg`),
      COVEN_THEME_PATH: join(fixtureTmpRoot, `cave-e2e-theme-${E2E_RUN_ID}.json`),
    },
  },
});
