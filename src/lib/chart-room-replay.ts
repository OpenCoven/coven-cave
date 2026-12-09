import { recordedGateApprovals } from "./chart-room-approval.ts";
import type { Card } from "./cave-board-types.ts";

/** Only planning fields enter the journal. Attachments, conversations and execution credentials stay out. */
export function projectReplaySteps(cards: readonly Card[]) {
  const projects = new Map(cards.map(card => [card.id, card.projectId ?? null]));
  return cards.map(card => ({
    projectionVersion: 2 as const,
    id: card.id,
    projectId: card.projectId ?? null,
    title: card.title,
    status: card.status,
    ...(Array.isArray(card.dependencies) && card.dependencies.some(dep => dep?.kind === "human" || dep?.kind === "credential") ? { approvals: recordedGateApprovals(card) } : {}),
    ...(card.handoff ? { handoff: card.handoff } : {}),
    ...(card.claims?.length ? { claims: card.claims } : {}),
    owner: card.familiarId ?? null,
    needsHuman: card.needsHuman === true,
    requiresApproval: card.nextStep?.requiresApproval === true,
    nextActor: card.nextStep?.actorFamiliarId ?? null,
    nextInstruction: card.nextStep?.summary ?? null,
    startDate: card.startDate ?? null,
    endDate: card.endDate ?? null,
    ...(card.dependencies != null && (!Array.isArray(card.dependencies) || card.dependencies.some(dep => !dep || typeof dep !== "object"))
      ? { incompleteDependencies: true } : {}),
    dependencies: (Array.isArray(card.dependencies) ? card.dependencies : [])
      .filter(dep => dep && typeof dep === "object" && (dep.kind !== "task" || (dep.taskId && projects.get(dep.taskId) === (card.projectId ?? null))))
      .map(dep => ({ id: dep.id, kind: dep.kind, state: dep.state, taskId: dep.taskId ?? null,
        ...(dep.resolvedBy ? { resolvedBy: dep.resolvedBy } : {}),
        ...(dep.resolvedAt ? { resolvedAt: dep.resolvedAt } : {}),
        ...(dep.waitStartedAt ? { waitStartedAt: dep.waitStartedAt } : {}),
        ...(dep.followUpAt ? { followUpAt: dep.followUpAt } : {}),
        primary: dep.id === card.primaryBlockerId, label: dep.label, evidence: dep.evidence ?? null })),
  }));
}

type ProjectedStep = ReturnType<typeof projectReplaySteps>[number];
export type ReplayStep = Omit<ProjectedStep, "nextInstruction" | "projectionVersion"> & { nextInstruction?: string | null; projectionVersion?: 2 };
export type ReplayRevision = { sequence: number; at: string; steps: ReplayStep[] };
export type ProjectReplay = {
  projectId: string | null;
  epoch: string;
  baseline: ReplayRevision;
  changes: ReplayRevision[];
};
export type BoardReplay = { version: 1; projects: ProjectReplay[] };

function validReplayEvidence(step: ReplayStep): boolean {
  const text = (value: unknown) => typeof value === "string" && value.trim().length > 0;
  const timestamp = (value: unknown) => typeof value === "string" && Number.isFinite(Date.parse(value));
  const { handoff, claims } = step;
  if (step.approvals !== undefined && !(Array.isArray(step.approvals) && step.approvals.every(gate => gate && text(gate.id) && text(gate.label) && text(gate.outcome)))) return false;
  if (handoff != null && !(handoff.state === "prepared" && (handoff.marker === undefined || text(handoff.marker)) && text(handoff.id) && text(handoff.sender) &&
      text(handoff.recipient) && text(handoff.instruction) && timestamp(handoff.preparedAt))) return false;
  return claims == null || (Array.isArray(claims) && claims.every(claim => claim &&
    ["claimed", "acknowledged", "verified"].includes(claim.state) && text(claim.id) &&
    text(claim.subject) && (claim.operatorVerifiedWithoutSource === true
      ? claim.state === "claimed" && claim.source === "" : claim.operatorVerifiedWithoutSource === undefined && text(claim.source)) && text(claim.observer) && text(claim.revision) && timestamp(claim.observedAt)));
}

