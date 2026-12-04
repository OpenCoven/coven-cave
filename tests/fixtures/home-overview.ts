import type { Page } from "@playwright/test";
import { createOnboardingBootstrapState, ONBOARDING_BOOTSTRAP_BOUNDARIES } from "../../src/lib/onboarding-bootstrap";
import { createDefaultPreferences } from "../../src/lib/preferences-schema";
import { installCompletedFirstUse } from "./first-use";

export const ISO = "2026-11-04T10:00:00.000Z";
const PROJECT = { id: "overview-project", name: "Overview project", root: "/repo", access: "write", createdAt: ISO, updatedAt: ISO };
const FAMILIARS = [
  { id: "nova", display_name: "Shared name", role: "Orchestrator", status: "active", icon: "ph:moon" },
  { id: "echo", display_name: "Shared name", role: "Correspondence", status: "active", icon: "ph:moon" },
];
export function session(id: string, changes: object = {}) {
  return { id, familiarId: "nova", title: id, harness: "hermes", runtime: "local:/repo", status: "completed", project_root: "/repo", exit_code: 0, archived_at: null, created_at: ISO, updated_at: ISO, attention: { state: "none", since: null, reason: null }, ...changes };
}
const INITIAL = [
  session("approval", { title: "Review the bounded request", attention: { state: "awaiting-human", reason: "approval", since: ISO } }),
  session("work", { title: "Compare the sources", status: "running" }),
  session("complete", { title: "Reported completion" }),
  session("unknown", { title: "Unrecognized producer state", status: "future-status" }),
  session("elsewhere", { title: "A request in another project", project_root: "/other", attention: { state: "awaiting-human", reason: "input", since: ISO } }),
];

export async function installOverviewFixture(page: Page, initialHttp = 200, inboxItems: object[] = []) {
  const state = { rows: INITIAL.map((row) => ({ ...row })), degraded: false, http: initialHttp, connection: "running", holdEcho: false, releaseEcho: () => {}, reads: 0, lastSuccessfulFamiliar: null as string | null, preferences: createDefaultPreferences(true) };
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.context().addCookies([{ name: "cave_onboarding_dismissed", value: "1", domain: "127.0.0.1", path: "/" }]);
  await page.addInitScript(() => {
    localStorage.setItem("cave:onboarding:dismissed", "1");
    localStorage.setItem("cave:active-familiar", "nova");
    localStorage.setItem("cave:shell:nav-open", "0");
    localStorage.setItem("cave:shell:nav-open:source", "user");
    localStorage.setItem("cave:familiar:nova:last-surface", "home");
    localStorage.setItem("cave:familiar:echo:last-surface", "home");
    localStorage.setItem("cave:workspace:project-scope:v1", JSON.stringify("overview-project"));
    localStorage.setItem("cave:workspace:familiar-scope-by-project:v1", JSON.stringify({ "overview-project": ["nova"] }));
  });
  await page.context().routeWebSocket((url) => url.pathname !== "/_next/hmr", (socket) => socket.close());
  await page.route("**/api/**", async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname;
    if (path === "/api/inbox/stream") {
      await route.fulfill({ contentType: "text/event-stream", body: inboxItems.length ? `data: ${JSON.stringify({ type: "snapshot", items: inboxItems })}\n\n` : ": idle inbox fixture\n\n" });
      return;
    }
    const bootstrap = createOnboardingBootstrapState(true);
    let payload: object = { ok: true };
    if (path === "/api/onboarding/bootstrap") payload = { ...bootstrap, ok: true, complete: true, needsSetup: false, status: "complete", stages: bootstrap.stages.map((stage) => ({ ...stage, status: "complete" })), boundaries: ONBOARDING_BOOTSTRAP_BOUNDARIES };
    else if (path === "/api/onboarding/status") payload = { ok: true, complete: true, steps: {}, tools: [] };
    else if (path === "/api/preferences") payload = { ok: true, preferences: state.preferences };
    else if (path === "/api/familiars") payload = { ok: true, familiars: FAMILIARS };
    else if (path === "/api/projects") payload = { ok: true, projects: [PROJECT] };
    else if (path === "/api/queue/project") payload = { ok: true, projectId: PROJECT.id, project: PROJECT };
    else if (path === "/api/daemon/connection") payload = state.connection === "running" ? { ok: true, running: true, connected: true, target: { mode: "local" } } : { ok: false, running: false, target: { mode: "hub" }, availability: "unreachable" };
    else if (path === "/api/inbox") payload = { ok: true, items: inboxItems };
    else if (path === "/api/board") payload = { ok: true, cards: [] };
    else if (path === "/api/memory") payload = { ok: true, entries: [] };
    else if (path === "/api/sessions/list") {
      state.reads += 1;
      if (url.searchParams.get("familiarId") === "echo") {
        if (state.holdEcho) await new Promise<void>((resolve) => { state.releaseEcho = resolve; });
        payload = { ok: true, sessions: [session("echo-session", { familiarId: "echo", title: "Echo’s exact session" })] };
      } else payload = { ok: true, sessions: state.rows, degraded: state.degraded };
      const status = state.http;
      await route.fulfill({ status, json: payload });
      if (status === 200) state.lastSuccessfulFamiliar = url.searchParams.get("familiarId");
      return;
    } else if (path.startsWith("/api/chat/conversation/")) payload = { ok: true, context: { task: null, tasks: [], github: [] }, conversation: { familiarId: "nova", activeLeafId: "answer", turns: [{ id: "answer", parentId: null, role: "assistant", text: "Exact existing conversation.", createdAt: ISO }] } };
    await route.fulfill({ json: payload });
  });
  await installCompletedFirstUse(page, { project: PROJECT, familiarIds: ["nova", "echo"], actingFamiliarId: "nova", harness: "hermes" });
  return { state, errors };
}
