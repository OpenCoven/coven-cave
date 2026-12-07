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
  const { sessions, observation, dataScopeFamiliarId, scopeFamiliarId, familiarIds, project } = props;
  const rows = useMemo(() => homeOverviewRows({
    sessions, observation, dataScopeFamiliarId, scopeFamiliarId, familiarIds, projectRoot: project?.root ?? null,
  }), [sessions, observation, dataScopeFamiliarId, scopeFamiliarId, familiarIds, project]);
  const [activityOpen, setActivityOpen] = useState(false);
  const attention = [...rows.attention, ...rows.elsewhere];
  const titleCounts = new Map<string, number>();
  for (const row of attention) {
    const title = row.title || "Untitled session";
    titleCounts.set(title, (titleCounts.get(title) ?? 0) + 1);
  }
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
    const reason = row.attention?.reason;
    const action = reason === "approval" || reason === "decision" || reason === "credentials" || state.key === "blocked" ? "Review"
      : reason === "input" ? "Reply" : "Resume";
    const title = row.title || "Untitled session";
    const projectName = row.project_root?.split(/[\\/]/).filter(Boolean).at(-1);
    const repeated = (titleCounts.get(title) ?? 0) > 1;
    const reference = repeated ? row.id.slice(-8) : null;
    const actionKey = JSON.stringify([row.id, "open"]);
    const infoKey = JSON.stringify([row.id, "summary"]);
    return (
      <li key={row.id} className="home-overview__item">
        <button type="button" className="home-overview__row focus-ring" data-home-session={row.id}
          ref={node => { if (node) buttons.current.set(actionKey, node); else buttons.current.delete(actionKey); }}
          onFocus={event => { focused.current = { key: actionKey, node: event.currentTarget }; }}
          onBlur={event => { if (event.relatedTarget || event.currentTarget.isConnected) focused.current = null; }}
          onClick={() => props.onOpenSession(row.id, row.familiarId ?? null)}
          aria-label={`${action}: ${title}${reference ? `, ${projectName ?? "familiar workspace"}, ${reference}` : ""}`}>
          <Icon name={state.icon} width={16} aria-hidden />
          <span className="home-overview__body">
            <span className="home-overview__title">{title}</span>
            <span className="home-overview__meta">
              {row.familiarId ? names.get(row.familiarId) ?? row.familiarId : "Familiar not recorded"}
              {" · "}{projectName || "Project not recorded"}
              {" · "}{reason === "approval" && state.key !== "unknown" ? "Approval requested" : reason === "input" && state.key !== "unknown" ? "Input requested" : state.label}
              {" · "}<RelativeTime iso={row.updated_at} now={now} fallback="Update time not reported" />
              {reference ? ` · ${reference}` : ""}
            </span>
          </span>
          <span className="home-overview__action">{action}</span>
          <Icon name="ph:caret-right" width={12} aria-hidden />
        </button>
        <details className="home-overview__session-info" open={expanded.has(row.id)}
          onToggle={event => {
            const open = event.currentTarget.open;
            setExpanded(previous => {
              if (previous.has(row.id) === open) return previous;
              const next = new Set(previous);
              if (open) next.add(row.id); else next.delete(row.id);
              return next;
            });
          }}
          onKeyDown={closeOnEscape}>
          <summary className="focus-ring" aria-label={`Session info: ${title}`}
            ref={node => { if (node) buttons.current.set(infoKey, node); else buttons.current.delete(infoKey); }}
            onFocus={event => { focused.current = { key: infoKey, node: event.currentTarget }; }}
            onBlur={event => { if (event.relatedTarget || event.currentTarget.isConnected) focused.current = null; }}>
            <Icon name="ph:info" width={14} aria-hidden />
          </summary>
          {expanded.has(row.id) ? <div className="home-overview__references">
            <dl>
              <dt>Session</dt><dd><code>{row.id}</code></dd>
              <dt>Familiar reference</dt><dd><code>{row.familiarId || "Not recorded"}</code></dd>
              <dt>Project root</dt><dd><code>{row.project_root || "Not recorded"}</code></dd>
              <dt>Governed identity revision</dt><dd>Not supplied by this session list</dd>
            </dl>
          </div> : null}
        </details>
      </li>
    );
  }

  function group(key: string, title: string, items: readonly SessionRow[], compact = false) {
    return (
      <section className="home-overview__group" aria-labelledby={`${id}-${key}`}>
        <h3 className={compact ? "sr-only" : undefined} tabIndex={-1} id={`${id}-${key}`}>{title}<span> · {items.length}</span></h3>
        <ul>{items.slice(0, 3).map(renderRow)}</ul>
        {items.length > 3 ? <Disclosure className="home-overview__more" summary={`Show ${items.length - 3} more`}>
          <DisclosureList>{items.slice(3).map(renderRow)}</DisclosureList>
        </Disclosure> : null}
      </section>
    );
  }

  const observed = [...attention, ...rows.running, ...rows.outcomes];
  const currentScope = freshness === "current" && props.dataScopeFamiliarId === props.scopeFamiliarId;
  const canConfirmEmpty = currentScope && rows.unbound === 0 && !observed.some(row => homeOverviewSessionState(row).key === "unknown");
  const updated = activityOpen ? observed.map(row => Date.parse(row.updated_at ?? "")) : [];
  const inLastDay = updated.filter(time => time <= now && time > now - 24 * 60 * 60 * 1000).length;
  const metrics = [
    { label: "Needs you", count: attention.length, complete: canConfirmEmpty },
    { label: "In progress", count: rows.running.length, complete: canConfirmEmpty },
    { label: "Updated in 24h", count: inLastDay, complete: rows.unbound === 0 && updated.every(time => Number.isFinite(time) && time <= now) },
  ];
  const partial = freshness === "partial" || (currentScope && !canConfirmEmpty);
  const status = partial ? "Partial data"
    : freshness === "stale" ? "Last known activity"
    : freshness === "loading" ? "Checking activity…"
    : freshness === "unavailable" ? "Activity unavailable" : null;
  return (
    <section className="home-overview" aria-labelledby={`${id}-title`} data-observation={freshness}>
      <header className="home-overview__header">
        <div className="home-overview__heading">
          <h2 id={`${id}-title`}>Needs you</h2>
          {status ? <span className="home-overview__status" role="status">{status}</span> : null}
        </div>
        <Button variant="ghost" size="sm" ref={conversationsButton} aria-label="Conversations" onClick={props.onOpenSessions}>
          <Icon className="home-overview__conversations-icon" name="ph:chat-circle-dots-bold" width={16} height={16} />
          <span className="home-overview__conversations-label">Conversations</span>
        </Button>
      </header>
      {attention.length ? group("attention", "Needs you", attention, true) : (
        <p className="home-overview__note">
          {canConfirmEmpty ? "You’re caught up."
            : freshness === "loading" ? "Checking for items that need you."
            : "Open Activity details to check what’s available."}
        </p>
      )}
      <Disclosure className="home-overview__activity" summary="Activity details"
        onToggle={event => setActivityOpen(event.currentTarget.open)}>
        {activityOpen ? <div className="home-overview__activity-body">
          <p className="home-overview__note">{scopeMatches && props.observation.accessDenied
            ? "Session access must be checked. Previous observations are hidden."
            : OBSERVATION_COPY[freshness]}</p>
          <p className="home-overview__note">{connectionLabel}</p>
          {rows.unbound ? <p className="home-overview__note">Some observations lack familiar or project references.</p> : null}
          {currentScope ? <dl className="home-overview__metrics" aria-label="Session activity">
            {metrics.map(({ label, count, complete }) => <div key={label} data-active={count > 0}>
              <dt>{label}</dt>
              <dd>{complete ? count : count > 0 ? <><span className="sr-only">At least </span>{count}<span aria-hidden>+</span></> : <><span aria-hidden>—</span><span className="sr-only">Unknown</span></>}</dd>
            </div>)}
          </dl> : null}
          {rows.running.length ? group("running", "Reported work", rows.running) : null}
          {unknownRows.length ? group("unknown", "Execution state unavailable", unknownRows) : null}
          <div className="home-overview__actions">
            <Button variant="ghost" size="sm" onClick={props.onRefresh}>Refresh observations</Button>
            <Button variant="ghost" size="sm" onClick={props.onOpenSettings}>Connection settings</Button>
          </div>
        </div> : <div hidden />}
      </Disclosure>
    </section>
  );
}
