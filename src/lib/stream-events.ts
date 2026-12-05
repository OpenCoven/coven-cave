import type { ChatReasoningBlock } from "./chat-reasoning-blocks.ts";
import type { ToolStatus } from "./chat-tool-state.ts";
import type { ToolActivity } from "./chat-activity.ts";
import type { ChatAttachment } from "@/lib/chat-attachments";
import type { ChatResponseMetadata } from "@/lib/chat-response-metadata";
import type { TurnUsage } from "@/lib/usage-format";

export type ToolOffsetCorrection = { after: number; delta: number };

/**
 * Canonical discriminated union for chat stream (SSE) events emitted by
 * `/api/chat/send` and consumed by the chat view, group chat, and other
 * surfaces. This is the single source of truth — do not re-declare it inline.
 */
export type StreamEvent =
  | { kind: "session"; sessionId: string }
  | { kind: "user"; text: string }
  | { kind: "response_metadata"; responseMetadata: ChatResponseMetadata }
  | { kind: "reasoning"; block: ChatReasoningBlock }
  | { kind: "assistant_chunk"; text: string }
  | { kind: "assistant_replace"; text: string; toolOffsetCorrection?: ToolOffsetCorrection }
  | { kind: "attachment"; attachment: ChatAttachment }
  | {
      kind: "progress";
      id?: string;
      label: string;
      detail?: string;
      status?: "running" | "done" | "notice" | "error";
      durationMs?: number;
    }
  | {
      kind: "tool_use";
      id?: string;
      name: string;
      input?: string;
      output?: string;
      status?: ToolStatus;
      durationMs?: number;
      activity?: ToolActivity;
    }
  | {
      kind: "done";
      cancelled?: boolean;
      durationMs?: number;
      isError?: boolean;
      sessionId?: string;
      usage?: TurnUsage;
      costUsd?: number;
      responseMetadata?: ChatResponseMetadata;
      /** Assistant identity confirmed by the transcript store, not the harness. */
      persistedTurnId?: string;
    }
  | {
      kind: "error";
      message: string;
      code?: string;
      /** Server-selected runtime for an auth recovery action. */
      harness?: string;
      /** The Cave model id the failed send asked for, so a usage-limit
       *  recovery can exclude it from the one-turn switch (#5938). Null when
       *  the runtime default was used. */
      model?: string | null;
    };

/** Discriminator literal for every {@link StreamEvent} variant. */
export type StreamEventKind = StreamEvent["kind"];

/** Narrow a {@link StreamEvent} to a specific variant by its `kind`. */
export function isStreamEvent<K extends StreamEventKind>(
  ev: StreamEvent,
  kind: K,
): ev is Extract<StreamEvent, { kind: K }> {
  return ev.kind === kind;
}
