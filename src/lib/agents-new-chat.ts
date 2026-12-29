import type { InitialCommandControls } from "@/lib/command-controls";
import type { SessionOrigin } from "@/lib/types";
import { isActiveSessionOrigin } from "./session-origin.ts";

export const AGENTS_NEW_CHAT_EVENT = "cave:agents-new-chat";
export const PENDING_AGENTS_NEW_CHAT_KEY = "cave:pending-agents-new-chat";

export type AgentsNewChatRequest = {
  /** Correlates a live handoff failure with its originating action. */
  requestId?: string;
  familiarId?: string | null;
  projectRoot?: string | null;
  /** Resolve the source thread's project without changing the workspace scope. */
  sourceSessionId?: string | null;
  /** Auto-sent by the chat surface once the new thread mounts. */
  initialPrompt?: string | null;
  /** Opens the main composer with editable text that must be submitted by the user. */
  initialDraft?: string;
  initialControls?: InitialCommandControls | null;
  origin?: SessionOrigin;
};

/** An empty chat with a named familiar: nothing to send, keep or answer, and no
 *  project whose access has to be checked first. */
export function isEmptyChatRequest(request: AgentsNewChatRequest): boolean {
  return Boolean(request.familiarId)
    && !request.projectRoot
    && !request.requestId
    && !request.sourceSessionId
    && !request.initialPrompt
    && !request.initialDraft;
}

function isNullableString(value: unknown): value is string | null {
  return value === null || typeof value === "string";
}

function isInitialCommandControls(value: unknown): value is InitialCommandControls {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const controls = value as Record<string, unknown>;
  return (
    (controls.thinkingEffort === undefined
      || controls.thinkingEffort === "low"
      || controls.thinkingEffort === "medium"
      || controls.thinkingEffort === "high")
    && (controls.responseSpeed === undefined
      || controls.responseSpeed === "fast"
      || controls.responseSpeed === "balanced"
      || controls.responseSpeed === "careful")
    && (controls.permissionMode === undefined
      || controls.permissionMode === "read"
      || controls.permissionMode === "full")
    && (controls.runtimeHost === undefined || typeof controls.runtimeHost === "string")
    && (controls.modelOverride === undefined || typeof controls.modelOverride === "string")
    && (controls.modelOverrideScope === undefined
      || controls.modelOverrideScope === "next-message"
      || controls.modelOverrideScope === "session"
      || controls.modelOverrideScope === "runtime-default")
    && (controls.modelControls === undefined || isModelControlValues(controls.modelControls))
  );
}

/** Typed controls are a flat family → value map; the send route owns the
 *  capability-specific validation, this only keeps the shape honest. */
function isModelControlValues(value: unknown): boolean {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  return Object.values(value as Record<string, unknown>).every((entry) => typeof entry === "string");
}

function isAgentsNewChatRequest(value: unknown): value is AgentsNewChatRequest {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const request = value as Record<string, unknown>;
  return (
    (request.requestId === undefined || typeof request.requestId === "string")
    && (request.familiarId === undefined || isNullableString(request.familiarId))
    && (request.projectRoot === undefined || isNullableString(request.projectRoot))
    && (request.sourceSessionId === undefined || isNullableString(request.sourceSessionId))
    && (request.initialPrompt === undefined || isNullableString(request.initialPrompt))
    && (request.initialDraft === undefined || typeof request.initialDraft === "string")
    && (request.initialControls === undefined
      || request.initialControls === null
      || isInitialCommandControls(request.initialControls))
    && (request.origin === undefined || isActiveSessionOrigin(request.origin))
  );
}

/**
 * Launch a new familiar chat from anywhere in the app.
 *
 * On the main workspace page (`/`) this dispatches `cave:agents-new-chat`,
 * which Workspace/ChatSurface already handle. On standalone routes (e.g. the
 * familiar analytics pages under /familiars and /dashboard) no workspace
 * listeners are mounted, so a plain dispatch is a silent no-op — instead the
 * request is persisted to sessionStorage and the browser navigates to `/`,
 * where Workspace consumes it at boot (same handoff shape as open-external.ts).
 *
 * Success acknowledges the handoff. Workspace still validates the actor
 * and project before creating or sending a conversation.
 */
