export type ActiveGroupReplyRun = {
  runId: string;
  replyId: string;
  groupId: string;
  familiarId: string;
  sessionId: string | null;
  scopeId: number;
  controller: AbortController;
  stopRequested?: boolean;
};

export type GroupChatStopRequest = {
  runId: string;
  sessionId: string | null;
};

export type GroupChatStopResult = {
  runId: string;
  ok: boolean;
  stopped: boolean;
  status: number | null;
  error?: string;
};

export function newGroupReplyRunId(): string {
  return globalThis.crypto?.randomUUID?.() ?? `group-reply-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

export function registerActiveGroupReplyRun(
  registry: Map<string, ActiveGroupReplyRun>,
  entry: ActiveGroupReplyRun,
): ActiveGroupReplyRun {
  registry.set(entry.runId, entry);
  return entry;
}

export function updateActiveGroupReplyRunSession(
  registry: Map<string, ActiveGroupReplyRun>,
  runId: string,
  sessionId: string,
): void {
  const entry = registry.get(runId);
  if (!entry) return;
  entry.sessionId = sessionId;
}

export function unregisterActiveGroupReplyRun(
  registry: Map<string, ActiveGroupReplyRun>,
  runId: string,
): void {
  registry.delete(runId);
}

export function listActiveGroupReplyRuns(
  registry: Map<string, ActiveGroupReplyRun>,
  scopeId: number,
): ActiveGroupReplyRun[] {
  return [...registry.values()].filter((entry) => entry.scopeId === scopeId);
}

function stopFailureMessage(result: GroupChatStopResult): string {
  if (result.error) return result.error;
  if (result.status != null) return `stop failed (${result.status})`;
  return "stop failed";
}

function isAcceptableStopResult(result: GroupChatStopResult): boolean {
  return result.ok || result.status === 404;
}

export async function stopActiveGroupReplyRuns(args: {
  entries: readonly ActiveGroupReplyRun[];
  observeTerminalEvent?: boolean;
  stopRun: (request: GroupChatStopRequest) => Promise<Omit<GroupChatStopResult, "runId">>;
  onError?: (result: GroupChatStopResult, entry: ActiveGroupReplyRun) => void;
}): Promise<GroupChatStopResult[]> {
  return Promise.all(
    args.entries.map(async (entry) => {
      entry.stopRequested = true;
      let result: GroupChatStopResult;
      try {
        const response = await args.stopRun({
          runId: entry.runId,
          sessionId: entry.sessionId,
        });
        result = { runId: entry.runId, ...response };
      } catch (error) {
        result = {
          runId: entry.runId,
          ok: false,
          stopped: false,
          status: null,
          error: error instanceof Error ? error.message : "stop failed",
        };
      }
      if (!args.observeTerminalEvent || !result.ok) entry.controller.abort();
      if (!isAcceptableStopResult(result)) {
        args.onError?.(
          { ...result, error: stopFailureMessage(result) },
          entry,
        );
      }
      return result;
    }),
  );
}

/** Read the exact assistant turn named by the terminal event after a Stop races completion. */
export async function readGroupStopOutcome(
  familiarId: string,
  sessionId: string | null,
  persistedTurnId: string | undefined,
  signal: AbortSignal,
): Promise<"stopped" | "finished" | "unknown"> {
  if (!sessionId || !persistedTurnId) return "unknown";
  try {
    const response = await fetch(`/api/chat/conversation/${encodeURIComponent(sessionId)}?toolOutputs=recent`, {
      cache: "no-store",
      signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]),
    });
    if (!response.ok) return "unknown";
    const { conversation } = await response.json();
    if (conversation?.sessionId !== sessionId || conversation.familiarId !== familiarId || !Array.isArray(conversation.turns)) return "unknown";
    const turn = conversation.turns.find((row: { id?: string; role?: string } | null) =>
      row?.id === persistedTurnId && row.role === "assistant");
    if (!turn) return "unknown";
    return turn.cancelled === true ? "stopped" : "finished";
  } catch {
    return "unknown";
  }
}
