"use client";

import { useEffect, useRef, useState } from "react";
import type { IconName } from "@/lib/icon";
import type { GitHubItem } from "@/lib/github-tasks";
import { readSurfaceResource } from "@/lib/surface-warmup-registry";
import { usePausablePoll } from "@/lib/use-pausable-poll";
import type { ActivityResult } from "../github-view-data";

export type ActivityPayload = ActivityResult | {
  ok: false;
  error?: string;
  retryAfterSeconds?: number | null;
};

export type GitHubPerson = { login: string; avatarUrl: string | null; url: string | null };

/** The `?pull=1` block the item route adds for pull requests. */
export type PullSummary = {
  headRef: string;
  baseRef: string;
  headSha: string;
  commits: number;
  additions: number;
  deletions: number;
  changedFiles: number;
  /** null while GitHub is still computing the merge commit. */
  mergeable: boolean | null;
  mergeableState: string;
  reviews: { approved: number; changesRequested: number; commented: number };
};

export type ItemDetail = {
  ok: true;
  title: string;
  number: number;
  state: string;
  isPull: boolean;
  merged: boolean;
  draft: boolean;
  body: string;
  author: GitHubPerson | null;
  assignees: GitHubPerson[];
  labels: { name: string; color: string }[];
  createdAt: string | null;
  updatedAt: string | null;
  htmlUrl: string | null;
  comments: number;
  /** Present only for pull requests — absent on issues, null when the extra
   *  round-trip failed (the base item still renders). */
  pull?: PullSummary | null;
};

export type DetailState =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "ready"; detail: ItemDetail }
  | { status: "error" };

export type GhReaction = { content: string; count: number };

export type GhComment = {
  id: string;
  author: GitHubPerson | null;
  body: string;
  createdAt: string | null;
  url: string | null;
  authorAssociation: string | null;
  reactions?: GhReaction[];
};

/** PR review summary — APPROVED / CHANGES_REQUESTED / COMMENTED / DISMISSED. */
export type GhReview = {
  id: string;
  author: GitHubPerson | null;
  state: string;
  body: string;
  submittedAt: string | null;
  url: string | null;
  authorAssociation: string | null;
};

export type GhReviewThread = {
  id: string;
  isResolved: boolean;
  isOutdated: boolean;
  path: string | null;
  line: number | null;
  diffHunk: string | null;
  comments: GhComment[];
};

export type CommentsResult = {
  ok: true;
  authed: boolean;
  canResolve: boolean;
  issueComments: GhComment[];
  reviewThreads: GhReviewThread[];
  reviews: GhReview[];
};

export type CommentsState =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "ready"; data: CommentsResult }
  | { status: "error" };

export type CheckRunDetail = {
  id: string;
  name: string;
  status: string;
  conclusion: string | null;
  startedAt: string | null;
  completedAt: string | null;
  detailsUrl: string | null;
  appName: string | null;
  appAvatarUrl: string | null;
};

export type StatusDetail = {
  context: string;
  state: string;
  description: string | null;
  targetUrl: string | null;
};

export type ChecksResult = {
  ok: true;
  authed: boolean;
  sha: string;
  rollup: "passing" | "failing" | "pending" | null;
  runs: CheckRunDetail[];
  statuses: StatusDetail[];
};

export type ChecksState =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "ready"; data: ChecksResult }
  | { status: "error" };

export async function postBoardCardChatRequest(
  cardId: string,
  familiarId: string | null,
): Promise<{ ok: true; json: Record<string, unknown> } | { ok: false; error: string }> {
  try {
    const res = await fetch(`/api/board/${cardId}/chat`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ familiarId }),
    });
    const json = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    if (!res.ok || !json?.ok) {
      return { ok: false, error: typeof json?.error === "string" ? json.error : "Failed to open chat" };
    }
    return { ok: true, json };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Network error" };
  }
}

export async function postGitHubWorktreeRequest(payload: {
  projectRoot: string;
  kind: GitHubItem["kind"];
  number: number | null;
  title: string;
}): Promise<
  | { ok: true; worktree?: string; branch?: string; created?: boolean }
  | { ok: false; error: string }
> {
  try {
    const res = await fetch("/api/github/worktree", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    });
    const json = (await res.json().catch(() => null)) as {
      ok?: boolean;
      worktree?: string;
      branch?: string;
      created?: boolean;
      error?: string;
    } | null;
    if (!res.ok || !json?.ok) {
      return { ok: false, error: json?.error ?? `worktree HTTP ${res.status}` };
    }
    return { ok: true, worktree: json.worktree, branch: json.branch, created: json.created };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "safe merge setup failed" };
  }
}