export function replayMatchesProject(stream: ProjectReplay, projectId: string | null): boolean {
  return stream.projectId === projectId && typeof stream.epoch === "string" && stream.epoch.trim().length > 0 && Array.isArray(stream.changes) &&
    [stream.baseline, ...stream.changes].every(revision => Number.isSafeInteger(revision?.sequence) && revision.sequence >= 0 &&
      typeof revision.at === "string" && Number.isFinite(Date.parse(revision.at)) && Array.isArray(revision.steps) &&
      revision.steps.every(step => step?.projectId === projectId && typeof step.id === "string" &&
        (step.projectionVersion === undefined || step.projectionVersion === 2) && typeof step.title === "string" && (step.nextInstruction == null || typeof step.nextInstruction === "string") && validReplayEvidence(step) && Array.isArray(step.dependencies) &&
        step.dependencies.every(dep => dep && typeof dep.id === "string" && typeof dep.label === "string" &&
          ["task", "github", "human", "credential", "service", "execution", "external"].includes(dep.kind) &&
          ["unresolved", "resolved", "waived"].includes(dep.state) &&
          (dep.taskId == null || typeof dep.taskId === "string") &&
          (dep.resolvedBy == null || typeof dep.resolvedBy === "string") &&
          (dep.resolvedAt == null || (typeof dep.resolvedAt === "string" && Number.isFinite(Date.parse(dep.resolvedAt)))) &&
          (dep.evidence == null || typeof dep.evidence === "string"))));
}

export function replayFrame(stream: ProjectReplay, sequence: number): ReplayStep[] {
  if (!Number.isInteger(sequence) || sequence < stream.baseline.sequence ||
      sequence > (stream.changes.at(-1) ?? stream.baseline).sequence) {
    throw new RangeError("Outside recorded Chart Room coverage");
  }
  const steps = new Map(stream.baseline.steps.map(step => [step.id, step]));
  let lastSequence = stream.baseline.sequence;
  for (const change of stream.changes) {
    if (lastSequence === sequence) break;
    if (change.sequence !== lastSequence + 1) throw new RangeError("Gap in recorded Chart Room history");
    lastSequence = change.sequence;
    for (const step of change.steps) steps.set(step.id, step);
  }
  return [...steps.values()];
}

function groupSteps(cards: readonly Card[]) {
  const groups = new Map<string | null, ReplayStep[]>();
  for (const step of projectReplaySteps(cards)) {
    const group = groups.get(step.projectId);
    if (group) group.push(step);
    else groups.set(step.projectId, [step]);
  }
  return groups;
}

export function captureBoardReplay(previous: BoardReplay | undefined, before: readonly Card[],
  after: readonly Card[], at: string, newEpoch: () => string): BoardReplay {
  const prior = groupSteps(before);
  const streams = new Map(previous?.projects.map(stream => [stream.projectId, stream]));
  const projects: ProjectReplay[] = [];
  for (const [projectId, current] of groupSteps(after)) {
    const original = prior.get(projectId) ?? [];
    const ids = new Set(current.map(step => step.id));
    let stream = streams.get(projectId);
    // Deletion and transfer retire this project's earlier payloads, including references.
    if (original.some(step => !ids.has(step.id))) {
      projects.push({ projectId, epoch: newEpoch(), baseline: { sequence: 0, at, steps: current }, changes: [] });
      continue;
    }
    if (!stream) stream = { projectId, epoch: newEpoch(), baseline: { sequence: 0, at, steps: original }, changes: [] };
    const old = new Map(original.map(step => [step.id, JSON.stringify(step)]));
    const steps = current.filter(step => old.get(step.id) !== JSON.stringify(step));
    if (steps.length) {
      const revision = { sequence: (stream.changes.at(-1) ?? stream.baseline).sequence + 1, at, steps };
      stream = { ...stream, changes: [...stream.changes, revision] };
      if (stream.changes.length > 128) {
        const first = stream.changes[0];
        stream = { ...stream, baseline: { ...first, steps: replayFrame(stream, first.sequence) }, changes: stream.changes.slice(1) };
      }
    }
    projects.push(stream);
  }
  return { version: 1, projects };
}

export type ReplayEventKind = "Task" | "Next step" | "Status" | "Owner" | "Approval" | "Schedule" | "Dependency" | "Evidence" | "Handoff";
type ReplayEvent = { kind: ReplayEventKind; text: string };

