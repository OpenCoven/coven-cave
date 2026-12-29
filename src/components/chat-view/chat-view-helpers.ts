import type { ChatAttachment } from "@/lib/chat-attachments";
import type { AttachmentOrigin } from "@/components/chat-attachment-cards";
import type { CanonicalResponseBuffer } from "@/lib/canonical-response-buffer";
import { consumeChatSse } from "@/lib/chat-sse";
import { STOPPED_STEP_ID, STOPPED_STEP_LABEL, stoppedReplyText } from "@/lib/chat-stopped-reply";
import type { ChatStreamClientHealth } from "@/lib/chat-stream-health";
import { settleToolObservations } from "@/lib/chat-tool-state";
import type {
  ChatTurnLifecycle,
  LiveChatGenerationMetadata,
  LiveChatGenerationSnapshot,
  ProgressEvent,
  Turn,
} from "@/lib/chat-turn-state";
import { chatTurnVisibleText } from "@/lib/chat-rendered-text";
import {
  formatRuntime,
  responseMetadataIdentity,
  responseMetadataModel,
} from "@/lib/chat-response-metadata";
import type {
  CommandPermissionMode,
  CommandResponseSpeed,
  CommandThinkingEffort,
} from "@/lib/command-controls";
import type { ModelControlValues } from "@/lib/model-control-capabilities";
import { usageSummary, type TurnUsage } from "@/lib/usage-format";
import { fmtDuration } from "@/components/chat-view-tool-blocks";

/** Your own files: the reader says "Your attachment" (#7073). */
export const USER_ATTACHMENT_ORIGIN: AttachmentOrigin = { kind: "you" };

/** How long an identical usage-meter request is shared across re-runs (#5668). */
export const USAGE_PLAN_REUSE_MS = 10_000;

export const APPROVAL_RELOAD_REQUIRED =
  "Reload this chat before sending answers so the saved request can be identified.";

/** Perf span: opening a thread until its transcript first paints (#5448). */
export const THREAD_OPEN_SPAN = "chat:thread-open";

// Fallback cap when the computed CSS max-height can't be read; kept in sync with
// the .cave-composer-input rule (13 lines: 13*24 + 20px padding).
export const COMPOSER_MAX_HEIGHT = 332;
// Persist the in-progress composer text so a page reload doesn't eat a
// half-written message. Callers can isolate mounted composers while the
// default retains the original shared slot.
export const DEFAULT_CHAT_COMPOSER_DRAFT_KEY = "cave:chat-composer-draft:v1";
export const COMPOSER_DRAFT_WRITE_DELAY_MS = 250;
// Persisted ↑/↓ prompt-history recall stack for the chat composer.
export const COMPOSER_HISTORY_KEY = "cave:chat-composer-history:v1";
// Streaming text flush window (cave-w50e): assistant_chunk frames arrive
// ~one per token; buffering them for this long collapses dozens of React
// commits (each a full turns map + registry advance) into one, while staying
// well under perception threshold (~2-3 frames). Non-chunk events and stream
// end flush immediately, so ordering and final text are exact.
export const CHUNK_FLUSH_MS = 40;
export const CHAT_BRIDGE_WAIT_NOTICE_MS = 15_000;
export const CHAT_ATTACHMENT_ACCEPT = [
  "image/*",
  "video/*",
  "audio/*",
  "application/pdf",
  "application/json",
  "application/zip",
  "application/x-zip-compressed",
  "text/*",
  ".txt",
  ".md",
  ".markdown",
  ".json",
  ".yaml",
  ".yml",
  ".toml",
  ".csv",
  ".ts",
  ".tsx",
  ".js",
  ".jsx",
  ".css",
  ".scss",
  ".html",
  ".xml",
  ".zip",
  ".rs",
  ".go",
  ".py",
  ".rb",
  ".swift",
  ".java",
  ".kt",
  ".sh",
  ".zsh",
  ".fish",
  ".sql",
  ".log",
].join(",");

/** How long an access action waits for its pressed control to unmount before it stops returning focus. */
export const ACCESS_FOCUS_RETURN_MS = 5000;
/** How long a pressed Retry waits for the failed turn to finish saving. */
export const RETRY_SETTLE_LIMIT_MS = 8_000;
export const SWITCH_RUNTIME_FAILED =
  "Your message is still here. Pick the runtime below the message box to try again.";

