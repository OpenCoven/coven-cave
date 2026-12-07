import { recordedGateApprovals } from "../../lib/chart-room-approval.ts";
/**
 * chart-room-model — the Chart Room's charting rules.
 *
 * The room reads the Cave's real board (`/api/board`) and charts a course
 * through it: every step is a real card, every stage is a real board lane, and
 * every move the room offers is a real write. Dependencies are canonical on the
 * card (`Card.dependencies`, phase 1 of cave-wqzf2) and every dependency edit
 * writes canonically. The room's old per-familiar `dependsOn` overlay was
 * imported onto the cards for one release and is no longer read (#6258).
 *
 * Everything here is pure and JSX-free so the rules stay unit-testable under
 * plain `node --experimental-strip-types`.
 */

import type {
  Card,
  CardStatus,
  TaskDependencyKind,
  TaskDependencyState,
  TaskRecordOrigin,
  TaskReadiness,
  TaskClaim,
} from "@/lib/cave-board-types";
import { cyclicIds, dependenciesOf, deriveReadiness, isGraphEdge } from "../../lib/task-orchestration.ts";
import { COURSE_LANES } from "./navigator-charts.ts";

// ── Stages ───────────────────────────────────────────────────────────────────

export type ChartStageId = CardStatus;

export type ChartStage = {
  id: ChartStageId;
  name: string;
  /** Lanes that are a position in the pipeline, not an exception state. A
   *  blocked or finished card is not "further along" than a running one, so
   *  structural advice never reasons across them. */
  pipeline: boolean;
};

/** Stage columns, in the board's own lane order. Renaming, adding or removing a
 *  stage would mean inventing a lane the board cannot store, so the room does
 *  not offer it — the columns are the board's six lanes and nothing else. */
export const CHART_STAGES: readonly ChartStage[] = COURSE_LANES.map((id) => ({
  id,
  name: {
    backlog: "Backlog",
    inbox: "Inbox",
    running: "Underway",
    review: "Review",
    blocked: "Blocked",
    done: "Done",
  }[id],
  pipeline: id !== "blocked" && id !== "done",
}));

export function stageIndex(id: ChartStageId): number {
  return CHART_STAGES.findIndex((stage) => stage.id === id);
}

export function stageName(id: ChartStageId): string {
  return CHART_STAGES.find((stage) => stage.id === id)?.name ?? id;
}

/** The next lane a step can be pushed into, or null at the end of the board. */
export function nextStage(id: ChartStageId): ChartStage | null {
  return CHART_STAGES[stageIndex(id) + 1] ?? null;
}

export function previousStage(id: ChartStageId): ChartStage | null {
  const at = stageIndex(id);
  return at > 0 ? CHART_STAGES[at - 1] : null;
}

// ── Steps ────────────────────────────────────────────────────────────────────

/** What a step is doing, in the room's vocabulary. Derived from the card — the
 *  room never stores a state of its own. */
export type ChartStepState = "decision" | "overdue" | "running" | "high" | "queued" | "done";

/** Where an upstream edge came from: the canonical record's origin. */
export type ChartEdgeOrigin = TaskRecordOrigin;

/** One upstream task edge, with the canonical facts the room reasons over. */
export type ChartStepEdge = {
  /** The upstream card id this step waits on. */
  needs: string;
  origin: ChartEdgeOrigin;
  state: TaskDependencyState;
  /** True when this edge is the card's primary blocker. */
  primary: boolean;
  /** True when the primary designation is operator-pinned — never auto-demote. */
  pinned: boolean;
};

/** A non-task blocker — GitHub, human, credential, service, execution,
 *  external. Terminal by contract (invariant I3): it renders as a chip and
 *  never enters depth or cycle math. */
export type ChartExternalBlocker = {
  waitStartedAt?: string;
  followUpAt?: string;
  kind: Exclude<TaskDependencyKind, "task">;
  label: string;
  state: TaskDependencyState;
  /** True when this blocker is the card's primary blocker. */
  primary: boolean;
  /** True when the primary designation is operator-pinned — never auto-demote. */
  pinned: boolean;
};

export type ChartStep = {
  /** The real board card id. */
  id: string;
  title: string;
  notes: string;
  stage: ChartStageId;
  state: ChartStepState;
  /** Familiar id, or null when the card is unassigned. */
  owner: string | null;
  /** Project id, or null when the card is not tied to one. */
  project: string | null;
  /** Upstream card ids — the card's canonical task dependencies. Empty when
   *  nothing blocks it. */
  needs: string[];
  /** A recorded prerequisite was absent from the board snapshot. */
  missingPrerequisite?: boolean;
  /** The same upstreams with their canonical facts, in card priority order. */
  edges: ChartStepEdge[];
  /** Non-task blockers, rendered terminally and excluded from graph math. */
  external: ChartExternalBlocker[];
  /** True when the card is flagged as needing a human. */
  needsHuman: boolean;
  requiresApproval?: boolean;
  readiness?: TaskReadiness;
  approvals?: ReturnType<typeof recordedGateApprovals>;
  claims?: TaskClaim[];
  handoff?: Card["handoff"];
  nextActor?: string | null;
  nextInstruction?: string | null;
  labels: string[];
  startDate?: string | null;
  endDate: string | null;
  updatedAt: string;
};

/**
 * A card's state, most-urgent first. `decision` outranks `overdue` because a
 * question owed to the operator blocks differently than a late piece of work:
 * one needs an answer, the other needs time.
 */
export function stepState(
  card: Pick<Card, "status" | "priority" | "endDate" | "needsHuman" | "lifecycle">,
  today: string,
): ChartStepState {
  if (card.status === "done") return "done";
  if (card.needsHuman) return "decision";
  if (card.endDate != null && card.endDate !== "" && card.endDate < today) return "overdue";
  if (card.status === "running" || card.lifecycle === "running" || card.lifecycle === "dispatched") {
    return "running";
  }
  if (card.priority === "urgent" || card.priority === "high") return "high";
  return "queued";
}

