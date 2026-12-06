"use client";

import { useId, useMemo, useRef, useState, useEffect, type CSSProperties, type Ref } from "react";
import type { InboxItem } from "@/lib/cave-inbox";
import { isAllDay } from "@/lib/calendar-layout";
import type { ProjectedCronRun } from "@/lib/calendar-cron-projection";
import { addDays, startOfDay, startOfWeek, calendarAgendaEntries, platformIcon, type CalendarAgendaEntry, type CalendarDeadline } from "./calendar-view-primitives";
import { SeparatorHandle } from "./ui/separator-handle";
import { useSurfacePreference } from "@/lib/surface-preferences";
import { surfacePreferenceSpecs } from "@/lib/surface-preference-specs";
import { Button } from "./ui/button";
import { IconButton } from "./ui/icon-button";
import { formatClock, formatDate } from "@/lib/datetime-format";
import { Icon } from "@/lib/icon";

type AgendaDay = { date: Date; entries: CalendarAgendaEntry[] };
const rangeOrder = ["Selected day", "Later this week", "Upcoming", "Earlier"] as const;
const inboxLabels = { reminder: "Reminder", agent: "Notification", "response-needed": "Response needed", "daily-summary": "Daily summary", milestone: "Milestone" };

function AgendaEntry({ entry, dateLabel, onReveal }: {
  entry: CalendarAgendaEntry;
  dateLabel: string;
  onReveal: (entry: CalendarAgendaEntry) => void;
}) {
  const title = entry.kind === "Projected run" ? entry.item.name : entry.item.title;
  const kind = entry.kind === "Reminder" ? inboxLabels[entry.item.kind] : entry.kind;
  const icon = entry.kind === "Projected run" ? "ph:repeat" : entry.kind === "Deadline" ? "ph:clock-countdown" : platformIcon(entry.item);
  const allDay = entry.kind === "Deadline" || (entry.kind === "Reminder" && isAllDay(entry.item));
  const time = allDay ? "All day" : formatClock(entry.date.toISOString());
  const description = `${title}, ${kind}, ${dateLabel}, ${time}`;
  return (
    <li>
      <Button variant="ghost" size="sm" className="calendar-agenda-entry" onClick={() => onReveal(entry)} aria-label={description} title={description}>
        <span className="calendar-agenda-entry__text">
          <span className="calendar-agenda-entry__title">{title}</span>
          {kind !== "Reminder" && <small><Icon name={icon} width={12} aria-hidden />{kind}</small>}
        </span>
        <time dateTime={entry.date.toISOString()}>{time}</time>
      </Button>
    </li>
  );
}

