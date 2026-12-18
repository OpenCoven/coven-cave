import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildSessionPulse, pulseDelta, pulseSummary, pulseTotal, sessionCountLabel } from "./session-pulse.ts";
import type { SessionRow } from "./types.ts";

const NOW = Date.parse("2026-07-06T12:00:00.000Z");

function session(updatedAt: string, familiarId = "cody"): SessionRow {
  return {
    id: `session-${updatedAt}-${familiarId}`,
    project_root: "/tmp/cave",
    harness: "codex",
    title: "Session",
    status: "complete",
    exit_code: 0,
    archived_at: null,
    created_at: updatedAt,
    updated_at: updatedAt,
    familiarId,
  } as SessionRow;
}

describe("buildSessionPulse", () => {
  it("buckets sessions into UTC days, oldest first, today last", () => {
    const pulse = buildSessionPulse(
      [
        session("2026-07-06T09:00:00.000Z"),
        session("2026-07-06T10:00:00.000Z"),
        session("2026-07-01T10:00:00.000Z"),
      ],
      "cody",
      NOW,
    );
    assert.equal(pulse.length, 14);
    assert.equal(pulse[13].key, "2026-07-06");
    assert.equal(pulse[13].count, 2);
    assert.equal(pulse.find((day) => day.key === "2026-07-01")?.count, 1);
    assert.equal(pulse[0].key, "2026-06-23");
  });

  it("ignores other familiars and unparsable timestamps", () => {
    const pulse = buildSessionPulse(
      [session("2026-07-06T09:00:00.000Z", "other"), session("not-a-date")],
      "cody",
      NOW,
    );
    assert.equal(pulseTotal(pulse), 0);
  });

  it("drops sessions outside the window", () => {
    const pulse = buildSessionPulse([session("2026-06-01T09:00:00.000Z")], "cody", NOW);
    assert.equal(pulseTotal(pulse), 0);
  });
});

describe("pulseDelta", () => {
  it("compares the newest half against the prior half", () => {
    const pulse = buildSessionPulse(
      [
        // prior week: 1 session
        session("2026-06-25T09:00:00.000Z"),
        // current week: 3 sessions
        session("2026-07-04T09:00:00.000Z"),
        session("2026-07-05T09:00:00.000Z"),
        session("2026-07-06T09:00:00.000Z"),
      ],
      "cody",
      NOW,
    );
    const delta = pulseDelta(pulse);
    assert.equal(delta.previous, 1);
    assert.equal(delta.current, 3);
    assert.equal(delta.delta, 2);
  });
});

describe("pulseSummary", () => {
  const day = (index: number, count: number) => ({ key: `2026-07-${String(index + 1).padStart(2, "0")}`, label: `Jul ${index + 1}`, count });
  const window = (counts: number[]) => counts.map((count, index) => day(index, count));

  it("counts sessions with the right noun", () => {
    assert.equal(sessionCountLabel(0), "0 sessions");
    assert.equal(sessionCountLabel(1), "1 session");
    assert.equal(sessionCountLabel(1200), "1,200 sessions");
  });

  it("says whose sessions, the span, the total, the newer half against the older, and the busiest day", () => {
    assert.equal(
      pulseSummary(window([0, 0, 0, 0, 1, 0, 0, 0, 0, 2, 0, 0, 1, 3]), "Sage"),
      "Sessions per day for Sage, Jul 1 to Jul 14: 7 sessions. 6 sessions in the last 7 days, 5 more than the 7 days before. Busiest day Jul 14 with 3 sessions.",
    );
    assert.equal(
      pulseSummary(window([2, 2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1]), "Sage"),
      "Sessions per day for Sage, Jul 1 to Jul 14: 5 sessions. 1 session in the last 7 days, 3 fewer than the 7 days before. Busiest day Jul 2 with 2 sessions.",
    );
  });

  it("names the most recent day when the peak repeats, and says when the halves match", () => {
    assert.equal(
      pulseSummary(window([1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1]), "Sage"),
      "Sessions per day for Sage, Jul 1 to Jul 14: 2 sessions. 1 session in the last 7 days, the same as the 7 days before. Busiest day Jul 14 with 1 session.",
    );
  });

  it("claims no busiest day when there were no sessions, and nothing for an empty window", () => {
    assert.equal(
      pulseSummary(window(Array.from({ length: 14 }, () => 0)), "Echo"),
      "Sessions per day for Echo, Jul 1 to Jul 14: 0 sessions. 0 sessions in the last 7 days, the same as the 7 days before.",
    );
    assert.equal(pulseSummary([], "Echo"), "");
  });
});
