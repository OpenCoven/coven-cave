import { expect, test, type Page, type Route } from "@playwright/test";
import { shellSearchEntry } from "./fixtures/chat-filter";

const BOUNDARIES = {
  credentials:
    "Provider sign-in is deferred until you first use a familiar that needs it.",
  elevation:
    "Setup writes only to your user account and never asks for an administrator password.",
  git: "Git is optional. Install it later only when you want project and Queue features.",
};

type StageStatus = "pending" | "running" | "complete" | "skipped" | "failed";

type SetupDiagnostics = {
  version: 1;
  capturedAt: string;
  stage: "core-tools" | "workspace" | "daemon";
  code: string;
  summary: string;
  nextStep: string;
  environment: {
    appVersion: string;
    platform: "win32" | "darwin" | "linux" | "unsupported";
    architecture: "x64" | "arm64" | "other";
  };
  applicationData: {
    displayLocation: "Cave application data";
    exists: boolean | null;
    writeProbe: "passed" | "failed" | "not_run";
  };
  components: {
    managedNode: string;
    covenCli: string;
    localService: string;
  };
  installer?: {
    target: "managed-node" | "coven-cli";
    status: "idle" | "running" | "done" | "busy" | "unavailable";
    elapsedMs: number | null;
    exitCode: number | null;
    outputTail: string[];
  };
};

type BootstrapState = {
  confirmed: boolean;
  complete: boolean;
  needsSetup: boolean;
  status: "idle" | "running" | "failed" | "complete";
  activeStage: "core-tools" | "workspace" | "daemon" | null;
  stages: Array<{
    id: "core-tools" | "workspace" | "daemon";
    label: string;
    status: StageStatus;
    detail: string;
  }>;
  failure: null | {
    stage: "core-tools" | "workspace" | "daemon";
    stageLabel: string;
    message: string;
    recoveryLabel: "Retry setup";
    code?: string;
    diagnostics?: SetupDiagnostics;
  };
};

const DIAGNOSTICS: SetupDiagnostics = {
  version: 1,
  capturedAt: "2026-08-10T12:34:56.000Z",
  stage: "core-tools",
  code: "download_failed",
  summary: "Cave couldn’t download its local components.",
  nextStep: "Check your connection, then retry setup.",
  environment: {
    appVersion: "1.4.2",
    platform: "linux",
    architecture: "x64",
  },
  applicationData: {
    displayLocation: "Cave application data",
    exists: true,
    writeProbe: "passed",
  },
  components: {
    managedNode: "missing",
    covenCli: "missing",
    localService: "not_checked",
  },
  installer: {
    target: "managed-node",
    status: "done",
    elapsedMs: 431,
    exitCode: 1,
    outputTail: [
      "Managed Node installer: starting verified setup.",
      "Download failed with EAI_AGAIN at [local path omitted]",
    ],
  },
};

function state(overrides: Partial<BootstrapState> = {}): BootstrapState {
  return {
    confirmed: false,
    complete: false,
    needsSetup: true,
    status: "idle",
    activeStage: null,
    stages: [
      {
        id: "core-tools",
        label: "Prepare local components",
        status: "pending",
        detail:
          "Cave will check its private Node.js and npm runtime, then verify the Coven CLI.",
      },
      {
        id: "workspace",
        label: "Create Cave defaults",
        status: "pending",
        detail:
          "Waiting for local components. Cave will then create user-scoped folders and defaults.",
      },
      {
        id: "daemon",
        label: "Start local services",
        status: "pending",
        detail:
          "Waiting for setup. Cave will check the local service and start it only when needed.",
      },
    ],
    failure: null,
    ...overrides,
  };
}

function payload(value: BootstrapState) {
  return {
    ok: true,
    version: 1,
    updatedAt: "2026-08-09T00:00:00.000Z",
    boundaries: BOUNDARIES,
    ...value,
  };
}

async function baseRoutes(page: Page) {
  await page.route("**/api/familiars**", (route) =>
    route.fulfill({ json: { ok: true, familiars: [] } }),
  );
  await page.route("**/api/sessions/list**", (route) =>
    route.fulfill({ json: { ok: true, sessions: [] } }),
  );
}

