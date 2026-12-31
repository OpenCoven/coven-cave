import assert from "node:assert/strict";
import test from "node:test";
import { FAMILIAR_REMINDER_BODY_MAX, FAMILIAR_REMINDER_TITLE_MAX, familiarReminderRefusal, parseBody, parseFireAt, parseTitle, requireFamiliar } from "./familiar-reminder-route.ts";

test("a title is trimmed, required and limited", () => {
  assert.equal(parseTitle("  Water plants "), "Water plants");
  assert.equal(parseTitle("x".repeat(FAMILIAR_REMINDER_TITLE_MAX))?.length, FAMILIAR_REMINDER_TITLE_MAX);
  for (const value of ["", "   ", 5, null, undefined, "x".repeat(FAMILIAR_REMINDER_TITLE_MAX + 1)]) assert.equal(parseTitle(value), null);
});

test("a time comes back in one format, and nonsense is refused", () => {
  assert.equal(parseFireAt("2026-06-01T09:00:00+02:00"), "2026-06-01T07:00:00.000Z");
  for (const value of ["soon", "", 1_700_000_000, null, `2026-06-01${" ".repeat(64)}`]) assert.equal(parseFireAt(value), null);
});

test("clearing a note is different from sending a bad one", () => {
  assert.equal(parseBody(" note "), "note");
  assert.equal(parseBody("  "), null);
  assert.equal(parseBody(null), null);
  assert.equal(parseBody(undefined), undefined);
  assert.equal(parseBody("x".repeat(FAMILIAR_REMINDER_BODY_MAX + 1)), undefined);
});

test("a refusal carries its reason, and an unsafe id is refused before the list is read", async () => {
  const refusal = familiarReminderRefusal("title required", 400);
  assert.equal(refusal.status, 400);
  assert.deepEqual(await refusal.json(), { ok: false, error: "title required" });
  assert.equal((await requireFamiliar("../nova"))?.status, 403);
});
