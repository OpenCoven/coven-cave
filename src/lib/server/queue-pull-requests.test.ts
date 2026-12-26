import assert from "node:assert/strict";
import { test } from "node:test";

import type { GhResult } from "./github-issue-queue.ts";

const { clearQueueLists } = await import("./github-queue-cache.ts");
const { readSharedPullRequests } = await import("./queue-pull-requests.ts");

const OPEN = [{
  number: 7,
  title: "Add the cache",
  url: "https://github.com/OpenCoven/example/pull/7",
  isDraft: false,
  headRefName: "fix/issue-12-cache",
  mergeStateStatus: "CLEAN",
  reviewDecision: "",
  statusCheckRollup: [],
  updatedAt: "2026-12-16T00:00:00Z",
  body: "Fixes #12",
  labels: [],
}];
const MERGED = [{
  number: 6,
  title: "Earlier",
  url: "https://github.com/OpenCoven/example/pull/6",
  headRefName: "fix/earlier",
  body: "Closes #11",
  labels: [],
  mergedAt: "2026-12-15T00:00:00Z",
}];

const answer = (value: unknown): GhResult => ({
  ok: true,
  stdout: typeof value === "string" ? value : JSON.stringify(value),
  stderr: "",
});

function fakeGh(open: () => GhResult = () => answer(OPEN), merged: () => GhResult = () => answer(MERGED)) {
  const states: string[] = [];
  const run = async (_root: string, args: string[]): Promise<GhResult> => {
    const state = args[args.indexOf("--state") + 1];
    states.push(state);
    return state === "open" ? open() : merged();
  };
  return { run, states };
}

let rootSeq = 0;
const root = () => `/pulls/repo-${++rootSeq}`;

test("parallel reads share one pair of gh calls and keep the bridge's shape", async () => {
  const gh = fakeGh();
  const r = root();
  const [first, second] = await Promise.all([
    readSharedPullRequests(r, { run: gh.run }),
    readSharedPullRequests(r, { run: gh.run }),
  ]);
  await readSharedPullRequests(r, { run: gh.run });
  assert.deepEqual([...gh.states].sort(), ["merged", "open"]);
  assert.ok(first.value.ok && second.value.ok);
  assert.deepEqual(first.value.open.map((pr) => pr.number), [7]);
  assert.deepEqual(first.value.merged, [{
    number: 6,
    title: "Earlier",
    url: "https://github.com/OpenCoven/example/pull/6",
    issueIds: ["#11"],
    mergedAt: "2026-12-15T00:00:00Z",
    headRefName: "fix/earlier",
  }]);
});

test("either half failing fails the read, and the failure is not cached", async () => {
  const limited: GhResult = { ok: false, status: 502, error: "API rate limit exceeded", stdout: "", stderr: "" };
  for (const gh of [fakeGh(() => limited), fakeGh(undefined, () => limited), fakeGh(() => answer("{}")), fakeGh(() => answer("not json"))]) {
    const r = root();
    const failed = await readSharedPullRequests(r, { run: gh.run });
    assert.equal(failed.value.ok, false);
    assert.equal(!failed.value.ok && failed.value.status, 502);
    assert.equal((await readSharedPullRequests(r, { run: fakeGh().run })).value.ok, true, "the next read asks again");
  }
});

test("a write to the repository clears its list, and a write elsewhere does not", async () => {
  const gh = fakeGh();
  const r = root();
  await readSharedPullRequests(r, { run: gh.run });
  clearQueueLists({ repository: "OpenCoven/other" });
  await readSharedPullRequests(r, { run: gh.run });
  assert.equal(gh.states.length, 2);
  clearQueueLists({ repository: "opencoven/EXAMPLE" });
  await readSharedPullRequests(r, { run: gh.run });
  assert.equal(gh.states.length, 4);
});
