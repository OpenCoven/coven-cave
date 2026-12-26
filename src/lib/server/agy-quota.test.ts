// The cached `agy usage --json` reader (#6854).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { clearAgyQuotaCache, readAgyQuota, type AgyQuotaDependencies } from "./agy-quota.ts";

const fixtures = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "fixtures", "agy");
const usage = readFileSync(path.join(fixtures, "1.5.27-usage.json"), "utf8");
const signedOut = readFileSync(path.join(fixtures, "1.5.27-usage-signed-out.stderr.txt"), "utf8");

let clock = 5_000_000;
let calls: string[][] = [];
let answer: { code: number | null; stdout: string } = { code: 0, stdout: usage };

function deps(extra: Partial<AgyQuotaDependencies> = {}): AgyQuotaDependencies {
  return {
    scopedEnv: () => ({ ...process.env, PATH: "/fixture" }),
    launch: () => ({ command: "/fixture/agy", fixedArgs: [] }),
    now: () => clock,
    run: async (command, args) => {
      calls.push([command, ...args]);
      return answer;
    },
    ...extra,
  };
}

function reset() {
  clearAgyQuotaCache();
  calls = [];
  answer = { code: 0, stdout: usage };
}

test("a good read runs `agy usage --json` once a minute at most", async () => {
  reset();
  const first = await readAgyQuota("lyra", deps());
  assert.equal(first?.length, 2);
  assert.deepEqual(calls, [["/fixture/agy", "usage", "--json"]], "never a turn");
  clock += 30_000;
  assert.equal((await readAgyQuota("lyra", deps()))?.length, 2);
  assert.equal(calls.length, 1);
  // Callers get copies.
  first![0]!.buckets[0]!.remainingFraction = 0;
  assert.equal((await readAgyQuota("lyra", deps()))?.[0]?.buckets[0]?.remainingFraction, 1);
  clock += 31_000;
  await readAgyQuota("lyra", deps());
  assert.equal(calls.length, 2);
  // Another familiar's environment reads its own.
  await readAgyQuota("nova", deps());
  assert.equal(calls.length, 3);
});

test("a signed-out, failed or garbled read is null and not cached", async () => {
  reset();
  for (const failure of [
    { code: 1, stdout: "" },
    { code: null, stdout: "" },
    { code: 0, stdout: signedOut },
    { code: 0, stdout: JSON.stringify({ command: { name: "usage", data: { groups: [] } } }) },
  ]) {
    answer = failure;
    assert.equal(await readAgyQuota("lyra", deps()), null, JSON.stringify(failure));
  }
  answer = { code: 0, stdout: usage };
  assert.equal((await readAgyQuota("lyra", deps()))?.length, 2, "the next good read is not blocked");
  assert.equal(calls.length, 5);
});

test("concurrent reads share one run", async () => {
  reset();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const slow = deps({
    run: async (command, args) => {
      calls.push([command, ...args]);
      await gate;
      return answer;
    },
  });
  const pending = [readAgyQuota("lyra", slow), readAgyQuota("lyra", slow)];
  release();
  const [a, b] = await Promise.all(pending);
  assert.equal(calls.length, 1);
  assert.notEqual(a, b, "each caller gets its own copy");
});
