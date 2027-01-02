"use client";

import { Button as CaveAction } from "@/components/ui/button";
import "@/styles/workspace-sidebar.css";

import { useEffect, useId, useMemo, useState, type ReactNode, type Ref } from "react";
import { cancelHoverPrefetch, hoverPrefetchConversation, prefetchConversation } from "@/lib/conversation-cache";
import { chatBrowseEmptyMessage, effectiveChatBrowseScope, scopeChatBrowseSessions, type ChatBrowseScope } from "@/lib/chat-browse-scope";
import { useMinuteTick } from "@/lib/use-minute-tick";
import { useThreadWarmup } from "@/lib/thread-warmup";
import { Icon, type IconName } from "@/lib/icon";
import { ProjectAvatar } from "@/components/project-avatar";
import { sessionRailTitle } from "@/lib/session-rail-title";
import { attentionLifecycle } from "@/lib/session-lifecycle";
import { relativeTime } from "@/lib/relative-time";
import { sessionPrStatus, type SessionPrStatus } from "@/lib/session-pr-status";
import type { SessionRow } from "@/lib/types";
import { useSurfacePreference } from "@/lib/surface-preferences";
import { surfacePreferenceSpecs } from "@/lib/surface-preference-specs";
import { useProjects } from "@/lib/use-projects";
import { useProjectOverrides } from "@/lib/use-project-overrides";
import { applyProjectOverrides } from "@/lib/chat-project-overrides";
import {
  chatProjectIdentityKey,
  deriveChatProjectGroups,
  threadReflectionSessions,
  type ChatProjectGroup,
} from "@/lib/chat-projects";
import { visibleChatSessions } from "@/lib/chat-list-model";
import {
  isSessionPinned,
  toggleStoredPinnedSession,
} from "@/lib/chat-session-prefs";
import { usePinnedSessions } from "@/lib/use-pinned-sessions";
import { deriveChatRecencyBuckets } from "@/lib/chat-recency";
import {
  chatAttentionDescription,
  chatAttentionLabel,
  compareChatAttention,
  NO_CHAT_ATTENTION,
  type ChatAttentionState,
} from "@/lib/chat-attention";
import {
  CHAT_SESSION_DRAG_MIME,
  emitChatSessionDragEnd,
  emitChatSessionDragStart,
} from "@/lib/chat-split";
import { requestChatRailToggle } from "@/lib/chat-rail-toggle";
import { ChatRowTitle } from "@/components/chat-row-title";
import { RuntimeLogo, runtimeDisplayName } from "@/components/runtime-logo";
import { stripLeadingTrailingEmoji } from "@/lib/cave-chat-titles";
import { truncateBranch } from "@/lib/truncate-middle";

type Props = {
  sessions: SessionRow[];
  /** The familiar's rows before the project filter. Reflections live in the
   *  familiar's own workspace, so the project-scoped `sessions` never carry
   *  them; defaults to `sessions`. */
  reflectionSourceSessions?: SessionRow[];
  /** The sessions list request failed. With no rows to show, say so rather
   *  than presenting the failure as an empty history (#5527). */
  sessionsError?: boolean;
  /** False until the first list read settles, so the rail says it is loading. */
  sessionsLoaded?: boolean;
  /** Names the one selected familiar when it has no chats. */
  selectedFamiliarName?: string | null;
  browseScope?: ChatBrowseScope;
  /** The open chat when the project filter hides it (#5585): kept reachable at
   *  the top of the rail instead of silently leaving it. */
  outOfScopeActiveSession?: SessionRow | null;
  /** Selected familiar (null = "All familiars"). Scopes the project list and
   *  the per-project session rows. */
  activeFamiliarId?: string | null;
  activeSessionId?: string | null;
  onOpenSession: (session: SessionRow) => void;
  /** ⌥↵ / ⌥-click / drag on a thread row: open it in a split pane beside the
   *  current chat (the chat surface falls back to a plain open on mobile). */
  onOpenSessionInSplit?: (session: SessionRow) => void;
  onDeleteSession: (session: SessionRow) => Promise<void>;
  /** Refresh the workspace sessions poll after an archive/unarchive PATCH so
   *  the row leaves (or re-enters) the live list without waiting a cycle. */
  onSessionsChanged?: () => void;
  /** Opens the thread's pull request in the in-app browser (PR badge click);
   *  without it the badge falls back to a new tab. Same chain as chat-list. */
  onOpenUrl?: (url: string) => void;
  /** What the title row's collapse control does. Defaults to toggling the
   *  docked desktop rail. The mobile sheet passes its own dismiss instead —
   *  there the row is closing an overlay, not collapsing a column, and firing
   *  the rail toggle would silently flip the desktop preference as a side
   *  effect of dismissing a sheet. */
  onCollapse?: () => void;
  headerRef?: Ref<HTMLButtonElement>;
  /** A control placed after the title row, in the same header line. */
  headerAction?: ReactNode;
  /** Overrides the collapse control's label for hosts where "collapse" is the
   *  wrong verb (the mobile sheet closes). */
  collapseLabel?: string;
};

