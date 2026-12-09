"use client";

// Review requests for the new-session launcher's Reviews group (cave-umgkh).
//
// Most Caves have no GitHub token, and /api/github/assigned answers that with
// `configured: false` rather than an error. That is not a failure to report on
// a brand-new chat, so it resolves to an empty snapshot and the group is
// simply absent.
//
// Since #5930 your own open pull requests join the group while "Include my
// pull requests in Reviews" is on (default on), read from the app preferences
// so a Settings change re-renders the group without a refetch.

import { useAppPreferences } from "./app-preferences.ts";

import { reviewRequests, type ReviewRequest } from "./chat-review-requests.ts";
import type { GitHubItem } from "./github-tasks.ts";
import { useChatLauncherSnapshot } from "./use-chat-launcher-snapshot.ts";
import { sharedJsonFetch } from "./shared-json-fetch.ts";

type AssignedResponse = {
  ok?: boolean;
  items?: GitHubItem[];
  configured?: boolean;
};

export type ReviewRequestsSnapshot = {
  /** Reviews waiting on you, freshest first, then your own PRs (#5930). */
  rows: ReviewRequest[];
  /** False when no GitHub token is configured — the group stays absent. */
  configured: boolean;
  loading: boolean;
};

async function readReviewRequests(_signal: AbortSignal, force: boolean) {
  const { data } = await sharedJsonFetch<AssignedResponse>("/api/github/assigned", { force });
  const configured = Boolean(data?.ok) && Boolean(data?.configured);
  return { items: configured && Array.isArray(data?.items) ? data.items : [], context: configured };
}

export function useReviewRequests(enabled = true): ReviewRequestsSnapshot {
  const { items, context: configured, loading } = useChatLauncherSnapshot(readReviewRequests, false, enabled);
  const includeOwn = useAppPreferences().github.reviewOwnPrs;
  return { rows: reviewRequests(items, { includeOwn }), configured, loading };
}
