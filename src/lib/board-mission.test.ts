import assert from "node:assert/strict";
import {
  bricksPerCourse,
  layoutMissionWall,
  missionLabel,
  missionOutcomeText,
  resolveCrownTiers,
  withMissionNeedsHuman,
} from "./board-mission.ts";
import type { Card, MissionSummary } from "./cave-board-types.ts";

const zero = { settled: 0, working: 0, waiting: 0, queued: 0, failed: 0 };
function mission(patch: Partial<Omit<MissionSummary, "counts">> & { counts?: Partial<MissionSummary["counts"]> } = {}): MissionSummary {
  return {
    crowns: ["nova"],
    phase: "swarming",
    workingBy: [],
    milestones: { done: 0, total: 0 },
    ...patch,
    counts: { ...zero, ...patch.counts },
  };
}
const kinds = (m: MissionSummary, perCourse = 20) => layoutMissionWall(m, perCourse).bricks.map((b) => b.kind);
const nameOf = (id: string) => id[0].toUpperCase() + id.slice(1);

// ── Crown colour tiers (spec §6, §9.3) ──
assert.deepEqual(resolveCrownTiers(["nova", "cody"]), ["normal", "normal"]);
assert.deepEqual(resolveCrownTiers(["sage", "echo", "cody"]), ["normal", "clash", "normal"], "Cody is compared with Sage, not with the clashed Echo");
assert.deepEqual(resolveCrownTiers(["salem", "astra"]), ["normal", "clash"], "two neutrals clash");
assert.deepEqual(resolveCrownTiers(["lucian", "charm"]), ["normal", "normal"], "350 to 10 wraps: 30 degrees apart");
assert.deepEqual(resolveCrownTiers(["someone-new"]), ["normal"]);
assert.deepEqual(resolveCrownTiers(["astra", "someone-new"]), ["normal", "clash"], "an unknown familiar is neutral, like Astra");
assert.deepEqual(resolveCrownTiers([]), []);

// ── Bricks (spec §3, §9.4) ──
assert.equal(bricksPerCourse(241), 20);
assert.equal(bricksPerCourse(230), 19);
assert.equal(bricksPerCourse(0), 2, "never so narrow that four states cannot fit in two courses");
{
  const wall = layoutMissionWall(mission({ counts: { settled: 40 } }), 20);
  assert.equal(wall.bricks.length, 40);
  assert.equal(wall.tasksPerBrick, 1);
  assert.equal(wall.height, 18, "two courses");
}
{
  const wall = layoutMissionWall(mission({ counts: { settled: 41 } }), 20);
  assert.equal(wall.bricks.length, 21);
  assert.equal(wall.tasksPerBrick, 2);
}
{
  const m = mission({ crowns: ["thoth", "kitty"], counts: { settled: 61, working: 14, waiting: 2, queued: 17, failed: 3 }, workingBy: [0, 1] });
  const wall = layoutMissionWall(m, 20);
  assert.equal(wall.tasksPerBrick, 3);
  assert.equal(wall.bricks.length, 33);
  assert.deepEqual([...new Set(wall.bricks.map((b) => b.kind))], ["settled", "working", "waiting", "queued"], "no state disappears, and failed has no brick");
}
assert.deepEqual(kinds(mission({ counts: { settled: 1, working: 1, waiting: 1, queued: 1, failed: 9 } })), ["settled", "working", "waiting", "queued"]);
assert.equal(layoutMissionWall(mission({ counts: { settled: 20 } }), 20).height, 10, "one full course");
{
  const wall = layoutMissionWall(mission({ counts: { settled: 21 } }), 20);
  assert.deepEqual([wall.bricks[0].x, wall.bricks[0].y], [0, 12], "the bottom course fills first");
  assert.deepEqual([wall.bricks[19].x, wall.bricks[19].y], [228, 12]);
  assert.deepEqual([wall.bricks[20].x, wall.bricks[20].y], [0, 4], "then the top course, from the left");
}
{
  const huge = layoutMissionWall(mission({ counts: { settled: 100_000, working: 1, waiting: 1, queued: 1 } }), 20);
  assert.ok(huge.bricks.length <= 40);
  assert.equal(huge.bricks.filter((b) => b.kind === "waiting").length, 1);
}
{
  const bad = mission({ counts: { settled: -4, working: Number.NaN, queued: 2.7 } });
  assert.deepEqual(kinds(bad), ["queued", "queued"], "bad counts from disk never break the board");
}

// Which Crown a working brick shows.
const seats = (m: MissionSummary, perCourse = 20) => layoutMissionWall(m, perCourse).bricks.filter((b) => b.kind === "working").map((b) => b.seat);
assert.deepEqual(seats(mission({ crowns: ["nova", "cody"], counts: { working: 3 }, workingBy: [0, 1, 1] })), [0, 1, 1]);
assert.deepEqual(seats(mission({ crowns: ["nova", "cody"], counts: { working: 3 }, workingBy: [1, 7] })), [1, 0, 0], "a missing or unknown seat falls to the first Crown");
// 41 working tasks at two per brick: a majority wins, a tie goes to the seat seated first.
{
  const workingBy = [1, 1, 1, 0, ...Array.from({ length: 37 }, () => 0)];
  const wall = layoutMissionWall(mission({ crowns: ["nova", "cody"], counts: { working: 41 }, workingBy }), 20);
  assert.equal(wall.tasksPerBrick, 2);
  assert.deepEqual(wall.bricks.slice(0, 3).map((b) => b.seat), [1, 0, 0]);
}

