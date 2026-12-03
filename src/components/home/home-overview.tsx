"use client";

import { Disclosure, DisclosureList } from "@/components/ui/disclosure";
import { useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { Button } from "@/components/ui/button";
import { RelativeTime } from "@/components/ui/relative-time";
import { Icon } from "@/lib/icon";
import { useMinuteTick } from "@/lib/use-minute-tick";
import { homeOverviewFreshness, homeOverviewRows, homeOverviewSessionState, HOME_OVERVIEW_STALE_MS, type HomeOverviewObservation, type HomeConnectionObservation } from "@/lib/home-overview";
import type { CaveProject } from "@/lib/cave-projects-types";
import type { Familiar, SessionRow } from "@/lib/types";
import "@/styles/home-overview.css";

type Props = {
  sessions: readonly SessionRow[];
  observation: HomeOverviewObservation;
  connection: HomeConnectionObservation | null;
  scopeFamiliarId: string | null;
  dataScopeFamiliarId: string | null | undefined;
  familiarIds: readonly string[];
  familiars: readonly Pick<Familiar, "id" | "display_name">[];
  project: CaveProject | null;
  onOpenSession: (sessionId: string, familiarId: string | null) => void;
  onOpenSessions: () => void;
  onOpenSettings: () => void;
  onRefresh: () => void;
};

const OBSERVATION_COPY = {
  loading: "Checking this scope’s session list…",
  current: "Session list received",
  partial: "Partial session list. Some observations are unavailable.",
  stale: "Last-known session list. Refresh is delayed or failed.",
  unavailable: "Session list unavailable. Attention and work cannot be confirmed.",
};

function closeOnEscape(event: KeyboardEvent<HTMLDetailsElement>) {
  if (event.key !== "Escape" || !event.currentTarget.open) return false;
  event.preventDefault();
  event.stopPropagation();
  event.currentTarget.open = false;
  event.currentTarget.querySelector("summary")?.focus();
  return true;
}

export function HomeOverview(props: Props) {
  const id = useId();
  const tick = useMinuteTick();
  const now = useMemo(() => Date.now(), [tick, props.observation.checkedAt, props.connection?.checkedAt]);
  const freshness = homeOverviewFreshness(props.observation, props.scopeFamiliarId, now);
  const rows = homeOverviewRows({ ...props, projectRoot: props.project?.root ?? null });
  const unknownRows = rows.outcomes.filter((row) => homeOverviewSessionState(row).key === "unknown");
  const scopeMatches = props.observation.scopeFamiliarId === props.scopeFamiliarId;
  const names = new Map(props.familiars.map((familiar) => [familiar.id, familiar.display_name]));
  const connection = props.connection;
  const connectionAge = connection ? now - Date.parse(connection.checkedAt) : NaN;
  const connectionOld = connection && (connectionAge >= HOME_OVERVIEW_STALE_MS || connectionAge < -HOME_OVERVIEW_STALE_MS);
  const connectionLabel = !connection ? "Connection not checked"
    : connectionOld ? "Connection check is stale"
      : connection.result.kind === "running" ? `${connection.result.targetMode === "hub" ? "Hub" : "Local Coven"} connection reported running`
        : connection.result.kind === "transitioning" ? `Daemon ${connection.result.state}`
          : connection.result.kind === "offline" ? "Local Coven daemon is offline"
            : connection.result.kind === "auth-expired" ? "Connection access must be checked" : "Connection status unavailable";

  // A status change may move a row between sections. Restore its focused
  // trigger only if React removed that exact node; never steal another focus.
  const focused = useRef<{ key: string; node: HTMLElement } | null>(null);
  const conversationsButton = useRef<HTMLButtonElement>(null);
  const buttons = useRef(new Map<string, HTMLElement>());
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set());
  useLayoutEffect(() => {
    const previous = focused.current;
    if (previous && !previous.node.isConnected && document.activeElement === document.body) {
      const button = buttons.current.get(previous.key);
      if (!button) {
        focused.current = null;
        conversationsButton.current?.focus({ preventScroll: true });
        return;
      }
      // The row may have moved into an overflow disclosure.
      for (let parent = button.parentElement; parent; parent = parent.parentElement) {
        if (parent instanceof HTMLDetailsElement && parent.querySelector(":scope > summary") !== button) parent.open = true;
      }
      button.focus({ preventScroll: true });
    }
  });

  function renderRow(row: SessionRow) {
    const state = homeOverviewSessionState(row);
    const summaryKey = JSON.stringify([row.id, "summary"]);
    const openKey = JSON.stringify([row.id, "open"]);
    return <li key={row.id} className="home-overview__item">
      <details open={expanded.has(row.id)} onToggle={(event) => {
        const open = event.currentTarget.open;
        setExpanded((previous) => {
          if (previous.has(row.id) === open) return previous;
          const next = new Set(previous);
          if (open) next.add(row.id); else next.delete(row.id);
          return next;
        });
      }} onKeyDown={(event) => {
        if (!closeOnEscape(event)) return;
        setExpanded((previous) => { const next = new Set(previous); next.delete(row.id); return next; });
      }}>
      <summary className="home-overview__row focus-ring" data-home-session={row.id}
        ref={(node) => { if (node) buttons.current.set(summaryKey, node); else buttons.current.delete(summaryKey); }}
        onFocus={(event) => { focused.current = { key: summaryKey, node: event.currentTarget }; }}
        onBlur={(event) => { if (event.relatedTarget || event.currentTarget.isConnected) focused.current = null; }}>
        <Icon name={state.icon} width={16} aria-hidden />
        <span className="home-overview__body"><span className="home-overview__title">{row.title || "Untitled session"}</span>
          <span className="home-overview__meta">{row.familiarId ? names.get(row.familiarId) ?? row.familiarId : "Familiar not recorded"} · {state.label} · <RelativeTime iso={row.updated_at} now={now} fallback="Update time not reported" /></span>
        </span>
        <span className="home-overview__hint">Details</span>
        <Icon name="ph:caret-right" width={12} aria-hidden />
      </summary>
      <div className="home-overview__references">
        <dl><dt>Session</dt><dd><code>{row.id}</code></dd><dt>Familiar reference</dt><dd><code>{row.familiarId || "Not recorded"}</code></dd><dt>Project root</dt><dd><code>{row.project_root || "Not recorded"}</code></dd><dt>Governed identity revision</dt><dd>Not supplied by this session list</dd></dl>
        <Button variant="ghost" aria-label={`Open conversation: ${row.title || "Untitled session"}`}
          ref={(node) => { if (node) buttons.current.set(openKey, node); else buttons.current.delete(openKey); }}
          onFocus={(event) => { focused.current = { key: openKey, node: event.currentTarget }; }} onBlur={(event) => { if (event.relatedTarget || event.currentTarget.isConnected) focused.current = null; }}
          onClick={() => props.onOpenSession(row.id, row.familiarId ?? null)}>Open conversation</Button>
      </div>
      </details>
    </li>;
  }

  function group(key: string, title: string, items: readonly SessionRow[]) {
    return <section className="home-overview__group" aria-labelledby={`${id}-${key}`}>
      <h3 tabIndex={-1} id={`${id}-${key}`}>{title}<span> · {items.length}</span></h3>
      <ul>{items.slice(0, 3).map(renderRow)}</ul>{items.length > 3 ? <Disclosure className="home-overview__more" summary={`${items.length - 3} more observations`}><DisclosureList>{items.slice(3).map(renderRow)}</DisclosureList></Disclosure> : null}
    </section>;
  }

  const observed = [...rows.attention, ...rows.elsewhere, ...rows.running, ...rows.outcomes];
  const currentScope = freshness === "current" && props.dataScopeFamiliarId === props.scopeFamiliarId;
  const canConfirmEmpty = currentScope && rows.unbound === 0 && !observed.some(row => homeOverviewSessionState(row).key === "unknown");
  const updated = observed.map(row => Date.parse(row.updated_at ?? ""));
  const inLastDay = updated.filter(time => time <= now && time > now - 24 * 60 * 60 * 1000).length;
  const metrics = [
    { target: rows.attention.length ? "attention" : "elsewhere", label: "Needs you", count: rows.attention.length + rows.elsewhere.length, complete: canConfirmEmpty },
    { target: "running", label: "In progress", count: rows.running.length, complete: canConfirmEmpty },
    { target: null, label: "Updated in 24h", count: inLastDay, complete: rows.unbound === 0 && updated.every(time => Number.isFinite(time) && time <= now) },
  ];
  const needsStatus = freshness !== "current" || !connection || connectionOld || connection.result.kind !== "running";
  return <section className="home-overview" aria-labelledby={`${id}-title`} data-observation={freshness}>
    <header className="home-overview__header">
      <h2 id={`${id}-title`} className="home-section-heading">Workspace activity</h2>
      <div className="home-overview__actions">
        <Button variant="ghost" size="sm" ref={conversationsButton} aria-label="Conversations" title="Conversations" onClick={props.onOpenSessions}>
          <Icon className="home-overview__conversations-icon" name="ph:chat-circle-dots-bold" width={16} height={16} />
          <span className="home-overview__conversations-label">Conversations</span>
        </Button>
        <Button variant="ghost" size="sm" aria-label="Connection settings" title="Connection settings" onClick={props.onOpenSettings}><Icon name="ph:gear-six" width={15} aria-hidden /></Button>
        <Button variant="ghost" size="sm" aria-label="Refresh observations" title="Refresh observations" onClick={props.onRefresh}><Icon name="ph:arrow-clockwise" width={15} aria-hidden /></Button>
      </div>
    </header>
    {needsStatus ? <p className="home-overview__note">{scopeMatches && props.observation.accessDenied ? "Session access must be checked. Previous observations are hidden." : freshness !== "current" ? OBSERVATION_COPY[freshness] : connectionLabel}</p> : null}
    {rows.unbound ? <p className="home-overview__note">Some observations lack familiar or project references. This view cannot confirm complete identity or attention coverage.</p> : null}
    {currentScope && (
      <dl className="home-overview__metrics" aria-label="Session activity">
        {metrics.map(({ label, count, complete, target }) => (
          <div key={label} data-active={count > 0}>
            <dt>{target && count > 0 ? (
              <button type="button" className="home-overview__jump focus-ring" onClick={() => document.getElementById(`${id}-${target}`)?.focus()}>
                {label}<Icon name="ph:arrow-down" width={12} aria-hidden />
              </button>
            ) : label}</dt>
            <dd>{complete ? count : count > 0 ? <><span className="sr-only">At least </span>{count}<span aria-hidden>+</span></> : <><span aria-hidden>—</span><span className="sr-only">Unknown</span></>}</dd>
          </div>
        ))}
      </dl>
    )}
    {rows.attention.length > 0 && group("attention", "Needs you", rows.attention)}
    {rows.elsewhere.length ? group("elsewhere", "Needs you in other permitted projects", rows.elsewhere) : null}
    {rows.running.length > 0 && group("running", "Reported work", rows.running)}
    {unknownRows.length ? group("unknown", "Execution state unavailable", unknownRows) : null}
    {canConfirmEmpty && !rows.attention.length && !rows.running.length && !rows.elsewhere.length ? <p className="sr-only">No work needs your attention.</p> : null}
  </section>;
}
