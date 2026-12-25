import {
  extractIssueRefs,
  summarizePullRequest,
  type GitHubPullRequestInput,
  type PullRequestSummary,
} from "@/lib/pr-management";
import type { MergedPrRef } from "@/lib/work-queue";
import { runGh, type GhResult, type Runner } from "@/lib/server/github-issue-queue";
import { readQueueList, type QueueRead } from "@/lib/server/github-queue-cache";

/** The open and recently merged pull requests behind `GET /api/queue/prs`. */

// Fields the lane classifier (summarizePullRequest) depends on.
const OPEN_PR_FIELDS =
  "number,title,url,isDraft,headRefName,baseRefName,mergeStateStatus,reviewDecision,statusCheckRollup,updatedAt,body,labels";
// Merged PRs only feed the post-merge-cleanup lane, which needs just identity
// + issue links, so we request a lighter field set.
const MERGED_PR_FIELDS = "number,title,url,headRefName,body,labels,mergedAt";
const MERGED_PR_LIMIT = "30";

export type QueuePullRequestsResult =
  | { ok: true; open: PullRequestSummary[]; merged: MergedPrRef[] }
  | Extract<GhResult, { ok: false }>;

type MergedInput = GitHubPullRequestInput & { mergedAt?: string | null };

function toMergedRef(pr: MergedInput): MergedPrRef {
  return {
    number: pr.number,
    title: pr.title,
    url: pr.url,
    issueIds: extractIssueRefs(pr),
    mergedAt: pr.mergedAt ?? null,
    headRefName: pr.headRefName ?? null,
  };
}

function parseList<T>(stdout: string): T[] {
  const parsed: unknown = JSON.parse(stdout.trim() || "[]");
  if (!Array.isArray(parsed)) throw new Error("gh pr list returned non-array JSON");
  return parsed as T[];
}

async function loadQueuePullRequests(repoRoot: string, run: Runner): Promise<QueuePullRequestsResult> {
  const [openResult, mergedResult] = await Promise.all([
    run(repoRoot, ["pr", "list", "--state", "open", "--limit", "100", "--json", OPEN_PR_FIELDS]),
    run(repoRoot, ["pr", "list", "--state", "merged", "--limit", MERGED_PR_LIMIT, "--json", MERGED_PR_FIELDS]),
  ]);
  if (!openResult.ok) return openResult;
  if (!mergedResult.ok) return mergedResult;
  try {
    return {
      ok: true,
      open: parseList<GitHubPullRequestInput>(openResult.stdout).map(summarizePullRequest),
      merged: parseList<MergedInput>(mergedResult.stdout).map(toMergedRef),
    };
  } catch (cause) {
    const error = cause instanceof Error ? cause.message : "gh pr list returned an unexpected answer";
    return { ok: false, status: 502, error, stdout: "", stderr: "" };
  }
}

/** `gh pr list` does not name its repository, but each pull request's URL does. */
function repositoryOf(result: QueuePullRequestsResult): string | null {
  if (!result.ok) return null;
  const url = (result.open[0] ?? result.merged[0])?.url ?? "";
  return /^https?:\/\/[^/]+\/([^/]+\/[^/]+)\/pull\/\d+/.exec(url)?.[1] ?? null;
}

/** Both lists from the shared 60-second cache, or no older than `maxAgeMs`. */
export function readSharedPullRequests(
  repoRoot: string,
  options: { maxAgeMs?: number; run?: Runner; now?: () => number } = {},
): Promise<QueueRead<QueuePullRequestsResult>> {
  return readQueueList<QueuePullRequestsResult>(
    "pull-requests",
    repoRoot,
    () => loadQueuePullRequests(repoRoot, options.run ?? runGh),
    { repositoryOf, maxAgeMs: options.maxAgeMs, now: options.now },
  );
}
