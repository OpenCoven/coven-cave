"use client";

import { FamiliarHealCard } from "@/components/familiar-heal-card";
import { Button as CovenButton } from "@opencoven/ui/components/ui/button";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ANALYTICS_WINDOWS,
  DEFAULT_WINDOW,
  deriveScopedActivityCadence,
  type WindowId,
} from "@/lib/analytics-window";
import type { FamiliarAnalyticsModel } from "@/components/familiar-analytics-data";
import { DisclosurePanel, disclosureCount } from "@/components/ui/disclosure";
import { PulseChart } from "@/components/familiar-pulse-chart";
import { RelativeTime } from "@/components/ui/relative-time";
import { Icon } from "@/lib/icon";
import type { SelfHealRequest } from "@/lib/familiar-heal-requests";
import type { FamiliarOutcomeCounts } from "@/lib/familiar-outcomes";
import { pulseTotal, type PulseDay } from "@/lib/session-pulse";
import { pulseSeriesForWindow } from "@/lib/session-pulse-series";
import { FamiliarActivityLattice } from "@/components/familiar-activity-lattice";
import { comparePeriods, describeComparison, type ActivityLattice } from "@/lib/activity-lattice";
import type { SessionRow } from "@/lib/types";

// ─── Scope: one lens and one time window for the whole stage ─────────────────

export type LensId = "all" | "crit" | "contract" | "skills";
export const DEFAULT_LENS: LensId = "all";
export type { WindowId } from "@/lib/analytics-window";
export { ANALYTICS_WINDOWS, DEFAULT_WINDOW, withinWindow } from "@/lib/analytics-window";

/** Does this heal request survive the lens? Lenses read real request fields —
 *  severity, source, and action kind — so a lens can never show a phantom. */
export function matchesLens(request: SelfHealRequest, lens: LensId): boolean {
  switch (lens) {
    case "crit": return request.severity === "crit";
    case "contract": return request.source === "contract";
    case "skills": return request.actionKind === "request-skill";
    default: return true;
  }
}

const LENS_DEFS: { id: LensId; label: string; title: string }[] = [
  { id: "all", label: "Everything", title: "No filter — the whole picture" },
  { id: "crit", label: "Critical", title: "Only critical requests" },
  { id: "contract", label: "Contract", title: "Contract and ward.toml work only" },
  { id: "skills", label: "Skills", title: "Skill access gaps only" },
];

/**
 * The stage's scope bar: one lens and one time window applied to everything
 * below it. Both chips carry live counts so the reader can see what a lens
 * would narrow to before spending a click on it, and Reset only appears once
 * the scope is actually off its default.
 */
