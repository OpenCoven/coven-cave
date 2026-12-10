import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { installCompletedFirstUse } from "./fixtures/first-use";
import { holdMilestoneToast } from "./fixtures/inbox-toast";

/**
 * cave-lcxc6 — a transient toast must never steal a persistent control's hit
 * area.
 *
 * The toast stack was a `fixed top-4 right-4 z-50` column at a desktop width
 * (`w-80`, 320px). On a 390-393px viewport it landed directly over the shell's
 * top-right "Open Chat panel" toggle: measured x 57..377 / y 17..156 against a
 * toggle at x 353..381 / y 12..40, leaving a ~4px sliver. `elementFromPoint` at
 * the toggle's own centre returned the toast card, so a real user could not tap
 * the toggle while a toast was up (and the e2e suite burned a 60s budget across
 * ~53 retried clicks, because every retry re-entered the card and re-paused its
 * auto-dismiss).
 *
 * It runs at desktop width too, and not as a formality: the same probe at
 * 1280px returned the card as well. The desktop `.shell-top` band is 34px and
 * the stack started at 16px, so the toggle's top half was reachable and its
 * centre — where a click lands — was not.
 *
 * The decisive probe is geometric, not "is the toggle visible": the toggle is
 * perfectly visible underneath. Both directions are asserted, because the two
 * cheap wrong fixes each break one of them — moving the toggle above the toast
 * strands the toast's own buttons, and blanket `pointer-events: none` on the
 * card leaves it undismissable.
 */

const FAMILIARS = [
  { id: "cody", display_name: "Cody", role: "Implementer", status: "active", icon: "ph:code" },
];

async function boot(page: Page) {
  // The server picks the onboarding gate or the workspace from this cookie
  // (src/app/page.tsx); localStorage alone only covers the client.
  await page.context().addCookies([
    { name: "cave_onboarding_dismissed", value: "1", domain: "127.0.0.1", path: "/" },
  ]);
  await page.addInitScript(() => {
    localStorage.setItem("cave:onboarding:dismissed", "1");
    localStorage.setItem("cave:active-familiar", "cody");
    localStorage.setItem("cave:shell:right-chat-open", "0");
  });
  await page.route("**/api/familiars**", (route) =>
    route.fulfill({ json: { ok: true, familiars: FAMILIARS } }),
  );
  await page.route("**/api/sessions/list**", (route) =>
    route.fulfill({ json: { ok: true, sessions: [] } }),
  );
  // Drive the toast deterministically rather than waiting for the milestone
  // watcher to happen to award one — that accident is exactly what made the
  // original failure flaky. EventSource reconnects after the stream closes, so
  // only the first request carries the event; later ones hang open.
  const releaseMilestone = await holdMilestoneToast(page);
  await installCompletedFirstUse(page, {
    familiarIds: ["cody"], actingFamiliarId: "cody",
    project: { id: "workspace", name: "Workspace", root: "/tmp/toast-workspace" },
  });
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Open Chat panel" }).first()).toBeVisible();
  releaseMilestone();
}

const TOAST = '[role="status"]';

/** Topmost element at a point, plus a description for the failure message. */
async function hitTest(page: Page, x: number, y: number, selector: string) {
  return page.evaluate(
    ({ x, y, selector }) => {
      const el = document.elementFromPoint(x, y);
      return {
        matched: !!el?.closest(selector),
        describe: el ? `${el.tagName} ${el.getAttribute("aria-label") ?? el.textContent?.trim()} in ${el.parentElement?.className}`.slice(0, 200) : "none",
      };
    },
    { x, y, selector },
  );
}

// The two tests are deliberately short and separate rather than one journey:
// the card auto-hides after 8s (AUTO_DISMISS_MS), so a single test that walked
// the drawer open and closed before reaching the dismiss button would be
// racing that timer on a loaded runner.