/** A model id from a refusal, or undefined when it isn't shaped like one. */
export const cleanRefusedModel = (value: unknown) =>
  typeof value === "string" && /^[\w./:@+-]{1,160}$/.test(value) ? value : undefined;

export type ChatViewHandle = {
  clearTranscript: () => void;
  runSlash: (command: string) => void;
};

export type ComposerThinkingEffort = CommandThinkingEffort;
export type ComposerResponseSpeed = CommandResponseSpeed;

export type ChatSendOptions = {
  promptOverride?: string;
  parentTurnId?: string | null;
  /** Explicit queue-time metadata. `undefined` keeps the direct-send default;
   *  `null` intentionally preserves that no session model was selected. */
  modelOverride?: string | null;
  /** Explicit request semantics; Runtime default may carry an empty one-turn model. */
  modelOverrideScope?: "next-message" | "session" | "runtime-default";
  projectRoot?: string;
  mentionedFilesRoot?: string;
  /** Content key when this message delivers a handoff. It stays with the
   *  message, so Retry after a refusal is checked too (#6630). */
  handoffDigest?: string;
  /** What the person typed, when the sent text wraps it in instructions. It is
   *  what goes back to the message box if the send is refused (#7104). */
  draftText?: string;
};

export type ChatSendControls = {
  thinkingEffort: ComposerThinkingEffort;
  responseSpeed: ComposerResponseSpeed;
  modelControls?: ModelControlValues;
  permissionMode: CommandPermissionMode;
  runtimeHost?: string;
  /** Present only for queued messages: null means preserve the queue-time
   *  automatic host choice rather than reading a later composer selection. */
  queuedRuntimeHost?: string | null;
};

export type FailedSend = {
  text: string;
  attachments: ChatAttachment[];
  mentionedFiles?: string[];
  promptOverride?: string;
  /** Snapshot of the attempted branch/project/model intent for an honest retry. */
  options?: ChatSendOptions;
  /** Snapshot from the attempt, never the controls currently visible later. */
  controls?: ChatSendControls;
};

/** A follow-up held until the active turn settles successfully. Kept outside
 *  the transcript until delivery so a queued prompt is never mistaken for a
 *  turn the familiar has already received. */
export type QueuedChatMessage = {
  id: string;
  /** An observed run must settle successfully before this item can auto-send. */
  observedRunId?: string | null;
  text: string;
  attachments: ChatAttachment[];
  mentionedFiles: string[];
  options?: ChatSendOptions;
  controls: ChatSendControls;
};

// Settles exactly one sidebar-attention reconciliation per generation.
export type LiveStreamGeneration = {
  sessionId: string | null;
  originSessionId: string | null;
  sessionAliases: Set<string>;
  controller: AbortController;
  runId: string;
  responseText: CanonicalResponseBuffer;
  clearWatermark: string;
  streamHealth: () => ChatStreamClientHealth;
  markAttentionCleared: (sessionId: string) => void;
  markPersistenceConfirmed: () => void;
  reconcileCanonicalSessions: () => void;
};

export function liveStreamMetadata(liveGeneration: LiveStreamGeneration): LiveChatGenerationMetadata {
  return {
    runId: liveGeneration.runId,
    streamHealth: liveGeneration.streamHealth(),
    clearWatermark: liveGeneration.clearWatermark,
  };
}

// CHAT-D3-07 perf: `replyFor` runs for every row on every render and parses the
// turn text (strip reasoning + Next paths) to decide whether the Reply action
// shows. During streaming that would re-parse the whole settled transcript on
// each token. Cache the boolean decision by the stable turn reference — settled
// turns keep their object, so they hit; only the streaming turn gets a fresh ref
// (correct miss). Module-scoped and keyed weakly, so dead turns are GC'd; the
// value is a pure function of the turn, so sharing across instances is safe.
const replyableTurnCache = new WeakMap<Turn, boolean>();

export function isTurnReplyable(turn: Turn): boolean {
  if (turn.pending) return false;
  let canReply = replyableTurnCache.get(turn);
  if (canReply === undefined) {
    const source = chatTurnVisibleText(turn);
    canReply = source.trim().length > 0;
    replyableTurnCache.set(turn, canReply);
  }
  return canReply;
}

