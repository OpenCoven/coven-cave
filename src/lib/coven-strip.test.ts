import assert from "node:assert/strict";
import { covenAge, covenStripModel } from "./coven-strip.ts";
import { needsYouItems } from "./needs-you-inbox.ts";
import type { SessionRow } from "./types.ts";

const NO_ATTENTION = { state: "none", since: null, reason: null } as never;

function session(overrides: Partial<SessionRow> & { id: string }): SessionRow {
  return {
    project_root: "/Users/me/code/coven-cave",
    harness: "claude",
    title: `Session ${overrides.id}`,
    status: "completed",
    exit_code: 0,
    archived_at: null,
    created_at: "2026-09-01T00:00:00.000Z",
    updated_at: "2026-09-10T00:00:00.000Z",
    attention: NO_ATTENTION,
    ...overrides,
  } as SessionRow;
}

const waitingOn = (id: string, familiarId: string) =>
  session({
    id,
    familiarId,
    attention: { state: "awaiting-human", since: "2026-09-10T00:00:00.000Z", reason: "input" } as never,
  });
const runningFor = (id: string, familiarId: string) => session({ id, familiarId, status: "running" });

const coven = ["lucian", "cody", "nova", "sage", "astra", "echo", "salem"].map((id) => ({ id }));

// ── Buckets: needs you beats working; everyone else is idle ─────────────────
{
  const sessions = [
    waitingOn("a", "lucian"),
    runningFor("b", "lucian"), // also running, still counts once, as needs-you
    runningFor("c", "nova"),
    session({ id: "d", familiarId: "sage" }), // completed, nothing asked
  ];
  const model = covenStripModel(coven, sessions, needsYouItems(sessions));
  assert.equal(model.needsYou, 1);
  assert.equal(model.working, 1);
  assert.equal(model.idle, 5);
  assert.deepEqual(model.seals.map((s) => [s.familiar.id, s.state]), [
    ["lucian", "needs-you"],
    ["nova", "working"],
  ]);
  assert.equal(model.overflow, 0);
}

// ── Needs-you comes from the SAME items the Chat chip counts ────────────────
// A dismissed (seen) ask is not in the list handed over, so the strip must not
// count it either; otherwise "2 need you" sits beside a Chat chip of 1.
{
  const sessions = [waitingOn("a", "lucian"), waitingOn("b", "cody")];
  const unseen = needsYouItems(sessions).filter((item) => item.sessionId !== "b");
  const model = covenStripModel(coven, sessions, unseen);
  assert.equal(model.needsYou, 1);
  assert.deepEqual(model.seals.map((s) => s.familiar.id), ["lucian"]);
}

// ── Seals cap at five, needs-you first, roster order inside a bucket ────────
{
  const sessions = [
    runningFor("1", "lucian"),
    runningFor("2", "cody"),
    runningFor("3", "nova"),
    runningFor("4", "sage"),
    waitingOn("5", "salem"),
    waitingOn("6", "echo"),
  ];
  const model = covenStripModel(coven, sessions, needsYouItems(sessions));
  assert.deepEqual(model.seals.map((s) => s.familiar.id), ["echo", "salem", "lucian", "cody", "nova"]);
  assert.equal(model.overflow, 1, "sage is working but did not fit");
  assert.equal(model.idle, 1, "astra");
}

// ── Archived and unowned sessions never mark anyone ─────────────────────────
{
  const sessions = [
    session({ id: "x", familiarId: "nova", status: "running", archived_at: "2026-09-11T00:00:00.000Z" }),
    session({ id: "y", status: "running" }),
  ];
  const model = covenStripModel(coven, sessions, needsYouItems(sessions));
  assert.equal(model.working, 0);
  assert.equal(model.idle, coven.length);
  assert.deepEqual(model.seals, []);
}

// ── Age ─────────────────────────────────────────────────────────────────────
{
  const now = Date.parse("2026-09-10T12:00:00.000Z");
  assert.equal(covenAge(null, now), null);
  assert.equal(covenAge("not a date", now), null);
  assert.equal(covenAge("2026-09-10T11:59:40.000Z", now), "now");
  assert.equal(covenAge("2026-09-10T11:48:00.000Z", now), "12m");
  assert.equal(covenAge("2026-09-10T09:00:00.000Z", now), "3h");
  assert.equal(covenAge("2026-09-08T12:00:00.000Z", now), "2d");
}

console.log("coven-strip.test.ts OK");
