import type {
  ChatTurnLifecycle,
  ProgressEvent,
  ToolEvent,
  VerifiedResultEvidence,
} from "./chat-turn-state.ts";
import { toolProgressStatus } from "./chat-tool-state.ts";
import { toolCategory, type ToolCategory } from "./tool-visual.ts";
import type { TurnResult, TurnResultState } from "./chat-result-markers.ts";
import {
  partitionStreamingMarkdown,
  type StreamingContentBlock,
} from "./streaming-markdown-blocks.ts";

export type StreamingTurnStatus = "working" | "answering" | "complete" | "interrupted" | "failed";

export type ActivityEvent = {
  id: string;
  label: string;
  state: "running" | "complete" | "notice" | "failed";
  source: "progress" | "tool";
  detail?: string;
  durationMs?: number;
};

export type StreamingTurnViewModel = {
  committedBlocks: StreamingContentBlock[];
  activeBlock: StreamingContentBlock | null;
  activity: ActivityEvent[];
  currentActivity: ActivityEvent | null;
  results: TurnResult[];
  status: StreamingTurnStatus;
  committedText: string;
  emptySuccessful: boolean;
};

export type StreamingTurnInput = {
  turnId: string;
  visibleText: string;
  pending: boolean;
  lifecycle?: ChatTurnLifecycle;
  failed?: boolean;
  progress?: readonly ProgressEvent[];
  tools?: readonly ToolEvent[];
  authoredResults?: readonly TurnResult[];
  verifiedResults?: readonly VerifiedResultEvidence[];
};

/** What a call is doing, by its kind. Never its arguments or a guess at why. */
const TOOL_ACTIVITY: Record<ToolCategory, string> = {
  read: "Reading files…",
  search: "Searching files…",
  edit: "Changing files…",
  shell: "Running a command…",
  web: "Using the web…",
  agent: "Working with an agent…",
  task: "Updating tasks…",
  mcp: "Using a connected tool…",
  other: "Using a tool…",
};
// ChatView mirrors live tool status into one synthetic progress row. Once the
// turn has real ToolEvent records, that row is only a duplicate and may carry
// raw tool summaries that the shared activity model must not expose.
const TOOL_DERIVED_PROGRESS_IDS = new Set(["tools"]);

function deriveStatus(input: StreamingTurnInput): StreamingTurnStatus {
  if (input.pending) return input.visibleText.length > 0 ? "answering" : "working";
  if (input.failed || input.lifecycle === "failed") return "failed";
  if (input.lifecycle === "cancelled") return "interrupted";
  return "complete";
}

function normalizeProgressEvent(progress: ProgressEvent): ActivityEvent {
  return {
    id: `progress:${progress.id}`,
    label: progress.label,
    state:
      progress.status === "running"
        ? "running"
        : progress.status === "done"
          ? "complete"
          : progress.status === "notice"
            ? "notice"
            : "failed",
    source: "progress",
    detail: progress.detail,
    durationMs: progress.durationMs,
  };
}

/** A call that didn't run to a result says so instead of naming its activity. */
const UNFINISHED_TOOL_LABEL: Partial<Record<ToolEvent["status"], string>> = {
  requested: "Tool call requested",
  "approval-requested": "Tool call waiting for approval",
  "cancel-requested": "Cancelling a tool call",
  rejected: "Tool request rejected",
  "policy-rejected": "Tool request rejected",
  "user-rejected": "Tool request rejected",
  cancelled: "Tool call cancelled",
  unknown: "A tool reported no result",
};
const TOOL_ACTIVITY_STATE = { running: "running", done: "complete", notice: "notice", error: "failed" } as const;

function normalizeToolEvent(tool: ToolEvent): ActivityEvent {
  return {
    id: `tool:${tool.id}`,
    label: UNFINISHED_TOOL_LABEL[tool.status] ?? TOOL_ACTIVITY[toolCategory(tool.name)],
    state: TOOL_ACTIVITY_STATE[toolProgressStatus(tool.status)],
    source: "tool",
    durationMs: tool.durationMs,
  };
}

function isToolDerivedProgressEvent(
  progress: ProgressEvent,
): boolean {
  return TOOL_DERIVED_PROGRESS_IDS.has(progress.id);
}