export async function postGitHubResolveThreadRequest(threadId: string, resolved: boolean): Promise<boolean> {
  try {
    const res = await fetch("/api/github/resolve-thread", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ threadId, resolved }),
    });
    const json = await res.json().catch(() => null);
    return Boolean(res.ok && json?.ok);
  } catch {
    return false;
  }
}

export async function postGitHubCommentRequest(
  repo: string,
  number: number,
  body: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const res = await fetch("/api/github/comment", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ repo, number, body }),
    });
    const json = await res.json().catch(() => null);
    if (!res.ok || !json?.ok) {
      return {
        ok: false,
        error: json?.error === "auth_required" ? "Sign in to GitHub to comment." : json?.error ?? "Failed to post.",
      };
    }
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Network error" };
  }
}

export async function fetchGitHubSubscriptionsWatched(repo: string): Promise<boolean | null> {
  try {
    const res = await fetch("/api/github/subscriptions", { cache: "no-store" });
    const data = await res.json().catch(() => null);
    if (!data?.ok) return null;
    return Array.isArray(data.prefs?.repos) && data.prefs.repos.includes(repo);
  } catch {
    return null;
  }
}

export async function readGitHubActivityResource(
  force: boolean,
): Promise<{ ok: true; data: ActivityPayload } | { ok: false; error: unknown }> {
  try {
    const { data } = await readSurfaceResource<ActivityPayload>("github:activity", force);
    return { ok: true, data };
  } catch (error) {
    return { ok: false, error };
  }
}

export async function toggleGitHubRepoWatchRequest(repo: string, watched: boolean): Promise<boolean> {
  try {
    const res = await fetch("/api/github/subscriptions", { cache: "no-store" });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data?.ok) {
      return false;
    }
    const repos: string[] = Array.isArray(data?.prefs?.repos) ? data.prefs.repos : [];
    const next = watched ? repos.filter((r) => r !== repo) : [...new Set([...repos, repo])];
    const body = watched ? { repos: next } : { repos: next, enabled: true };
    const patch = await fetch("/api/github/subscriptions", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    const patched = await patch.json().catch(() => null);
    return Boolean(patch.ok && patched?.ok);
  } catch {
    return false;
  }
}

const GITHUB_ITEM_CACHE_TTL_MS = 60_000;
const GITHUB_ITEM_CACHE_MAX = 64;
export const itemDetailCache = new Map<string, { at: number; value: ItemDetail }>();
export const itemCommentsCache = new Map<string, { at: number; value: CommentsResult }>();
export const itemChecksCache = new Map<string, { at: number; value: ChecksResult }>();

export function getGitHubCached<T>(map: Map<string, { at: number; value: T }>, key: string): T | null {
  const hit = map.get(key);
  if (!hit) return null;
  if (Date.now() - hit.at >= GITHUB_ITEM_CACHE_TTL_MS) return null;
  return hit.value;
}

export function setGitHubCached<T>(map: Map<string, { at: number; value: T }>, key: string, value: T): void {
  if (map.has(key)) map.delete(key);
  map.set(key, { at: Date.now(), value });
  while (map.size > GITHUB_ITEM_CACHE_MAX) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) break;
    map.delete(oldest);
  }
}

/**
 * Fetches the full issue/PR detail (body, author, assignees, colored labels)
 * for the selected item so the panel can render a faithful GitHub issue view.
 * Re-fetches whenever the selected repo/number changes; in-flight responses for
 * a since-changed selection are dropped.
 */
export function useGitHubItemDetail(item: GitHubItem | null): DetailState {
  const [state, setState] = useState<DetailState>({ status: "idle" });
  const repo = item?.repo ?? null;
  const number = item?.number ?? null;

  useEffect(() => {
    if (!repo || number == null) {
      setState({ status: "idle" });
      return;
    }
    const key = `${repo}#${number}`;
    const cached = getGitHubCached(itemDetailCache, key);
    if (cached) {
      setState({ status: "ready", detail: cached });
    } else {
      setState({ status: "loading" });
    }
    // AbortController (not a cancelled flag): arrowing through the list must
    // actually cancel the left-behind request, not just ignore its response —
    // uncancelled fetches burn the 60/hr unauthenticated rate limit (cave-b8ba).
    const ctl = new AbortController();
    // `pull=1` adds mergeability, the review tally and the diff size — the
    // three things the landing gates report. Issues ignore the flag.
    fetch(`/api/github/item?repo=${encodeURIComponent(repo)}&number=${encodeURIComponent(String(number))}&pull=1`, { signal: ctl.signal })
      .then((r) => r.json())
      .then((data) => {
        if (ctl.signal.aborted) return;
        if (data?.ok) {
          const detail = data as ItemDetail;
          setGitHubCached(itemDetailCache, key, detail);
          setState({ status: "ready", detail });
        } else if (!cached) {
          setState({ status: "error" });
        }
      })
      .catch(() => {
        if (!ctl.signal.aborted && !cached) setState({ status: "error" });
      });
    return () => ctl.abort();
  }, [repo, number]);

  return state;
}

