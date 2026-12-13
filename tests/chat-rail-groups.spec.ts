import { expect, test, type Page } from "@playwright/test";
import { installChatContext } from "./chat-context-fixture";

// The docked chat list groups each unbroken run of one project's chats (#7002).
const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
const chat = (id: string, project: string, minutes: number, extra = {}) => ({
  id, title: id, familiarId: "cody", project_root: `/context/${project}`,
  status: "completed", origin: "chat", harness: "codex", exit_code: null, archived_at: null,
  created_at: ago(minutes), updated_at: ago(minutes),
  attention: { state: "none", since: null, reason: null }, ...extra,
});

async function openRail(page: Page) {
  await page.goto("/?mode=chat");
  const rail = page.locator(".chat-inner-rail .workspace-sidebar");
  await expect(rail.locator(".cnav__project-group").first()).toBeVisible({ timeout: 30_000 });
  return rail;
}

test.beforeEach(async ({ page }) => {
  await page.clock.install({ time: new Date(new Date().setHours(12, 0, 0, 0)) });
  await page.setViewportSize({ width: 1440, height: 900 });
  await installChatContext(page);
  const noon = new Date(new Date().setHours(12, 0, 0, 0)).getTime();
  const shift = noon - Date.now();
  const at = (session: ReturnType<typeof chat>) => {
    const time = new Date(Date.parse(session.updated_at) + shift).toISOString();
    return { ...session, created_at: time, updated_at: time };
  };
  const sessions = [
    chat("Alpha newest", "alpha", 1), chat("Alpha second", "alpha", 2),
    chat("Beta between", "beta", 3, { pullRequest: { repo: "OpenCoven/coven-cave", number: 12, state: "open" } }),
    chat("Alpha oldest", "alpha", 4, { status: "failed", exit_code: 1 }),
  ].map(at);
  await page.route("**/api/sessions/list**", (route) => route.fulfill({ json: { ok: true, sessions } }));
});

test("a project's chats group by unbroken run and fold from the project name", async ({ page }, info) => {
  let rail = await openRail(page);
  const groups = () => rail.locator(".cnav__project-group");
  const toggle = (index: number) => groups().nth(index).locator(".cnav__project-toggle");
  await expect(groups()).toHaveCount(3);
  await expect(groups().locator(".cnav__project-name")).toHaveText(["Context alpha", "Context beta", "Context alpha"]);
  await expect(groups().nth(0).locator(".cnav__thread")).toHaveCount(2);

  // Each chat is a card of its own on the group's tint.
  const fill = (selector: string) => groups().nth(0).locator(selector).first().evaluate((el) => getComputedStyle(el).backgroundColor);
  const groupFill = await groups().nth(0).evaluate((el) => getComputedStyle(el).backgroundColor);
  expect(groupFill).not.toBe("rgba(0, 0, 0, 0)");
  expect(await fill(".cnav__thread")).not.toBe(groupFill);
  await page.screenshot({ path: info.outputPath("chat-groups-open.png"), animations: "disabled" });

  // One run folds; the same project's other run stays open.
  await toggle(0).click();
  await expect(toggle(0)).toHaveAttribute("aria-expanded", "false");
  await expect(toggle(0)).toHaveAccessibleName("Context alpha 2 chats");
  await expect(groups().nth(0).locator(".cnav__thread")).toHaveCount(0);
  await expect(groups().nth(2).locator(".cnav__thread")).toHaveCount(1);
  await page.mouse.move(1000, 500);
  await page.screenshot({ path: info.outputPath("chat-groups-folded.png"), animations: "disabled" });

  await page.reload();
  rail = await openRail(page);
  await expect(toggle(0)).toHaveAttribute("aria-expanded", "false");
  await toggle(0).focus();
  await page.keyboard.press("Enter");
  await expect(groups().nth(0).locator(".cnav__thread")).toHaveCount(2);
});

test("status text on the chat cards keeps its contrast", async ({ page }, info) => {
  const rail = await openRail(page);
  for (const [mode, theme] of [["dark", ""], ["light", ""], ["dark", "claymorphism"], ["light", "claymorphism"]] as const) {
    await page.evaluate(([nextMode, nextTheme]) => {
      document.documentElement.dataset.mode = nextMode;
      if (nextTheme) document.documentElement.dataset.theme = nextTheme;
      else delete document.documentElement.dataset.theme;
    }, [mode, theme] as const);
    await page.waitForTimeout(400);
    const ratios = await rail.evaluate((root) => {
      const canvas = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
      // Painting the layers in order resolves oklch, color-mix and alpha alike.
      const paint = (...layers: string[]) => {
        canvas.clearRect(0, 0, 1, 1);
        for (const layer of layers) { canvas.fillStyle = layer; canvas.fillRect(0, 0, 1, 1); }
        const [r, g, b] = [...canvas.getImageData(0, 0, 1, 1).data].slice(0, 3)
          .map((v) => v / 255).map((v) => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
        return 0.2126 * r + 0.7152 * g + 0.0722 * b;
      };
      return [...root.querySelectorAll<HTMLElement>(".cnav__thread-pr-number, .cnav__runtime-state, .cnav__thread-title, .cnav__time")].map((el) => {
        const fills = [el.closest(".cnav__project-group")!, el.closest(".cnav__thread")!].map((node) => getComputedStyle(node).backgroundColor);
        const [a, b] = [paint(...fills), paint(...fills, getComputedStyle(el).color)].sort((x, y) => y - x);
        return { text: el.textContent, ratio: (a + 0.05) / (b + 0.05) };
      });
    });
    expect(ratios.some(({ text }) => text?.includes("#12"))).toBe(true);
    for (const { text, ratio } of ratios) expect(ratio, `${theme || "default"} ${mode}: ${text}`).toBeGreaterThanOrEqual(4.5);
    await page.screenshot({ path: info.outputPath(`chat-groups-${theme || "default"}-${mode}.png`), animations: "disabled" });
  }
});