test("a toast leaves the shell's top-right Chat toggle usable", async ({ page }, testInfo) => {
  await boot(page);

  const toggle = page.getByRole("button", { name: "Open Chat panel" });
  await expect(toggle).toBeVisible();
  const toast = page.locator(TOAST, { hasText: "Mission complete" }).first();
  await expect(toast).toBeVisible({ timeout: 30_000 });

  const toggleBox = await toggle.boundingBox();
  const toastBox = await toast.boundingBox();
  if (!toggleBox || !toastBox) throw new Error("toggle or toast did not lay out");
  // Recorded so a regression reads as geometry rather than a bare boolean.
  testInfo.annotations.push({
    type: "geometry",
    description:
      `toast x ${Math.round(toastBox.x)}..${Math.round(toastBox.x + toastBox.width)}` +
      ` y ${Math.round(toastBox.y)}..${Math.round(toastBox.y + toastBox.height)}` +
      ` | toggle x ${Math.round(toggleBox.x)}..${Math.round(toggleBox.x + toggleBox.width)}` +
      ` y ${Math.round(toggleBox.y)}..${Math.round(toggleBox.y + toggleBox.height)}`,
  });

  // Visibility is not the question — the toggle was always visible underneath.
  // The question is which element owns the pixel a finger lands on.
  const hit = await hitTest(
    page,
    toggleBox.x + toggleBox.width / 2,
    toggleBox.y + toggleBox.height / 2,
    ".shell-top-toggle--right",
  );
  expect(hit.matched, `elementFromPoint at the toggle centre resolved to ${hit.describe}`).toBe(
    true,
  );

  // …and it really actuates, with no `force`. Assert via the toggle's own
  // accessible name rather than the panel it opens: mobile opens a dialog and
  // desktop a persistent panel, but the control reads the same on both.
  await toggle.click();
  await expect(page.getByRole("button", { name: "Close Chat panel" }).first()).toBeVisible();
});

test("a toast keeps its own controls reachable", async ({ page }) => {
  await boot(page);

  const toast = page.locator(TOAST, { hasText: "Mission complete" }).first();
  await expect(toast).toBeVisible({ timeout: 30_000 });

  // The other half of the contract. Clearing the toggle by making the card
  // pointer-events: none would satisfy the test above and fail here — the
  // toast would become an undismissable ghost.
  const dismiss = toast.getByRole("button", { name: /^Dismiss:/ });
  await expect(dismiss).toHaveAttribute("data-slot", "button");
  const target = await dismiss.evaluate(button => {
    const box = button.getBoundingClientRect();
    const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
    return { ownsCentre: button.contains(hit), width: box.width, height: box.height,
      minimum: matchMedia("(pointer: coarse)").matches ? 44 : 32 };
  });
  expect(target.ownsCentre).toBe(true);
  expect(target.width).toBeGreaterThanOrEqual(target.minimum);
  expect(target.height).toBeGreaterThanOrEqual(target.minimum);
  await page.route("**/api/inbox/bulk", route => route.fulfill({ json: { ok: true } }));
  const acknowledgement = page.waitForRequest(request =>
    request.method() === "POST" && new URL(request.url()).pathname === "/api/inbox/bulk");
  await dismiss.click();
  expect((await acknowledgement).postDataJSON()).toEqual({ action: "read", ids: ["toast-clearance-milestone"] });
  await expect(toast).toBeHidden();
});

// #5531: at 1440×900 first-run milestone toasts stacked at x 1104..1424 /
// y 42..297 and covered Tasks' header actions (Filter, New task, Select tasks,
// ⋯). The stack now starts below any shared surface header band in its
// column. This case holds the milestone back until Tasks has rendered, so the
// toast lands on the surface it used to cover instead of racing its 8s
// auto-hide through a cold `next dev` compile.
for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
  test(`a toast leaves a surface header's actions usable at ${viewport.width}px`, async ({ page }, testInfo) => {
    test.setTimeout(120_000);
    await page.setViewportSize(viewport);
    await checkBoardFilterClearance(page, testInfo);
  });
}

