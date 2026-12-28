"use client";

import { useEffect, useRef, useState } from "react";
import { Icon, type IconName } from "@/lib/icon";
import { RelativeTime } from "@/components/ui/relative-time";
import { Button } from "@/components/ui/button";
import { useAnnouncer } from "@/components/ui/live-region";
import { MarkdownBlock } from "@/components/message-bubble";
import { DiffHunk } from "@/components/gh-diff-view";
import { gfmAutolink } from "@/lib/gfm-autolink";
import { openExternalUrl } from "@/lib/open-external";
import { platformizeHint, useKeySymbols } from "@/lib/platform-keys";
import type { GitHubItem } from "@/lib/github-tasks";
import { PersonChip } from "./github-profile-popover";
import {
  checkDuration,
  checkPresentation,
  getGitHubCached,
  itemCommentsCache,
  postGitHubCommentRequest,
  postGitHubResolveThreadRequest,
  setGitHubCached,
  statusPresentation,
  type ChecksState,
  type CommentsResult,
  type CommentsState,
  type GhComment,
  type GhReaction,
  type GhReview,
  type GhReviewThread,
  type ItemDetail,
} from "./github-view-client";

/** Author chip + relative timestamp header shared by comments and threads. */
function CommentHeader({ comment }: { comment: GhComment }) {
  return (
    <div className="gh-comment-head">
      {comment.author ? (
        <PersonChip person={comment.author} />
      ) : (
        <span className="gh-person-login">ghost</span>
      )}
      {comment.authorAssociation && comment.authorAssociation !== "NONE" && (
        <span className="gh-comment-assoc">{comment.authorAssociation.toLowerCase()}</span>
      )}
      {comment.createdAt && (
        <RelativeTime iso={comment.createdAt} className="gh-comment-time" />
      )}
      {comment.url && (
        <a
          href={comment.url}
          className="gh-comment-link"
          title="Open this comment on GitHub"
          aria-label="Open this comment on GitHub"
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            if (comment.url) openExternalUrl(comment.url);
          }}
        >
          <Icon name="ph:arrow-square-out" width={11} />
        </a>
      )}
    </div>
  );
}

function CommentBody({ comment, repo }: { comment: GhComment; repo: string }) {
  return comment.body.trim() ? (
    <MarkdownBlock text={gfmAutolink(comment.body, { repo })} className="gh-comment-body" />
  ) : (
    <p className="gh-glass-muted gh-comment-body">No content.</p>
  );
}

// GitHub reaction slugs → emoji glyph, for the reaction summary chips.
const REACTION_EMOJI: Record<string, string> = {
  "+1": "👍",
  "-1": "👎",
  laugh: "😄",
  hooray: "🎉",
  confused: "😕",
  heart: "❤️",
  rocket: "🚀",
  eyes: "👀",
};

const REACTION_LABEL: Record<string, string> = {
  "+1": "thumbs up",
  "-1": "thumbs down",
  laugh: "laugh",
  hooray: "hooray",
  confused: "confused",
  heart: "heart",
  rocket: "rocket",
  eyes: "eyes",
};

/** Read-only reaction summary (emoji + count) under a comment. */
function CommentReactions({ reactions }: { reactions?: GhReaction[] }) {
  if (!reactions || reactions.length === 0) return null;
  return (
    <div className="gh-reactions" aria-label="Reactions">
      {reactions.map((r) => (
        <span
          key={r.content}
          className="gh-reaction"
          title={`${r.count} ${r.content}`}
          aria-label={`${r.count} ${REACTION_LABEL[r.content] ?? r.content} ${r.count === 1 ? "reaction" : "reactions"}`}
        >
          <span aria-hidden>{REACTION_EMOJI[r.content] ?? "•"}</span>
          {r.count}
        </span>
      ))}
    </div>
  );
}

// PR review state → presentation. Only states GitHub actually submits appear.
const REVIEW_STATE: Record<
  string,
  { icon: IconName; color: string; label: string; cls: string }
