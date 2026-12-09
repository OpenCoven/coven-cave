import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

test("a source-free operator verification persists as claimed and can later acquire a source", async t => {
  const root = await mkdtemp(path.join(tmpdir(), "chart-room-evidence-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  process.env.COVEN_HOME = path.join(root, "coven");
  process.env.COVEN_CAVE_HOME = path.join(root, "cave");
  process.env.COVEN_SOCKET = path.join(root, "offline.sock");
  const board = await import("./cave-board.ts");
  assert.ok(board.BOARD_PATH.startsWith(root + path.sep));
  const task = await board.createCard({ title: "Synthetic source review" });
  const input = { id: "claim", revision: "one", expectedRevision: null, projectId: null,
    state: "verified", subject: "Receipt", source: "", observer: "Navigator" };
  const first = await board.observeTaskClaim(task.id, input);
  assert.ok(first.status === 200);
  assert.equal(first.claim?.state, "claimed");
  assert.equal(first.claim?.operatorVerifiedWithoutSource, true);
  assert.deepEqual(await board.observeTaskClaim(task.id, input), first);
  const verified = await board.observeTaskClaim(task.id, { ...input, expectedRevision: "one", revision: "two", source: "Register 7" });
  assert.ok(verified.status === 200);
  assert.equal(verified.claim?.state, "verified");
  assert.equal(verified.claim?.operatorVerifiedWithoutSource, undefined);
});