const THREADS_PREVIEW = 6;

function useThreadPrefetch(sessionId: string) {
  useEffect(() => {
    return cancelHoverPrefetch;
  }, [sessionId]);
  const prefetch = () => {
    cancelHoverPrefetch();
    void prefetchConversation(sessionId);
  };
  return {
    onPointerEnter: () => {
      hoverPrefetchConversation(sessionId);
    },
    onPointerLeave: cancelHoverPrefetch,
    onPointerDown: prefetch,
    onFocus: prefetch,
    onBlur: cancelHoverPrefetch,
  };
}

function normalizeSessionAttention(session: SessionRow): SessionRow {
  return session.attention ? session : { ...session, attention: NO_CHAT_ATTENTION };
}

function bareTimeAt(iso: string, now: number): string {
  return relativeTime(iso, now, "bare");
}

function statusDotClass(status: string): string {
  if (status === "running") return "cnav__dot--running";
  if (status === "failed") return "cnav__dot--failed";
  if (status === "queued") return "cnav__dot--queued";
  if (status === "paused") return "cnav__dot--paused";
  return "";
}

function folderLabel(group: ChatProjectGroup): string {
  if (group.projectName) return group.projectName;
  if (group.projectRoot) return group.projectRoot.split(/[\\/]/).filter(Boolean).pop() ?? group.projectRoot;
  return "No project";
}

// Archived rows always read as settled regardless of their stored attention —
// centralized so every attention-bearing row shape (the full ThreadRow and the
// compact Pinned rail below) derives the same visible state/label/description
// from one place instead of each re-deriving (and risking drift on) the
// archived-suppression rule.
function resolveThreadAttention(
  session: SessionRow,
  archived: boolean,
  now: number,
): {
  state: ChatAttentionState;
  /** The canonical lifecycle the cue is spelled with — `awaiting` or the
   *  stronger `blocked`. Carried separately from `state` because the row needs
   *  to TINT by it while `data-attention` still reports the underlying
   *  evidence for the existing rules keyed on it. */
  kind: "awaiting" | "blocked" | null;
  label: string | null;
  description: string | null;
} {
  const state: ChatAttentionState = archived ? "none" : session.attention.state;
  // The reason is what separates a session merely waiting on you from one
  // STOPPED on you (approval/credentials), so it has to travel with the state.
  const reason = archived ? null : session.attention.reason;
  return {
    state,
    kind: attentionLifecycle(state, reason),
    label: chatAttentionLabel(state, reason),
    description: archived ? null : chatAttentionDescription(session.attention, now),
  };
}

// The visible attention cue (dot + label) — the ONE place that renders it, so
// ThreadRow and the compact Pinned rail can never drift into divergent markup
// for the same attention state.
function ThreadAttentionCue({ label }: { label: string | null }) {
  if (!label) return null;
  return (
    <span className="cnav__attention">
      <span className="cnav__attention-dot" aria-hidden />
      <span>{label}</span>
    </span>
  );
}