export function precedingUserTurnInPath(allTurns: readonly Turn[], turn: Turn): Turn | undefined {
  const idx = allTurns.findIndex((t) => t.id === turn.id);
  if (idx < 0) return undefined;
  for (let j = idx - 1; j >= 0; j -= 1) {
    const candidate = allTurns[j];
    if (candidate && candidate.role === "user") return candidate;
  }
  return undefined;
}

export function readerPromptForTurn(
  allTurns: readonly Turn[],
  turn: Turn,
): { text: string; createdAt?: string } | undefined {
  if (turn.role !== "assistant" || turn.pending) return undefined;
  const prevUser = precedingUserTurnInPath(allTurns, turn);
  const text = prevUser?.text?.trim();
  return text ? { text, createdAt: prevUser?.createdAt } : undefined;
}

export function canRerunTurn(allTurns: readonly Turn[], busy: boolean, turn: Turn): boolean {
  // A delivered handoff can only be refused again, so it offers no retry (#6630).
  if (busy || turn.role !== "assistant" || turn.pending || turn.handoffAlreadyDelivered) return false;
  if (allTurns[allTurns.length - 1]?.id !== turn.id) return false;
  return Boolean(precedingUserTurnInPath(allTurns, turn));
}

export function canRegenerateTurn(allTurns: readonly Turn[], busy: boolean, turn: Turn): boolean {
  // A delivered handoff can only be refused again, so it offers no retry (#6630).
  if (busy || turn.role !== "assistant" || turn.pending || turn.handoffAlreadyDelivered) return false;
  if (allTurns[allTurns.length - 1]?.id !== turn.id) return false;
  const prevUser = precedingUserTurnInPath(allTurns, turn);
  if (!prevUser) return false;
  return Boolean(prevUser.text.trim() || prevUser.attachments?.length);
}

export async function runWithCatch<T>(
  fn: () => Promise<T>,
  onError: (err: unknown) => void,
): Promise<T | undefined> {
  try {
    return await fn();
  } catch (err) {
    onError(err);
    return undefined;
  }
}

export async function runWithFinally<T>(
  fn: () => Promise<T>,
  onFinally: () => void,
): Promise<T> {
  try {
    return await fn();
  } finally {
    onFinally();
  }
}

export async function consumeSseCatchingNonAbort(
  body: ReadableStream<Uint8Array>,
  onEvent: Parameters<typeof consumeChatSse>[1],
  signal: AbortSignal,
  fallbackError: string,
  initialCursor?: number,
): Promise<
  | { ok: true; cursor: number; sawDone: boolean }
  | { ok: false; aborted: true; error: unknown }
  | { ok: false; aborted: false; message: string }
> {
  try {
    const result = initialCursor === undefined
      ? await consumeChatSse(body, onEvent)
      : await consumeChatSse(body, onEvent, initialCursor);
    return { ok: true, cursor: result.cursor, sawDone: result.sawDone };
  } catch (error) {
    if (signal.aborted) return { ok: false, aborted: true, error };
    return { ok: false, aborted: false, message: conciseStreamError(error, fallbackError) };
  }
}

export async function fetchRecoverySseCatchingNonAbort(
  runId: string,
  cursor: number,
  signal: AbortSignal,
  onStatusCheck: (status: number) => boolean,
  onEvent: Parameters<typeof consumeChatSse>[1],
): Promise<
  | { ok: true; revoked: boolean; cursor: number; sawDone: boolean; recoveryError: string | null }
  | { ok: false; aborted: true; error: unknown }
  | { ok: false; aborted: false; message: string }
> {
  try {
    const recovery = await fetch(
      `/api/chat/stream?runId=${encodeURIComponent(runId)}&cursor=${cursor}`,
      { cache: "no-store", signal },
    );
    if (onStatusCheck(recovery.status)) {
      return { ok: true, revoked: true, cursor, sawDone: false, recoveryError: null };
    }
    if (recovery.ok && recovery.body) {
      const resumed = await consumeChatSse(recovery.body, onEvent, cursor);
      return {
        ok: true,
        revoked: false,
        cursor: Math.max(cursor, resumed.cursor),
        sawDone: resumed.sawDone,
        recoveryError: null,
      };
    }
    return {
      ok: true,
      revoked: false,
      cursor,
      sawDone: false,
      recoveryError: recovery.ok
        ? "Recovery stream unavailable (missing response body)"
        : `Recovery stream unavailable (HTTP ${recovery.status})`,
    };
  } catch (error) {
    if (signal.aborted) return { ok: false, aborted: true, error };
    return { ok: false, aborted: false, message: conciseStreamError(error, "Recovery stream failed") };
  }
}

