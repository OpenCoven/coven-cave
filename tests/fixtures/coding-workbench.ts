import { expect, type Page, type Route } from "@playwright/test";

const CODING_SESSION_ISO = "2026-06-12T10:00:00.000Z";
export const REPO_CHAT_ROOT = "/repo/alpha";

export function codingSession(overrides: Record<string, unknown>) {
  return {
    status: "running",
    origin: "chat",
    harness: "claude",
    familiarId: "nova",
    model: "openclaw-local",
    runtime: "local",
    exit_code: null,
    archived_at: null,
    created_at: CODING_SESSION_ISO,
    updated_at: CODING_SESSION_ISO,
    ...overrides,
  };
}

export const REPO_CHAT_SESSION = codingSession({
  id: "s-repo",
  title: "Refactor auth flow",
  project_root: REPO_CHAT_ROOT,
});

export async function openCodeRailChat(page: Page, sessions: unknown[]) {
  // Keep the project list unfiltered, the rail unpinned, and the sidebar wide
  // enough to exercise the regular desktop layout.
  await page.addInitScript(() => {
    window.localStorage.setItem("cave:active-familiar", "nova");
    window.localStorage.setItem("cave:workspace:project-scope:v1", "null");
    window.localStorage.setItem("cave:familiar:nova:last-surface", "chat");
    window.localStorage.setItem("cave:onboarding:dismissed", "1");
    window.localStorage.setItem("cave:code-rail:pinned:v1", "false");
    window.localStorage.setItem("cave:shell:min-applied:cave.shell.widths.v3", "1");
    window.localStorage.setItem("cave:shell:min-applied:cave.shell.widths.v3.two-pane", "1");
  });
  await page.route("**/api/familiars**", (route) =>
    route.fulfill({ json: { ok: true, familiars: [{ id: "nova", display_name: "Nova", role: "Orchestrator", status: "active", icon: "ph:sparkle-fill" }] } }),
  );
  await page.route("**/api/sessions/list**", (route) => route.fulfill({ json: { ok: true, sessions } }));
  await page.route("**/api/projects**", (route) =>
    route.fulfill({
      json: { ok: true, projects: [{ id: "repo-alpha", name: "alpha", root: REPO_CHAT_ROOT, access: "write", createdAt: CODING_SESSION_ISO, updatedAt: CODING_SESSION_ISO }] },
    }),
  );
  const daemonStatus = (route: Route) =>
    route.fulfill({ json: { running: true, availability: "online", target: { mode: "local" } } });
  await page.route("**/api/daemon/status**", daemonStatus);
  await page.route("**/api/daemon/connection**", daemonStatus);
  await page.route("**/api/inbox**", (route) => route.fulfill({ json: { ok: true, items: [], unreadCount: 0 } }));
  await page.route("**/api/chat/conversation/**", (route) =>
    route.fulfill({
      json: { ok: true, conversation: { turns: [{ id: "t1", role: "assistant", text: "On it.", createdAt: CODING_SESSION_ISO }] }, context: {} },
    }),
  );
  await page.goto("/?mode=chat");
  await page.waitForSelector(".chat-surface", { timeout: 30_000 });
}

export async function openRailSession(page: Page, title: string) {
  await page.locator(".chat-sidebar").getByText(title, { exact: false }).first().click();
}

export async function switchWorkbenchSession(page: Page, id: string, allLocal = false) {
  if (await page.getByTestId("code-workbench").isVisible()) {
    await page.locator(".code-picker__trigger:visible").click();
    const picker = page.getByRole("dialog", { name: "Switch session" });
    if (allLocal) await picker.getByRole("button", { name: /^All local/ }).click();
    await picker.locator(`[data-code-session-id="${id}"]`).click();
  } else {
    const list = page.getByRole("navigation", { name: "Coding sessions" });
    await list.locator(`[data-code-session-id="${id}"]`).click();
    await page.getByRole("button", { name: "Open workbench", exact: true }).click();
  }
}

export async function openDesk(page: Page) {
  await page.goto("/?mode=code", { waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: "Open workbench", exact: true }).click();
  const desk = page.getByTestId("code-workbench");
  await expect(desk).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("code-workbench-tree")).toBeVisible({ timeout: 30_000 });
  return desk;
}

export function waitForChangesListResponse(page: Page, projectRoot: string) {
  return page.waitForResponse((response) => {
    const url = new URL(response.url());
    return url.pathname === "/api/changes" &&
      url.searchParams.get("projectRoot") === projectRoot &&
      !url.searchParams.has("path") &&
      !url.searchParams.has("checkpoints") &&
      !url.searchParams.has("branches");
  });
}

export async function shortenCommitTimeout(page: Page) {
  await page.addInitScript(() => {
    const native = AbortSignal.timeout.bind(AbortSignal);
    AbortSignal.timeout = (ms: number) => {
      if (ms !== 180_000) return native(ms);
      const controller = new AbortController();
      setTimeout(() => controller.abort(new DOMException("signal timed out", "TimeoutError")), 600);
      return controller.signal;
    };
  });
}