async function checkBoardFilterClearance(page: Page, testInfo: TestInfo) {
  // The server picks the onboarding gate or the workspace from this cookie
  // (src/app/page.tsx); localStorage alone only covers the client.
  await page.context().addCookies([
    { name: "cave_onboarding_dismissed", value: "1", domain: "127.0.0.1", path: "/" },
  ]);
  await page.addInitScript(() => {
    localStorage.setItem("cave:onboarding:dismissed", "1");
    localStorage.setItem("cave:active-familiar", "cody");
    localStorage.setItem("cave:shell:right-chat-open", "0");
  });
  await page.route("**/api/familiars**", (route) =>
    route.fulfill({ json: { ok: true, familiars: FAMILIARS } }),
  );
  await page.route("**/api/sessions/list**", (route) =>
    route.fulfill({ json: { ok: true, sessions: [] } }),
  );
  const releaseMilestone = await holdMilestoneToast(page);
  await page.goto("/");
  await page.waitForSelector(".shell-frame", { timeout: 30_000 });

  const actions = page.locator(".board-header .ui-view-header-actions");
  await expect(async () => {
    await page.evaluate(() =>
      window.dispatchEvent(new CustomEvent("cave:navigate-mode", { detail: { mode: "board" } })),
    );
    await expect(actions).toBeVisible({ timeout: 3_000 });
  }).toPass({ timeout: 60_000 });
  releaseMilestone();

  const toast = page.locator(TOAST, { hasText: "Mission complete" }).first();
  await expect(toast).toBeVisible({ timeout: 30_000 });
  const toastBox = await toast.boundingBox();
  if (!toastBox) throw new Error("toast did not lay out");

  const controls = actions.locator("button, a[href], [role='button']");
  const count = await controls.count();
  expect(count, "the Tasks header exposes its action controls").toBeGreaterThan(0);
  for (let index = 0; index < count; index += 1) {
    const control = controls.nth(index);
    if (!(await control.isVisible())) continue;
    const box = await control.boundingBox();
    if (!box) continue;
    const name = (await control.getAttribute("aria-label")) ?? (await control.innerText()).trim();
    const overlaps =
      box.x < toastBox.x + toastBox.width &&
      box.x + box.width > toastBox.x &&
      box.y < toastBox.y + toastBox.height &&
      box.y + box.height > toastBox.y;
    testInfo.annotations.push({
      type: "geometry",
      description:
        `${name}: x ${Math.round(box.x)}..${Math.round(box.x + box.width)} y ${Math.round(box.y)}..${Math.round(box.y + box.height)}` +
        ` | toast y ${Math.round(toastBox.y)}..${Math.round(toastBox.y + toastBox.height)}`,
    });
    expect(overlaps, `toast overlaps the header control "${name}"`).toBe(false);
    const hit = await hitTest(page, box.x + box.width / 2, box.y + box.height / 2, ".ui-view-header-actions");
    expect(hit.matched, `elementFromPoint at "${name}" resolved to ${hit.describe}`).toBe(true);
  }
  const filter = actions.getByRole("button", { name: /^Filter\b/ });
  await filter.click();
  await expect(filter).toHaveAttribute("aria-expanded", "true");
  const option = page.getByRole("menu", { name: "Filter sections" }).getByRole("menuitemcheckbox").first();
  await expect(option).toBeChecked();
  await option.click();
  await expect(option).not.toBeChecked();
  await page.keyboard.press("Escape");
  await expect(filter).toBeFocused();
  await expect(toast).toBeVisible();
  await toast.getByRole("button", { name: /^Dismiss:/ }).click();
  await expect(toast).toBeHidden();
}