export function CalendarPlanningRail({ anchor, items, deadlines, runs, onReveal, onCollapse, loading, incomplete, headerRef, pinned, onPin, showRuns, onToggleRuns }: {
  showRuns: boolean; onToggleRuns?: () => void;
  headerRef: Ref<HTMLButtonElement>; pinned: boolean; onPin?: () => void;
  loading: boolean; incomplete: boolean;
  anchor: Date; items: InboxItem[]; deadlines: CalendarDeadline[]; runs: readonly ProjectedCronRun[];
  onReveal: (entry: CalendarAgendaEntry) => void; onCollapse: () => void;
}) {
  const rail = useRef<HTMLElement>(null);
  const id = useId();
  const [saved, setSaved] = useSurfacePreference<number | null>(surfacePreferenceSpecs.calendar.railWidth);
  const [dragWidth, setDragWidth] = useState<number | null>(null);
  const [actual, setActual] = useState(245);
  const [maxWidth, setMaxWidth] = useState(480);
  const drag = useRef<{ start: number; width: number } | null>(null);
  useEffect(() => {
    const node = rail.current;
    const page = node?.parentElement;
    if (!node || !page) return;
    const measure = () => {
      setActual(Math.round(node.getBoundingClientRect().width));
      setMaxWidth(Math.max(160, Math.min(480, Math.floor(page.clientWidth * (page.dataset.compact === "true" ? .85 : .45)))));
    };
    const observer = new ResizeObserver(measure);
    observer.observe(page);
    observer.observe(node);
    measure();
    return () => observer.disconnect();
  }, []);
  const clamp = (width: number) => Math.round(Math.max(160, Math.min(maxWidth, width)));
  const width = dragWidth ?? saved;
  const groups = useMemo(() => {
    const entries = calendarAgendaEntries(items, deadlines, runs);
    const day = startOfDay(anchor);
    const tomorrow = addDays(day, 1);
    const nextWeek = addDays(startOfWeek(day), 7);
    const ranges = new Map<string, { count: number; days: Map<number, AgendaDay> }>();
    for (const entry of entries) {
      const label = entry.date < day ? "Earlier" : entry.date < tomorrow ? "Selected day" : entry.date < nextWeek ? "Later this week" : "Upcoming";
      const range = ranges.get(label) ?? { count: 0, days: new Map<number, AgendaDay>() };
      const dayKey = startOfDay(entry.date).getTime();
      const bucket = range.days.get(dayKey) ?? { date: entry.date, entries: [] };
      bucket.entries.push(entry);
      range.days.set(dayKey, bucket);
      range.count++;
      ranges.set(label, range);
    }
    return rangeOrder.flatMap(label => {
      const range = ranges.get(label);
      return range ? [{ label, count: range.count, days: [...range.days.values()] }] : [];
    });
  }, [anchor, items, deadlines, runs]);
  const pageArea = useRef<HTMLDivElement>(null);
  const [pageHeight, setPageHeight] = useState(0);
  const [rem, setRem] = useState(16);
  useEffect(() => {
    const area = pageArea.current;
    if (!area) return;
    const measure = () => {
      setPageHeight(area.clientHeight);
      setRem(parseFloat(getComputedStyle(document.documentElement).fontSize));
    };
    const observer = new ResizeObserver(measure);
    observer.observe(area);
    measure();
    return () => observer.disconnect();
  }, []);
  // Each date has a single-line heading and each entry has a two-line slot.
  // Pack whole rows before rendering so the pager remains outside the list.
  const pages = useMemo(() => {
    const result: { label: string; date: Date; entries: CalendarAgendaEntry[] }[][] = [];
    let available = 0;
    for (const group of groups) {
      for (const day of group.days) {
        let offset = 0;
        while (offset < day.entries.length) {
          const heading = 2.5 * rem;
          const row = 3.25 * rem;
          if (!result.length || available < heading + row) {
            result.push([]);
            available = Math.max(pageHeight - rem, heading + row);
          }
          const count = Math.min(day.entries.length - offset, Math.floor((available - heading) / row));
          result[result.length - 1].push({ label: group.label, date: day.date, entries: day.entries.slice(offset, offset + count) });
          offset += count;
          available -= heading + count * row;
        }
      }
    }
    return result;
  }, [groups, pageHeight, rem]);
  const selectedDay = startOfDay(anchor).getTime();
  const [cursor, setCursor] = useState<{ day: number; key: string } | null>(null);
  const pageIndex = Math.max(0, cursor?.day === selectedDay
    ? pages.findIndex(page => page.some(day => day.entries.some(entry => entry.key === cursor.key))) : 0);
  const showPage = (index: number) => {
    const entry = pages[index]?.[0]?.entries[0];
    if (entry) setCursor({ day: selectedDay, key: entry.key });
  };
  return <aside id={id} ref={rail} className="calendar-planner" aria-label="Planning agenda"
    style={width === null ? undefined : { "--calendar-rail-width": `${clamp(width)}px` } as CSSProperties}>
    <header><h2><Button ref={headerRef} variant="ghost" className="calendar-agenda-toggle" aria-expanded={true} aria-controls={id + "-items"} aria-label="Collapse agenda" onClick={onCollapse}>
      Agenda<Icon name="ph:sidebar-simple" width={16} aria-hidden />
    </Button></h2></header>
    <div id={id + "-items"} ref={pageArea} className="calendar-agenda-groups">
      {groups.length === 0 && <p>{loading ? "Loading agenda…" : incomplete ? "Some sources are unavailable." : "No dated items in this scope."}</p>}
      {pages[pageIndex]?.map(({ label, date, entries }) => {
        const dateLabel = formatDate(date, undefined, { weekday: true, year: date.getFullYear() !== anchor.getFullYear() });
        return <section className="calendar-planner-day" data-selected-day={label === "Selected day" || undefined} key={startOfDay(date).getTime()}>
          <h3 title={label + " · " + dateLabel}><span>{dateLabel}</span><small>{label}</small></h3>
          <ul aria-label={dateLabel}>
            {entries.map(entry => <AgendaEntry key={entry.key} entry={entry} dateLabel={dateLabel} onReveal={onReveal} />)}
          </ul>
        </section>;
      })}
    </div>
    {onToggleRuns && <section className="calendar-rail-display" aria-label="Calendar display">
      <Button size="sm" variant="ghost" leadingIcon="ph:calendar-check" aria-pressed={showRuns} onClick={onToggleRuns}>
        Projected runs <span>{showRuns ? "On" : "Off"}</span>
      </Button>
    </section>}
    {(groups.length > 0 || onPin) && <footer className="calendar-agenda-pager">
      {onPin && <IconButton icon={pinned ? "ph:push-pin-fill" : "ph:push-pin"} aria-label="Pin agenda open" aria-pressed={pinned} title={pinned ? "Unpin agenda" : "Keep agenda open when selecting items"} onClick={onPin} />}
      {groups.length > 0 && <>
      <IconButton icon="ph:caret-left" aria-label="Previous agenda page" disabled={pageIndex === 0} onClick={() => showPage(pageIndex - 1)} />
      <span role="status" aria-atomic="true">Page {pageIndex + 1} of {pages.length}</span>
      <IconButton icon="ph:caret-right" aria-label="Next agenda page" disabled={pageIndex + 1 >= pages.length} onClick={() => showPage(pageIndex + 1)} />
      </>}
    </footer>}
    <SeparatorHandle orientation="col" className="calendar-rail-resizer focus-ring" tabIndex={0} aria-label="Resize agenda"
      aria-controls={id} aria-valuemin={Math.min(actual, 160)} aria-valuemax={maxWidth} aria-valuenow={actual} aria-valuetext={`${actual} pixels`}
      title="Drag or use arrow keys to resize. Double-click to reset."
      onPointerDown={event => {
        if (event.button !== 0 || !event.isPrimary) return;
        event.preventDefault();
        event.currentTarget.focus();
        event.currentTarget.setPointerCapture(event.pointerId);
        drag.current = { start: event.clientX, width: actual };
      }}
      onPointerMove={event => {
        if (drag.current && event.currentTarget.hasPointerCapture(event.pointerId)) setDragWidth(clamp(drag.current.width + event.clientX - drag.current.start));
      }}
      onPointerUp={event => {
        if (!drag.current || !event.currentTarget.hasPointerCapture(event.pointerId)) return;
        if (event.clientX !== drag.current.start) setSaved(clamp(drag.current.width + event.clientX - drag.current.start));
        event.currentTarget.releasePointerCapture(event.pointerId);
        drag.current = null;
        setDragWidth(null);
      }}
      onLostPointerCapture={() => { drag.current = null; setDragWidth(null); }}
      onDoubleClick={() => setSaved(null)}
      onKeyDown={event => {
        const step = event.shiftKey ? 32 : 8;
        const targets: Record<string, number | null> = { ArrowLeft: clamp(actual - step), ArrowRight: clamp(actual + step), Home: 160, End: maxWidth, Enter: null };
        if (!(event.key in targets)) return;
        event.preventDefault();
        event.stopPropagation();
        setSaved(targets[event.key]);
      }}
    />
  </aside>;
}