// ── Milestones (spec §3, §9.6) ──
{
  const m = mission({ counts: { settled: 9, working: 3, waiting: 1, queued: 1 }, milestones: { done: 2, total: 4 } });
  const wall = layoutMissionWall(m, 20);
  const done = wall.milestones.filter((s) => s.done);
  const open = wall.milestones.filter((s) => !s.done);
  assert.equal(done.length, 2);
  assert.equal(open.length, 2);
  assert.ok(done.every((s) => wall.bricks[s.column].kind === "settled"));
  assert.ok(open.every((s) => ["working", "queued"].includes(wall.bricks[s.column].kind)));
  assert.equal(new Set(wall.milestones.map((s) => s.column)).size, 4, "one per column");
}
assert.deepEqual(
  layoutMissionWall(mission({ counts: { working: 4 }, milestones: { done: 2, total: 2 } }), 20).milestones,
  [],
  "a finished milestone never stands on unfinished work",
);
{
  const wall = layoutMissionWall(mission({ counts: { settled: 2 }, milestones: { done: 1, total: 5 } }), 20);
  assert.equal(wall.milestones.length, 2, "what does not fit is left out");
  assert.equal(wall.milestones.filter((s) => s.done).length, 1);
}
{
  const wall = layoutMissionWall(mission({ counts: { settled: 3, waiting: 1 }, milestones: { done: 0, total: 1 } }), 20);
  assert.equal(wall.milestones[0].column, 3, "with nothing working or queued, open uses the waiting brick first");
}
{
  // Top course decides: column 0 is settled below, working above.
  const wall = layoutMissionWall(mission({ counts: { settled: 20, working: 1 }, milestones: { done: 0, total: 1 } }), 20);
  assert.deepEqual([wall.milestones[0].column, wall.milestones[0].y], [0, 0]);
}

// ── No bricks: a ground line ──
{
  const wall = layoutMissionWall(mission({ counts: { failed: 5 }, milestones: { done: 0, total: 2 } }), 20);
  assert.equal(wall.bricks.length, 0);
  assert.equal(wall.height, 6);
  assert.deepEqual(wall.milestones.map((s) => s.column), [4, 14], "matches the approved mockup");
}

// ── Status line wording (spec §4) ──
assert.equal(missionOutcomeText(mission()), null);
assert.equal(missionOutcomeText(mission({ counts: { failed: 5 } })), null, "never inferred from the counts");
assert.equal(missionOutcomeText(mission({ outcome: "done", counts: { settled: 8 } })), "done");
assert.equal(missionOutcomeText(mission({ outcome: "failed", counts: { failed: 5 } })), "all 5 tasks failed");
assert.equal(missionOutcomeText(mission({ outcome: "failed", counts: { failed: 1 } })), "the only task failed");
assert.equal(missionOutcomeText(mission({ outcome: "failed", counts: { settled: 2, failed: 3 } })), "failed");

// ── Accessible sentence (spec §7, §9.7) ──
assert.equal(
  missionLabel(
    mission({ crowns: ["nova", "cody"], counts: { settled: 9, working: 3, waiting: 1, queued: 1, failed: 1 }, milestones: { done: 2, total: 4 } }),
    nameOf,
  ),
  "Mission led by Nova and Cody, swarming, 9 of 15 tasks settled, 3 working, 1 waiting on you, 1 queued, 1 failed, 2 of 4 milestones",
);
assert.equal(missionLabel(mission({ crowns: ["sage"], phase: "scoping" }), nameOf), "Mission led by Sage, scoping, no tasks yet");
assert.equal(
  missionLabel(mission({ counts: { queued: 1 }, milestones: { done: 0, total: 1 } }), nameOf),
  "Mission led by Nova, swarming, 0 of 1 task settled, 1 queued, 0 of 1 milestone",
);
assert.equal(
  missionLabel(mission({ crowns: ["sage", "echo", "cody"], outcome: "done", counts: { settled: 8 } }), nameOf),
  "Mission led by Sage, Echo and Cody, done, 8 of 8 tasks settled",
);
assert.equal(missionLabel(mission({ outcome: "failed", counts: { failed: 5 } }), nameOf), "Mission led by Nova, failed, 0 of 5 tasks settled, 5 failed");
assert.equal(missionLabel(mission({ crowns: [] }), nameOf), "Mission, swarming, no tasks yet");

// ── Waiting on you also turns on needsHuman (spec §8) ──
{
  const plain = { id: "a", needsHuman: false } as Card;
  assert.equal(withMissionNeedsHuman(plain), plain, "an ordinary card is passed through untouched");
  const calm = { ...plain, mission: mission({ counts: { settled: 1 } }) } as Card;
  assert.equal(withMissionNeedsHuman(calm), calm);
  const waiting = { ...plain, mission: mission({ counts: { waiting: 1 } }) } as Card;
  assert.equal(withMissionNeedsHuman(waiting).needsHuman, true);
  assert.equal(waiting.needsHuman, false, "does not mutate the input");
}

console.log("board-mission.test.ts: ok");