/** Describe recorded dependencies without promising permission to dispatch. */
export function graphStatusLabel(step: ChartStep, scopedIds?: ReadonlySet<string>): string {
  if (step.stage === "done") return "Done";
  if (step.readiness === "cyclic") return "Dependency cycle";
  if (step.requiresApproval) return "Awaiting approval";
  const primary = step.external.find(dep => dep.primary && dep.state === "unresolved");
  if (primary) return primary.kind === "human" ? "Awaiting a person" : `Blocked · ${primary.kind}`;
  if (step.handoff?.state === "prepared") return "Handoff unsent";
  if (step.needsHuman) return "Needs a person";
  if (step.readiness === "incomplete") return "Blocker details incomplete";
  if (step.readiness === "waiting") return "Waiting on dependency";
  if (step.missingPrerequisite || (scopedIds && step.needs.some(id => !scopedIds.has(id)))) return "Prerequisite unavailable";
  if (step.state === "running") return "Running";
  if (step.stage === "review") return "In review";
  if (step.readiness === "ready") return "Dependencies clear";
  return step.stage;
}

// ── Card → step ──────────────────────────────────────────────────────────────

export function toChartSteps(cards: readonly Card[], today: string): ChartStep[] {
  const live = new Set(cards.map((card) => card.id));
  const cyclic = cyclicIds(cards);
  return cards.map((card) => {
    const canonical = dependenciesOf(card);
    let missingPrerequisite = false;
    const edges: ChartStepEdge[] = [];
    for (const dep of canonical) {
      if (!isGraphEdge(dep)) continue;
      const target = dep.taskId as string;
      if (!live.has(target)) {
        missingPrerequisite = true;
        continue;
      }
      if (target === card.id) continue;
      const primary = card.primaryBlockerId != null && card.primaryBlockerId === dep.id;
      const existing = edges.findIndex((edge) => edge.needs === target);
      const edge: ChartStepEdge = {
        needs: target,
        origin: dep.origin,
        state: dep.state,
        primary,
        pinned: primary && card.primaryBlockerPinned === true,
      };
      // Two records naming the same upstream collapse to one edge; the primary
      // record wins so the room never loses the pin.
      if (existing === -1) edges.push(edge);
      else if (primary && !edges[existing].primary) edges[existing] = edge;
    }
    return {
      id: card.id,
      title: card.title,
      notes: card.notes ?? "",
      stage: card.status,
      state: stepState(card, today),
      owner: card.familiarId ?? null,
      project: card.projectId ?? null,
      needs: edges.map((edge) => edge.needs),
      ...(missingPrerequisite ? { missingPrerequisite } : {}),
      edges,
      external: canonical
        .filter((dep) => !isGraphEdge(dep))
        .map((dep) => {
          const isPrimary = card.primaryBlockerId != null && card.primaryBlockerId === dep.id;
          return {
            kind: dep.kind as ChartExternalBlocker["kind"],
            label: dep.label,
            ...(dep.waitStartedAt ? { waitStartedAt: dep.waitStartedAt } : {}),
            ...(dep.followUpAt ? { followUpAt: dep.followUpAt } : {}),
            state: dep.state,
            primary: isPrimary,
            pinned: isPrimary && card.primaryBlockerPinned === true,
          };
        }),
      nextActor: card.nextStep?.actorFamiliarId ?? null,
      nextInstruction: card.nextStep?.summary ?? null,
      approvals: recordedGateApprovals(card),
      claims: card.claims,
      handoff: card.handoff,
      readiness: deriveReadiness(card, cards, cyclic),
      needsHuman: card.needsHuman === true,
      requiresApproval: card.nextStep?.requiresApproval === true,
      labels: card.labels ?? [],
      startDate: card.startDate ?? null,
      endDate: card.endDate ?? null,
      updatedAt: card.updatedAt,
    };
  });
}

// ── Graph walks ──────────────────────────────────────────────────────────────

/** Mirrors the canonical validator's traversal guard (task-orchestration.ts):
 *  a graph this deep is a data fault, not a chart. */
const GUARD = 1000;

function indexById(steps: readonly ChartStep[]): Map<string, ChartStep> {
  return new Map(steps.map((step) => [step.id, step]));
}

/** Parent ids of a step that point at real steps. */
function parentsOf(byId: Map<string, ChartStep>, id: string): string[] {
  return (byId.get(id)?.needs ?? []).filter((parent) => byId.has(parent));
}

/** Everything waiting directly on this step. */
export function dependants(steps: readonly ChartStep[], id: string): ChartStep[] {
  return steps.filter((step) => step.needs.includes(id));
}

function waitingDependants(steps: readonly ChartStep[], parentId: string): ChartStep[] {
  return steps.filter(other => other.id !== parentId && other.state !== "done" && other.stage !== "done" &&
    other.edges.some(edge => edge.needs === parentId && edge.state === "unresolved"));
}

/**
 * Every cycle in the chart, each as ids in walk order (each entry waits on the
 * next, and the last waits on the first). A full DFS over every parent, because
 * fan-in makes accidental loops easier to close and a linear walk would miss
 * any loop off the first-parent spine. Mirrors the canonical `detectCycles`.
 */
export function stepCycles(steps: readonly ChartStep[]): string[][] {
  const byId = indexById(steps);
  const cycles: string[][] = [];
  const seen = new Set<string>();
  const settled = new Set<string>();
  const stack: string[] = [];
  const onStack = new Set<string>();

  const walk = (id: string, depth: number): void => {
    if (depth >= GUARD) return;
    seen.add(id);
    stack.push(id);
    onStack.add(id);
    for (const parent of parentsOf(byId, id)) {
      if (onStack.has(parent)) {
        cycles.push(stack.slice(stack.indexOf(parent)));
      } else if (!settled.has(parent)) {
        walk(parent, depth + 1);
      }
    }
    stack.pop();
    onStack.delete(id);
    settled.add(id);
  };

  for (const step of steps) {
    if (!seen.has(step.id)) walk(step.id, 0);
  }
  return cycles;
}

/** Ids that sit on any cycle. */
export function cyclicStepIds(steps: readonly ChartStep[]): Set<string> {
  const out = new Set<string>();
  for (const cycle of stepCycles(steps)) {
    for (const id of cycle) out.add(id);
  }
  return out;
}

