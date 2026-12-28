"use client";

// The GitHub surface's styles (every `gh-*` class) live in board.css. Import it
// here so the surface is styled even when it loads before the Board surface —
// both views are code-split, and board.css was previously only pulled in by
// board-view, so opening GitHub first left this surface unstyled.
import { GitHubLoginDialog } from "./github-login-dialog";
import { SearchInput } from "@/components/ui/search-input";
import { useVisibleInterval } from "@/lib/use-visible-interval";
import "@/styles/board.css";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useAppPreferences } from "@/lib/app-preferences";
import { Icon } from "@/lib/icon";
import { useDateTimePrefs } from "@/lib/datetime-format";
import {
  activityCollectionsComplete,
  activityCollectionsEqual,
  activityCompletenessNotice,
  activityCountLabel,
  activityRetryAfterSeconds,
  mergeFailedActivityItems,
} from "@/lib/github-activity";
import { EmptyState } from "@/components/ui/empty-state";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { OverflowMenu } from "@/components/ui/overflow-menu";
import { PopoverItem, PopoverLabel, PopoverSeparator } from "@/components/ui/popover";
import { SkeletonRows } from "@/components/ui/skeleton";
import { StandardSelect } from "@/components/ui/select";
import { arrayContentEqual } from "@/lib/array-content-equal";
import type { GitHubItem } from "@/lib/github-tasks";
import type { GitHubItemTarget } from "@/lib/github-item-url";
import { githubItemMatchesQuery } from "@/lib/github-search";
import { linkCardsToItems } from "@/lib/github-activity-projection";
import { useResolvedFamiliars } from "@/lib/familiar-resolve";
import { Tabs, type TabItem } from "@/components/ui/tabs";
import { GithubSubscriptionsModal } from "@/components/github-subscriptions-modal";
import { useSurfacePreference } from "@/lib/surface-preferences";
import {
  invalidateSurfaceResources,
  readSurfaceResource,
  surfaceWarmupRetryAfterSeconds,
} from "@/lib/surface-warmup-registry";
import { surfacePreferenceSpecs } from "@/lib/surface-preference-specs";
import { useTrackedSurfaceValue } from "@/lib/use-surface-history";
import { GitHubStream } from "@/components/github-stream";
import {
  deriveStage,
  facetsFor,
  groupIntoSections,
  type GhSectionKey,
  type GhStreamEntry,
} from "@/lib/github-stage";
import {
  orgOf, useCards, useFamiliars,
  type ActivityResult, type Filter, type PatStatus,
} from "./github-view-data";
import { openExternalUrl } from "@/lib/open-external";
import { platformizeHint, useKeySymbols } from "@/lib/platform-keys";
import { readGitHubActivityResource } from "./github-view/github-view-client";
import { GitHubProfileProvider } from "./github-view/github-profile-popover";
import { AddToBoardAction, OpenChatAction, SafeMergeAction } from "./github-view/github-item-actions";
import { GhWorkspace, GitHubItemGlassPanel } from "./github-view/github-item-detail";

type Props = {
  onJumpToSession?: (sessionId: string, familiarId?: string | null) => void;
  onFocusCard?: (cardId: string) => void;
  /** Refresh the shell's cached GitHub assignment/session enrichment. */
  onTasksRefresh?: () => void;
  /** Deep-link target from a GitHub-event inbox notification — opens that
   *  PR/issue's detail natively, even when it isn't in the activity list. */
  initialTarget?: GitHubItemTarget | null;
  /** Called after the view captures a host target into local detail state. */
  onInitialTargetHandled?: () => void;
  /** When set, the host owns the content filter (e.g. the Coding Desk's
   *  PRs/Issues/Reviews top tabs). The view is driven to this filter and hides
   *  its own filter control to avoid a redundant second switch. */
  initialFilter?: Filter | null;
};

/** Where the focused read returns to — named, so the way out is never a guess. */
const FILTER_BACK_LABEL: Record<Filter, string> = {
  all: "Back to Activity",
  pr: "Back to PRs",
  issue: "Back to Issues",
  review_request: "Back to Reviews",
};

// ── Freshness + budget ────────────────────────────────────────────────────────

/**
 * How stale the list is, as a tone rather than a timestamp nobody subtracts in
 * their head: green under a minute, amber while it drifts, red once a fetch is
 * failing. Ticks on its own so "synced 40s ago" doesn't quietly become a lie
 * between polls.
 */
function GhSyncPill({ syncedAt, failing }: { syncedAt: number | null; failing: boolean }) {
  const [, setTick] = useState(0);
  // Only age a label that is on screen. Before the first successful fetch the
  // pill renders nothing, and a ticker behind it is a timer plus a re-render
  // per 15s for no pixels.
  const ticking = syncedAt !== null;
  useVisibleInterval(() => setTick((n) => n + 1), 15_000, ticking);

  if (syncedAt === null && !failing) return null;
  const ageMs = syncedAt === null ? Number.POSITIVE_INFINITY : Date.now() - syncedAt;
  const tone = failing ? "bad" : ageMs < 60_000 ? "ok" : ageMs < 300_000 ? "warn" : "mute";
  const label = failing
    ? "sync failing"
    : syncedAt === null
      ? "not synced"
      : ageMs < 60_000
        ? "synced just now"
        : `synced ${Math.round(ageMs / 60_000)}m ago`;

  return (
    <span
      className={`gh-sync gh-tone--${tone}`}
      title="Last successful GitHub fetch — green under a minute, amber as it drifts, red once a fetch is failing"
    >
      <span className="gh-sync-dot" aria-hidden />
      {label}
    </span>
  );
}

