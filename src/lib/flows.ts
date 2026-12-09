// Shared Flow run-history records used by Cave routes and Research.

import type { FlowDoc } from "./flow/flow-doc.ts";
import type { FlowExecutionMode } from "./flow/flow-compile.ts";

export type { FlowDoc, FlowNode, FlowEdge } from "./flow/flow-doc.ts";

export type FlowRunStatus = "preview" | "queued" | "running" | "succeeded" | "failed";

export type FlowRunStepStatus = "pending" | "running" | "succeeded" | "failed" | "skipped";

export type FlowRunStepRecord = {
  id: string;
  type: string;
  status: FlowRunStepStatus;
  detail?: string;
};

export type FlowRunRecord = {
  id: string;
  flowId: string;
  flowName?: string;
  status: FlowRunStatus;
  /** Manual editor/test runs can use pinned data; production trigger runs ignore it. */
  mode?: FlowExecutionMode;
  /** Saved custom execution data, used for execution-history filtering. */
  customData?: Record<string, string>;
  /** Per-node execution details were intentionally not persisted. */
  redacted?: boolean;
  startedAt: string;
  finishedAt?: string;
  steps: FlowRunStepRecord[];
  summary?: string;
  source: "cave" | "daemon";
  /** Live agent session id when the session executor ran the flow. */
  sessionId?: string;
  /** Owning Research mission; iterations remain executions, not Chat threads. */
  missionId?: string;
  iteration?: number;
  /** Exact workflow document used for this execution, for original-workflow retry. */
  flowSnapshot?: FlowDoc;
};