/**
 * The loop this step sits in, starting at the step and walking parent-ward, or
 * null when its routes are sound. Searches every parent branch — the three-step
 * loops nobody spots by eye now hide behind fan-in as easily as behind length.
 */
export function cycleFor(steps: readonly ChartStep[], id: string): string[] | null {
  const byId = indexById(steps);
  if (!byId.has(id)) return null;
  const path: string[] = [];
  const onPath = new Set<string>();
  const exhausted = new Set<string>();
  let found: string[] | null = null;

  const walk = (cursor: string): void => {
    if (found || path.length >= GUARD) return;
    path.push(cursor);
    onPath.add(cursor);
    for (const parent of parentsOf(byId, cursor)) {
      if (found) break;
      if (parent === id) {
        found = [...path];
        break;
      }
      if (!onPath.has(parent) && !exhausted.has(parent)) walk(parent);
    }
    path.pop();
    onPath.delete(cursor);
    exhausted.add(cursor);
  };

  walk(id);
  return found;
}

/**
 * Longest dependency depth. Rank is what the graph and the gantt lay out on:
 * stage cannot do this job, because two cards in the same lane can be a week
 * apart when one waits on the other. Depth is max-over-parents — a step with
 * two upstreams cannot start until the later one lands — and cycle members
 * resolve to 0 rather than hanging, mirroring the canonical walk.
 */
export function dependencyDepth(steps: readonly ChartStep[]): Record<string, number> {
  const byId = indexById(steps);
  const cyclic = cyclicStepIds(steps);
  const memo: Record<string, number> = {};
  const walk = (id: string, seen: Set<string>): number => {
    if (cyclic.has(id)) {
      memo[id] = 0;
      return 0;
    }
    const cached = memo[id];
    if (cached !== undefined) return cached;
    if (seen.has(id) || seen.size >= GUARD) return 0;
    seen.add(id);
    let depth = 0;
    for (const parent of parentsOf(byId, id)) {
      depth = Math.max(depth, walk(parent, seen) + 1);
    }
    seen.delete(id);
    memo[id] = depth;
    return depth;
  };
  for (const step of steps) walk(step.id, new Set());
  return memo;
}

/** Every id upstream of this one across every parent branch, so a downstream
 *  link can never close a loop. */
export function ancestorsOf(steps: readonly ChartStep[], id: string): Set<string> {
  const byId = indexById(steps);
  const out = new Set<string>();
  const queue = [...parentsOf(byId, id)];
  while (queue.length > 0 && out.size < GUARD) {
    const next = queue.shift() as string;
    if (out.has(next)) continue;
    out.add(next);
    queue.push(...parentsOf(byId, next));
  }
  return out;
}

/**
 * The gate: the parent that actually holds a step, i.e. the deepest one — the
 * genuine critical path runs through it, because the step cannot start until
 * its latest-ending upstream lands. Ties break on title then id so the chart
 * never flickers between reads.
 */
export function gateParent(
  steps: readonly ChartStep[],
  id: string,
  depth?: Record<string, number>,
): ChartStep | undefined {
  const byId = indexById(steps);
  const ranks = depth ?? dependencyDepth(steps);
  let gate: ChartStep | undefined;
  for (const parent of parentsOf(byId, id)) {
    const candidate = byId.get(parent);
    if (!candidate) continue;
    if (
      !gate ||
      (ranks[candidate.id] ?? 0) > (ranks[gate.id] ?? 0) ||
      ((ranks[candidate.id] ?? 0) === (ranks[gate.id] ?? 0) &&
        (candidate.title.localeCompare(gate.title) < 0 ||
          (candidate.title === gate.title && candidate.id < gate.id)))
    ) {
      gate = candidate;
    }
  }
  return gate;
}

/**
 * The whole route through a step, root first: up the critical path — at each
 * fan-in the deepest parent, the one the step genuinely waits for — then the
 * single longest line of work waiting on it. Secondary parents stay visible as
 * edges in the lenses; the strip flattens to the path that sets the dates. A
 * lone step is not a route — callers treat a length of one as "no chain".
 */
export function chainOf(steps: readonly ChartStep[], id: string): ChartStep[] {
  const byId = indexById(steps);
  const self = byId.get(id);
  if (!self) return [];
  const depth = dependencyDepth(steps);

  const up: ChartStep[] = [];
  const seenUp = new Set<string>([id]);
  let cursor = gateParent(steps, id, depth);
  let guard = 0;
  while (cursor && !seenUp.has(cursor.id) && guard++ < GUARD) {
    seenUp.add(cursor.id);
    up.unshift(cursor);
    cursor = gateParent(steps, cursor.id, depth);
  }

  const longestDownstream = (head: string, seen: Set<string>, at: number): ChartStep[] => {
    if (at >= GUARD) return [];
    let longest: ChartStep[] = [];
    for (const next of steps) {
      if (!next.needs.includes(head) || seen.has(next.id)) continue;
      const branch = [next, ...longestDownstream(next.id, new Set([...seen, next.id]), at + 1)];
      if (branch.length > longest.length) longest = branch;
    }
    return longest;
  };
  const down = longestDownstream(id, new Set([id, ...seenUp]), 0);

  return [...up, self, ...down];
}

/** The chain lit when a step is hovered or selected: everything upstream of it
 *  across every parent branch, and every step downstream of anything on it. */
export function routeSet(steps: readonly ChartStep[], focusId: string | null): Set<string> {
  const route = new Set<string>();
  if (focusId == null) return route;
  const byId = indexById(steps);
  if (!byId.has(focusId)) return route;
  route.add(focusId);
  for (const ancestor of ancestorsOf(steps, focusId)) route.add(ancestor);
  let grew = true;
  while (grew) {
    grew = false;
    for (const step of steps) {
      if (!route.has(step.id) && step.needs.some((parent) => route.has(parent))) {
        route.add(step.id);
        grew = true;
      }
    }
  }
  return route;
}

// ── What Astra proposes ──────────────────────────────────────────────────────