export const ScopeBar = memo(function ScopeBar({
  lens,
  window: windowId,
  onLens,
  onWindow,
  onReset,
  healRequests,
  sessionCount,
  reportCount,
  showLens = true,
}: {
  lens: LensId;
  window: WindowId;
  onLens: (lens: LensId) => void;
  onWindow: (window: WindowId) => void;
  onReset: () => void;
  healRequests: SelfHealRequest[];
  sessionCount: number;
  reportCount: number;
  /** The lens narrows the open requests, so a tab without them offers the window alone. */
  showLens?: boolean;
}) {
  const active = (showLens && lens !== DEFAULT_LENS) || windowId !== DEFAULT_WINDOW;
  const windowTitle = ANALYTICS_WINDOWS.find((entry) => entry.id === windowId)?.title ?? "";
  const scoped = healRequests.filter((request) => matchesLens(request, lens)).length;
  const lensLabel = LENS_DEFS.find((entry) => entry.id === lens)?.label;
  return (
    <DisclosurePanel framed
      className="fa-scope"
      role="group"
      aria-label="Analytics scope"
      summary={<><Icon name="ph:sliders-horizontal" width={14} aria-hidden /><span>Filters</span><span className="fa-scope__selection">{showLens ? `${lensLabel} · ` : ""}{windowTitle}</span></>}
      preview={<>
        {showLens && lens !== DEFAULT_LENS && <span>{scoped} of {disclosureCount(healRequests.length, "request")}</span>}
        <span>{disclosureCount(sessionCount, "session")}</span>
        <span>{disclosureCount(reportCount, "report")}</span>
      </>}
    >
      {showLens ? <div className="fa-scope__field" role="group" aria-label="Lens">
        <span className="fa-scope__label" aria-hidden="true">Lens</span>
        <div className="fa-scope__options">
          {LENS_DEFS.map((def) => (
            <CovenButton variant="ghost" density="compact"
              key={def.id}
              type="button"
              className="fa-scope__option focus-ring"
              aria-pressed={lens === def.id}
              title={def.title}
              onClick={() => onLens(def.id)}
            >
              {def.label}
              <span className="fa-scope__count">
                {healRequests.filter((request) => matchesLens(request, def.id)).length}
              </span>
            </CovenButton>
          ))}
        </div>
      </div> : null}
      <div className="fa-scope__field" role="group" aria-label="Time window">
        <span className="fa-scope__label" aria-hidden="true">Window</span>
        <div className="fa-scope__options fa-scope__options--window">
          {ANALYTICS_WINDOWS.map((entry) => (
            <CovenButton variant="ghost" density="compact"
              key={entry.id}
              type="button"
              className="fa-scope__option focus-ring"
              aria-pressed={windowId === entry.id}
              title={entry.title}
              onClick={() => onWindow(entry.id)}
            >
              {entry.label}
            </CovenButton>
          ))}
        </div>
      </div>
      {active && (
        <button type="button" className="fa-scope__reset focus-ring" onClick={onReset} title="Reset lens and window">
          <Icon name="ph:arrow-counter-clockwise" width={12} aria-hidden />
          Reset
        </button>
      )}
    </DisclosurePanel>
  );
});

// ─── Stat band: three flip cards, a signals entry, and the pulse ─────────────

/** A two-faced stat card. The front is the glanceable number; the back is the
 *  breakdown that number hides. Flipping is a real 3D rotation, and both faces
 *  live in the DOM so the card's height never jumps. */
function FlipStat({
  label,
  flipped,
  onFlip,
  front,
  back,
  ariaLabel,
}: {
  label: string;
  flipped: boolean;
  onFlip: () => void;
  front: React.ReactNode;
  back: React.ReactNode;
  ariaLabel: string;
}) {
  return (
    <button
      type="button"
      className="fa-stat fa-stat--flip focus-ring"
      aria-label={ariaLabel}
      aria-pressed={flipped}
      title={flipped ? `${label} — flip back` : `${label} — flip for details`}
      onClick={onFlip}
    >
      <span className={`fa-stat__pivot${flipped ? " is-flipped" : ""}`}>
        <span className="fa-stat__face">{front}</span>
        <span className="fa-stat__face fa-stat__face--back">{back}</span>
      </span>
    </button>
  );
}

type IconName = Parameters<typeof Icon>[0]["name"];

/** A card's heading: what it measures, and in the corner what pressing it does. */
function StatHead({ label, icon, hint }: { label: string; icon?: IconName; hint: IconName }) {
  return (
    <span className="fa-stat__head">
      {icon ? <span className="fa-stat__crest" aria-hidden><Icon name={icon} width={12} /></span> : null}
      <span className="fa-stat__label">{label}</span>
      <Icon name={hint} className="fa-stat__hint" width={11} aria-hidden />
    </span>
  );
}

/** The window's length in words, for "than the … before". */
function spanWords(days: number): string {
  return days % 7 === 0 && days > 14 ? `${days / 7} weeks` : `${days} days`;
}

