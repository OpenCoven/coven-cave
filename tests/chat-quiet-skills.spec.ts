import { expect, test, type Page } from "@playwright/test";
import { openQuietChat } from "./fixtures/chat-quiet";

test.use({ serviceWorkers: "block" });

const entry = (id: string, extra: Record<string, unknown> = {}) => ({
  id, slug: `acme/${id}`, name: id, owner: "acme", repo: "skills", description: `Helps with ${id}.`, tags: [], topics: [], agents: [],
  trust: { official: false, audited: false, source: "registry" }, installed: false, installsAllTime: 0, weeklyInstalls: [], trendScore: 0, hotScore: 0, source: "registry", ...extra,
});

async function skillsMenu(page: Page) {
  await page.getByRole("button", { name: /^(Tools|Chat options)$/ }).filter({ visible: true }).first().click();
  await page.getByRole("menuitem", { name: "Skills" }).click();
}

test("add a skill and use it without leaving the chat (#7312)", async ({ page }) => {
  let installs = 0;
  await page.route("**/api/skills/local", (route) => route.fulfill({ json: { ok: true, skills: installs > 1 ? [{ id: "release-notes", name: "release-notes" }] : [] } }));
  await page.route("**/api/skills/directory?**", (route) => route.fulfill({ json: { ok: true, source: "live", fetchedAt: "", entries: [entry("release-notes")] } }));
  await page.route("**/api/skills/directory", (route) => route.fulfill({ json: { ok: true, source: "live", fetchedAt: "", entries: [] } }));
  await page.route("**/api/skills/directory/install", (route) => {
    installs += 1;
    return installs === 1 ? route.fulfill({ status: 502, json: { ok: false, error: "install failed" } }) : route.fulfill({ json: { ok: true, installed: true } });
  });
  const main = await openQuietChat(page);
  const box = main.locator(".cave-composer-input").first();
  await box.fill("since v0.5.28");
  await skillsMenu(page);
  await expect(page.getByRole("menuitem", { name: "Browse the Marketplace" })).toBeVisible();
  await page.getByRole("menuitem", { name: "Find a skill…" }).click();

  const dialog = page.getByRole("dialog", { name: "Find a skill" });
  await expect(dialog.getByRole("searchbox", { name: "Search skills" })).toBeFocused();
  await dialog.getByRole("searchbox", { name: "Search skills" }).fill("release");
  await expect(dialog.getByText("From acme/skills")).toBeVisible();
  const add = dialog.getByRole("button", { name: "Add release-notes" });
  if (test.info().project.name !== "desktop") expect((await add.boundingBox())!.height, "easy to tap").toBeGreaterThanOrEqual(44);
  await add.click();
  await expect(dialog.getByText("It couldn’t be added. Check your connection, then try again.")).toBeVisible();
  await dialog.getByRole("button", { name: "Try adding again: release-notes" }).click();
  await dialog.getByRole("button", { name: "Use release-notes" }).click();

  await expect(dialog).toHaveCount(0);
  await expect(box).toHaveValue("/skill release-notes since v0.5.28");
  await expect(page).toHaveURL(/quiet-chat/);
  // Typing carries on in the message, and the chat already knows the new skill.
  await expect(box).toBeFocused();
  await expect.poll(() => box.evaluate((element: HTMLTextAreaElement) => element.selectionStart)).toBe("/skill release-notes ".length);
  await box.evaluate((element: HTMLTextAreaElement) => element.setSelectionRange(element.value.length, element.value.length));
  await page.keyboard.type(" only");
  await expect(box).toHaveValue("/skill release-notes since v0.5.28 only");
  await main.getByRole("button", { name: "Send message" }).click();
  await page.waitForFunction(() => "quietFrame" in window);
  await expect(page.getByText(/Unknown skill/)).toHaveCount(0);
});

test("a search with no matches doesn't blame the directory (#7312)", async ({ page }) => {
  await page.route("**/api/skills/local", (route) => route.fulfill({ json: { ok: true, skills: [] } }));
  await page.route("**/api/skills/directory**", (route) => route.fulfill({ json: { ok: true, source: "live", fetchedAt: "", entries: [] } }));
  await openQuietChat(page);
  await skillsMenu(page);
  await page.getByRole("menuitem", { name: "Find a skill…" }).click();
  const dialog = page.getByRole("dialog", { name: "Find a skill" });
  await dialog.getByRole("searchbox", { name: "Search skills" }).fill("zzz");
  await expect(dialog.getByText("No skill matches “zzz”.")).toBeVisible();
  await expect(dialog.getByText(/didn’t answer/)).toHaveCount(0);
});

test("a list that couldn't load says so, and nothing made up is offered (#7312)", async ({ page }) => {
  let answers = false;
  await page.route("**/api/skills/local", (route) => answers
    ? route.fulfill({ json: { ok: true, skills: [{ id: "tidy", name: "Tidy" }] } })
    : route.fulfill({ status: 500, json: { ok: false } }));
  await page.route("**/api/skills/directory", (route) => route.fulfill({ json: { ok: true, source: "unavailable", reason: "Directory source unavailable.", fetchedAt: "", entries: [] } }));
  await openQuietChat(page);
  await skillsMenu(page);
  await expect(page.getByText("Your skills couldn’t be loaded.")).toBeVisible();
  await expect(page.getByText("No skills installed yet.")).toHaveCount(0);
  answers = true;
  await page.getByRole("menuitem", { name: "Try again" }).click();
  await expect(page.getByRole("menuitem", { name: "Tidy" })).toBeVisible();

  await page.getByRole("menuitem", { name: "Find a skill…" }).click();
  const dialog = page.getByRole("dialog", { name: "Find a skill" });
  await expect(dialog.getByText(/The skill directory didn’t answer/)).toBeVisible();
  await expect(dialog.getByRole("button", { name: /^Add/ })).toHaveCount(0);
});