// `isLiveSnapshotActive` only proves the registry entry hasn't gone stale
// (unaborted + recently touched) — a generation that finished seconds ago
// still reads as "active" until its owning send's `finally` retires the
// entry. Only a snapshot whose active leaf is still `pending` represents a
// generation actually awaiting a reply.
export function isLiveGenerationPending(
  live: Pick<LiveChatGenerationSnapshot, "turns" | "activeLeafId">,
): boolean {
  return Boolean(live.turns.find((t) => t.id === live.activeLeafId)?.pending);
}

/** The person's own words in an unsent message; null when only instructions are left. */
export function ownWords(failed: Pick<FailedSend, "text" | "promptOverride" | "options">): string | null {
  return (failed.options?.draftText ?? (failed.promptOverride ? "" : failed.text)).trim() || null;
}

/** Put an unsent message above newer typing, never over it, and never twice. */
export function mergeDraft(words: string, newer: string): string {
  if (!newer.trim()) return words;
  return newer.trim() === words || newer.startsWith(`${words}\n\n`) ? newer : `${words}\n\n${newer}`;
}

export function listNames(names: readonly string[]): string {
  return names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

export function shouldKeepLiveNewChatState({
  sessionId,
  currentSessionId,
  liveSessionId,
  turnCount,
}: {
  sessionId: string | null;
  currentSessionId: string | null;
  liveSessionId: string | null;
  turnCount: number;
}): boolean {
  return Boolean(
    sessionId &&
      currentSessionId === sessionId &&
      (turnCount > 0 || liveSessionId === sessionId),
  );
}

export function upsertProgressEvent(
  progress: ProgressEvent[] | undefined,
  incoming: {
    id?: string;
    label: string;
    detail?: string;
    status?: "running" | "done" | "notice" | "error";
    durationMs?: number;
    createdAt?: string;
  },
): ProgressEvent[] {
  const event: ProgressEvent = {
    id: incoming.id ?? crypto.randomUUID(),
    label: incoming.label,
    detail: incoming.detail,
    status: incoming.status ?? "running",
    createdAt: incoming.createdAt ?? new Date().toISOString(),
    durationMs: incoming.durationMs,
  };
  const existing = progress?.findIndex((item) => item.id === event.id) ?? -1;
  if (existing < 0) return [...(progress ?? []), event];
  return (progress ?? []).map((item, index) =>
    index === existing
      ? {
          ...item,
          ...event,
          detail: event.detail ?? item.detail,
          durationMs: event.durationMs ?? item.durationMs,
        }
      : item,
  );
}

export function settleRunningProgress(
  progress: ProgressEvent[] | undefined,
  status: "done" | "error",
): ProgressEvent[] | undefined {
  if (!progress?.length) return progress;
  return progress.map((item) => (item.status === "running" ? { ...item, status } : item));
}

/** The person pressed Stop: keep what arrived, and call nothing an error (#7104). */
export function settleStoppedTurn(turn: Turn): Turn {
  return {
    ...turn,
    pending: false,
    tools: settleToolObservations(turn.tools),
    lifecycle: "cancelled",
    text: stoppedReplyText(turn.text, true),
    progress: upsertProgressEvent(settleRunningProgress(turn.progress, "done"), {
      id: STOPPED_STEP_ID,
      label: STOPPED_STEP_LABEL,
      status: "notice",
    }),
  };
}

/** Settle one still-"running" step once later evidence proves it finished. */
export function settleProgressEventById(
  progress: ProgressEvent[] | undefined,
  id: string,
): ProgressEvent[] | undefined {
  if (!progress?.some((item) => item.id === id && item.status === "running")) return progress;
  return progress.map((item) =>
    item.id === id && item.status === "running" ? { ...item, status: "done" as const } : item,
  );
}

export function lifecycleLabel(lifecycle: ChatTurnLifecycle): string {
  switch (lifecycle) {
    case "queued":
      return "Queued";
    case "connecting":
      return "Connecting";
    case "streaming":
      return "Writing";
    case "tooling":
      return "Using tools";
    case "cancelled":
      return "Stopped";
    case "failed":
      return "Failed";
    case "complete":
      return "Complete";
  }
}

/** Exact IDs distinguish providers, deployments, versions, and aliases. */
export function responseModelLabel(model: string): string {
  return model;
}

export type MetaLineState = "complete" | "streaming" | "failed" | "offline";

export function metaLineState(args: {
  busy: boolean;
  lifecycle: ChatTurnLifecycle | null;
  error: boolean;
  daemonRunning: boolean | undefined;
}): MetaLineState {
  if (args.daemonRunning === false) return "offline";
  if (args.lifecycle === "failed" || args.error) return "failed";
  if (
    args.busy ||
    args.lifecycle === "queued" ||
    args.lifecycle === "connecting" ||
    args.lifecycle === "streaming" ||
    args.lifecycle === "tooling"
  ) {
    return "streaming";
  }
  return "complete";
}

/** A directory segment renders with a folder icon (the runtime IS the working
 *  directory — see formatRuntime); plain strings render as text. */
export type MetaSegment = string | { dir: { label: string; title: string } } | { gaps: string[] };

export function metaLineSegments(args: {
  state: MetaLineState;
  lifecycle: ChatTurnLifecycle | null;
  harness?: string;
  model?: string;
  /** What the runtime did not report; one segment names all of it (#5953, #7104). */
  identityGaps?: string[];
  runtime?: string | null;
  projectRoot?: string | null;
  durationMs?: number;
  usage?: TurnUsage;
  costUsd?: number;
}): MetaSegment[] {
  const segs: MetaSegment[] = [
    ...(args.harness ? [args.harness] : []),
    ...(args.model ? [responseModelLabel(args.model)] : []),
    ...(args.identityGaps?.length ? [{ gaps: args.identityGaps }] : []),
  ];
  const runtime = formatRuntime(args.runtime) ?? formatRuntime(args.projectRoot ? `local:${args.projectRoot}` : null);
  if (args.state === "offline") {
    // MetaLine appends its own Start-daemon action after the segments.
  } else if (args.state === "failed") {
    if (runtime) segs.push({ dir: runtime });
  } else if (args.state === "streaming") {
    if (runtime) segs.push({ dir: runtime });
  } else {
    if (runtime) segs.push({ dir: runtime });
    const dur = fmtDuration(args.durationMs);
    if (dur) segs.push(dur);
    const usage = usageSummary(args.usage, args.costUsd);
    if (usage) segs.push(usage);
  }
  return segs;
}

/** One-line provenance peek for a settled assistant turn — model · cwd ·
 *  duration · tokens · cost. */
export function turnMetaPeekTitle(turn: Turn): string | null {
  const parts: string[] = [];
  const identity = responseMetadataIdentity(turn.responseMetadata);
  parts.push(
    identity
      ? `${identity.harness}${identity.version ? ` ${identity.version}` : " · Version not reported"}`
      : "Runtime not recorded",
  );
  const model = responseMetadataModel(turn.responseMetadata);
  parts.push(model ?? "Model not reported");
  const runtime = formatRuntime(turn.responseMetadata?.runtime ?? null);
  if (runtime) parts.push(runtime.title);
  const dur = fmtDuration(turn.durationMs);
  if (dur) parts.push(dur);
  const usage = usageSummary(turn.usage, turn.costUsd);
  if (usage) parts.push(usage);
  return parts.length ? parts.join(" · ") : null;
}

export async function chatBridgeFailureMessage(res: Response): Promise<string> {
  const base = `request failed (${res.status})`;
  let detail = "";
  try {
    const raw = (await res.text()).trim();
    if (raw) {
      try {
        const json = JSON.parse(raw) as { error?: unknown; message?: unknown; code?: unknown };
        detail =
          typeof json.error === "string"
            ? json.error
            : typeof json.message === "string"
              ? json.message
              : raw;
        if (typeof json.code === "string" && json.code && !detail.includes(json.code)) {
          detail = `${json.code}: ${detail}`;
        }
      } catch {
        detail = raw;
      }
    }
  } catch {
    // Keep the status-only fallback if the response body cannot be read.
  }
  return detail ? `${base}: ${detail}` : base;
}

export function conciseStreamError(error: unknown, fallback: string): string {
  const raw =
    error instanceof Error
      ? error.message
      : typeof error === "string"
        ? error
        : "";
  const message = raw.replace(/\s+/g, " ").trim() || fallback;
  return message.length > 240 ? `${message.slice(0, 237)}…` : message;
}
