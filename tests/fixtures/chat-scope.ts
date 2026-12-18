import { expect, type Page } from "@playwright/test";
import {
  createOnboardingBootstrapState,
  ONBOARDING_BOOTSTRAP_BOUNDARIES,
  type OnboardingBootstrapState,
} from "../../src/lib/onboarding-bootstrap";

const now = new Date().toISOString();
const initialBootstrap = createOnboardingBootstrapState(true);
const completedBootstrap: OnboardingBootstrapState = {
  ...initialBootstrap,
  complete: true,
  needsSetup: false,
  status: "complete",
  stages: initialBootstrap.stages.map((stage) => ({ ...stage, status: "complete", detail: "Ready in the fixture." })),
};
const cody = { id: "cody", display_name: "Cody", role: "Code Familiar", status: "active", icon: "ph:code" };
const sage = { id: "sage", display_name: "Sage", role: "Research Familiar", status: "active", icon: "ph:book-open" };
const nova = { id: "nova", display_name: "Nova", role: "Orchestrator", status: "active", icon: "ph:sparkle-fill" };
const projects = ["alpha", "beta"].map((id) => ({
  id, name: `Scope ${id}`, root: `/scope/${id}`, access: "write", createdAt: now, updatedAt: now,
}));
const sessionSeeds = [
  { id: "scope-a", project_root: "/scope/alpha", title: "Scope thread A" },
  { id: "scope-b", project_root: "/scope/beta", title: "Scope thread B" },
];

type ScopedProjects = "ok" | "hold" | "fail";

type ChatScopeFixtureOptions = {
  project?: string;
  scopedProjects?: ScopedProjects;
  release?: Promise<void>;
  includeSage?: boolean;
  /** A third familiar with no chats, for several-selected cases. */
  includeNova?: boolean;
  /** Familiars already selected when the app starts. */
  savedFamiliars?: string[];
  /** Holds the introduction's answer, which the saved selection waits for. */
  introductionDelayMs?: number;
  /** Where the app starts. */
  path?: string;
};

/** Seed a wide Chat shell with the acting familiar and every project available. */
export function seedChatAcrossProjects(page: Page, familiarId: string) {
  return page.addInitScript((id) => {
    localStorage.setItem("cave:active-familiar", id);
    localStorage.setItem("cave:workspace:project-scope:v1", "null");
    localStorage.setItem(`cave:familiar:${id}:last-surface`, "chat");
    localStorage.setItem("cave:onboarding:dismissed", "1");
    localStorage.setItem("cave:shell:min-applied:cave.shell.widths.v3", "1");
    localStorage.setItem("cave:shell:min-applied:cave.shell.widths.v3.two-pane", "1");
  }, familiarId);
}

export async function setupChatScope(page: Page, options: ChatScopeFixtureOptions = {}) {
  const familiars = [cody, ...(options.includeSage ? [sage] : []), ...(options.includeNova ? [nova] : [])];
  const sessions = sessionSeeds.map((session) => ({
    ...session, familiarId: options.includeSage && session.id === "scope-b" ? "sage" : "cody",
    status: "completed", origin: "chat", harness: "codex", exit_code: null,
    archived_at: null, created_at: now, updated_at: now, attention: { state: "none", since: null, reason: null },
  }));
  await page.context().routeWebSocket((url) => url.pathname !== "/_next/hmr", (socket) => socket.close());
  await page.addInitScript(({ project, includeSage, savedFamiliars }) => {
    localStorage.setItem("cave:onboarding:dismissed", "1");
    localStorage.setItem("cave:active-familiar", "cody");
    localStorage.setItem("cave:familiar:cody:last-surface", "chat");
    localStorage.setItem("cave:shell:nav-open", "1");
    const filter = savedFamiliars ?? (includeSage ? [] : ["cody"]);
    localStorage.setItem("cave:workspace:familiar-scope-by-project:v1",
      JSON.stringify({ "__all-projects__": filter, alpha: filter, beta: filter }));
    if (project) localStorage.setItem("cave:workspace:project-scope:v1", JSON.stringify(project));
  }, { project: options.project ?? null, includeSage: options.includeSage ?? false, savedFamiliars: options.savedFamiliars ?? null });
  await page.route("**/api/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (request.method() !== "GET") {
      await route.fulfill({ status: 403, json: { ok: false, error: "Fixture forbids live mutations" } });
      return;
    }
    let payload: object = { ok: true };
    if (url.pathname === "/api/onboarding/journey" && options.introductionDelayMs) {
      await new Promise((resolve) => setTimeout(resolve, options.introductionDelayMs));
    }
    if (url.pathname === "/api/onboarding/bootstrap") {
      payload = { ok: true, ...completedBootstrap, boundaries: ONBOARDING_BOOTSTRAP_BOUNDARIES };
    }
    else if (url.pathname === "/api/onboarding/status") payload = { ok: true, complete: true, steps: {}, tools: [] };
    else if (url.pathname === "/api/familiars") payload = { ok: true, familiars };
    else if (url.pathname === "/api/projects") {
      // Only the chat surface's familiar-scoped fetch is held or failed; the
      // workspace's own project list resolves, so the scope itself is valid.
      if (url.searchParams.get("familiarId")) {
        if (options.scopedProjects === "hold") await options.release;
        if (options.scopedProjects === "fail") {
          await route.fulfill({ status: 500, json: { ok: false, error: "projects unavailable" } });
          return;
        }
      }
      payload = { ok: true, projects };
    }
    else if (url.pathname === "/api/sessions/list") payload = { ok: true, sessions };
    else if (url.pathname === "/api/daemon/connection") payload = { ok: true, connected: true, running: true, target: { mode: "local" } };
    else if (url.pathname === "/api/board") payload = { ok: true, cards: [] };
    else if (url.pathname === "/api/inbox") payload = { ok: true, items: [] };
    else if (url.pathname === "/api/github/tasks") payload = { ok: true, tasks: [] };
    else if (url.pathname.startsWith("/api/chat/conversation/")) {
      const id = url.pathname.split("/").at(-1)!;
      payload = {
        ok: true,
        context: null,
        conversation: { id, activeLeafId: `${id}-1`, turns: [{ id: `${id}-1`, parentId: null, role: "user", text: `${id} opened`, createdAt: now }] },
      };
    }
    await route.fulfill({ json: payload });
  });
  await page.context().addCookies([{ name: "cave_onboarding_dismissed", value: "1", domain: "127.0.0.1", path: "/" }]);
  await page.goto(options.path ?? "/?mode=chat");
  await page.waitForFunction(() => {
    window.dispatchEvent(new CustomEvent("cave:navigate-mode", { detail: { mode: "chat" } }));
    return document.querySelector(".chat-surface") !== null;
  }, undefined, { timeout: 30_000 });
  await expect(page.locator(".chat-surface")).toBeVisible({ timeout: 30_000 });
}
