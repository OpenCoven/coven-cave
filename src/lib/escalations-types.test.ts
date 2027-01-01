import assert from "node:assert/strict";
import test from "node:test";
import { snoozePresetToTimestamp, sortEscalations, type Escalation } from "./escalations-types.ts";

// Local time, because "9am" means the person's 9am.
const at = (day: number, hour = 15) => new Date(2026, 5, day, hour, 30); // June 2026: the 1st is a Monday
const until = (...args: Parameters<typeof snoozePresetToTimestamp>) => new Date(snoozePresetToTimestamp(...args));

test("hour snoozes count from now", () => {
  assert.equal(until("1h", at(1)).getTime() - at(1).getTime(), 3_600_000);
  assert.equal(until("4h", at(1)).getTime() - at(1).getTime(), 4 * 3_600_000);
});

test("tomorrow is 9am the next day, even at the end of a month", () => {
  assert.deepEqual(until("tomorrow", at(30, 23)), new Date(2026, 6, 1, 9));
});

test("this week always lands on the next Monday, never today", () => {
  for (const [day, monday] of [[1, 8], [2, 8], [6, 8], [7, 8], [8, 15]]) {
    assert.deepEqual(until("thisWeek", at(day)), new Date(2026, 5, monday, 9), `from June ${day}`);
  }
});

test("the most serious come first, then the newest", () => {
  const item = (id: string, severity: Escalation["severity"], createdAt: string) => ({ id, severity, createdAt }) as Escalation;
  const items = [item("info", "info", "2026-06-09"), item("old", "critical", "2026-06-01"), item("warn", "warn", "2026-06-08"), item("new", "critical", "2026-06-02")];
  assert.deepEqual(sortEscalations(items).map((i) => i.id), ["new", "old", "warn", "info"]);
  assert.equal(items[0].id, "info", "the list passed in keeps its order");
});
