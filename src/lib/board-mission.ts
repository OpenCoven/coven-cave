import type { Card, MissionSummary } from "./cave-board-types.ts";
import palette from "./crown-colors.json" with { type: "json" };

/**
 * The drawing and wording rules for a Mission card, kept free of React so each
 * one can be checked on its own. Behaviour is set by
 * docs/superpowers/specs/2026-12-24-board-mission-card-design.md.
 */

export type CrownTier = "normal" | "clash";
export type BrickKind = "settled" | "working" | "waiting" | "queued";
export type MissionTaskState = BrickKind | "failed";
export type WallBrick = { kind: BrickKind; x: number; y: number; seat?: number };
export type WallMilestone = { done: boolean; column: number; x: number; y: number };
export type MissionWall = {
  tasksPerBrick: number;
  height: number;
  bricks: WallBrick[];
  milestones: WallMilestone[];
};

export const BRICK_WIDTH = 10;
export const BRICK_HEIGHT = 6;
/** The board column is 288px wide, which leaves the card 241px inside. */
export const DEFAULT_WALL_WIDTH = 241;
export const MAX_CROWNS_SHOWN = 3;

const GAP = 2;
const PITCH = BRICK_WIDTH + GAP;
const COURSE = BRICK_HEIGHT + GAP;
const MILESTONE_HEIGHT = 4;
const CLASH_DEGREES = 25;
/** Astra's pewter stands in until Lucian gives a new familiar its own colour. */
const FALLBACK_CROWN = "astra";
const BRICK_ORDER: readonly BrickKind[] = ["settled", "working", "waiting", "queued"];
export const TASK_STATES: readonly MissionTaskState[] = [...BRICK_ORDER, "failed"];

const crownById = new Map(palette.crowns.map((crown) => [crown.familiar, crown]));

/** The palette entry a familiar uses: its own, or the neutral stand-in. */
export function crownColorId(familiarId: string): string {
  return crownById.has(familiarId) ? familiarId : FALLBACK_CROWN;
}

/**
 * Seat Crowns in order. Each takes its normal colour unless that is too close
 * to one already in use, or both are neutral; then it takes its clash colour.
 */
export function resolveCrownTiers(familiarIds: readonly string[]): CrownTier[] {
  const seated: { hue: number; neutral: boolean }[] = [];
  return familiarIds.map((id) => {
    const { hue, neutral = false } = crownById.get(crownColorId(id))!;
    const clashes = seated.some((other) => {
      const apart = Math.abs(hue - other.hue) % 360;
      return (neutral && other.neutral) || Math.min(apart, 360 - apart) <= CLASH_DEGREES;
    });
    if (clashes) return "clash";
    seated.push({ hue, neutral });
    return "normal";
  });
}

/** Counts come from stored data, so a bad one reads as zero. */
function count(value: number): number {
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
}

export function missionCounts(mission: MissionSummary): Record<MissionTaskState, number> {
  return {
    settled: count(mission.counts.settled),
    working: count(mission.counts.working),
    waiting: count(mission.counts.waiting),
    queued: count(mission.counts.queued),
    failed: count(mission.counts.failed),
  };
}

function missionMilestones(mission: MissionSummary): { done: number; total: number } {
  const total = count(mission.milestones.total);
  return { done: Math.min(count(mission.milestones.done), total), total };
}

/** At least two, so all four states always fit in two courses. */
export function bricksPerCourse(innerWidth: number): number {
  return Math.max(2, Math.floor((innerWidth + GAP) / PITCH));
}

/** `wanted` entries spread evenly across `columns`, never two on one column. */
function spread(columns: readonly number[], wanted: number): number[] {
  const n = Math.min(wanted, columns.length);
  return Array.from({ length: n }, (_, i) => columns[Math.floor(((i + 0.5) / n) * columns.length)]);
}

/** The Crown with the most tasks in this brick; on a tie, the one seated first. */
function brickSeat(mission: MissionSummary, from: number, to: number): number {
  const tally = new Map<number, number>();
  for (let task = from; task < to; task += 1) {
    const claimed = mission.workingBy[task];
    const seat = claimed in mission.crowns ? claimed : 0;
    tally.set(seat, (tally.get(seat) ?? 0) + 1);
  }
  return [...tally].reduce((best, next) =>
    next[1] > best[1] || (next[1] === best[1] && next[0] < best[0]) ? next : best,
  )[0];
}

