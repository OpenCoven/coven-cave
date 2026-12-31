"use client";

import "@/styles/board-mission-tokens.css";
import "@/styles/board-mission-card.css";

import { useEffect, useMemo, useRef, useState } from "react";
import { Icon } from "@/lib/icon";
import type { MissionSummary } from "@/lib/cave-board-types";
import {
  BRICK_HEIGHT,
  BRICK_WIDTH,
  DEFAULT_WALL_WIDTH,
  MAX_CROWNS_SHOWN,
  TASK_STATES,
  bricksPerCourse,
  crownColorId,
  everyTaskFailed,
  layoutMissionWall,
  missionCounts,
  missionOutcomeText,
  resolveCrownTiers,
  type CrownTier,
  type MissionTaskState,
} from "@/lib/board-mission";

/**
 * The parts a Mission adds to a board card. Everything drawn here is hidden
 * from assistive technology; the card's own label says it in words
 * (`missionLabel`).
 */

type CrownPaint = { crown: string; tier: CrownTier };

function crownPaints(crowns: readonly string[]): CrownPaint[] {
  const tiers = resolveCrownTiers(crowns);
  return crowns.map((id, seat) => ({ crown: crownColorId(id), tier: tiers[seat] }));
}

/** One 10×6 mark. The wall and the counts share the same five drawings. */
function TaskShape({ state, x = 0, y = 0, paint, fresh = false }: {
  state: MissionTaskState; x?: number; y?: number;
  /** The Crown running it; without one, a working mark takes the text colour. */
  paint?: CrownPaint;
  fresh?: boolean;
}) {
  const outline = { x: x + 0.5, y: y + 0.5, width: BRICK_WIDTH - 1, height: BRICK_HEIGHT - 1, fill: "none" };
  switch (state) {
    case "settled":
      return <rect className={fresh ? "board-mission-brick--fresh" : undefined} x={x} y={y} width={BRICK_WIDTH} height={BRICK_HEIGHT} fill="var(--mission-sand)" />;
    case "working":
      return paint ? (
        <rect {...outline} className="board-mission-crown" data-crown={paint.crown} data-tier={paint.tier} stroke="currentColor" />
      ) : (
        <rect {...outline} stroke="currentColor" />
      );
    case "waiting":
      return (
        <>
          <rect {...outline} stroke="var(--mission-amber)" />
          <rect x={x + BRICK_WIDTH / 2} y={y} width={BRICK_WIDTH / 2} height={BRICK_HEIGHT} fill="var(--mission-amber)" />
        </>
      );
    case "queued":
      return <rect {...outline} stroke="var(--text-secondary)" strokeDasharray="2 1.5" />;
    case "failed":
      return <path d={`M${x + 2.2} ${y + 0.2}l5.6 5.6m0-5.6l-5.6 5.6`} fill="none" stroke="var(--mission-ember)" strokeWidth="1.6" />;
  }
}

function TaskMark({ state }: { state: MissionTaskState }) {
  return (
    <svg width={BRICK_WIDTH} height={BRICK_HEIGHT} aria-hidden>
      <TaskShape state={state} />
    </svg>
  );
}

function PhaseMoon({ phase }: { phase: MissionSummary["phase"] }) {
  return (
    <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden>
      {phase === "scoping" ? (
        <circle cx="5" cy="5" r="4.3" fill="none" stroke="var(--psyche)" strokeWidth="1.2" />
      ) : phase === "converging" ? (
        <circle cx="5" cy="5" r="4.8" fill="var(--psyche)" />
      ) : (
        <>
          <circle cx="5" cy="5" r="4.4" fill="none" stroke="var(--psyche)" strokeOpacity=".55" strokeWidth=".8" />
          <path
            d={phase === "swarming" ? "M5 .4a4.6 4.6 0 0 1 0 9.2a6 6 0 0 0 0-9.2z" : "M5 .4a4.6 4.6 0 0 0 0 9.2a6 6 0 0 1 0-9.2z"}
            fill="var(--psyche)"
          />
        </>
      )}
    </svg>
  );
}

/**
 * Settled bricks from this index on arrived since the last render, so they fade
 * in. A wall that is only appearing, or being redrawn at another scale, has
 * none: nothing just settled.
 */
