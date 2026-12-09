"use client";
// Weave rail (spec §3 route 1 rendering): a familiar's weaves with tension
// rollup. Every status pill traces to a predicate result — the trace
// affordance is on the pill itself, never on descriptor content.
//
// The rail is the list half of the list+detail pair. It scopes by search,
// familiar, and operator status ("does this ask something of me?"), and it
// orders worst-first so the default selection is the weave in most trouble.
import { useEffect, useId, useRef, useState } from "react";
import { useRovingTabIndex } from "@/lib/use-roving-tabindex";
import { TraceDrawer } from "@/components/threads-chrome";
import { IconButton } from "@/components/ui/icon-button";
import { Popover, PopoverBody } from "@/components/ui/popover";
import { Button as CovenButton } from "@opencoven/ui/components/ui/button";
import { ListRow } from "@opencoven/ui/components/ui/list-row";
import { SegmentedControl } from "@opencoven/ui/components/ui/segmented-control";
import { CollapsedInnerRail } from "@/components/ui/collapsed-inner-rail";
import { Button } from "@/components/ui/button";
import { SearchField } from "@opencoven/ui/components/search-field";
import { Icon } from "@/lib/icon";
import { RelativeTime } from "@/components/ui/relative-time";
import {
  familiarScopeLabel,
  groupDegradedByCause,
  matchesScope,
  pillForCoherence,
  shortHash,
  rankRailEntries,
  searchMatchHint,
  traceForDegradedFamiliar,
  weaveStatus,
  type PillTone,
  type TensionPill,
  type WeaveScope,
  type WeaveStatus,
} from "@/lib/weave-rail";
import type { DegradedFamiliarView, ThreadsMeta, WeaveSummary } from "@/lib/threads-read";

const PILL_CLASS: Record<PillTone, string> = {
  holds: "wv-pill--holds",
  frayed: "wv-pill--frayed",
  snapped: "wv-pill--snapped",
  blocked: "wv-pill--blocked",
  stale: "wv-pill--stale",
  awaiting: "wv-pill--awaiting",
  neutral: "wv-pill--neutral",
};

export const DEGRADED_FAMILIAR_PILL: TensionPill = {
  tone: "blocked",
  label: "Blocked",
  detail: "Ward config is unreadable, so protection cannot be verified.",
  icon: "ph:shield-slash",
};

const STATUS_FILTERS = [
  { value: "all", label: "All" },
  { value: "attention", label: "Attention" },
  { value: "blocked", label: "Blocked" },
] as const;

/**
 * A pill whose meaning opens on click, tap, Enter or Space (#6749). A `title`
 * reached only mouse users; this reaches everyone. Escape or a click outside
 * closes it, and the Popover returns focus to the pill.
 */
function ExplainedPill({ pill, toneClass }: { pill: TensionPill; toneClass: string }) {
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLButtonElement>(null);
  return (
    <>
      <button
        ref={anchor}
        type="button"
        className={`wv-pill wv-pill--explain ${toneClass} focus-ring`}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={`${pill.label}: what this means`}
        onClick={() => setOpen((value) => !value)}
      >
        <Icon name={pill.icon} aria-hidden />
        {pill.label}
        <Icon name="ph:info" aria-hidden className="wv-pill__more" />
      </button>
      <Popover open={open} onOpenChange={setOpen} anchorRef={anchor} placement="bottom-end" minWidth={240} ariaLabel={pill.label}>
        <PopoverBody className="wv-explain">
          <p className="wv-explain__title">{pill.label}</p>
          <p className="wv-explain__body">{pill.detail}</p>
          <p className="wv-explain__more">Trace to source shows the evidence behind it.</p>
        </PopoverBody>
      </Popover>
    </>
  );
}

