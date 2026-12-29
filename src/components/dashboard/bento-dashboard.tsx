"use client";

import { DisclosureButton, DisclosureSection } from "@/components/ui/disclosure";
import "@/styles/bento-dashboard.css";

import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { buildDashboardModel, type DashboardModel } from "@/lib/dashboard-model";
import type { Card } from "@/lib/cave-board-types";
import type { Familiar, SessionRow } from "@/lib/types";
import type { GitHubItem } from "@/lib/github-tasks";
import {
  activityCollectionsComplete,
  activityRetryAfterSeconds,
  type ActivityCollections,
} from "@/lib/github-activity";
import type { InboxItem } from "@/lib/cave-inbox";
import { covenStreak } from "@/lib/familiar-renown";
import { relativeTime } from "@/lib/relative-time";
import { usePausablePoll } from "@/lib/use-pausable-poll";
import { useMinuteTick } from "@/lib/use-minute-tick";
import { useUserProfile, userAvatarUrl, userDisplayName } from "@/lib/user-profile";
import { useFamiliarContracts } from "@/lib/use-familiar-contracts";
import {
  buildFamiliarCardStats,
  type FamiliarFileMemoryStat,
  type MemoryAvailability,
} from "@/components/familiars-view-stats";
import { Button } from "@/components/ui/button";
import { AuthedImage } from "@/components/ui/authed-image";
import { useHeatTip } from "@/components/ui/heat-tip";
import { TrendChart, type TrendSeries } from "@/components/ui/charts/trend-chart";
import { CiCheckList, CiChecksBar } from "@/components/dashboard/ci-checks-bar";
import { usePrefersReducedMotion } from "@/lib/use-prefers-reduced-motion";
import { formatHeatTip } from "@/lib/heat-tip";
import { openExternalUrl } from "@/lib/open-external";
import {
  MATRIX_COLUMNS,
  activityFeed,
  boardBuckets,
  carouselDay,
  carouselSlides,
  carouselSummary,
  carouselTotal,
  ciCheckCounts,
  ciSummary,
  feedTime,
  githubByRepo,
  heatmapCells,
  longestStreak,
  matrixRows,
  sessionCount,
  sessionTotals,
  streakPips,
  topCollaborators,
  type BoardEntry,
} from "@/lib/bento-dashboard";
import { familiarAvatarSrc } from "@/lib/familiar-orders";

// ─── Client-fetched data (same source APIs as the rest of the cave) ───────────

type AttentionLoadStatus = "loading" | "ready" | "error";

type BentoData = {
  cards: Card[];
  familiars: Familiar[];
  github: GitHubItem[];
  githubComplete: boolean | null;
  inbox: InboxItem[];
  sessions: SessionRow[];
  memory: FamiliarFileMemoryStat[];
  memoryAvailability: MemoryAvailability;
  projects: number | null;
};

type GitHubActivityPayload = {
  ok: boolean;
  items?: GitHubItem[];
  collections?: ActivityCollections;
  retryAfterSeconds?: number | null;
};

const EMPTY: BentoData = {
  cards: [],
  familiars: [],
  github: [],
  githubComplete: null,
  inbox: [],
  sessions: [],
  memory: [],
  memoryAvailability: "unavailable",
  projects: null,
};

