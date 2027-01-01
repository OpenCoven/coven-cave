import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { scheduleLabel, scheduleUrgency } from "./board-schedule.ts";
import { setDateFormat } from "./datetime-format.ts";

const lateEvening = new Date(2026, 5, 19, 23, 30).getTime();

afterEach(() => setDateFormat("mmdd"));

test("a schedule names the dates it has", () => {
  setDateFormat("mmdd");
  assert.equal(scheduleLabel("2026-06-19", "2026-07-02"), "06/19-07/02");
  assert.equal(scheduleLabel("2026-06-19", "2026-06-19"), "06/19");
  assert.equal(scheduleLabel("2026-06-19", null), "Starts 06/19");
  assert.equal(scheduleLabel(undefined, "2026-07-02"), "Ends 07/02");
  assert.equal(scheduleLabel(null, ""), "");
});

test("dates follow a day-first preference", () => {
  setDateFormat("ddmm");
  assert.equal(scheduleLabel("2026-06-19", "2026-07-02"), "19/06-02/07");
});

test("a date that can't be read is shown as written and never flagged", () => {
  assert.equal(scheduleLabel(null, "someday"), "Ends someday");
  assert.equal(scheduleUrgency("someday", "running", lateEvening), "none");
});

test("a task is overdue only after its last day has ended", () => {
  assert.equal(scheduleUrgency("2026-06-18", "running", lateEvening), "overdue");
  assert.equal(scheduleUrgency("2026-06-19", "running", lateEvening), "due-soon");
  assert.equal(scheduleUrgency("2026-06-21", "running", lateEvening), "due-soon");
  assert.equal(scheduleUrgency("2026-06-22", "running", lateEvening), "none");
});

test("finished tasks and the first paint are never flagged", () => {
  assert.equal(scheduleUrgency("2026-06-18", "done", lateEvening), "none");
  assert.equal(scheduleUrgency("2026-06-18", "running", null), "none");
});