function useFreshFrom(settled: number, scale: string): number {
  const [seen, setSeen] = useState({ settled, scale, freshFrom: settled });
  if (seen.settled !== settled || seen.scale !== scale) {
    const grew = seen.scale === scale && settled > seen.settled;
    setSeen({ settled, scale, freshFrom: grew ? seen.settled : settled });
  }
  return seen.freshFrom;
}

/** The wall and the status line, between a card's title and its chips. */
export function MissionProgress({ mission }: { mission: MissionSummary }) {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(DEFAULT_WALL_WIDTH);
  useEffect(() => {
    const element = ref.current;
    if (!element || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      if (element.clientWidth > 0) setWidth(element.clientWidth);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const perCourse = bricksPerCourse(width);
  const wall = useMemo(() => layoutMissionWall(mission, perCourse), [mission, perCourse]);
  const paints = useMemo(() => crownPaints(mission.crowns), [mission.crowns]);
  const settledBricks = wall.bricks.filter((brick) => brick.kind === "settled").length;
  const freshFrom = useFreshFrom(settledBricks, `${perCourse}:${wall.tasksPerBrick}`);

  const counts = missionCounts(mission);
  const outcome = missionOutcomeText(mission);
  const shownCounts = everyTaskFailed(mission) ? [] : TASK_STATES.filter((state) => counts[state] > 0);

  return (
    <div
      ref={ref}
      className="board-mission-progress"
      title={wall.tasksPerBrick > 1 ? `1 brick = ${wall.tasksPerBrick} tasks` : undefined}
      aria-hidden
    >
      <svg className="board-mission-wall" width={width} height={wall.height} aria-hidden>
        {wall.bricks.length === 0 && (
          <line x1="0" y1="5.5" x2={width} y2="5.5" stroke="var(--text-secondary)" strokeDasharray="3 3" />
        )}
        {wall.bricks.map((brick, i) => (
          <TaskShape
            key={`${i}-${brick.kind}`}
            state={brick.kind}
            x={brick.x}
            y={brick.y}
            paint={brick.seat === undefined ? undefined : paints[brick.seat]}
            fresh={brick.kind === "settled" && i >= freshFrom}
          />
        ))}
        {wall.milestones.map(({ done, column, x, y }) =>
          done ? (
            <rect key={column} x={x} y={y} width="6" height="4" fill="var(--mission-sand)" />
          ) : (
            <path key={column} d={`M${x + 0.5} ${y + 4}v-3.5h5v3.5`} fill="none" stroke="var(--text-secondary)" />
          ),
        )}
      </svg>
      <div className="board-mission-status">
        {outcome === null ? (
          <>
            <PhaseMoon phase={mission.phase} />
            <span>{mission.phase}</span>
          </>
        ) : (
          <>
            {mission.outcome === "done" ? (
              <Icon name="ph:check-bold" width={10} className="board-mission-done" aria-hidden />
            ) : (
              <TaskMark state="failed" />
            )}
            <span className="board-mission-outcome">{outcome}</span>
          </>
        )}
        {shownCounts.length > 0 && (
          <span className="board-mission-counts">
            {shownCounts.map((state) => (
              <span key={state} className="board-mission-count">
                <TaskMark state={state} />
                {counts[state]}
              </span>
            ))}
          </span>
        )}
      </div>
    </div>
  );
}

/** The familiars leading a Mission, in the card footer. Names always show: some
 *  crown colours are too close to tell apart alone. */
export function MissionCrowns({ mission, nameOf }: {
  mission: MissionSummary;
  nameOf: (familiarId: string) => string;
}) {
  const paints = crownPaints(mission.crowns);
  const extra = mission.crowns.length - MAX_CROWNS_SHOWN;
  return (
    <span className="board-mission-crowns" title={mission.crowns.map(nameOf).join(", ") || undefined}>
      {mission.crowns.slice(0, MAX_CROWNS_SHOWN).map((id, seat) => (
        <span key={id} className="board-mission-lead">
          <svg width="12" height="9" className="board-mission-crown" data-crown={paints[seat].crown} data-tier={paints[seat].tier} aria-hidden>
            <path d="M.5 8.5l1.2-7 2.6 3.2L6 .5l1.7 4.2 2.6-3.2 1.2 7z" fill="currentColor" />
          </svg>
          <span className="board-mission-lead-name">{nameOf(id)}</span>
        </span>
      ))}
      {extra > 0 && <span className="board-mission-more">+{extra}</span>}
    </span>
  );
}