export type ChartProposalKind = "cycle" | "backwards" | "unblocked" | "stalled";

export type ChartProposal = {
  id: string;
  kind: ChartProposalKind;
  cycleMembers?: readonly string[];
  /** The step the repair acts on. */
  stepId: string;
  text: string;
  /** Null when the repair is a place to look rather than a move to make. */
  action: ChartProposalAction | null;
  actionLabel: string;
};

export type ChartProposalAction =
  | { type: "cut-dependency"; stepId: string; needs: string }
  | { type: "move-stage"; stepId: string; stage: ChartStageId }
  | { type: "review-card"; stepId: string }
  | { type: "trace"; stepId: string };

const clip = (text: string, at = 28): string =>
  text.length > at ? `${text.slice(0, at).trim()}…` : text;

/**
 * The edge on a loop that costs least to cut, or null when the operator should
 * pick. Respects the canonical contract: a pinned primary blocker is never
 * proposed for demotion, and a human-authored edge is never proposed for
 * automated removal — the room only volunteers edges automation wrote. Among
 * those it prefers a parent that is already done (or a record already
 * resolved), then a parent in an earlier lane: the least real blocker.
 */
export function weakestCycleEdge(
  steps: readonly ChartStep[],
  cycle: readonly string[],
): { stepId: string; needs: string } | null {
  const byId = indexById(steps);
  let best: { stepId: string; needs: string; score: number; key: string } | null = null;
  for (let index = 0; index < cycle.length; index += 1) {
    const child = byId.get(cycle[index]);
    const parent = byId.get(cycle[(index + 1) % cycle.length]);
    if (!child || !parent) continue;
    const edge = child.edges.find((entry) => entry.needs === parent.id);
    if (!edge || edge.pinned || edge.origin === "human") continue;
    const score =
      parent.state === "done" || edge.state !== "unresolved"
        ? 0
        : stageIndex(parent.stage) < stageIndex(child.stage)
          ? 1
          : 2;
    const key = `${child.id}->${parent.id}`;
    if (!best || score < best.score || (score === best.score && key < best.key)) {
      best = { stepId: child.id, needs: parent.id, score, key };
    }
  }
  return best ? { stepId: best.stepId, needs: best.needs } : null;
}

function recordedHold(step: ChartStep, visible: ReadonlyMap<string, ChartStep>): string | null {
  if (step.requiresApproval) return "The next step requires human approval.";
  const unresolved = step.external.filter(blocker => blocker.state === "unresolved");
  const blocker = unresolved.find(entry => entry.primary) ?? unresolved[0];
  if (blocker) return `Open ${blocker.kind} dependency: ${blocker.label}.`;
  if (step.handoff?.state === "prepared") return `Handoff prepared. ${step.handoff.sender} still needs to send it to ${step.handoff.recipient}.`;
  if (step.needsHuman) return "The Board task requests human attention.";
  if (step.readiness === "incomplete") return "The Board has incomplete blocker details.";
  if (step.missingPrerequisite || step.needs.some(id => !visible.has(id))) return "A prerequisite is unavailable in this view. Review the recorded dependencies in Board.";
  return null;
}

function describeCycle(loop: readonly string[], byId: ReadonlyMap<string, ChartStep>): string {
  const names = loop.map(id => clip(byId.get(id)?.title ?? id));
  const unresolved = loop.filter((id, index) => {
    const next = loop[(index + 1) % loop.length];
    return byId.get(id)?.edges.some(edge => edge.needs === next && edge.state === "unresolved");
  }).length;
  return `Dependency loop: ${names.join(" → ")}. ${unresolved} of ${loop.length} links unresolved.`;
}

/**
 * Standing repairs the room would make to the chart. Structural faults only —
 * a loop, an edge running backwards, a leg stalled behind something late.
 * Nothing cosmetic, and nothing applies itself: each one is a staged write the
 * operator accepts or dismisses.
 */
export function chartProposals(steps: readonly ChartStep[]): ChartProposal[] {
  const byId = indexById(steps);
  const out: ChartProposal[] = [];

  const seenCycles = new Set<string>();
  for (const loop of stepCycles(steps)) {
    const key = [...loop].sort().join("|");
    if (seenCycles.has(key)) continue;
    seenCycles.add(key);
    const cut = weakestCycleEdge(steps, loop);
    out.push({
      id: `cycle:${key}`,
      kind: "cycle",
      cycleMembers: loop,
      stepId: loop[0],
      text: describeCycle(loop, byId),
      action: cut
        ? { type: "cut-dependency", stepId: cut.stepId, needs: cut.needs }
        : { type: "trace", stepId: loop[0] },
      actionLabel: cut ? "Cut the weakest edge" : "Trace the loop and pick the edge",
    });
  }

  const cyclic = cyclicStepIds(steps);
  for (const step of steps) {
    if (cyclic.has(step.id) || recordedHold(step, byId)) continue;

    // Both sides have to be pipeline lanes. Blocked and Done are exception
    // states, not positions — advising a move across them would be nonsense.
    const stepStage = CHART_STAGES[stageIndex(step.stage)];
    for (const edge of step.edges) {
      if (edge.state !== "unresolved") continue;
      const dep = byId.get(edge.needs);
      if (!dep) continue;
      const depStage = CHART_STAGES[stageIndex(dep.stage)];
      if (stepStage?.pipeline && depStage?.pipeline && stageIndex(dep.stage) > stageIndex(step.stage)) {
        out.push({
          id: `backwards:${step.id}`,
          kind: "backwards",
          stepId: step.id,
          text: `${clip(step.title)} is in ${stepStage.name} and depends on ${clip(dep.title)} in ${depStage.name}.`,
          action: { type: "trace", stepId: step.id },
          actionLabel: "Inspect dependency",
        });
        break;
      }
    }

    // Unblocked only when every upstream has landed — with fan-in, one parent
    // done and another live is still blocked, so the room stays quiet.
    const parents = step.needs.map((parentId) => byId.get(parentId)).filter(Boolean) as ChartStep[];
    if ((step.readiness === undefined || step.readiness === "ready") && parents.length > 0 && parents.every((parent) => parent.state === "done") && step.stage !== "done") {
      const gate = gateParent(steps, step.id);
      const to = nextStage(step.stage);
      if (to && to.id !== "blocked") {
        out.push({
          id: `unblocked:${step.id}`,
          kind: "unblocked",
          stepId: step.id,
          text: `${clip(gate?.title ?? parents[0].title)} landed — ${clip(step.title)} is unblocked and still sitting in ${stageName(step.stage)}.`,
          action: { type: "move-stage", stepId: step.id, stage: to.id },
          actionLabel: `Move to ${to.name}`,
        });
      }
    }
  }

  for (const step of steps) {
    if (step.state !== "overdue") continue;
    const waiting = waitingDependants(steps, step.id);
    if (waiting.length === 0) continue;
    out.push({
      id: `stalled:${step.id}`,
      kind: "stalled",
      stepId: step.id,
      text: `${clip(step.title)} is overdue. ${waiting.length} open task${waiting.length === 1 ? " has" : "s have"} an unresolved dependency on it.`,
      action: { type: "trace", stepId: step.id },
      actionLabel: "Trace the path",
    });
  }

  return out;
}

