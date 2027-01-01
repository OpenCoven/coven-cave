import assert from "node:assert/strict";
import type { InboxItem } from "./cave-inbox.ts";
import {
  calendarSlot,
  isAllDay,
  packEventColumns,
  packEventColumnsWithOverflow,
  DEFAULT_EVENT_MIN,
  WEEK_MAX_LANES,
  DAY_MAX_LANES,
} from "./calendar-layout.ts";

// Build an InboxItem at HH:MM on a fixed date.
function at(id: string, h: number, m = 0): InboxItem {
  const d = new Date(2026, 5, 13, h, m, 0, 0);
  return { id, kind: "reminder", title: id, status: "pending", createdAt: d.toISOString(), updatedAt: d.toISOString(), fireAt: d.toISOString(), recurrence: { type: "none" }, source: "user" };
}

// Non-overlapping events (far apart) → each gets its own single lane.
{
  const placed = packEventColumns([at("a", 9), at("b", 11), at("c", 14)]);
  assert.equal(placed.length, 3);
  for (const p of placed) assert.equal(p.lanes, 1, `${p.item.id} should be alone in its cluster`);
  assert.deepEqual(placed.map((p) => p.lane), [0, 0, 0]);
}

// Two events at the same time → 2 lanes, distinct lane indices, full cluster width.
{
  const placed = packEventColumns([at("a", 9, 0), at("b", 9, 15)]); // overlap (both 30-min slots)
  assert.equal(placed.length, 2);
  assert.ok(placed.every((p) => p.lanes === 2), "overlapping pair must widen to 2 lanes");
  assert.deepEqual(placed.map((p) => p.lane).sort(), [0, 1], "each takes a distinct lane");
}

// Three mutually-overlapping events → 3 lanes.
{
  const placed = packEventColumns([at("a", 9, 0), at("b", 9, 5), at("c", 9, 10)]);
  assert.ok(placed.every((p) => p.lanes === 3));
  assert.deepEqual(placed.map((p) => p.lane).sort(), [0, 1, 2]);
}

// A freed lane is reused: a,b overlap; c starts after a ends, so c reuses lane 0.
{
  const placed = packEventColumns([at("a", 9, 0), at("b", 9, 10), at("c", 9, 35)]);
  const byId = Object.fromEntries(placed.map((p) => [p.item.id, p]));
  // a (9:00–9:30) and b (9:10–9:40) overlap; c (9:35–10:05) overlaps b but not a.
  // All three are one transitive cluster → lanes 2, c reuses a's freed lane 0.
  assert.equal(byId.a.lanes, 2);
  assert.equal(byId.c.lane, 0, "c should reuse the lane freed by a");
}

// start/end reflect DEFAULT_EVENT_MIN.
{
  const [p] = packEventColumns([at("a", 8, 0)]);
  assert.equal(p.start, 8 * 60);
  assert.equal(p.end, 8 * 60 + DEFAULT_EVENT_MIN);
}

// Items with no date are dropped.
{
  const noDate: InboxItem = { id: "x", kind: "reminder", title: "x", status: "pending", createdAt: "", updatedAt: "", fireAt: null, firedAt: null, recurrence: { type: "none" }, source: "user" };
  assert.equal(packEventColumns([noDate]).length, 0);
}

// ── Capped packing (week/day lane budgets) ───────────────────────────────────

// Under the cap, capped packing matches uncapped exactly (no reserved lane).
{
  const items = [at("a", 9, 0), at("b", 9, 5), at("c", 9, 10)];
  const { events, overflows } = packEventColumnsWithOverflow(items, WEEK_MAX_LANES);
  assert.equal(overflows.length, 0, "3 concurrent events fit 3 lanes — no pill");
  assert.deepEqual(
    events.map((e) => [e.item.id, e.lane, e.lanes]).sort(),
    packEventColumns(items).map((e) => [e.item.id, e.lane, e.lanes]).sort(),
  );
}

