import assert from "node:assert/strict";
import { test } from "node:test";

import {
  QUEUE_CACHE_TTL_MS,
  QUEUE_REFRESH_MAX_AGE_MS,
  clearQueueLists,
  readQueueList,
} from "./github-queue-cache.ts";

type Answer = { ok: boolean; name: string };

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

/** One repository root with a hand-moved clock and a count of real reads. */
let rootSeq = 0;
function source(repository: string | null = "o/r") {
  const root = `/cache/root-${++rootSeq}`;
  const state = { nowMs: 1_000_000, loads: 0 };
  const read = (
    load: () => Promise<Answer> = async () => ({ ok: true, name: `read ${state.loads}` }),
    maxAgeMs?: number,
  ) =>
    readQueueList<Answer>("issues", root, () => { state.loads += 1; return load(); }, {
      repositoryOf: () => repository,
      maxAgeMs,
      now: () => state.nowMs,
    });
  return { root, state, read };
}

test("parallel reads of one root share one request", async () => {
  const { state, read } = source();
  const gate = deferred<Answer>();
  const reads = [read(() => gate.promise), read(() => gate.promise), read(() => gate.promise)];
  gate.resolve({ ok: true, name: "shared" });
  const answers = await Promise.all(reads);
  assert.equal(state.loads, 1);
  assert.deepEqual(answers.map((answer) => answer.value.name), ["shared", "shared", "shared"]);
});

test("a list is reused for 60 seconds from when its read started, then read again", async () => {
  const { state, read } = source();
  const startedAt = state.nowMs;
  const gate = deferred<Answer>();
  const first = read(() => gate.promise);
  state.nowMs += 4_000; // GitHub took four seconds to answer.
  gate.resolve({ ok: true, name: "first" });
  assert.equal((await first).readAtMs, startedAt, "the age counts from the start of the read");

  state.nowMs = startedAt + QUEUE_CACHE_TTL_MS - 1;
  assert.equal((await read()).value.name, "first");
  assert.equal(state.loads, 1);

  state.nowMs = startedAt + QUEUE_CACHE_TTL_MS;
  await read();
  assert.equal(state.loads, 2);
});

test("a failed read is returned and never stored", async () => {
  const { state, read } = source();
  assert.equal((await read(async () => ({ ok: false, name: "rate limited" }))).value.ok, false);
  assert.equal((await read()).value.ok, true, "the next read asks again");
  assert.equal(state.loads, 2);

  const thrown = source();
  await assert.rejects(thrown.read(async () => { throw new Error("boom"); }), /boom/);
  assert.equal((await thrown.read()).value.ok, true, "a thrown read does not block the next one");
});

test("a write clears the stored list", async () => {
  const { root, state, read } = source();
  await read();
  clearQueueLists({ repoRoot: root, repository: "o/r" });
  await read();
  assert.equal(state.loads, 2);
});

test("a read in flight when a write lands cannot put the old list back", async () => {
  const { root, state, read } = source();
  const before = deferred<Answer>();
  const after = deferred<Answer>();
  const oldRead = read(() => before.promise);
  clearQueueLists({ repoRoot: root, repository: "o/r" });
  const newRead = read(() => after.promise);
  assert.notEqual(oldRead, newRead, "a read after the write does not join the one before it");

  after.resolve({ ok: true, name: "after the write" });
  await newRead;
  before.resolve({ ok: true, name: "before the write" });
  assert.equal((await oldRead).value.name, "before the write", "its own caller still gets an answer");
  assert.equal((await read()).value.name, "after the write");
  assert.equal(state.loads, 2);

  // The same when nothing has asked again before the old read lands.
  const late = source();
  const gate = deferred<Answer>();
  const pending = late.read(() => gate.promise);
  clearQueueLists({ repository: "o/r" });
  gate.resolve({ ok: true, name: "before the write" });
  await pending;
  await late.read();
  assert.equal(late.state.loads, 2, "the detached answer was not stored");
});

test("a write clears every root of its repository and leaves other repositories alone", async () => {
  const checkout = source("Owner/Repo");
  const worktree = source("owner/repo");
  const other = source("owner/other");
  const unknown = source(null);
  const all = [checkout, worktree, other, unknown];
  for (const each of all) await each.read();
  clearQueueLists({ repository: "owner/repo" });
  for (const each of all) await each.read();
  assert.deepEqual(all.map((each) => each.state.loads), [2, 2, 1, 2], "a list that names no repository is cleared too");

  clearQueueLists();
  await other.read();
  assert.equal(other.state.loads, 2, "a write that cannot name its repository clears them all");
});

test("clearing one kind of list keeps the other", async () => {
  const { state, read } = source();
  await read();
  clearQueueLists({}, ["pull-requests"]);
  await read();
  assert.equal(state.loads, 1);
});

test("a refresh reuses only a read from the last few seconds", async () => {
  const { state, read } = source();
  await read();
  state.nowMs += QUEUE_REFRESH_MAX_AGE_MS - 1;
  await read(undefined, QUEUE_REFRESH_MAX_AGE_MS);
  assert.equal(state.loads, 1);
  state.nowMs += 1;
  await read(undefined, QUEUE_REFRESH_MAX_AGE_MS);
  assert.equal(state.loads, 2);

  // A slow read that began long before the click may predate the change.
  const slow = source();
  const oldGate = deferred<Answer>();
  const oldRead = slow.read(() => oldGate.promise);
  slow.state.nowMs += QUEUE_REFRESH_MAX_AGE_MS;
  const refreshed = await slow.read(async () => ({ ok: true, name: "refreshed" }), QUEUE_REFRESH_MAX_AGE_MS);
  assert.equal(refreshed.value.name, "refreshed");
  oldGate.resolve({ ok: true, name: "older" });
  await oldRead;
  assert.equal((await slow.read()).value.name, "refreshed", "the older read does not replace it");
});
