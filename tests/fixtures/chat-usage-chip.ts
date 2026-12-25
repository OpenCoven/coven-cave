import { expect, type Page } from "@playwright/test";

// #6734 C1: a settled chat whose header carries the usage chip. Every API the
// header touches is mocked, and /api/chat/usage answers with `snapshot`.

const SESSION_ID = "usage-chip";
const ISO = "2026-06-04T10:00:00.000Z";
const PROJECT_ROOT = "/repo";

const totals = (tokens: number, costUsd = 0) => ({
  inputTokens: tokens,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheCreationTokens: 0,
  totalTokens: tokens,
  costUsd,
});

const PERIOD = { id: "monthly", label: "Monthly", startsAt: "2026-06-01T00:00:00.000Z", endsAt: "2026-07-01T00:00:00.000Z" };

export const USAGE_DAYS = [
  { date: "2026-06-01", totalTokens: 120_000, costUsd: 0.9 },
  { date: "2026-06-02", totalTokens: 0, costUsd: 0 },
  { date: "2026-06-03", totalTokens: 340_000, costUsd: 2.1 },
  { date: "2026-06-04", totalTokens: 60_000, costUsd: 0.4 },
];

/** No plan limits, 520k tokens this month: the default most people see. */
export const UNLIMITED_SNAPSHOT = {
  model: "anthropic/claude-opus-5-5",
  availability: "unconfigured",
  source: "local-conversations",
  updatedAt: ISO,
  period: PERIOD,
  totals: totals(520_000, 3.4),
  windows: {
    tokens: { id: "monthly-tokens", title: "Monthly", used: 520_000, unit: "tokens", resetsAt: PERIOD.endsAt, usageKnown: true, limitKnown: false },
  },
  days: USAGE_DAYS,
};

/** A 1M-token and $10 plan: the chip leads with the plan, the popover adds meters. */
export const LIMITED_SNAPSHOT = {
  ...UNLIMITED_SNAPSHOT,
  availability: "estimated",
  planName: "Team",
  windows: {
    tokens: { id: "monthly-tokens", title: "Monthly", used: 520_000, limit: 1_000_000, unit: "tokens", usedPercent: 52, remainingPercent: 48, resetsAt: PERIOD.endsAt, usageKnown: true, limitKnown: true },
    cost: { id: "monthly-cost", title: "Monthly spend", used: 3.4, limit: 10, unit: "usd", usedPercent: 34, remainingPercent: 66, resetsAt: PERIOD.endsAt, usageKnown: true, limitKnown: true },
  },
};

/** Nothing used and no limits: no chip at all. */
export const EMPTY_SNAPSHOT = { ...UNLIMITED_SNAPSHOT, totals: totals(0), days: USAGE_DAYS.map((day) => ({ ...day, totalTokens: 0, costUsd: 0 })) };

export async function openUsageChipChat(page: Page, snapshot: object) {
  await page.context().routeWebSocket((url) => url.pathname !== "/_next/hmr", (socket) => socket.close());
  await page.route("**/api/milestones", (route) => route.fulfill({ json: { ok: true, awarded: [] } }));
  await page.addInitScript(() => {
    localStorage.setItem("cave:onboarding:dismissed", "1");
    localStorage.setItem("cave:active-familiar", "nova");
    localStorage.setItem("cave:familiar:nova:last-surface", "chat");
    localStorage.setItem("cave:shell:nav-open", "1");
    localStorage.setItem("cave:shell:nav-open:source", "user");
  });
  await page.route("**/api/familiars**", (route) => route.fulfill({
    json: { ok: true, familiars: [{ id: "nova", display_name: "Nova", role: "Orchestrator", status: "active", icon: "ph:sparkle-fill" }] },
  }));
  await page.route("**/api/projects**", (route) => route.fulfill({
    json: { ok: true, projects: [{ id: "p1", name: "Cave", root: PROJECT_ROOT, access: "write" }] },
  }));
  await page.route("**/api/sessions/list**", (route) => route.fulfill({
    json: { ok: true, sessions: [{
      id: SESSION_ID, title: "Usage this month", familiarId: "nova", status: "idle",
      project_root: PROJECT_ROOT, harness: "claude", model: "anthropic/claude-opus-5-5",
      runtime: `local:${PROJECT_ROOT}`, exit_code: null, archived_at: null,
      created_at: ISO, updated_at: ISO,
    }] },
  }));
  await page.route("**/api/chat/conversation/**", (route) => route.fulfill({
    json: {
      ok: true,
      context: { task: null, tasks: [], github: [] },
      conversation: {
        familiarId: "nova",
        activeLeafId: "answer",
        turns: [
          { id: "request", parentId: null, role: "user", text: "How much have we used?", createdAt: ISO },
          { id: "answer", parentId: "request", role: "assistant", text: "Here is this month.", lifecycle: "complete", createdAt: ISO,
            usage: { inputTokens: 1200, outputTokens: 300 } },
        ],
      },
    },
  }));
  // A settled header needs a reachable daemon; offline keeps the live meta.
  await page.route("**/api/daemon/connection**", (route) => route.fulfill({ json: { ok: true, running: true, connected: true, availability: "online", targetMode: "local", target: { mode: "local" } } }));
  await page.route("**/api/chat/usage**", (route) => route.fulfill({ json: { ok: true, snapshot } }));
  await page.goto(`/?mode=chat#chat-${SESSION_ID}`, { waitUntil: "domcontentloaded" });
  await expect(page.locator(".cave-chat-linear-header")).toBeVisible({ timeout: 45_000 });
  await expect(page.locator(".shell-frame")).toHaveAttribute("data-settled", "", { timeout: 45_000 });
}
