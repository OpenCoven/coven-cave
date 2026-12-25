import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

test("a corrected handoff can be retried without overwriting the original recipient", async t => {
  const root = await mkdtemp(path.join(tmpdir(), "chart-room-handoff-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  process.env.COVEN_HOME = path.join(root, "coven");
  process.env.COVEN_CAVE_HOME = path.join(root, "cave");
  process.env.COVEN_SOCKET = path.join(root, "offline.sock");
  const board = await import("./cave-board.ts");
  assert.ok(board.BOARD_PATH.startsWith(root + path.sep));
  const task = await board.createCard({ title: "Review synthetic brief" });
  const before = await board.loadProjectReplay(null);
  assert.ok(before);
  const draft = { id: "review-brief", projectId: null, sender: "Planner", recipient: "Planner", instruction: "Check dates" };
  assert.equal((await board.prepareTaskHandoff(task.id, draft)).status, 400);
  const corrected = { ...draft, recipient: "Reviewer" };
  for (const claim of [{ marker: "sender-supplied" }, { state: "sent", receipt: "sender-supplied" }, { acceptedAt: new Date().toISOString() }]) {
    assert.equal((await board.prepareTaskHandoff(task.id, { ...corrected, ...claim })).status, 400);
  }
  assert.deepEqual(await board.loadProjectReplay(null), before);
  const [first, retry] = await Promise.all([
    board.prepareTaskHandoff(task.id, corrected),
    board.prepareTaskHandoff(task.id, corrected),
  ]);
  assert.equal(first.status, 200);
  assert.match(first.handoff?.marker ?? "", /^CHART-ROOM-[a-f0-9-]{36}$/);
  assert.deepEqual(retry, first);
  assert.equal((await board.prepareTaskHandoff(task.id, { ...corrected, recipient: "Another reviewer" })).status, 409);
  // A stale full-card object can reach a typed patch through structural typing.
  const staleCard = { ...task, title: "A stale edit", handoff: undefined };
  await assert.rejects(board.updateCard(task.id, staleCard), /dedicated handoff or claim operation/);
  const stored = (await board.loadBoard()).cards.find(card => card.id === task.id);
  assert.equal(stored?.title, task.title);
  assert.deepEqual(stored?.handoff, first.handoff);
  assert.equal(stored?.handoff?.state, "prepared");
  const history = await board.loadProjectReplay(null);
  assert.ok(history);
  assert.equal(history.epoch, before.epoch);
  assert.deepEqual(history.changes.slice(0, -1), before.changes);
  assert.deepEqual(history.changes.at(-1)?.steps.map(step => step.handoff), [first.handoff]);
  assert.equal(await board.loadProjectReplay("another-project"), null);

  // A pre-instruction journal still verifies its captured fields. New facts
  // must not appear retroactively, and an unrelated live edit still fails.
  const legacy = JSON.parse(await readFile(board.BOARD_PATH, "utf8"));
  const replay = legacy.chartReplay ?? JSON.parse(await readFile(board.BOARD_REPLAY_PATH, "utf8"));
  const recorded = replay.projects[0].changes.at(-1).steps[0];
  delete recorded.projectionVersion;
  delete recorded.nextInstruction;
  legacy.chartReplay = replay;
  await writeFile(board.BOARD_PATH, JSON.stringify(legacy));
  const retained = await board.loadProjectReplay(null);
  assert.equal(Object.hasOwn(retained!.changes.at(-1)!.steps[0], "nextInstruction"), false);
  legacy.cards.find((item: { id: string }) => item.id === task.id).title = "Unrecorded rename";
  await writeFile(board.BOARD_PATH, JSON.stringify(legacy));
  await assert.rejects(board.loadProjectReplay(null), /no longer matches/);
});
