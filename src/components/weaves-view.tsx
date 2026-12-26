"use client";

// Weaves view: composes the weave rail and thread pane over the Phase 4 read
// routes. Fail-closed composition rules (spec §4):
// - blocked envelope -> full-surface blocked state, never an empty-healthy list
// - stale/fixture banners render above the surfaces; nothing hides them
// - the trace drawer shows predicate evidence + source cursor for any pill
//
// Layout is a list+detail pair that fills the route: the rail scopes and
// selects, the detail pane answers "what is wrong with this weave and what
// does it cost me". Below the split breakpoint exactly one pane is on screen.
import Link from "next/link";
import { buttonVariants } from "@opencoven/ui/components/ui/button";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { Popover, PopoverBody } from "@/components/ui/popover";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { pushHistoryUrl, replaceHistoryUrl } from "@/lib/history-url";
import { routePage } from "@/lib/navigation-history";
import { navigationHistory } from "@/lib/surface-history";
import { Icon } from "@/lib/icon";
import { ThreadPane, threadElementId } from "@/components/thread-pane";
import {
  BlockedSurface,
  SurfaceBanners,
  SurfaceSkeleton,
  ThreadsHeader,
  TraceDrawer,
} from "@/components/threads-chrome";
import { StatusPill, WeaveRail } from "@/components/weave-rail";
import { WeaveMapCanvas } from "@/components/weave-map";
import { WeaveRepair } from "@/components/weave-repair";
import { useAnnouncer } from "@/components/ui/live-region";
import { usePausablePoll } from "@/lib/use-pausable-poll";
import { useGlobalFamiliarScope } from "@/lib/use-global-familiar-scope";
import { useMediaQuery } from "@/lib/use-viewport";
import { proposalListModel } from "@/lib/proposal-flow";
import type {
  AuditEntryView,
  DegradedFamiliarView,
  ProposalView,
  ThreadView,
  WeaveDetail,
  WeaveSummary,
  WeaveListEntry,
} from "@/lib/threads-read";
import {
  ALL_WEAVES_SCOPE,
  auditStatesFromBatch,
  blockedMessage,
  degradedCause,
  groupDegradedByCause,
  inFamiliarScope,
  matchesScope,
  pillForCoherence,
  railModel,
  shouldRevalidate,
  sortWeavesWorstFirst,
  statusFilterUseful,
  msUntilStale,
  MIN_REVALIDATE_GAP_MS,
  withFreshness,
  parseWeavesQuery,
  weavesQuery,
  type WeavesSelection,
  surfaceStateFromPayload,
  traceForTension,
  traceForWeave,
  weaveVerdict,
  WEAVES_GLOSSARY,
  weaveTallies,
  scopeForTally,
  type StatusTrace,
  type SurfaceState,
  type WeaveScope,
} from "@/lib/weave-rail";

/**
 * One read. Resolves null when the read was superseded (its signal aborted),
 * so a late answer for a weave the operator already left can never land.
 */
async function fetchSurface<T>(url: string, signal?: AbortSignal): Promise<SurfaceState<T> | null> {
  try {
    const res = await fetch(url, { cache: "no-store", signal });
    const payload: unknown = await res.json();
    return signal?.aborted ? null : surfaceStateFromPayload<T>(payload);
  } catch {
    if (signal?.aborted) return null;
    return {
      kind: "blocked",
      why: "daemon-unreachable",
      message: blockedMessage("daemon-unreachable"),
      meta: null,
    };
  }
}

/**
 * What the detail pane shows. A degraded familiar is its own kind of
 * selection: it opens a Repair view and never a weave read, so nothing about
 * it can be mistaken for verified thread state (R12).
 */
type Selection = WeavesSelection;

/** Remembered per device: an operator who hides the list wants it hidden next time. */
const LIST_COLLAPSED_KEY = "cave:weaves:list-collapsed";

/** Whether the explicit choice names this weave. A deep link to a weave the
 *  rail can't show (outside the familiar selection) leaves `chosen` naming it
 *  while another weave is on screen. */
function choosesWeave(chosen: Selection | null, weaveId: string): boolean {
  return chosen?.kind === "weave" && chosen.id === weaveId;
}
/** How long a hover or focus prefetch may stand in for the read on open. */
const PREFETCH_TTL_MS = 10_000;

type ResolvedSelection =
  | { kind: "weave"; weave: WeaveSummary }
  | { kind: "ward"; entry: DegradedFamiliarView };