// ── Astra's read on one step ─────────────────────────────────────────────────

export type ChartRecommendation = {
  iconName: string;
  text: string;
  /** Null when the right move is not one the room can make for you. */
  action: ChartProposalAction | null;
  actionLabel: string | null;
};

/**
 * The single next move for one step, phrased as a recommendation with a
 * one-click apply — never a menu of options where one move is obviously right.
 */
export function stepRecommendation(
  step: ChartStep,
  steps: readonly ChartStep[],
): ChartRecommendation {
  const byId = indexById(steps);
  const parents = step.needs.map((parentId) => byId.get(parentId)).filter(Boolean) as ChartStep[];
  const gate = gateParent(steps, step.id);
  const waiting = waitingDependants(steps, step.id);
  const here = stageName(step.stage);
  const onward = nextStage(step.stage);

  const hold = recordedHold(step, byId);
  if (hold && step.stage !== "done") {
    return {
      iconName: "ph:scales",
      text: [hold, step.nextInstruction].filter(Boolean).join(" "),
      action: { type: "review-card", stepId: step.id },
      actionLabel: "Review in Board",
    };
  }
  const loop = cycleFor(steps, step.id);
  if (loop) {
    const cut = weakestCycleEdge(steps, loop);
    if (cut) {
      const parent = byId.get(cut.needs);
      return {
        iconName: "ph:arrows-clockwise",
        text: `${describeCycle(loop, byId)} Review the link from ${clip(byId.get(cut.stepId)?.title ?? cut.stepId)} to ${clip(parent?.title ?? cut.needs)}.`,
        action: { type: "cut-dependency", stepId: cut.stepId, needs: cut.needs },
        actionLabel: "Cut this edge",
      };
    }
    return {
      iconName: "ph:arrows-clockwise",
      text: `${describeCycle(loop, byId)} Every link is human-authored or pinned.`,
      action: { type: "trace", stepId: step.id },
      actionLabel: "Trace the loop",
    };
  }
  const overdueParent = parents.find(parent => parent.state === "overdue" &&
    step.edges.some(edge => edge.needs === parent.id && edge.state === "unresolved"));
  if (overdueParent) {
    return {
      iconName: "ph:warning-diamond",
      text: `Blocked behind ${clip(overdueParent.title)}, which is overdue. Nothing here moves until that does.`,
      action: { type: "trace", stepId: overdueParent.id },
      actionLabel: "Open the blocker",
    };
  }
  if (step.state === "decision") {
    return {
      iconName: "ph:scales",
      text: "Review the recorded decision and any remaining dependencies in Board.",
      action: null,
      actionLabel: null,
    };
  }
  if (step.state === "overdue") {
    return waiting.length > 0
      ? {
          iconName: "ph:scissors",
          text: `Past its date with ${waiting.length} step${waiting.length > 1 ? "s" : ""} behind it. Cut scope so the ones waiting can start.`,
          action: { type: "trace", stepId: step.id },
          actionLabel: "Show what waits",
        }
      : {
          iconName: "ph:calendar-x",
          text: "Past its date and nothing waits on it. Re-date it or drop it — a permanently late step teaches the board to ignore dates.",
          action: null,
          actionLabel: null,
        };
  }
  if ((step.readiness === undefined || step.readiness === "ready") && parents.length > 0 && parents.every((parent) => parent.state === "done") && onward) {
    return {
      iconName: "ph:arrow-right",
      text: `${clip(gate?.title ?? parents[0].title)} landed, so nothing holds this. Move it to ${onward.name}.`,
      action: { type: "move-stage", stepId: step.id, stage: onward.id },
      actionLabel: `Move to ${onward.name}`,
    };
  }
  if (step.readiness === "waiting") {
    return { iconName: "ph:flow-arrow", text: "An unresolved dependency remains on the Board task.",
      action: { type: "review-card", stepId: step.id }, actionLabel: "Review dependencies" };
  }
  if (parents.length === 0 && waiting.length >= 2) {
    return {
      iconName: "ph:flow-arrow",
      text: `${waiting.length} downstream steps link to this task. Inspect their dependencies in the graph.`,
      action: { type: "trace", stepId: step.id },
      actionLabel: "Show what waits",
    };
  }
  if (step.state === "running" && onward) {
    return {
      iconName: "ph:check-circle",
      text: `This task is running. Review its outcome before moving it to ${onward.name}.`,
      action: { type: "move-stage", stepId: step.id, stage: onward.id },
      actionLabel: `Move to ${onward.name}`,
    };
  }
  return {
    iconName: "ph:check-circle",
    text: `Recorded stage: ${here}. Review the task for its next action.`,
    action: null,
    actionLabel: null,
  };
}

