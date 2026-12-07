"use client";

import "@/styles/calendar.css";
/**
 * How much of a projection is trustworthy per day. Passed alongside the runs so
 * a cell can say its count is a floor rather than a total (cave-fdcd4).
 */
type ProjectionCompleteness = Pick<CronProjection, "truncated" | "completeThroughMs">;

import {
  RUN_DENSITY_MAX_LEVEL,
  clusterLabel,
  dayProjectionIsPartial,
  clusterRunsByMinute,
  runCountLabel,
  runCountOn,
  runDensityBands,
} from "@/lib/calendar-run-density";

import { createContext, useCallback, useContext, useId, useMemo, useState, useRef, useEffect, type SetStateAction } from "react";
import type { InboxItem } from "@/lib/cave-inbox";
import { useResolvedFamiliars } from "@/lib/familiar-resolve";
import { familiarAccent } from "@/lib/familiar-color";
import { Icon } from "@/lib/icon";
import { formatClock, formatDate } from "@/lib/datetime-format";
import { useRovingTabIndex } from "@/lib/use-roving-tabindex";
import { useFocusTrap } from "@/lib/use-focus-trap";
import { useAnnouncer } from "@/components/ui/live-region";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { CalendarPlanningRail } from "./calendar-planning-rail";
import { SurfaceFocusButton, useSurfaceExpanded } from "./ui/surface-focus";
import "@/styles/calendar-page.css";
import { RubberSegment } from "@/components/ui/rubber-segment";
import { type TabItem } from "@/components/ui/tabs";
import { SnoozeMenu } from "@/components/snooze-menu";
import { Popover, PopoverBody, PopoverItem } from "@/components/ui/popover";
import { calendarSlot, isAllDay, itemDate, packEventColumnsWithOverflow, WEEK_MAX_LANES, DAY_MAX_LANES, type PlacedOverflow } from "@/lib/calendar-layout";
import { familiarInScope } from "@/lib/familiar-multiselect";
import {
  projectCronRuns,
  projectionSummary,
  type CronProjection,
  type ProjectedCronRun,
} from "@/lib/calendar-cron-projection";
import type { CodexAutomation } from "@/lib/codex-automations-types";
import { readSurfaceResource } from "@/lib/surface-warmup-registry";
import { usePausablePoll } from "@/lib/use-pausable-poll";
import { useSurfacePreference } from "@/lib/surface-preferences";
import { surfacePreferenceSpecs } from "@/lib/surface-preference-specs";
import {
  AgendaDeadlineRow,
  calendarAgendaEntries,
  deadlineDate,
  calendarEntryKey,
  type CalendarAgendaEntry,
  FamiliarColorContext,
  FamiliarNameContext,
  ItemChip,
  addDays,
  agendaDayLabel,
  defaultEntryFireAt,
  fmtDateHeading,
  fmtHourLabel,
  fmtTime,
  isSameDay,
  platformIcon,
  relDayWord,
  startOfDay,
  startOfMonth,
  startOfWeek,
  urgencyColor,
  urgencyLabel,
  useFamiliarAccent,
  useFamiliarName,
  useNow,
  MONTHS,
  WEEKDAYS,
  type CalendarDeadline,
  type Props,
  type ViewMode,
} from "./calendar-view-primitives";

export type { CalendarDeadline } from "./calendar-view-primitives";


// ─── Agenda view ──────────────────────────────────────────────────────────────

/**
 * Views that render projected cron runs.
 *
 * Membership is a promise that the view DRAWS them — the footer note and the
 * "routine runs" toggle both key off this, so adding a view here without a
 * renderer makes the surface claim a projection it does not show.
 */
const PROJECTING_VIEWS = new Set<ViewMode>(["agenda", "day", "week", "month"]);

const RoutineContext = createContext<Props["onOpenRoutine"]>(undefined);

function RoutineMarker({ runs, minutes }: { runs: ProjectedCronRun[]; minutes: number }) {
  const openRoutine = useContext(RoutineContext);
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const first = runs[0];
  const label = clusterLabel({ minutes, runs });
  return <div className="cal-run-mark" style={{ top: minutes / 60 * HOUR_HEIGHT }}>
    <Button ref={trigger} size="xs" variant="ghost" className="calendar-run-trigger" data-calendar-event="true"
      data-calendar-keys={runs.map(run => calendarEntryKey("Projected run", run.automationId, run.atIso)).join(" ")}
      aria-label={`Projected run, ${runs.map(run => run.name).join(", ")}, ${fmtTime(first.atIso)}`}
      onClick={event => {
        event.stopPropagation();
        if (runs.length === 1) openRoutine?.(first.automationId);
        else setOpen(true);
      }}>
      <span aria-hidden className="cal-run-mark__dot" /><span className="cal-run-mark__label">{label}</span>
    </Button>
    <span aria-hidden className="cal-run-mark__tick" />
    <Popover open={open} onOpenChange={setOpen} anchorRef={trigger} ariaLabel="Projected routines">
      <PopoverBody role="menu" ariaLabel="Projected routines">
        {runs.map(run => <PopoverItem key={run.automationId + run.atIso} onSelect={() => { setOpen(false); openRoutine?.(run.automationId); }}>{run.name}</PopoverItem>)}
      </PopoverBody>
    </Popover>
  </div>;
}

function AgendaView({
  incomplete = false,
  items,
  itemsLoadFailed = false,
  onRetryItems,
  deadlines,
  projectedRuns,
  anchor,
  onAddEntry,
  onOpenItem,
  onOpenDeadline,
}: {
  items: InboxItem[];
  incomplete?: boolean;
  itemsLoadFailed?: boolean;
  onRetryItems?: () => void;
  deadlines?: CalendarDeadline[];
  /** Cron occurrences projected onto this window — see calendar-cron-projection. */
  projectedRuns?: readonly ProjectedCronRun[];
  anchor: Date;
  onAddEntry?: (defaults?: { fireAt?: string; title?: string; whenText?: string }) => void;
  onOpenItem?: (item: InboxItem) => void;
  onOpenDeadline?: (id: string) => void;
}) {
  const openRoutine = useContext(RoutineContext);
  const [showPast, setShowPast] = useState(false);
  const now = useNow();

  const entries = useMemo(() => calendarAgendaEntries(items, deadlines, projectedRuns), [items, deadlines, projectedRuns]);
  const dayStart = startOfDay(anchor).getTime();
  const pastCount = entries.filter(entry => entry.date.getTime() < dayStart).length;
  const groups = useMemo(() => {
    const days = new Map<number, { date: Date; entries: CalendarAgendaEntry[] }>();
    for (const entry of entries) {
      const date = startOfDay(entry.date);
      if (!showPast && date.getTime() < dayStart) continue;
      const group = days.get(+date) ?? { date, entries: [] };
      group.entries.push(entry);
      days.set(+date, group);
    }
    return [...days.values()];
  }, [entries, dayStart, showPast]);

  // The single soonest still-pending item — highlighted as "Next" so the agenda
  // answers "what's up next" without the user scanning for it.
  const nextId = useMemo(() => {
    if (!now) return null;
    const t = now.getTime();
    let best: { id: string; ms: number } | null = null;
    for (const it of items) {
      if (it.status === "done" || it.status === "dismissed") continue;
      const d = itemDate(it);
      if (!d || d.getTime() < t) continue;
      if (!best || d.getTime() < best.ms) best = { id: it.id, ms: d.getTime() };
    }
    return best?.id ?? null;
  }, [items, now]);

  if (groups.length === 0) {
    return (
      <div className="flex min-h-[220px] flex-1 flex-col items-center justify-center gap-3 px-4 py-12 text-center text-sm text-[var(--text-muted)]">
        <Icon name="ph:calendar-blank" width={32} className="text-[var(--text-muted)]" />
        {itemsLoadFailed ? (
          <>
            <div role="alert">Couldn't load reminders.</div>
            {onRetryItems ? (
              <Button size="sm" onClick={onRetryItems} className="calendar-empty-action" aria-label="Retry loading reminders">
                Retry
              </Button>
            ) : null}
          </>
        ) : (
          <div>{incomplete ? "No entries from available sources." : "Nothing upcoming."}</div>
        )}
        {pastCount > 0 && !showPast ? (
          <Button
            size="sm"
            onClick={() => setShowPast(true)}
            className="calendar-empty-action"
          >
            Show {pastCount} past item{pastCount !== 1 ? "s" : ""}
          </Button>
        ) : null}
        {onAddEntry ? (
          <Button
            size="sm"
            leadingIcon="ph:plus"
            onClick={() => onAddEntry({ fireAt: defaultEntryFireAt(anchor) })}
            className="calendar-empty-action"
            title="Creates a scheduled reminder (an inbox item) — board tasks get due dates on the Tasks surface"
          >
            Add reminder
          </Button>
        ) : null}
      </div>
    );
  }

  return (
    <div className="cal-agenda-scroll flex flex-col overflow-y-auto px-3 py-3 sm:px-5">
      {showPast ? (
        <div className="mb-1 flex justify-end">
          <Button
            variant="ghost"
            size="xs"
            onClick={() => setShowPast(false)}
            className="calendar-empty-action"
          >
            Hide past
          </Button>
        </div>
      ) : pastCount > 0 ? (
        // Past items must stay reachable when upcoming groups exist too — not
        // only from the empty state.
        <div className="mb-1 flex justify-end">
          <Button
            variant="ghost"
            size="xs"
            onClick={() => setShowPast(true)}
            className="calendar-empty-action"
          >
            Show {pastCount} past item{pastCount !== 1 ? "s" : ""}
          </Button>
        </div>
      ) : null}
      {groups.map(({ date, entries: dayEntries }) => {
        const total = dayEntries.length;
        const isToday = !!now && isSameDay(date, now);
        const relWord = now ? relDayWord(date, now) : null;
        return (
        <div key={date.toISOString()} className={`cal-agenda-group${isToday ? " is-today" : ""}`}>
          <div className="cal-agenda-dayhead">
            <span className="cal-agenda-datebadge" aria-hidden>
              <span className="cal-agenda-dow">{WEEKDAYS[date.getDay()]}</span>
              <span className="cal-agenda-dnum">{date.getDate()}</span>
            </span>
            <span className="cal-agenda-daylabel">
              <span className="cal-agenda-daylabel-main">
                {now ? agendaDayLabel(date, now) : fmtDateHeading(date)}
              </span>
              {relWord ? (
                <span className="cal-agenda-daylabel-sub">{MONTHS[date.getMonth()]} {date.getDate()}, {date.getFullYear()}</span>
              ) : null}
            </span>
            <span className="cal-agenda-count" title={`${total} item${total !== 1 ? "s" : ""}`}>{total}</span>
          </div>
          <div className="cal-agenda-list">
            {dayEntries.map(entry => {
              if (entry.kind === "Deadline") {
                return <AgendaDeadlineRow key={entry.key} deadline={entry.item} onOpen={onOpenDeadline} />;
              }
              if (entry.kind === "Reminder") {
                const item = entry.item;
                return <ItemChip key={entry.key} item={item} isNext={item.id === nextId} now={now} onClick={() => onOpenItem?.(item)} />;
              }
              const run = entry.item;
              return <Button key={entry.key} variant="ghost" size="sm" className="cal-agenda-run" onClick={() => openRoutine?.(run.automationId)}>
                <time className="cal-agenda-run__time" dateTime={run.atIso}>{formatClock(run.atIso)}</time>
                <Icon name="ph:repeat" width={14} aria-hidden />
                <span className="cal-agenda-run__name">{run.name}</span>
                <span className="cal-agenda-run__kind">Projected run</span>
              </Button>;
            })}
          </div>
        </div>
        );
      })}
    </div>
  );
}

// ─── All-day strip ───────────────────────────────────────────────────────────

const MAX_ALLDAY_VISIBLE = 3;