> = {
  APPROVED: { icon: "ph:check-circle-fill", color: "var(--color-success)", label: "approved these changes", cls: "is-approved" },
  CHANGES_REQUESTED: { icon: "ph:x-circle-fill", color: "var(--color-danger)", label: "requested changes", cls: "is-changes" },
  COMMENTED: { icon: "ph:chat-circle-dots", color: "var(--text-muted)", label: "reviewed", cls: "is-commented" },
  DISMISSED: { icon: "ph:minus-circle", color: "var(--text-muted)", label: "dismissed a review", cls: "is-dismissed" },
};

/** A single PR review summary entry in the conversation timeline. */
function ReviewEntry({ review, repo }: { review: GhReview; repo: string }) {
  const cfg = REVIEW_STATE[review.state] ?? REVIEW_STATE.COMMENTED;
  return (
    <div className={`gh-review-entry ${cfg.cls}`}>
      <div className="gh-comment-head">
        <span className="gh-review-verdict" style={{ color: cfg.color }}>
          <Icon name={cfg.icon} width={13} />
        </span>
        {review.author ? <PersonChip person={review.author} /> : <span className="gh-person-login">ghost</span>}
        <span className="gh-review-verb">{cfg.label}</span>
        {review.submittedAt && <RelativeTime iso={review.submittedAt} className="gh-comment-time" />}
        {review.url && (
          <a
            href={review.url}
            className="gh-comment-link"
            title="Open this review on GitHub"
            aria-label="Open this review on GitHub"
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              if (review.url) openExternalUrl(review.url);
            }}
          >
            <Icon name="ph:arrow-square-out" width={11} />
          </a>
        )}
      </div>
      {review.body.trim() && (
        <MarkdownBlock text={gfmAutolink(review.body, { repo })} className="gh-comment-body" />
      )}
    </div>
  );
}

/**
 * Reads the conversation timeline + inline PR review threads, resolves threads
 * (PAT only), and posts a reply. The whole surface is reused verbatim by the
 * native iOS app via the same API routes.
 */
