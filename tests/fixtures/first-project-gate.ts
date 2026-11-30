import type { Page } from "@playwright/test";

/** One familiar with no registered projects. */
export async function seedFirstProjectGate(page: Page, options: { activeFamiliar?: boolean } = {}) {
  const activeFamiliar = options.activeFamiliar ?? true;
  await page.context().addCookies([
    { name: "cave_onboarding_dismissed", value: "1", domain: "127.0.0.1", path: "/" },
  ]);
  await page.addInitScript((withActive: boolean) => {
    localStorage.setItem("cave:onboarding:dismissed", "1");
    if (withActive) localStorage.setItem("cave:active-familiar", "cody");
  }, activeFamiliar);
  await page.route("**/api/familiars**", (route) =>
    route.fulfill({
      json: {
        ok: true,
        familiars: [{ id: "cody", display_name: "Cody", role: "Implementer", status: "active", icon: "ph:code" }],
      },
    }),
  );
  await page.route("**/api/projects**", (route) => route.fulfill({ json: { ok: true, projects: [] } }));
  await page.route("**/api/sessions/list**", (route) => route.fulfill({ json: { ok: true, sessions: [] } }));
}

/** Workspace chat is always available. An explicit project-bound command opens setup. */
export async function openFirstProjectGate(page: Page) {
  await seedFirstProjectGate(page);
  await page.goto("/?mode=home");
  const input = page.getByRole("textbox", { name: "Chat message" });
  await input.fill("/review the current changes");
  await page.getByRole("button", { name: "Send message", exact: true }).click();
  const gate = page.getByRole("dialog", { name: "Create your first project" });
  await gate.waitFor({ timeout: 60_000 });
  return gate;
}
