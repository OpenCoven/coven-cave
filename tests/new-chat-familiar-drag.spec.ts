import { expect, test, type Locator, type Page } from "@playwright/test";
import { installCompletedFirstUse } from "./fixtures/first-use";

// The familiar cards on a new chat can be dragged with a mouse: they follow the
// pointer, glide when thrown and settle on a card, and a drag never opens one.
test.use({ serviceWorkers: "block" });
const project = { id: "p1", name: "Cave", root: "/repo/cave" };
const NAMES = ["Nova", "Sage", "Cody", "Echo", "Rune", "Iris", "Onyx", "Vale", "Wren", "Moss"];

async function openCards(page: Page): Promise<Locator> {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.addInitScript(() => localStorage.setItem("cave:onboarding:dismissed", "1"));
  await page.route("**/api/familiars**", (route) => route.fulfill({ json: { ok: true, familiars: NAMES.map((name) => ({
    id: name.toLowerCase(), display_name: name, role: "Familiar", status: "active", harness: "codex", icon: "ph:sparkle-fill",
  })) } }));
  await page.route("**/api/familiars/*/backdrop", (route) => route.fulfill({ status: 204 }));
  await page.route("**/api/projects**", (route) => route.fulfill({ json: { ok: true, projects: [{ ...project, access: "write" }] } }));
  await page.route("**/api/sessions/list**", (route) => route.fulfill({ json: { ok: true, sessions: [] } }));
  await installCompletedFirstUse(page, { project, familiarIds: NAMES.map((name) => name.toLowerCase()), actingFamiliarId: "nova", harness: "codex", permissionMode: "full" });
  await page.goto("/?mode=chat", { waitUntil: "domcontentloaded" });
  const strip = page.getByRole("list", { name: "Familiars", exact: true });
  await expect(strip).toBeVisible({ timeout: 45_000 });
  await expect(strip.getByRole("button")).toHaveCount(NAMES.length + 1);
  return strip;
}

const left = (strip: Locator) => strip.evaluate((el) => el.scrollLeft);
/** Distance from the strip's start to the nearest card edge. */
const offCard = (strip: Locator) => strip.evaluate((el) => {
  const pad = Number.parseFloat(getComputedStyle(el).paddingLeft);
  const max = el.scrollWidth - el.clientWidth;
  return Math.min(...[...el.children].map((card) => Math.abs((card as HTMLElement).offsetLeft - (el as HTMLElement).offsetLeft - pad - el.scrollLeft)), Math.abs(max - el.scrollLeft));
});
const settled = (strip: Locator) => expect(strip).not.toHaveAttribute("data-gliding", "true", { timeout: 5_000 });

async function drag(page: Page, strip: Locator, by: number, { hold = false } = {}) {
  const box = (await strip.boundingBox())!;
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  for (let step = 1; step <= 8; step++) await page.mouse.move(x + (by * step) / 8, y);
  if (hold) await page.waitForTimeout(160);
}

test("the familiar cards follow a mouse drag, glide when thrown, and settle on a card", async ({ page, isMobile }) => {
  test.skip(isMobile, "Touch keeps the browser's own scrolling.");
  const strip = await openCards(page);

  // One to one while it is held.
  await drag(page, strip, -200, { hold: true });
  expect(Math.abs(await left(strip) - 200)).toBeLessThan(3);
  await expect(strip).toHaveAttribute("data-dragging", "true");
  await page.mouse.up();
  await settled(strip);
  expect(await offCard(strip)).toBeLessThan(2);

  // Letting go mid-throw carries on past where the pointer stopped.
  await strip.evaluate((el) => { el.scrollLeft = 0; });
  await drag(page, strip, -160);
  await page.mouse.up();
  await settled(strip);
  expect(await left(strip)).toBeGreaterThan(300);
  expect(await offCard(strip)).toBeLessThan(2);

  // Past the first card it stretches, then springs back.
  await strip.evaluate((el) => { el.scrollLeft = 0; });
  await drag(page, strip, 220, { hold: true });
  const pulled = await strip.evaluate((el) => Number.parseFloat(getComputedStyle(el).getPropertyValue("--strip-stretch")));
  expect(pulled).toBeGreaterThan(40);
  expect(pulled).toBeLessThan(220);
  await page.mouse.up();
  await settled(strip);
  expect(await left(strip)).toBeLessThan(2);
  expect(await strip.evaluate((el) => el.style.getPropertyValue("--strip-stretch"))).toBe("");

  // None of that opened a chat; a plain press does.
  await expect(strip).toBeVisible();
  await strip.getByRole("button", { name: "Start a chat with Nova" }).click();
  await expect(page.getByRole("heading", { name: "Chat with Nova", exact: true })).toBeVisible();
});

test("with reduced motion the cards still drag, and land without a glide", async ({ page, isMobile }) => {
  test.skip(isMobile, "Touch keeps the browser's own scrolling.");
  await page.emulateMedia({ reducedMotion: "reduce" });
  const strip = await openCards(page);
  await drag(page, strip, -240, { hold: true });
  await page.mouse.up();
  await expect(strip).not.toHaveAttribute("data-gliding", "true");
  expect(await offCard(strip)).toBeLessThan(2);
  expect(await left(strip)).toBeGreaterThan(100);
});