export function GitHubComments({
  item,
  detail,
}: {
  item: GitHubItem;
  detail: ItemDetail | null;
}) {
  const keys = useKeySymbols();
  const [state, setState] = useState<CommentsState>({ status: "idle" });
  const [tick, setTick] = useState(0);
  const [draft, setDraft] = useState("");
  const [posting, setPosting] = useState(false);
  const { announce } = useAnnouncer();
  const [postError, setPostError] = useState<string | null>(null);
  const [showResolved, setShowResolved] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  // Optimistic thread-resolve flips awaiting API confirmation — applied over
  // fetched data so a post-comment refetch during GitHub's read-after-write
  // lag can't overwrite them (cave-b8ba). Confirmed entries drop out.
  const pendingResolveRef = useRef(new Map<string, boolean>());

  const repo = item.repo;
  const number = item.number ?? null;
  const isPull = detail?.isPull ?? (item.kind === "pr" || item.kind === "review_request");

  // Reset the composer when the selected item changes.
  useEffect(() => {
    setDraft("");
    setPostError(null);
  }, [repo, number]);

  useEffect(() => {
    if (number == null) {
      setState({ status: "idle" });
      return;
    }
    const key = `${repo}#${number}:${isPull ? "pr" : "issue"}`;
    const cached = getGitHubCached(itemCommentsCache, key);
    if (cached) {
      setState({ status: "ready", data: cached });
    } else {
      setState({ status: "loading" });
    }
    const ctl = new AbortController();
    fetch(
      `/api/github/comments?repo=${encodeURIComponent(repo)}&number=${encodeURIComponent(String(number))}${isPull ? "&isPull=1" : ""}`,
      { signal: ctl.signal },
    )
      .then((r) => r.json())
      .then((data) => {
        if (ctl.signal.aborted) return;
        if (data?.ok) {
          const result = data as CommentsResult;
          const pending = pendingResolveRef.current;
          if (pending.size > 0) {
            result.reviewThreads = result.reviewThreads.map((t) => {
              const want = pending.get(t.id);
              if (want === undefined) return t;
              if (t.isResolved === want) {
                pending.delete(t.id); // API caught up — stop overriding
                return t;
              }
              return { ...t, isResolved: want };
            });
          }
          setGitHubCached(itemCommentsCache, key, result);
          setState({ status: "ready", data: result });
        } else if (!cached) {
          setState({ status: "error" });
        }
      })
      .catch(() => {
        if (!ctl.signal.aborted && !cached) setState({ status: "error" });
      });
    return () => ctl.abort();
  }, [repo, number, isPull, tick]);

  // A different PR's threads can't inherit stale overrides.
  useEffect(() => {
    pendingResolveRef.current.clear();
  }, [repo, number]);

  const data = state.status === "ready" ? state.data : null;
  const canResolve = data?.canResolve ?? false;
  const canComment = data?.authed ?? false;

  const threads = data?.reviewThreads ?? [];
  const unresolvedThreads = threads.filter((t) => !t.isResolved);
  const resolvedThreads = threads.filter((t) => t.isResolved);
  const visibleThreads = showResolved ? threads : unresolvedThreads;

  // Merge issue comments and PR review summaries into one chronological
  // timeline so "X approved these changes" reads in-order with the discussion.
  const reviews = data?.reviews ?? [];
  const timeline: Array<
    | { kind: "comment"; at: string; comment: GhComment }
    | { kind: "review"; at: string; review: GhReview }
  > = [
    ...(data?.issueComments ?? []).map(
      (c) => ({ kind: "comment" as const, at: c.createdAt ?? "", comment: c }),
    ),
    ...reviews.map((r) => ({ kind: "review" as const, at: r.submittedAt ?? "", review: r })),
  ].sort((a, b) => a.at.localeCompare(b.at));

  async function toggleResolve(thread: GhReviewThread) {
    if (!canResolve || state.status !== "ready") return;
    const next = !thread.isResolved;
    announce(next ? "Thread resolved." : "Thread unresolved.");
    // Record the optimistic value: a post-comment refetch during GitHub's
    // read-after-write lag would otherwise overwrite the flip with stale
    // isResolved (cave-b8ba). The fetch handler applies pending overrides
    // until the API confirms them.
    pendingResolveRef.current.set(thread.id, next);
    // Optimistic flip — revert on failure.
    setState({
      status: "ready",
      data: {
        ...state.data,
        reviewThreads: state.data.reviewThreads.map((t) =>
          t.id === thread.id ? { ...t, isResolved: next } : t,
        ),
      },
    });
    const ok = await postGitHubResolveThreadRequest(thread.id, next);
    if (!ok) {
      // Revert by refetching the authoritative state (and stop overriding).
      pendingResolveRef.current.delete(thread.id);
      setTick((n) => n + 1);
    }
  }

  async function postComment() {
    const text = draft.trim();
    if (!text || number == null || posting) return;
    setPosting(true);
    setPostError(null);
    const result = await postGitHubCommentRequest(repo, number, text);
    setPosting(false);
    if (!result.ok) {
      setPostError(result.error);
      return;
    }
    setDraft("");
    setTick((n) => n + 1);
    announce("Comment posted.");
  }

  if (number == null) return null;

  const commentCount = data?.issueComments.length ?? detail?.comments ?? 0;

  return (
    <div className="gh-glass-section gh-comments">
      <div className="gh-glass-section-title gh-comments-title">
        <span>
          Conversation
          {commentCount > 0 && <span className="gh-comments-count">{commentCount}</span>}
        </span>
        {isPull && unresolvedThreads.length > 0 && (
          <span className="gh-comments-unresolved" title="Unresolved review threads">
            <Icon name="ph:chat-circle-dots" width={11} />
            {unresolvedThreads.length} unresolved
          </span>
        )}
      </div>

      {state.status === "loading" ? (
        <p className="gh-glass-muted">Loading the thread…</p>
      ) : state.status === "error" ? (
        <p className="gh-glass-muted">Couldn’t load comments — open on GitHub for the full thread.</p>
      ) : (
        <>
          {/* Inline PR review threads, unresolved first. */}
          {isPull && threads.length > 0 && (
            <div className="gh-threads">
              {resolvedThreads.length > 0 && (
                <button
                  type="button"
                  className="gh-threads-toggle"
                  onClick={() => setShowResolved((v) => !v)}
                  aria-expanded={showResolved} data-disclosure-trigger=""
                >
                  {showResolved
                    ? `Hide ${resolvedThreads.length} resolved`
                    : `Show ${resolvedThreads.length} resolved`}
                </button>
              )}
              {visibleThreads.map((thread) => (
                <div
                  key={thread.id}
                  className={`gh-thread${thread.isResolved ? " is-resolved" : ""}`}
                >
                  <div className="gh-thread-head">
                    {thread.path && (
                      <span className="gh-thread-path" title={thread.path}>
                        <Icon name="ph:file-code" width={11} />
                        {thread.path.split("/").pop()}
                      </span>
                    )}
                    {thread.isOutdated && <span className="gh-thread-badge">outdated</span>}
                    {thread.isResolved && (
                      <span className="gh-thread-badge gh-thread-badge--ok">
                        <Icon name="ph:check-circle" width={11} /> resolved
                      </span>
                    )}
                    {canResolve && (
                      <button
                        type="button"
                        className="gh-thread-resolve"
                        onClick={() => void toggleResolve(thread)}
                      >
                        {thread.isResolved ? "Unresolve" : "Resolve"}
                      </button>
                    )}
                  </div>
                  {thread.diffHunk && (
                    <DiffHunk hunk={thread.diffHunk} path={thread.path} previewLines={4} className="gh-thread-diff" />
                  )}
                  {thread.comments.map((c) => (
                    <div key={c.id} className="gh-comment gh-comment--inline">
                      <CommentHeader comment={c} />
                      <CommentBody comment={c} repo={repo} />
                      <CommentReactions reactions={c.reactions} />
                    </div>
                  ))}
                </div>
              ))}
            </div>
          )}

          {/* Conversation timeline — issue comments and PR review summaries,
              interleaved in chronological order. */}
          {timeline.length > 0 ? (
            <div className="gh-comment-list">
              {timeline.map((entry) =>
                entry.kind === "review" ? (
                  <ReviewEntry key={`rv-${entry.review.id}`} review={entry.review} repo={repo} />
                ) : (
                  <div key={`c-${entry.comment.id}`} className="gh-comment">
                    <CommentHeader comment={entry.comment} />
                    <CommentBody comment={entry.comment} repo={repo} />
                    <CommentReactions reactions={entry.comment.reactions} />
                  </div>
                ),
              )}
            </div>
          ) : (
            isPull && threads.length > 0 ? null : <p className="gh-glass-muted">No comments yet.</p>
          )}

          {/* Composer — read-only hint without a PAT. */}
          {canComment ? (
            <div className="gh-composer">
              <textarea
                ref={textareaRef}
                className="gh-composer-input"
                aria-label="Reply to this thread"
                aria-keyshortcuts="Meta+Enter Control+Enter"
                placeholder={platformizeHint("Reply… (⌘↵ to send)", keys)}
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                    e.preventDefault();
                    void postComment();
                  }
                }}
                rows={2}
              />
              {postError && <p className="gh-composer-error" role="alert">{postError}</p>}
              <div className="gh-composer-actions">
                <Button
                  size="sm"
                  variant="primary"
                  onClick={() => void postComment()}
                  disabled={!draft.trim() || posting}
                >
                  {posting ? "Posting…" : "Comment"}
                </Button>
              </div>
            </div>
          ) : (
            <p className="gh-glass-muted gh-composer-hint">
              Sign in to GitHub to reply and resolve review threads.
            </p>
          )}
        </>
      )}
    </div>
  );
}