const OUTCOME_SOURCES: { key: keyof FamiliarOutcomeCounts["bySource"]; label: string; full: string }[] = [
  // Labels are short on purpose: the tile is ~145px wide and a wrapped row
  // pushes the last one off the face. The hover text spells them out.
  { key: "board", label: "Board", full: "Board cards" },
  { key: "github-pr", label: "PRs", full: "Pull requests" },
  { key: "chat-feedback", label: "Chat", full: "Chat thumbs votes" },
];

/** Session rows are "done" unless the status says otherwise. */
function isFailed(session: SessionRow): boolean {
  return /(error|fail|killed|crash)/i.test(session.status);
}

export const StatBand = memo(function StatBand({
  model,
  sessions,
  now,
  windowDays,
  healRequests,
  reportCount,
  outcomes,
  queueCount,
  pulseOpen,
  onTogglePulse,
  onOpenSignals,
  onSelectDay,
  selectedDayKey,
}: {
  model: FamiliarAnalyticsModel;
  /** Window-scoped sessions — the number the Activity card reports. */
  sessions: SessionRow[];
  /** Shared scope clock and duration for the Activity card's breakdown. */
  now: number;
  windowDays: number | null;
  /** Lens-scoped heal requests — the number the Self-heal card reports. */
  healRequests: SelfHealRequest[];
  reportCount: number;
  /** Window-scoped outcome counts — the Outcomes card's numbers. */
  outcomes: FamiliarOutcomeCounts;
  queueCount: number;
  pulseOpen: boolean;
  onTogglePulse: () => void;
  onOpenSignals: () => void;
  onSelectDay: (day: PulseDay) => void;
  selectedDayKey: string | null;
}) {
  const [flipped, setFlipped] = useState<{ activity: boolean; contract: boolean; outcomes: boolean; heal: boolean }>({
    activity: false,
    contract: false,
    outcomes: false,
    heal: false,
  });
  const flip = useCallback((key: "activity" | "contract" | "outcomes" | "heal") => {
    setFlipped((prev) => ({ ...prev, [key]: !prev[key] }));
  }, []);

  // The pulse follows the page's window. Its points are the activity lattice's
  // own days (weeks, for ALL), so the tile and the year grid cannot disagree.
  const pulse = useMemo(
    () => pulseSeriesForWindow(model.activityLattice, windowDays),
    [model.activityLattice, windowDays],
  );
  const { activeNow, busiest, lastActive, perWeek } = deriveScopedActivityCadence(sessions, now, windowDays);
  const change = windowDays === null
    ? null
    : describeComparison(comparePeriods(model.activityLattice, windowDays), spanWords(windowDays));
  const failed = sessions.filter(isFailed).length;
  const completed = sessions.length - failed;

  const contract = model.contractReport;
  const passCount = contract ? contract.properties.filter((property) => property.pass).length : 0;
  const failing = contract ? contract.properties.filter((property) => !property.pass) : [];

  const outcomeTotal = outcomes.accepted + outcomes.rejected;
  const acceptPercent = outcomes.acceptRate === null ? null : Math.round(outcomes.acceptRate * 100);
  const outcomeTone = acceptPercent === null ? "" : acceptPercent >= 80 ? " is-good" : acceptPercent < 50 ? " is-warn" : "";
  // The button's accessible name replaces its text, so it must follow the flip
  // or a screen reader never hears the per-source split.
  const outcomesBySourceLabel = OUTCOME_SOURCES.map((source) => {
    const split = outcomes.bySource[source.key];
    return `${source.full} ${split.accepted} accepted, ${split.rejected} rejected`;
  }).join("; ");

  const bySeverity: { key: SelfHealRequest["severity"]; label: string }[] = [
    { key: "crit", label: "critical" },
    { key: "warn", label: "warning" },
    { key: "info", label: "info" },
  ];

  return (
    <div className="fa-stats" aria-label="Headline metrics">
      <FlipStat
        label="Activity"
        ariaLabel={`Activity — ${sessions.length} sessions in window. Flip for the cadence breakdown.`}
        flipped={flipped.activity}
        onFlip={() => flip("activity")}
        front={
          <>
            <StatHead label="Activity" icon="ph:pulse" hint="ph:arrows-clockwise" />
            {/* Activity is a state, not a pass/fail: it stays neutral (issue 6357). */}
            <b className="fa-stat__value">{activeNow ? "Active" : "Idle"}</b>
            <span className="fa-stat__sub">
              {sessions.length} session{sessions.length === 1 ? "" : "s"} in window
            </span>
            {change ? <span className="fa-stat__change">{change}</span> : null}
          </>
        }
        back={
          <>
            <StatHead label="Cadence" hint="ph:arrow-u-up-left" />
            <span className="fa-stat__row">Per week<b>{perWeek}</b></span>
            <span className="fa-stat__row">
              Busiest day<b>{busiest && busiest.count > 0 ? `${busiest.label} · ${busiest.count}` : "—"}</b>
            </span>
            <span className="fa-stat__row">
              Completed<b className="is-good">{completed}/{sessions.length}</b>
            </span>
            <span className="fa-stat__row">
              Last active<b>{lastActive ? <RelativeTime iso={lastActive} /> : "never"}</b>
            </span>
          </>
        }
      />

      <FlipStat
        label="Contract"
        ariaLabel={
          contract
            ? `Contract ${passCount} of ${contract.properties.length} passing. Flip for the failing properties.`
            : "Contract not evaluated. Flip for details."
        }
        flipped={flipped.contract}
        onFlip={() => flip("contract")}
        front={
          <>
            <StatHead label="Contract" icon="ph:file-text" hint="ph:arrows-clockwise" />
            <b className={`fa-stat__value${contract ? (contract.pass ? " is-good" : " is-warn") : ""}`}>
              {contract ? `${passCount}/${contract.properties.length}` : "—"}
            </b>
            <span className="fa-stat__sub">
              {contract ? (contract.pass ? "All properties pass" : "Needs review") : "Not evaluated"}
            </span>
            {contract ? (
              <span className="fa-stat__pips" aria-hidden>
                {contract.properties.map((property) => (
                  <i key={property.property} className={property.pass ? "is-pass" : "is-fail"} />
                ))}
              </span>
            ) : null}
          </>
        }
        back={
          <>
            <StatHead
              label={
                failing.length > 0
                  ? `${failing.length} failing propert${failing.length === 1 ? "y" : "ies"}`
                  : "All properties pass"
              }
              hint="ph:arrow-u-up-left"
            />
            {failing.slice(0, 3).map((property) => (
              <span key={property.property} className="fa-stat__row fa-stat__row--fail">
                <Icon name="ph:warning-circle" width={12} aria-hidden />
                {property.property}
              </span>
            ))}
            {contract ? (
              <>
                {/* Pass/fail split as one bar. Both counts ride in as custom
                    properties so the two segments size themselves in CSS. */}
                <span
                  className="fa-stat__split"
                  aria-hidden
                  style={{
                    "--fa-pass": Math.max(passCount, 0.001),
                    "--fa-fail": Math.max(failing.length, 0.001),
                  } as React.CSSProperties}
                >
                  <i className="is-pass" />
                  <i className="is-fail" />
                </span>
                <span className="fa-stat__foot">
                  {passCount} pass · {contract.violations.length} violation
                  {contract.violations.length === 1 ? "" : "s"}
                </span>
              </>
            ) : null}
          </>
        }
      />

      <FlipStat
        label="Outcomes"
        ariaLabel={
          flipped.outcomes
            ? `Outcomes by source — ${outcomesBySourceLabel}. Flip back.`
            : outcomeTotal > 0
              ? `Outcomes — ${outcomes.accepted} accepted, ${outcomes.rejected} rejected, ${acceptPercent}% accepted. Flip for the split by source.`
              : "Outcomes — none recorded in this window. Flip for the split by source."
        }
        flipped={flipped.outcomes}
        onFlip={() => flip("outcomes")}
        front={
          <>
            <StatHead label="Outcomes" icon="ph:seal-check" hint="ph:arrows-clockwise" />
            <b className={`fa-stat__value${outcomeTone}`}>
              {acceptPercent === null ? "—" : `${acceptPercent}%`}
            </b>
            <span className="fa-stat__sub">
              {outcomeTotal > 0 ? `${outcomes.accepted} of ${outcomeTotal} accepted` : "No outcomes yet"}
            </span>
            {outcomeTotal > 0 ? (
              <span
                className="fa-stat__split"
                aria-hidden
                style={{
                  "--fa-pass": Math.max(outcomes.accepted, 0.001),
                  "--fa-fail": Math.max(outcomes.rejected, 0.001),
                } as React.CSSProperties}
              >
                <i className="is-pass" />
                <i className="is-fail" />
              </span>
            ) : null}
          </>
        }
        back={
          <>
            <StatHead label="By source" hint="ph:arrow-u-up-left" />
            {OUTCOME_SOURCES.map((source) => {
              const split = outcomes.bySource[source.key];
              const seen = split.accepted + split.rejected > 0;
              return (
                <span
                  key={source.key}
                  className="fa-stat__row"
                  title={`${source.full}: ${seen ? `${split.accepted} accepted, ${split.rejected} rejected` : "no outcomes in this window"}`}
                >
                  <span>{source.label}</span>
                  <b>{seen ? `${split.accepted}✓ ${split.rejected}✗` : "—"}</b>
                </span>
              );
            })}
          </>
        }
      />

      <FlipStat
        label="Self-heal"
        ariaLabel={`Self-heal — ${healRequests.length} open requests. Flip for the severity breakdown.`}
        flipped={flipped.heal}
        onFlip={() => flip("heal")}
        front={
          <>
            <StatHead label="Self-heal" icon="ph:wrench-bold" hint="ph:arrows-clockwise" />
            <b className={`fa-stat__value${healRequests.length === 0 ? "" : " is-warn"}`}>
              {healRequests.length}
            </b>
            <span className="fa-stat__sub">
              {healRequests.length === 0 ? "Nothing open" : `open request${healRequests.length === 1 ? "" : "s"}`}
            </span>
            {healRequests.length > 0 ? (
              <span className="fa-stat__severity" aria-hidden>
                {bySeverity.flatMap((severity) =>
                  healRequests
                    .filter((request) => request.severity === severity.key)
                    .map((request) => <i key={request.id} className={`is-${severity.key}`} />))}
              </span>
            ) : null}
          </>
        }
        back={
          <>
            <StatHead
              label="By severity"
              hint="ph:arrow-u-up-left"
            />
            {bySeverity.map((severity) => {
              const n = healRequests.filter((request) => request.severity === severity.key).length;
              const pct = healRequests.length > 0 ? (n / healRequests.length) * 100 : 0;
              return (
                <span key={severity.key} className={`fa-stat__meter fa-stat__meter--${severity.key}`}>
                  <i className="fa-stat__meter-dot" aria-hidden />
                  <span className="fa-stat__meter-label">{severity.label}</span>
                  <span className="fa-stat__meter-track" aria-hidden>
                    <i style={{ width: `${pct}%` }} />
                  </span>
                  <b>{n}</b>
                </span>
              );
            })}
          </>
        }
      />

      <button
        type="button"
        className="fa-stat fa-stat--link focus-ring"
        onClick={onOpenSignals}
        title="Open the Signals tab"
      >
        <StatHead label="Signals" icon="ph:waveform-bold" hint="ph:arrow-right" />
        <b className="fa-stat__value">{reportCount}</b>
        <span className="fa-stat__sub">
          report{reportCount === 1 ? "" : "s"} in window
        </span>
        <span className="fa-stat__change">{queueCount > 0 ? `${queueCount} to review` : "Nothing to review"}</span>
      </button>

      <section className="fa-stat fa-stat--pulse" aria-label="Session pulse">
        <span className="fa-stat__head">
          <span className="fa-stat__crest" aria-hidden><Icon name="ph:chart-line-up" width={12} /></span>
          <span className="fa-stat__label">Pulse</span>
          <CovenButton
            variant="ghost"
            density="compact"
            size="icon"
            type="button"
            className="fa-icon-btn focus-ring"
            onClick={onTogglePulse}
            data-activity-toggle=""
            aria-expanded={pulseOpen}
            title={pulseOpen ? "Collapse the activity detail" : "Expand the activity detail"}
            aria-label={pulseOpen ? "Collapse the activity detail" : "Expand the activity detail"}
          >
            <Icon
              name={pulseOpen ? "ph:arrows-in" : "ph:arrows-out"}
              width={11}
              aria-hidden
            />
          </CovenButton>
        </span>
        <div className="fa-pulse-reading">
          <b className="fa-stat__value">{pulse.total}</b>
          <span>
            session{pulse.total === 1 ? "" : "s"} · {pulse.span}{pulse.unit === "week" ? ", by week" : ""}
          </span>
          {lastActive && <span className="fa-pulse-reading__last">Last active <RelativeTime iso={lastActive} /></span>}
        </div>
        <PulseChart series={pulse} onSelectDay={onSelectDay} selectedDayKey={selectedDayKey} />
      </section>
    </div>
  );
});