export function layoutMissionWall(mission: MissionSummary, perCourse: number): MissionWall {
  const counts = missionCounts(mission);
  const { done, total } = missionMilestones(mission);
  const tasks = BRICK_ORDER.reduce((sum, kind) => sum + counts[kind], 0);

  if (tasks === 0) {
    // Open milestones rest on the dashed ground line.
    const open = Math.min(total - done, perCourse);
    return {
      tasksPerBrick: 1,
      height: BRICK_HEIGHT,
      bricks: [],
      milestones: Array.from({ length: open }, (_, i) => {
        const column = Math.ceil(((i + 0.5) / open) * perCourse - 1);
        return { done: false, column, x: column * PITCH + GAP, y: 1 };
      }),
    };
  }

  // Each state is rounded up on its own, so none with tasks ever disappears.
  const budget = perCourse * 2;
  let tasksPerBrick = Math.max(1, Math.floor(tasks / budget));
  while (BRICK_ORDER.reduce((sum, kind) => sum + Math.ceil(counts[kind] / tasksPerBrick), 0) > budget) {
    tasksPerBrick += 1;
  }

  const states = BRICK_ORDER.flatMap((kind) =>
    Array.from({ length: Math.ceil(counts[kind] / tasksPerBrick) }, (_, nth) => ({ kind, nth })),
  );
  const bottomY = MILESTONE_HEIGHT + (states.length > perCourse ? COURSE : 0);
  const bricks = states.map(({ kind, nth }, i): WallBrick => ({
    kind,
    x: (i % perCourse) * PITCH,
    y: i < perCourse ? bottomY : bottomY - COURSE,
    ...(kind === "working"
      ? { seat: brickSeat(mission, nth * tasksPerBrick, Math.min((nth + 1) * tasksPerBrick, counts.working)) }
      : {}),
  }));

  // A milestone stands on whichever brick is highest in its column.
  const tops = bricks.slice(0, perCourse).map((brick, column) => bricks[column + perCourse] ?? brick);
  const columnsOf = (...wanted: BrickKind[]) =>
    tops.flatMap((brick, column) => (wanted.includes(brick.kind) ? [column] : []));
  const place = (column: number, isDone: boolean): WallMilestone => ({
    done: isDone,
    column,
    x: column * PITCH + GAP,
    y: tops[column].y - MILESTONE_HEIGHT,
  });

  const finished = spread(columnsOf("settled"), done);
  const taken = new Set(finished);
  const open: number[] = [];
  for (const pool of [
    columnsOf("working", "queued"),
    columnsOf("waiting"),
    columnsOf("settled").filter((column) => !taken.has(column)),
  ]) {
    open.push(...spread(pool, total - done - open.length));
  }

  return {
    tasksPerBrick,
    height: bottomY + BRICK_HEIGHT,
    bricks,
    milestones: [...finished.map((column) => place(column, true)), ...open.map((column) => place(column, false))],
  };
}

export function everyTaskFailed(mission: MissionSummary): boolean {
  const counts = missionCounts(mission);
  return mission.outcome === "failed" && counts.failed > 0 && BRICK_ORDER.every((kind) => counts[kind] === 0);
}

/** The words that replace the phase once a Mission has ended, or null while it runs. */
export function missionOutcomeText(mission: MissionSummary): string | null {
  if (!mission.outcome) return null;
  if (!everyTaskFailed(mission)) return mission.outcome;
  const { failed } = missionCounts(mission);
  return failed === 1 ? "the only task failed" : `all ${failed} tasks failed`;
}

function joinNames(names: readonly string[]): string {
  return names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/** The Mission sentence for the card's accessible name, without a full stop. */
export function missionLabel(mission: MissionSummary, nameOf: (familiarId: string) => string): string {
  const counts = missionCounts(mission);
  const tasks = TASK_STATES.reduce((sum, state) => sum + counts[state], 0);
  const milestones = missionMilestones(mission);
  const plural = (n: number, word: string) => (n === 1 ? word : `${word}s`);
  return [
    mission.crowns.length > 0 ? `Mission led by ${joinNames(mission.crowns.map(nameOf))}` : "Mission",
    mission.outcome ?? mission.phase,
    tasks > 0 ? `${counts.settled} of ${tasks} ${plural(tasks, "task")} settled` : "no tasks yet",
    counts.working > 0 && `${counts.working} working`,
    counts.waiting > 0 && `${counts.waiting} waiting on you`,
    counts.queued > 0 && `${counts.queued} queued`,
    counts.failed > 0 && `${counts.failed} failed`,
    milestones.total > 0 && `${milestones.done} of ${milestones.total} ${plural(milestones.total, "milestone")}`,
  ]
    .filter(Boolean)
    .join(", ");
}

/**
 * A task waiting on a person must also raise the card's own attention state:
 * amber on the wall never carries that alone. Every other card is returned as is.
 */
export function withMissionNeedsHuman(card: Card): Card {
  if (!card.mission || card.needsHuman || missionCounts(card.mission).waiting === 0) return card;
  return { ...card, needsHuman: true };
}
