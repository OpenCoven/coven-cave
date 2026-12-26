import { toolStatusCounts, type ToolStatus } from "./chat-tool-state.ts";

/**
 * One count of a run's tool calls, shared by every surface that reports them
 * (#6927 item 5, D3). The header, the last-run summary and the run rail used
 * to count the same calls three ways ("steps 3", "3 done", "4 calls") and only
 * one of them showed an unknown outcome. They are all "calls" now, counted
 * here, and every non-success outcome is worded by `callOutcomeNotes`.
 */
export type CallCounts = {
  /** Every call, whatever its outcome. */
  calls: number;
  done: number;
  running: number;
  failed: number;
  requested: number;
  rejected: number;
  cancelled: number;
  unknown: number;
};

export function callCounts(statuses: Iterable<ToolStatus>): CallCounts {
  const list = [...statuses];
  const counts = toolStatusCounts(list);
  return {
    calls: list.length,
    done: counts.ok,
    running: counts.running,
    failed: counts.error,
    requested: counts.requested,
    rejected: counts.rejected,
    cancelled: counts.cancelled,
    unknown: counts.unknown,
  };
}

export function callsLabel(count: number): string {
  return `${count} ${count === 1 ? "call" : "calls"}`;
}

export type CallOutcomeNote = {
  id: "requested" | "running" | "failed" | "rejected" | "cancelled" | "unknown";
  count: number;
  text: string;
};

/** The calls that did not simply succeed, in one wording for every surface. */
export function callOutcomeNotes(counts: CallCounts): CallOutcomeNote[] {
  const notes: CallOutcomeNote[] = [
    { id: "requested", count: counts.requested, text: `${counts.requested} requested` },
    { id: "running", count: counts.running, text: `${counts.running} running` },
    { id: "failed", count: counts.failed, text: `${counts.failed} failed` },
    { id: "rejected", count: counts.rejected, text: `${counts.rejected} rejected` },
    { id: "cancelled", count: counts.cancelled, text: `${counts.cancelled} cancelled` },
    { id: "unknown", count: counts.unknown, text: `${counts.unknown} without a result` },
  ];
  return notes.filter((note) => note.count > 0);
}