async function gotoApp(
  page: Page,
  handler: (route: Route) => Promise<unknown> | unknown,
  options?: { dismissed?: boolean; openOnboarding?: boolean },
) {
  await baseRoutes(page);
  await page.route("**/api/onboarding/bootstrap**", handler);
  if (options?.dismissed) {
    await page.addInitScript(() => {
      window.localStorage.setItem("cave:onboarding:dismissed", "1");
    });
  }
  // The root route resolves bootstrap state on the server, before Playwright
  // can intercept its client API route. Seed the server-readable dismissal for
  // these shared-overlay interaction tests, then use the supported manual-open
  // bridge below. The startup gate itself is covered by the focused app test.
  await page.goto("/");
  await page.context().addCookies([
    {
      name: "cave_onboarding_dismissed",
      value: "1",
      url: page.url(),
    },
  ]);
  await page.goto("/");
  // Startup state is now resolved by the server before this browser can
  // intercept API requests. These interaction tests exercise the shared
  // overlay through the Workspace's supported manual-open bridge; the server
  // startup/hydration contract is covered by the focused app test.
  if (options?.openOnboarding !== false) {
    await shellSearchEntry(page).waitFor({
      state: "visible",
      timeout: 30_000,
    });
    // The search surface paints before Workspace installs the bridge listener.
    // Re-dispatch until that listener has opened the shared overlay.
    await expect
      .poll(async () => {
        await page.evaluate(() => {
          window.dispatchEvent(new Event("cave:onboarding-open"));
        });
        return await setup(page).count();
      }, { timeout: 30_000 })
      .toBeGreaterThan(0);
  }
}

const setup = (page: Page) => page.getByRole("dialog", { name: "Set up Cave" });

