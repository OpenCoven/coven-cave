import { expect, test } from "@playwright/test";
import { seedFirstProjectGate } from "./fixtures/first-project-gate";
import { installCompletedFirstUse } from "./fixtures/first-use";

// Chat before the first familiar or project exists (#5982). Daemon-less:
// every route is mocked, so these journeys run on CI's E2E path.
test.use({ serviceWorkers: "block" });

test.describe("Chat before the first familiar", () => {
  test.describe.configure({ timeout: 120_000 });
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem("cave:workspace:project-scope:v1", "null");
      localStorage.setItem("cave:workspace:familiar-scope-by-project:v1", JSON.stringify({ "__all-projects__": [] }));
    });
  });

  test("zero familiars: Chat offers Summon a familiar and opens the Summoning circle", async ({ page }) => {
    await page.context().addCookies([
      { name: "cave_onboarding_dismissed", value: "1", domain: "127.0.0.1", path: "/" },
    ]);
    await page.addInitScript(() => {
      localStorage.setItem("cave:onboarding:dismissed", "1");
    });
    await page.route("**/api/familiars**", (route) => route.fulfill({ json: { ok: true, familiars: [] } }));
    await page.route("**/api/projects**", (route) => route.fulfill({ json: { ok: true, projects: [] } }));
    await page.route("**/api/sessions/list**", (route) => route.fulfill({ json: { ok: true, sessions: [] } }));
    await installCompletedFirstUse(page, { project: { id: "removed-home-project", name: "Previous project", root: "/tmp/removed-home-project" }, familiarIds: ["former-familiar"], actingFamiliarId: "former-familiar", repairReason: "project" });
    await page.goto("/");

    const summon = page.getByRole("button", { name: "Summon a familiar", exact: true });
    await expect(summon).toBeVisible({ timeout: 60_000 });
    await expect(page.getByText("Summon your first familiar", { exact: true })).toBeVisible();
    await expect(page.getByRole("dialog", { name: "Create your first project" })).toHaveCount(0);

    await summon.click();
    await expect(page.getByRole("dialog", { name: "Summoning circle" })).toBeVisible({ timeout: 30_000 });
  });

  test("one familiar can send from its registered workspace after a legacy projectless shortcut", async ({ page }) => {
    await seedFirstProjectGate(page);
    await page.route("**/api/projects**", route => route.fulfill({ json: { ok: true, projects: [{ id: "cody", name: "Cody", root: "/tmp/cody", access: "write", workspaceFamiliarIds: ["cody"] }] } }));
    await installCompletedFirstUse(page, { project: { id: "removed-home-project", name: "Previous project", root: "/tmp/removed-home-project" }, familiarIds: ["cody"], actingFamiliarId: "cody", repairReason: "project" });
    const send = page.waitForRequest(request => request.url().endsWith("/api/chat/send") && request.method() === "POST");
    await page.route("**/api/chat/send", route => route.fulfill({ status: 200, contentType: "text/event-stream", body: "data: [DONE]\n\n" }));
    await page.goto("/");
    await expect(page.locator(".chat-surface")).toBeVisible();
    await page.evaluate(() => window.dispatchEvent(new CustomEvent("cave:agents-new-chat", {
      detail: { familiarId: "cody", initialControls: { noProject: true } },
    })));
    const composer = page.getByTestId("chat-main").getByRole("textbox", { name: "Message", exact: true });
    await expect(composer).toBeEditable();
    await composer.fill("Start something");
    await composer.press("Enter");
    expect((await send).postDataJSON()).toMatchObject({ familiarId: "cody", projectRoot: "/tmp/cody" });
    await expect(page.getByRole("dialog", { name: "Create your first project" })).toHaveCount(0);
  });
});