/** The earliest recorded outstanding follow-up in the displayed project scope. */
export function inactiveProjectSteps(steps: readonly ChartStep[], thresholds: ReadonlyMap<string, number>, asOf: number) {
  return steps.flatMap(step => {
    const days = step.project ? thresholds.get(step.project) : undefined;
    if (step.stage === "done" || days === undefined || !Number.isSafeInteger(days) || days < 1) return [];
    const updated = Date.parse(step.updatedAt);
    const ageDays = Math.floor((asOf - updated) / 86_400_000);
    return ageDays >= days ? [{ step, ageDays, thresholdDays: days, updated }] : [];
  }).sort((a, b) => a.updated - b.updated || a.step.id.localeCompare(b.step.id));
}

/** Board schedule fields are calendar dates. Include today and the next six local dates. */
export function nextClosingWindow(steps: readonly ChartStep[], asOf: Date) {
  const today = Date.UTC(asOf.getFullYear(), asOf.getMonth(), asOf.getDate());
  const end = today + 7 * 86_400_000;
  return steps.filter(step => {
    if (!step.endDate || step.stage === "done" || step.state === "done") return false;
    const date = Date.parse(step.endDate + "T00:00:00Z");
    return date >= today && date < end && new Date(date).toISOString().slice(0, 10) === step.endDate;
  }).sort((a, b) => a.endDate!.localeCompare(b.endDate!) || a.id.localeCompare(b.id))[0];
}

export function earliestDueFollowUp(steps: readonly ChartStep[], asOf: number) {
  let first: { step: ChartStep; label: string; at: string; time: number } | null = null;
  for (const step of steps) {
    if (step.stage === "done") continue;
    for (const blocker of step.external) {
      if (blocker.kind !== "external" || blocker.state !== "unresolved" || !blocker.followUpAt) continue;
      const time = Date.parse(blocker.followUpAt);
      if (!Number.isFinite(time) || time > asOf) continue;
      if (!first || time < first.time || (time === first.time && step.id < first.step.id)) {
        first = { step, label: blocker.label, at: blocker.followUpAt, time };
      }
    }
  }
  return first;
}

// ── Decisions owed ───────────────────────────────────────────────────────────

/**
 * What is owed by the operator. The board records *that* a card needs a human
 * (`needsHuman`), never a framed question with options and a recommendation —
 * so the ledger shows the real thing: the card, what it says, how long it has
 * waited, and what is stacked behind it. It does not invent tradeoffs.
 */
export type ChartDecision = {
  stepId: string;
  question: string;
  nextActor: string | null;
  nextInstruction: string | null;
  reasons: string[];
  /** The card's own notes, or null when it carries none. */
  framing: string | null;
  project: string | null;
  stage: ChartStageId;
  /** Directly linked downstream steps within the selected scope. */
  blocking: ChartStep[];
  updatedAt: string;
};

export function decisionsOwed(steps: readonly ChartStep[]): ChartDecision[] {
  return steps
    .filter((step) => step.state !== "done" && step.stage !== "done" && (step.needsHuman || step.requiresApproval ||
      step.external.some((blocker) => blocker.kind === "human" && blocker.state === "unresolved")))
    .map((step) => ({
      stepId: step.id,
      question: step.title,
      nextActor: step.nextActor ?? null,
      nextInstruction: step.nextInstruction ?? null,
      reasons: [
        ...(step.requiresApproval ? ["The recorded next step requires approval."] : []),
        ...step.external.filter(dep => dep.kind === "human" && dep.state === "unresolved").map(dep => `Unresolved human dependency: ${dep.label}`),
        ...(step.needsHuman ? ["The task is flagged for human attention."] : []),
      ],
      framing: step.notes.trim() === "" ? null : step.notes.trim(),
      project: step.project,
      stage: step.stage,
      blocking: waitingDependants(steps, step.id),
      updatedAt: step.updatedAt,
    }))
    .sort((a, b) => b.blocking.length - a.blocking.length || a.updatedAt.localeCompare(b.updatedAt) || a.stepId.localeCompare(b.stepId));
}

// ── Capabilities ─────────────────────────────────────────────────────────────

export type ChartCapabilityKind = "workflow" | "skill";

export type ChartCapability = {
  id: string;
  kind: ChartCapabilityKind;
  name: string;
};

/**
 * What a step draws on. The board records no step→capability edge, so the only
 * honest association is the one the operator already wrote down: a card's own
 * labels naming a real workflow or skill. A card that names none simply has no
 * capability edge, and the lane says so.
 */
export function capabilitiesForStep(
  step: ChartStep,
  capabilities: readonly ChartCapability[],
): ChartCapability[] {
  const labels = new Set(step.labels.map((label) => label.trim().toLowerCase()));
  if (labels.size === 0) return [];
  return capabilities.filter((capability) => labels.has(capability.name.trim().toLowerCase()));
}

/**
 * Where each row sits in its lane once the map is locked. Rows related to the
 * lock gather at the top; everything else keeps its original relative order and
 * falls below. Positions rather than a re-sorted list, so the DOM order stays
 * stable and the regroup animates instead of jumping.
 */
export function laneOrder<T extends { id: string }>(
  items: readonly T[],
  isRelated: (item: T) => boolean,
): Record<string, number> {
  const order: Record<string, number> = {};
  items
    .map((item, index) => ({ item, index }))
    .sort((a, b) => (isRelated(a.item) ? 0 : 1) - (isRelated(b.item) ? 0 : 1) || a.index - b.index)
    .forEach((entry, position) => {
      order[entry.item.id] = position;
    });
  return order;
}

/** What the orchestration map is focused on, or null for the whole map. */
export type ChartLock = { kind: "familiar" | "capability" | "step"; id: string };

/** The steps a lock keeps live. Everything else in the map dims. */
export function lockedSteps(
  steps: readonly ChartStep[],
  lock: ChartLock | null,
  capabilities: readonly ChartCapability[],
): ChartStep[] {
  if (lock == null) return [...steps];
  if (lock.kind === "familiar") return steps.filter((step) => step.owner === lock.id);
  if (lock.kind === "capability") {
    return steps.filter((step) => capabilitiesForStep(step, capabilities).some((cap) => cap.id === lock.id));
  }
  const target = steps.find((step) => step.id === lock.id);
  return steps.filter(
    (step) =>
      step.id === lock.id || step.needs.includes(lock.id) || (target?.needs ?? []).includes(step.id),
  );
}