/**
 * Expandable CI breakdown for the selected PR: a rollup summary line
 * (passed/failed/running counts) over the individual GitHub Actions check-runs
 * and legacy statuses, each with its timing and a link out to the run logs.
 * PR-only; issues have no checks. Read-only, so no announcer.
 */
export function GitHubChecks({ item, state }: { item: GitHubItem; state: ChecksState }) {
  const isPull = item.kind === "pr" || item.kind === "review_request";
  const data = state.status === "ready" ? state.data : null;
  const runs = data?.runs ?? [];
  const statuses = data?.statuses ?? [];
  const total = runs.length + statuses.length;

  // Default the list open when something's wrong; collapse a clean run.
  const [open, setOpen] = useState(false);
  const rollup = data?.rollup ?? null;
  useEffect(() => { setOpen(rollup === "failing"); }, [rollup, item.repo, item.number]);

  if (!isPull) return null;
  if (state.status === "idle") return null;

  const buckets = runs.reduce(
    (acc, r) => {
      acc[checkPresentation(r.status, r.conclusion).bucket] += 1;
      return acc;
    },
    { passed: 0, failed: 0, skipped: 0, cancelled: 0, running: 0 } as Record<string, number>,
  );
  const summary = [
    buckets.passed ? `${buckets.passed} passed` : "",
    buckets.failed ? `${buckets.failed} failed` : "",
    buckets.running ? `${buckets.running} running` : "",
    buckets.skipped ? `${buckets.skipped} skipped` : "",
    buckets.cancelled ? `${buckets.cancelled} cancelled` : "",
  ].filter(Boolean).join(" · ");

  return (
    <div className="gh-glass-section gh-checks">
      <div className="gh-glass-section-title gh-checks-title">
        <span>Checks</span>
        {rollup && (
          <span className={`gh-checks-rollup gh-checks-rollup--${rollup}`}>
            <span className="gh-checks-rollup-dot" aria-hidden />
            {rollup === "passing" ? "All checks passed" : rollup === "failing" ? "Some checks failed" : "Checks running"}
          </span>
        )}
      </div>

      {state.status === "loading" ? (
        <p className="gh-glass-muted">Loading checks…</p>
      ) : state.status === "error" ? (
        <p className="gh-glass-muted">Couldn’t load checks — open on GitHub for the run details.</p>
      ) : total === 0 ? (
        <p className="gh-glass-muted">No CI checks reported on the latest commit.</p>
      ) : (
        <>
          <button data-disclosure-trigger="verb"
            type="button"
            className="gh-checks-toggle"
            onClick={() => setOpen((v) => !v)}
            aria-expanded={open}
          >

            {summary || `${total} check${total === 1 ? "" : "s"}`}
          </button>
          {open && (
            <ul className="gh-checks-list">
              {runs.map((r) => {
                const pres = checkPresentation(r.status, r.conclusion);
                const dur = checkDuration(r.startedAt, r.completedAt);
                return (
                  <li key={r.id} className="gh-check-row">
                    <span className="gh-check-icon" style={{ color: pres.color }} title={pres.bucket}>
                      <Icon name={pres.icon} width={13} />
                    </span>
                    <span className="gh-check-name" title={r.name}>{r.name}</span>
                    {r.appName && <span className="gh-check-app">{r.appName}</span>}
                    {dur && <span className="gh-check-dur">{dur}</span>}
                    {r.detailsUrl && (
                      <button
                        type="button"
                        className="gh-check-logs"
                        title="Open the run logs on GitHub"
                        aria-label={`Open logs for ${r.name}`}
                        onClick={() => openExternalUrl(r.detailsUrl!)}
                      >
                        <Icon name="ph:arrow-square-out" width={11} />
                      </button>
                    )}
                  </li>
                );
              })}
              {statuses.map((s) => {
                const pres = statusPresentation(s.state);
                return (
                  <li key={s.context} className="gh-check-row">
                    <span className="gh-check-icon" style={{ color: pres.color }} title={s.state}>
                      <Icon name={pres.icon} width={13} />
                    </span>
                    <span className="gh-check-name" title={s.description ?? s.context}>{s.context}</span>
                    {s.targetUrl && (
                      <button
                        type="button"
                        className="gh-check-logs"
                        title="Open the status details on GitHub"
                        aria-label={`Open details for ${s.context}`}
                        onClick={() => openExternalUrl(s.targetUrl!)}
                      >
                        <Icon name="ph:arrow-square-out" width={11} />
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </>
      )}
    </div>
  );
}