test.describe("onboarding bootstrap", () => {
  test("completed local setup hands off without duplicating runtime installation", async ({ page }) => {
    const complete = state({ confirmed: true, complete: true, needsSetup: false, status: "complete",
      stages: state().stages.map((stage) => ({ ...stage, status: "complete", detail: "Ready." })) });
    let installPosts = 0;
    await page.route("**/api/harnesses**", (route) => route.fulfill({ json: { ok: true, harnesses: [] } }));
    await page.route("**/api/onboarding/install**", (route) => {
      if (route.request().method() === "POST") installPosts += 1;
      return route.fulfill({ json: { status: "idle", npmBusy: false } });
    });
    await gotoApp(page, (route) => route.fulfill({ json: payload(complete) }));
    const dialog = setup(page);
    await expect(dialog.getByRole("region", { name: "Chat runtime" })).toHaveCount(0);
    await expect(dialog.getByRole("button", { name: "Open Cave", exact: true })).toBeVisible();
    expect(installPosts).toBe(0);
    await dialog.getByRole("button", { name: "Open Cave", exact: true }).click();
    await expect(dialog).toHaveCount(0);
  });

  test("auto-opens on first run and traps keyboard focus", async ({ page }) => {
    await gotoApp(page, (route) => route.fulfill({ json: payload(state()) }));
    await expect(setup(page)).toBeVisible({ timeout: 30_000 });
    await expect(
      setup(page).getByRole("button", { name: "Set up Cave", exact: true }),
    ).toBeVisible();

    await page.waitForTimeout(1_000);
    for (let index = 0; index < 6; index += 1) {
      await page.keyboard.press("Tab");
      const inDialog = await page.evaluate(() =>
        Boolean(
          document.activeElement?.closest(
            '[role="dialog"][aria-label="Set up Cave"]',
          ),
        ),
      );
      expect(inDialog).toBe(true);
    }
  });

  test("keeps setup controls focus-visible in WebKit", async ({
    page,
    browserName,
  }) => {
    await gotoApp(page, (route) => route.fulfill({ json: payload(state()) }));
    const dialog = setup(page);
    await expect(dialog).toBeVisible({ timeout: 30_000 });
    await dialog.focus();
    await page.keyboard.press(browserName === "webkit" ? "Alt+Tab" : "Tab");

    const focused = dialog.locator(":focus");
    await expect(focused).toHaveCount(1);
    const focusStyle = await focused.evaluate((element) => {
      const style = getComputedStyle(element);
      return {
        visible: element.matches(":focus-visible"),
        outlineStyle: style.outlineStyle,
        outlineWidth: Number.parseFloat(style.outlineWidth),
      };
    });
    expect(focusStyle.visible).toBe(true);
    expect(focusStyle.outlineStyle).toBe("solid");
    expect(focusStyle.outlineWidth).toBeGreaterThan(0);
  });

  test("keeps setup diagnostics focus contained in WebKit", async ({ page }) => {
    const failed = state({
      confirmed: true,
      status: "failed",
      activeStage: "core-tools",
      failure: {
        stage: "core-tools",
        stageLabel: "Prepare local components",
        message: DIAGNOSTICS.summary,
        recoveryLabel: "Retry setup",
        code: DIAGNOSTICS.code,
        diagnostics: DIAGNOSTICS,
      },
    });
    await gotoApp(page, (route) => route.fulfill({ json: payload(failed) }), {
      dismissed: true,
    });

    const trigger = setup(page).getByRole("button", { name: "View diagnostics" });
    await trigger.click();
    const modal = page.getByRole("dialog", { name: /Setup diagnostics/ });
    await expect(modal.locator(":focus")).toHaveCount(1);
    await page.keyboard.press("Tab");
    await expect(modal.locator(":focus")).toHaveCount(1);
    await page.keyboard.press("Escape");
    await expect(modal).toHaveCount(0);
    await expect(trigger).toBeFocused();
  });

  test("one confirmation starts a visible serialized stage flow", async ({
    page,
  }) => {
    let current = state();
    let confirmations = 0;
    await gotoApp(page, async (route) => {
      if (route.request().method() === "POST") {
        confirmations += 1;
        current = state({
          confirmed: true,
          status: "running",
          activeStage: "core-tools",
          stages: [
            {
              id: "core-tools",
              label: "Prepare local components",
              status: "running",
              detail: "Preparing Cave’s private Node.js and npm runtime…",
            },
            ...state().stages.slice(1),
          ],
        });
      }
      await route.fulfill({ json: payload(current) });
    });

    const dialog = setup(page);
    await dialog.getByRole("button", { name: "Set up Cave", exact: true }).click();
    await expect(dialog.getByText("Preparing Cave’s private Node.js and npm runtime…")).toBeVisible();
    await expect(dialog.locator('[aria-current="step"]')).toContainText(
      "Prepare local components",
    );
    await expect.poll(() => confirmations).toBe(1);

    await expect(dialog.getByText(/private Node\.js and npm runtime/)).toBeVisible();
    await expect(dialog.getByText(/few minutes/)).toHaveCount(0);
    await expect(dialog.getByText(/Next, Cave checks your defaults, then checks the local service/)).toBeVisible();
    await expect(dialog.getByText(/Waiting for local components/)).toBeVisible();
    await expect(dialog.getByText(/Provider sign-in is deferred/)).toBeVisible();
    await expect(dialog.getByText(/never asks for an administrator password/)).toBeVisible();
    await expect(dialog.getByText(/Git is optional/)).toBeVisible();
  });

  test("names the blocked stage and offers one recovery action", async ({
    page,
  }) => {
    let retries = 0;
    const failed = state({
      confirmed: true,
      status: "failed",
      activeStage: "workspace",
      stages: state().stages.map((stage) =>
        stage.id === "workspace"
          ? {
              ...stage,
              status: "failed",
              detail:
                "Setup stopped at Create Cave defaults. Check that ~/.coven is writable, then retry setup.",
            }
          : stage.id === "core-tools"
            ? { ...stage, status: "complete", detail: "Local components are ready." }
            : stage,
      ),
      failure: {
        stage: "workspace",
        stageLabel: "Create Cave defaults",
        message:
          "Setup stopped at Create Cave defaults. Check that ~/.coven is writable, then retry setup.",
        recoveryLabel: "Retry setup",
      },
    });
    await gotoApp(
      page,
      async (route) => {
        if (route.request().method() === "POST") retries += 1;
        await route.fulfill({ json: payload(failed) });
      },
      { dismissed: true },
    );

    const alert = setup(page).getByRole("alert");
    await expect(alert).toContainText("Create Cave defaults is blocked");
    await expect(alert.getByRole("button", { name: "Retry setup" })).toHaveCount(1);
    await expect(alert.getByRole("button", { name: "View diagnostics" })).toHaveCount(0);
    await alert.getByRole("button", { name: "Retry setup" }).click();
    await expect.poll(() => retries).toBe(1);
  });

  test("opens selectable setup diagnostics without resuming installation and returns focus", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 360, height: 640 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "clipboard", {
        configurable: true,
        value: {
          writeText: async (text: string) => {
            window.sessionStorage.setItem("copied-setup-diagnostics", text);
          },
        },
      });
    });
    let posts = 0;
    const failed = state({
      confirmed: true,
      status: "failed",
      activeStage: "core-tools",
      stages: state().stages.map((stage) =>
        stage.id === "core-tools"
          ? {
              ...stage,
              status: "failed",
              detail: `Setup stopped at Prepare local components. ${DIAGNOSTICS.summary} ${DIAGNOSTICS.nextStep}`,
            }
          : stage,
      ),
      failure: {
        stage: "core-tools",
        stageLabel: "Prepare local components",
        message: `Setup stopped at Prepare local components. ${DIAGNOSTICS.summary} ${DIAGNOSTICS.nextStep}`,
        recoveryLabel: "Retry setup",
        code: DIAGNOSTICS.code,
        diagnostics: DIAGNOSTICS,
      },
    });
    await gotoApp(
      page,
      async (route) => {
        if (route.request().method() === "POST") posts += 1;
        await route.fulfill({ json: payload(failed) });
      },
      { dismissed: true },
    );

    const outer = setup(page);
    const trigger = outer.getByRole("button", { name: "View diagnostics" });
    await expect(trigger).toBeVisible({ timeout: 30_000 });
    await trigger.click();
    expect(posts).toBe(0);

    const modal = page.getByRole("dialog", { name: /Setup diagnostics/ });
    await expect(modal).toBeVisible();
    await expect(modal).toContainText(DIAGNOSTICS.summary);
    await expect(modal).toContainText(DIAGNOSTICS.nextStep);
    await expect(modal.getByText("Missing", { exact: true })).toHaveCount(2);
    await expect(modal).toHaveCSS("animation-name", "none");
    await modal.getByRole("button", { name: "Close", exact: true }).last().click();
    await expect(modal).toHaveCount(0);
    await expect(trigger).toBeFocused();
    await trigger.click();
    await expect(modal).toBeVisible();
    expect(posts).toBe(0);
    const bounds = await modal.boundingBox();
    expect(bounds).not.toBeNull();
    expect(bounds!.x).toBeGreaterThanOrEqual(0);
    expect(bounds!.y).toBeGreaterThanOrEqual(0);
    expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(360);
    expect(bounds!.y + bounds!.height).toBeLessThanOrEqual(640);
    await expect(modal.getByText("download_failed", { exact: true })).toBeVisible();
    await expect(modal.getByText("Passed at capture time", { exact: true })).toBeVisible();
    await expect(modal.getByText("Managed Node.js", { exact: true })).toBeVisible();
    await expect(modal.getByText("Coven CLI", { exact: true })).toBeVisible();
    await expect(modal.getByText("Not checked", { exact: true })).toBeVisible();

    const focusedInside = await page.evaluate(() =>
      Boolean(document.activeElement?.closest('[role="dialog"][aria-describedby]')),
    );
    expect(focusedInside).toBe(true);
    for (let index = 0; index < 5; index += 1) {
      await page.keyboard.press("Tab");
      expect(
        await page.evaluate(() =>
          Boolean(document.activeElement?.closest('[role="dialog"][aria-describedby]')),
        ),
      ).toBe(true);
    }

    await modal.getByText("Sanitized installer output").click();
    const output = modal.getByText(/Download failed with EAI_AGAIN/);
    await expect(output).toBeVisible();
    expect(
      await output.evaluate((element) => getComputedStyle(element).userSelect),
    ).not.toBe("none");

    await modal.getByRole("button", { name: "Copy diagnostics" }).click();
    await expect(modal.getByText("Diagnostics copied.")).toBeVisible();
    const copied = await page.evaluate(() =>
      window.sessionStorage.getItem("copied-setup-diagnostics"),
    );
    expect(copied).toContain("Failure code: download_failed");
    expect(copied).toContain("EAI_AGAIN");
    expect(copied).not.toContain("/home/");

    await page.keyboard.press("Escape");
    await expect(modal).toHaveCount(0);
    await expect(outer).toBeVisible();
    await expect(trigger).toBeFocused();
    expect(posts).toBe(0);

    await outer.getByRole("button", { name: "Retry setup" }).click();
    await expect.poll(() => posts).toBe(1);
  });

  test("reports clipboard failure without hiding Retry", async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "clipboard", {
        configurable: true,
        value: { writeText: async () => Promise.reject(new Error("denied")) },
      });
      Object.defineProperty(document, "execCommand", {
        configurable: true,
        value: () => false,
      });
    });
    const failed = state({
      confirmed: true,
      status: "failed",
      activeStage: "core-tools",
      failure: {
        stage: "core-tools",
        stageLabel: "Prepare local components",
        message: DIAGNOSTICS.summary,
        recoveryLabel: "Retry setup",
        code: DIAGNOSTICS.code,
        diagnostics: DIAGNOSTICS,
      },
    });
    await gotoApp(page, (route) => route.fulfill({ json: payload(failed) }), {
      dismissed: true,
    });

    const outer = setup(page);
    await outer.getByRole("button", { name: "View diagnostics" }).click();
    const modal = page.getByRole("dialog", { name: /Setup diagnostics/ });
    await modal.getByRole("button", { name: "Copy diagnostics" }).click();
    await expect(modal.getByText(/Couldn’t copy diagnostics/)).toBeVisible();
    await expect(
      page.locator('[aria-label="Set up Cave"] button', { hasText: "Retry setup" }),
    ).toHaveCount(1);
  });

  test("keeps the legacy copy fallback inside setup diagnostics", async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "clipboard", {
        configurable: true,
        value: undefined,
      });
      Object.defineProperty(document, "execCommand", {
        configurable: true,
        value: () => true,
      });
    });
    const failed = state({
      confirmed: true,
      status: "failed",
      activeStage: "core-tools",
      failure: {
        stage: "core-tools",
        stageLabel: "Prepare local components",
        message: DIAGNOSTICS.summary,
        recoveryLabel: "Retry setup",
        code: DIAGNOSTICS.code,
        diagnostics: DIAGNOSTICS,
      },
    });
    await gotoApp(page, (route) => route.fulfill({ json: payload(failed) }), {
      dismissed: true,
    });

    await setup(page).getByRole("button", { name: "View diagnostics" }).click();
    const modal = page.getByRole("dialog", { name: /Setup diagnostics/ });
    const copy = modal.getByRole("button", { name: "Copy diagnostics" });
    await copy.click();

    await expect(modal.getByText("Diagnostics copied.")).toBeVisible();
    await expect(modal.getByRole("button", { name: "Copied" })).toBeFocused();
    expect(
      await page.evaluate(() =>
        Boolean(document.activeElement?.closest('[role="dialog"][aria-describedby]')),
      ),
    ).toBe(true);
  });

  test("explains what a local-components failure did and did not do", async ({
    page,
  }) => {
    const failed = state({
      confirmed: true,
      status: "failed",
      activeStage: "core-tools",
      stages: state().stages.map((stage) =>
        stage.id === "core-tools"
          ? {
              ...stage,
              status: "failed",
              detail: "Setup stopped at Prepare local components. Cave couldn’t prepare its private Node.js and npm runtime.",
            }
          : stage,
      ),
      failure: {
        stage: "core-tools",
        stageLabel: "Prepare local components",
        message: "Setup stopped at Prepare local components. Cave couldn’t prepare its private Node.js and npm runtime. No Cave defaults were created. Retry setup; if it happens again, restart Cave and try once more.",
        recoveryLabel: "Retry setup",
      },
    });
    await gotoApp(page, (route) => route.fulfill({ json: payload(failed) }), {
      dismissed: true,
    });

    const alert = setup(page).getByRole("alert");
    await expect(alert).toContainText("No Cave defaults were created.");
    await expect(alert).toContainText(
      "It does not create Cave defaults or start a familiar runtime.",
    );
  });

  test("skips onboarding when an existing setup is already ready", async ({
    page,
  }) => {
    const complete = state({
      complete: true,
      needsSetup: false,
      status: "complete",
      stages: state().stages.map((stage) => ({
        ...stage,
        status: "skipped",
        detail: "Existing setup was kept.",
      })),
    });
    await gotoApp(page, (route) =>
      route.fulfill({ json: payload(complete) }),
      { openOnboarding: false },
    );
    await shellSearchEntry(page).waitFor({
      state: "visible",
      timeout: 30_000,
    });
    await expect(setup(page)).toHaveCount(0);
  });

  test("Run in background keeps progress in the shell banner until setup completes", async ({
    page,
  }) => {
    const running = state({
      confirmed: true,
      status: "running",
      activeStage: "core-tools",
      stages: [
        {
          ...state().stages[0],
          status: "running",
          detail: "Preparing Cave’s private Node.js and npm runtime…",
        },
        ...state().stages.slice(1),
      ],
    });
    const complete = state({
      confirmed: true,
      complete: true,
      needsSetup: false,
      status: "complete",
      stages: state().stages.map((stage) => ({
        ...stage,
        status: "complete",
        detail: "Ready.",
      })),
    });
    let current = state();
    await gotoApp(page, async (route) => {
      if (route.request().method() === "POST") current = running;
      await route.fulfill({ json: payload(current) });
    });

    const dialog = setup(page);
    await dialog.getByRole("button", { name: "Set up Cave", exact: true }).click();
    await dialog.getByRole("button", { name: "Run in background" }).click();
    await expect(dialog).toHaveCount(0);

    const progress = page.locator(".shell-banner--info", {
      hasText: "Setting up Cave — Prepare local components…",
    });
    await expect(progress).toBeVisible({ timeout: 15_000 });
    await expect(progress.getByRole("button", { name: "View setup" })).toBeVisible();

    current = complete;
    const done = page.locator(".shell-banner--info", { hasText: "Cave is set up." });
    await expect(done).toBeVisible({ timeout: 15_000 });
    await expect(done.getByRole("button", { name: "View setup" })).toHaveCount(0);
    await expect(done.getByRole("button", { name: "Dismiss" })).toBeVisible();
    await expect(setup(page)).toHaveCount(0);
  });

  test("a failed background run warns in the banner and Retry setup reopens the dialog", async ({
    page,
  }) => {
    const running = state({
      confirmed: true,
      status: "running",
      activeStage: "workspace",
      stages: state().stages.map((stage) =>
        stage.id === "core-tools"
          ? { ...stage, status: "complete", detail: "Local components are ready." }
          : stage.id === "workspace"
            ? { ...stage, status: "running", detail: "Creating user-scoped folders…" }
            : stage,
      ),
    });
    const failed = state({
      confirmed: true,
      status: "failed",
      activeStage: "workspace",
      stages: running.stages.map((stage) =>
        stage.id === "workspace"
          ? { ...stage, status: "failed", detail: "Setup stopped at Create Cave defaults." }
          : stage,
      ),
      failure: {
        stage: "workspace",
        stageLabel: "Create Cave defaults",
        message:
          "Setup stopped at Create Cave defaults. Check that ~/.coven is writable, then retry setup.",
        recoveryLabel: "Retry setup",
      },
    });
    let current = running;
    await gotoApp(
      page,
      (route) => route.fulfill({ json: payload(current) }),
      { dismissed: true },
    );

    const dialog = setup(page);
    await dialog.getByRole("button", { name: "Run in background" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(
      page.locator(".shell-banner--info", { hasText: "Setting up Cave — Create Cave defaults…" }),
    ).toBeVisible({ timeout: 15_000 });

    current = failed;
    const warning = page.locator(".shell-banner--warning", {
      hasText: "Setup stopped at Create Cave defaults.",
    });
    await expect(warning).toBeVisible({ timeout: 15_000 });
    await warning.getByRole("button", { name: "Retry setup" }).click();

    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole("alert")).toContainText("Create Cave defaults is blocked");
    await expect(dialog.getByRole("alert").getByRole("button", { name: "Retry setup" })).toHaveCount(1);
    await expect(warning).toHaveCount(0);
  });

  test("Settings › General › Setup opens the dialog on the standalone route", async ({
    page,
  }) => {
    await baseRoutes(page);
    await page.route("**/api/onboarding/bootstrap**", (route) =>
      route.fulfill({ json: payload(state()) }),
    );
    await page.goto("/settings#general");

    const group = page.getByRole("group", { name: "Setup" });
    await expect(group).toBeVisible({ timeout: 30_000 });
    await expect(group).toContainText("Not run yet");
    await group.getByRole("button", { name: "Open setup" }).click();

    const dialog = setup(page);
    await expect(dialog).toBeVisible({ timeout: 30_000 });
    await expect(
      dialog.getByRole("button", { name: "Set up Cave", exact: true }),
    ).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await group.getByRole("button", { name: "Open setup" }).click();
    await expect(setup(page)).toBeVisible();
  });

  test("confirmed interrupted setup resumes even after an earlier dismissal", async ({
    page,
  }) => {
    let resumes = 0;
    let current = state({
      confirmed: true,
      status: "idle",
      activeStage: null,
    });
    await gotoApp(
      page,
      async (route) => {
        if (route.request().method() === "POST") {
          resumes += 1;
          current = state({
            confirmed: true,
            status: "running",
            activeStage: "core-tools",
          });
        }
        await route.fulfill({ json: payload(current) });
      },
      { dismissed: true },
    );

    await expect(setup(page)).toBeVisible({ timeout: 30_000 });
    await expect.poll(() => resumes).toBe(1);
  });
});

