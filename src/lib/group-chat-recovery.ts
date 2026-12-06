import type { ConversationFile } from "./cave-conversations.ts";
import { closeGroupReplyStream, type GroupReply } from "./group-chat.ts";

export type GroupReplyRecovery = {
  reply: GroupReply;
  savedTurnId?: string;
};

/**
 * Reconcile a group reply only against the exact familiar, conversation, and
 * dispatch operation that owns it. Other turns in a resumed conversation
 * cannot stand in for an interrupted reply.
 */
export function reconcileGroupReply(
  reply: GroupReply,
  conversation: ConversationFile | null,
  runActive: boolean,
): GroupReplyRecovery {
  if (!reply.runId) return { reply };
  if (
    conversation &&
    conversation.sessionId === reply.sessionId &&
    conversation.familiarId === reply.familiarId
  ) {
    const parent = conversation.turns.find(
      turn => turn.role === "user" && turn.attentionClearOperationId === reply.runId,
    );
    const saved = parent && conversation.turns.find(
      turn => turn.role === "assistant" && turn.parentId === parent.id,
    );
    if (saved) {
      return {
        savedTurnId: saved.id,
        reply: {
          ...reply,
          text: saved.text,
          status: saved.cancelled || saved.isError ? "error" : "done",
          outcome: saved.cancelled ? "stopped" : undefined,
          error: saved.isError && !saved.cancelled ? "The familiar reported an error." : undefined,
          activity: undefined,
          activityKind: undefined,
          durationMs: saved.durationMs,
          costUsd: saved.costUsd,
        },
      };
    }
  }
  if (reply.status === "done" || (reply.status === "error" && reply.outcome !== "unknown")) {
    return { reply };
  }
  if (runActive) {
    return { reply: { ...reply, status: "streaming", outcome: undefined, error: undefined } };
  }
  return { reply: closeGroupReplyStream(reply) };
}