export function replayEvents(previous: ReplayStep | undefined, step: ReplayStep): ReplayEvent[] {
  const events: ReplayEvent[] = [];
  function add(kind: ReplayEventKind, text: string) { events.push({ kind, text }); }
  if (!previous) {
    add("Task", "Added task");
    if (step.requiresApproval) add("Approval", "Created with approval required");
    if (step.needsHuman) add("Status", "Created with human attention requested");
    if (step.startDate) add("Schedule", `Starts ${step.startDate}`);
    if (step.endDate) add("Schedule", `Closes ${step.endDate}`);
  } else {
    if (Boolean(previous.incompleteDependencies) !== Boolean(step.incompleteDependencies)) {
      add("Dependency", step.incompleteDependencies ? "Some dependency records became unreadable" : "Dependency records are readable again");
    }
    if (previous.title !== step.title) add("Task", `Renamed from “${previous.title}”`);
    if (previous.status !== step.status) add("Status", `${previous.status} → ${step.status}`);
    if (previous.owner !== step.owner) add("Owner", `Owner: ${previous.owner ?? "unassigned"} → ${step.owner ?? "unassigned"}`);
    if (previous.nextActor !== step.nextActor) add("Owner", `Next actor: ${previous.nextActor ?? "unknown"} → ${step.nextActor ?? "unknown"}`);
    if (previous.requiresApproval !== step.requiresApproval) add("Approval", step.requiresApproval ? "Approval now required" : "Approval requirement removed");
    if (previous.needsHuman !== step.needsHuman) add("Status", step.needsHuman ? "Human attention requested" : "Human attention flag cleared");
    if (previous.startDate !== step.startDate) add("Schedule", `Start: ${previous.startDate ?? "unset"} → ${step.startDate ?? "unset"}`);
    if (previous.endDate !== step.endDate) add("Schedule", `End: ${previous.endDate ?? "unset"} → ${step.endDate ?? "unset"}`);
  }
  if (step.nextInstruction && previous?.nextInstruction !== step.nextInstruction) {
    add("Next step", `Recorded instruction: ${step.nextInstruction}`);
  } else if (previous?.nextInstruction && step.nextInstruction === null) {
    add("Next step", "Recorded instruction cleared");
  }
  if (step.handoff && previous?.handoff?.id !== step.handoff.id) add("Handoff", `Prepared for ${step.handoff.recipient}. ${step.handoff.sender} owns sending.`);
  const priorApprovals = new Map(previous?.approvals?.map(gate => [gate.id, gate.outcome]));
  for (const gate of step.approvals ?? []) {
    if (priorApprovals.get(gate.id) !== gate.outcome) add("Approval", `“${gate.label}”: ${gate.outcome}`);
  }
  const priorClaims = new Map(previous?.claims?.map(claim => [claim.id, claim]));
  for (const claim of step.claims ?? []) {
    const prior = priorClaims.get(claim.id);
    if (prior?.revision !== claim.revision) add("Evidence", `“${claim.subject}”: ${prior ? prior.state + " → " : ""}${claim.state} · ${claim.operatorVerifiedWithoutSource ? "verified by operator, no source attached" : claim.source}`);
  }
  const old = new Map(previous?.dependencies.map(dep => [dep.id, dep]));
  for (const dep of step.dependencies) {
    const before = old.get(dep.id);
    old.delete(dep.id);
    if (!before) add("Dependency", `${previous ? "Added" : "Created with"} ${dep.kind} dependency “${dep.label}” (${dep.state})`);
    else {
      if (before.state !== dep.state) add("Dependency", `“${dep.label}”: ${before.state} → ${dep.state}`);
      if (before.label !== dep.label) add("Dependency", `“${before.label}” renamed to “${dep.label}”`);
      if (before.taskId !== dep.taskId || before.kind !== dep.kind) add("Dependency", `Updated dependency target for “${dep.label}”`);
      if (before.primary !== dep.primary) add("Dependency", `“${dep.label}” ${dep.primary ? "became" : "ceased to be"} the primary blocker`);
    }
    if (before?.waitStartedAt !== dep.waitStartedAt) add("Schedule", `“${dep.label}” waiting since ${dep.waitStartedAt ?? "unknown"}`);
    if (before?.followUpAt !== dep.followUpAt) add("Schedule", `“${dep.label}” follow-up: ${before?.followUpAt ?? "unscheduled"} → ${dep.followUpAt ?? "unscheduled"}`);
    if ((before?.resolvedBy !== dep.resolvedBy || before?.resolvedAt !== dep.resolvedAt) && (dep.resolvedBy || dep.resolvedAt)) {
      add("Evidence", `“${dep.label}” resolution recorded by ${dep.resolvedBy ?? "unknown"} · ${dep.resolvedAt ?? "time unknown"}`);
    }
    if ((before?.evidence ?? null) !== (dep.evidence ?? null)) add("Evidence", `“${dep.label}”: ${dep.evidence ?? "evidence removed"}`);
  }
  for (const dep of old.values()) add("Dependency", `Removed ${dep.kind} dependency “${dep.label}”`);
  return events;
}
