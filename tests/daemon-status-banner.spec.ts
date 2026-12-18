import { expect, test, type Page } from "@playwright/test";
import { shellSearchEntry } from "./fixtures/chat-filter";

// #5530: an unreachable daemon used to put Node's socket error in the global
// banner verbatim ("Daemon status unavailable — connect EINVAL <path> - Local
// (undefined:undefined)") and Routines stacked a second warning with the same
// text. The banner now reads plainly, keeps the raw error behind "Details",
// and Routines leaves the outage to that one banner. Daemon-less: the status
// route and the Routines load are mocked.

const RAW =
  "connect EINVAL /var/folders/xx/T/cave-e2e-scratch-3f9a/a/very/long/socket/path/coven.sock - Local (undefined:undefined)";

async function openRoutines(page: Page, daemon: "unreachable" | "online") {
  await page.route("**/api/daemon/connection**", (route) =>
    route.fulfill({
      json:
        daemon === "unreachable"
          ? { running: false, availability: "unreachable", reason: RAW, target: { mode: "local" } }
          : { running: true, availability: "online", target: { mode: "local" } },
    }),
  );
  // Exactly the Schedules list; /api/inbox/prefs and /api/inbox/stream are
  // separate resources this test doesn't exercise.
  await page.route((url) => url.pathname === "/api/inbox", (route) =>
    route.fulfill({ status: 503, json: { ok: false, error: `daemon request failed: ${RAW}` } }),
  );
  await page.route("**/api/familiars**", (route) => route.fulfill({ json: { ok: true, familiars: [{ id: "nova", display_name: "Nova", role: "Assistant", status: "active" }] } }));
  await page.route("**/api/sessions/list**", (route) => route.fulfill({ json: { ok: true, sessions: [] } }));
  // The server decides between the onboarding gate and the workspace from this
  // cookie (src/app/page.tsx); localStorage alone only covers the client.
  await page.context().addCookies([
    { name: "cave_onboarding_dismissed", value: "1", domain: "127.0.0.1", path: "/" },
  ]);
  await page.addInitScript(() => {
    window.localStorage.setItem("cave:onboarding:dismissed", "1");
  });
  // Resolves once Routines' own load has been answered, so the assertions below
  // judge the settled surface rather than a load still in flight.
  const routinesLoadServed = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/inbox");
  await page.goto("/");
  await shellSearchEntry(page).waitFor({ state: "visible", timeout: 30_000 });
  await expect(async () => {
    await page.evaluate(() =>
      window.dispatchEvent(new CustomEvent("cave:navigate-mode", { detail: { mode: "inbox" } })),
    );
    await expect(page.getByRole("region", { name: /^Routines/ })).toBeVisible({ timeout: 3_000 });
  }).toPass({ timeout: 60_000 });
  await routinesLoadServed;
  // Routines' own chrome is rendered, so its load result has somewhere to show.
  await expect(page.getByRole("tablist", { name: "Routines sections" })).toBeVisible({ timeout: 30_000 });
}

