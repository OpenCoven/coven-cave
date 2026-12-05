import type { Page } from "@playwright/test";
import { FIRST_PROJECT_GATE_PENDING_KEY } from "../../src/lib/first-project-gate-retry";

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

/** An earlier version registered this project but did not finish the grant. */
export async function openFirstProjectGate(page: Page) {
  await seedFirstProjectGate(page);
  const project = { id: "retry-project", name: "Retry project", root: "/tmp/retry-project" };
  await page.addInitScript(({ key, snapshot }) => {
    sessionStorage.setItem(key, JSON.stringify(snapshot));
  }, { key: FIRST_PROJECT_GATE_PENDING_KEY, snapshot: { familiarId: "cody", project } });
  await page.route("**/api/projects**", (route) => {
    const scoped = new URL(route.request().url()).searchParams.has("familiarId");
    return route.fulfill({ json: { ok: true, projects: scoped ? [] : [project] } });
  });
  await page.goto("/?mode=home");
  const gate = page.getByRole("dialog", { name: "Give this familiar project access" });
  await gate.waitFor({ timeout: 60_000 });
  return gate;
}