export type AgentsNewChatDispatchResult =
  | { ok: true; destination: "workspace" }
  | { ok: false; error: string };

/** The source thread was looked up and isn't there, so no retry will find it. */
export class SourceChatProjectMissingError extends Error {}

export async function resolveSourceChatProjectRoot(request: AgentsNewChatRequest): Promise<string> {
  if (request.projectRoot) return request.projectRoot;
  if (!request.sourceSessionId || !request.familiarId) throw new Error("Choose a project for this fix thread.");
  const params = new URLSearchParams({ familiarId: request.familiarId, includeArchived: "1" });
  const response = await fetch(`/api/sessions/list?${params}`, { cache: "no-store", signal: AbortSignal.timeout(15_000) });
  const payload = await response.json();
  if (!response.ok || !payload.ok || !Array.isArray(payload.sessions)) {
    throw new Error("Couldn't load the source thread's project. Try again.");
  }
  const source = payload.sessions.find((session: { id?: string }) => session.id === request.sourceSessionId);
  if (
    !source
    || (source.familiarId && source.familiarId !== request.familiarId)
    || typeof source.project_root !== "string"
    || !source.project_root.trim()
  ) throw new SourceChatProjectMissingError("The source thread's project is unavailable. Choose a project and try again.");
  return source.project_root;
}

export function requestAgentsNewChat(detail: AgentsNewChatRequest): AgentsNewChatDispatchResult {
  if (typeof window === "undefined") return { ok: false, error: "Chat is unavailable outside the app." };
  if (window.location.pathname === "/") {
    const event = new CustomEvent(AGENTS_NEW_CHAT_EVENT, { detail, cancelable: true });
    window.dispatchEvent(event);
    return event.defaultPrevented
      ? { ok: true, destination: "workspace" }
      : { ok: false, error: "Chat is still loading. Try again." };
  }
  try {
    window.sessionStorage.setItem(PENDING_AGENTS_NEW_CHAT_KEY, JSON.stringify(detail));
  } catch {
    return { ok: false, error: "Couldn't keep the chat request. Allow session storage and try again." };
  }
  window.location.assign("/");
  return { ok: true, destination: "workspace" };
}

/** Read a pending cross-page request without discarding a launch that must wait. */
export function readPendingAgentsNewChat(): AgentsNewChatRequest | null {
  if (typeof window === "undefined") return null;
  let raw: string | null = null;
  try {
    raw = window.sessionStorage.getItem(PENDING_AGENTS_NEW_CHAT_KEY);
  } catch {
    return null;
  }
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isAgentsNewChatRequest(parsed)) {
      clearPendingAgentsNewChat();
      return null;
    }
    return parsed;
  } catch {
    clearPendingAgentsNewChat();
    return null;
  }
}

export function clearPendingAgentsNewChat(): void {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.removeItem(PENDING_AGENTS_NEW_CHAT_KEY);
  } catch {
    // Storage is unavailable; there is no durable request to clear.
  }
}

/** Read-and-clear compatibility helper for consumers that can launch immediately. */
export function consumePendingAgentsNewChat(): AgentsNewChatRequest | null {
  const pending = readPendingAgentsNewChat();
  if (pending) clearPendingAgentsNewChat();
  return pending;
}

/** Settles a request that carried a `requestId`: the chat started, or why not. */
export const AGENTS_NEW_CHAT_RESULT_EVENT = "cave:agents-new-chat-result";

export type AgentsNewChatResult =
  | { requestId: string; ok: true }
  | { requestId: string; ok: false; error: string };

export function announceAgentsNewChatResult(
  request: Pick<AgentsNewChatRequest, "requestId">,
  outcome: { ok: true } | { ok: false; error: string },
): void {
  if (typeof window === "undefined" || !request.requestId) return;
  const detail: AgentsNewChatResult = { requestId: request.requestId, ...outcome };
  window.dispatchEvent(new CustomEvent(AGENTS_NEW_CHAT_RESULT_EVENT, { detail }));
}