// ─── Self-heal strip ────────────────────────────────────────────────────────

/** Cards per viewport page — the dot pager and the arrows both step by one
 *  full track width, so this is only used to size the dot count. */
const HEAL_PAGE_SIZE = 5;

/**
 * The Requests tab, shown while any request is open. Every open request, laid out as one horizontally
 * scrolling track instead of a truncated grid. It is drag-scrollable (a real
 * grab-and-throw, with a 4px threshold so a drag never fires a card's click),
 * arrow- and dot-pageable, and the dots reflect the true scroll position
 * because the track reports its own scroll back up.
 */
export const SelfHealStrip = memo(function SelfHealStrip({
  requests,
  totalRequests,
  onInspect,
  onTrace,
  onViewAll,
}: {
  requests: SelfHealRequest[];
  /** Unscoped total, so the header can say "6 of 11" under a lens. */
  totalRequests: number;
  onInspect: (request: SelfHealRequest) => void;
  onTrace: (request: SelfHealRequest) => void;
  onViewAll: () => void;
}) {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const dragged = useRef(false);
  const [page, setPage] = useState(0);
  const pageCount = Math.max(1, Math.ceil(requests.length / HEAL_PAGE_SIZE));

  // Drag-to-scroll. The listeners live on window so a fast drag that leaves
  // the track still tracks and still releases; `moved` gates the click so a
  // throw never opens the card it started on.
  const onPointerDown = useCallback((event: React.MouseEvent<HTMLDivElement>) => {
    const el = trackRef.current;
    if (!el || event.button !== 0) return;
    dragged.current = false;
    const startX = event.clientX;
    const startLeft = el.scrollLeft;
    let moved = 0;
    el.classList.add("is-grabbing");
    const previousBehavior = el.style.scrollBehavior;
    el.style.scrollBehavior = "auto";
    const move = (ev: MouseEvent) => {
      const dx = ev.clientX - startX;
      moved = Math.max(moved, Math.abs(dx));
      if (moved > 4) {
        el.scrollLeft = startLeft - dx;
        ev.preventDefault();
      }
    };
    const up = () => {
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", up, true);
      el.classList.remove("is-grabbing");
      el.style.scrollBehavior = previousBehavior;
      dragged.current = moved > 4;
    };
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up, true);
  }, []);

  const onScroll = useCallback(() => {
    const el = trackRef.current;
    if (!el || !el.clientWidth) return;
    const next = Math.round(el.scrollLeft / el.clientWidth);
    setPage((prev) => (prev === next ? prev : next));
  }, []);

  const step = useCallback((direction: 1 | -1) => {
    const el = trackRef.current;
    if (!el) return;
    el.scrollBy({ left: direction * el.clientWidth * 0.92, behavior: "smooth" });
  }, []);

  const goToPage = useCallback((index: number) => {
    const el = trackRef.current;
    if (!el) return;
    el.scrollTo({ left: index * el.clientWidth, behavior: "smooth" });
  }, []);

  // A shrinking list (a lens change) can strand the pager past the end.
  useEffect(() => {
    if (page > pageCount - 1) goToPage(0);
  }, [goToPage, page, pageCount]);

  if (requests.length === 0) {
    return (
      <section className="fa-heal-band" aria-label="Self-heal requests">
        <div className="fa-band-head">
          <span className="fa-band-crest fa-band-crest--warn" aria-hidden>
            <Icon name="ph:wrench-bold" width={13} />
          </span>
          <b className="fa-band-title">Self-heal requests</b>
          <span className="fa-band-count">0 open</span>
        </div>
        <p className="fa-heal-band__empty">
          <Icon name="ph:check-circle-bold" width={15} aria-hidden />
          Nothing matches this lens. Widen it to see all {totalRequests}.
        </p>
      </section>
    );
  }

  return (
    <section className="fa-heal-band" aria-label="Self-heal requests">
      <div className="fa-band-head">
        <span className="fa-band-crest fa-band-crest--warn" aria-hidden>
          <Icon name="ph:wrench-bold" width={13} />
        </span>
        <b className="fa-band-title">Self-heal requests</b>
        <span className="fa-band-count">
          {requests.length === totalRequests
            ? `${requests.length} open`
            : `${requests.length} of ${totalRequests}`}
        </span>
        <span className="fa-band-hint">
          <Icon name="ph:hand-grabbing" width={12} aria-hidden />
          Select a request to see its evidence
        </span>
        <CovenButton variant="ghost" density="compact" type="button" className="fa-ghost-btn focus-ring" onClick={onViewAll} title="Open the full request board">
          <Icon name="ph:arrows-out" width={11} aria-hidden />
          Board
        </CovenButton>
        {pageCount > 1 ? (
          <>
            <span className="fa-dots" role="group" aria-label="Request pages">
              {Array.from({ length: pageCount }, (_, index) => (
                <button
                  key={index}
                  type="button"
                  className={`fa-dots__dot${index === page ? " is-active" : ""} focus-ring`}
                  aria-label={`Go to request page ${index + 1}`}
                  aria-current={index === page ? "true" : undefined}
                  onClick={() => goToPage(index)}
                />
              ))}
            </span>
            <span className="fa-band-page">{page + 1} / {pageCount}</span>
            <CovenButton
              variant="ghost"
              density="compact"
              size="icon"
              type="button"
              className="fa-icon-btn focus-ring"
              onClick={() => step(-1)}
              aria-label="Previous requests"
            >
              <Icon name="ph:caret-left" width={11} aria-hidden />
            </CovenButton>
            <CovenButton
              variant="ghost"
              density="compact"
              size="icon"
              type="button"
              className="fa-icon-btn focus-ring"
              onClick={() => step(1)}
              aria-label="More requests"
            >
              <Icon name="ph:caret-right" width={11} aria-hidden />
            </CovenButton>
          </>
        ) : null}
      </div>
      <div
        ref={trackRef}
        className="fa-heal-track"
        onMouseDown={onPointerDown}
        onClickCapture={(event) => {
          if (event.detail && dragged.current) {
            dragged.current = false;
            event.preventDefault();
            event.stopPropagation();
          }
        }}
        onScroll={onScroll}
        tabIndex={0}
        role="list"
        aria-label={`${requests.length} open self-heal requests`}
      >
        {requests.map((request) => (
          <FamiliarHealCard key={request.id} request={request} presentation="strip" onInspect={onInspect} onTrace={onTrace} />
        ))}
      </div>
    </section>
  );
});