// Returns a context-aware leading icon for threads whose title suggests a PR
// or branch operation (from code-sidebar). Returns null for ordinary threads.
function threadLeadingIcon(title: string): IconName | null {
  if (/^\s*resolve\s+pr\b|\bpr\s*#?\d+/i.test(title)) return "ph:git-pull-request";
  if (/\bbranch\b|\bmerge\b|\brebase\b/i.test(title)) return "ph:git-branch";
  return null;
}

function sidebarThreadTitle(session: SessionRow, archived: boolean): string {
  if (!archived || !session.pullRequest) return sessionRailTitle(session);
  return sessionRailTitle({ ...session, pullRequest: undefined });
}

function sessionWorkBranch(session: SessionRow): string | null {
  // git.branch on a shared checkout changes under unrelated sessions. Only
  // use it when the session itself is tied to a worktree.
  return session.workBranch ?? session.pullRequest?.branch ??
    (session.git?.isWorktree ? session.git.branch : null) ?? null;
}

function ThreadSummary({ session, title, prStatus, now, attentionLabel, confirming = false }: {
  session: SessionRow;
  title: string;
  prStatus: SessionPrStatus | null;
  now: number;
  attentionLabel: string | null;
  confirming?: boolean;
}) {
  const running = session.status === "running";
  const branch = sessionWorkBranch(session);
  const lastActive = bareTimeAt(session.updated_at || session.created_at, now);
  // Keep the chat title first in both reading and visual order.
  return (
    <span className="cnav__thread-copy">
      <span className="cnav__thread-line">
        <ChatRowTitle
          className="cnav__thread-title"
          title={title}
          displayTitle={stripLeadingTrailingEmoji(session.title || "(untitled chat)")}
          truncate="end"
        />
        {!confirming ? <span className="cnav__time" title={`Last active ${relativeTime(session.updated_at || session.created_at, now)}`}>{lastActive}</span> : null}
      </span>
      <span className="cnav__thread-context">
        {branch ? (
          <span className="cnav__thread-branch" title={`Branch ${branch}`}>
            <Icon name="ph:git-branch" width={11} aria-hidden /><span>{truncateBranch(branch)}</span>
          </span>
        ) : null}
        {prStatus && session.pullRequest?.number != null ? (
          <span className="cnav__thread-pr-number" data-pr-state={prStatus.key} aria-hidden>#{session.pullRequest.number}</span>
        ) : null}
        <span className="cnav__thread-context-end">
          {running ? <span className="cnav__working"><span className="cnav__working-ring" aria-hidden />Working</span> : null}
          {!session.archived_at && ["failed", "paused", "queued"].includes(session.status) ? (
            <span className="cnav__runtime-state" data-status={session.status}>{session.status === "failed" ? "Failed" : session.status === "paused" ? "Paused" : "Queued"}</span>
          ) : null}
          <span className="cnav__runtime" title={`Runtime: ${runtimeDisplayName(session.harness)}`}>
            <RuntimeLogo runtime={session.harness} size={13} />
            <span className="sr-only">Runtime: {runtimeDisplayName(session.harness)}</span>
          </span>
          <ThreadAttentionCue label={attentionLabel} />
        </span>
      </span>
    </span>
  );
}

// PR-status badge in a thread row's leading slot — the workspace-sidebar twin
// of the chat list's badge (#2983): GitHub state colors, click opens the PR
// (in-app browser when wired) without opening the chat. Rendered as a sibling
// of the row's main <button> (never nested inside it — invalid HTML), with CSS
// aligning it over the status-dot gutter.
function ThreadPrBadge({
  prStatus,
  onOpenUrl,
}: {
  prStatus: SessionPrStatus;
  onOpenUrl?: (url: string) => void;
}) {
  return (
    <button
      type="button"
      className="cnav__pr-badge focus-ring"
      data-pr-state={prStatus.key}
      title={`Open ${prStatus.label}`}
      aria-label={`Open pull request (${prStatus.label})`}
      onClick={(e) => {
        e.stopPropagation();
        if (onOpenUrl) onOpenUrl(prStatus.url);
        else window.open(prStatus.url, "_blank", "noopener,noreferrer");
      }}
    >
      <Icon name={prStatus.icon} width={12} aria-hidden />
    </button>
  );
}

type ThreadRowProps = {
  session: SessionRow;
  active: boolean;
  pinned: boolean;
  confirming: boolean;
  deleting: boolean;
  /** PR/branch glyph from threadLeadingIcon — shown instead of the status dot when truthy. */
  glyph?: IconName | null;
  /** In-app URL opener for the PR badge (new-tab fallback without it). */
  onOpenUrl?: (url: string) => void;
  onOpen: () => void;
  /** ⌥↵ / ⌥-click / drag: open beside the current chat in a split pane. */
  onOpenInSplit?: () => void;
  /** Omitted where pinning has no home (reflection rows: Pinned only lists
   *  live chats), so the row offers no dead Pin button. */
  onTogglePin?: () => void;
  /** Archive/unarchive via the sessions PATCH (same endpoint as chat-list). */
  onToggleArchive: () => void;
  /** True while any row's archive PATCH is in flight — disables the buttons. */
  archiving: boolean;
  onRequestDelete: () => void;
  onCancelDelete: () => void;
  onConfirmDelete: () => void;
  now: number;
};

function ThreadRow({
  session,
  active,
  pinned,
  confirming,
  deleting,
  glyph,
  onOpenUrl,
  onOpen,
  onOpenInSplit,
  onTogglePin,
  onToggleArchive,
  archiving,
  onRequestDelete,
  onCancelDelete,
  onConfirmDelete,
  now,
}: ThreadRowProps) {
  const attentionDescriptionId = useId();
  const prefetchHandlers = useThreadPrefetch(session.id);
  const archived = Boolean(session.archived_at);
  const title = sidebarThreadTitle(session, archived);
  // Real PR context beats the title-heuristic glyph — when the thread's work
  // reached an actual pull request, the leading slot shows the clickable
  // state-colored badge instead of the dot or heuristic icon.
  const prStatus = archived ? null : sessionPrStatus(session.pullRequest);
  // Archived rows read muted, and the leading slot shows the archive glyph so
  // they can't pass for live threads.
  const { state: attentionState, kind: attentionKind, label: attentionLabel, description: attentionDescription } = resolveThreadAttention(
    session,
    archived,
    now,
  );
  const leadGlyph = archived ? ("ph:archive" as IconName) : glyph;
  return (
    <div
      className={`cnav__thread cnav__thread--flat${prStatus ? " cnav__thread--pr" : ""}${active ? " is-active" : ""}${archived ? " is-archived" : ""}`}
      data-status={session.status}
      data-attention={attentionState}
      data-attention-kind={attentionKind ?? undefined}
    >
      {/* Chat.dc.html 2a: every row carries a 2px colour tick on its left
          edge — the session's state, readable down the whole rail without
          hunting for the dot. Active selection keeps its own separate accent
          marker; the runtime tick stays runtime-coloured (CSS). */}
      <span className={`cnav__tick ${statusDotClass(session.status)}`} aria-hidden />
      {/* A structurally separate channel from the runtime tick above — see
          .cnav__attention-tick in shell-navigation.css (cave-zs85n Task 6).
          Keeps attention visible without letting it repaint the runtime
          status colour, including on PR-badge and branch-glyph rows where
          .cnav__dot never renders at all. */}
      {attentionState !== "none" ? <span className="cnav__attention-tick" aria-hidden /> : null}
      {prStatus ? <ThreadPrBadge prStatus={prStatus} onOpenUrl={onOpenUrl} /> : null}
      <button
        type="button"
        aria-current={active ? "page" : undefined}
        aria-describedby={attentionDescription ? attentionDescriptionId : undefined}
        {...prefetchHandlers}
        onClick={(e) => {
          // ⌥-click opens beside the current chat instead of replacing it.
          if (e.altKey && onOpenInSplit) {
            onOpenInSplit();
            return;
          }
          onOpen();
        }}
        onKeyDown={(e) => {
          // ⌥↵ opens in a split pane (keyboard twin of drag-to-split); stop
          // the native button activation so onClick doesn't also fire.
          if (e.key === "Enter" && e.altKey && onOpenInSplit) {
            e.preventDefault();
            onOpenInSplit();
          }
        }}
        // Dragging the row onto the chat surface snaps it into a split pane
        // (chat-split-host's drop zone; same protocol as the project rail).
        draggable={Boolean(onOpenInSplit)}
        onDragStart={(e) => {
          if (!onOpenInSplit) return;
          e.dataTransfer.setData(CHAT_SESSION_DRAG_MIME, session.id);
          e.dataTransfer.setData("text/plain", title);
          e.dataTransfer.effectAllowed = "copyMove";
          emitChatSessionDragStart({ sessionId: session.id, title });
        }}
        onDragEnd={() => {
          if (onOpenInSplit) emitChatSessionDragEnd();
        }}
        className="cnav__thread-main focus-ring"
      >
        {prStatus ? null : leadGlyph ? (
          <Icon name={leadGlyph} width={13} className="cnav__lead" aria-hidden />
        ) : (
          <span className={`cnav__dot ${statusDotClass(session.status)}`} aria-hidden />
        )}
        <ThreadSummary session={session} title={title} prStatus={prStatus} now={now} attentionLabel={attentionLabel} confirming={confirming} />
      </button>
      {attentionDescription ? (
        <span id={attentionDescriptionId} className="sr-only">{attentionDescription}</span>
      ) : null}
      {confirming ? (
        <span className="cnav__confirm">
          <button type="button" onClick={onCancelDelete} className="cnav__confirm-cancel focus-ring">
            Cancel
          </button>
          <button type="button" disabled={deleting} onClick={onConfirmDelete} className="cnav__confirm-del focus-ring">
            {deleting ? "Deleting…" : "Delete"}
          </button>
        </span>
      ) : (
        <span className="cnav__row-actions">
          {onTogglePin ? (
            <button
              type="button"
              title={pinned ? "Unpin thread" : "Pin thread"}
              aria-label={pinned ? `Unpin ${title}` : `Pin ${title}`}
              aria-pressed={pinned}
              onClick={onTogglePin}
              className={`cnav__icon-btn focus-ring${pinned ? " is-on" : ""}`}
            >
              <Icon name={pinned ? "ph:bookmark-simple-fill" : "ph:bookmark-simple"} width={12} aria-hidden />
            </button>
          ) : null}
          <button
            type="button"
            title={archived ? "Unarchive chat" : "Archive chat"}
            aria-label={`${archived ? "Unarchive" : "Archive"} chat ${title}`}
            disabled={archiving}
            onClick={onToggleArchive}
            className="cnav__icon-btn focus-ring"
          >
            <Icon name={archived ? "ph:arrow-counter-clockwise" : "ph:archive"} width={12} aria-hidden />
          </button>
          <button
            type="button"
            title="Delete thread"
            aria-label={`Delete thread ${title}`}
            onClick={onRequestDelete}
            className="cnav__icon-btn is-danger focus-ring"
          >
            <Icon name="ph:x-bold" width={10} aria-hidden />
          </button>
        </span>
      )}
    </div>
  );
}

export function SidebarChatsSection({
  sessions,
  reflectionSourceSessions,
  sessionsError = false,
  sessionsLoaded = true,
  selectedFamiliarName = null,
  browseScope,
  outOfScopeActiveSession = null,
  activeFamiliarId = null,
  activeSessionId,
  onOpenSession,
  onOpenSessionInSplit,
  onDeleteSession,
  onSessionsChanged,
  onOpenUrl,
  onCollapse,
  headerRef,
  headerAction,
  collapseLabel = "Collapse chat list",
}: Props) {
  const { projects, loading: projectsLoading, loadedSuccessfully: projectsLoaded, error: projectsError } =
    useProjects({ familiarId: activeFamiliarId });
  const overrides = useProjectOverrides();
  const minuteTick = useMinuteTick();
  // Search was removed with the old search row (the header is a title row
  // now), so this is constant. Kept as a binding rather than inlined because
  // the grouping logic below branches on `hasSearch` in several places.
  const query = "";
  const [showAllByKey, setShowAllByKey] = useState<Set<string>>(() => new Set());
  // Pins come from the shared cross-surface store (chat list + thread rail +
  // this sidebar all read and write the same subscribable list).
  const pinnedIds = usePinnedSessions();
  const [foldedChats, setFoldedChats] = useSurfacePreference(surfacePreferenceSpecs.chatRail.foldedChats);
  const foldedIds = useMemo(() => new Set(foldedChats), [foldedChats]);
  const projectListId = useId();
  const [confirmingSessionId, setConfirmingSessionId] = useState<string | null>(null);
  const [deletingSessionId, setDeletingSessionId] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  // Archive visibility lives on the Sessions list (ChatList) — this rail is
  // archive-free. /api/sessions/list already excludes archived threads
  // server-side, so the rail never fetches or renders them; the per-row
  // archive/unarchive ACTIONS stay (once a session is archived from the rail,
  // the normal session refresh removes it).
  const [archivingId, setArchivingId] = useState<string | null>(null);
  const [archiveError, setArchiveError] = useState<string | null>(null);
  const normalizedSessions = useMemo(
    () => sessions.map(normalizeSessionAttention),
    [sessions],
  );
  // One clock snapshot per minute tick, not one per render: recency buckets,
  // row bare times, and attention descriptions all read this SAME `now` so
  // they can never split into two different instants inside one render pass
  // (cave-zs85n Task 6 gap-fix — a bare Date.now() here previously advanced
  // on every unrelated re-render while recentBuckets stayed memoized against
  // the older minuteTick-only dependency, so an in-between render could show
  // stale buckets alongside a fresher bare time for the same session).
  const now = useMemo(() => Date.now(), [minuteTick]);

  // The same selector the Sessions list runs (cave-dkdev). The sidebar holds
  // no archive toggle and no bulk-delete undo window, so it passes neither and
  // gets the plain visible set — but it can no longer drift from the list by
  // composing its own answer, which is how the two surfaces came to disagree
  // about how many chats a workspace had.
  // The same readiness rule as ChatSurface (#5585): gated on this rail's own
  // familiar-scoped project fetch, with loading kept apart from failure.
  const railBrowseScope = useMemo(
    () => effectiveChatBrowseScope(browseScope, { loaded: projectsLoaded, loading: projectsLoading, error: projectsError }),
    [browseScope, projectsLoaded, projectsLoading, projectsError],
  );
  const visibleSessions = useMemo(
    () => scopeChatBrowseSessions(
      visibleChatSessions(normalizedSessions, activeFamiliarId ?? null),
      projects,
      overrides,
      railBrowseScope,
    ),
    [normalizedSessions, activeFamiliarId, projects, overrides, railBrowseScope],
  );

  // Reflection runs ("Thread you just completed…") are never live chats. They
  // get their own section, collapsed by default and pinned below every live
  // group, scoped to the familiar only: a reflection's own cwd is the
  // familiar's workspace, not the project of the thread it reviewed.
  const reflectionSessions = useMemo(
    // A finished review never needs the operator, so no attention styling.
    () => threadReflectionSessions(reflectionSourceSessions ?? sessions, activeFamiliarId ?? null)
      .map((session) => ({ ...session, attention: NO_CHAT_ATTENTION })),
    [reflectionSourceSessions, sessions, activeFamiliarId],
  );
  const [reflectionsOpen, setReflectionsOpen] = useState(false);
  const reflectionsListId = useId();
  const reflectionsExpanded =
    reflectionsOpen || (activeSessionId != null && reflectionSessions.some((s) => s.id === activeSessionId));

  const groups = useMemo(
    () => deriveChatProjectGroups(applyProjectOverrides(visibleSessions, overrides), projects),
    [visibleSessions, overrides, projects],
  );

  const sessionProjectById = useMemo(() => {
    const byId = new Map<string, ChatProjectGroup>();
    for (const group of groups) {
      for (const session of group.sessions) byId.set(session.id, group);
    }
    return byId;
  }, [groups]);

  const pinnedSessions = useMemo(
    () =>
      pinnedIds
        .map((id) => visibleSessions.find((s) => s.id === id))
        .filter((s): s is SessionRow => s !== undefined && s.attention.state === "none"),
    [pinnedIds, visibleSessions],
  );

  const hasSearch = query.trim().length > 0;
  const attentionSessions = useMemo(
    () =>
      visibleSessions
        .filter((session) => session.attention.state !== "none" && !session.archived_at)
        .sort(compareChatAttention),
    [visibleSessions],
  );
  const attentionIds = useMemo(() => new Set(attentionSessions.map((session) => session.id)), [attentionSessions]);
  // Search filters the single recency-oriented chat list.
  const recentSessions = useMemo(() => {
    const q = query.trim().toLowerCase();
    const rows = hasSearch ? visibleSessions : visibleSessions.filter((session) => !attentionIds.has(session.id) && !pinnedIds.includes(session.id));
    if (!q) return rows;
    return rows.filter((s) => sessionRailTitle(s).toLowerCase().includes(q));
  }, [visibleSessions, query, hasSearch, attentionIds, pinnedIds]);

  // Buckets depend on wall-clock day boundaries, and the sessions poll bails
  // out identity-unchanged when content is identical — so a data refresh alone
  // will NOT re-derive after midnight. Depending on `now` (memoized above off
  // minuteTick) rather than minuteTick directly keeps this honest for
  // exhaustive-deps AND guarantees buckets are derived from the exact same
  // instant as the bare row times and attention descriptions rendered below.
  const recentBuckets = useMemo(
    () => deriveChatRecencyBuckets(recentSessions, now),
    [recentSessions, now],
  );
  const visibleThreads = useMemo(() => {
    const rows: SessionRow[] = [];
    const seen = new Set<string>();
    const push = (list: SessionRow[], key: string, previewed: boolean) => {
      const shown = previewed && !showAllByKey.has(key) ? list.slice(0, THREADS_PREVIEW) : list;
      for (const session of shown) {
        if (seen.has(session.id)) continue;
        seen.add(session.id);
        rows.push(session);
      }
    };
    push(pinnedSessions, "pinned", false);
    push(attentionSessions, "attention", true);
    for (const bucket of recentBuckets) push(bucket.sessions, `bucket:${bucket.key}`, true);
    return rows;
  }, [pinnedSessions, attentionSessions, recentBuckets, showAllByKey]);

  const warmupIds = useMemo(() => visibleThreads.map(session => session.id), [visibleThreads]);
  useThreadWarmup(warmupIds, true);

  const togglePin = (sessionId: string) => {
    toggleStoredPinnedSession(sessionId);
  };

  async function handleDeleteSession(session: SessionRow) {
    setDeletingSessionId(session.id);
    setDeleteError(null);
    try {
      await onDeleteSession(session);
      setConfirmingSessionId(null);
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : "delete failed");
    } finally {
      setDeletingSessionId(null);
    }
  }

  // Archive/unarchive rides the same undo-safe sessions PATCH as the chat
  // list; a success refreshes the workspace poll so the row leaves or
  // re-enters the live list without waiting a cycle.
  async function setSessionArchived(session: SessionRow, archived: boolean) {
    setArchivingId(session.id);
    setArchiveError(null);
    try {
      const res = await fetch(`/api/sessions/${encodeURIComponent(session.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ archived }),
      });
      const json = await res.json().catch(() => ({ ok: false }));
      if (!res.ok || !json.ok) {
        setArchiveError(json.error ?? (archived ? "archive failed" : "unarchive failed"));
        return;
      }
      onSessionsChanged?.();
    } catch (err) {
      setArchiveError(err instanceof Error ? err.message : archived ? "archive failed" : "unarchive failed");
    } finally {
      setArchivingId(null);
    }
  }

  function renderProjectRows(rows: SessionRow[], allowPin = true) {
    // Rows keep their order; each unbroken run of one project's chats is a group,
    // so a project heads a new group whenever another project's chat interrupts it.
    const runs: { key: string; project: ChatProjectGroup; threads: SessionRow[] }[] = [];
    for (const session of rows) {
      const project = sessionProjectById.get(session.id) ?? deriveChatProjectGroups([session], projects)[0];
      if (!project) continue;
      const key = chatProjectIdentityKey(project.projectRoot, project.runtimeHost);
      const last = runs.at(-1);
      if (last?.key === key) last.threads.push(session);
      else runs.push({ key, project, threads: [session] });
    }
    return runs.map(({ key, project, threads }, index) => {
      const name = folderLabel(project);
      const ids = threads.map(session => session.id);
      // A chat that is new to the run opens it, so nothing arrives unseen.
      const folded = ids.every(id => foldedIds.has(id));
      const listId = `${projectListId}-${ids[0]}`;
      const holdsActive = ids.some(id => id === activeSessionId || id === outOfScopeActiveSession?.id);
      return <li className="cnav__project-group" data-holds-active={holdsActive || undefined}
        key={`${key}:${runs.slice(0, index).filter(run => run.key === key).length}`}>
        <h3 className="cnav__project-heading" title={project.projectRoot ?? name}>
          <button type="button" className="cnav__project-toggle focus-ring-inset" aria-expanded={!folded}
            aria-controls={folded ? undefined : listId}
            onClick={() => setFoldedChats(current => {
              const others = current.filter(id => !ids.includes(id));
              return folded ? others : [...others, ...ids];
            })}>
            {project.projectRoot ? <ProjectAvatar name={name} root={project.projectRoot} color={project.projectColor} size="sm" />
              : <Icon name="ph:folder" width={14} aria-hidden />}
            <span className="cnav__project-name">{name}</span>
            {folded ? <span className="cnav__project-count">{threads.length}<span className="sr-only"> {threads.length === 1 ? "chat" : "chats"}</span></span> : null}
            <Icon name={folded ? "ph:caret-right" : "ph:caret-down"} width={10} className="cnav__project-caret" aria-hidden />
          </button>
        </h3>
        {folded ? null : <ul id={listId} aria-label={name}>
          {threads.map(session => <li key={session.id}>
            <ThreadRow session={session} active={session.id === activeSessionId || session.id === outOfScopeActiveSession?.id}
              pinned={allowPin && isSessionPinned(pinnedIds, session.id)} now={now}
              glyph={threadLeadingIcon(sessionRailTitle(session))} onOpenUrl={onOpenUrl}
              onOpen={() => onOpenSession(session)}
              onOpenInSplit={onOpenSessionInSplit ? () => onOpenSessionInSplit(session) : undefined}
              onTogglePin={allowPin ? () => togglePin(session.id) : undefined}
              onToggleArchive={() => void setSessionArchived(session, !session.archived_at)} archiving={archivingId !== null}
              confirming={confirmingSessionId === session.id} deleting={deletingSessionId === session.id}
              onRequestDelete={() => setConfirmingSessionId(session.id)} onCancelDelete={() => setConfirmingSessionId(null)}
              onConfirmDelete={() => void handleDeleteSession(session)} />
          </li>)}
        </ul>}
      </li>;
    });
  }

  return (
    // Keep `workspace-sidebar chat-sidebar` on the root: at least eight
    // Playwright specs select `.chat-sidebar` — including warmup.setup.ts,
    // which every e2e run depends on — so dropping these class names would
    // break the suite far outside this component (cave-fh9so).
    <div className="workspace-sidebar chat-sidebar chat-sidebar__embedded cnav">
        <div className="cnav__header">
        <button
          type="button"
          ref={headerRef}
          className="cnav__title-row focus-ring"
          aria-label={collapseLabel}
          aria-expanded
          title={collapseLabel}
          onClick={() => (onCollapse ? onCollapse() : requestChatRailToggle())}
        >
          <span className="cnav__title">Chats</span>
          <span className="cnav__title-toggle" aria-hidden>
            <Icon name="ph:sidebar-simple-fill" width={15} aria-hidden />
          </span>
        </button>
        {headerAction}
        </div>
        {deleteError ? (
          <div role="alert" className="cnav__error">
            <Icon name="ph:warning-circle" width={13} className="shrink-0" aria-hidden />
            <span className="cnav__error-text">{deleteError}</span>
            <button type="button" onClick={() => setDeleteError(null)} aria-label="Dismiss" className="shrink-0">
              <Icon name="ph:x-bold" width={9} aria-hidden />
            </button>
          </div>
        ) : null}
        {archiveError ? (
          <div role="alert" className="cnav__error">
            <Icon name="ph:warning-circle" width={13} className="shrink-0" aria-hidden />
            <span className="cnav__error-text">{archiveError}</span>
            <button type="button" onClick={() => setArchiveError(null)} aria-label="Dismiss" className="shrink-0">
              <Icon name="ph:x-bold" width={9} aria-hidden />
            </button>
          </div>
        ) : null}

        <div
          id="chat-sidebar-group-panel"
          className="cnav__scroll focus-ring-inset"
        >
          <nav aria-label="Chat threads">
          {!hasSearch && outOfScopeActiveSession ? (
            <section aria-label={browseScope?.familiarIds !== undefined ? "Open chat outside these filters" : "Open chat outside this project"}>
              <div className="cnav__label">
                <span className="cnav__label-text">{browseScope?.familiarIds !== undefined ? "Outside these filters" : "Outside this project"}</span>
                <span className="cnav__label-rule" aria-hidden />
              </div>
              <ul>
                {renderProjectRows([outOfScopeActiveSession])}
              </ul>
            </section>
          ) : null}
          {!hasSearch && pinnedSessions.length > 0 ? (
            <section aria-label="Pinned threads">
              <div className="cnav__label">
                <span className="cnav__label-text">Pinned</span>
                <span className="cnav__label-count">{pinnedSessions.length}</span>
                <span className="cnav__label-rule" aria-hidden />
              </div>
              <ul>
                {renderProjectRows(pinnedSessions)}
              </ul>
            </section>
          ) : null}

          <>
              {!hasSearch && attentionSessions.length > 0 ? (
                <section aria-label="Awaiting you">
                  <div className="cnav__label">
                    <span className="cnav__label-text">Awaiting you</span>
                    <span className="cnav__label-count">{attentionSessions.length}</span>
                    <span className="cnav__label-rule" aria-hidden />
                  </div>
                  <ul>
                    {renderProjectRows(showAllByKey.has("attention") ? attentionSessions : attentionSessions.slice(0, THREADS_PREVIEW))}
                    {attentionSessions.length > THREADS_PREVIEW && !showAllByKey.has("attention") ? (
                      <li>
                        <button
                          type="button"
                          onClick={() => setShowAllByKey((cur) => new Set(cur).add("attention"))}
                          className="cnav__more cnav__more--flat focus-ring"
                        >
                          Show {attentionSessions.length - THREADS_PREVIEW} more
                        </button>
                      </li>
                    ) : null}
                  </ul>
                </section>
              ) : null}
            {recentBuckets.length === 0 ? (
              attentionSessions.length > 0 && !hasSearch ? null : sessionsError ? (
              <div className="cnav__empty" role="alert">
                <p>Couldn&apos;t load chats. They&apos;re safe, and Cave retries automatically.</p>
                {onSessionsChanged ? (
                  <CaveAction type="button" variant="ghost" size="sm" className="mt-2" aria-label="Retry loading chats" onClick={() => onSessionsChanged()}>
                    Retry
                  </CaveAction>
                ) : null}
              </div>
              ) : (
              <p className="cnav__empty">
                {chatBrowseEmptyMessage(railBrowseScope, hasSearch, { chatsLoaded: sessionsLoaded, familiarName: selectedFamiliarName })}
              </p>
              )
            ) : (
              recentBuckets.map((bucket) => {
                const key = `bucket:${bucket.key}`;
                const rows =
                  showAllByKey.has(key) || hasSearch
                    ? bucket.sessions
                    : bucket.sessions.slice(0, THREADS_PREVIEW);
                return (
                  <section key={bucket.key} aria-label={bucket.label}>
                    <div className="cnav__label">
                      <span className="cnav__label-text">{bucket.label}</span>
                      <span className="cnav__label-count">{bucket.sessions.length}</span>
                      <span className="cnav__label-rule" aria-hidden />
                    </div>
                    <ul>
                      {renderProjectRows(rows)}
                      {bucket.sessions.length > THREADS_PREVIEW && !showAllByKey.has(key) && !hasSearch ? (
                        <li>
                          <button
                            type="button"
                            onClick={() => setShowAllByKey((cur) => new Set(cur).add(key))}
                            className="cnav__more cnav__more--flat focus-ring"
                          >
                            Show {bucket.sessions.length - THREADS_PREVIEW} more
                          </button>
                        </li>
                      ) : null}
                    </ul>
                  </section>
                );
              })
            )}
          </>
          {!hasSearch && reflectionSessions.length > 0 ? (
            <section aria-label="Reflections" className="cnav__reflections">
              <button
                type="button"
                className="cnav__label cnav__label--toggle focus-ring"
                aria-expanded={reflectionsExpanded}
                aria-controls={reflectionsListId}
                onClick={() => setReflectionsOpen(!reflectionsExpanded)}
              >
                <Icon name={reflectionsExpanded ? "ph:caret-down" : "ph:caret-right"} width={9} aria-hidden />
                <span className="cnav__label-text">Reflections</span>
                <span className="cnav__label-count">{reflectionSessions.length}</span>
                <span className="cnav__label-rule" aria-hidden />
              </button>
              {reflectionsExpanded ? (
                <ul id={reflectionsListId}>
                  {renderProjectRows(showAllByKey.has("reflections") ? reflectionSessions : reflectionSessions.slice(0, THREADS_PREVIEW), false)}
                  {reflectionSessions.length > THREADS_PREVIEW && !showAllByKey.has("reflections") ? (
                    <li>
                      <button
                        type="button"
                        onClick={() => setShowAllByKey((cur) => new Set(cur).add("reflections"))}
                        className="cnav__more cnav__more--flat focus-ring"
                      >
                        Show {reflectionSessions.length - THREADS_PREVIEW} more
                      </button>
                    </li>
                  ) : null}
                </ul>
              ) : null}
            </section>
          ) : null}
          </nav>
        </div>
    </div>
  );
}