function mergeChronologicalActivity(
  progress: readonly ProgressEvent[],
  tools: readonly ToolEvent[],
): ActivityEvent[] {
  if (tools.length === 0) return progress.map(normalizeProgressEvent);

  const normalizedTools = tools.map(normalizeToolEvent);
  const activity: ActivityEvent[] = [];
  let insertedTools = false;

  for (const event of progress) {
    if (isToolDerivedProgressEvent(event)) {
      if (!insertedTools) {
        // The mirrored tools progress row is the only cross-stream chronology
        // anchor the shared model has. Replace that single raw row in place with
        // the sanitized tool activity span instead of dropping it and appending
        // tools to the end, which would fabricate a later chronology.
        activity.push(...normalizedTools);
        insertedTools = true;
      }
      continue;
    }
    activity.push(normalizeProgressEvent(event));
  }

  if (!insertedTools) {
    // Legacy/persisted transcripts can carry tool events without the mirrored
    // progress row. Preserve the tool order we have without inventing a
    // timestamp relative to progress updates.
    activity.push(...normalizedTools);
  }

  return activity;
}

function normalizeActivity(input: StreamingTurnInput): ActivityEvent[] {
  return mergeChronologicalActivity(input.progress ?? [], input.tools ?? []);
}

function findLast<Activity extends ActivityEvent>(
  activity: readonly Activity[],
  predicate: (event: Activity) => boolean,
): Activity | null {
  for (let index = activity.length - 1; index >= 0; index -= 1) {
    if (predicate(activity[index])) return activity[index];
  }
  return null;
}

function selectCurrentActivity(activity: readonly ActivityEvent[]): ActivityEvent | null {
  return (
    findLast(activity, (event) => event.source === "progress" && event.state === "running") ??
    findLast(activity, (event) => event.source === "tool" && event.state === "running") ??
    activity.at(-1) ??
    null
  );
}

function toVerifiedTurnResult(result: VerifiedResultEvidence): TurnResult {
  return {
    id: result.id,
    label: result.label,
    state: result.state,
    source: "verified-event",
  };
}

function isTerminalResultState(state: TurnResultState): boolean {
  return state === "passed" || state === "attention" || state === "failed";
}

function mergeResults(
  authoredResults: readonly TurnResult[],
  verifiedResults: readonly VerifiedResultEvidence[],
): TurnResult[] {
  const order: string[] = [];
  const merged = new Map<string, TurnResult>();

  for (const result of authoredResults) {
    if (!merged.has(result.id)) order.push(result.id);
    merged.set(result.id, { ...result });
  }

  for (const result of verifiedResults) {
    if (!merged.has(result.id)) order.push(result.id);
    merged.set(result.id, toVerifiedTurnResult(result));
  }

  return order.map((id) => merged.get(id)!).filter(Boolean);
}

function trustedTerminalResults(
  verifiedResults: readonly VerifiedResultEvidence[],
): Map<string, TurnResult> {
  const terminals = new Map<string, TurnResult>();
  for (const result of verifiedResults) {
    if (!isTerminalResultState(result.state)) continue;
    terminals.set(result.id, toVerifiedTurnResult(result));
  }
  return terminals;
}

function settleResults(
  status: StreamingTurnStatus,
  authoredResults: readonly TurnResult[],
  verifiedResults: readonly VerifiedResultEvidence[],
): TurnResult[] {
  const merged = mergeResults(authoredResults, verifiedResults);
  const terminals = trustedTerminalResults(verifiedResults);
  if (status !== "interrupted" && status !== "failed") return merged;
  const fallback = status === "interrupted" ? "pending" : "attention";
  return merged.map((result) => {
    if (result.state !== "running") return result;
    return terminals.get(result.id) ?? { ...result, state: fallback };
  });
}

export function createStreamingTurnViewModel(input: StreamingTurnInput): StreamingTurnViewModel {
  const status = deriveStatus(input);
  const partition = partitionStreamingMarkdown(input.visibleText, {
    turnId: input.turnId,
    settled: status !== "working" && status !== "answering",
  });
  const activity = normalizeActivity(input);

  return {
    committedBlocks: partition.committedBlocks,
    activeBlock: partition.activeBlock,
    activity,
    currentActivity: selectCurrentActivity(activity),
    results: settleResults(status, input.authoredResults ?? [], input.verifiedResults ?? []),
    status,
    committedText: partition.committedText,
    emptySuccessful: status === "complete" && input.visibleText.trim().length === 0,
  };
}