/**
 * Per-day cron density for the Week view.
 *
 * Week uses a scrolling 24h TimeGrid, so it cannot pin a summary to the bottom
 * of a day column the way the frame's simpler column list does. This is the
 * same idea in this layout's terms: a fixed band, aligned to the day columns,
 * that answers WHEN a day's load falls rather than listing it.
 *
 * Six four-hour bands rather than a per-run marker, deliberately. Seven columns
 * of individual ticks is noise at this width, and the frame chose the strip for
 * exactly that reason. Day view still draws each run individually, where there
 * is room for it.
 */
function RunDensityStrip({
  columns,
  onOpenDay,
  projectionCompleteness,
}: {
  columns: { date: Date; runs: readonly ProjectedCronRun[] }[];
  onOpenDay?: (day: Date) => void;
  projectionCompleteness?: ProjectionCompleteness;
}) {
  // Nothing projected anywhere in the week — draw no band at all rather than a
  // row of empty axes, which would read as "measured zero" instead of "off".
  if (!columns.some((c) => c.runs.length > 0)) return null;

  return (
    <div className="flex shrink-0 overflow-x-auto border-b border-[var(--border-hairline)] bg-[var(--bg-panel)]">
      <div className="sticky left-0 z-10 flex w-12 shrink-0 items-center justify-end border-r border-[var(--border-hairline)] bg-[var(--bg-panel)] py-1 pr-1.5">
        <span className="text-[length:var(--text-2xs)] uppercase tracking-wider text-[var(--text-secondary)] leading-tight text-right">
          Routine
          <br />
          runs
        </span>
      </div>
      {/* Sized to the column count, following AllDayStrip: Week needs the wide
          minimum to stay readable across seven days, but stretching it across
          Day's single column would spread six bands over 560px. */}
      <div
        className={`flex flex-1 divide-x divide-[var(--border-hairline)] ${
          columns.length > 1 ? "min-w-[560px]" : "min-w-[180px]"
        }`}
      >
        {columns.map((col, i) => {
          const bands = runDensityBands(col.runs, col.date);
          const count = runCountOn(col.runs, col.date);
          const partial = projectionCompleteness
            ? dayProjectionIsPartial(projectionCompleteness, col.date)
            : false;
          const label = runCountLabel(count, "routine runs", partial);
          if (!label) return <div key={i} className="flex-1 min-w-[80px] max-w-[320px] p-1" />;
          const Cell = onOpenDay ? "button" : "div";
          return (
            // Capped, not just min-width'd. A single-column strip is `flex-1`
            // inside a full-width row, so in Day it stretched to 1366px and the
            // six bands became long horizontal BARS — which reads as a timeline
            // being filled rather than a histogram of when the load falls. The
            // cap keeps Day's cell the same chart Week draws; Week's columns
            // never approach it.
            <div key={i} className="flex-1 min-w-[80px] max-w-[320px] p-1">
              <Cell
                {...(onOpenDay
                  ? {
                      type: "button" as const,
                      onClick: () => onOpenDay(col.date),
                      "aria-label": partial
                        ? `at least ${count} routine runs on ${fmtDateHeading(col.date)}, projection truncated — open day`
                        : `${label} on ${fmtDateHeading(col.date)} — open day`,
                    }
                  : {})}
                className={`cal-run-density ${onOpenDay ? "cal-run-density--action focus-ring" : ""}`}
              >
                <span className="cal-run-density__bands">
                  {bands.map((b) => (
                    <span
                      key={b.startHour}
                      role="img"
                      aria-label={b.label}
                      title={b.label}
                      data-level={b.level}
                      className="cal-run-density__band"
                    />
                  ))}
                </span>
                <span aria-hidden className="cal-run-density__axis">
                  <span>00</span>
                  <span>12</span>
                  <span>20</span>
                </span>
                <span aria-hidden className="cal-run-density__label">{label}</span>
              </Cell>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function AllDayStrip({
  columns,
  onOpenItem,
  onMore,
  maxVisible = MAX_ALLDAY_VISIBLE,
}: {
  columns: { date: Date; items: InboxItem[] }[];
  onOpenItem?: (item: InboxItem) => void;
  /** Reveal a column's overflow items (jump to that day). Omit when uncapped. */
  onMore?: (day: Date) => void;
  /** Per-column cap before "+N more". Infinity = show every item (Day view). */
  maxVisible?: number;
}) {
  return (
    <div className="flex shrink-0 overflow-x-auto border-b border-[var(--border-hairline)] bg-[var(--bg-panel)]">
      {/* Label */}
      <div className="sticky left-0 z-10 flex w-12 shrink-0 items-center justify-end border-r border-[var(--border-hairline)] bg-[var(--bg-panel)] py-1 pr-1.5">
        <span className="text-[length:var(--text-2xs)] uppercase tracking-wider text-[var(--text-secondary)] leading-tight text-right">
          All
          <br />
          day
        </span>
      </div>
      {/* Per-column chips */}
      <div
        className={`flex flex-1 divide-x divide-[var(--border-hairline)] ${
          columns.length > 1 ? "min-w-[560px]" : "min-w-[180px]"
        }`}
      >
        {columns.map((col, i) => {
          const cap = Number.isFinite(maxVisible) ? maxVisible : col.items.length;
          return (
          <div key={i} className="flex-1 min-w-[80px] flex flex-col gap-0.5 p-1">
            {col.items.slice(0, cap).map((item) => (
              <button
                key={item.id}
                data-calendar-keys={calendarEntryKey("Reminder", item.id)}
                onClick={() => onOpenItem?.(item)}
                title={item.title}
                className="focus-ring-inset flex items-center gap-1 rounded px-1.5 py-0.5 text-[length:var(--text-2xs)] bg-[var(--accent-presence)]/15 border border-[var(--accent-presence)]/30 hover:bg-[var(--accent-presence)]/25 transition-colors w-full text-left truncate"
              >
                <span role="img" aria-label={urgencyLabel(item)} title={urgencyLabel(item)} className={`h-1.5 w-1.5 shrink-0 rounded-full ${urgencyColor(item)}`} />
                <span className="truncate text-[var(--text-primary)]">{item.title}</span>
              </button>
            ))}
            {col.items.length > cap && (
              <button
                onClick={() => onMore?.(col.date)}
                className="focus-ring-inset text-[length:var(--text-2xs)] text-[var(--text-muted)] px-1 hover:text-[var(--accent-presence)] transition-colors text-left w-full"
                title={`${col.items.length - cap} more — click to open the day`}
              >
                +{col.items.length - cap} more
              </button>
            )}
          </div>
          );
        })}
      </div>
    </div>
  );
}

/** Parse a board deadline date ("YYYY-MM-DD") as LOCAL midnight so it lands on
 *  the intended calendar day regardless of timezone. */
function DeadlineChip({
  deadline,
  onOpen,
  size = "sm",
  tabIndex,
}: {
  tabIndex?: number;
  deadline: CalendarDeadline;
  onOpen?: (id: string) => void;
  size?: "sm" | "xs";
}) {
  const done = deadline.status === "done";
  const accent = useFamiliarAccent(deadline.familiarId);
  const familiarName = useFamiliarName(deadline.familiarId);
  return (
    <button
      type="button"
      data-calendar-deadline="true"
      data-calendar-keys={calendarEntryKey("Deadline", deadline.id)}
      tabIndex={tabIndex}
      onClick={(e) => {
        e.stopPropagation();
        onOpen?.(deadline.id);
      }}
      aria-label={`${deadline.title}, task deadline${done ? ", done" : ""}${familiarName ? `, ${familiarName}` : ""}`}
      title={`${deadline.title} — task deadline${familiarName ? ` — ${familiarName}` : ""}`}
      style={accent ? { borderLeftColor: accent, borderLeftWidth: 3 } : undefined}
      className={`focus-ring-inset flex w-full items-center gap-1 truncate rounded border border-[var(--color-warning)]/35 bg-[var(--color-warning)]/12 px-1.5 py-0.5 text-left transition-colors hover:bg-[var(--color-warning)]/20 ${size === "xs" ? "text-[length:var(--text-2xs)]" : "text-[length:var(--text-2xs)]"}`}
    >
      <Icon name="ph:clock-countdown" width={size === "xs" ? 9 : 11} className="shrink-0 text-[var(--color-warning)]" aria-hidden />
      <span className={`truncate text-[var(--text-primary)] ${done ? "line-through opacity-70" : ""}`}>{deadline.title}</span>
    </button>
  );
}

const MAX_DEADLINES_VISIBLE = 3;

function DeadlineStrip({
  columns,
  onOpen,
  onMore,
}: {
  columns: { date: Date; deadlines: CalendarDeadline[] }[];
  onOpen?: (id: string) => void;
  onMore?: (day: Date) => void;
}) {
  if (columns.every((c) => c.deadlines.length === 0)) return null;
  const multi = columns.length > 1;
  return (
    <div className="flex shrink-0 overflow-x-auto border-b border-[var(--border-hairline)] bg-[var(--bg-panel)]">
      <div className="sticky left-0 z-10 flex w-12 shrink-0 items-center justify-end border-r border-[var(--border-hairline)] bg-[var(--bg-panel)] py-1 pr-1.5">
        <span
          className="text-[length:var(--text-2xs)] uppercase tracking-wider text-[var(--text-secondary)] leading-tight text-right"
          title="Task due dates from Tasks — separate from your scheduled reminders below"
        >
          Due
        </span>
      </div>
      <div
        className={`flex flex-1 divide-x divide-[var(--border-hairline)] ${
          multi ? "min-w-[560px]" : "min-w-[180px]"
        }`}
      >
        {columns.map((col, i) => {
          const cap = multi ? MAX_DEADLINES_VISIBLE : col.deadlines.length;
          return (
            <div key={i} className="flex-1 min-w-[80px] flex flex-col gap-0.5 p-1">
              {col.deadlines.slice(0, cap).map((d) => (
                <DeadlineChip key={d.id} deadline={d} onOpen={onOpen} size="xs" />
              ))}
              {col.deadlines.length > cap && (
                <button
                  onClick={() => onMore?.(col.date)}
                  className="focus-ring-inset text-[length:var(--text-2xs)] text-[var(--text-muted)] px-1 hover:text-[var(--color-warning)] transition-colors text-left w-full"
                  title={`${col.deadlines.length - cap} more deadlines`}
                >
                  +{col.deadlines.length - cap} more
                </button>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}



// ─── TimeGrid ─────────────────────────────────────────────────────────────────

const HOURS = Array.from({ length: 24 }, (_, i) => i);
const HOUR_HEIGHT = 56;
// The last grid slot starts at 23:45. An explicit 00:00 is a timed reminder.
const SNAP_MIN = 15;
const clampTimedMinutes = (minutes: number) => Math.min(24 * 60 - SNAP_MIN, Math.max(0, minutes));

function TimeGrid({
  columns,
  onOpenItem,
  onAddEntry,
  onReschedule,
  highlightTodayColumn = false,
  maxLanes = WEEK_MAX_LANES,
}: {
  columns: { label: string; date: Date; items: InboxItem[]; projectedRuns?: readonly ProjectedCronRun[] }[];
  onOpenItem?: (item: InboxItem) => void;
  onAddEntry?: (defaults?: { fireAt?: string; title?: string; whenText?: string }) => void;
  onReschedule?: (id: string, fireAtIso: string) => void;
  /** Lane cap before concurrent events roll up into a "+N" pill. */
  maxLanes?: number;
  highlightTodayColumn?: boolean;
}) {
  // Read the per-familiar accent fn once (events render in a loop, so we can't
  // call the hook per item).
  const accentFor = useContext(FamiliarColorContext);
  const nameFor = useContext(FamiliarNameContext);
  // Reschedules (drag drop + Alt+↑/↓) move the event silently for AT users
  // otherwise — confirm the new time through the shared live region.
  const { announce } = useAnnouncer();
  // Tracks the in-flight drag: the item id + where in the block it was grabbed,
  // so the drop snaps the block's start (not the cursor) to the new time.
  const dragRef = useRef<{ id: string; grabY: number } | null>(null);
  const nowRef = useRef<HTMLDivElement>(null);
  const gridRef = useRef<HTMLDivElement | null>(null);
  const now = useNow();
  const scrolledRef = useRef(false);

  // Center the grid on the current time once it's known (after mount, since
  // `now` is null on the server / first paint). Latched so it never fights a
  // later manual scroll or the per-minute tick.
  useEffect(() => {
    if (now && !scrolledRef.current && nowRef.current) {
      const grid = gridRef.current;
      if (!grid) return;
      const times = columns.flatMap(column => column.items.map(itemDate)).filter((time): time is Date => time !== null);
      const first = times.reduce((hour, time) => Math.min(hour, time.getHours()), 24);
      if (times.length && now.getHours() < first - 2) grid.scrollTop = Math.max(0, first - 1) * HOUR_HEIGHT;
      else grid.scrollTop = Math.max(0, nowRef.current.offsetTop - grid.clientHeight / 2);
      scrolledRef.current = true;
    }
  }, [now, columns]);

  useRovingTabIndex({
    containerRef: gridRef,
    itemSelector: '[data-calendar-event="true"]',
    orientation: "vertical",
  });

  // Lane-pack each column once per columns change rather than on every render
  // (a drag re-renders the grid continuously).
  const packedColumns = useMemo(
    () => columns.map((c) => packEventColumnsWithOverflow(c.items, maxLanes)),
    [columns, maxLanes],
  );

  // One popover serves every "+N" pill: clicking a pill anchors the popover to
  // that pill and lists its rolled-up events.
  const [overflowOpen, setOverflowOpen] = useState<{ colIdx: number; overflow: PlacedOverflow } | null>(null);
  const overflowAnchorRef = useRef<HTMLElement | null>(null);

  const totalHeight = 24 * HOUR_HEIGHT;
  const nowTop = now ? ((now.getHours() * 60 + now.getMinutes()) / 60) * HOUR_HEIGHT : 0;

  return (
    <div ref={gridRef} className="flex flex-1 overflow-auto">
      {/* Time axis */}
      <div
        className="sticky left-0 z-20 w-12 shrink-0 border-r border-[var(--border-hairline)] bg-[var(--bg-base)] relative"
        style={{ height: totalHeight }}
      >
        {HOURS.map((h) => (
          <div
            key={h}
            className="absolute right-2 text-[length:var(--text-2xs)] text-[var(--text-muted)] pt-0.5"
            style={{ top: h * HOUR_HEIGHT }}
          >
            {fmtHourLabel(h)}
          </div>
        ))}
      </div>

      {/* Columns */}
      <div
        className={`flex flex-1 divide-x divide-[var(--border-hairline)] ${
          columns.length > 1 ? "min-w-[560px]" : "min-w-[220px]"
        }`}
      >
        {columns.map((col, ci) => (
          <div
            key={ci}
            data-current-day-column={highlightTodayColumn && now && isSameDay(col.date, now) || undefined}
            className={`flex-1 relative min-w-[80px] ${onAddEntry ? "cursor-pointer" : ""}`}
            style={{ height: totalHeight }}
            title={onAddEntry ? "Click an empty slot to add an event" : undefined}
            onClick={
              onAddEntry
                ? (e) => {
                    // Clicking an existing event opens it; only empty slots create.
                    if ((e.target as HTMLElement).closest("[data-calendar-event]")) return;
                    const rect = e.currentTarget.getBoundingClientRect();
                    const minutes = Math.floor((e.clientY - rect.top) / HOUR_HEIGHT * 4) * 15;
                    const slot = new Date(col.date);
                    slot.setHours(0, clampTimedMinutes(minutes), 0, 0);
                    onAddEntry({ fireAt: slot.toISOString() });
                  }
                : undefined
            }
            onDragOver={
              onReschedule
                ? (e) => {
                    e.preventDefault();
                    e.dataTransfer.dropEffect = "move";
                  }
                : undefined
            }
            onDrop={
              onReschedule
                ? (e) => {
                    e.preventDefault();
                    const drag = dragRef.current;
                    dragRef.current = null;
                    if (!drag) return;
                    const rect = e.currentTarget.getBoundingClientRect();
                    // Snap the block's start to the nearest 15 minutes at the drop.
                    const topPx = e.clientY - rect.top - drag.grabY;
                    const minutes = clampTimedMinutes(Math.round((topPx / HOUR_HEIGHT) * 4) * 15);
                    const dragged = columns.flatMap((column) => column.items).find((item) => item.id === drag.id);
                    const slot = calendarSlot(col.date, minutes, dragged && itemDate(dragged));
                    onReschedule(drag.id, slot.toISOString());
                    announce(`Rescheduled "${dragged?.title ?? "event"}" to ${col.label}, ${fmtTime(slot.toISOString())}`);
                  }
                : undefined
            }
          >
            {/* Hour lines */}
            {HOURS.map((h) => (
              <div
                key={h}
                className="absolute left-0 right-0 border-t border-[var(--border-hairline)]"
                style={{ top: h * HOUR_HEIGHT }}
              />
            ))}

            {/* Projected cron runs — a forecast, not a scheduled item.
                Drawn as instants rather than blocks because a cron fires at a
                point in time and AutomationRunRecord records no duration; a
                block would imply one. Outside the lane packer for the same
                reason, so a forecast never displaces a real event. */}
            {clusterRunsByMinute(col.projectedRuns ?? [], col.date).map(cluster => (
              <RoutineMarker key={cluster.minutes} minutes={cluster.minutes} runs={cluster.runs} />
            ))}

            {/* Current time indicator (today's column only, once `now` resolves) */}
            {now && isSameDay(col.date, now) && (
              <div
                ref={nowRef}
                className="absolute left-0 right-0 flex items-center z-10"
                style={{ top: nowTop }}
              >
                <span className="sr-only">Current time, {fmtTime(now.toISOString())}</span>
                <div className="h-2 w-2 rounded-full bg-[var(--accent-presence)] -ml-1 shrink-0" aria-hidden />
                <div className="flex-1 h-px bg-[var(--accent-presence)]" aria-hidden />
              </div>
            )}

            {/* Items — lane-packed so overlaps sit side by side */}
            {packedColumns[ci].events.map((ev) => {
              const widthPct = 100 / ev.lanes;
              const leftPct = ev.lane * widthPct;
              const height = Math.max(1, ((ev.end - ev.start) / 60) * HOUR_HEIGHT - 2);
              const done = ev.item.status === "done";
              const familiarName = nameFor(ev.item.familiarId);
              return (
                <button
                  key={ev.item.id}
                  data-calendar-keys={calendarEntryKey("Reminder", ev.item.id)}
                  type="button"
                  data-calendar-event="true"
                  draggable={Boolean(onReschedule)}
                  onDragStart={
                    onReschedule
                      ? (e) => {
                          dragRef.current = {
                            id: ev.item.id,
                            grabY: e.clientY - e.currentTarget.getBoundingClientRect().top,
                          };
                          e.dataTransfer.effectAllowed = "move";
                        }
                      : undefined
                  }
                  onClick={() => onOpenItem?.(ev.item)}
                  onKeyDown={
                    onReschedule
                      ? (e) => {
                          // Keyboard reschedule (drag is mouse-only): Alt+↑/↓
                          // nudges the start ±15 min, Alt+Shift+↑/↓ by an hour.
                          // Plain ↑/↓ stay with the roving focus nav.
                          if (!e.altKey || (e.key !== "ArrowUp" && e.key !== "ArrowDown")) return;
                          e.preventDefault();
                          const step = (e.shiftKey ? 60 : 15) * (e.key === "ArrowDown" ? 1 : -1);
                          const minutes = clampTimedMinutes(ev.start + step);
                          if (minutes === ev.start) return;
                          const slot = calendarSlot(col.date, minutes, itemDate(ev.item));
                          onReschedule(ev.item.id, slot.toISOString());
                          announce(`Rescheduled "${ev.item.title}" to ${fmtTime(slot.toISOString())}`);
                        }
                      : undefined
                  }
                  aria-label={`${fmtTime((ev.item.fireAt ?? ev.item.firedAt)!)}, ${ev.item.title}${done ? ", done" : ""}${familiarName ? `, ${familiarName}` : ""}`}
                  title={`${familiarName ? `${ev.item.title} — ${familiarName}` : ev.item.title}${onReschedule ? " — drag, or Alt+↑/↓, to reschedule" : ""}`}
                  className={`focus-ring-inset absolute flex items-center gap-1 rounded px-1.5 py-0.5 text-left text-[length:var(--text-2xs)] border transition-colors overflow-hidden ${
                    done
                      ? "border-[var(--border-hairline)] bg-[var(--bg-raised)] opacity-60"
                      : "border-[var(--accent-presence)]/30 bg-[var(--accent-presence)]/15 hover:bg-[var(--accent-presence)]/25"
                  }`}
                  style={{
                    top: (ev.start / 60) * HOUR_HEIGHT + 1,
                    height,
                    left: `calc(${leftPct}% + 1px)`,
                    width: `calc(${widthPct}% - 2px)`,
                    ...(accentFor(ev.item.familiarId) && !done
                      ? { borderLeftColor: accentFor(ev.item.familiarId) as string, borderLeftWidth: 3 }
                      : null),
                  }}
                >
                  {done
                    ? <Icon name="ph:check" width={9} className="shrink-0 text-[var(--text-muted)]" />
                    : <span role="img" aria-label={urgencyLabel(ev.item)} title={urgencyLabel(ev.item)} className={`inline-block h-1.5 w-1.5 shrink-0 rounded-full ${urgencyColor(ev.item)}`} />}
                  <span className="calendar-event-text"><strong className={done ? "line-through" : ""}>{ev.item.title}</strong><time>{fmtTime((ev.item.fireAt ?? ev.item.firedAt)!)}</time></span>
                </button>
              );
            })}

            {/* "+N" rollup pills — concurrent events beyond the lane cap */}
            {packedColumns[ci].overflows.map((ov, oi) => {
              const widthPct = 100 / ov.lanes;
              const leftPct = ov.lane * widthPct;
              const height = Math.max(18, ((ov.end - ov.start) / 60) * HOUR_HEIGHT - 2);
              const open = overflowOpen?.colIdx === ci && overflowOpen.overflow === ov;
              return (
                <button
                  key={`ov-${oi}`}
                  type="button"
                  data-calendar-keys={ov.items.map(item => calendarEntryKey("Reminder", item.id)).join(" ")}
                  data-calendar-event="true"
                  aria-haspopup="menu"
                  aria-expanded={open}
                  aria-label={`${ov.items.length} more events from ${fmtTime(minutesToIso(col.date, ov.start))}`}
                  title={`${ov.items.length} more events — click to list`}
                  onClick={(e) => {
                    e.stopPropagation();
                    overflowAnchorRef.current = e.currentTarget;
                    setOverflowOpen(open ? null : { colIdx: ci, overflow: ov });
                  }}
                  className="focus-ring-inset absolute flex items-center justify-center rounded border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-1 text-[length:var(--text-2xs)] font-semibold tabular-nums text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                  style={{
                    top: (ov.start / 60) * HOUR_HEIGHT + 1,
                    height,
                    left: `calc(${leftPct}% + 1px)`,
                    width: `calc(${widthPct}% - 2px)`,
                  }}
                >
                  +{ov.items.length}
                </button>
              );
            })}
          </div>
        ))}
      </div>

      {/* One shared popover lists whichever "+N" pill is open */}
      <Popover
        open={overflowOpen !== null}
        onOpenChange={(next) => { if (!next) setOverflowOpen(null); }}
        anchorRef={overflowAnchorRef}
        placement="bottom-start"
        minWidth={220}
        ariaLabel="More events"
      >
        <PopoverBody role="menu" ariaLabel="More events">
          {(overflowOpen?.overflow.items ?? []).map((item) => {
            const iso = item.fireAt ?? item.firedAt;
            return (
              <PopoverItem
                key={item.id}
                onSelect={() => {
                  setOverflowOpen(null);
                  onOpenItem?.(item);
                }}
                title={item.title}
              >
                <span className="tabular-nums text-[var(--text-muted)]">{iso ? fmtTime(iso) : ""}</span>
                {" "}
                {item.title}
              </PopoverItem>
            );
          })}
        </PopoverBody>
      </Popover>
    </div>
  );
}

/** ISO timestamp for a minutes-from-midnight offset on a given day. */
function minutesToIso(day: Date, minutes: number): string {
  const d = new Date(day);
  d.setHours(0, minutes, 0, 0);
  return d.toISOString();
}

// ─── Day view ─────────────────────────────────────────────────────────────────

function DayView({
  items,
  deadlines,
  projectedRuns,
  anchor,
  onAddEntry,
  onOpenItem,
  onReschedule,
  onOpenDeadline,
}: {
  items: InboxItem[];
  deadlines?: CalendarDeadline[];
  /** Cron occurrences projected onto this day — see calendar-cron-projection. */
  projectedRuns?: readonly ProjectedCronRun[];
  anchor: Date;
  onAddEntry?: (defaults?: { fireAt?: string; title?: string; whenText?: string }) => void;
  onOpenItem?: (item: InboxItem) => void;
  onReschedule?: (id: string, fireAtIso: string) => void;
  onOpenDeadline?: (id: string) => void;
}) {

  const allDayItems = useMemo(
    () => items.filter((it) => {
      const d = itemDate(it);
      return d && isSameDay(d, anchor) && isAllDay(it);
    }),
    [items, anchor]
  );

  const timedItems = useMemo(
    () => items.filter((it) => {
      const d = itemDate(it);
      return d && isSameDay(d, anchor) && !isAllDay(it);
    }),
    [items, anchor]
  );

  const dayDeadlines = useMemo(
    () => (deadlines ?? []).filter((d) => {
      const dd = deadlineDate(d);
      return dd && isSameDay(dd, anchor);
    }),
    [deadlines, anchor],
  );

  // `isToday` is derived inside TimeGrid from its own clock, so the 60s
  // now-tick never invalidates this memo (which would otherwise re-pack the
  // column every minute).
  const dayRuns = useMemo(
    () => (projectedRuns ?? []).filter((r) => {
      const d = new Date(r.atIso);
      return !Number.isNaN(d.getTime()) && isSameDay(d, anchor);
    }),
    [projectedRuns, anchor],
  );

  const columns = useMemo(() => [{
    label: fmtDateHeading(anchor),
    date: anchor,
    items: timedItems,
    projectedRuns: dayRuns,
  }], [anchor, timedItems, dayRuns]);

  return (
    <div className="flex flex-col flex-1 overflow-hidden">
      {/* No heading here (cave-25914). It restated the very date string the
          toolbar directly above already shows, and the relative word it added
          now rides that toolbar label instead. */}
      {/* Task deadlines (read-only, from the board) */}
      {dayDeadlines.length > 0 && (
        <DeadlineStrip
          columns={[{ date: anchor, deadlines: dayDeadlines }]}
          onOpen={onOpenDeadline}
        />
      )}
      {/* All-day strip — single wide column, so show every all-day item. */}
      {allDayItems.length > 0 && (
        <AllDayStrip
          columns={[{ date: anchor, items: allDayItems }]}
          onOpenItem={onOpenItem}
          maxVisible={Infinity}
        />
      )}
      {/* No density band in Day (cave-25914). The band spans the full row while
          the chart inside it is capped at 320px, so in a single-column view it
          spent a whole horizontal band — ahead of the first hour — on one small
          chart with the rest empty. The day's run count moved to the toolbar,
          beside the toggle that produces it. Week keeps its strip: there the
          per-column comparison is the whole point. */}
      {/* Time grid — always rendered for visual parity with Week */}
      <div className="relative flex flex-1 overflow-hidden">
        <TimeGrid columns={columns} onOpenItem={onOpenItem} onAddEntry={onAddEntry} onReschedule={onReschedule} maxLanes={DAY_MAX_LANES} />
      </div>
    </div>
  );
}

// ─── Week view ────────────────────────────────────────────────────────────────

function WeekView({
  items,
  deadlines,
  projectedRuns,
  projectionCompleteness,
  anchor,
  onAddEntry,
  onOpenItem,
  onReschedule,
  onOpenDeadline,
  onOpenDay,
}: {
  items: InboxItem[];
  deadlines?: CalendarDeadline[];
  /** Cron occurrences projected onto this week — see calendar-cron-projection. */
  projectedRuns?: readonly ProjectedCronRun[];
  /** Whether those runs are complete for a given day — see cave-fdcd4. */
  projectionCompleteness?: ProjectionCompleteness;
  anchor: Date;
  onAddEntry?: (defaults?: { fireAt?: string; title?: string; whenText?: string }) => void;
  onOpenItem?: (item: InboxItem) => void;
  onReschedule?: (id: string, fireAtIso: string) => void;
  onOpenDeadline?: (id: string) => void;
  /** Jump to the single-day view (used by all-day overflow). */
  onOpenDay?: (day: Date) => void;
}) {
  const now = useNow();
  // Key the week's day list on the week-start timestamp so the memo below is
  // stable across renders (Array.from + startOfWeek would otherwise mint a new
  // `days` identity every render and defeat the column memoisation).
  const weekStartMs = startOfWeek(anchor).getTime();
  const days = useMemo(
    () => Array.from({ length: 7 }, (_, i) => addDays(new Date(weekStartMs), i)),
    [weekStartMs],
  );

  // `isToday` is derived per-column at render time (here for the header, in
  // TimeGrid for the grid) rather than baked into this memo, so the 60s
  // now-tick doesn't mint a new columns array and force TimeGrid to re-pack
  // every column each minute.
  const columns = useMemo(() => {
    return days.map((day) => ({
      label: `${WEEKDAYS[day.getDay()]} ${day.getDate()}`,
      date: day,
      projectedRuns: projectedRuns?.filter(run => isSameDay(new Date(run.atIso), day)),
      items: items.filter((it) => {
        const d = itemDate(it);
        return d && isSameDay(d, day) && !isAllDay(it);
      }),
    }));
  }, [items, days, projectedRuns]);

  const allDayColumns = useMemo(() => {
    return days.map((day) => ({
      date: day,
      items: items.filter((it) => {
        const d = itemDate(it);
        return d && isSameDay(d, day) && isAllDay(it);
      }),
    }));
  }, [items, days]);

  const densityColumns = useMemo(
    () => days.map((day) => ({ date: day, runs: projectedRuns ?? [] })),
    [days, projectedRuns],
  );

  const deadlineColumns = useMemo(() => {
    return days.map((day) => ({
      date: day,
      deadlines: (deadlines ?? []).filter((d) => {
        const dd = deadlineDate(d);
        return dd && isSameDay(dd, day);
      }),
    }));
  }, [deadlines, days]);


  return (
    <div className="flex flex-col flex-1 overflow-hidden">
      {/* Sticky column headers */}
      <div className="flex shrink-0 overflow-x-auto border-b border-[var(--border-hairline)]">
        {/* Spacer for the time axis */}
        <div className="sticky left-0 z-10 w-12 shrink-0 border-r border-[var(--border-hairline)] bg-[var(--bg-base)]" />
        <div className="flex min-w-[560px] flex-1 divide-x divide-[var(--border-hairline)]">
          {columns.map((col, i) => (
            <div
              key={i}
              aria-current={now && isSameDay(col.date, now) ? "date" : undefined}
              className={`group relative flex-1 min-w-[80px] px-2 py-2 text-center ${
                now && isSameDay(col.date, now) ? "bg-[color-mix(in_oklch,var(--accent-presence)_10%,transparent)]" : ""
              }`}
            >
              {onAddEntry && (
                <button
                  type="button"
                  onClick={() => onAddEntry({ fireAt: defaultEntryFireAt(col.date) })}
                  aria-label={`Add a reminder on ${fmtDateHeading(col.date)}`}
                  title="Add reminder"
                  className="focus-ring absolute right-1 top-1 hidden h-4 w-4 items-center justify-center rounded text-[var(--text-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--accent-presence)] group-hover:flex group-focus-within:flex"
                >
                  <Icon name="ph:plus" width={10} aria-hidden />
                </button>
              )}
              <div className="text-[length:var(--text-2xs)] uppercase tracking-wider text-[var(--text-secondary)]">
                {WEEKDAYS[col.date.getDay()]}
              </div>
              <div
                className={`text-sm font-semibold ${
                  now && isSameDay(col.date, now) ? "text-[var(--accent-presence)]" : "text-[var(--text-primary)]"
                }`}
              >
                {col.date.getDate()}
                {now && isSameDay(col.date, now) && <span className="sr-only">, today</span>}
              </div>
            </div>
          ))}
        </div>
      </div>
      {/* Task deadlines (read-only, from the board) */}
      {deadlineColumns.some((c) => c.deadlines.length > 0) && (
        <DeadlineStrip columns={deadlineColumns} onOpen={onOpenDeadline} />
      )}
      {/* All-day strip — overflow "+N more" opens that day's single-day view. */}
      {allDayColumns.some((c) => c.items.length > 0) && (
        <AllDayStrip columns={allDayColumns} onOpenItem={onOpenItem} onMore={onOpenDay} />
      )}
      {/* Cron density — a forecast band, above the grid so it does not scroll
          away from the columns it describes. Self-guards: renders nothing when
          the week has no projected runs. */}
      {(projectionCompleteness?.truncated || columns.some(column => (column.projectedRuns?.length ?? 0) > 12)) && <RunDensityStrip
        columns={densityColumns}
        onOpenDay={onOpenDay}
        projectionCompleteness={projectionCompleteness}
      />}
      <div className="relative flex flex-1 overflow-hidden">
        <TimeGrid columns={columns} onOpenItem={onOpenItem} onAddEntry={onAddEntry} onReschedule={onReschedule} highlightTodayColumn />
      </div>
    </div>
  );
}

// ─── Month view ───────────────────────────────────────────────────────────────

function MonthView({
  items,
  deadlines,
  projectedRuns,
  projectionCompleteness,
  anchor,
  onOpenItem,
  onDayClick,
  onAddEntry,
  onOpenDeadline,
}: {
  items: InboxItem[];
  deadlines?: CalendarDeadline[];
  /** Cron occurrences projected onto this grid — see calendar-cron-projection. */
  projectedRuns?: readonly ProjectedCronRun[];
  /** Whether those runs are complete for a given day — see cave-fdcd4. */
  projectionCompleteness?: ProjectionCompleteness;
  anchor: Date;
  onOpenItem?: (item: InboxItem) => void;
  onDayClick?: (day: Date) => void;
  onAddEntry?: (opts: { fireAt: string }) => void;
  onOpenDeadline?: (id: string) => void;
}) {
  const accentFor = useContext(FamiliarColorContext);
  const nameFor = useContext(FamiliarNameContext);
  const now = useNow();
  const monthStart = startOfMonth(anchor);
  const gridStart = startOfWeek(monthStart);

  // 6 weeks × 7 days grid
  const cells = Array.from({ length: 42 }, (_, i) => addDays(gridStart, i));
  const weeks = Array.from({ length: 6 }, (_, w) => cells.slice(w * 7, w * 7 + 7));
  const highlightedWeekday = now && cells.some((day) => isSameDay(day, now)) ? now.getDay() : null;

  // 2-D roving focus over the day cells (←/→ = day, ↑/↓ = week), per the
  // WAI-ARIA grid pattern. The tab stop follows the anchor day — the roving
  // default of "first cell" would land on the previous month's tail.
  const openRoutine = useContext(RoutineContext);
  const [moreDay, setMoreDay] = useState<Date | null>(null);
  const moreAnchor = useRef<HTMLElement>(null);
  const gridInstructionsId = useId();
  const [dayList, setDayList] = useState<"overflow" | "runs" | "all">("overflow");
  const originCell = useRef<HTMLElement>(null);
  const showDayItems = (event: React.SyntheticEvent<HTMLElement>, day: Date, list: typeof dayList = "overflow") => {
    setDayList(list);
    event.stopPropagation();
    moreAnchor.current = event.currentTarget;
    originCell.current = event.currentTarget.closest('[role="gridcell"]');
    setMoreDay(day);
  };
  const gridRef = useRef<HTMLDivElement | null>(null);
  const { setActiveIndex } = useRovingTabIndex({
    containerRef: gridRef,
    itemSelector: '[data-month-cell="true"]',
    columns: 7,
  });
  const anchorIndex = cells.findIndex((d) => isSameDay(d, anchor));
  useEffect(() => {
    if (anchorIndex >= 0) setActiveIndex(anchorIndex);
  }, [anchorIndex, setActiveIndex]);

  const byDay = useMemo(() => {
    const map = new Map<string, InboxItem[]>();
    for (const item of items) {
      const d = itemDate(item);
      if (!d) continue;
      const key = startOfDay(d).toISOString();
      if (!map.has(key)) map.set(key, []);
      map.get(key)!.push(item);
    }
    // Show each day's items in chronological order, like the other views (the
    // map preserves feed order, which is otherwise arbitrary).
    for (const list of map.values()) {
      list.sort((a, b) => (itemDate(a)?.getTime() ?? 0) - (itemDate(b)?.getTime() ?? 0));
    }
    return map;
  }, [items]);

  const deadlinesByDay = useMemo(() => {
    const map = new Map<string, CalendarDeadline[]>();
    for (const d of deadlines ?? []) {
      const dd = deadlineDate(d);
      if (!dd) continue;
      const key = startOfDay(dd).toISOString();
      if (!map.has(key)) map.set(key, []);
      map.get(key)!.push(d);
    }
    return map;
  }, [deadlines]);

  const dayKey = moreDay && startOfDay(moreDay).toISOString();
  const listDeadlines = dayKey ? deadlinesByDay.get(dayKey) ?? [] : [];
  const listItems = dayKey ? byDay.get(dayKey) ?? [] : [];
  const hiddenDeadlineStart = dayList === "overflow" ? 2 : 0;
  const hiddenItemStart = dayList === "overflow" ? Math.max(0, 2 - listDeadlines.length) : 0;
  const listRuns = moreDay && dayList !== "overflow" ? (projectedRuns ?? []).filter(run => isSameDay(new Date(run.atIso), moreDay)) : [];

  return (
    <div className="flex flex-1 flex-col overflow-hidden px-2 pb-3 sm:px-4 sm:pb-4">
      <p id={gridInstructionsId} className="sr-only">Use the arrow keys to choose a date. Press F2 for its items or Shift+Enter to open Day.</p>
      {/* Weekday headers */}
      <div className="min-h-0 flex-1 overflow-x-auto">
        <div
          ref={gridRef}
          role="grid"
          aria-describedby={gridInstructionsId}
          aria-label={`${MONTHS[anchor.getMonth()]} ${anchor.getFullYear()}`}
          className="flex h-full min-w-[560px] flex-col"
        >
          <div role="row" className="mb-1 grid grid-cols-7">
            {WEEKDAYS.map((wd) => (
              <div
                key={wd}
                role="columnheader"
                className="py-1 text-center text-[length:var(--text-2xs)] uppercase tracking-wider text-[var(--text-secondary)]"
              >
                {wd}
              </div>
            ))}
          </div>
          {/* Day cells — one row per week (flex-col + gap-px reproduces the
              old grid-rows-6 hairline lattice while giving SRs real rows). */}
          <div role="rowgroup" className="flex flex-1 flex-col gap-px overflow-hidden rounded-lg bg-[var(--border-hairline)]">
            {weeks.map((week, wi) => (
            <div key={wi} role="row" className="grid flex-1 grid-cols-7 gap-px">
            {week.map((day) => {
              const key = startOfDay(day).toISOString();
              const dayItems = byDay.get(key) ?? [];
              const dayDeadlines = deadlinesByDay.get(key) ?? [];
              const visibleDeadlines = dayDeadlines.slice(0, 2);
              const visibleItems = dayItems.slice(0, 2 - visibleDeadlines.length);
              const remaining = dayItems.length + dayDeadlines.length - visibleDeadlines.length - visibleItems.length;
              const isCurrentMonth = day.getMonth() === anchor.getMonth();
              const isToday = now ? isSameDay(day, now) : false;
              const isAnchor = isSameDay(day, anchor);

              // Clicking an empty part of a current-month day pre-fills the add
              // form for that day; the date number still navigates into the day.
              const canAdd = isCurrentMonth && !!onAddEntry;
              const itemsSuffix = dayItems.length ? `, ${dayItems.length} item${dayItems.length !== 1 ? "s" : ""}` : "";
              const onCell = () => {
                if (canAdd) onAddEntry!({ fireAt: defaultEntryFireAt(day) });
                else onDayClick?.(day);
              };
              return (
                <div
                  key={key}
                  role="gridcell"
                  data-month-cell="true"
                  data-current-day-column={day.getDay() === highlightedWeekday || undefined}
                  tabIndex={-1}
                  aria-keyshortcuts="Shift+Enter F2"
                  aria-selected={isAnchor || undefined}
                  aria-current={isToday ? "date" : undefined}
                  aria-label={`${canAdd ? `Add a reminder on ${fmtDateHeading(day)}` : fmtDateHeading(day)}${itemsSuffix}${isAnchor ? ", selected" : ""}`}
                  onClick={onCell}
                  onKeyDown={(e) => {
                    if (e.currentTarget !== e.target) return;
                    if (e.key === "F2") {
                      e.preventDefault();
                      showDayItems(e, day, "all");
                      return;
                    }
                    // Shift+Enter opens the day — the keyboard path for what
                    // the (tab-skipped) date-number button does on click.
                    if (e.key === "Enter" && e.shiftKey) {
                      e.preventDefault();
                      onDayClick?.(day);
                      return;
                    }
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      onCell();
                    }
                  }}
                  title={canAdd ? "Click to add a reminder — click the date (or Shift+Enter) to open the day" : undefined}
                  className={`group relative focus-ring-inset flex cursor-pointer flex-col overflow-hidden p-1.5 transition-colors ${
                    isCurrentMonth
                      ? "bg-[var(--bg-panel)] hover:bg-[var(--bg-raised)]"
                      : "bg-[var(--bg-base)] hover:bg-[var(--bg-panel)]"
                  } ${isToday ? "ring-1 ring-inset ring-[var(--accent-presence)]" : ""}`}
                >
                  {/* Out of the tab order (cave-sth7): 42 of these defeated
                      the grid's single roving tab stop. Mouse click still
                      works; keyboard uses Shift+Enter on the cell. */}
                  <button
                    type="button"
                    tabIndex={-1}
                    onClick={(e) => { e.stopPropagation(); onDayClick?.(day); }}
                    aria-label={`Open ${fmtDateHeading(day)}`}
                    className={`focus-ring mb-1 flex h-5 w-5 items-center justify-center rounded-full text-[length:var(--text-xs)] font-medium ${
                      isToday
                        ? "bg-[var(--accent-presence)] text-[var(--accent-presence-foreground)]"
                        : isCurrentMonth
                        ? "text-[var(--text-primary)]"
                        : "text-[var(--text-muted)]"
                    }`}
                  >
                    {day.getDate()}
                  </button>
                  <div className="flex flex-col gap-0.5 overflow-hidden">
                    {visibleDeadlines.map((d) => (
                      <DeadlineChip tabIndex={-1} key={d.id} deadline={d} onOpen={onOpenDeadline} size="xs" />
                    ))}
                    {visibleItems.map((item) => {
                      const done = item.status === "done";
                      const accent = accentFor(item.familiarId);
                      const familiarName = nameFor(item.familiarId);
                      return (
                      <button
                        tabIndex={-1}
                        key={item.id}
                        onClick={(e) => {
                          e.stopPropagation();
                          onOpenItem?.(item);
                        }}
                        title={familiarName ? `${item.title} — ${familiarName}` : item.title}
                        style={accent ? { borderLeftColor: accent, borderLeftWidth: 3 } : undefined}
                        className={`focus-ring flex w-full items-center gap-1 rounded border border-[var(--border-hairline)] px-1 py-0.5 text-left text-[length:var(--text-2xs)] ${done ? "bg-[var(--bg-base)] opacity-60 hover:bg-[var(--bg-raised)]" : "bg-[var(--bg-raised)] hover:bg-[var(--bg-elevated)]"}`}
                      >
                        {done
                          ? <Icon name="ph:check" width={8} className="shrink-0 text-[var(--text-muted)]" />
                          : <span role="img" aria-label={urgencyLabel(item)} title={urgencyLabel(item)} className={`h-1 w-1 shrink-0 rounded-full ${urgencyColor(item)}`} />}
                        <span className={`truncate text-[var(--text-primary)] ${done ? "line-through" : ""}`}>{item.title}</span>
                        {familiarName && <span className="sr-only">, {familiarName}</span>}
                      </button>
                      );
                    })}
                    {remaining > 0 && (
                      <Button tabIndex={-1} size="xs" variant="ghost" className="calendar-month-more" aria-haspopup="menu"
                        aria-expanded={!!moreDay && isSameDay(moreDay, day)} onClick={event => showDayItems(event, day)}>
                        +{remaining} more
                      </Button>
                    )}
                    {/* Projected cron runs. A count, not a list — a month cell
                        has no room for one row per run, and the bar is neutral
                        because none of these have happened yet. */}
                    {(() => {
                      const runs = runCountOn(projectedRuns ?? [], day);
                      const partial = projectionCompleteness
                        ? dayProjectionIsPartial(projectionCompleteness, day)
                        : false;
                      const label = runCountLabel(runs, "runs", partial);
                      if (!label) return null;
                      return (
                        <Button tabIndex={-1} size="xs" variant="ghost" onClick={event => showDayItems(event, day, "runs")}
                          className="cal-month-runs"
                          title={
                            partial
                              ? `at least ${runs} projected — the projection hit its cap, so this day may hold more`
                              : `${label} projected`
                          }
                        >
                          <Icon name="ph:clock" width={10} height={10} aria-hidden />
                          <span>{label}</span>
                          <span
                            aria-hidden
                            className="cal-month-runs__bar"
                            data-level={Math.min(runs, RUN_DENSITY_MAX_LEVEL)}
                          />
                        </Button>
                      );
                    })()}
                  </div>
                </div>
              );
            })}
            </div>
            ))}
          </div>
        </div>
      </div>
      <Popover open={!!moreDay} anchorRef={moreAnchor} ariaLabel="Items for this day" onOpenChange={open => {
        if (!open) { setMoreDay(null); requestAnimationFrame(() => originCell.current?.focus()); }
      }}>
        <PopoverBody role="menu" ariaLabel="Items for this day">
          {moreDay && <>
            {dayList === "all" && !listDeadlines.length && !listItems.length && !listRuns.length && <p className="calendar-read-status">No items on this day.</p>}
            {dayList !== "runs" && listDeadlines.slice(hiddenDeadlineStart).map(d =>
              <PopoverItem key={d.id} onSelect={() => {setMoreDay(null); onOpenDeadline?.(d.id);}}>Deadline · {d.title}</PopoverItem>)}
            {dayList !== "runs" && listItems.slice(hiddenItemStart).map(item =>
              <PopoverItem key={item.id} onSelect={() => {setMoreDay(null); onOpenItem?.(item);}}>{item.fireAt ? fmtTime(item.fireAt) + " · " : ""}{item.title}</PopoverItem>)}
            {listRuns.map(run =>
              <PopoverItem key={run.automationId + run.atIso} onSelect={() => {setMoreDay(null); openRoutine?.(run.automationId);}}>Projected · {fmtTime(run.atIso)} · {run.name}</PopoverItem>)}
          </>}
        </PopoverBody>
      </Popover>
    </div>
  );
}

// ─── Item Detail Panel ───────────────────────────────────────────────────────

function MiniMonthPopover({
  anchor,
  onPick,
  onClose,
}: {
  anchor: Date;
  onPick: (d: Date) => void;
  onClose: () => void;
}) {
  const [view, setView] = useState<Date>(startOfMonth(anchor));
  const ref = useRef<HTMLDivElement>(null);
  const today = new Date();

  // Trap focus + Escape + restore focus to the trigger on close. Previously
  // Tab fell straight through to the calendar behind this dialog.
  useFocusTrap(true, ref, { onEscape: onClose });
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    };
    window.addEventListener("mousedown", onClick);
    return () => window.removeEventListener("mousedown", onClick);
  }, [onClose]);

  const monthStart = view;
  const gridStart = startOfWeek(monthStart);
  const cells = Array.from({ length: 42 }, (_, i) => addDays(gridStart, i));

  return (
    <div
      ref={ref}
      role="dialog"
      aria-label="Jump to date"
      tabIndex={-1}
      className="absolute top-full left-0 z-20 mt-2 w-[260px] rounded-lg border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-3 shadow-2xl"
    >
      <div className="mb-2 flex items-center gap-1">
        <span className="mr-auto text-[length:var(--text-sm)] font-medium text-[var(--text-primary)]">
          {MONTHS[view.getMonth()]} {view.getFullYear()}
        </span>
        <IconButton
          icon="ph:caret-left"
          aria-label="Previous month"
          size="sm"
          onClick={() => setView((d) => { const n = new Date(d); n.setMonth(n.getMonth() - 1); return n; })}
        />
        <IconButton
          icon="ph:caret-right"
          aria-label="Next month"
          size="sm"
          onClick={() => setView((d) => { const n = new Date(d); n.setMonth(n.getMonth() + 1); return n; })}
        />
        <IconButton size="sm" icon="ph:calendar-blank" aria-label="Today" title="Go to today" onClick={() => onPick(today)} />
      </div>
      <div className="mb-1 grid grid-cols-7 gap-px text-[length:var(--text-2xs)] uppercase tracking-widest text-[var(--text-muted)]">
        {WEEKDAYS.map((wd) => <div key={wd} className="text-center">{wd.slice(0, 1)}</div>)}
      </div>
      <div className="grid grid-cols-7 gap-px">
        {cells.map((day, i) => {
          const isCurrentMonth = day.getMonth() === view.getMonth();
          const isToday = isSameDay(day, today);
          const isAnchor = isSameDay(day, anchor);
          return (
            <button
              key={i}
              type="button"
              onClick={() => onPick(day)}
              aria-label={`${fmtDateHeading(day)}${isAnchor ? ", selected" : ""}`}
              aria-current={isToday ? "date" : undefined}
              className={`focus-ring h-7 w-full rounded text-[length:var(--text-xs)] transition-colors ${
                isAnchor
                  ? "bg-[var(--accent-presence)] text-[var(--accent-presence-foreground)]"
                  : isToday
                    ? "ring-1 ring-inset ring-[var(--accent-presence)] text-[var(--accent-presence)]"
                    : isCurrentMonth
                      ? "text-[var(--text-primary)] hover:bg-[var(--bg-raised)]"
                      : "text-[var(--text-muted)] hover:bg-[var(--bg-raised)]/40"
              }`}
            >
              {day.getDate()}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** Human label for the "Open" action based on what the item links to. */
function openTargetLabel(item: InboxItem): string | null {
  if (item.link) {
    switch (item.link.kind) {
      case "session": return "Open session";
      case "card": return "Open card";
      case "memory": return "Open memory";
      case "url": return "Open link";
    }
  }
  if (item.sessionId) return "Open session";
  return null;
}

const KIND_LABEL: Record<InboxItem["kind"], string> = {
  reminder: "Reminder",
  agent: "Familiar",
  "response-needed": "Response needed",
  "daily-summary": "Daily summary",
  milestone: "Milestone",
};

function ItemDetailPanel({
  item,
  onClose,
  onOpen,
  onComplete,
  onDismiss,
  onSnooze,
}: {
  item: InboxItem;
  onClose: () => void;
  onOpen?: (item: InboxItem) => void;
  onComplete?: (id: string) => void;
  onDismiss?: (id: string) => void;
  onSnooze?: (id: string, untilIso: string) => void;
}) {
  const panelRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const { announce } = useAnnouncer();
  useFocusTrap(true, panelRef, { onEscape: onClose });

  const meta = (item as unknown as { comms?: { urgency?: string } }).comms;
  const body = (item as unknown as { body?: string }).body;
  const openLabel = openTargetLabel(item);
  const isDone = item.status === "done";

  return (
    <>
      {/* Backdrop makes aria-modal honest (the calendar behind is inert) and
          adds the outside-click dismiss the drawer was missing. */}
      <div className="cave-cal-detail-backdrop" role="presentation" onClick={onClose} />
      <div
        ref={panelRef}
        className="cave-cal-detail-panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
      >
        <div className="cave-cal-detail-header">
          <div className="flex items-center gap-2 min-w-0">
            <Icon name={platformIcon(item)} className="shrink-0 text-[var(--text-muted)] text-[length:var(--text-md)]" />
            <span id={titleId} className="truncate text-[length:var(--text-base)] font-semibold text-[var(--text-primary)]">
              {item.title}
            </span>
          </div>
          <IconButton
            icon="ph:x"
            aria-label="Close"
            size="sm"
            onClick={onClose}
            className="shrink-0"
          />
        </div>

        <div className="flex flex-col gap-3 px-4 py-3 text-[length:var(--text-sm)] text-[var(--text-secondary)] overflow-y-auto flex-1">
          <div className="flex flex-wrap items-center gap-1.5 text-[length:var(--text-2xs)] text-[var(--text-muted)]">
            <span className="rounded bg-[var(--bg-elevated)] px-1.5 py-0.5">{KIND_LABEL[item.kind]}</span>
            {isDone ? <span className="inline-flex items-center gap-1 rounded bg-[var(--bg-elevated)] px-1.5 py-0.5 text-[var(--color-success)]"><Icon name="ph:check" width={9} />Done</span> : null}
          </div>
          {meta?.urgency && meta.urgency !== "normal" && (
            <div className="flex items-center gap-1.5">
              <span className={`h-2 w-2 rounded-full ${urgencyColor(item)}`} />
              <span className="capitalize">{meta.urgency.replace("-", " ")}</span>
            </div>
          )}
          {(item.fireAt ?? item.firedAt) && (
            <div className="flex items-center gap-1.5 text-[var(--text-muted)]">
              <Icon name="ph:clock" width={12} />
              <span>
                {(() => {
                  const at = (item.fireAt ?? item.firedAt)!;
                  // Short weekday isn't a preference; the date order + clock are.
                  const weekday = new Date(at).toLocaleDateString([], { weekday: "short" });
                  return `${weekday}, ${formatDate(at, undefined, { month: "short" })} ${formatClock(at)}`;
                })()}
              </span>
            </div>
          )}
          {body && (
            <p className="text-[var(--text-secondary)] leading-relaxed whitespace-pre-wrap">
              {body}
            </p>
          )}
        </div>

        <div className="flex flex-col gap-2 border-t border-[var(--border-hairline)] px-4 py-3">
          {openLabel && onOpen ? (
            <Button
              variant="primary"
              size="sm"
              fullWidth
              leadingIcon="ph:arrow-square-out"
              onClick={() => { onOpen(item); onClose(); }}
            >
              {openLabel}
            </Button>
          ) : null}
          <div className="flex items-center gap-2">
            {!isDone && onComplete ? (
              <Button
                variant="secondary"
                size="sm"
                leadingIcon="ph:check"
                onClick={() => { onComplete(item.id); announce(`Marked "${item.title}" done`); onClose(); }}
                className="flex-1"
              >
                Done
              </Button>
            ) : null}
            {onSnooze ? (
              <SnoozeMenu
                className="shrink-0"
                onSnooze={(untilIso) => { onSnooze(item.id, untilIso); announce(`Snoozed "${item.title}"`); onClose(); }}
              />
            ) : null}
            {onDismiss ? (
              <IconButton
                icon="ph:trash"
                aria-label="Dismiss"
                onClick={() => { onDismiss(item.id); announce(`Dismissed "${item.title}"`); onClose(); }}
                className="shrink-0"
                title="Dismiss"
              />
            ) : null}
          </div>
        </div>
      </div>
    </>
  );
}

// ─── Main CalendarView ────────────────────────────────────────────────────────

export function CalendarView({ itemsLoading = false, deadlineRead = "ready", onRetryDeadlines, onOpenRoutine, items, itemsLoadFailed = false, onRetryItems, familiars, activeFamiliarId, scopeFamiliarIds, deadlines, onAddEntry, onOpenItem, onReschedule, onComplete, onDismiss, onSnooze, onOpenDeadline }: Props) {
  const expanded = useSurfaceExpanded();
  const [railState, setRailState] = useSurfacePreference(surfacePreferenceSpecs.calendar.railState);
  const expandAgenda = useRef<HTMLButtonElement>(null);
  const agendaHeader = useRef<HTMLButtonElement>(null);
  const [compactRailOpen, setCompactRailOpen] = useState(false);
  const [compact, setCompact] = useState(false);
  const [phoneView, setPhoneView] = useState<"day" | "agenda" | null>(null);
  const headingId = useId();
  const panelId = useId();
  const railOpen = compact ? compactRailOpen : railState !== "closed";
  const toggleAgenda = (open: boolean) => {
    if (compact) setCompactRailOpen(open);
    else setRailState(open ? "open" : "closed");
    requestAnimationFrame(() => (open ? agendaHeader : expandAgenda).current?.focus({ preventScroll: true }));
  };
  const [storedViewMode, setStoredViewMode] = useSurfacePreference(surfacePreferenceSpecs.calendar.viewMode);
  const [storedAnchorDate, setStoredAnchorDate] = useSurfacePreference(surfacePreferenceSpecs.calendar.anchorDate);
  const [deepLinkViewMode, setDeepLinkViewMode] = useState<ViewMode | null>(null);
  const [deepLinkAnchor, setDeepLinkAnchor] = useState<Date | null>(null);
  const viewMode = deepLinkViewMode ?? storedViewMode;
  // Cron occurrences projected onto whatever window is on screen.
  //
  // Read from the SHARED `schedules:automations` resource the Routines surface
  // already warms rather than adding a fetch: this is the same data
  // AutomationsView loads, and a second request would race it for no gain.
  const [cronAutomations, setCronAutomations] = useState<CodexAutomation[]>([]);
  const [showRuns, setShowRuns] = useState(true);
  const [scheduleAttempt, retrySchedules] = useState(0);
  const [schedulesLoading, setSchedulesLoading] = useState(true);
  const [scheduleError, setScheduleError] = useState(false);
  useEffect(() => {
    let live = true;
    void readSurfaceResource<{ ok?: boolean; automations?: CodexAutomation[] }>("schedules:automations", scheduleAttempt > 0)
      .then((result) => {
        if (!live) return;
        if (!Array.isArray(result.data?.automations) || result.data.ok === false) throw new Error("Schedules unavailable");
        setScheduleError(false);
        setCronAutomations(result.data.automations);
      })
      .catch(() => { if (live) setScheduleError(true); })
      .finally(() => { if (live) setSchedulesLoading(false); });
    return () => { live = false; };
  }, [scheduleAttempt]);

  usePausablePoll(() => retrySchedules(attempt => attempt + 1), 60_000, { pauseWhileInputActive: true });
  useEffect(() => {
    const reload = () => retrySchedules(attempt => attempt + 1);
    window.addEventListener("cave:schedules:reload", reload);
    return () => window.removeEventListener("cave:schedules:reload", reload);
  }, []);

  const fallbackAnchorRef = useRef(new Date());
  const anchor = useMemo(() => {
    if (deepLinkAnchor) return deepLinkAnchor;
    const restored = storedAnchorDate ? new Date(storedAnchorDate) : null;
    return restored && !Number.isNaN(restored.getTime()) ? restored : fallbackAnchorRef.current;
  }, [deepLinkAnchor, storedAnchorDate]);
  const setViewMode = useCallback((next: ViewMode) => {
    setDeepLinkViewMode(null);
    setStoredViewMode(next);
  }, [setStoredViewMode]);
  const setAnchor = useCallback((next: SetStateAction<Date>) => {
    const resolved = typeof next === "function" ? next(anchor) : next;
    if (!Number.isNaN(resolved.getTime())) {
      setDeepLinkAnchor(null);
      setStoredAnchorDate(resolved.toISOString());
    }
  }, [anchor, setStoredAnchorDate]);
  const [selectedItem, setSelectedItem] = useState<InboxItem | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const openDateValue = (date?: string | null) => {
      if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return;
      const next = new Date(`${date}T12:00:00`);
      if (Number.isNaN(next.getTime())) return;
      setDeepLinkAnchor(next);
      setPhoneView("day");
      setDeepLinkViewMode("day");
    };
    const openDate = (event: Event) => {
      openDateValue((event as CustomEvent<{ date?: string }>).detail?.date);
    };
    const link = new URLSearchParams(window.location.search);
    if (link.get("mode") === "calendar") openDateValue(link.get("date"));
    const pendingDate = window.sessionStorage.getItem("cave:calendar:pending-open-date");
    if (pendingDate) {
      window.sessionStorage.removeItem("cave:calendar:pending-open-date");
      openDateValue(pendingDate);
    }
    window.addEventListener("cave:calendar:open-date", openDate);
    return () => window.removeEventListener("cave:calendar:open-date", openDate);
  }, []);
  // A phone-sized pane starts in Agenda or Day. Focusing it keeps the visible
  // view until the user explicitly chooses a different one.
  const [narrowPane, setNarrowPane] = useState(false);
  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect.width ?? el.clientWidth;
      if (!expanded) setNarrowPane(w > 0 && w < 600);
      setCompact(w > 0 && w < 960);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [expanded]);
  const effectiveView: ViewMode = narrowPane ? (phoneView ?? (viewMode === "day" ? "day" : "agenda")) : viewMode;
  function chooseView(next: ViewMode) {
    if (expanded && narrowPane && (containerRef.current?.clientWidth ?? 0) >= 600) {
      setNarrowPane(false);
      setViewMode(next);
      return;
    }
    if (narrowPane && (next === "day" || next === "agenda")) setPhoneView(next);
    else setViewMode(next);
  }

  // Hard-scope: filter every downstream view (agenda/day/week/month) to the
  // active familiar. Defensive null escape: bypass the filter entirely.
  const inScope = useMemo(
    () =>
      (familiarId: string | null | undefined): boolean =>
        scopeFamiliarIds
          ? familiarInScope(scopeFamiliarIds, familiarId)
          : activeFamiliarId == null || familiarId === activeFamiliarId,
    [scopeFamiliarIds, activeFamiliarId],
  );

  const scopedItems = useMemo(
    () =>
      items
        .filter((it) => inScope(it.familiarId))
        // Dismissed items are removed from the calendar so a Dismiss reads as
        // "gone"; done items stay (rendered with a completed treatment).
        .filter((it) => it.status !== "dismissed"),
    [items, inScope],
  );

  // Keep the open event detail panel in sync with live updates. `selectedItem`
  // is a snapshot captured at click; without this, an SSE update/delete (or a
  // mutation from elsewhere) leaves the panel showing stale status/fireAt/body,
  // and a deleted item's panel lingers over a dead id — acting on it (Done /
  // Snooze / Dismiss) fires a mutation against nothing. Mirrors the reconciler
  // in automations-view.tsx: adopt the fresh item when it differs, else close.
  useEffect(() => {
    if (!selectedItem) return;
    const fresh = scopedItems.find((it) => it.id === selectedItem.id);
    if (fresh) {
      if (JSON.stringify(fresh) !== JSON.stringify(selectedItem)) setSelectedItem(fresh);
    } else {
      setSelectedItem(null);
    }
  }, [scopedItems, selectedItem?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const linkedItemOpened = useRef(false);
  useEffect(() => {
    if (linkedItemOpened.current) return;
    const query = new URLSearchParams(window.location.search);
    if (query.get("mode") !== "calendar") return;
    const item = scopedItems.find(candidate => candidate.id === query.get("item"));
    if (!item) return;
    linkedItemOpened.current = true;
    const date = itemDate(item);
    if (date) setDeepLinkAnchor(date);
    setSelectedItem(item);
  }, [scopedItems]);

  // The window the current view actually shows, so a month view projects a
  // month and an agenda projects the fortnight it renders — projecting a fixed
  // span would either under-fill the month or over-compute the agenda.
  //
  // Every view in PROJECTING_VIEWS must actually DRAW the runs. The guard is
  // not tidiness: while it was absent, the footer read "13 active crons project
  // onto this calendar" over a Week view rendering none of them, which is the
  // surface lying about itself. Widen this only alongside a renderer.
  const scopedAutomations = useMemo(() => cronAutomations.filter(auto =>
    scopeFamiliarIds ? !scopeFamiliarIds.size || auto.familiars?.some(id => scopeFamiliarIds.has(id)) :
    !activeFamiliarId || auto.familiars?.includes(activeFamiliarId)
  ), [cronAutomations, scopeFamiliarIds, activeFamiliarId]);
  const projection: CronProjection = useMemo(() => {
    if (!showRuns || !PROJECTING_VIEWS.has(effectiveView) || scopedAutomations.length === 0) {
      return { runs: [], projectedCount: 0, truncated: false, completeThroughMs: 0 };
    }
    const start =
      effectiveView === "month" ? startOfWeek(startOfMonth(anchor))
      : effectiveView === "week" ? startOfWeek(anchor)
      : startOfDay(anchor);
    const end = new Date(start);
    if (effectiveView === "day") end.setDate(end.getDate() + 1);
    else if (effectiveView === "week") end.setDate(end.getDate() + 7);
    // The month grid is 6 weeks from the start of the week containing the 1st,
    // so it shows more than the month itself — project what is drawn, not what
    // the month contains, or the trailing cells render empty.
    else if (effectiveView === "month") end.setDate(end.getDate() + 42);
    else end.setDate(end.getDate() + 14); // the fortnight the agenda renders
    // projectCronRuns treats its window as INCLUSIVE of the end instant
    // (walkWindow returns on `t > endMs`), while every end computed above is an
    // exclusive midnight boundary. Without the -1 a cron firing at exactly
    // 00:00 the next day joins this window: the per-day filters keep it from
    // being drawn, but projectionSummary still counts its cron, so the footer
    // overstates what the view shows — the exact dishonesty PROJECTING_VIEWS
    // exists to prevent.
    return projectCronRuns(scopedAutomations, start.getTime(), end.getTime() - 1);
  }, [showRuns, scopedAutomations, anchor, effectiveView]);

  // The toolbar owns the day's relative word and its runs summary, so it needs
  // its own clock and per-day count. Both were previously read inside DayView,
  // which is why the date and the runs band each had a second home.
  const toolbarNow = useNow();
  const loading = itemsLoading || schedulesLoading || deadlineRead === "loading";
  const incomplete = itemsLoadFailed || scheduleError || deadlineRead === "failed";
  const projectionNote = projectionSummary(projection);
  // Open a specific day in the single-day view (from a month cell or an
  // all-day "+N more" overflow).
  const [reveal, setReveal] = useState<CalendarAgendaEntry | null>(null);
  useEffect(() => {
    if (!reveal || loading || effectiveView !== "day") return;
    const frame = requestAnimationFrame(() => {
      const node = containerRef.current?.querySelector<HTMLElement>(`[data-calendar-keys~="${CSS.escape(reveal.key)}"]`);
      if (node) {
        node.focus({ preventScroll: true });
        node.scrollIntoView({ block: "nearest", inline: "nearest" });
      }
      setReveal(null);
    });
    return () => cancelAnimationFrame(frame);
  }, [reveal, effectiveView, loading]);
  const goToDay = (day: Date) => {
    setAnchor(day);
    setViewMode("day");
    setPhoneView("day");
  };

  // Mirror the items hard-scope for deadlines, so a scoped familiar's calendar
  // only shows that familiar's task due-dates.
  const scopedDeadlines = useMemo(
    () => (deadlines ?? []).filter((d) => inScope(d.familiarId)),
    [deadlines, inScope],
  );

  // Per-familiar accent colour (explicit colour, else a stable derived hue).
  const resolvedFamiliars = useResolvedFamiliars(familiars);
  const familiarColorById = useMemo(() => {
    const m = new Map<string, string>();
    for (const f of resolvedFamiliars) m.set(f.id, familiarAccent(f.color, f.id));
    return m;
  }, [resolvedFamiliars]);
  const familiarNameById = useMemo(() => {
    const m = new Map<string, string>();
    for (const f of resolvedFamiliars) m.set(f.id, f.display_name);
    return m;
  }, [resolvedFamiliars]);
  const accentFor = useCallback(
    (familiarId: string | null | undefined) => (familiarId ? familiarColorById.get(familiarId) ?? null : null),
    [familiarColorById],
  );
  const nameFor = useCallback(
    (familiarId: string | null | undefined) => (familiarId ? familiarNameById.get(familiarId) ?? null : null),
    [familiarNameById],
  );

  // Legend: the distinct familiars that own something currently in view. Only
  // worth showing when ≥2 — with one (or none) there's nothing to disambiguate.
  const legendFamiliars = useMemo(() => {
    const ids = new Set<string>();
    for (const it of scopedItems) if (it.familiarId) ids.add(it.familiarId);
    for (const d of scopedDeadlines) if (d.familiarId) ids.add(d.familiarId);
    return [...ids]
      .map((id) => ({ id, name: familiarNameById.get(id) ?? id, color: familiarColorById.get(id) ?? "var(--accent-presence)" }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [scopedItems, scopedDeadlines, familiarNameById, familiarColorById]);

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      // Don't fire when focus is inside an editable field (incl. contenteditable).
      const target = e.target as HTMLElement;
      if (e.defaultPrevented || selectedItem || pickerOpen || target.closest('[role="dialog"],[role="menu"],[role="listbox"]')) return;
      if (!containerRef.current?.contains(target) && (target !== document.body || document.querySelectorAll(".workspace-pane-page").length > 1)) return;
      const tag = target.tagName.toLowerCase();
      if (["input", "textarea", "select"].includes(tag) || target.isContentEditable) return;
      switch (e.key) {
        // Roving calendar widgets own their Arrow handling; don't also page
        // the whole period out from under the focused event, day, or tab.
        case "ArrowLeft":  if (target.closest('[data-calendar-event="true"], [data-month-cell="true"], [role="tablist"]')) break; e.preventDefault(); navigate(-1); break;
        case "ArrowRight": if (target.closest('[data-calendar-event="true"], [data-month-cell="true"], [role="tablist"]')) break; e.preventDefault(); navigate(1);  break;
        case "t": case "T": if (e.metaKey || e.ctrlKey || e.altKey) break; setAnchor(new Date()); break;
        case "d": case "D": if (e.metaKey || e.ctrlKey || e.altKey) break; chooseView("day");    break;
        case "w": case "W": if (e.metaKey || e.ctrlKey || e.altKey) break; chooseView("week");   break;
        case "m": case "M": if (e.metaKey || e.ctrlKey || e.altKey) break; chooseView("month");  break;
        case "a": case "A": if (e.metaKey || e.ctrlKey || e.altKey) break; chooseView("agenda"); break;
        case "n": case "N":
          if (e.metaKey || e.ctrlKey || e.altKey) break;
          if (onAddEntry) { e.preventDefault(); onAddEntry({ fireAt: defaultEntryFireAt(anchor) }); }
          break;
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
    // re-bind when viewMode/anchor changes so navigate() and the new-entry
    // shortcut close over the current values.
    // effectiveView folds in narrowPane, so the handlers re-bind when the
    // pane changes size and navigate() steps by the visible unit.
  }, [effectiveView, anchor, onAddEntry, pickerOpen, selectedItem, narrowPane, expanded]);

  function navigate(dir: -1 | 1) {
    setAnchor((prev) => {
      if (effectiveView === "day") return addDays(prev, dir);
      if (effectiveView === "week") return addDays(prev, dir * 7);
      if (effectiveView === "month") {
        // setMonth on the raw anchor overflows short months (Jan 31 + 1 → Mar 3,
        // skipping February) — step from day 1, then clamp the day back in.
        const d = new Date(prev.getFullYear(), prev.getMonth() + dir, 1);
        const lastDay = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
        d.setDate(Math.min(prev.getDate(), lastDay));
        return d;
      }
      // agenda: jump by 2 weeks
      return addDays(prev, dir * 14);
    });
  }

  function headingLabel(): string {
    // Day carries its relative word HERE rather than in a second heading
    // inside DayView. That heading rendered fmtDateHeading(anchor) — the same
    // string this toolbar already shows — and earned its space only when
    // relDayWord returned something, which is exactly when the duplication was
    // least useful. One date statement per screen (cave-25914).
    if (effectiveView === "day") {
      const word = toolbarNow ? relDayWord(anchor, toolbarNow) : null;
      return word ? `${word} · ${fmtDateHeading(anchor)}` : fmtDateHeading(anchor);
    }
    if (effectiveView === "week") {
      const ws = startOfWeek(anchor);
      const we = addDays(ws, 6);
      if (ws.getMonth() === we.getMonth()) {
        return `${MONTHS[ws.getMonth()]} ${ws.getDate()}–${we.getDate()}, ${ws.getFullYear()}`;
      }
      return `${MONTHS[ws.getMonth()]} ${ws.getDate()} – ${MONTHS[we.getMonth()]} ${we.getDate()}, ${ws.getFullYear()}`;
    }
    if (effectiveView === "month") {
      return `${MONTHS[anchor.getMonth()]} ${anchor.getFullYear()}`;
    }
    return anchor.toLocaleDateString(undefined, { month: "short", day: "numeric" }) + " – " + addDays(anchor, 13).toLocaleDateString(undefined, { month: "short", day: "numeric" });
  }

  const VIEW_MODES = [
    { id: "agenda", label: "Agenda", controlsId: "calendar-view-panel" },
    { id: "day", label: "Day", controlsId: "calendar-view-panel" },
    { id: "week", label: "Week", controlsId: "calendar-view-panel" },
    { id: "month", label: "Month", controlsId: "calendar-view-panel" },
  ] satisfies ReadonlyArray<TabItem<ViewMode>>;

  // Announce view + period changes to screen readers — the grids convey the
  // current view and date visually only. Skips the initial mount.
  const { announce } = useAnnouncer();
  const announcedRef = useRef(false);
  useEffect(() => {
    if (!announcedRef.current) { announcedRef.current = true; return; }
    const label = VIEW_MODES.find((v) => v.id === effectiveView)?.label ?? "";
    announce(`${label} view, ${headingLabel()}`);
    // headingLabel() reads viewMode + anchor; re-announce whenever either moves.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [effectiveView, anchor, announce]);

  return (
    <FamiliarColorContext.Provider value={accentFor}>
    <FamiliarNameContext.Provider value={nameFor}>
    <RoutineContext.Provider value={onOpenRoutine}>
    <div ref={containerRef} className="calendar-page" data-compact={compact} data-rail={railOpen}>
      {railOpen && <CalendarPlanningRail loading={loading} incomplete={incomplete} anchor={anchor} items={scopedItems} deadlines={scopedDeadlines} runs={projection.runs}
        showRuns={showRuns} onToggleRuns={scopedAutomations.some(a => a.status === "ACTIVE") ? () => setShowRuns(!showRuns) : undefined}
        headerRef={agendaHeader} onCollapse={() => toggleAgenda(false)}
        pinned={railState === "pinned"} onPin={compact ? undefined : () => setRailState(railState === "pinned" ? "open" : "pinned")} onReveal={entry => {
          goToDay(entry.date);
          if (compact) setCompactRailOpen(false);
          else if (railState !== "pinned") setRailState("closed");
          setReveal(entry);
        }} />}
      <div className="calendar-canvas">
      <header className="calendar-toolbar">
        <div className="calendar-toolbar-start">
        {!railOpen && <IconButton icon="ph:sidebar-simple" ref={expandAgenda} aria-label="Expand agenda" aria-expanded={false} onClick={() => toggleAgenda(true)} />}
        <div className="calendar-period">
          <Button variant="ghost" size="sm" onClick={() => setPickerOpen((v) => !v)} aria-expanded={pickerOpen}
            aria-haspopup="dialog" className="calendar-heading-button" trailingIcon="ph:caret-down">{headingLabel()}</Button>
          {pickerOpen && <MiniMonthPopover anchor={anchor} onPick={d => {setAnchor(d);setPickerOpen(false);}} onClose={() => setPickerOpen(false)} />}
        </div>
        </div>
        <RubberSegment items={VIEW_MODES.filter(view => !narrowPane || view.id === "day" || view.id === "agenda").map(view => ({ ...view, controlsId: panelId }))}
          value={effectiveView} onChange={chooseView} ariaLabel="Calendar view" idPrefix={headingId} />
        <div className="calendar-toolbar-end">
        <div className="calendar-date-actions">
          <IconButton icon="ph:caret-left" className="calendar-toolbar-icon" aria-label="Previous" onClick={() => navigate(-1)} />
          <IconButton icon="ph:caret-right" className="calendar-toolbar-icon" aria-label="Next" onClick={() => navigate(1)} />
          <IconButton icon="ph:calendar-blank" className="calendar-toolbar-icon" aria-label="Today" title="Go to today (T)" onClick={() => setAnchor(new Date())} />
        </div>
        {onAddEntry && <IconButton icon="ph:calendar-plus" className="calendar-toolbar-icon calendar-new-event" aria-label="Add event" title="New event" onClick={() => onAddEntry({fireAt:defaultEntryFireAt(anchor)})} />}
        <SurfaceFocusButton />
        </div>
      </header>
      {deadlineRead === "failed" && <div role="status" className="calendar-read-status">Task deadlines unavailable. <Button size="xs" variant="ghost" onClick={onRetryDeadlines}>Retry deadlines</Button></div>}
      {loading && <div role="status" className="calendar-read-status">Loading calendar…</div>}
      {scheduleError && <div role="status" className="calendar-read-status">Scheduled routines unavailable. <Button size="xs" variant="ghost" onClick={() => retrySchedules(n => n + 1)}>Retry schedules</Button></div>}
      {itemsLoadFailed && (effectiveView !== "agenda" || scopedItems.length > 0 || scopedDeadlines.length > 0 || projection.runs.length > 0) && <div role="status" className="calendar-read-status">Reminders unavailable. {onRetryItems && <Button size="xs" onClick={onRetryItems}>Retry</Button>}</div>}
      {/* Per-familiar colour legend — only when ≥2 familiars own items in view,
          so a single-familiar scope shows no noise. */}
      {legendFamiliars.length >= 2 && (
        <div
          className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b border-[var(--border-hairline)] px-3 py-1.5 text-[length:var(--text-2xs)] text-[var(--text-muted)] sm:px-6"
          aria-label="Familiar colour legend"
        >
          {legendFamiliars.map((f) => (
            <span key={f.id} className="inline-flex items-center gap-1.5">
              <span aria-hidden className="h-2 w-2 shrink-0 rounded-[3px]" style={{ background: f.color }} />
              <span className="text-[var(--text-secondary)]">{f.name}</span>
            </span>
          ))}
        </div>
      )}

      {/* View body */}
      <div
        role="tabpanel"
        id={panelId}
        aria-labelledby={compact ? undefined : `${headingId}-tab-${effectiveView}`}
        aria-label={compact ? `${effectiveView} calendar` : undefined}
        className="isolate flex flex-1 flex-col overflow-hidden"
      >
        {/* The frame's footer: the calendar says how many crons reach it, and
            offers the way back to the surface that owns them. Rendered only
            when something projects — see projectionSummary. */}
        {effectiveView === "agenda" && !loading && (
          <AgendaView
            items={scopedItems}
            incomplete={incomplete}
            itemsLoadFailed={itemsLoadFailed}
            onRetryItems={onRetryItems}
            deadlines={scopedDeadlines}
            projectedRuns={projection.runs}
            anchor={anchor}
            onAddEntry={onAddEntry}
            onOpenItem={(item) => setSelectedItem(item)}
            onOpenDeadline={onOpenDeadline}
          />
        )}
        {effectiveView === "day" && (
          <DayView
            items={scopedItems}
            deadlines={scopedDeadlines}
            projectedRuns={projection.runs}
            anchor={anchor}
            onAddEntry={onAddEntry}
            onReschedule={onReschedule}
            onOpenItem={(item) => setSelectedItem(item)}
            onOpenDeadline={onOpenDeadline}
          />
        )}
        {effectiveView === "week" && (
          <WeekView
            items={scopedItems}
            projectedRuns={projection.runs}
            projectionCompleteness={projection}
            deadlines={scopedDeadlines}
            anchor={anchor}
            onAddEntry={onAddEntry}
            onReschedule={onReschedule}
            onOpenItem={(item) => setSelectedItem(item)}
            onOpenDeadline={onOpenDeadline}
            onOpenDay={goToDay}
          />
        )}
        {effectiveView === "month" && (
          <MonthView
            items={scopedItems}
            projectedRuns={projection.runs}
            projectionCompleteness={projection}
            deadlines={scopedDeadlines}
            anchor={anchor}
            onOpenItem={(item) => setSelectedItem(item)}
            onAddEntry={onAddEntry}
            onOpenDeadline={onOpenDeadline}
            onDayClick={goToDay}
          />
        )}
      </div>
      {/* The frame's footer sentence. It answers the two questions a projected
          calendar raises — how much of this is forecast, and where do I go to
          change it — and renders only when something actually projects, so an
          empty calendar is not given a line about zero crons. */}
      {projectionNote ? (
        <div className="cal-projection-note">
          <span aria-hidden className="cal-projection-note__dot" />
          <span>{projectionNote}</span>
          {onOpenRoutine && <Button size="xs" variant="ghost" onClick={() => onOpenRoutine()}>Manage scheduled jobs</Button>}
        </div>
      ) : null}
      {/* Keyboard hints moved to the canonical ⌘/ Shortcuts sheet (§8 chrome
          diet — a permanently visible footer bar was chrome documenting
          chrome). The single-key bindings themselves are unchanged. */}
      {selectedItem && (
        <ItemDetailPanel
          item={selectedItem}
          onClose={() => setSelectedItem(null)}
          onOpen={onOpenItem}
          onComplete={onComplete}
          onDismiss={onDismiss}
          onSnooze={onSnooze}
        />
      )}
    </div>
    </div>
    </RoutineContext.Provider>
    </FamiliarNameContext.Provider>
    </FamiliarColorContext.Provider>
  );
}
