import { firstUseAllowsExecution, FIRST_USE_REQUIRED_MESSAGE } from "./first-use-execution";
import { parseSseBuffer, type GroupStreamEvent } from "./group-chat";
import type { SessionOrigin } from "./types";

/** Settles a chat that ran without being opened, so the shell can say so. */
export const BACKGROUND_CHAT_SETTLED_EVENT = "cave:background-chat-settled";
export type BackgroundChatSettled = { sessionId: string; familiarId: string; ok: boolean };

export type BackgroundChatResult =
  | { ok: true; sessionId: string }
  /** `sent: false` proves nothing ran, so the caller may offer the same work again. */
  | { ok: false; sent: boolean; error: string };

const UNCERTAIN = "Couldn’t confirm that the fix started. Look for it in your chats before trying again.";

/**
 * Start a new chat without leaving the page the person is on (#7061).
 *
 * Resolves once the chat exists, or with the reason it never did. The reply
 * keeps streaming after that: the server finishes a turn whose reader has gone,
 * so leaving the page doesn't stop it. `/api/chat/send` checks project access
 * itself, the same as for a chat that is opened first.
 */
export async function startBackgroundChat(request: {
  familiarId: string;
  projectRoot: string;
  prompt: string;
  permissionMode: "read" | "full";
  origin?: SessionOrigin;
}): Promise<BackgroundChatResult> {
  if (!(await firstUseAllowsExecution())) return { ok: false, sent: false, error: FIRST_USE_REQUIRED_MESSAGE };
  let response: Response;
  try {
    response = await fetch("/api/chat/send", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...request, runId: crypto.randomUUID() }),
    });
  } catch {
    return { ok: false, sent: true, error: UNCERTAIN };
  }
  if (!response.ok || !response.body) {
    const refusal = await response.json().catch(() => null) as { error?: unknown } | null;
    // Cave refuses with a reason before anything runs. An answer without one
    // came from somewhere else, so it proves nothing about the turn.
    return typeof refusal?.error === "string" && refusal.error.trim()
      ? { ok: false, sent: false, error: refusal.error }
      : { ok: false, sent: true, error: UNCERTAIN };
  }
  const reader = response.body.getReader();
  return new Promise((resolve) => {
    void (async () => {
      let sessionId: string | null = null;
      let failure: string | null = null;
      let done = false;
      const onEvent = (event: GroupStreamEvent) => {
        if (event.kind === "error") failure = event.message;
        if (event.kind === "done") {
          done = true;
          if (event.isError) failure ??= "The familiar stopped before finishing.";
        }
        if ((event.kind === "session" || event.kind === "done") && event.sessionId && !sessionId) {
          sessionId = event.sessionId;
          resolve({ ok: true, sessionId });
        }
      };
      try {
        const decoder = new TextDecoder();
        let buffer = "";
        for (;;) {
          const chunk = await reader.read();
          buffer += chunk.done ? `${decoder.decode()}\n\n` : decoder.decode(chunk.value, { stream: true });
          const parsed = parseSseBuffer(buffer);
          buffer = parsed.rest;
          parsed.events.forEach(onEvent);
          if (chunk.done) break;
        }
      } catch { /* The connection dropped. The turn can still be running. */ }
      if (!sessionId) {
        resolve(failure ? { ok: false, sent: false, error: failure } : { ok: false, sent: true, error: UNCERTAIN });
      } else if (done || failure) {
        const detail: BackgroundChatSettled = { sessionId, familiarId: request.familiarId, ok: !failure };
        window.dispatchEvent(new CustomEvent(BACKGROUND_CHAT_SETTLED_EVENT, { detail }));
      }
    })();
  });
}