const CHECK_FAIL = new Set(["failure", "timed_out", "action_required", "startup_failure"]);
const CHECK_SKIP = new Set(["neutral", "skipped"]);
const CHECK_STALE = new Set(["cancelled", "stale"]);

/** Map a check-run's status/conclusion to an icon, tint, and short verb. */
export function checkPresentation(status: string, conclusion: string | null): {
  icon: IconName;
  color: string;
  bucket: "passed" | "failed" | "skipped" | "cancelled" | "running";
} {
  if (status !== "completed") {
    return { icon: "ph:circle-dashed", color: "var(--color-warning)", bucket: "running" };
  }
  const c = conclusion ?? "";
  if (c === "success") return { icon: "ph:check-circle-fill", color: "var(--color-success)", bucket: "passed" };
  if (CHECK_FAIL.has(c)) return { icon: "ph:x-circle-fill", color: "var(--color-danger)", bucket: "failed" };
  if (CHECK_SKIP.has(c)) return { icon: "ph:minus-circle", color: "var(--text-muted)", bucket: "skipped" };
  if (CHECK_STALE.has(c)) return { icon: "ph:minus-circle", color: "var(--text-muted)", bucket: "cancelled" };
  return { icon: "ph:circle", color: "var(--text-muted)", bucket: "skipped" };
}

/** Human duration between two ISO timestamps ("1m 20s", "12s"); null if unknown. */
export function checkDuration(startedAt: string | null, completedAt: string | null): string | null {
  if (!startedAt || !completedAt) return null;
  const ms = Date.parse(completedAt) - Date.parse(startedAt);
  if (!Number.isFinite(ms) || ms < 0) return null;
  const secs = Math.round(ms / 1000);
  if (secs < 60) return `${secs}s`;
  const mins = Math.floor(secs / 60);
  const rem = secs % 60;
  return rem ? `${mins}m ${rem}s` : `${mins}m`;
}

/** Combined-status state → icon + tint (legacy commit statuses / contexts). */
export function statusPresentation(state: string): { icon: IconName; color: string } {
  if (state === "success") return { icon: "ph:check-circle-fill", color: "var(--color-success)" };
  if (state === "failure" || state === "error") return { icon: "ph:x-circle-fill", color: "var(--color-danger)" };
  return { icon: "ph:circle-dashed", color: "var(--color-warning)" };
}

export function useGitHubChecks(item: GitHubItem | null, enabled: boolean): ChecksState {
  const [state, setState] = useState<ChecksState>({ status: "idle" });
  const [tick, setTick] = useState(0);
  const repo = item?.repo ?? null;
  const number = item?.number ?? null;
  // Tracks the last-fetched PR so a live-refresh of the SAME PR is silent (no
  // skeleton flash, list stays mounted) while switching PRs shows loading.
  const keyRef = useRef<string | null>(null);

  useEffect(() => {
    if (!enabled || !repo || number == null) {
      keyRef.current = null;
      setState({ status: "idle" });
      return;
    }
    const key = `${repo}#${number}`;
    const cached = getGitHubCached(itemChecksCache, key);
    const silent = keyRef.current === key;
    keyRef.current = key;
    if (cached) setState({ status: "ready", data: cached });
    else if (!silent) setState({ status: "loading" });
    const ctl = new AbortController();
    fetch(`/api/github/checks?repo=${encodeURIComponent(repo)}&number=${encodeURIComponent(String(number))}`, { signal: ctl.signal })
      .then((r) => r.json())
      .then((data) => {
        if (ctl.signal.aborted) return;
        if (data?.ok) {
          const result = data as ChecksResult;
          setGitHubCached(itemChecksCache, key, result);
          setState({ status: "ready", data: result });
        } else if (cached) {
          /* keep cached checks snapshot */
        } else if (!silent) setState({ status: "error" }); // a failed refresh keeps the last good list
      })
      .catch(() => { if (!ctl.signal.aborted && !silent && !cached) setState({ status: "error" }); });
    return () => ctl.abort();
  }, [enabled, repo, number, tick]);

  // Live-refresh while CI is still running: poll every 30s until the rollup
  // leaves "pending". usePausablePoll (cave-e794) keeps the hidden-tab skip
  // (a backgrounded tab doesn't spend rate limit) and adds an immediate
  // refresh on return, so CI status is current the moment the tab comes back
  // instead of up to 30s later.
  const rollup = state.status === "ready" ? state.data.rollup : null;
  usePausablePoll(() => setTick((t) => t + 1), 30_000, { enabled: rollup === "pending" });

  return state;
}
