"use client";

import { RangeInput } from "@opencoven/ui/components/ui/range-input";
import { ChartRoomClaimRecord } from "./chart-room-claim-record";
import { ChartRoomHandoffReference } from "./chart-room-handoff-reference";
import { StandardSelect } from "@/components/ui/select";
import { DisclosurePanel } from "@/components/ui/disclosure";
import { ChartNodeFace } from "./chart-room-graph";
import { CHART_STAGES } from "./chart-room-model";
import { ChartRoomSchedule } from "./chart-room-schedule";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { Button } from "@opencoven/ui/components/ui/button";
import { replayEvents, replayFrame, replayMatchesProject, type ProjectReplay, type ReplayStep } from "@/lib/chart-room-replay";
import { useLatestAsyncData } from "@/lib/use-role-surfaces";
import "./chart-room-replay.css";

const stageNames = new Map<string, string>(CHART_STAGES.map(stage => [stage.id, stage.name]));

type Project = { id: string; name: string };

export type ReplayCursor = { project: string | null; epoch: string; sequence: number; stepId: string | null };
type ReturnLive = (cursor: ReplayCursor | null, inspect: boolean) => Promise<string | null>;

export function ChartRoomReplay({ projects, initialProject, cursor, onLive }: {
  projects: Project[];
  initialProject: string | null;
  cursor: ReplayCursor | null;
  onLive: ReturnLive;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { heading.current?.focus(); }, []);
  const [project, setProject] = useState(initialProject ?? "");
  const [returnError, setReturnError] = useState<string | null>(null);
  const load = useCallback(async () => {
    const query = project ? new URLSearchParams({ project }) : new URLSearchParams({ unassigned: "1" });
    const response = await fetch(`/api/board/replay?${query}`, { cache: "no-store" });
    if (!response.ok) throw new Error("History unavailable");
    const payload = await response.json() as { stream?: ProjectReplay | null } | null;
    if (payload?.stream === null) return { stream: null };
    const stream = payload?.stream;
    if (!stream || !replayMatchesProject(stream, project || null)) {
      throw new Error("Invalid history for this project");
    }
    return { stream };
  }, [project]);
  const { data, error, reload } = useLatestAsyncData({
    load, scopeKey: project, errorMessage: "Board history could not be verified.",
  });
  return <section className="cr-replay" aria-label="Chart Room replay">
    <header><h2 ref={heading} tabIndex={-1}>Chart Room replay</h2>
      <div className="cr-replay-picker"><span>Project</span><StandardSelect label="Project" value={project} onChange={setProject}
        options={[{ value: "", label: "Unassigned work" }, ...projects.map(p => ({ value: p.id, label: p.name }))]}/></div>
      {!data?.stream && <Button variant="primary" onClick={async () => setReturnError(await onLive(null, false))}>Return to live</Button>}
    </header>
    {returnError && <p role="alert">{returnError}</p>}
    {error ? <p role="alert">{error} <Button onClick={() => void reload()}>Retry</Button></p>
      : !data ? <p role="status">Loading history…</p>
      : data.stream?.changes.some((revision, index) => revision.sequence !== data.stream!.baseline.sequence + index + 1)
        ? <div role="alert">Recorded history has a gap. <Button onClick={() => void reload()}>Retry history</Button> <Button variant="primary" onClick={async () => setReturnError(await onLive(null, false))}>Return to live</Button></div>
      : data.stream ? <Timeline key={JSON.stringify([data.stream.projectId, data.stream.epoch])} stream={data.stream} cursor={cursor} onLive={onLive}/>
      : <p>No recorded history for this scope. Coverage begins when a Board change is saved.</p>}
  </section>;
}

