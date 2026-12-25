// Every /api/github write that changes a row in the Queue's issue or pull
// request list drops that list from the shared cache, so the reload after the
// write shows it. Drives the real handlers with a stubbed GitHub.
import assert from "node:assert/strict";
import test from "node:test";

import { clearQueueLists, readQueueList, type QueueList } from "../../../lib/server/github-queue-cache.ts";
import { isolateCaveHome } from "../../../lib/testing/scratch-cave-home.ts";

const home = isolateCaveHome("github-queue-lists");
process.env.GITHUB_PAT = "test-only-never-dispatched";
const realFetch = globalThis.fetch;

const merge = await import("./merge/route.ts");
const issue = await import("./issue/route.ts");
const comment = await import("./comment/route.ts");
const review = await import("./review/route.ts");
const reply = await import("./reply/route.ts");
const rerun = await import("./rerun/route.ts");
const resolveThread = await import("./resolve-thread/route.ts");

test.after(() => {
  globalThis.fetch = realFetch;
  home.cleanup();
});

const request = (body: Record<string, unknown>, method = "POST") =>
  new Request("http://localhost/api/github", {
    method,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

/** True when the list was cached. Reading it also stores it. */
async function cached(list: QueueList, repository: string): Promise<boolean> {
  let hit = true;
  await readQueueList(list, `/checkouts/${repository}`, async () => { hit = false; return { ok: true }; }, {
    repositoryOf: () => repository,
  });
  return hit;
}

const LISTS: QueueList[] = ["issues", "pull-requests"];

async function seed() {
  clearQueueLists();
  for (const list of LISTS) {
    for (const repository of ["o/r", "o/other"]) {
      await cached(list, repository);
      assert.equal(await cached(list, repository), true);
    }
  }
}

// One body that each route reads as a confirmed write.
const CONFIRMED = {
  id: 1,
  number: 7,
  title: "t",
  state: "open",
  merged: true,
  data: { resolveReviewThread: { thread: { id: "T1", isResolved: true } } },
};

const target = { repo: "o/r", number: 7 };
const WRITES: Array<{ name: string; send: () => Promise<Response>; clears: QueueList[]; everyRepository?: boolean }> = [
  { name: "merge", send: () => merge.POST(request(target)), clears: LISTS },
  { name: "create issue", send: () => issue.POST(request({ repo: "o/r", title: "t" })), clears: ["issues"] },
  { name: "edit issue", send: () => issue.PATCH(request({ ...target, state: "closed" }, "PATCH")), clears: LISTS },
  { name: "comment", send: () => comment.POST(request({ ...target, body: "note" })), clears: LISTS },
  { name: "review", send: () => review.POST(request({ ...target, event: "APPROVE" })), clears: ["pull-requests"] },
  { name: "reply", send: () => reply.POST(request({ ...target, commentId: 3, body: "note" })), clears: ["pull-requests"] },
  { name: "re-run checks", send: () => rerun.POST(request({ repo: "o/r", runId: 9 })), clears: ["pull-requests"] },
  {
    name: "resolve thread",
    send: () => resolveThread.POST(request({ threadId: "T1" })),
    clears: ["pull-requests"],
    everyRepository: true, // The request names a thread and no repository.
  },
];

for (const write of WRITES) {
  test(`${write.name} clears ${write.clears.join(" and ")}`, async () => {
    globalThis.fetch = async () => Response.json(CONFIRMED);
    await seed();
    const response = await write.send();
    assert.equal(response.status, 200, await response.clone().text());
    for (const list of LISTS) {
      const cleared = write.clears.includes(list);
      assert.equal(await cached(list, "o/r"), !cleared, `${list} of the written repository`);
      assert.equal(await cached(list, "o/other"), !(cleared && write.everyRepository), `${list} of another repository`);
    }
  });
}

test("a write GitHub never confirmed clears the lists, and a refused request does not", async () => {
  globalThis.fetch = async () => Response.json({ message: "boom" }, { status: 500 });
  await seed();
  assert.equal((await comment.POST(request({ ...target, body: "note" }))).status, 502);
  assert.equal(await cached("issues", "o/r"), false, "the comment may have landed");

  await seed();
  assert.equal((await comment.POST(request({ ...target, body: " " }))).status, 400);
  assert.equal(await cached("issues", "o/r"), true, "nothing was sent");
});