// ─── Activity detail overlay ────────────────────────────────────────────────

/**
 * The activity detail: the year, the last eight weeks and the last fortnight,
 * then the four readings the charts imply but never state. It opens beside the
 * stage at half the screen's width, or in the page's own flow where there is
 * no room beside it, so the sessions a day filters to stay in view.
 */
export const PulseOverlay = memo(function PulseOverlay({
  pulse,
  lattice,
  lastActive,
  streakDays,
  onClose,
  onSelectDay,
  selectedDayKey,
  inline = false,
}: {
  pulse: PulseDay[];
  /** All three time views. The readings below the charts stay on the fortnight,
   *  because "busiest day" and "sessions per day" are fortnight questions. */
  lattice: ActivityLattice;
  lastActive: string | null;
  streakDays: number;
  onClose: () => void;
  onSelectDay: (day: PulseDay) => void;
  selectedDayKey: string | null;
  /** In the page's flow instead of beside it. */
  inline?: boolean;
}) {
  const total = pulseTotal(pulse);
  const peak = pulse.reduce<PulseDay | null>(
    (best, day) => (best === null || day.count > best.count ? day : best),
    null,
  );
  const activeDays = pulse.filter((day) => day.count > 0).length;
  const quietDays = pulse.length - activeDays;
  const mean = pulse.length > 0 ? total / pulse.length : 0;
  // A region, not a dialog: it covers nothing, takes no focus and traps none.
  return (
    <section
      className={`fa-pulse-panel${inline ? " fa-pulse-panel--inline" : ""}`}
      aria-label="Activity: year, last eight weeks and last fortnight"
    >
      <div className="fa-pulse-panel__head">
        <span className="fa-stat__crest" aria-hidden><Icon name="ph:chart-line-up" width={13} /></span>
        <h2>Activity</h2>
        <CovenButton
          variant="ghost"
          density="compact"
          size="icon"
          type="button"
          className="fa-icon-btn focus-ring"
          onClick={onClose}
          title="Close activity · Esc"
          aria-label="Close activity"
        >
          <Icon name="ph:x" width={12} aria-hidden />
        </CovenButton>
      </div>
      {total > 0 && <div className="fa-pulse-panel__stats"><div className="fa-readings">
        <span className="fa-reading">
          <span className="fa-reading__label">Busiest day</span>
          <b>{peak?.count ?? 0}</b>
          <small>{peak?.label}, {(peak!.count / mean).toFixed(1)}× the average</small>
        </span>
        <span className="fa-reading">
          <span className="fa-reading__label">Per day</span>
          <b>{mean.toFixed(1)}</b>
          <small>{total} over {pulse.length} days</small>
        </span>
        <span className="fa-reading">
          <span className="fa-reading__label">Active days</span>
          <b>{activeDays}<i>/{pulse.length}</i></b>
          <small>{quietDays === 0 ? "No quiet days" : `${quietDays} quiet day${quietDays === 1 ? "" : "s"}`}</small>
        </span>
        <span className="fa-reading">
          <span className="fa-reading__label">Last session</span>
          <b>{lastActive ? <RelativeTime iso={lastActive} /> : "—"}</b>
          <small>{streakDays > 0 ? `${streakDays}-day streak` : "No streak running"}</small>
        </span>
      </div></div>}
      {lattice.total === 0 ? <p className="fa-activity-empty">No sessions recorded in the last {lattice.year.length} weeks.</p> : <FamiliarActivityLattice
        lattice={lattice}
        onSelectDay={onSelectDay}
        selectedDayKey={selectedDayKey}
      />}
    </section>
  );
});