// #6142: the Relations toolbar sits below the surface header. A first-run
// milestone covered Explore even though the shared header itself was clear.
test("a toast leaves the Memories Relations toolbar usable", async ({ page }, testInfo) => {
  await page.context().addCookies([
    { name: "cave_onboarding_dismissed", value: "1", domain: "127.0.0.1", path: "/" },
  ]);
  await page.addInitScript(() => {
    localStorage.setItem("cave:onboarding:dismissed", "1");
    localStorage.setItem("cave:first-use:suppressed", "1");
    localStorage.setItem("cave:shell:right-chat-open", "0");
  });
  // A daemon notice and a milestone toast can be visible at the same time.
  await page.route("**/api/daemon/connection**", (route) => route.fulfill({
    json: { availability: "offline", running: false, target: { mode: "local" } },
  }));
  await page.route("**/api/familiars**", (route) => route.fulfill({ json: { ok: true, familiars: FAMILIARS } }));
  await page.route("**/api/sessions/list**", (route) => route.fulfill({ json: { ok: true, sessions: [] } }));
  await page.route("**/api/knowledge", (route) => route.fulfill({ json: { ok: true, entries: [] } }));
  await page.route("**/api/knowledge/collections", (route) => route.fulfill({ json: { ok: true, collections: [] } }));
  await page.route("**/api/memory", (route) => route.fulfill({ json: { ok: true, entries: [] } }));
  await page.route("**/api/journal**", (route) => route.fulfill({ json: { ok: true, days: [] } }));
  await page.route("**/api/grimoire/graph**", (route) => route.fulfill({ json: { ok: true, nodes: [], edges: [] } }));
  await page.route("**/api/milestones**", (route) => route.fulfill({ json: { ok: true, awarded: [], keys: [] } }));
  const releaseMilestone = await holdMilestoneToast(page);
  await page.goto("/?mode=grimoire");
  await expect(page.getByRole("button", { name: /^Connection status — Daemon offline/ })).toBeVisible();
  await page.getByRole("tablist", { name: "Memories view" }).getByRole("tab", { name: "Relations", exact: true }).click();
  if (testInfo.project.use.isMobile) {
    const tabs = page.locator(".mobile-bottom-tabs");
    await expect(tabs).toBeVisible();
    await expect.poll(async () => (await tabs.boundingBox())?.height ?? Infinity).toBeLessThan(90);
  }
  const explore = page.getByRole("button", { name: "Explore", exact: true });
  await expect(explore).toBeVisible();
  releaseMilestone();
  const toast = page.locator(TOAST, { hasText: "Mission complete" }).first();
  await expect(toast).toBeVisible();
  // Keep the toast present: expiration must not turn an obstruction into a
  // passing geometric check. This also checks its own controls remain usable.
  await toast.getByRole("button", { name: /^Dismiss:/ }).focus();
  await expect.poll(async () => {
    const [toastBox, toolbarBox] = await Promise.all([
      toast.boundingBox(), page.locator(".grimoire-graph-toolbar").boundingBox(),
    ]);
    if (!toastBox || !toolbarBox) return false;
    return toastBox.y >= toolbarBox.y + toolbarBox.height;
  }, { message: "the toast must start below the entire Relations toolbar" }).toBe(true);
  // Explore is the explorer rail beside the toolbar (#6704). The rail runs the
  // full height of the graph, so a toast may pass over its empty middle; its
  // toggle sits level with the toolbar, and that is what must stay clear.
  const box = await explore.boundingBox();
  const toolbarBox = await page.locator(".grimoire-graph-toolbar").boundingBox();
  if (!box || !toolbarBox) throw new Error("Explore did not lay out");
  const toggle = { x: box.width / 2, y: toolbarBox.y + toolbarBox.height / 2 - box.y };
  const hit = await hitTest(page, box.x + toggle.x, box.y + toggle.y, ".grimoire-graph-explorer");
  expect(hit.matched, `Explore hit target resolved to ${hit.describe}`).toBe(true);
  const searchBox = await page.getByLabel("Highlight graph nodes").boundingBox();
  if (!searchBox) throw new Error("The graph search did not lay out");
  const searchHit = await hitTest(page, searchBox.x + searchBox.width / 2, searchBox.y + searchBox.height / 2, ".grimoire-graph-toolbar");
  expect(searchHit.matched, `Search hit target resolved to ${searchHit.describe}`).toBe(true);
  await explore.click({ position: toggle });
  await expect(page.getByRole("region", { name: "Explore the graph" })).toBeVisible();
  await expect(toast).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("memories-relations-toast-clearance.png"), animations: "disabled" });
  await toast.getByRole("button", { name: /^Dismiss:/ }).click();
  await expect(toast).toBeHidden();
});

test.describe("toast actions on a phone", () => {
  // Sets its own phone viewport, so it runs once, on the desktop project.
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test("Snooze and Open are as tall as the dismiss button beside them (#6800)", async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== "desktop", "sets its own phone viewport");
    await boot(page);
    const toast = page.locator(TOAST, { hasText: "Mission complete" }).first();
    await expect(toast).toBeVisible({ timeout: 30_000 });
    for (const name of [/^Snooze/, "Open", /^Dismiss/]) {
      const box = await toast.getByRole("button", { name }).boundingBox();
      if (!box) throw new Error(`${name} did not lay out`);
      expect(box.height, `${name} is tall enough to tap`).toBeGreaterThanOrEqual(44);
      expect(box.width, `${name} is wide enough to tap`).toBeGreaterThanOrEqual(44);
    }
  });
});