/**
 * The hour's GitHub API budget as a spent bar. Shown because every surface in
 * the Cave shares one rate limit: when reviews stop loading, this is the first
 * place to look, and a bare number doesn't say whether it is nearly gone.
 */
function GhBudgetMeter({ rateLimit }: { rateLimit: { remaining: number; limit: number } }) {
  const { remaining, limit } = rateLimit;
  if (limit <= 0) return null;
  const left = Math.max(0, Math.min(1, remaining / limit));
  const tone = left < 0.15 ? "bad" : left < 0.4 ? "warn" : "mute";
  return (
    <span
      className={`gh-budget gh-tone--${tone}`}
      title={`GitHub API budget for this hour — ${remaining} of ${limit} requests left. Public access gets 60/h, authenticated access gets 5,000/h.`}
    >
      <span className="gh-budget-track" aria-hidden>
        <span className="gh-budget-fill" style={{ width: `${Math.round(left * 100)}%` }} />
      </span>
      {remaining}/{limit} req
    </span>
  );
}

// ── Main component ────────────────────────────────────────────────────────────

export function GitHubView({
  onJumpToSession,
  onFocusCard,
  onTasksRefresh,
  initialTarget,
  onInitialTargetHandled,
  initialFilter,
}: Props = {}) {
  const keys = useKeySymbols();
  useDateTimePrefs(); // subscribe: re-render when the date/time density pref changes
  const [activity, setActivity] = useState<ActivityResult | null>(null);
  const [patStatus, setPatStatus] = useState<PatStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useSurfacePreference(surfacePreferenceSpecs.github.filter);
  // A filter is an axis, not a destination: a burst of chip taps collapses into
  // one entry so Back does not become a per-tap undo.
  const selectFilter = useTrackedSurfaceValue({
    id: "github:filter",
    value: filter,
    onRestore: setFilter,
    coalesceMs: 700,
  });
  // Host-driven filter (Coding Desk's PRs/Issues/Reviews tabs): follow the
  // prop whenever it changes so switching tabs re-filters the same mounted view.
  useEffect(() => {
    if (initialFilter) {
      setFilter((prev) => (prev === initialFilter ? prev : initialFilter));
    }
  }, [initialFilter, setFilter]);
  const [orgFilter, setOrgFilter] = useSurfacePreference(surfacePreferenceSpecs.github.organization);
  const [repoFilter, setRepoFilter] = useSurfacePreference(surfacePreferenceSpecs.github.repository);
  const [query, setQuery] = useState("");
  const [showPatModal, setShowPatModal] = useState(false);
  const [showSubsModal, setShowSubsModal] = useState(false);
  const [retryBlocked, setRetryBlocked] = useState(false);
  // Wall-clock of the last successful fetch, for the freshness pill. Held
  // separately from the payload: a poll that fails leaves `activity` intact
  // (stale data still beats none), and the pill has to say so.
  const [lastSyncedAt, setLastSyncedAt] = useState<number | null>(null);
  const [selectedTarget, setSelectedTarget] = useSurfacePreference(surfacePreferenceSpecs.github.selected);
  // Stream state: which stage sections the facet bar narrows to, which are
  // collapsed, and which rows have their peek open. All per-visit — a filter
  // you can't see the effect of is worse than one you have to re-pick.
  const [pickedFacets, setPickedFacets] = useState<GhSectionKey[]>([]);
  const [collapsedSections, setCollapsedSections] = useState<Partial<Record<GhSectionKey, boolean>>>({});
  const [peeked, setPeeked] = useState<Record<string, boolean>>({});
  // The detail panel raised over the list (Esc closes) — the design's focused
  // read, for when a diff needs more than the split's quarter-width.
  const [focused, setFocused] = useState(false);
  // Notifications without a PR/issue number cannot be restored semantically,
  // but still need to remain selected for the current visit.
  const [transientSelectedItemId, setTransientSelectedItemId] = useState<string | null>(null);
  // Deep-linked PR/issue from a GitHub-event notification. Cleared when the
  // user picks a row themselves — from then on selection owns the detail.
  const [deepLink, setDeepLink] = useState<GitHubItemTarget | null>(initialTarget ?? null);
  useEffect(() => {
    if (!initialTarget) return;
    setDeepLink(initialTarget);
    onInitialTargetHandled?.();
  }, [initialTarget, onInitialTargetHandled]);
  const selectRow = useCallback((id: string) => {
    setDeepLink(null);
    setTransientSelectedItemId(id);
    const item = activity?.items.find((candidate) => candidate.id === id);
    // The durable selection is a semantic GitHub identity, not the API row id.
    // Notifications without a PR/issue number continue to open for the current
    // visit but are intentionally not persisted.
    setSelectedTarget(item && typeof item.number === "number"
      ? { repo: item.repo, number: item.number, kind: item.kind }
      : null);
  }, [activity?.items, setSelectedTarget]);
  const timerRef = useRef<number | null>(null);
  const fetchActivityRef = useRef<(silent?: boolean, force?: boolean) => void>(() => {});
  const retryUnlockTimerRef = useRef<number | null>(null);
  const retryBlockedUntilRef = useRef(0);
  // Guards against setState after unmount from an in-flight fetch (mirrors useCards).
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  const { familiars, familiarsFailed } = useFamiliars();
  const { cards, cardsFailed, reload: reloadCards } = useCards();
  const refreshLinkedWork = useCallback(() => {
    reloadCards();
    onTasksRefresh?.();
  }, [reloadCards, onTasksRefresh]);
  const resolvedFamiliars = useResolvedFamiliars(familiars, { includeArchived: true });
  const resolvedById = useMemo(
    () => new Map(resolvedFamiliars.map((f) => [f.id, f])),
    [resolvedFamiliars],
  );

  async function fetchPatStatus() {
    try {
      const { data } = await readSurfaceResource<PatStatus>("github:pat");
      if (data) setPatStatus(data as PatStatus);
    } catch { /* non-fatal */ }
  }

  // Schedule the next poll, unless the tab is hidden — a backgrounded tab keeps
  // burning the GitHub rate limit for output nobody's looking at. The
  // visibilitychange effect refetches (and reschedules) on return.
  function schedulePoll(ms: number) {
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    timerRef.current = null;
    if (typeof document !== "undefined" && document.hidden) return;
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      fetchActivityRef.current(true, true);
    }, ms);
  }

  function applyRetryCooldown(ms: number) {
    if (retryUnlockTimerRef.current !== null) {
      window.clearTimeout(retryUnlockTimerRef.current);
      retryUnlockTimerRef.current = null;
    }
    retryBlockedUntilRef.current = ms > 0 ? Date.now() + ms : 0;
    setRetryBlocked(ms > 0);
    if (ms > 0) {
      retryUnlockTimerRef.current = window.setTimeout(() => {
        retryUnlockTimerRef.current = null;
        retryBlockedUntilRef.current = 0;
        if (mountedRef.current) setRetryBlocked(false);
      }, ms);
    }
  }

  async function fetchActivity(silent = false, force = false) {
    // Skeleton only on the first load — a manual refresh with data already on
    // screen must not unmount the list (and any open composer draft with it).
    if (!silent && !activity) setLoading(true);
    setError(null);
    const result = await readGitHubActivityResource(force);
    if (!mountedRef.current) return;
    if (!result.ok) {
      const e = result.error;
      const retryDelayMs = surfaceWarmupRetryAfterSeconds(e) * 1000;
      applyRetryCooldown(retryDelayMs);
      setError(e instanceof Error ? e.message : "Failed to load GitHub activity");
      schedulePoll(Math.max(60_000, retryDelayMs));
      setLoading(false);
      return;
    }
    const { data } = result;
    if (!data.ok) {
      const retryDelayMs = (data.retryAfterSeconds ?? 0) * 1000;
      applyRetryCooldown(retryDelayMs);
      if (data.error === "no_user") {
        setError("no_user");
        setLoading(false);
        return;
      }
      setError(data.error ?? "GitHub activity unavailable");
      schedulePoll(Math.max(60_000, retryDelayMs));
      setLoading(false);
      return;
    }
    const nextActivity = data;
    setActivity((prev) => {
      const mergedItems = prev
        && prev.login === nextActivity.login
        && prev.authed === nextActivity.authed
        && prev.patInvalid === nextActivity.patInvalid
        ? mergeFailedActivityItems(prev.items, nextActivity.items, nextActivity.collections)
        : nextActivity.items;
      const mergedActivity = mergedItems === nextActivity.items
        ? nextActivity
        : { ...nextActivity, items: mergedItems };
      return prev && prev.authed === mergedActivity.authed
        && prev.patInvalid === mergedActivity.patInvalid
        && prev.warning === mergedActivity.warning
        && prev.retryAfterSeconds === mergedActivity.retryAfterSeconds
        && arrayContentEqual(prev.organizations, mergedActivity.organizations)
        && activityCollectionsEqual(prev.collections, mergedActivity.collections)
        && arrayContentEqual(prev.items, mergedActivity.items)
        ? prev
        : mergedActivity;
    });
    setError(null);
    setLastSyncedAt(Date.now());
    const basePollMs = nextActivity.authed ? 90_000 : 120_000;
    const retryDelayMs = Math.max(
      activityRetryAfterSeconds(nextActivity.collections),
      nextActivity.retryAfterSeconds ?? 0,
    ) * 1000;
    applyRetryCooldown(retryDelayMs);
    schedulePoll(Math.max(basePollMs, retryDelayMs));
    setLoading(false);
  }
  useEffect(() => {
    fetchActivityRef.current = (silent = false, force = false) => {
      void fetchActivity(silent, force);
    };
  });

  // Manual refresh: cancel the pending scheduled poll first so we never spawn a
  // second self-scheduling timer chain (the error-state Retry used to skip this
  // and leak a chain, doubling the poll rate — and the GitHub rate-limit spend).
  function refreshActivity() {
    if (Date.now() < retryBlockedUntilRef.current) return;
    if (timerRef.current !== null) { window.clearTimeout(timerRef.current); timerRef.current = null; }
    void fetchActivity(false, true);
  }

  useEffect(() => {
    void fetchPatStatus();
    void fetchActivity();
    return () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
      if (retryUnlockTimerRef.current !== null) window.clearTimeout(retryUnlockTimerRef.current);
    };
  }, []);

  // Pause polling while the tab is hidden; refetch (and resume the chain) on
  // return so a backgrounded tab doesn't keep spending the rate limit.
  useEffect(() => {
    const onVis = () => {
      if (document.hidden) {
        if (timerRef.current !== null) { window.clearTimeout(timerRef.current); timerRef.current = null; }
      } else {
        const retryDelayMs = Math.max(0, retryBlockedUntilRef.current - Date.now());
        if (retryDelayMs > 0) schedulePoll(retryDelayMs);
        else void fetchActivity(true, true);
      }
    };
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      if (!mod) return;
      if (e.key !== "r" && e.key !== "R") return;
      const target = e.target as HTMLElement | null;
      if (target?.isContentEditable) return;
      const tag = target?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA") return;
      e.preventDefault();
      refreshActivity();
      refreshLinkedWork(); // keep linked cards and shell task context fresh too
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [refreshLinkedWork]);

  const items = activity?.items ?? [];
  // The configured organization scope (Settings → GitHub). Empty = all
  // memberships; a non-empty list limits the whole surface to those orgs.
  const orgScope = useAppPreferences().github.orgScope;
  const filtered = useMemo(() => {
    const byKind = filter === "all" ? items : items.filter((i) => i.kind === filter);
    return orgScope.length === 0 ? byKind : byKind.filter((i) => orgScope.includes(orgOf(i.repo)));
  }, [items, filter, orgScope]);

  // Org filter options are derived only from organizations represented in the
  // current base item set (after kind + orgScope filtering, but before org/repo
  // filters and the search query). The active orgFilter is still included so a
  // selection whose rows dropped out doesn't fall out of the select's options.
  const orgOptions = useMemo(
    () => Array.from(new Set([
      ...filtered.map((i) => orgOf(i.repo)),
      ...(orgFilter === "all" ? [] : [orgFilter]),
    ])).sort((a, b) => a.localeCompare(b)),
    [filtered, orgFilter],
  );
  const repoOptions = useMemo(() => {
    const base = orgFilter === "all" ? filtered : filtered.filter((i) => orgOf(i.repo) === orgFilter);
    return Array.from(new Set([
      ...base.map((i) => i.repo),
      ...(repoFilter === "all" ? [] : [repoFilter]),
    ])).sort((a, b) => a.localeCompare(b));
  }, [filtered, orgFilter, repoFilter]);
  // Selecting a repo pins the Org filter to that repo's org (the Org select is
  // disabled while a repo is chosen — clearing the repo re-enables it).
  useEffect(() => {
    if (repoFilter === "all") return;
    const org = orgOf(repoFilter);
    if (orgFilter !== org) setOrgFilter(org);
  }, [repoFilter, orgFilter]);

  const scoped = useMemo(
    () =>
      filtered.filter(
        (i) =>
          (orgFilter === "all" || orgOf(i.repo) === orgFilter) &&
          (repoFilter === "all" || i.repo === repoFilter) &&
          githubItemMatchesQuery(i, query),
      ),
    [filtered, orgFilter, repoFilter, query],
  );

  const linkedMap = useMemo(() => {
    return linkCardsToItems(cards, scoped);
  }, [scoped, cards]);

  // Stage sections do the grouping now, so the only ordering left inside a
  // bucket is recency — the question a sort column used to answer ("what
  // changed last") is the one thing sections don't already say.
  const sorted = useMemo(
    () => [...scoped].sort((a, b) => (b.updatedAt ?? "").localeCompare(a.updatedAt ?? "")),
    [scoped],
  );

  // Each row resolved once: stage, linked Cave work, and the familiar holding
  // it. Sections, facet counts and the row badges all read from this, so a chip
  // can never advertise a count the list underneath it doesn't contain.
  const entries = useMemo<GhStreamEntry<GitHubItem>[]>(
    () =>
      sorted.map((item) => {
        const linked = linkedMap.get(item.id) ?? [];
        const withSession = linked.find((card) => card.sessionId);
        const familiarId = withSession?.familiarId ?? linked.find((c) => c.familiarId)?.familiarId;
        const session = withSession
          ? (familiarId ? resolvedById.get(familiarId)?.display_name : null)
            ?? withSession.sessionId!.slice(0, 12)
          : null;
        const linkage = { linkedCount: linked.length, session };
        return { row: item, stage: deriveStage(item, linkage), ...linkage };
      }),
    [sorted, linkedMap, resolvedById],
  );

  const allSections = useMemo(() => groupIntoSections(filter, entries), [filter, entries]);
  const facets = useMemo(() => facetsFor(allSections), [allSections]);
  const sections = useMemo(
    () => (pickedFacets.length === 0 ? allSections : allSections.filter((s) => pickedFacets.includes(s.key))),
    [allSections, pickedFacets],
  );
  const shownCount = useMemo(
    () => sections.reduce((n, s) => n + s.entries.length, 0),
    [sections],
  );
  const streamRows = useMemo(
    () => sections.flatMap((s) => (collapsedSections[s.key] ? [] : s.entries.map((e) => e.row))),
    [sections, collapsedSections],
  );

  const counts: Record<Filter, number> = useMemo(
    () => ({
      all: items.length,
      pr: items.filter((i) => i.kind === "pr").length,
      review_request: items.filter((i) => i.kind === "review_request").length,
      issue: items.filter((i) => i.kind === "issue").length,
    }),
    [items],
  );
  const activityIncomplete = activity
    ? !activityCollectionsComplete(activity.collections)
    : false;
  const countLabels = useMemo(
    () => ({
      pr: activity ? activityCountLabel(counts.pr, activity.collections.authored) : String(counts.pr),
      review_request: activity
        ? activityCountLabel(counts.review_request, activity.collections.reviewRequests)
        : String(counts.review_request),
      issue: activity
        ? activityCountLabel(counts.issue, activity.collections.assignedIssues)
        : String(counts.issue),
    }),
    [activity, counts],
  );
  const completenessNotice = activity
    ? activityCompletenessNotice(activity.collections, { includeUnavailable: !activity.patInvalid })
    : null;
  const completenessNeedsRetry = activity
    ? Object.values(activity.collections).some(
        (collection) => collection.status === "failed" || collection.githubIncomplete,
      )
    : false;
  const staleErrorNotice = error && activity
    ? `Couldn't refresh GitHub. Showing last loaded activity. ${error}`
    : null;
  const activityNotice = [staleErrorNotice, activity?.warning, completenessNotice]
    .filter((notice): notice is string => Boolean(notice))
    .join(" ");
  const activityNoticeNeedsRetry = Boolean(
    staleErrorNotice || activity?.warning || completenessNeedsRetry,
  );
  const reviewsUnavailable = activity?.collections.reviewRequests.status === "unavailable";

  const sameSelectedTarget = useCallback((item: GitHubItem) =>
    selectedTarget !== null &&
    item.repo === selectedTarget.repo &&
    item.number === selectedTarget.number &&
    (item.kind === selectedTarget.kind ||
      ((item.kind === "pr" || item.kind === "review_request") &&
        (selectedTarget.kind === "pr" || selectedTarget.kind === "review_request"))),
  [selectedTarget]);

  useEffect(() => {
    if (!selectedTarget || loading || error) return;
    const exists = items.some(sameSelectedTarget);
    if (!exists) setSelectedTarget(null);
  }, [items, loading, error, selectedTarget, sameSelectedTarget, setSelectedTarget]);

  // The deep-linked item may not be in the activity list (old PR, other repo):
  // prefer the live row when present (real title/state, row highlight), else
  // synthesize the minimal shape the detail pane needs to fetch
  // /api/github/item?repo&number.
  const deepLinkItem = useMemo<GitHubItem | null>(() => {
    if (!deepLink) return null;
    const listed = sorted.find((it) => it.repo === deepLink.repo && it.number === deepLink.number);
    if (listed) return listed;
    return {
      kind: deepLink.kind,
      id: `deeplink:${deepLink.repo}#${deepLink.number}`,
      title: `${deepLink.repo} #${deepLink.number}`,
      repo: deepLink.repo,
      number: deepLink.number,
      url: deepLink.url,
      updatedAt: new Date().toISOString(),
    };
  }, [deepLink, sorted]);

  // Falls back to the first row the stream is actually showing, not the first
  // row that exists — otherwise narrowing to a facet leaves the panel inspecting
  // something the list no longer lists.
  const selectedItem = useMemo(
    () =>
      deepLinkItem
      ?? sorted.find(sameSelectedTarget)
      ?? sorted.find((item) => item.id === transientSelectedItemId)
      ?? streamRows[0]
      ?? sorted[0]
      ?? null,
    [deepLinkItem, sorted, streamRows, sameSelectedTarget, transientSelectedItemId],
  );
  const selectedLinkedCards = selectedItem ? linkedMap.get(selectedItem.id) ?? [] : [];

  // A facet naming a section that no longer exists would silently empty the
  // list, so drop stale picks whenever the available sections change (tab
  // switch, search, a bucket emptying out).
  useEffect(() => {
    setPickedFacets((picked) => {
      const live = picked.filter((key) => allSections.some((s) => s.key === key));
      return live.length === picked.length ? picked : live;
    });
  }, [allSections]);

  const toggleFacet = useCallback((key: GhSectionKey) => {
    setPickedFacets((picked) =>
      picked.includes(key) ? picked.filter((k) => k !== key) : [...picked, key],
    );
  }, []);
  const toggleSection = useCallback((key: GhSectionKey) => {
    setCollapsedSections((prev) => ({ ...prev, [key]: !prev[key] }));
  }, []);
  const togglePeek = useCallback((id: string) => {
    setPeeked((prev) => ({ ...prev, [id]: !prev[id] }));
  }, []);
  const openDetail = useCallback((id: string) => {
    selectRow(id);
    setFocused(true);
  }, [selectRow]);

  const filtersDirty =
    pickedFacets.length > 0 || query.trim().length > 0 || orgFilter !== "all" || repoFilter !== "all";
  const clearFilters = useCallback(() => {
    setPickedFacets([]);
    setQuery("");
    setOrgFilter("all");
    setRepoFilter("all");
  }, [setOrgFilter, setRepoFilter]);

  // Esc leaves the focused read and returns to the split — the only way out
  // that doesn't require finding a button.
  useEffect(() => {
    if (!focused) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.preventDefault(); setFocused(false); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [focused]);

  return (
    <GitHubProfileProvider>
    <section className="github-surface flex h-full flex-col text-[var(--text-primary)]">

      {showPatModal && (
        <GitHubLoginDialog
          username={patStatus?.login ?? null}
          hasPat={patStatus?.hasPat ?? false}
          canRemoveStoredPat={patStatus?.canRemoveStoredPat ?? false}
          onSaved={() => {
            invalidateSurfaceResources("github:pat", "github:activity");
            // A stored Cave PAT can coexist with a launcher-provided token.
            // Re-read the server status after either save or removal instead of
            // assuming the local mutation describes the remaining credential.
            void fetchPatStatus();
            setShowPatModal(false);
            refreshActivity();
          }}
          onClose={() => setShowPatModal(false)}
        />
      )}

      {showSubsModal && (
        <GithubSubscriptionsModal
          hasPat={patStatus?.hasPat ?? false}
          onConnectPat={() => {
            setShowSubsModal(false);
            setShowPatModal(true);
          }}
          onClose={() => setShowSubsModal(false)}
        />
      )}

      {/* ── Header ── */}
      <header className="github-surface-header gh-compact-header">
        <div className="gh-compact-meta">
          {activity?.login && (
            <span className="gh-compact-login">@{activity.login}</span>
          )}

          {activity?.patInvalid && (
            <button
              type="button"
              onClick={() => setShowPatModal(true)}
              className="gh-compact-auth gh-compact-auth--invalid focus-ring"
              title="GitHub rejected the stored token (revoked or expired) — sign in again"
            >
              Reconnect GitHub
            </button>
          )}
          {!activity?.patInvalid && activity?.authed === false && (
            <span
              className="gh-compact-auth gh-compact-auth--public"
              title="Sign in to GitHub for private repositories and review requests"
            >
              public API
            </span>
          )}

          <GhSyncPill syncedAt={lastSyncedAt} failing={Boolean(error)} />

          {activity?.rateLimit && <GhBudgetMeter rateLimit={activity.rateLimit} />}
        </div>

        {/* Host-driven filter (Coding Desk tabs) owns the switch — hide the
            in-view chips so there is only one control. */}
        {initialFilter ? null : (
          <Tabs
            className="gh-compact-tabs"
            variant="segment"
            size="sm"
            ariaLabel="Filter GitHub activity"
            value={filter}
            onChange={selectFilter}
            items={(["all", "pr", "review_request", "issue"] as Filter[]).map((f) => ({
              id: f,
              label: ({ all: "All", pr: "PRs", review_request: "Reviews", issue: "Issues" } as Record<Filter, string>)[f],
              count: counts[f] > 0 ? counts[f] : undefined,
            })) satisfies TabItem<Filter>[]}
          />
        )}

        <div className="gh-compact-filters">
          <SearchInput
            value={query}
            onValueChange={setQuery}
            clearable
            containerClassName="gh-search"
            placeholder="Search…"
            aria-label="Search GitHub items by title, repo, or number"
            spellCheck={false}
          />
          <StandardSelect
            label="Filter by organization"
            className="gh-select"
            value={orgFilter}
            onChange={setOrgFilter}
            title={repoFilter !== "all" ? "Org is locked to the selected repo — clear the repo to change it" : "Filter by organization"}
            disabled={orgOptions.length === 0 || repoFilter !== "all"}
            options={[
              { value: "all", label: "All orgs" },
              ...orgOptions.map((org) => ({ value: org, label: org })),
            ]}
          />
          <StandardSelect
            label="Filter by repository"
            className="gh-select"
            value={repoFilter}
            onChange={setRepoFilter}
            title="Filter by repository"
            disabled={repoOptions.length === 0}
            options={[
              { value: "all", label: "All repos" },
              ...repoOptions.map((repo) => ({
                value: repo,
                label: orgFilter === "all" ? repo : (repo.split("/")[1] ?? repo),
              })),
            ]}
          />
          {/* §8 chrome budget: the grouping radios and PAT management moved to
              the overflow menu below — occasional configuration, not per-visit
              chrome. "Sign in with GitHub" stays visible only while unconnected (setup CTA). */}
        </div>

        <div className="gh-compact-actions">
          {!patStatus?.hasPat ? (
            <Button
              size="xs"
              variant="secondary"
              leadingIcon="ph:key"
              onClick={() => setShowPatModal(true)}
              title="Sign in with GitHub"
              aria-label="Sign in with GitHub"
            >
              Sign in with GitHub
            </Button>
          ) : null}
          <IconButton
            icon="ph:arrows-clockwise"
            size="sm"
            onClick={() => {
              refreshActivity();
              refreshLinkedWork();
            }}
            title={platformizeHint("Refresh (⌘R)", keys)}
            aria-label="Refresh GitHub activity"
          />
          <IconButton
            icon="ph:bell-ringing"
            size="sm"
            onClick={() => setShowSubsModal(true)}
            title="Event subscriptions — opened PRs, CI completions"
            aria-label="Event subscriptions"
          />
          {/* Row grouping retired with the table: the stream groups by stage,
              and a second grouping axis on top of that only competes with it. */}
          <OverflowMenu ariaLabel="More GitHub options">
            <PopoverLabel>Sections</PopoverLabel>
            <PopoverItem
              icon="ph:caret-down"
              onSelect={() => setCollapsedSections({})}
            >
              Expand every section
            </PopoverItem>
            <PopoverItem
              icon="ph:caret-right"
              onSelect={() =>
                setCollapsedSections(
                  Object.fromEntries(allSections.map((s) => [s.key, true])) as Partial<
                    Record<GhSectionKey, boolean>
                  >,
                )
              }
            >
              Collapse every section
            </PopoverItem>
            {patStatus?.hasPat ? (
              <>
                <PopoverSeparator />
                <PopoverItem icon="ph:key" onSelect={() => setShowPatModal(true)}>
                  Manage GitHub connection
                </PopoverItem>
              </>
            ) : null}
          </OverflowMenu>
        </div>
      </header>

      {activityNotice && (
        <div role="status" className="gh-completeness-notice">
          <Icon
            name="ph:warning-circle"
            width={14}
            className="gh-completeness-notice-icon"
            aria-hidden
          />
          <span>{activityNotice}</span>
          {activityNoticeNeedsRetry ? (
            <Button
              className="gh-completeness-action"
              size="xs"
              variant="ghost"
              leadingIcon="ph:arrow-clockwise"
              onClick={refreshActivity}
              disabled={retryBlocked}
            >
              {retryBlocked ? "Retry later" : "Retry"}
            </Button>
          ) : reviewsUnavailable ? (
            <Button
              className="gh-completeness-action"
              size="xs"
              variant="ghost"
              leadingIcon="ph:key"
              onClick={() => setShowPatModal(true)}
            >
              {activity?.patInvalid ? "Reconnect GitHub" : "Sign in with GitHub"}
            </Button>
          ) : null}
        </div>
      )}

      {/* ── Body ── */}
      <div className="github-surface-body min-h-0 flex-1 overflow-hidden">

        {loading ? (
          <div className="p-2">
            <SkeletonRows count={8} />
          </div>

        ) : error === "no_user" && !activity ? (
          <div className="flex h-full items-center justify-center px-8">
            <EmptyState
              icon="ph:github-logo"
              headline="Connect your GitHub account"
              subtitle="Sign in with GitHub to see your repositories, issues, and reviews."
              actions={
                <Button variant="primary" leadingIcon="ph:github-logo" onClick={() => setShowPatModal(true)}>
                  Set up GitHub
                </Button>
              }
            />
          </div>

        ) : error && !activity ? (
          <div className="flex h-full items-center justify-center px-8">
            <EmptyState
              icon="ph:warning-circle"
              headline="Couldn't load GitHub"
              subtitle={error}
              actions={
              <Button
                variant="secondary"
                leadingIcon="ph:arrow-clockwise"
                onClick={refreshActivity}
                disabled={retryBlocked}
              >
                {retryBlocked ? "Retry later" : "Retry"}
              </Button>
              }
            />
          </div>

        ) : sorted.length === 0 && !deepLinkItem ? (
          <div className="flex h-full items-center justify-center px-8">
            {query.trim() ? (
              <EmptyState
                icon="ph:magnifying-glass"
                headline={activityIncomplete
                  ? `No loaded items match “${query.trim()}”`
                  : `No items match “${query.trim()}”`}
                subtitle={activityIncomplete
                  ? activity?.patInvalid
                    ? "Only loaded public activity was searched. Sign in again to search private repos and reviews."
                    : `Only loaded activity was searched. ${completenessNotice ?? "GitHub activity is incomplete."}`
                  : "Try a shorter query, or clear the search to see everything."}
              />
            ) : completenessNotice ? (
              <EmptyState
                icon="ph:warning-circle"
                headline="GitHub activity is incomplete"
                subtitle={completenessNotice}
                actions={
                  completenessNeedsRetry ? (
                    <Button
                      variant="secondary"
                      leadingIcon="ph:arrow-clockwise"
                      onClick={refreshActivity}
                      disabled={retryBlocked}
                    >
                      {retryBlocked ? "Retry later" : "Retry"}
                    </Button>
                  ) : reviewsUnavailable ? (
                    <Button variant="secondary" leadingIcon="ph:key" onClick={() => setShowPatModal(true)}>
                      Sign in with GitHub
                    </Button>
                  ) : undefined
                }
              />
            ) : activity?.patInvalid ? (
              // A dead PAT means this emptiness is unverifiable — an all-clear
              // check mark here would be a lie (cave-cjgg).
              <EmptyState
                icon="ph:key"
                headline="GitHub token rejected"
                subtitle="The stored token was revoked or expired, so private repos and reviews can't be read. Sign in again to restore the full view."
                actions={
                  <Button variant="primary" leadingIcon="ph:key" onClick={() => setShowPatModal(true)}>
                    Reconnect GitHub
                  </Button>
                }
              />
            ) : (
              <EmptyState
                icon="ph:check-circle"
                headline={
                  filter === "all"
                    ? "Nothing open right now"
                    : filter === "pr"
                      ? "No open PRs"
                      : filter === "issue"
                        ? "No open issues"
                        : "No open review requests"
                }
                subtitle={filter === "all" ? "Pull requests, reviews, and issues that need you will show up here." : undefined}
              />
            )}
          </div>

        ) : (
          <GhWorkspace
            detail={
              <GitHubItemGlassPanel
                item={selectedItem}
                linkedCards={selectedLinkedCards}
                familiars={familiars}
                resolvedById={resolvedById}
                cards={cards}
                familiarsFailed={familiarsFailed}
                cardsFailed={cardsFailed}
                countLabels={countLabels}
                focused={focused}
                backLabel={FILTER_BACK_LABEL[filter]}
                onUnfocus={() => setFocused(false)}
                onJumpToSession={onJumpToSession}
                onFocusCard={onFocusCard}
                onAfterLink={refreshLinkedWork}
              />
            }
          >
            <div className="gh-list-panel">
              {facets.length > 1 ? (
                <div className="gh-facet-bar" role="group" aria-label="Narrow to a section">
                  {facets.map((facet) => {
                    const on = pickedFacets.includes(facet.key);
                    return (
                      <button
                        key={facet.key}
                        type="button"
                        className={`gh-facet gh-tone--${facet.tone}${on ? " is-on" : ""} focus-ring`}
                        aria-pressed={on}
                        onClick={() => toggleFacet(facet.key)}
                      >
                        <span className="gh-facet-dot" aria-hidden />
                        {facet.label}
                        <span className="gh-facet-count">{facet.count}</span>
                      </button>
                    );
                  })}
                  {filtersDirty ? (
                    <button type="button" className="gh-facet-clear focus-ring" onClick={clearFilters}>
                      <Icon name="ph:x" width={9} aria-hidden />
                      Clear filters
                    </button>
                  ) : null}
                </div>
              ) : null}
              {shownCount === 0 ? (
                <div className="gh-stream-empty">
                  <EmptyState
                    icon="ph:funnel"
                    headline="Nothing in these sections"
                    subtitle="Clear the section filter to see the rest of the workstream."
                    actions={
                      <Button variant="secondary" leadingIcon="ph:x" onClick={clearFilters}>
                        Clear filters
                      </Button>
                    }
                  />
                </div>
              ) : (
                <GitHubStream
                  sections={sections}
                  selectedId={selectedItem?.id ?? null}
                  collapsed={collapsedSections}
                  onToggleSection={toggleSection}
                  peeked={peeked}
                  onTogglePeek={togglePeek}
                  onSelect={selectRow}
                  onOpen={openDetail}
                  // The row's hand-off. OpenChatAction opens the familiar
                  // picker (GitHubActionPopover reads /api/familiars), so the
                  // work always goes to a familiar the user chose from their
                  // own roster — the stream never names or defaults one.
                  renderHandOff={(item) => (
                    <OpenChatAction
                      item={item}
                      linkedCards={linkedMap.get(item.id) ?? []}
                      familiars={familiars}
                      cards={cards}
                      familiarsFailed={familiarsFailed}
                      cardsFailed={cardsFailed}
                      onJumpToSession={onJumpToSession}
                      onAfterLink={refreshLinkedWork}
                    />
                  )}
                  renderRowActions={(item) => {
                    const linked = linkedMap.get(item.id) ?? [];
                    return (
                      <>
                        <AddToBoardAction
                          item={item}
                          familiars={familiars}
                          cards={cards}
                          familiarsFailed={familiarsFailed}
                          cardsFailed={cardsFailed}
                          onAfterLink={refreshLinkedWork}
                        />
                        <SafeMergeAction item={item} linkedCards={linked} familiars={familiars} familiarsFailed={familiarsFailed} />
                        <IconButton
                          icon="ph:arrow-square-out"
                          size="xs"
                          title="Open on GitHub"
                          aria-label="Open on GitHub"
                          onClick={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            openExternalUrl(item.url);
                          }}
                        />
                      </>
                    );
                  }}
                />
              )}
            </div>
          </GhWorkspace>
        )}
      </div>

      {/* Keyboard hints moved to the ⌘/ Shortcuts sheet (§8 chrome diet); only
          the actionable low-rate warning remains in this footer. */}
      {activity?.rateLimit && activity.rateLimit.remaining < 10 && (
        <footer className="github-surface-footer shrink-0 px-5 py-1.5 text-[length:var(--text-2xs)] flex items-center justify-end">
          <span className="inline-flex items-center gap-1 text-[var(--color-warning)]">
            <Icon name="ph:warning-fill" width={12} aria-hidden />
            {activity.rateLimit.remaining} requests remaining
          </span>
        </footer>
      )}
    </section>
    </GitHubProfileProvider>
  );
}