export function WeavesView() {
  const { announce } = useAnnouncer();
  const router = useRouter();
  // The rail as last read. `railState` below is the same read judged against
  // the clock, so it turns stale at staleAfter without waiting for a fetch.
  const [railRead, setRailRead] = useState<SurfaceState<WeaveListEntry[]>>({ kind: "loading" });
  const [now, setNow] = useState(() => Date.now());
  // Which familiars the page covers is the workspace's global selection, not
  // a control of its own. The rail, tallies and default selection all read
  // this filtered state, so no count describes a row the rail can't show.
  // Until the selection is read the page stays loading rather than guessing.
  const familiarScope = useGlobalFamiliarScope();
  const railState = useMemo((): SurfaceState<WeaveListEntry[]> => {
    const judged = withFreshness(railRead, new Date(now));
    if (familiarScope === null) return { kind: "loading" };
    if (judged.kind !== "ready") return judged;
    return { ...judged, data: judged.data.filter((entry) => inFamiliarScope(entry, familiarScope)) };
  }, [railRead, now, familiarScope]);
  // Background revalidation bookkeeping (refs: they gate reads, not renders).
  const lastReadAt = useRef(0);
  const inFlight = useRef(false);
  const [refreshing, setRefreshing] = useState(false);
  const [scope, setScope] = useState<WeaveScope>(ALL_WEAVES_SCOPE);
  const [chosen, setChosen] = useState<Selection | null>(null);
  // A Check again re-read keeps the last verified rail on screen while it runs.
  const [checking, setChecking] = useState(false);
  const [paneResult, setPaneResult] = useState<{
    weaveId: string;
    state: SurfaceState<WeaveDetail>;
  } | null>(null);
  // Retrying a blocked weave read re-runs the same request, so the effect needs
  // a reason to fire again beyond the (unchanged) selected id.
  const [paneAttempt, setPaneAttempt] = useState(0);
  const [openThreadId, setOpenThreadId] = useState<string | null>(null);
  const [trace, setTrace] = useState<StatusTrace | null>(null);
  const [mapAsList, setMapAsList] = useState(false);
  // One thread at a time is lit across the map, its List view and the
  // accordion, so the eye can follow an edge to its evidence (#6747).
  const [highlightThreadId, setHighlightThreadId] = useState<string | null>(null);
  // Set when the map opens a thread; consumed after the row has rendered open.
  const [revealThreadId, setRevealThreadId] = useState<string | null>(null);
  const [collapsed, setCollapsed] = useState(false);
  // Folding the rail is a split-view affordance. A phone shows one pane at a
  // time, so a rail folded on a desktop must not arrive there as a bare spine.
  const split = useMediaQuery("(min-width: 768px)");
  const [narrowPane, setNarrowPane] = useState<"list" | "detail">("list");
  const [proposalsState, setProposalsState] = useState<SurfaceState<ProposalView[]>>({
    kind: "loading",
  });

  const loadRail = useCallback(async () => {
    setRailRead({ kind: "loading" });
    lastReadAt.current = Date.now();
    const next = await fetchSurface<WeaveListEntry[]>("/api/weaves");
    if (next) setRailRead(next);
  }, []);

  // Check again: re-read the rail without blanking it, then say what changed
  // for the familiar the operator is repairing.
  const recheckWard = useCallback(
    async (familiarId: string) => {
      setChecking(true);
      lastReadAt.current = Date.now();
      const next = await fetchSurface<WeaveListEntry[]>("/api/weaves");
      if (next) setRailRead(next);
      setChecking(false);
      if (next?.kind !== "ready") {
        announce("Couldn't read weave state. Nothing is shown as verified.", "assertive");
        return;
      }
      const stillDegraded = next.data.some(
        (entry) => "kind" in entry && entry.familiarId === familiarId,
      );
      announce(
        stillDegraded
          ? `${familiarId}'s ward config still can't be read.`
          : `${familiarId}'s ward config reads again.`,
      );
    },
    [announce],
  );

  useEffect(() => {
    void loadRail();
    void fetchSurface<ProposalView[]>("/api/proposals").then((next) => {
      if (next) setProposalsState(next);
    });
  }, [loadRail]);

  // Lineage annotation set: proposal ids that still resolve to staged files.
  // A blocked proposals read yields an empty set — unresolved-by-default is
  // the honest treatment when nothing can be verified (R7 leans fail-closed).
  const knownProposalIds = useMemo(() => {
    if (proposalsState.kind !== "ready") return new Set<string>();
    return new Set(
      proposalsState.data
        .map((p) => p.payload?.id)
        .filter((id): id is string => typeof id === "string"),
    );
  }, [proposalsState]);

  // Threads with a staged write, the proposal each one is waiting on, and the
  // count for the header badge — all one pass over the queue. A blocked read
  // contributes nothing: no thread claims a decision is pending unless the
  // queue said so, and the badge is omitted rather than shown as zero.
  const { stagedByThread, pendingCount } = useMemo(() => {
    const map = new Map<string, string>();
    if (proposalsState.kind !== "ready") return { stagedByThread: map, pendingCount: null };
    const ok = proposalListModel(proposalsState.data).ok;
    for (const proposal of ok) {
      if (proposal.payload) map.set(proposal.payload.threadId, proposal.payload.id);
    }
    return { stagedByThread: map, pendingCount: ok.length };
  }, [proposalsState]);

  const rail = useMemo(
    () => (railState.kind === "ready" ? railModel(railState.data) : null),
    [railState],
  );

  // Deterministic default selection: the first row the rail actually shows.
  // Unreadable familiars sit at the top, grouped by cause, then weaves
  // worst-first under the current scope — so opening the surface lands on
  // what asks something of you rather than on an alphabetical first, and a
  // rail of nothing but blocked familiars still opens a way to repair them.
  const selection = useMemo((): ResolvedSelection | null => {
    if (!rail) return null;
    if (chosen?.kind === "weave") {
      const weave = rail.weaves.find((w) => w.id === chosen.id);
      if (weave) return { kind: "weave", weave };
    }
    if (chosen?.kind === "ward") {
      const entry = rail.degraded.find((d) => d.familiarId === chosen.familiarId);
      if (entry) return { kind: "ward", entry };
      // Repaired: the familiar's weave replaces its Repair view.
      const weave = rail.weaves.find((w) => w.familiarId === chosen.familiarId);
      if (weave) return { kind: "weave", weave };
    }
    const firstWard = groupDegradedByCause(rail.degraded.filter((d) => matchesScope(d, scope)))[0]
      ?.entries[0];
    if (firstWard) return { kind: "ward", entry: firstWard };
    const weave = sortWeavesWorstFirst(rail.weaves).find((w) => matchesScope(w, scope));
    return weave ? { kind: "weave", weave } : null;
  }, [rail, chosen, scope]);

  // Weave detail reads started on hover or focus of a rail row (#6750).
  const prefetched = useRef(new Map<string, { at: number; payload: Promise<unknown> }>());
  const prefetchWeave = useCallback((id: string) => {
    const known = prefetched.current.get(id);
    if (known && Date.now() - known.at < PREFETCH_TTL_MS) return;
    prefetched.current.set(id, {
      at: Date.now(),
      payload: fetch(`/api/weaves/${encodeURIComponent(id)}`, { cache: "no-store" })
        .then((res) => res.json() as Promise<unknown>)
        .catch(() => null),
    });
  }, []);

  const selected = selection?.kind === "weave" ? selection.weave : null;
  const selectedWard = selection?.kind === "ward" ? selection.entry : null;
  const selectedWeaveId = selected?.id ?? null;
  const paneState = paneResult && paneResult.weaveId === selectedWeaveId ? paneResult.state : null;

  useEffect(() => {
    if (!selectedWeaveId) {
      setPaneResult(null);
      return;
    }
    // Abort, not just ignore: leaving a weave cancels its read on the wire.
    const controller = new AbortController();
    setPaneResult(null);
    // A read started when the row was hovered or focused (#6750) is used
    // once, and only while young; its envelope is judged like any other.
    const warm = prefetched.current.get(selectedWeaveId);
    prefetched.current.delete(selectedWeaveId);
    const read =
      warm && Date.now() - warm.at < PREFETCH_TTL_MS
        ? warm.payload.then((payload) =>
            payload === null
              ? fetchSurface<WeaveDetail>(`/api/weaves/${encodeURIComponent(selectedWeaveId)}`, controller.signal)
              : controller.signal.aborted
                ? null
                : surfaceStateFromPayload<WeaveDetail>(payload),
          )
        : fetchSurface<WeaveDetail>(`/api/weaves/${encodeURIComponent(selectedWeaveId)}`, controller.signal);
    void read.then((state) => {
      if (state && !controller.signal.aborted) setPaneResult({ weaveId: selectedWeaveId, state });
    });
    return () => controller.abort();
  }, [selectedWeaveId, paneAttempt]);

  // ward.audit rows for the open weave, read once per weave and keyed by thread.
  // Both consumers share this: the map's List view (which threads carry audited
  // touches) and the opened thread's lineage. Fetching per thread in each place
  // meant opening a six-thread weave cost six requests and then a seventh
  // duplicate the moment you expanded a row.
  //
  // Per-thread SurfaceState, not flattened rows: a thread whose audit read is
  // blocked has to say so in its own lineage rather than borrow a neighbour's
  // verified-empty. A blocked read still contributes no map edge — it claims
  // less evidence, never invents any.
  const [weaveAudit, setWeaveAudit] = useState<Map<string, SurfaceState<AuditEntryView[]>>>(
    new Map(),
  );
  useEffect(() => {
    if (paneState?.kind !== "ready") {
      setWeaveAudit(new Map());
      return;
    }
    // One request for the whole weave (#6750); each thread is still judged
    // on its own envelope, and a failed read blocks every lineage by name.
    const controller = new AbortController();
    const ids = paneState.data.threads.map((thread) => thread.id);
    const weaveId = paneState.data.id;
    fetch(`/api/weaves/${encodeURIComponent(weaveId)}/audit`, { cache: "no-store", signal: controller.signal })
      .then((res) => res.json() as Promise<unknown>)
      .then((payload) => {
        if (!controller.signal.aborted) setWeaveAudit(auditStatesFromBatch(payload, ids));
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        const unreachable: SurfaceState<AuditEntryView[]> = {
          kind: "blocked",
          why: "daemon-unreachable",
          message: blockedMessage("daemon-unreachable"),
          meta: null,
        };
        setWeaveAudit(new Map(ids.map((id) => [id, unreachable])));
      });
    return () => controller.abort();
  }, [paneState]);

  // Background revalidation (#6745). The rail, the proposal queue and the open
  // weave are read again together, so the badge, the rail and the detail never
  // disagree about which observation they show. The last verified state stays
  // on screen meanwhile — judged against the clock, so it wears the stale
  // banner once it is past staleAfter — and a failed read replaces it with the
  // blocked surface rather than leaving old state looking current.
  const unmounted = useRef(new AbortController());
  useEffect(() => {
    const controller = new AbortController();
    unmounted.current = controller;
    return () => controller.abort();
  }, []);
  const revalidate = useCallback(
    async (manual: boolean) => {
      if (inFlight.current) return;
      inFlight.current = true;
      if (manual) setRefreshing(true);
      lastReadAt.current = Date.now();
      const signal = unmounted.current.signal;
      const weaveId = selectedWeaveId;
      const [nextRail, nextProposals, nextPane] = await Promise.all([
        fetchSurface<WeaveListEntry[]>("/api/weaves", signal),
        fetchSurface<ProposalView[]>("/api/proposals", signal),
        weaveId
          ? fetchSurface<WeaveDetail>(`/api/weaves/${encodeURIComponent(weaveId)}`, signal)
          : Promise.resolve(null),
      ]);
      inFlight.current = false;
      if (signal.aborted) return;
      if (nextRail) setRailRead(nextRail);
      if (nextProposals) setProposalsState(nextProposals);
      if (weaveId && nextPane) {
        setPaneResult((current) =>
          current === null || current.weaveId === weaveId ? { weaveId, state: nextPane } : current,
        );
      }
      setRefreshing(false);
      setNow(Date.now());
      if (manual) {
        announce(
          nextRail?.kind === "ready"
            ? "Weaves refreshed."
            : "Couldn't read weave state. Nothing is shown as verified.",
          nextRail?.kind === "ready" ? "polite" : "assertive",
        );
      }
    },
    [announce, selectedWeaveId],
  );

  // The clock: a slow tick for relative times, an exact wake at staleAfter so
  // the stale banner is on time, and a wake when the page is seen again. The
  // shared poll pauses while the tab is hidden and ticks at once on return.
  usePausablePoll(() => setNow(Date.now()), 15_000);
  useEffect(() => {
    // Wake at staleAfter for the banner; once stale, wake again when the
    // minimum gap between reads allows the background read to go out.
    const untilStale = msUntilStale(railRead, new Date(now));
    if (untilStale === null) return;
    const wait = untilStale > 0 ? untilStale : lastReadAt.current + MIN_REVALIDATE_GAP_MS - now;
    if (wait <= 0) return;
    const timer = window.setTimeout(() => setNow(Date.now()), wait + 50);
    return () => window.clearTimeout(timer);
  }, [railRead, now]);
  useEffect(() => {
    if (
      shouldRevalidate({
        state: railRead,
        now: new Date(now),
        lastAttemptAt: lastReadAt.current,
        visible: document.visibilityState === "visible",
        inFlight: inFlight.current || checking,
      })
    ) {
      void revalidate(false);
    }
  }, [now, railRead, checking, revalidate]);

  // The map only asks "which threads have audited touches"; flatten for it.
  const auditRows = useMemo(
    () => [...weaveAudit.values()].flatMap((state) => (state.kind === "ready" ? state.data : [])),
    [weaveAudit],
  );

  // Rebuilt only when the queue changes — a fresh Set every render would give
  // ThreadPane a new prop identity on each parent render.
  const stagedThreadIds = useMemo(() => new Set(stagedByThread.keys()), [stagedByThread]);


  const onTraceWeave = useCallback(
    (weave: WeaveSummary) => {
      if (railState.kind === "ready") setTrace(traceForWeave(weave, railState.meta));
    },
    [railState],
  );

  const onTraceThread = useCallback(
    (thread: ThreadView) => {
      if (paneState?.kind === "ready") setTrace(traceForTension(thread.tension, paneState.meta));
    },
    [paneState],
  );

  // URL state (#6746). Read once on mount and on Back/Forward; written as the
  // operator chooses. A new weave, ward or thread is a new history entry, so
  // Back retraces selections; scope and view changes replace the entry, so
  // typing a search doesn't bury the previous page under keystrokes.
  const applyUrl = useCallback(() => {
    const parsed = parseWeavesQuery(window.location.search);
    setChosen(parsed.selection);
    setOpenThreadId(parsed.thread);
    setScope(parsed.scope);
    setMapAsList(parsed.view === "list");
    setNarrowPane(parsed.selection ? "detail" : "list");
    setTrace(null);
    return parsed;
  }, []);
  // State, not a ref: writing must wait until the parsed URL has committed, or
  // the first write would replace the link with the initial empty state.
  const [urlReady, setUrlReady] = useState(false);
  const written = useRef<{ selection: string; thread: string | null } | null>(null);
  useEffect(() => {
    const parsed = applyUrl();
    written.current = { selection: JSON.stringify(parsed.selection), thread: parsed.thread };
    try {
      setCollapsed(window.localStorage.getItem(LIST_COLLAPSED_KEY) === "1");
    } catch {
      // Storage unavailable: start expanded.
    }
    setUrlReady(true);
    const onPop = () => {
      const next = applyUrl();
      written.current = { selection: JSON.stringify(next.selection), thread: next.thread };
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [applyUrl]);

  // The query this page writes, shared with Proposals so its way back lands on
  // the same weave and thread. Only an explicit choice is written: the default
  // selection is derived, so a bare /weaves keeps following the worst row.
  const urlState = useMemo(
    () => ({
      selection: chosen,
      thread: chosen?.kind === "weave" ? openThreadId : null,
      scope,
      view: mapAsList ? ("list" as const) : ("map" as const),
    }),
    [chosen, openThreadId, scope, mapAsList],
  );
  const query = weavesQuery(urlState);
  const proposalsHref = query ? `/proposals?from=${encodeURIComponent(query)}` : "/proposals";
  useEffect(() => {
    if (!urlReady) return;
    if (query === window.location.search || (query === "" && window.location.search === "")) return;
    const url = `${window.location.pathname}${query}${window.location.hash}`;
    const key = { selection: JSON.stringify(urlState.selection), thread: urlState.thread };
    const moved =
      written.current !== null &&
      (written.current.selection !== key.selection || written.current.thread !== key.thread);
    written.current = key;
    if (moved) {
      pushHistoryUrl(url);
      navigationHistory().visit(routePage(window.location.pathname), `${key.selection} ${key.thread}`, { pushed: true });
    } else replaceHistoryUrl(url);
  }, [query, urlState, urlReady]);

  const openProposal = useCallback(
    (threadId: string) => {
      const proposalId = stagedByThread.get(threadId);
      if (!proposalId) return;
      const from = query ? `&from=${encodeURIComponent(query)}` : "";
      router.push(`/proposals?proposal=${encodeURIComponent(proposalId)}${from}`);
    },
    [stagedByThread, query, router],
  );

  // The map points at a thread; the accordion below holds its evidence. Open
  // it there, bring it into view and move focus to it, so keyboard users land
  // where the evidence is rather than back at the top of the pane.
  const openThreadFromMap = useCallback(
    (threadId: string) => {
      if (selected && !choosesWeave(chosen, selected.id)) setChosen({ kind: "weave", id: selected.id });
      setOpenThreadId(threadId);
      setRevealThreadId(threadId);
    },
    [chosen, selected],
  );
  useEffect(() => {
    if (!revealThreadId) return;
    const row = document.getElementById(threadElementId(revealThreadId));
    if (!row) return;
    const smooth = !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    row.scrollIntoView({ block: "start", behavior: smooth ? "smooth" : "auto" });
    row.querySelector<HTMLButtonElement>("button[aria-expanded]")?.focus({ preventScroll: true });
    setRevealThreadId(null);
  }, [revealThreadId, openThreadId]);

  // The rail's own title row collapses it, and its spine brings it back
  // (Chat's inner rail pattern). Remembered per device.
  const toggleList = useCallback(() => {
    setCollapsed((value) => {
      try {
        window.localStorage.setItem(LIST_COLLAPSED_KEY, value ? "0" : "1");
      } catch {
        // Storage unavailable: the toggle still works for this visit.
      }
      return !value;
    });
  }, []);

  const header = (
    <ThreadsHeader
      surface="weaves"
      proposalsHref={proposalsHref}
      pendingCount={pendingCount}
      actions={
        railState.kind === "ready" ? (
          <span className="wv-head__refresh">
            <Button
              variant="ghost"
              size="sm"
              leadingIcon="ph:arrows-clockwise"
              disabled={refreshing}
              onClick={() => void revalidate(true)}
            >
              {refreshing ? "Refreshing…" : "Refresh"}
            </Button>
          </span>
        ) : undefined
      }
    />
  );

  if (railState.kind === "loading") {
    return (
      <div className="wv-page">
        {header}
        <SurfaceSkeleton split label="Reading weave state…" />
      </div>
    );
  }

  if (railState.kind === "blocked") {
    return (
      <div className="wv-page">
        {header}
        <BlockedSurface
          state={railState}
          title="Blocked — cannot verify"
          rule="Nothing is shown as healthy while the source is unverifiable. No weave state is cached or guessed."
          onRetry={() => void loadRail()}
        >
          <a className={buttonVariants({ variant: "outline", density: "compact", className: "focus-ring" })} href="/settings?tab=daemon">
            Open daemon settings
          </a>
        </BlockedSurface>
      </div>
    );
  }

  const entries = railState.data;
  const tallies = weaveTallies(entries, pendingCount ?? 0);
  const verdict = paneState?.kind === "ready" ? weaveVerdict(paneState.data) : null;
  // A tally shows its rows: scope the list, reopen it if it was hidden, and on
  // a phone switch to the list pane where those rows are.
  const applyTally = (target: WeaveScope) => {
    setScope(target);
    setChosen(null);
    setNarrowPane("list");
    if (collapsed) {
      setCollapsed(false);
      try {
        window.localStorage.setItem(LIST_COLLAPSED_KEY, "0");
      } catch {
        // Storage unavailable: the list still opens for this visit.
      }
    }
    const count = entries.filter((entry) => matchesScope(entry, target)).length;
    announce(`${count} familiar${count === 1 ? "" : "s"} shown.`, "polite");
  };
  const wardPeers = selectedWard
    ? (rail?.degraded ?? [])
        .filter(
          (entry) =>
            entry.familiarId !== selectedWard.familiarId &&
            degradedCause(entry).key === degradedCause(selectedWard).key,
        )
        .map((entry) => entry.familiarId)
        .sort()
    : [];

  // Chat's layout (#6743 follow-up): the rail is a full-height column at the
  // page's edge, and the header, strip and detail sit beside it. On a phone
  // the same elements stack and `data-pane` shows the list or the detail.
  return (
    <div
      className="wv-page wv-page--rail"
      data-pane={narrowPane}
      data-collapsed={collapsed && split ? "true" : "false"}
    >
      <WeaveRail
        weaves={rail?.weaves ?? []}
        degraded={rail?.degraded ?? []}
        familiarIds={familiarScope ?? []}
        collapsed={collapsed && split}
        onToggle={toggleList}
        scope={scope}
        onScope={(next) => {
          setScope(next);
          setChosen(null);
        }}
        // A tally can apply a status the filter would otherwise hide for
        // having one bucket; keep the filter so that scope can be cleared.
        showStatusFilter={statusFilterUseful(entries) || scope.status !== null}
        selectedWeaveId={selectedWeaveId}
        selectedWard={selectedWard?.familiarId ?? null}
        meta={railState.meta}
        now={now}
        onPrefetch={prefetchWeave}
        onSelect={(id) => {
          setOpenThreadId(null);
          setTrace(null);
          setChosen({ kind: "weave", id });
          setNarrowPane("detail");
        }}
        onSelectWard={(familiarId) => {
          setOpenThreadId(null);
          setTrace(null);
          setChosen({ kind: "ward", familiarId });
          setNarrowPane("detail");
        }}
      />
      <div className="wv-main">
      {header}
      <div className="wv-strip">
        <p className="wv-strip__lede">
          Who may change each familiar&apos;s protected memory, and whether that still holds.
          Anything Cave can&apos;t verify shows as blocked, never healthy.{" "}
          <GlossaryButton />
        </p>
        {/* Each count is the way to its rows (#6748): pressing one scopes the
            list to exactly what it counted, and "awaiting you" opens the queue. */}
        <ul className="wv-tallies" aria-label="Integrity overview">
          {tallies.map((tally) => {
            const target = scopeForTally(tally.key);
            const body = (
              <>
                <span className="wv-tally__value">{tally.value}</span>
                <span className="wv-tally__label">{tally.label}</span>
              </>
            );
            return (
              <li key={tally.key}>
                {target === null ? (
                  <Link href={proposalsHref} className={`wv-tally wv-tally--${tally.key} focus-ring`}>
                    {body}
                  </Link>
                ) : (
                  <button
                    type="button"
                    className={`wv-tally wv-tally--${tally.key} focus-ring`}
                    aria-pressed={tally.key === "clear" ? undefined : scope.status === target.status}
                    onClick={() => applyTally(target)}
                  >
                    {body}
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      </div>
      <SurfaceBanners banners={railState.banners} />

        <section
          aria-label="Weave detail"
          aria-busy={selected !== null && (paneState === null || paneState.kind === "loading")}
          className="wv-pane-detail"
        >
          {selectedWard !== null ? (
            <WeaveRepair
              key={selectedWard.familiarId}
              entry={selectedWard}
              peers={wardPeers}
              meta={railState.meta}
              checking={checking}
              showBack={narrowPane === "detail"}
              onBack={() => setNarrowPane("list")}
              onCheckAgain={() => void recheckWard(selectedWard.familiarId)}
            />
          ) : selected === null ? (
            <div className="wv-center">
              <p className="wv-quiet">
                Select a weave to open its threads — each thread binds one protected surface to one
                writer.
              </p>
            </div>
          ) : paneState === null || paneState.kind === "loading" ? (
            // Steadier than a blank pane (#6750), without borrowing: the
            // heading and pill are the new weave's own rail summary, already
            // verified and already on screen in its row. The previous weave's
            // threads are never kept under a new name — they could be read as
            // this weave's — so the body stays the fail-closed skeleton.
            <>
              <div className="wv-detail-head">
                {narrowPane === "detail" ? (
                  <IconButton
                    icon="ph:arrow-left"
                    size="md"
                    className="wv-only-narrow"
                    onClick={() => setNarrowPane("list")}
                    aria-label="Back to weaves"
                  />
                ) : null}
                <div className="wv-detail-head__main">
                  <h2 className="wv-detail-title">{selected.familiarId}</h2>
                  <p className="wv-detail-summary">Opening this weave&apos;s threads…</p>
                </div>
                <StatusPill pill={pillForCoherence(selected.coherence)} />
              </div>
              <SurfaceSkeleton split={false} label="Opening weave…" />
            </>
          ) : paneState.kind === "blocked" ? (
            <>
              <div className="wv-detail-head">
                {narrowPane === "detail" ? (
                  <Button variant="ghost" size="sm" leadingIcon="ph:arrow-left" className="wv-only-narrow" onClick={() => setNarrowPane("list")}>
                    Back
                  </Button>
                ) : null}
                <div className="wv-detail-head__main">
                  <h2 className="wv-detail-title">{selected.familiarId}</h2>
                </div>
              </div>
              <BlockedSurface
                state={paneState}
                title="No threads can be listed"
                rule="An empty list here would read as “no threads to worry about”. There may be six. Cave will not say either way until this weave can be read."
                onRetry={() => setPaneAttempt((attempt) => attempt + 1)}
              />
            </>
          ) : (
            <>
              <div className="wv-detail-head">
                {narrowPane === "detail" ? (
                  <IconButton
                    icon="ph:arrow-left"
                    size="md"
                    className="wv-only-narrow"
                    onClick={() => setNarrowPane("list")}
                    aria-label="Back to weaves"
                  />
                ) : null}
                <div className="wv-detail-head__main">
                  {/* The weave hash is evidence, not a title: it lives in the
                      trace and on hover in the rail (#6749). */}
                  <h2 className="wv-detail-title">{paneState.data.familiarId}</h2>
                  <p className="wv-detail-summary">{verdict?.consequence}</p>
                  {verdict?.next ? (
                    <p className="wv-detail-next">
                      <span className="wv-detail-next__label">Next step</span> {verdict.next}
                    </p>
                  ) : null}
                </div>
                <StatusPill pill={pillForCoherence(paneState.data.coherence)} explain />
                <Button variant="ghost" size="sm" leadingIcon="ph:path" onClick={() => onTraceWeave(paneState.data)}>
                  Trace to source
                </Button>
              </div>

              <div className="wv-detail-body">
                {trace ? <TraceDrawer trace={trace} onClose={() => setTrace(null)} /> : null}

                <WeaveMapCanvas
                  threads={paneState.data.threads}
                  audit={auditRows}
                  proposals={proposalsState.kind === "ready" ? proposalsState.data : []}
                  asList={mapAsList}
                  onPresentation={setMapAsList}
                  highlightThreadId={highlightThreadId}
                  onHighlightThread={setHighlightThreadId}
                  onOpenThread={openThreadFromMap}
                  blockedReason={
                    paneState.data.threads.length === 0 ? "no thread could be enumerated" : null
                  }
                />

                {paneState.data.patternDescriptor ? (
                  <aside aria-label="Pattern descriptor (derived)" className="wv-derived">
                    <span className="wv-derived__tag">Derived</span>
                    <p>
                      Pattern “{paneState.data.patternDescriptor.name}” names{" "}
                      {paneState.data.patternDescriptor.protectedSurfaces.join(", ") ||
                        "no surfaces"}{" "}
                      — a name for reading, never what decided. Every verdict above comes from
                      the weave&apos;s own checks.
                    </p>
                  </aside>
                ) : null}

                {paneState.data.threads.length === 0 ? (
                  <div role="status" className="wv-inset-block">
                    <span className="wv-inset-block__title">
                      <Icon name="ph:shield-slash" aria-hidden />
                      No threads can be listed
                    </span>
                    <p className="wv-why-empty">
                      This weave reported no thread bindings. An empty list would read as “no
                      threads to worry about” — Cave says nothing either way until a binding is
                      verified.
                    </p>
                  </div>
                ) : (
                  <ThreadPane
                    weave={paneState.data}
                    openThreadId={openThreadId}
                    stagedThreadIds={stagedThreadIds}
                    knownProposalIds={knownProposalIds}
                    auditByThread={weaveAudit}
                    onToggleThread={(id) => {
                      // Opening a thread on the weave on screen makes it the
                      // explicit choice, so the URL names the weave the thread
                      // belongs to: also when a deep-linked weave isn't shown.
                      if (selected && !choosesWeave(chosen, selected.id)) setChosen({ kind: "weave", id: selected.id });
                      setOpenThreadId(id === openThreadId ? null : id);
                    }}
                    onTraceThread={onTraceThread}
                    onOpenProposal={openProposal}
                    highlightThreadId={highlightThreadId}
                    onHighlightThread={setHighlightThreadId}
                  />
                )}
              </div>
            </>
          )}
        </section>
      </div>
    </div>
  );
}

/**
 * "How to read this page" (#6749): the surface's terms in plain words, one
 * press away for keyboard, touch and pointer alike.
 */
function GlossaryButton() {
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLButtonElement>(null);
  return (
    <>
      <button
        ref={anchor}
        type="button"
        className="wv-glossary-btn focus-ring"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        <Icon name="ph:question" aria-hidden />
        How to read this page
      </button>
      <Popover open={open} onOpenChange={setOpen} anchorRef={anchor} placement="bottom-start" minWidth={320} ariaLabel="How to read this page">
        <PopoverBody className="wv-explain">
          <p className="wv-explain__title">How to read this page</p>
          <dl className="wv-glossary">
            {WEAVES_GLOSSARY.map((entry) => (
              <div key={entry.term} className="wv-glossary__row">
                <dt>{entry.term}</dt>
                <dd>{entry.meaning}</dd>
              </div>
            ))}
          </dl>
        </PopoverBody>
      </Popover>
    </>
  );
}