test("finished setup offers to start a stopped local service (#7281)", async ({ page }) => {
  let starts = 0;
  const finished = state({ confirmed: true, complete: true, needsSetup: false, status: "complete",
    stages: state().stages.map((stage) => stage.id === "daemon"
      ? { ...stage, status: "failed", detail: "Cave’s local service isn’t running. Start it to reach your familiars." }
      : { ...stage, status: "complete", detail: "Ready." }) });
  await gotoApp(page, async (route) => {
    if (route.request().method() === "POST") {
      starts += 1;
      await route.fulfill({ json: payload(state({ confirmed: true, status: "running", activeStage: "daemon" })) });
      return;
    }
    await route.fulfill({ json: { ...payload(finished), localService: "stopped" } });
  }, { dismissed: true });
  const dialog = setup(page);
  await expect(dialog.getByRole("status")).toHaveText("Setup is finished, but the local service is stopped.");
  await expect(dialog.getByText("isn’t running", { exact: false })).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Run setup again" })).toHaveCount(0);
  await dialog.getByRole("button", { name: "Start local service" }).click();
  await expect.poll(() => starts).toBe(1);
});

for (const mode of ["agents", "chat"]) {
  test(`a stopped Coven can be started from the ${mode} roster error (#7281)`, async ({ page }) => {
    let running = false;
    let starts = 0;
    await page.route("**/api/daemon/connection**", (route) => route.fulfill({ json: running
      ? { running: true, availability: "online", target: { mode: "local" } }
      : { running: false, availability: "offline", reason: "daemon offline", target: { mode: "local" } } }));
    await page.route("**/api/daemon/start", (route) => {
      starts += 1;
      running = true;
      return route.fulfill({ json: { ok: true, alreadyRunning: false } });
    });
    await gotoApp(page, (route) => route.fulfill({ json: payload(state({ confirmed: true, complete: true, needsSetup: false, status: "complete" })) }),
      { dismissed: true, openOnboarding: false });
    await page.route("**/api/familiars", (route) => running
      ? route.fulfill({ json: { ok: true, familiars: [{ id: "nova", display_name: "Nova", role: "General", harness: "codex" }] } })
      : route.fulfill({ status: 503, json: { ok: false, reason: "local_daemon_offline", error: "daemon offline", familiars: [] } }));
    await page.goto(`/?mode=${mode}`);
    const start = page.getByRole("button", { name: "Start Coven", exact: true }).first();
    await expect(start).toBeVisible({ timeout: 20_000 });
    await start.click();
    await expect.poll(() => starts).toBe(1);
    await expect(start).toHaveCount(0, { timeout: 15_000 });
  });
}

