import assert from "node:assert/strict";
import test from "node:test";

import { nextCronFireFromLocal, parseCron } from "./cron.ts";

const at = (year: number, month: number, day: number, hour = 0, minute = 0) => new Date(year, month, day, hour, minute).getTime();
function next(expr: string, from: number): number | null {
  const fields = parseCron(expr);
  assert.ok(fields, `${expr} should be readable`);
  const fire = nextCronFireFromLocal(fields, from);
  return fire === null ? null : Date.parse(fire);
}

test("lists, ranges and steps are read into sorted times without repeats", () => {
  const fields = parseCron("  50/5,10,0-20/10  9-11 1 */6 5,1-3,2 ");
  assert.deepEqual(fields, { minute: [0, 10, 20, 50, 55], hour: [9, 10, 11], day: [1], month: [1, 7], weekday: [1, 2, 3, 5] });
});

test("an expression it cannot follow is refused, not guessed", () => {
  for (const expr of [
    "", "* * * *", "* * * * * *", "@daily", "60 * * * *", "* 24 * * *", "* * 0 * *", "* * * 13 * ", "* * * * 7",
    "* * * * mon", "*/0 * * * *", "*/-5 * * * *", "5/ * * * *", "1,,2 * * * *", "30-10 * * * *", "50-70 * * * *",
  ]) assert.equal(parseCron(expr), null, expr);
});

test("a mistyped range or a fraction is refused, not read as some other time", () => {
  for (const expr of ["0 -9 * * *", "0 9-12-17 * * *", "1.5 * * * *", "*/1.5 * * * *"]) {
    assert.equal(parseCron(expr), null, expr);
  }
});

test("the next time is always later than now, today or on the next allowed day", () => {
  assert.equal(next("0 9 * * 1-5", at(2026, 0, 9, 8, 59)), at(2026, 0, 9, 9, 0));
  assert.equal(next("0 9 * * 1-5", at(2026, 0, 9, 9, 0)), at(2026, 0, 12, 9, 0), "Friday 9:00 goes to Monday");
  assert.equal(next("*/15 * * * *", at(2026, 11, 31, 23, 50)), at(2027, 0, 1, 0, 0), "over the new year");
});

test("with a date and a weekday, either one is enough", () => {
  assert.equal(next("0 9 15 * 1", at(2026, 0, 12, 10)), at(2026, 0, 15, 9), "the 15th, a Thursday");
  assert.equal(next("0 9 15 * 1", at(2026, 0, 15, 10)), at(2026, 0, 19, 9), "the Monday after");
  assert.equal(next("0 9 15 * *", at(2026, 0, 15, 10)), at(2026, 1, 15, 9), "a date alone waits for that date");
});

test("a date that never comes has no next time", () => {
  assert.equal(next("0 0 30 2 *", at(2026, 0, 1)), null);
});