// Over the cap: visible events re-pack into maxLanes-1 lanes, the rest roll
// into one overflow pill in the reserved last lane.
{
  const items = [at("a", 9, 0), at("b", 9, 2), at("c", 9, 4), at("d", 9, 6), at("e", 9, 8)];
  const { events, overflows } = packEventColumnsWithOverflow(items, WEEK_MAX_LANES);
  assert.equal(events.length, 2, "two visible chips in lanes 0..1");
  assert.ok(events.every((e) => e.lanes === WEEK_MAX_LANES));
  assert.ok(events.every((e) => e.lane < WEEK_MAX_LANES - 1), "visible events never sit in the pill lane");
  assert.equal(overflows.length, 1);
  const [ov] = overflows;
  assert.equal(ov.items.length, 3, "the three that no longer fit roll up");
  assert.equal(ov.lane, WEEK_MAX_LANES - 1, "pill occupies the reserved last lane");
  assert.equal(ov.lanes, WEEK_MAX_LANES);
  assert.equal(ov.start, 9 * 60 + 4, "pill spans from the first rolled-up start");
  assert.equal(ov.end, 9 * 60 + 8 + DEFAULT_EVENT_MIN, "…to the last rolled-up end");
}

// Sequential events never overflow regardless of cap (lanes are reused).
{
  const { events, overflows } = packEventColumnsWithOverflow(
    [at("a", 9, 0), at("b", 9, 30), at("c", 10, 0), at("d", 10, 30), at("e", 11, 0)],
    WEEK_MAX_LANES,
  );
  assert.equal(overflows.length, 0);
  assert.ok(events.every((e) => e.lane === 0 && e.lanes === 1));
}

// The wider day column affords more lanes before rolling up.
{
  const five = [at("a", 9, 0), at("b", 9, 2), at("c", 9, 4), at("d", 9, 6), at("e", 9, 8)];
  const { events, overflows } = packEventColumnsWithOverflow(five, DAY_MAX_LANES);
  assert.equal(overflows.length, 0, "5 concurrent events fit the day cap");
  assert.equal(events.length, 5);
}

// Distinct overlapping clusters each get their own pill.
{
  const burst = (h: number) => [at(`${h}-a`, h, 0), at(`${h}-b`, h, 2), at(`${h}-c`, h, 4), at(`${h}-d`, h, 6)];
  const { overflows } = packEventColumnsWithOverflow([...burst(9), ...burst(14)], WEEK_MAX_LANES);
  assert.equal(overflows.length, 2, "one pill per overflowing cluster");
}

console.log("calendar-layout.test.ts: all assertions passed");

// A late reminder cannot expand the 24-hour grid into the next local date.
assert.equal(packEventColumns([at("late", 23, 55)])[0].end, 1440);

// Both instants in the fall-back hour remain independently selectable. A
// spring-forward instant after the jump uses its actual local wall time.
{
  const original = process.env.TZ;
  try {
    process.env.TZ = "America/Chicago";
    const instants = ["2026-11-01T06:30:00Z", "2026-11-01T07:30:00Z", "2026-03-08T08:15:00Z"];
    const events = instants.map((fireAt, index) => ({ ...at(String(index), 0), fireAt }));
    const repeated = packEventColumns(events.slice(0, 2));
    assert.deepEqual(repeated.map(event => [event.start, event.lane]), [[90, 0], [90, 1]]);
    assert.equal(packEventColumns(events.slice(2))[0].start, 195);
    for (const iso of instants.slice(0, 2)) {
      const original = new Date(iso);
      assert.equal(calendarSlot(original, 105, original).getTime(), original.getTime() + 15 * 60_000);
    }
    const spring = calendarSlot(new Date(2026, 2, 8), 150);
    assert.equal(spring.getHours(), 3);
    assert.equal(spring.getMinutes(), 30);
  } finally {
    if (original === undefined) delete process.env.TZ;
    else process.env.TZ = original;
  }
}

const midnight = at("midnight", 0);
assert.equal(isAllDay(midnight), true);
assert.equal(isAllDay({ ...midnight, allDay: false }), false);
assert.equal(packEventColumns([{ ...midnight, allDay: false }])[0].start, 0);