async function getJson<T>(url: string, signal: AbortSignal): Promise<T | null> {
  try {
    const res = await fetch(url, { cache: "no-store", signal });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

function retryAfterHeaderSeconds(value: string | null): number {
  if (!value) return 0;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.ceil(seconds);
  const date = Date.parse(value);
  return Number.isNaN(date) ? 0 : Math.max(0, Math.ceil((date - Date.now()) / 1000));
}

async function getGitHubActivity(signal: AbortSignal): Promise<{
  data: GitHubActivityPayload | null;
  retryAfterSeconds: number;
}> {
  try {
    const response = await fetch("/api/github/activity", { cache: "no-store", signal });
    const data = await response.json().catch(() => null) as GitHubActivityPayload | null;
    return {
      data: response.ok ? data : null,
      retryAfterSeconds: Math.max(
        typeof data?.retryAfterSeconds === "number" ? data.retryAfterSeconds : 0,
        retryAfterHeaderSeconds(response.headers.get("retry-after")),
      ),
    };
  } catch {
    return { data: null, retryAfterSeconds: 0 };
  }
}

// ─── Root ─────────────────────────────────────────────────────────────────────

export function BentoDashboard({ model: initialModel }: { model?: DashboardModel }) {
  const [emptyModel] = useState(() => buildDashboardModel([], new Date()));
  const [attentionStatus, setAttentionStatus] = useState<{
    cards: AttentionLoadStatus;
    inbox: AttentionLoadStatus;
  }>({ cards: "loading", inbox: initialModel ? "ready" : "loading" });
  useMinuteTick(); // keeps feed times and the footer freshness stamp honest
  const profile = useUserProfile();
  const [data, setData] = useState<BentoData>(EMPTY);
  const [ready, setReady] = useState<ReadonlySet<keyof BentoData>>(new Set());
  const [failedMetrics, setFailedMetrics] = useState<ReadonlySet<string>>(new Set());
  const loadControllerRef = useRef<AbortController | null>(null);
  const statsRef = useRef<HTMLDivElement | null>(null);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);

  // Keep setState off an unmounted tree: polled loads may resolve after unmount.
  const aliveRef = useRef(true);
  const githubRetryUntilRef = useRef(0);
  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
      loadControllerRef.current?.abort();
      loadControllerRef.current = null;
    };
  }, []);

  const load = useCallback(() => {
    if (loadControllerRef.current) return;
    const controller = new AbortController();
    loadControllerRef.current = controller;
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(15_000)]);
    const requests: Promise<unknown>[] = [];
    const put = <K extends keyof BentoData>(key: K, value: BentoData[K]) => {
      if (!aliveRef.current || controller.signal.aborted) return;
      setData((d) => ({ ...d, [key]: value }));
      setReady((r) => new Set(r).add(key));
      setLastUpdated(new Date());
    };
    const attentionResult = <K extends "cards" | "inbox">(key: K, value: BentoData[K] | null) => {
      if (!aliveRef.current || controller.signal.aborted) return;
      // Failed refreshes retain the last successful snapshot, including server seeds.
      if (value !== null) put(key, value);
      setAttentionStatus((previous) => ({ ...previous, [key]: value === null ? "error" : "ready" }));
    };
    const metricResult = <K extends "sessions" | "familiars" | "projects">(key: K, value: BentoData[K] | null) => {
      if (!aliveRef.current || controller.signal.aborted) return;
      if (value !== null) put(key, value);
      setFailedMetrics((previous) => {
        const next = new Set(previous);
        if (value === null) next.add(key);
        else next.delete(key);
        return next;
      });
    };
    requests.push(getJson<{ ok?: boolean; cards?: Card[] }>("/api/board", signal).then((r) =>
      attentionResult("cards", r?.ok !== false && Array.isArray(r?.cards) ? r.cards : null),
    ));
    requests.push(getJson<{ ok?: boolean; familiars?: Familiar[] }>("/api/familiars", signal).then((r) =>
      metricResult("familiars", r?.ok !== false && Array.isArray(r?.familiars) ? r.familiars : null),
    ));
    requests.push(getJson<{ ok?: boolean; items?: InboxItem[] }>("/api/inbox", signal).then((r) =>
      attentionResult("inbox", r?.ok !== false && Array.isArray(r?.items) ? r.items : null),
    ));
    requests.push(getJson<{ ok?: boolean; sessions?: SessionRow[] }>("/api/sessions/list", signal).then((r) =>
      metricResult("sessions", r?.ok !== false && Array.isArray(r?.sessions) ? r.sessions : null),
    ));
    // The dedicated memory application owns the vault; this is the remaining
    // MEMORY.md file count, and an unavailable scan must stay distinguishable.
    // `view=stats` is owner, path and modified time per file: what the cards
    // read, without every excerpt (#6774).
    requests.push(getJson<{ ok?: boolean; entries?: FamiliarFileMemoryStat[] }>("/api/memory?view=stats", signal).then((r) => {
      if (r?.ok && Array.isArray(r.entries)) {
        put("memory", r.entries);
        put("memoryAvailability", "ready");
      } else {
        put("memoryAvailability", "unavailable");
      }
    }));
    requests.push(getJson<{ ok?: boolean; projects?: unknown[] }>("/api/projects", signal).then((r) =>
      metricResult("projects", r?.ok !== false && Array.isArray(r?.projects) ? r.projects.length : null),
    ));
    if (Date.now() >= githubRetryUntilRef.current) requests.push(getGitHubActivity(signal).then(({ data: act, retryAfterSeconds }) => {
      if (!aliveRef.current || controller.signal.aborted) return;
      const activityItems = act?.ok && Array.isArray(act.items) ? act.items : null;
      const requestFailed = activityItems === null;
      const complete = !requestFailed
        && act?.collections !== undefined
        && activityCollectionsComplete(act.collections);
      const collectionRetryAfterSeconds = act?.ok && act.collections
        ? activityRetryAfterSeconds(act.collections)
        : 0;
      const retryAfterMs = Math.max(retryAfterSeconds, collectionRetryAfterSeconds) * 1000;
      githubRetryUntilRef.current = retryAfterMs > 0 ? Date.now() + retryAfterMs : 0;
      const failedKinds = new Set<GitHubItem["kind"]>();
      if (act?.collections?.authored.status === "failed") failedKinds.add("pr");
      if (act?.collections?.reviewRequests.status === "failed") failedKinds.add("review_request");
      if (act?.collections?.assignedIssues.status === "failed") failedKinds.add("issue");
      const map = new Map<string, GitHubItem>();
      for (const it of activityItems ?? []) map.set(it.url || it.id, it);
      setData((d) => {
        if (requestFailed || failedKinds.size > 0) {
          for (const item of d.github) {
            if (
              (requestFailed || failedKinds.has(item.kind))
              && !map.has(item.url || item.id)
            ) {
              map.set(item.url || item.id, item);
            }
          }
        }
        return { ...d, github: [...map.values()], githubComplete: complete };
      });
      setReady((r) => new Set(r).add("github").add("githubComplete"));
      if (!requestFailed) setLastUpdated(new Date());
    }));
    return Promise.allSettled(requests).then(() => {
      if (loadControllerRef.current === controller) loadControllerRef.current = null;
    });
  }, []);

  useEffect(() => {
    load();
  }, [load]);
  usePausablePoll(load, 30_000, { serialize: true });

  // Server-rendered model is the first-paint seed; each poll rebuilds it from
  // the fresh inbox so needs-attention stays live.
  const inboxReady = ready.has("inbox");
  const model = useMemo(
    () => (inboxReady ? buildDashboardModel(data.inbox, new Date()) : (initialModel ?? emptyModel)),
    [inboxReady, data.inbox, initialModel, emptyModel],
  );
  const attentionComplete = attentionStatus.cards === "ready" && attentionStatus.inbox === "ready";
  const attentionFailed = attentionStatus.cards === "error" || attentionStatus.inbox === "error";
  const cardsComplete = attentionStatus.cards === "ready";
  const nowMs = model.date.getTime();

  // ── UI state (from the design's DCLogic) ──
  const [slide, setSlide] = useState(0);
  const [paused, setPaused] = useState(false);
  const [carouselFocused, setCarouselFocused] = useState(false);
  const reducedMotion = usePrefersReducedMotion();
  const heatPanelId = useId();
  const familiarPanelId = useId();
  const [heatOpen, setHeatOpen] = useState(true);
  const [famOpen, setFamOpen] = useState(true);
  const [selFam, setSelFam] = useState<string | null>(null);

  // ── Derivations (pure helpers) ──
  const totals = useMemo(() => sessionTotals(data.sessions, nowMs), [data.sessions, nowMs]);
  const streak = useMemo(() => covenStreak(data.sessions, nowMs), [data.sessions, nowMs]);
  const bestStreak = useMemo(() => longestStreak(data.sessions), [data.sessions]);
  const pipsFilled = streakPips(streak, bestStreak);

  const heat = useMemo(() => heatmapCells(data.sessions, nowMs), [data.sessions, nowMs]);
  const heatTip = useHeatTip();

  const feed = useMemo(
    () =>
      activityFeed({
        sessions: data.sessions,
        cards: data.cards,
        github: data.github,
        inbox: data.inbox,
        familiars: data.familiars,
      }),
    [data.sessions, data.cards, data.github, data.inbox, data.familiars],
  );

  const board = useMemo(
    () => boardBuckets({ cards: data.cards, needsAttention: model.needsAttention, familiars: data.familiars }),
    [data.cards, model.needsAttention, data.familiars],
  );

  const famStats = useMemo(
    () => buildFamiliarCardStats({
      familiars: data.familiars,
      sessions: data.sessions,
      fileEntries: data.memory,
      memoryAvailability: data.memoryAvailability,
      now: nowMs,
    }),
    [data.familiars, data.memory, data.memoryAvailability, data.sessions, nowMs],
  );

  const carousel = useMemo(
    () => carouselSlides(data.sessions, data.familiars, nowMs),
    [data.sessions, data.familiars, nowMs],
  );
  const slideCount = carousel.slides.length;
  const activeSlide = carousel.slides[Math.min(slide, slideCount - 1)] ?? carousel.slides[0];

  // Auto-advance every 6s, paused while the panel is hovered, holds keyboard
  // focus (someone is reading a point) or the tab is hidden (poll-discipline:
  // no work in hidden windows). It never runs under reduced motion: the slide
  // changes only when asked.
  useEffect(() => {
    if (paused || carouselFocused || reducedMotion || slideCount < 2) return;
    const id = setInterval(() => {
      if (document.hidden) return;
      setSlide((s) => (s + 1) % slideCount);
    }, 6000);
    return () => clearInterval(id);
  }, [paused, carouselFocused, reducedMotion, slideCount]);

  // One series per slide, on the scale every slide shares. A slide with no
  // sessions passes nothing, so the chart says so instead of drawing a flat
  // line along the baseline.
  const activeTotal = carouselTotal(activeSlide);
  const carouselSeries = useMemo<TrendSeries[]>(
    () =>
      activeTotal === 0
        ? []
        : [
            {
              id: activeSlide.familiarId ?? "all",
              label: activeSlide.name,
              color: "var(--chart-1)",
              points: activeSlide.series.map((y, x) => ({ x, y })),
            },
          ],
    [activeSlide, activeTotal],
  );
  const formatCarouselDay = useCallback((x: number) => carouselDay(x, nowMs), [nowMs]);
  const sessionsReady = ready.has("sessions");
  const carouselStatus = sessionsReady ? "ready" : failedMetrics.has("sessions") ? "error" : "loading";

  const contracts = useFamiliarContracts(data.familiars);
  const matrix = useMemo(() => {
    const tops = carousel.slides
      .filter((s): s is typeof s & { familiarId: string } => s.familiarId !== null)
      .map((s) => ({ id: s.familiarId, name: s.name }));
    return matrixRows(tops, contracts.contracts?.threadReportsById ?? new Map());
  }, [carousel.slides, contracts.contracts]);

  const ghGroups = useMemo(() => githubByRepo(data.github), [data.github]);
  const ci = useMemo(() => ciSummary(data.github), [data.github]);
  const ciCounts = useMemo(() => ciCheckCounts(data.github), [data.github]);

  const collaborators = useMemo(() => {
    const totalsById = new Map<string, number>();
    for (const f of data.familiars) totalsById.set(f.id, famStats.get(f.id)?.sessionsTotal ?? 0);
    return topCollaborators(data.familiars, totalsById);
  }, [data.familiars, famStats]);

  // ── Interactions ──
  const goSlide = (i: number) => {
    setSlide(((i % slideCount) + slideCount) % slideCount);
  };
  // Explicit retry replaces a partly failed batch, even while a sibling
  // endpoint is slow. Its late results cannot publish.
  const retryLoad = () => {
    loadControllerRef.current?.abort();
    loadControllerRef.current = null;
    void load();
  };
  const selectFamiliar = (id: string) => {
    if (suppressClickRef.current) return;
    setSelFam((cur) => (cur === id ? null : id));
    const ci2 = carousel.slides.findIndex((s) => s.familiarId === id);
    if (ci2 > 0 && selFam !== id) goSlide(ci2);
  };

  // Grab-to-scroll on the familiar row; a real drag suppresses the click.
  const famRowRef = useRef<HTMLDivElement | null>(null);
  const suppressClickRef = useRef(false);
  const onFamDragStart = (e: React.MouseEvent) => {
    const el = famRowRef.current;
    if (!el) return;
    const start = { x: e.clientX, left: el.scrollLeft, moved: false };
    el.classList.add("bd-fam-row--grabbing");
    const mv = (ev: MouseEvent) => {
      const dx = ev.clientX - start.x;
      if (Math.abs(dx) > 4) start.moved = true;
      el.scrollLeft = start.left - dx;
    };
    const up = () => {
      window.removeEventListener("mousemove", mv);
      window.removeEventListener("mouseup", up);
      el.classList.remove("bd-fam-row--grabbing");
      if (start.moved) {
        suppressClickRef.current = true;
        setTimeout(() => {
          suppressClickRef.current = false;
        }, 0);
      }
    };
    window.addEventListener("mousemove", mv);
    window.addEventListener("mouseup", up);
  };
  const famPage = (dir: -1 | 1) => {
    const el = famRowRef.current;
    if (el) el.scrollBy({ left: dir * el.clientWidth, behavior: "smooth" });
  };

  // ── Render bits ──
  const displayName = userDisplayName(profile?.profile);
  const humanAvatar = userAvatarUrl(profile);
  const pronouns = profile?.profile.pronouns?.trim();

  const boardCard = (entry: BoardEntry, dim = false) => {
    const fam = entry.familiarId ? data.familiars.find((f) => f.id === entry.familiarId) : null;
    return (
      <a key={entry.id} className={`bd-board-card focus-ring-inset${dim ? " bd-board-card--dim" : ""}`} href={entry.href}>
        <span className="bd-board-card-title">{entry.title}</span>
        <span className="bd-board-card-sub">
          {fam ? <AuthedImage className="bd-avatar-14" src={familiarAvatarSrc(fam)} alt="" fallback={null} /> : null}
          {entry.sub}
        </span>
      </a>
    );
  };

  return (
    <div className="bento-dash">
      {failedMetrics.size > 0 ? (
        <div role="alert" className="sticky left-0 mb-3 flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-control)] border border-[var(--danger-border)] bg-[var(--danger-bg)] p-3 text-[length:var(--text-xs)] text-[var(--danger-text)]">
          <span>Couldn't refresh {Array.from(failedMetrics).sort().join(", ")}. Last loaded values remain visible.</span>
          <Button size="sm" aria-label="Retry dashboard refresh" onClick={() => {
            statsRef.current?.focus();
            retryLoad();
          }}>Retry</Button>
        </div>
      ) : null}
      <div className="bd-frame">
        {/* ── Stats row ── */}
        <div className="bd-stats focus-ring" ref={statsRef} tabIndex={-1} role="region" aria-label="Dashboard statistics">
          <div className="bd-cell bd-stat">
            <div className="bd-label">total sessions</div>
            <div className="bd-stat-value">{ready.has("sessions") ? totals.total : "—"}</div>
          </div>
          <div className="bd-cell bd-stat">
            <div className="bd-label">sessions (30d)</div>
            <div className="bd-stat-value">{ready.has("sessions") ? totals.last30d : "—"}</div>
          </div>
          <div className="bd-cell bd-streak">
            <div className="bd-label">activity streak</div>
            <div className="bd-streak-value">{ready.has("sessions") ? `${streak}d` : "—"}</div>
            <div className="bd-pips">
              {Array.from({ length: 5 }, (_, i) => (
                <span key={i} className={`bd-pip${i < pipsFilled ? " bd-pip--filled" : ""}`} />
              ))}
              <span className="bd-pips-best">best {ready.has("sessions") ? `${bestStreak}d` : "—"}</span>
            </div>
          </div>
          <div className="bd-cell bd-stat">
            <div className="bd-label">familiars</div>
            <div className="bd-stat-value">{ready.has("familiars") ? data.familiars.length : "—"}</div>
          </div>
          <div className="bd-cell bd-stat">
            <div className="bd-label">projects</div>
            <div className="bd-stat-value">{data.projects ?? "—"}</div>
          </div>
        </div>

        {/* ── Middle band ── */}
        <div className="bd-mid">
          {/* Left: human + activity feed */}
          <div className="bd-col">
            <div className="bd-cell bd-human">
              <div className="bd-human-title">human</div>
              {humanAvatar ? (
                <img className="bd-human-avatar" src={humanAvatar} alt="" />
              ) : (
                <div className="bd-human-avatar-fallback" aria-hidden>
                  {displayName.slice(0, 1).toLowerCase()}
                </div>
              )}
              <div className="bd-human-row">
                <span className="bd-human-name">{displayName}</span>
                {pronouns ? <span className="bd-label">{pronouns}</span> : null}
              </div>
              <div className="bd-human-row">
                <span className="bd-label">coven sessions</span>
                <span className="bd-human-count">{ready.has("sessions") ? totals.total : "—"}</span>
              </div>
            </div>
            <div className="bd-cell bd-feed">
              <div className="bd-label">activity</div>
              <div className="bd-feed-list">
                {feed.length === 0 ? <div className="bd-empty">quiet — no recent activity</div> : null}
                {feed.map((row) => (
                  <a key={row.id} className="bd-feed-row focus-ring-inset" href={row.href}>
                    <time className="bd-feed-time" dateTime={row.at}>
                      {feedTime(row.at, nowMs)}
                    </time>
                    <span className="bd-feed-text">{row.text}</span>
                  </a>
                ))}
              </div>
            </div>
          </div>

          {/* Center: heatmap + board + familiars */}
          <div className="bd-col">
            <div className="bd-cell bd-heat">
              <DisclosureButton className="bd-heat-head" expanded={heatOpen} aria-controls={heatPanelId} onClick={() => setHeatOpen((v) => !v)}
                preview={<span className="bd-heat-legend" aria-hidden>less<span className="bd-heat-swatch bd-heat-l0" /><span className="bd-heat-swatch bd-heat-l2" /><span className="bd-heat-swatch bd-heat-l3" /><span className="bd-heat-swatch bd-heat-l4" />more</span>}>
                Coven session activity · past {heat.windowDays} days
              </DisclosureButton>
              {heatOpen ? (
                <DisclosureSection id={heatPanelId}>
                  <div
                    className={`bd-heat-grid bd-heat-grid--${heat.windowDays}`}
                    role="img"
                    aria-label={`Coven session activity over the past ${heat.windowDays} days`}
                    {...heatTip.gridProps}
                  >
                    {heat.cells.map((c) => (
                      <div
                        key={c.date}
                        className={`bd-heat-cell${c.outside ? " bd-heat-cell--future" : ` bd-heat-l${c.level}`}`}
                        data-tip={c.outside ? undefined : formatHeatTip(c.date, c.count)}
                      />
                    ))}
                  </div>
                  {heatTip.tip}
                  <div className={`bd-heat-months bd-heat-months--${heat.windowDays}`} aria-hidden>
                    {heat.monthLabels.map((m, i) => (
                      <span key={`${m}-${i}`}>{m}</span>
                    ))}
                  </div>
                </DisclosureSection>
              ) : null}
            </div>

            <div className="bd-cell bd-board">
              <div className="bd-label">board</div>
              <div className="bd-board-grid">
                <div className="bd-board-col">
                  <div className="bd-board-col-title bd-board-col-title--accent">needs you ({attentionComplete ? board.needsYou.length : "—"})</div>
                  {!attentionComplete ? (
                    <div className="bd-empty" role="status">
                      {attentionFailed ? (
                        <>Attention updates unavailable. Open <a className="focus-ring-inset" href="/?mode=board">Tasks</a> or <a className="focus-ring-inset" href="/?mode=inbox">Routines</a> to check.</>
                      ) : "Loading attention…"}
                    </div>
                  ) : board.needsYou.length === 0 ? <div className="bd-empty">all clear</div> : null}
                  {board.needsYou.map((e) => boardCard(e))}
                </div>
                <div className="bd-board-col">
                  <div className="bd-board-col-title">in flight ({cardsComplete ? board.inFlight.length : "—"})</div>
                  {board.inFlight.length === 0 ? <div className="bd-empty">{cardsComplete ? "nothing running" : attentionStatus.cards === "error" ? "Task updates unavailable" : "Loading tasks…"}</div> : null}
                  {board.inFlight.map((e) => boardCard(e))}
                </div>
                <div className="bd-board-col">
                  <div className="bd-board-col-title">done ({cardsComplete ? board.done.length : "—"})</div>
                  {board.done.length === 0 ? <div className="bd-empty">{cardsComplete ? "no wins yet" : attentionStatus.cards === "error" ? "Task updates unavailable" : "Loading tasks…"}</div> : null}
                  {board.done.map((e) => boardCard(e, true))}
                </div>
              </div>
            </div>

            <div className="bd-cell bd-fam">
              <div className="bd-fam-head">
                <DisclosureButton className="bd-fam-toggle" expanded={famOpen} aria-controls={familiarPanelId} onClick={() => setFamOpen((v) => !v)} preview={data.familiars.length}>
                  Familiars
                </DisclosureButton>
                {famOpen && data.familiars.length > 4 ? (
                  <span className="bd-fam-pager">
                    <button type="button" className="bd-pager-btn focus-ring" aria-label="Previous familiars" onClick={() => famPage(-1)}>
                      ‹
                    </button>
                    <button type="button" className="bd-pager-btn focus-ring" aria-label="Next familiars" onClick={() => famPage(1)}>
                      ›
                    </button>
                  </span>
                ) : null}
              </div>
              {famOpen ? (
                <DisclosureSection id={familiarPanelId}>
                  <div className="bd-fam-row" ref={famRowRef} onMouseDown={onFamDragStart}>
                  {data.familiars.map((f) => {
                    const stats = famStats.get(f.id);
                    const name = f.display_name || f.name || f.id;
                    const active = (f.active_sessions ?? 0) > 0 || Boolean(stats?.hasActiveSession);
                    const last = stats?.lastSessionAt ? relativeTime(stats.lastSessionAt, nowMs, "bare") : "—";
                    return (
                      <Button variant="ghost"
                        key={f.id}
                        type="button"
                        className={`bd-fam-item focus-ring-inset${selFam === f.id ? " bd-fam-item--selected" : ""}`}
                        aria-pressed={selFam === f.id}
                        onClick={() => selectFamiliar(f.id)}
                      >
                        <AuthedImage
                          src={familiarAvatarSrc(f)}
                          alt=""
                          fallback={<span className="bd-fam-letter" aria-hidden>{name.slice(0, 1).toLowerCase()}</span>}
                        />
                        <span className="bd-fam-meta">
                          <span className="bd-fam-name">{name}</span>
                          <span className="bd-fam-sub">
                            {stats?.sessionsTotal ?? 0} sessions · {last}
                          </span>
                        </span>
                        <span className={`bd-fam-dot${active ? " bd-fam-dot--active" : ""}`} aria-hidden />
                      </Button>
                    );
                  })}
                  {data.familiars.length === 0 ? <div className="bd-empty">no familiars yet</div> : null}
                  </div>
                </DisclosureSection>
              ) : null}
            </div>
          </div>

          {/* Right: carousel + matrix + github */}
          <div className="bd-col">
            <div
              className="bd-cell bd-carousel"
              onMouseEnter={() => setPaused(true)}
              onMouseLeave={() => setPaused(false)}
              onFocus={() => setCarouselFocused(true)}
              onBlur={(event) => {
                if (!event.currentTarget.contains(event.relatedTarget)) setCarouselFocused(false);
              }}
            >
              <div className="bd-carousel-head">
                <span className="bd-label">activity over time · 14d</span>
                <span className="bd-carousel-nav">
                  <button type="button" className="bd-pager-btn focus-ring" aria-label="Previous familiar chart" onClick={() => goSlide(slide - 1)}>
                    ‹
                  </button>
                  <button type="button" className="bd-pager-btn focus-ring" aria-label="Next familiar chart" onClick={() => goSlide(slide + 1)}>
                    ›
                  </button>
                </span>
              </div>
              <div className="bd-carousel-stat">
                <span className="bd-carousel-total">{activeSlide.weekTotal}</span>
                <span className="bd-carousel-name">{activeSlide.name} · this week</span>
                <span className="bd-carousel-delta">
                  {activeSlide.weekDelta >= 0 ? "▲" : "▼"} {Math.abs(activeSlide.weekDelta)} wk
                </span>
              </div>
              <div className="bd-carousel-chart">
                <TrendChart
                  series={carouselSeries}
                  height={64}
                  yMax={carousel.max}
                  ariaLabel={carouselSummary(activeSlide, nowMs)}
                  formatX={formatCarouselDay}
                  formatY={sessionCount}
                  status={carouselStatus}
                  subject="session activity"
                  onRetry={retryLoad}
                  emptyHeadline="No sessions in 14 days"
                  emptyHint={
                    <>
                      Start a <a className="focus-ring-inset" href="/?mode=chat">chat</a> and its activity shows here.
                    </>
                  }
                />
              </div>
              <div className="bd-carousel-dots">
                {carousel.slides.map((s, i) => (
                  <button
                    key={s.familiarId ?? "all"}
                    type="button"
                    className="focus-ring"
                    aria-label={`Show ${s.name}`}
                    aria-current={i === slide}
                    onClick={() => goSlide(i)}
                  />
                ))}
              </div>
            </div>

            <div className="bd-cell bd-matrix">
              <a className="bd-label focus-ring-inset" href="/dashboard/familiars/growth">
                performance matrix
              </a>
              <div className="bd-matrix-grid">
                <span />
                {MATRIX_COLUMNS.map((c) => (
                  <span key={c.key} className="bd-matrix-col">
                    {c.label}
                  </span>
                ))}
                {matrix.map((row) => (
                  <MatrixRowCells key={row.familiarId} row={row} />
                ))}
                {matrix.length === 0 ? <div className="bd-empty">no familiars yet</div> : null}
              </div>
            </div>

            <div className="bd-cell bd-github">
              <div className="bd-label">github</div>
              <div className="bd-github-scroll">
                {ghGroups.length === 0 ? (
                  <div className="bd-empty">
                    {data.githubComplete === false ? "activity incomplete" : data.githubComplete === true ? "nothing assigned" : "loading activity"}
                  </div>
                ) : null}
                {ghGroups.map((group) => (
                  <div key={group.repo}>
                    <div className="bd-github-repo">{group.repo}</div>
                    <div className="bd-github-rows">
                      {group.items.map((g) => (
                        <a
                          key={g.id}
                          className={`bd-github-row focus-ring-inset${g.state === "open" ? " bd-github-row--open" : ""}`}
                          href={g.url}
                          onClick={(event) => {
                            event.preventDefault();
                            openExternalUrl(g.url);
                          }}
                        >
                          <span className={`bd-github-dot${g.state === "open" ? " bd-github-dot--open" : ""}`} aria-hidden />
                          <span className="bd-github-title">
                            {g.number ? `#${g.number} ` : ""}
                            {g.title}
                          </span>
                        </a>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
              <div className="bd-ci">
                <div className="bd-github-foot">
                  <span>{ci ? `ci ${ci}` : "ci —"}</span>
                  {ciCounts.reported > 0 ? (
                    <CiChecksBar counts={ciCounts} complete={data.githubComplete === true} />
                  ) : null}
                  <span>
                    {data.githubComplete === true
                      ? `${data.github.length} open items`
                      : data.githubComplete === false && data.github.length > 0
                        ? `${data.github.length}+ open items`
                        : "open items —"}
                  </span>
                </div>
                {ciCounts.reported > 0 ? (
                  <CiCheckList counts={ciCounts} complete={data.githubComplete === true} />
                ) : data.githubComplete !== null ? (
                  <p className="bd-ci-none">
                    {data.githubComplete
                      ? "no checks yet · pull requests report them"
                      : "checks unavailable · activity incomplete"}
                  </p>
                ) : null}
              </div>
            </div>
          </div>
        </div>

        {/* ── Footer rail ── */}
        <div className="bd-cell bd-footer">
          <span className="bd-label">top collaborators</span>
          <div className="bd-footer-avatars">
            {collaborators.map((f) => {
              const name = f.display_name || f.name || f.id;
              return (
                <a
                  key={f.id}
                  href={`/dashboard/familiars/${encodeURIComponent(f.id)}/profile`}
                  className="focus-ring"
                  title={name}
                  aria-label={`Open profile for ${name}`}
                >
                  <AuthedImage
                    src={familiarAvatarSrc(f)}
                    alt=""
                    fallback={<span className="bd-footer-letter" aria-hidden>{name.slice(0, 1).toLowerCase()}</span>}
                  />
                </a>
              );
            })}
          </div>
          <span className="bd-footer-spacer" />
          <span className="bd-footer-stamp">
            COVEN CAVE · {failedMetrics.size > 0 ? "partial update" : "updated"}{" "}
            {lastUpdated ? (
              <time dateTime={lastUpdated.toISOString()}>{relativeTime(lastUpdated.toISOString(), Date.now(), "bare") || "just now"}</time>
            ) : (
              "…"
            )}
          </span>
          <span className="bd-footer-brand">✦ coven</span>
        </div>
      </div>
    </div>
  );
}

function MatrixRowCells({ row }: { row: ReturnType<typeof matrixRows>[number] }) {
  return (
    <>
      <span className="bd-matrix-name" title={row.name}>
        {row.name}
      </span>
      {row.cells.map((cell) => (
        <span key={cell.key} className={`bd-matrix-cell bd-heat-l${cell.level}`} title={cell.title} />
      ))}
    </>
  );
}
