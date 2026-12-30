import { expect, test, type Page } from "@playwright/test";
import { installCompletedFirstUse } from "./fixtures/first-use";
import { createDefaultPreferences } from "../src/lib/preferences-schema";

// The New chat page (issue 7117): who it opens with, the Coven crown behind it,
// and how it uses a pane of any width. Runs at desktop and phone size.
test.use({ serviceWorkers: "block" });

const PROJECT = { id: "p1", name: "Cave", root: "/repo/cave", access: "write" };
const ago = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();

async function seed(page: Page, chats: number, everySource = false) {
  await page.addInitScript(() => {
    localStorage.setItem("cave:onboarding:dismissed", "1");
    localStorage.setItem("cave:active-familiar", "nova");
    localStorage.setItem("cave:workspace:project-scope:v1", JSON.stringify("p1"));
    localStorage.setItem("cave:chat:new-session-defaults:v1:nova", JSON.stringify({ projectId: "p1" }));
  });
  await page.route("**/api/familiars**", (route) => route.fulfill({ json: { ok: true, familiars: [
    { id: "nova", display_name: "Nova", role: "Orchestrator", status: "active", harness: "codex", icon: "ph:sparkle-fill" },
  ] } }));
  // No backdrop picture: the route above would answer for one.
  await page.route("**/api/familiars/*/backdrop", (route) => route.fulfill({ status: 204 }));
  await page.route("**/api/projects**", (route) => route.fulfill({ json: { ok: true, projects: [PROJECT] } }));
  await page.route("**/api/sessions/list**", (route) => route.fulfill({ json: { ok: true, sessions: Array.from({ length: chats }, (_, i) => ({
    id: `crown-${i}`, title: `Crown chat ${i}`, familiarId: "nova", project_root: PROJECT.root, harness: "codex", status: "idle",
    hasLocalConversation: true, archived_at: null, created_at: ago(i + 1), updated_at: ago(i + 1),
  })) } }));
  await page.route("**/api/board**", (route) => route.fulfill({ json: { ok: true, cards: everySource ? [{
    id: "k1", title: "Share one gutter", status: "running", lifecycle: "running", familiarId: "nova", priority: "high", projectId: "p1",
    sessionId: null, createdAt: ago(3), updatedAt: ago(3), lifecycleAt: ago(3),
  }] : [] } }));
  await page.route("**/api/inbox**", (route) => route.fulfill({ json: { ok: true, items: [] } }));
  await page.route("**/api/github/review-requests**", (route) => route.fulfill({ json: { ok: true, items: [], rows: [] } }));
  await installCompletedFirstUse(page, { project: PROJECT, familiarIds: ["nova"], actingFamiliarId: "nova", permissionMode: "full", seedWorkspaceScope: true });
}

async function openNewChat(page: Page, isMobile: boolean) {
  await page.goto("/?mode=chat");
  if (isMobile) await page.getByRole("button", { name: "New session", exact: true }).click();
  return page.getByTestId("chat-main").getByTestId("chat-new-dashboard");
}

// Issue 7117: the Coven crown rests behind the page, and the page says who, where and how many.
test("the New chat page rests on the Coven crown and keeps every control clear of it", async ({ page, isMobile }) => {
  await seed(page, 6);
  const dash = await openNewChat(page, isMobile);
  await expect(dash.getByRole("heading", { name: "Chat with Nova", exact: true })).toBeVisible({ timeout: 45_000 });
  await expect(dash.locator(".home-dash__avatar")).toBeVisible();

  // Decoration only: faint, in the text color, inside the page, under everything.
  const crown = page.getByTestId("chat-main").locator(".home-dash__crown");
  await expect(crown).toBeVisible();
  const look = await crown.evaluate((el) => {
    const probe = document.createElement("span");
    probe.style.color = "var(--text-primary)";
    el.parentElement!.append(probe);
    const style = getComputedStyle(el);
    const out = { hidden: Boolean(el.closest("[aria-hidden='true']")), events: style.pointerEvents, inText: style.color === getComputedStyle(probe).color, faint: Number(style.opacity) < 0.1 };
    probe.remove();
    return out;
  });
  expect(look).toEqual({ hidden: true, events: "none", inText: true, faint: true });
  // It runs to the pane's own corner, without making the pane scroll.
  const corner = await crown.evaluate((el) => {
    const pane = el.closest(".cave-chat-transcript")!, box = pane.getBoundingClientRect(), mark = el.getBoundingClientRect();
    return { right: mark.right >= box.right, bottom: mark.bottom >= box.bottom, wide: pane.scrollWidth - pane.clientWidth, tall: pane.scrollHeight - pane.clientHeight };
  });
  expect(corner).toEqual({ right: true, bottom: true, wide: 0, tall: 0 });
  const tiles = dash.locator(".cave-sf__tile");
  await expect(tiles).toHaveCount(4);
  await tiles.last().scrollIntoViewIfNeeded();
  await tiles.last().click({ trial: true });

  // The project's own name, and how many chats there are.
  await expect(tiles.first().locator(".cave-sf__tile-place")).toHaveText("Cave");
  // Chats are the only source here, so this is text and not a switch (#7312).
  await expect(dash.getByText("Chats 6", { exact: true })).toBeVisible();
  await expect(dash.locator(".cave-sf__source")).toHaveCount(0);

  // The send hint waits until there is something to send.
  if (!isMobile) {
    const hint = dash.locator(".home-dash__start-hint");
    await expect(hint).toHaveCSS("opacity", "0");
    await dash.getByRole("textbox", { name: "Message", exact: true }).fill("Hello");
    await expect(hint).toHaveCSS("opacity", "1");
  }

  // The chosen picture's own test is below; this is the crown's half of it.
  await page.evaluate(() => { document.documentElement.dataset.backdropOn = "1"; });
  await expect(crown).toBeHidden();
  await page.evaluate(() => { delete document.documentElement.dataset.backdropOn; });
  await expect(crown).toBeVisible();

  await tiles.last().click();
  await expect(dash).toHaveCount(0);
  await expect(page.getByTestId("chat-main").getByText("Crown chat 5")).toBeVisible();
});