function Timeline({ stream, cursor, onLive }: { stream: ProjectReplay; cursor: ReplayCursor | null; onLive: ReturnLive }) {
  const arrowId = useId();
  const revisions = useMemo(() => [stream.baseline, ...stream.changes], [stream]);
  const savedIndex = cursor?.project === stream.projectId && cursor.epoch === stream.epoch ? revisions.findIndex(r => r.sequence === cursor.sequence) : -1;
  const expiredCursor = cursor?.project === stream.projectId && cursor.epoch === stream.epoch &&
    cursor.sequence < stream.baseline.sequence;
  const [index, setIndex] = useState(savedIndex >= 0 ? savedIndex : expiredCursor ? 0 : revisions.length - 1);
  const [liveError, setLiveError] = useState<string | null>(null);
  const [openingLive, setOpeningLive] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [selected, setSelected] = useState<string | null>(savedIndex >= 0 ? cursor?.stepId ?? null : null);
  const revision = revisions[index];
  const reviewKey = "cave:chart-room:reviewed:" + JSON.stringify([stream.projectId, stream.epoch]);
  const [reviewed, setReviewed] = useState<number | null>(() => {
    try {
      const value = localStorage.getItem(reviewKey);
      return value !== null && /^\d+$/.test(value) ? Number(value) : null;
    } catch { return null; }
  });
  const [reviewError, setReviewError] = useState(false);
  const firstUnreviewed = reviewed === null ? -1 : revisions.findIndex(item => item.sequence > reviewed);
  const reviewGap = reviewed !== null && reviewed + 1 < stream.baseline.sequence;
  function markReviewed() {
    try {
      localStorage.setItem(reviewKey, String(revision.sequence));
      setReviewed(revision.sequence);
      setReviewError(false);
    } catch { setReviewError(true); }
  }
  const revisionLabel = `Revision ${revision.sequence} · ${new Date(revision.at).toLocaleString()}`;
  const frame = useMemo(() => replayFrame(stream, revision.sequence), [stream, revision.sequence]);
  const [eventFilter, setEventFilter] = useState("");
  const [since, setSince] = useState("");
  const [until, setUntil] = useState("");
  const invalidRange = Boolean(since && until && since > until);
  const entries = useMemo(() => {
    const known = new Map<string, ReplayStep>();
    return revisions.map((item, i) => item.steps.map(step => {
      const events = i ? replayEvents(known.get(step.id), step) : [];
      known.set(step.id, step);
      return { step, events };
    }));
  }, [revisions]);
  const eventKinds = useMemo(() => Array.from(new Set(entries.flatMap(rows =>
    rows.flatMap(row => row.events.map(event => event.kind))))).sort(), [entries]);
  const startTime = since ? Date.parse(since + "T00:00:00") : -Infinity;
  const endTime = until ? Date.parse(until + "T23:59:59.999") : Infinity;
  const coverageLabel = stream.baseline.sequence > 0 ? "Earliest retained snapshot" : "Coverage begins";
  const filteredLog = revisions.flatMap<{ i: number; stepId: string | null; title?: string; text: string }>((item, i) => {
    const recordedAt = Date.parse(item.at);
    if (recordedAt < startTime || recordedAt > endTime) return [];
    if (i === 0 && !eventFilter) return [{ i, stepId: null, text: coverageLabel }];
    return entries[i].flatMap(row => {
      const events = row.events.filter(event => !eventFilter || event.kind === eventFilter);
      return events.length ? [{ i, stepId: row.step.id, title: row.step.title, text: events.map(event => event.text).join(" · ") }] : [];
    });
  });
  const historyFilters = <>
      <div className="cr-replay-controls">
        <div className="cr-replay-picker"><span>Change type</span><StandardSelect label="Change type" value={eventFilter} onChange={setEventFilter}
          options={[{ value: "", label: "All changes" }, ...eventKinds.map(kind => ({ value: kind, label: kind }))]}/></div>
        <label>From date <input type="date" max={until || undefined} value={since} onChange={e => setSince(e.target.value)}/></label>
        <label>Through date <input type="date" min={since || undefined} value={until} onChange={e => setUntil(e.target.value)}/></label>
        {(eventFilter || since || until) && <Button onClick={() => {
          setEventFilter(""); setSince(""); setUntil("");
        }}>Clear history filters</Button>}
      </div>
      {invalidRange && <p role="status">Choose an end date on or after the start date.</p>}
  </>;
  const nextPlanningChange = entries.findIndex((rows, i) => i > index && rows.some(row =>
    row.events.some(event => event.kind !== "Task")));
  const currentSummary = index === 0 ? coverageLabel : entries[index].map(row =>
    row.step.title + " · " + row.events.map(event => event.text).join(" · ")).join(" · ");
  // Assign slots once in order of first appearance. Seeking never moves a surviving node.
  const positions = useMemo(() => {
    const slots = new Map<string, { x: number; y: number }>();
    const rows = new Map<number, number>();
    for (const item of revisions) for (const step of item.steps) {
      if (slots.has(step.id)) continue;
      let x = 0;
      for (const dep of step.dependencies) {
        const parent = dep.taskId && slots.get(dep.taskId);
        if (parent) x = Math.max(x, parent.x + 208);
      }
      const row = rows.get(x) ?? 0;
      slots.set(step.id, { x, y: row * 100 });
      rows.set(x, row + 1);
    }
    return slots;
  }, [revisions]);
  const size = useMemo(() => {
    let width = 220, height = 80;
    for (const step of frame) {
      const pos = positions.get(step.id)!;
      width = Math.max(width, pos.x + 200);
      const returnEdge = step.dependencies.some(dep => dep.taskId && (positions.get(dep.taskId)?.x ?? -1) >= pos.x);
      height = Math.max(height, pos.y + (returnEdge ? 94 : 80));
    }
    return { width, height };
  }, [positions, frame]);
  const stepsById = useMemo(() => new Map(frame.map(step => [step.id, step])), [frame]);
  const chosen = selected ? stepsById.get(selected) : undefined;
  const selectedHistory = chosen ? filteredLog.filter(row => row.stepId === chosen.id ||
    (row.i === 0 && stream.baseline.steps.some(step => step.id === chosen.id))).map(row => ({
      ...row, text: row.i === 0 ? "Present at coverage start" : row.text,
    })) : [];
  const dependentSteps = useMemo(() => selected
    ? frame.flatMap(step => {
        const links = step.dependencies.filter(dep => dep.taskId === selected);
        return links.length ? [{ step, links }] : [];
      })
    : [], [frame, selected]);
  const mapRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !chosen) return;
    const reveal = () => {
      const node = map.querySelector('[aria-pressed="true"]');
      if (!node) return;
      const bounds = map.getBoundingClientRect();
      const box = node.getBoundingClientRect();
      if (box.right > bounds.right) map.scrollLeft += box.right - bounds.right + 8;
      else if (box.left < bounds.left) map.scrollLeft -= bounds.left - box.left + 8;
      if (box.bottom > bounds.bottom) map.scrollTop += box.bottom - bounds.bottom + 8;
      else if (box.top < bounds.top) map.scrollTop -= bounds.top - box.top + 8;
    };
    reveal();
    const observer = new ResizeObserver(reveal);
    observer.observe(map);
    return () => observer.disconnect();
  }, [chosen, positions]);
  const inspectorId = useId();
  function inspectRelated(id: string) {
    setPlaying(false);
    setSelected(id);
    document.getElementById(inspectorId)?.focus();
  }
  async function returnLive(inspect: boolean) {
    setPlaying(false);
    setOpeningLive(true);
    try {
      setLiveError(await onLive({ project: stream.projectId, epoch: stream.epoch, sequence: revision.sequence, stepId: chosen?.id ?? null }, inspect));
    } finally {
      setOpeningLive(false);
    }
  }
  function seek(next: number) { setPlaying(false); setIndex(next); }
  useEffect(() => {
    if (!playing) return;
    const timer = window.setTimeout(() => {
      if (index + 1 < revisions.length) setIndex(index + 1);
      else setPlaying(false);
    }, 1100);
    return () => window.clearTimeout(timer);
  }, [playing, index, revisions.length]);
  return <>
    <p>Historical view · Read only · Coverage from {new Date(stream.baseline.at).toLocaleString()}</p>
    {stream.baseline.sequence > 0 && <p>Earlier revisions have expired. Replay starts at revision {stream.baseline.sequence}.</p>}
    {cursor && cursor.project === stream.projectId && savedIndex < 0 && <p role="status">{expiredCursor
      ? `Your saved revision ${cursor.sequence} has expired. The earliest retained revision is ${stream.baseline.sequence}.`
      : "Your saved revision is outside the retained history."}</p>}
    <DisclosurePanel summary="Review progress">
      <p role="status">{reviewed === null ? "Choose a revision to remember where you finished reviewing this project." :
        `Reviewed through revision ${reviewed}. ${firstUnreviewed < 0 ? "You’re up to date." : "Newer revisions are available."}`}</p>
      {reviewGap && <p>Unreviewed revisions have expired. The earliest available revision is {stream.baseline.sequence}.</p>}
      <Button disabled={reviewed !== null && reviewed >= revision.sequence} onClick={markReviewed}>Mark reviewed through this revision</Button>
      {firstUnreviewed >= 0 && <Button onClick={() => seek(firstUnreviewed)}>{reviewGap ? "Go to earliest available revision" : "Go to first unreviewed revision"}</Button>}
      {reviewError && <p role="alert">Review progress could not be saved in this browser.</p>}
    </DisclosurePanel>
    {liveError && <p role="alert">{liveError}</p>}
    <div className="cr-replay-controls">
      <Button variant="primary" disabled={openingLive} onClick={() => void returnLive(false)}>Return to live</Button>
      <div className="cr-replay-transport" role="group" aria-label="Playback controls">
      <Button disabled={!index} onClick={() => seek(index - 1)}>Previous change</Button>
      <Button disabled={revisions.length < 2} onClick={() => {
        if (!playing && index === revisions.length - 1) setIndex(0);
        setPlaying(!playing);
      }}>{playing ? "Pause" : "Play"}</Button>
      <Button disabled={index + 1 >= revisions.length} onClick={() => seek(index + 1)}>Next change</Button>
      </div>
      {nextPlanningChange >= 0 && <Button variant="ghost" title="Skip task additions and renames" onClick={() => seek(nextPlanningChange)}>Next planning change</Button>}
      <div className="cr-replay-scrubber">
        <progress aria-hidden="true" max={Math.max(1, revisions.length - 1)} value={index}/>
        <RangeInput className="focus-ring" aria-label="Replay position" aria-valuetext={revisionLabel} min={0} max={revisions.length - 1} value={index} onChange={e => seek(Number(e.target.value))}/>
      </div>
      <output>{revisionLabel}</output>
    </div>
    <p aria-live={playing ? "off" : "polite"}>{currentSummary}</p>
    <div ref={mapRef} className="cr-replay-map" tabIndex={0} onFocusCapture={() => setPlaying(false)} aria-label="Scrollable historical graph">
      <svg width={size.width} height={size.height} role="group" aria-label={`Historical graph with ${frame.length} ${frame.length === 1 ? "task" : "tasks"}`}>
        <defs><marker id={arrowId} viewBox="0 0 10 10" refX="10" refY="5" markerWidth="8" markerHeight="8" orient="auto">
          <path d="M0 0 L10 5 L0 10 Z" fill="var(--muted-foreground)"/>
        </marker></defs>
        {frame.flatMap(step => step.dependencies.map(dep => {
          const source = dep.taskId && stepsById.has(dep.taskId) && positions.get(dep.taskId);
          if (!source) return null;
          const target = positions.get(step.id)!;
          if (source.x >= target.x) {
            // Use the gutter so a returning arrow stays visible beside its target.
            const gutterX = source.x + 190;
            const gutterY = target.y + 90;
            const path = `M ${source.x + 177} ${source.y + 39} H ${gutterX} V ${gutterY} H ${target.x + 132} V ${target.y + 79}`;
            return <path key={step.id + "/" + dep.id} className="cr-replay-return-edge" data-state={dep.state} d={path} markerEnd={`url(#${arrowId})`}><title>{dep.label} · {dep.state}</title></path>;
          }
          return <line key={step.id + "/" + dep.id} data-state={dep.state} markerEnd={`url(#${arrowId})`} x1={source.x + 176} y1={source.y + 39} x2={target.x} y2={target.y + 39}><title>{dep.label} · {dep.state}</title></line>;
        }))}
        {frame.map((step, position) => {
          const p = positions.get(step.id)!;
          return <g key={step.id} role="button" aria-label={`Inspect ${step.title}`} aria-pressed={chosen?.id === step.id}
            tabIndex={(chosen ? chosen.id === step.id : position === 0) ? 0 : -1}
            onClick={() => inspectRelated(step.id)}
            onKeyDown={event => {
              if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                inspectRelated(step.id);
              } else if (["ArrowRight", "ArrowDown", "ArrowLeft", "ArrowUp"].includes(event.key)) {
                event.preventDefault();
                const forward = event.key === "ArrowRight" || event.key === "ArrowDown";
                const next = forward ? event.currentTarget.nextElementSibling : event.currentTarget.previousElementSibling;
                if (next instanceof SVGElement && next.getAttribute("role") === "button") next.focus();
              }
            }}
            transform={`translate(${p.x + 1} ${p.y + 1})`} data-changed={index > 0 && revision.steps.some(s => s.id === step.id)}>
            <title>{step.title}</title>
            <foreignObject width={176} height={78}>
              <div className="cr-graph__node cr-replay-node">
                <ChartNodeFace title={step.title} status={stageNames.get(step.status) ?? step.status} state={step.status}/>
              </div>
            </foreignObject>
          </g>;
        })}
      </svg>
    </div>
    {frame.some(step => step.dependencies.some(dep => dep.taskId && stepsById.has(dep.taskId))) && <small>Arrows point to dependent tasks. Dashed lines show unresolved dependencies. Solid lines show resolved dependencies.{frame.some(step => step.dependencies.some(dep => dep.state === "waived" && dep.taskId && stepsById.has(dep.taskId))) && " Dotted lines show waived dependencies."}</small>}
    <div className="cr-replay-picker"><span>Inspect a step</span><StandardSelect id={inspectorId} label="Inspect a step" value={chosen?.id ?? ""}
      onChange={id => { setPlaying(false); setSelected(id); }}
      options={[{ value: "", label: "Choose a step" }, ...frame.map(step => ({ value: step.id, label: step.title }))]}/></div>
    {chosen && <section aria-label="Recorded step" onFocusCapture={() => setPlaying(false)}><h3>{chosen.title}</h3><p className="cr-replay-meta"><span className="cr-state" data-state={chosen.status}>{stageNames.get(chosen.status) ?? chosen.status}</span> {chosen.owner ?? "Unassigned"}{chosen.requiresApproval && " · Approval required"}</p>
      {chosen.approvals?.map(gate => <p key={gate.id}><strong>{gate.label}</strong> · {gate.outcome}</p>)}
      <ChartRoomSchedule label="Recorded schedule" startDate={chosen.startDate} endDate={chosen.endDate}/>
      {chosen.handoff && <><p>Prepared, unsent · {chosen.handoff.sender} to {chosen.handoff.recipient} · {chosen.handoff.instruction}</p><ChartRoomHandoffReference handoff={chosen.handoff} taskId={chosen.id}/></>}
      {(chosen.nextInstruction || chosen.nextActor) && <div role="group" aria-label="Recorded next step">
        <p>{chosen.nextInstruction ?? "Instruction unavailable at this revision"}</p>
        <p>Assigned to: {chosen.nextActor ?? "unassigned"}</p>
      </div>}
      {chosen.claims?.map(claim => <ChartRoomClaimRecord key={claim.id} claim={claim}/>)}
      {chosen.incompleteDependencies && <p>Some dependency records were unreadable at this revision.</p>}
      <ul aria-label="Dependencies">{chosen.dependencies.map(dep => {
        const prerequisite = dep.taskId && stepsById.get(dep.taskId);
        const kindLabel = { task: "Prerequisite", github: "GitHub", human: "Human input", credential: "Credential", service: "Service", execution: "Execution", external: "External dependency" }[dep.kind];
        const stateLabel = { unresolved: "Open", resolved: "Resolved", waived: "Waived" }[dep.state];
        return <li key={dep.id}><strong>{dep.label}</strong> · {kindLabel} · {stateLabel}
          {dep.kind === "external" && ` · Waiting since ${dep.waitStartedAt ?? "unknown"} · Follow up ${dep.followUpAt ?? "unscheduled"}`}
          {dep.state !== "unresolved" && <span> · Resolution recorded by {dep.resolvedBy ?? "unknown"}
            {dep.resolvedAt && <> · <time dateTime={dep.resolvedAt}>{new Date(dep.resolvedAt).toLocaleString()}</time></>}
          </span>}
          {dep.evidence && ` · ${dep.evidence}`}
          {dep.kind === "task" && !prerequisite && <span> · Prerequisite details are unavailable at this revision.</span>}
          {prerequisite && <Button onClick={() => inspectRelated(prerequisite.id)}>Inspect prerequisite · {prerequisite.title}</Button>}
        </li>;
      })}</ul>
      {dependentSteps.length > 0 && <DisclosurePanel key={chosen.id} summary={`Dependent tasks (${dependentSteps.length})`}>
        <ul>{dependentSteps.map(({ step, links }) => <li key={step.id}>
          <Button onClick={() => inspectRelated(step.id)}>{step.title}</Button>
          {links.map(link => <span key={link.id}> · {link.label} ({link.state})</span>)}
        </li>)}</ul>
      </DisclosurePanel>}
      <Button className="cr-replay-live-link focus-ring" variant="ghost" disabled={openingLive} onClick={() => void returnLive(true)}>Inspect live task</Button>
      <DisclosurePanel summary="Step history" role="region" aria-label="Step history">
        {historyFilters}
        {!invalidRange && !selectedHistory.length && <p role="status">No changes to this step match these filters.</p>}
        <ol>{selectedHistory.map(({ i, text }) => <li key={revisions[i].sequence}><button type="button" className="focus-ring" aria-current={i === index ? "step" : undefined} onClick={() => seek(i)}>
          Revision {revisions[i].sequence} · {text}
        </button></li>)}</ol>
      </DisclosurePanel></section>}
    <DisclosurePanel summary="Voyage log">
      {historyFilters}
      {!invalidRange && filteredLog.length === 0 && <p role="status">No changes match these filters.</p>}
      <ol>{filteredLog.map(({ i, stepId, title, text }) => <li key={JSON.stringify([i, stepId])}><button type="button" className="focus-ring" aria-current={i === index && selected === stepId ? "step" : undefined} onClick={() => {
        seek(i);
        setSelected(stepId);
        if (stepId) document.getElementById(inspectorId)?.focus();
      }}>
        Revision {revisions[i].sequence} · {title && title + " · "}{text}
      </button></li>)}</ol>
    </DisclosurePanel>
  </>;
}
