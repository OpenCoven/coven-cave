import { expect, test, type Page } from "@playwright/test";
import {
  buildChatUsagePlanSnapshot,
  withProviderQuota,
  type ChatUsagePlanSnapshot,
} from "../src/lib/chat-usage-plan";

// #6854: an Antigravity CLI chat's usage chip carries AGY's own quota for
// the selected model's group. When AGY cannot report one (signed out), the
// chip falls back to the local snapshot, which an unconfigured plan hides.

const SESSION_ID = "agy-usage-chip";
const ISO = "2026-12-10T10:00:00.000Z";
const PROJECT_ROOT = "/repo";

test.use({ timezoneId: "UTC" });

const LOCAL = buildChatUsagePlanSnapshot({
  model: "gemini-4-neon",
  availability: "unconfigured",
  source: "local-conversations",
  updatedAt: ISO,
  period: { id: "monthly", label: "Monthly", startsAt: "2026-12-01T00:00:00.000Z", endsAt: "2027-01-01T00:00:00.000Z" },
  totals: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0, totalTokens: 0, costUsd: 0 },
});

const QUOTA = withProviderQuota(LOCAL, {
  provider: "Antigravity CLI",
  group: "Gemini Models",
  buckets: [
    { id: "gemini-weekly", title: "weekly", remainingFraction: 0.9696504473686218, resetsAt: "2026-12-17T05:39:51.000Z" },
    { id: "gemini-5h", title: "5-hour", remainingFraction: 0.9434619545936584, resetsAt: "2026-12-10T10:39:51.000Z" },
  ],
});

async function openAgyChat(page: Page, snapshot: ChatUsagePlanSnapshot) {
  const usageQueries: string[] = [];
  await page.route("**/api/milestones", (route) => route.fulfill({ json: { ok: true, awarded: [] } }));
  for (const pattern of ["**/api/daemon/status**", "**/api/daemon/connection**"]) {
    await page.route(pattern, (route) => route.fulfill({ json: { ok: true, running: true, connected: true, availability: "online", target: { mode: "local" } } }));
  }
  await page.addInitScript(() => {
    localStorage.setItem("cave:onboarding:dismissed", "1");
    localStorage.setItem("cave:active-familiar", "lyra");
    localStorage.setItem("cave:familiar:lyra:last-surface", "chat");
  });
  await page.route("**/api/familiars**", (route) => route.fulfill({
    json: { ok: true, familiars: [{ id: "lyra", display_name: "Lyra", role: "Researcher", status: "active", harness: "agy", icon: "ph:sparkle-fill" }] },
  }));
  await page.route("**/api/projects**", (route) => route.fulfill({
    json: { ok: true, projects: [{ id: "p1", name: "Cave", root: PROJECT_ROOT, access: "write" }] },
  }));
  await page.route("**/api/sessions/list**", (route) => route.fulfill({
    json: { ok: true, sessions: [{
      id: SESSION_ID, title: "Quota check", familiarId: "lyra", status: "idle",
      project_root: PROJECT_ROOT, harness: "agy", model: "gemini-4-neon",
      runtime: `local:${PROJECT_ROOT}`, exit_code: null, archived_at: null,
      created_at: ISO, updated_at: ISO,
    }] },
  }));
  await page.route("**/api/chat/conversation/**", (route) => route.fulfill({
    json: {
      ok: true,
      context: { task: null, tasks: [], github: [] },
      conversation: {
        familiarId: "lyra",
        activeLeafId: "answer",
        turns: [
          { id: "request", parentId: null, role: "user", text: "Reply with the word ok", createdAt: ISO },
          { id: "answer", parentId: "request", role: "assistant", text: "ok", lifecycle: "complete", createdAt: ISO, usage: { inputTokens: 12, outputTokens: 1 } },
        ],
      },
    },
  }));
  await page.route(/\/api\/chat\/usage(?:\?.*)?$/, (route) => {
    usageQueries.push(new URL(route.request().url()).search);
    return route.fulfill({ json: { ok: true, snapshot } });
  });
  await page.goto(`/?mode=chat#chat-${SESSION_ID}`, { waitUntil: "domcontentloaded" });
  await expect(page.locator(".cave-chat-meta-line--complete")).toBeVisible({ timeout: 45_000 });
  return usageQueries;
}

test("an AGY chat's usage chip shows the tightest quota bucket of the model's group (#6854)", async ({ page }) => {
  const queries = await openAgyChat(page, QUOTA);
  const chip = page.locator(".cave-chat-meta-line__usage-plan");
  await expect(chip).toHaveText(/Gemini Models 94% left \(5-hour\)/);
  await expect(chip).toHaveAttribute(
    "title",
    /^Gemini Models quota, reported by Antigravity CLI · 5-hour 94% left, resets .+ · weekly 97% left, resets .+ · model gemini-4-neon$/,
  );
  expect(queries.some((query) => new URLSearchParams(query).get("familiarId") === "lyra")).toBe(true);
});

test("a signed-out AGY falls back to the local snapshot, which hides the chip (#6854)", async ({ page }) => {
  const queries = await openAgyChat(page, LOCAL);
  await expect.poll(() => queries.length).toBeGreaterThan(0);
  await expect(page.locator(".cave-chat-meta-line__usage-plan")).toHaveCount(0);
});