test.describe("daemon status banner", () => {
  // Two cold surface loads under `next dev` (the shell, then the Routines chunk).
  test.describe.configure({ timeout: 120_000 });

  // #6388: Cave's server going quiet after a healthy answer is not a daemon
  // problem. No notice during a short stall, and a lasting one names the server.
  test("status reads timing out after a healthy answer wait, then name Cave's server", async ({ page }) => {
    test.setTimeout(240_000);
    await openRoutines(page, "online");
    const navigation = page.getByRole("tablist", { name: "Routines sections" });
    const initialTop = await navigation.evaluate(el => el.getBoundingClientRect().top);
    const banner = page.getByRole("button", { name: "Connection status — Cave’s server is taking too long to answer" });
    await page.route("**/api/daemon/connection**", () => {
      // Never answered, so each read runs out its 10 s deadline.
    });

    await page.waitForTimeout(35_000);
    await expect(page.locator(".shell-banner").filter({ hasText: "daemon" })).toHaveCount(0);
    await expect(banner).toHaveCount(0);
    await expect(banner).toHaveCount(1, { timeout: 70_000 });
    expect(await navigation.evaluate(el => el.getBoundingClientRect().top)).toBe(initialTop);
    const activeTab = navigation.getByRole("tab", { selected: true });
    await activeTab.click({ trial: true });
  });

  test("an unreachable daemon gets one plain banner with the raw error behind Details", async ({ page }) => {
    await openRoutines(page, "unreachable");

    const banner = page.locator(".shell-banner").filter({ hasText: "Can’t reach the Coven daemon" });
    // The banner waits for a second consecutive unavailable read (#6316). The
    // supervisor retries the first failure after 5 s ± 20% jitter
    // (daemonConnectionPollDelay), so the default 5 s window races it (#6366).
    const status = page.getByRole("button", { name: "Connection status — Can’t reach the Coven daemon" });
    await expect(status).toHaveAttribute("aria-expanded", "false", { timeout: 20_000 });
    await expect(banner).toHaveCount(0);
    await status.click();
    await expect(banner).toHaveCount(1);
    await expect(banner.locator(".shell-banner__title")).toHaveText("Can’t reach the Coven daemon");
    await expect(banner.getByRole("button", { name: "Retry" })).toBeVisible();
    const tray = page.getByRole("dialog", { name: "Connection status" });
    await expect(tray).toBeVisible();
    if ((page.viewportSize()?.width ?? 0) >= 1024) {
      const compact = await tray.evaluate(el => el.getBoundingClientRect().width < window.innerWidth);
      expect(compact).toBe(true);
    }

    // The raw socket error is not visible anywhere until Details is opened.
    await expect(page.getByText("connect EINVAL", { exact: false }).filter({ visible: true })).toHaveCount(0);
    // Routines' own load failure is the same outage: no second warning. The
    // load has been answered (openRoutines), and Routines has rendered its
    // settled state, so this absence is not a race.
    await page.waitForTimeout(1_000);
    await expect(page.getByRole("alert").filter({ hasText: "daemon request failed" })).toHaveCount(0);

    await banner.getByText("Details", { exact: true }).click();
    const detail = banner.locator(".shell-banner__detail code");
    await expect(detail).toBeVisible();
    await expect(detail).toHaveText(RAW);
    const wide = (page.viewportSize()?.width ?? 0) >= 1024;
    await page.setViewportSize({ width: 320, height: 720 });
    // Desktop keeps the button at the sidebar's foot, phones in the top bar, so
    // crossing between them closes the notice; it opens again from the top bar.
    if (wide) {
      await expect(tray).toHaveCount(0);
      await status.click();
      await banner.getByRole("button", { name: "Details" }).click();
      await expect(detail).toBeVisible();
    }
    expect(await banner.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    const title = await banner.locator(".shell-banner__title").boundingBox();
    const retry = await banner.getByRole("button", { name: "Retry" }).boundingBox();
    expect(title).not.toBeNull();
    expect(retry!.y).toBeGreaterThanOrEqual(title!.y + title!.height);
    expect(retry!.height).toBeGreaterThanOrEqual(44);
    await banner.getByRole("button", { name: "Details" }).press("Escape");
    await expect(detail).toBeHidden();
    await expect(banner.getByRole("button", { name: "Details" })).toBeFocused();
    await banner.getByRole("button", { name: "Details" }).click();
    await expect(page.getByText("connect EINVAL", { exact: false }).filter({ visible: true })).toHaveCount(1);
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await expect(tray).toHaveCount(0);
    await expect(status).toBeFocused();
  });

  test("Routines still reports its own load failure when the daemon banner is not up", async ({ page }) => {
    await openRoutines(page, "online");

    await expect(page.locator(".shell-banner").filter({ hasText: "Coven daemon" })).toHaveCount(0);
    await expect(page.getByRole("alert").filter({ hasText: "daemon request failed" })).toBeVisible({ timeout: 15_000 });
  });
});
