"use client";

// Parked follow-ups for the new-session launcher's Queue group (cave-3lonn).
//
// Both new-session surfaces mount this: ChatNewDashboard (a brand-new chat)
// and ChatEmptyState (an existing zero-turn session). The Queue group shows
// the QUEUE's own selected project rather than the chat's, so neither surface
// has to be handed a project root — /api/queue/readiness already owns that
// selection, and the group simply doesn't render when no project is chosen.


import { parkedFollowUps, type QueueFollowUp } from "./chat-queue-followups.ts";
import type { ReadyIssue } from "./work-queue.ts";
import { useChatLauncherSnapshot } from "./use-chat-launcher-snapshot.ts";
import { sharedJsonFetch } from "./shared-json-fetch.ts";

type ReadinessResponse = {
  ok?: boolean;
  readiness?: {
    ok?: boolean;
    project?: { id: string; name: string; root: string } | null;
  };
};

type IssuesResponse = { ok?: boolean; data?: ReadyIssue[] };

export type QueueFollowUpsSnapshot = {
  /** Parked follow-ups this familiar may start, most urgent first. */
  rows: QueueFollowUp[];
  /** The Queue project the rows came from — names where the work lives. */
  projectName: string | null;
  loading: boolean;
};

async function readQueueFollowUps(signal: AbortSignal, force: boolean) {
  const { data: readiness } = await sharedJsonFetch<ReadinessResponse>("/api/queue/readiness", { force });
  const project = readiness?.readiness?.ok ? readiness.readiness.project : null;
  if (signal.aborted || !project?.root) return { items: [], context: null };
  const { data } = await sharedJsonFetch<IssuesResponse>(
    `/api/queue/issues?mode=ready&projectRoot=${encodeURIComponent(project.root)}`,
    { force },
  );
  return {
    items: data?.ok && Array.isArray(data.data) ? data.data : [],
    context: project.name ?? null,
  };
}

export function useQueueFollowUps(
  familiarId: string | null | undefined,
  enabled = true,
): QueueFollowUpsSnapshot {
  const { items, context: projectName, loading } = useChatLauncherSnapshot(readQueueFollowUps, null, enabled);
  return { rows: parkedFollowUps(items, { familiarId }), projectName, loading };
}