// ── Flow layout ──────────────────────────────────────────────────────────────

export type FlowNodePosition = {
  /** Column index. */
  column: number;
  /** Left and right edge of the column, in canvas px. */
  left: number;
  right: number;
  /** Vertical centre of the node, in canvas px. */
  y: number;
};

export type FlowEdge = {
  id: string;
  d: string;
  /** Which tone the edge carries — resolved to a token by the stylesheet. */
  tone: "live" | "late" | "backwards" | "muted";
  lit: boolean;
  /** Where the arrow head sits. */
  dotX: number;
  dotY: number;
};

/** A rounded elbow from one column to the next. */
export function elbowPath(x1: number, y1: number, x2: number, y2: number): string {
  const mid = x1 + (x2 - x1) / 2;
  const r = 8;
  if (Math.abs(y2 - y1) < 2) return `M${x1} ${y1} H${x2}`;
  const dir = y2 > y1 ? 1 : -1;
  return `M${x1} ${y1} H${mid - r} Q${mid} ${y1} ${mid} ${y1 + r * dir} V${y2 - r * dir} Q${mid} ${y2} ${mid + r} ${y2} H${x2}`;
}

/** A long arc under the columns, for an edge that runs the wrong way. */
export function backArcPath(x1: number, y1: number, x2: number, y2: number): string {
  const drop = Math.max(y1, y2) + 62;
  return `M${x1} ${y1} C${x1 - 46} ${y1}, ${x2 + 46} ${drop}, ${x2} ${y2}`;
}

export type FlowLayout = {
  columns: Array<{ stage: ChartStage; steps: ChartStep[] }>;
  positions: Record<string, FlowNodePosition>;
  edges: FlowEdge[];
  width: number;
  height: number;
};

export function flowLayout(
  steps: readonly ChartStep[],
  options: {
    columnWidth: number;
    columnGap: number;
    nodeHeight: number;
    nodeGap: number;
    expandedHeight: number;
    expanded: ReadonlySet<string>;
    focusId: string | null;
  },
): FlowLayout {
  const { columnWidth, columnGap, nodeHeight, nodeGap, expandedHeight, expanded, focusId } = options;
  const columns = CHART_STAGES.map((stage) => ({
    stage,
    steps: steps.filter((step) => step.stage === stage.id),
  }));

  const positions: Record<string, FlowNodePosition> = {};
  let tallest = 0;
  columns.forEach((column, index) => {
    let y = 0;
    for (const step of column.steps) {
      const height = expanded.has(step.id) ? expandedHeight : nodeHeight;
      positions[step.id] = {
        column: index,
        left: index * (columnWidth + columnGap),
        right: index * (columnWidth + columnGap) + columnWidth,
        y: y + height / 2,
      };
      y += height + nodeGap;
    }
    tallest = Math.max(tallest, y);
  });

  const lit = routeSet(steps, focusId);
  const onRoute = (id: string) => focusId == null || lit.has(id);
  const byId = indexById(steps);
  const edges: FlowEdge[] = [];
  for (const step of steps) {
    for (const parentId of step.needs) {
      const from = positions[parentId];
      const to = positions[step.id];
      if (!from || !to) continue;
      const source = byId.get(parentId);
      const isLit = onRoute(step.id) && onRoute(parentId);
      if (from.column < to.column) {
        edges.push({
          id: `${parentId}->${step.id}`,
          d: elbowPath(from.right, from.y, to.left, to.y),
          tone: !isLit ? "muted" : source?.state === "overdue" ? "late" : "live",
          lit: isLit && focusId != null,
          dotX: to.left,
          dotY: to.y,
        });
      } else {
        edges.push({
          id: `${parentId}->${step.id}`,
          d: backArcPath(from.left, from.y, to.right, to.y),
          tone: isLit ? "backwards" : "muted",
          lit: false,
          dotX: to.right,
          dotY: to.y,
        });
      }
    }
  }

  return {
    columns,
    positions,
    edges,
    width: CHART_STAGES.length * columnWidth + (CHART_STAGES.length - 1) * columnGap,
    height: Math.max(tallest, 1),
  };
}

// ── Graph layout ─────────────────────────────────────────────────────────────

export type GraphNodePosition = { x: number; y: number; column: number; row: number; dependantCount: number };

export type GraphLayout = {
  positions: Record<string, GraphNodePosition>;
  /** Structural depth of the visible task graph. */
  rankLabels: Array<{ depth: number; label: string; x: number }>;
  edges: Array<{ id: string; d: string; tone: "live" | "late" | "backwards"; lit: boolean; arrow: string | null }>;
  width: number;
  height: number;
};

/**
 * Lay out by dependency depth. Highlighting a route preserves node positions.
 */