// One gutter that follows the pane: a phone or a split keeps its width for the work.
test("a narrow pane gives its width to the work, and the tabs keep their words", async ({ page, isMobile }) => {
  await seed(page, 6, true);
  const dash = await openNewChat(page, isMobile);
  await expect(dash.locator(".cave-sf__source")).toHaveCount(2, { timeout: 45_000 });
  const measure = () => dash.evaluate((el) => {
    const pane = el.closest(".cave-chat-transcript")!.getBoundingClientRect();
    const edges = [".home-dash__composer .cave-composer-panel", ".cave-sf__sources", ".cave-sf__deck"].map((selector) => {
      const box = el.querySelector(selector)!.getBoundingClientRect();
      return { left: Math.round(box.left - pane.left), right: Math.round(pane.right - box.right) };
    });
    const cut = [...el.querySelectorAll<HTMLElement>(".cave-sf__source-label, .cave-sf__source-count")].filter((part) => part.scrollWidth > part.clientWidth).map((part) => part.textContent);
    const list = el.querySelector(".cave-sf__sources")!;
    return { pane: Math.round(pane.width), edges, cut, spill: list.scrollWidth - list.clientWidth };
  });
  for (const width of isMobile ? [null] : [720, 480, 340]) {
    if (width) await page.getByTestId("chat-main").evaluate((el, w) => { el.style.flex = "none"; el.style.width = `${w}px`; }, width);
    // A busy launcher: four sources, with counts in the hundreds.
    await dash.locator(".cave-sf__sources").evaluate((list) => {
      if (list.children.length === 4) return;
      for (const [label, count] of [["Queue", "120"], ["Reviews", "14"]]) {
        const tab = list.children[1].cloneNode(true) as HTMLElement;
        tab.querySelector(".cave-sf__source-label")!.textContent = label;
        tab.querySelector(".cave-sf__source-count")!.textContent = count;
        list.append(tab);
      }
    });
    const at = await measure();
    const limit = at.pane <= 500 ? 16 : 32;
    for (const edge of at.edges.filter((_, i) => i !== 1 || at.pane <= 500)) {
      expect(edge.left, `left gutter in a ${at.pane}px pane`).toBeLessThanOrEqual(limit);
      expect(edge.left, "some air stays at the edge").toBeGreaterThanOrEqual(8);
      expect(Math.abs(edge.left - edge.right), "both sides match").toBeLessThanOrEqual(1);
    }
    expect(at.cut, `tab words cut in a ${at.pane}px pane`).toEqual([]);
    expect(at.spill).toBeLessThanOrEqual(0);
  }
});

// Your own picture replaces the crown, and it has to reach the eye: the frame
// once painted over it, which left the page with neither.
test("a chosen picture shows behind the page, and the crown rests there until one does", async ({ page, isMobile }) => {
  test.skip(isMobile, "The frame around the page is the desktop shell's.");
  await page.setViewportSize({ width: 1440, height: 1000 });
  let picture = true;
  const prefs = createDefaultPreferences(true);
  Object.assign(prefs.appearance.backdrop, { enabled: true, style: "image", intensity: 100, image: { present: true, mime: "image/svg+xml", updatedAt: ago(1) } });
  await seed(page, 1);
  await page.route("**/api/preferences", (route) => route.fulfill({ json: { ok: true, preferences: prefs } }));
  await page.route("**/api/preferences/backdrop", (route) => picture
    ? route.fulfill({ contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="1000"><rect width="1600" height="1000" fill="#e00"/></svg>' })
    : route.fulfill({ status: 204 }));
  await openNewChat(page, false);
  const crown = page.getByTestId("chat-main").locator(".home-dash__crown");
  await expect(page.locator("html")).toHaveAttribute("data-backdrop-on", "1", { timeout: 45_000 });
  await expect(crown).toBeHidden();

  // Read real pixels: red in the page, none in the frame around it.
  const redAt = async (x: number, y: number) => {
    const shot = (await page.screenshot({ clip: { x, y, width: 1, height: 1 }, animations: "disabled" })).toString("base64");
    return page.evaluate(async (data) => {
      const image = new Image();
      image.src = `data:image/png;base64,${data}`;
      await image.decode();
      const context = document.createElement("canvas").getContext("2d")!;
      context.drawImage(image, 0, 0);
      const [r, g] = context.getImageData(0, 0, 1, 1).data;
      return r - g;
    }, shot);
  };
  await expect.poll(() => redAt(1380, 120)).toBeGreaterThan(60);
  const strip = (await page.locator(".shell-compact-nav").boundingBox())!;
  for (const y of [strip.y - 3, strip.y + strip.height + 3]) expect(await redAt(strip.x + strip.width - 2, y)).toBeLessThan(20);

  // The setting is on, but there is no picture: the crown, not an empty page.
  picture = false;
  await page.reload();
  await expect(crown).toBeVisible({ timeout: 45_000 });
  await expect(page.locator("html")).not.toHaveAttribute("data-backdrop-on", "1");
});