export function StatusPill({
  pill,
  quiet,
  explain,
  onTrace,
  traceLabel,
}: {
  pill: TensionPill;
  /** On a dense row an all-clear pill reads as decoration; render it as text. */
  quiet?: boolean;
  /**
   * Render as a button that opens the pill's meaning (#6749). Only where the
   * pill is not inside another control; inside a row, the row's own detail
   * view carries the explanation.
   */
  explain?: boolean;
  onTrace?: () => void;
  traceLabel?: string;
}) {
  const toneClass = quiet && pill.tone === "holds" ? "wv-pill--quiet" : PILL_CLASS[pill.tone];
  return (
    <>
      {explain ? (
        <ExplainedPill pill={pill} toneClass={toneClass} />
      ) : (
        <span className={`wv-pill ${toneClass}`}>
          <Icon name={pill.icon} aria-hidden />
          {pill.label}
        </span>
      )}
      {onTrace ? (
        <IconButton
          icon="ph:path" size="md"
          onClick={onTrace}
          aria-label={traceLabel ?? `Trace ${pill.label} to source`}
          title="Trace to source"
        />
      ) : null}
    </>
  );
}

export function WeaveRail({
  weaves,
  degraded,
  familiarIds,
  collapsed,
  onToggle,
  scope,
  onScope,
  showStatusFilter,
  selectedWeaveId,
  selectedWard,
  meta,
  now,
  onSelect,
  onSelectWard,
  onPrefetch,
}: {
  weaves: WeaveSummary[];
  degraded: DegradedFamiliarView[];
  /** The workspace's global familiar selection; empty is "All familiars". */
  familiarIds: readonly string[];
  /** The rail folds to a spine, as Chat's inner rail does. */
  collapsed: boolean;
  onToggle: () => void;
  scope: WeaveScope;
  onScope: (next: WeaveScope) => void;
  /** Hidden when nothing needs attention — a filter with one bucket is noise. */
  showStatusFilter: boolean;
  selectedWeaveId: string | null;
  /** The degraded familiar whose Repair view is open, if any. */
  selectedWard: string | null;
  meta: ThreadsMeta;
  /** The view's clock, so the observation age stays current between reads. */
  now: number;
  onSelect: (id: string) => void;
  /** Opens the Repair view for a familiar whose ward can't be read. */
  onSelectWard: (familiarId: string) => void;
  /** A weave row was hovered or focused: its detail may be read early (#6750). */
  onPrefetch?: (id: string) => void;
}) {
  const [tracedWard, setTracedWard] = useState<DegradedFamiliarView | null>(null);
  // One severity order (#6748): unreadable familiars first (their cause
  // groups), then weaves worst-first — the same rank the default selection uses.
  const visible = rankRailEntries(weaves).filter((weave) => matchesScope(weave, scope));
  const visibleDegraded = degraded.filter((entry) => matchesScope(entry, scope));
  // One cause, stated once: familiars that fail for the same reason share a
  // group header instead of each repeating the daemon's sentence (#6744).
  const causeGroups = groupDegradedByCause(visibleDegraded);
  const hintFor = (weave: WeaveSummary) => searchMatchHint(weave, scope.query);
  const rowsRef = useRef<HTMLDivElement>(null);
  const rowIds = [
    ...causeGroups.flatMap((group) => group.entries.map((entry) => `ward:${entry.familiarId}`)),
    ...visible.map((weave) => weave.id),
  ];
  const { setActiveIndex } = useRovingTabIndex({
    containerRef: rowsRef,
    itemSelector: ".wv-row__btn",
    orientation: "vertical",
    itemsVersion: rowIds.join("|"),
  });
  // Tab returns to the open row, not the top of the list.
  const selectedRow = selectedWard !== null ? `ward:${selectedWard}` : selectedWeaveId;
  const selectedIndex = selectedRow === null ? -1 : rowIds.indexOf(selectedRow);
  useEffect(() => {
    if (selectedIndex >= 0) setActiveIndex(selectedIndex);
  }, [selectedIndex, setActiveIndex]);
  const scoped = scope.query.trim().length > 0 || scope.status !== null;
  const total = weaves.length + degraded.length;
  const contentId = useId();
  // Folding the rail swaps its title row for the spine; focus follows to
  // whichever is now on screen, so the keyboard isn't dropped on the body.
  const toggleRef = useRef<HTMLButtonElement>(null);
  const toggled = useRef(false);
  useEffect(() => {
    if (!toggled.current) return;
    toggled.current = false;
    toggleRef.current?.focus();
  }, [collapsed]);
  const toggle = () => {
    toggled.current = true;
    onToggle();
  };
  const scopeName = familiarScopeLabel(familiarIds);

  if (collapsed) {
    return (
      <aside className="wv-rail" aria-label="Weave list" data-collapsed="true">
        <CollapsedInnerRail
          ref={toggleRef}
          label="Weaves"
          action="Show weave list"
          controls={contentId}
          onOpen={toggle}
        />
      </aside>
    );
  }

  return (
    <aside className="wv-rail" aria-label="Weave list">
      {/* Chat's inner-rail title row: the whole row is the collapse button. */}
      <CovenButton
        ref={toggleRef}
        variant="ghost"
        className="wv-rail__title cnav__title-row focus-ring"
        aria-expanded
        aria-controls={contentId}
        aria-label="Hide weave list"
        title="Hide weave list"
        onClick={toggle}
      >
        <span className="cnav__title">Weaves</span>
        <span className="cnav__title-toggle" aria-hidden>
          <Icon name="ph:sidebar-simple-fill" width={15} aria-hidden />
        </span>
      </CovenButton>
    <section id={contentId} aria-label="Weaves" className="wv-pane-list wv-rail__content">
      <div className="wv-listhead">
        {/* Whose weaves these are comes from the workspace's familiar
            selection (the title bar's), not a control of this page. */}
        <p className="wv-rail__scope">
          <Icon name="ph:users-three" aria-hidden />
          <span>{familiarIds.length === 0 ? "All familiars" : `Showing ${scopeName}`}</span>
        </p>
        <SearchField
          className="min-w-0"
          value={scope.query}
          onChange={(e) => onScope({ ...scope, query: e.target.value })}
          placeholder="Search weaves…"
          aria-label="Search weaves"
        />
        {showStatusFilter ? (
        <div className="wv-filters">
            <SegmentedControl<WeaveStatus | "all">
              aria-label="Filter by status"
              density="compact"
              value={scope.status ?? "all"}
              options={STATUS_FILTERS}
              onValueChange={(status) => onScope({ ...scope, status: status === "all" ? null : status })}
            />
        </div>
        ) : null}
      </div>

      {/* Roving focus (#6748): Tab enters the rows once; ↑/↓, Home and End
          move between them and Enter opens one. Trace buttons stay in the
          Tab order beside their row. */}
      <div className="wv-scroll" ref={rowsRef}>
        {visible.length === 0 && visibleDegraded.length === 0 ? (
          <div role="status" className="wv-empty">
            <span className="wv-empty__title">
              {scoped
                ? "No weaves match this scope"
                : familiarIds.length === 0
                  ? "No weaves yet"
                  : `No weaves for ${scopeName}`}
            </span>
            <p className="wv-empty__body">
              {scoped
                ? `${total} familiar${total === 1 ? " was" : "s were"} verified at the last observation; none match the current scope. This is a filtered empty, not a blocked read.`
                : familiarIds.length === 0
                  ? "No weaves under this filter — verified empty, not blocked. A familiar's enforced pattern of threads appears here once it is woven."
                  : `Verified empty for ${scopeName}, not blocked. Weaves follows your familiar selection in the workspace.`}
            </p>
            {scoped ? (
              <Button variant="ghost" size="sm" onClick={() => onScope({ query: "", status: null })}>
                Clear filters
              </Button>
            ) : null}
          </div>
        ) : (
          <ul className="wv-rows">
            {/* R12: a familiar whose ward config is unreadable stays visible and
                traceable, grouped under its cause at the top of the rail. Its row
                opens a Repair view — never a weave, never a thread list — so it
                can't be mistaken for a familiar whose state was verified. */}
            {causeGroups.map((group) => (
              <li key={group.cause.key} className="wv-cause">
                <p className="wv-cause__head">
                  <Icon name="ph:shield-slash" aria-hidden />
                  <span className="wv-cause__title">{group.cause.title}</span>
                  <span className="wv-cause__count">
                    {group.entries.length} familiar{group.entries.length === 1 ? "" : "s"}
                  </span>
                </p>
                <ul className="wv-rows wv-rows--nested" aria-label={group.cause.title}>
                  {group.entries.map((entry) => {
                    const selected = entry.familiarId === selectedWard;
                    return (
                      <ListRow
                        key={`degraded:${entry.familiarId}:${entry.reason}`}
                        selected={selected}
                        className="wv-row wv-row--ward"
                      >
                        <div className="wv-row__split">
                          <CovenButton
                            variant="ghost"
                            className="wv-row__btn focus-ring-inset"
                            aria-current={selected ? "true" : undefined}
                            onClick={() => onSelectWard(entry.familiarId)}
                          >
                            <span className="wv-row__line">
                              <span className="wv-row__name">{entry.familiarId}</span>
                              <StatusPill pill={DEGRADED_FAMILIAR_PILL} />
                            </span>
                            <span className="wv-row__line">
                              <span className="wv-row__meta">ward unreadable — protection not verifiable</span>
                            </span>
                          </CovenButton>
                          <IconButton
                            icon="ph:path"
                            size="md"
                            className="wv-row__trace"
                            onClick={() => setTracedWard(entry)}
                            aria-label={`Trace ${entry.familiarId} ward unreadable to source`}
                            title="Trace to source"
                          />
                        </div>
                        {tracedWard?.familiarId === entry.familiarId ? (
                          <TraceDrawer trace={traceForDegradedFamiliar(entry, meta)} onClose={() => setTracedWard(null)} />
                        ) : null}
                      </ListRow>
                    );
                  })}
                </ul>
              </li>
            ))}
            {causeGroups.length > 0 && visible.length > 0 ? (
              <li className="wv-group-label" aria-hidden>
                <span>Weaves</span>
                <span className="wv-group-label__count">{visible.length}</span>
              </li>
            ) : null}
            {visible.map((weave) => {
              const selected = weave.id === selectedWeaveId;
              return (
                <ListRow
                  key={weave.id}
                  selected={selected}
                  className="wv-row wv-reveal-scope"
                >
                  <CovenButton
                    variant="ghost"
                    className="wv-row__btn focus-ring-inset"
                    aria-current={selected ? "true" : undefined}
                    onClick={() => onSelect(weave.id)}
                    onMouseEnter={selected ? undefined : () => onPrefetch?.(weave.id)}
                    onFocus={selected ? undefined : () => onPrefetch?.(weave.id)}
                  >
                    <span className="wv-row__line">
                      <span className="wv-row__name">{weave.familiarId || "(unattributed)"}</span>
                      <StatusPill
                        pill={pillForCoherence(weave.coherence)}
                        quiet={weaveStatus(weave) === "healthy"}
                      />
                    </span>
                    <span className="wv-row__line">
                      <span className="wv-row__meta">
                        {weave.threadCount} thread{weave.threadCount === 1 ? "" : "s"}
                      </span>
                      <span className="wv-row__spacer" />
                      <span className="wv-row__hash wv-reveal">
                        weave {shortHash(weave.weaveHash)}
                      </span>
                    </span>
                    {hintFor(weave) ? (
                      <span className="wv-row__hint">
                        <Icon name="ph:magnifying-glass" aria-hidden />
                        <span>{hintFor(weave)}</span>
                      </span>
                    ) : null}
                    {weave.degradedSurfaces.length > 0 ? (
                      <span className="wv-row__warn">
                        <Icon name="ph:warning" aria-hidden />
                        <span>read-only until repair: {weave.degradedSurfaces.join(", ")}</span>
                      </span>
                    ) : null}
                  </CovenButton>
                </ListRow>
              );
            })}
          </ul>
        )}
      </div>

      {/* The exact time is on hover and in every trace, with the source cursor;
          the footer only says how old this observation is, on one line. */}
      <p className="wv-footmeta">
        observed <RelativeTime iso={meta.observedAt} now={now} fallback="at an unknown time" /> ·{" "}
        {meta.adapter}
      </p>
    </section>
    </aside>
  );
}