test("completed setup can explicitly recheck a later daemon failure", async ({ page }) => {
  let confirmations = 0;
  let current = state({
    confirmed: true, complete: true, needsSetup: false, status: "complete",
    stages: state().stages.map(stage => ({ ...stage, status: "complete" })),
  });
  await gotoApp(page, async (route) => {
    if (route.request().method() === "POST") {
      expect(route.request().postDataJSON()).toEqual({ confirm: true });
      confirmations += 1;
      current = state({
        confirmed: true, status: "failed", activeStage: "daemon",
        stages: current.stages.map(stage => stage.id === "daemon"
          ? { ...stage, status: "failed", detail: "The local service could not start." } : stage),
        failure: { stage: "daemon", stageLabel: "Start local services",
          message: "The local service could not start. Retry setup.", recoveryLabel: "Retry setup" },
      });
    }
    await route.fulfill({ json: payload(current) });
  }, { dismissed: true });
  const dialog = setup(page);
  await dialog.getByRole("button", { name: "Run setup again", exact: true }).click();
  await expect(dialog.getByRole("button", { name: "Retry setup", exact: true })).toBeVisible();
  expect(confirmations).toBe(1);
});


for (const scenario of ["foreground", "background", "unavailable"] as const) {
  test(`setup completion reconciles daemon health (${scenario})`, async ({ page }) => {
    // This returning user is repairing an offline daemon from the shell banner.
    await page.addInitScript(() => localStorage.setItem("cave:first-use:suppressed", "1"));
    let current = state();
    let freshReads = 0;
    let familiarReads = 0;
    let releaseHealth: (() => void) | undefined;
    const health = new Promise<void>((resolve) => { releaseHealth = resolve; });
    const offline = { running: false, availability: "offline", reason: "daemon offline", target: { mode: "local" } };
    await page.route("**/api/daemon/connection**", async (route) => {
      if (new URL(route.request().url()).searchParams.get("fresh") === "1" && current.complete) {
        freshReads += 1;
        await health;
        await route.fulfill({ json: scenario === "unavailable"
          ? { running: false, availability: "unreachable", reason: "ECONNREFUSED", target: { mode: "local" } }
          : { running: true, availability: "online", target: { mode: "local" } } });
        return;
      }
      // Ordinary polls deliberately stay offline: the completion bridge must
      // initiate a fresh authoritative read, not wait out its retry cadence.
      await route.fulfill({ json: offline });
    });
    await page.route("**/api/harnesses**", (route) => route.fulfill({ json: { ok: true, harnesses: [] } }));
    await page.route("**/api/onboarding/install**", (route) => route.fulfill({ json: { status: "idle", npmBusy: false } }));
    await gotoApp(page, async (route) => {
      if (route.request().method() === "POST") {
        current = state({ confirmed: true, status: "running", activeStage: "daemon" });
      }
      await route.fulfill({ json: payload(current) });
    }, { dismissed: true, openOnboarding: false });
    // Count the global roster refreshed by a verified running transition;
    // unrelated project-crew queries keep the baseRoutes fixture.
    await page.route("**/api/familiars", (route) => {
      familiarReads += 1;
      return route.fulfill({ json: { ok: true, familiars: [] } });
    });
    const offlineBanner = page.getByRole("button", { name: "Connection status — Daemon offline — open setup to get connected.", includeHidden: true });
    await expect(offlineBanner).toBeVisible({ timeout: 15_000 });
    await offlineBanner.click();
    await page.getByRole("dialog", { name: "Connection status" }).getByRole("button", { name: "Open setup", exact: true }).click();
    await setup(page).getByRole("button", { name: "Set up Cave", exact: true }).click();
    await expect(setup(page).getByRole("button", { name: "Run in background" })).toBeVisible();
    expect(freshReads).toBe(0);
    if (scenario === "background") {
      await setup(page).getByRole("button", { name: "Run in background" }).click();
      await expect(setup(page)).toHaveCount(0);
    }
    const rosterBefore = familiarReads;
    current = state({ confirmed: true, complete: true, needsSetup: false, status: "complete",
      stages: state().stages.map((stage) => ({ ...stage, status: "complete", detail: "Ready." })) });
    try {
      if (scenario === "background") {
        await expect(page.locator(".shell-banner").filter({ hasText: "Cave is set up." })).toBeVisible({ timeout: 10_000 });
      } else {
        await expect(setup(page).getByRole("button", { name: "Run setup again" })).toBeVisible({ timeout: 10_000 });
      }
      await expect.poll(() => freshReads, { timeout: 2_000 }).toBe(1);
      await expect(offlineBanner).toBeVisible();
      const healthResponse = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/daemon/connection" && new URL(response.url()).searchParams.get("fresh") === "1");
      releaseHealth!();
      await (await healthResponse).finished();
      await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
      if (scenario === "unavailable") {
        await expect(offlineBanner).toBeVisible();
        expect(familiarReads).toBe(rosterBefore);
      } else {
        await expect(offlineBanner).toHaveCount(0, { timeout: 2_000 });
        await expect.poll(() => familiarReads, { timeout: 2_000 }).toBeGreaterThan(rosterBefore);
      }
      // Reopening the shared dialog republishes the complete snapshot. It is
      // not another run, and cannot issue another fresh read.
      if (scenario !== "background") await setup(page).getByRole("button", { name: "Open Cave", exact: true }).click();
      await page.evaluate(() => window.dispatchEvent(new Event("cave:onboarding-open")));
      await expect(setup(page).getByRole("button", { name: "Run setup again" })).toBeVisible();
      await setup(page).getByRole("button", { name: "Open Cave", exact: true }).click();
      expect(freshReads).toBe(1);
    } finally {
      releaseHealth!();
    }
  });
}
