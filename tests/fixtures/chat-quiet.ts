import { expect, type Locator, type Page } from "@playwright/test";
import { installCompletedFirstUse } from "./first-use";

// One made-up chat for the quiet-Chat specs (#7312): saved turns, or a reply
// the test writes one frame at a time through a scripted send.

export const PROJECT = { id: "quiet-project", name: "Moonlight", root: "/tmp/moonlight" };
export const CHAT_ID = "quiet-chat";
const at = (minutesAgo: number) => new Date(Date.now() - minutesAgo * 60_000).toISOString();

export type Frame = Record<string, unknown> & { kind: string };
export type Turn = Record<string, unknown>;

const RUN_ID = "11111111-1111-4111-8111-111111111111";
let sequence = 0;

/** One tool call as the server saves it, with the record that puts it in order. */
export function tool(id: string, name: string, input: unknown, output?: string, extra: Turn = {}): Turn {
  const status = (extra.status as string | undefined) ?? "ok";
  const settled = status !== "running";
  const first = Date.UTC(2026, 11, 1, 9, 30);
  return {
    id, name, status, input: JSON.stringify(input), ...(output === undefined ? {} : { output }), ...(settled ? { durationMs: 240 } : {}), textOffset: 0,
    activity: {
      schemaVersion: 1, runId: RUN_ID, attemptId: RUN_ID, callId: id, phase: status, source: "runtime-report",
      producer: { harness: "claude", version: null, protocol: null },
      firstObservedAt: first, sequence: ++sequence, updatedAt: first + 240, executionObservedAt: first, terminalObservedAt: settled ? first + 240 : null,
      authority: { binding: "unavailable", approval: "unavailable", effect: "unavailable" },
    },
    ...extra,
  };
}

export function userTurn(text = "Make the import faster.", extra: Turn = {}): Turn {
  return { id: "u1", parentId: null, role: "user", text, createdAt: at(6), ...extra };
}

export function replyTurn(text: string, extra: Turn = {}): Turn {
  return { id: "a1", parentId: "u1", role: "assistant", text, createdAt: at(5), durationMs: 14_300, lifecycle: "complete", ...extra };
}

export type QuietChat = {
  turns?: Turn[];
  sessions?: Turn[];
  offline?: boolean;
  /** Open the page here instead of in the chat. */
  path?: string;
  mode?: "dark" | "light";
};

/** Opens the chat and returns its panel. Later `page.route` calls win. */
export async function openQuietChat(page: Page, chat: QuietChat = {}): Promise<Locator> {
  const turns = chat.turns ?? [{ id: "a0", parentId: null, role: "assistant", text: "Ready when you are.", createdAt: at(30), lifecycle: "complete" }];
  await page.addInitScript((mode) => {
    localStorage.setItem("cave:onboarding:dismissed", "1");
    localStorage.setItem("cave:active-familiar", "nova");
    localStorage.setItem("cave:familiar:nova:last-surface", "chat");
    localStorage.setItem("coven-mode", mode);
    const native = window.fetch.bind(window);
    const encoder = new TextEncoder();
    window.fetch = (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (new URL(url, location.href).pathname !== "/api/chat/send") return native(input, init);
      return Promise.resolve(new Response(new ReadableStream({
        start(controller) {
          (window as unknown as { quietFrame?: (frame: unknown) => void }).quietFrame = (frame) => {
            controller.enqueue(encoder.encode(`data: ${JSON.stringify(frame)}\n\n`));
            if ((frame as { kind: string }).kind === "done") controller.close();
          };
          // Stop ends the page's side of the reply, as a real request would.
          init?.signal?.addEventListener("abort", () => controller.error(new DOMException("Stopped", "AbortError")));
        },
      }), { headers: { "content-type": "text/event-stream" } }));
    };
  }, chat.mode ?? "dark");
  await installCompletedFirstUse(page, { project: PROJECT, familiarIds: ["nova"], actingFamiliarId: "nova", harness: "claude" });
  const json = (pattern: string, body: unknown) => page.route(pattern, (route) => route.fulfill({ json: body as object }));
  await json("**/api/familiars**", { ok: true, familiars: [
    { id: "nova", display_name: "Nova", role: "Orchestrator", status: "active", harness: "claude", icon: "ph:sparkle-fill" },
    { id: "sage", display_name: "Sage", role: "Research", status: "active", harness: "codex", icon: "ph:leaf" },
  ] });
  await json("**/api/projects**", { ok: true, projects: [{ ...PROJECT, access: "write", workspaceFamiliarIds: ["nova"], createdAt: at(9000), updatedAt: at(9) }] });
  await json("**/api/sessions/list**", { ok: true, sessions: chat.sessions ?? [quietSession()] });
  await json("**/api/chat/conversation/**", {
    ok: true, context: { task: null, github: [] },
    conversation: { familiarId: "nova", activeLeafId: turns.at(-1)?.id, createdAt: at(600), turns },
  });
  await json("**/api/daemon/connection**", chat.offline
    ? { running: false, availability: "offline", reason: "daemon offline", target: { mode: "local" } }
    : { ok: true, running: true, connected: true, target: { mode: "local" } });
  await page.goto(chat.path ?? `/#chat-${CHAT_ID}`, { waitUntil: "domcontentloaded" });
  const main = page.getByTestId("chat-main");
  if (!chat.path) await expect(main.locator(".cave-composer-input").first()).toBeVisible({ timeout: 45_000 });
  return main;
}

export function quietSession(extra: Turn = {}): Turn {
  return {
    id: CHAT_ID, title: "Faster import", status: "completed", origin: "chat", project_root: PROJECT.root,
    harness: "claude", familiarId: "nova", exit_code: 0, archived_at: null, created_at: at(60), updated_at: at(5),
    attention: { state: "none", since: null, reason: null }, ...extra,
  };
}

/** Sends a message; the reply then waits for `writeReply`. */
export async function askQuietly(page: Page, main: Locator, text = "Make the import faster."): Promise<void> {
  await main.locator(".cave-composer-input").first().fill(text);
  await main.getByRole("button", { name: "Send message" }).click();
  await page.waitForFunction(() => "quietFrame" in window);
}

export async function writeReply(page: Page, ...frames: Frame[]): Promise<void> {
  for (const frame of frames) {
    await page.evaluate((next) => (window as unknown as { quietFrame: (frame: unknown) => void }).quietFrame(next), frame);
  }
}