export function graphLayout(
  steps: readonly ChartStep[],
  options: { nodeWidth: number; nodeHeight: number; columnGap: number; rowGap: number; chain: ReadonlySet<string> },
): GraphLayout {
  const { nodeWidth, nodeHeight, columnGap, rowGap, chain } = options;
  const depth = dependencyDepth(steps);
  const byDepth = new Map<number, ChartStep[]>();
  for (const step of steps) {
    const rank = depth[step.id] ?? 0;
    const bucket = byDepth.get(rank);
    if (bucket) bucket.push(step);
    else byDepth.set(rank, [step]);
  }
  const ranks = [...byDepth.keys()].sort((a, b) => a - b);

  const positions: Record<string, GraphNodePosition> = {};
  let rows = 1;
  ranks.forEach((rank, column) => {
    const bucket = byDepth.get(rank) ?? [];
    bucket.sort(
      (a, b) =>
        (a.project ?? "").localeCompare(b.project ?? "") ||
        a.title.localeCompare(b.title),
    );
    rows = Math.max(rows, bucket.length);
    bucket.forEach((step, row) => {
      positions[step.id] = {
        x: column * (nodeWidth + columnGap),
        y: row * (nodeHeight + rowGap),
        column,
        row,
        dependantCount: 0,
      };
    });
  });

  const width = Math.max(nodeWidth, ranks.length * (nodeWidth + columnGap) - columnGap + 20);
  const height = Math.max(nodeHeight, rows * (nodeHeight + rowGap) - rowGap + 30);

  const byId = indexById(steps);
  const edges: GraphLayout["edges"] = [];
  for (const step of steps) {
    for (const parentId of new Set(step.needs)) {
      const from = positions[parentId];
      const to = positions[step.id];
      if (!from || !to) continue;
      from.dependantCount += 1;
      const source = byId.get(parentId);
      const backwards = from.column >= to.column;
      const isLit = chain.has(step.id) && chain.has(parentId);
      const x1 = from.x + nodeWidth;
      const y1 = from.y + nodeHeight / 2;
      const x2 = to.x;
      const y2 = to.y + nodeHeight / 2;
      edges.push({
        id: `${parentId}->${step.id}`,
        d: backwards
          ? `M${from.x} ${y1} C${from.x - 60} ${y1}, ${x2 + 60} ${y2 + 70}, ${x2 + nodeWidth / 2} ${to.y + nodeHeight}`
          : `M${x1} ${y1} C${x1 + columnGap * 0.62} ${y1}, ${x2 - columnGap * 0.62} ${y2}, ${x2 - 7} ${y2}`,
        tone: backwards ? "backwards" : source?.state === "overdue" ? "late" : "live",
        lit: isLit,
        arrow: backwards ? null : `M${x2 - 7} ${y2 - 4.5} L${x2} ${y2} L${x2 - 7} ${y2 + 4.5} Z`,
      });
    }
  }

  return {
    positions,
    rankLabels: ranks.map((depthValue, column) => ({
      depth: depthValue,
      label: depthValue === 0 ? "First steps" : depthValue === 1 ? "After 1 step" : `After ${depthValue} steps`,
      x: column * (nodeWidth + columnGap),
    })),
    edges,
    width,
    height,
  };
}

// ── Gantt ────────────────────────────────────────────────────────────────────

export type GanttRow = {
  step: ChartStep;
  depth: number;
  /** Percent of the track. */
  left: number;
  width: number;
  /** Where the gating blocker ends, as a percent, or null when nothing blocks it. */
  linkAt: number | null;
  when: string;
};

/**
 * Bars placed by dependency depth, not by a date nobody entered — a step starts
 * where its blocker ends. With fan-in the connector points at the gate: the
 * deepest parent, the one that actually sets the start.
 */
export function ganttRows(steps: readonly ChartStep[]): { rows: GanttRow[]; span: number } {
  const depth = dependencyDepth(steps);
  const span = Math.max(1, ...steps.map((step) => (depth[step.id] ?? 0) + 1));
  const rows = [...steps]
    .sort(
      (a, b) =>
        (depth[a.id] ?? 0) - (depth[b.id] ?? 0) ||
        (a.project ?? "").localeCompare(b.project ?? "") ||
        a.title.localeCompare(b.title),
    )
    .map((step) => {
      const value = depth[step.id] ?? 0;
      const gate = gateParent(steps, step.id, depth);
      const blockerDepth = gate ? depth[gate.id] : undefined;
      return {
        step,
        depth: value,
        left: (value / span) * 100,
        width: (1 / span) * 100,
        linkAt: blockerDepth === undefined ? null : ((blockerDepth + 1) / span) * 100,
        when: value === 0 ? "now" : `after ${value}`,
      };
    });
  return { rows, span };
}

// ── Table ────────────────────────────────────────────────────────────────────

export type ChartSortKey = "project" | "stage" | "title" | "state" | "needs" | "owner";
export type ChartStateFilter = "all" | "attention" | "linked" | "overdue" | "running";

export function filterSteps(
  steps: readonly ChartStep[],
  query: string,
  filter: ChartStateFilter,
  ownerName: (id: string | null) => string,
  projectName: (id: string | null) => string,
): ChartStep[] {
  const needle = query.trim().toLowerCase();
  return steps.filter((step) => {
    if (
      needle !== "" &&
      !`${step.title} ${projectName(step.project)} ${ownerName(step.owner)}`.toLowerCase().includes(needle)
    ) {
      return false;
    }
    if (filter === "all") return true;
    if (filter === "attention") return step.state === "overdue" || step.state === "decision";
    if (filter === "linked") return step.needs.length > 0;
    if (filter === "overdue") return step.state === "overdue";
    return step.state === "running";
  });
}

export function sortSteps(
  steps: readonly ChartStep[],
  key: ChartSortKey,
  direction: 1 | -1,
  ownerName: (id: string | null) => string,
  projectName: (id: string | null) => string,
  titleOf: (id: string) => string,
): ChartStep[] {
  const value = (step: ChartStep): string => {
    switch (key) {
      case "project":
        return projectName(step.project);
      case "stage":
        return String(stageIndex(step.stage)).padStart(3, "0");
      case "state":
        return step.state;
      case "needs":
        // Unlinked rows sort last in either direction's natural reading.
        return step.needs.length > 0 ? titleOf(step.needs[0]) : "￿";
      case "owner":
        return ownerName(step.owner);
      default:
        return step.title.toLowerCase();
    }
  };
  return [...steps].sort((a, b) => value(a).localeCompare(value(b)) * direction);
}

// ── Room summaries ───────────────────────────────────────────────────────────

/**
 * Where a chain stops. The count alone says nothing — what matters is where it
 * is held and how much work is stacked behind that one step.
 */
export function chainHold(chain: readonly ChartStep[]): number {
  return chain.findIndex(
    (step) => step.state === "overdue" || step.state === "decision" || step.state === "running",
  );
}

export function chainSummary(chain: readonly ChartStep[]): string {
  if (chain.length <= 1) return "";
  const hold = chainHold(chain);
  if (hold < 0) return `${chain.length} steps, nothing holding it — it can run end to end`;
  const idle = chain.length - hold - 1;
  return `held at step ${hold + 1} of ${chain.length} — ${idle} step${idle === 1 ? "" : "s"} idle behind it`;
}
