// The cached AGY model inventory (#6851): live, fresh cache, last-good
// fallback on disk, and no fallback that outlives a different launcher.
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { clearAgyModelCache, listAgyModelInventory, type AgyModelDependencies } from "./agy-models.ts";
import { listRuntimeModelInventory } from "./runtime-model-options.ts";

const fixtures = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "fixtures", "agy");
const stdout = readFileSync(path.join(fixtures, "1.5.27-models.stdout.txt"), "utf8");
const dir = await mkdtemp(path.join(tmpdir(), "cave-agy-models-"));
const cacheFile = path.join(dir, "agy-models-v1.json");

let clock = 1_000_000;
let calls: string[][] = [];
let answer: { code: number | null; stdout: string } = { code: 0, stdout };

function deps(extra: Partial<AgyModelDependencies> = {}): AgyModelDependencies {
  return {
    scopedEnv: () => ({ ...process.env, PATH: "/fixture" }),
    launch: () => ({ command: "/fixture/agy", fixedArgs: [] }),
    cacheFile: () => cacheFile,
    now: () => clock,
    run: async (command, args) => {
      calls.push([command, ...args]);
      return answer;
    },
    ...extra,
  };
}

function reset() {
  clearAgyModelCache();
  calls = [];
  answer = { code: 0, stdout };
}

test.after(() => rm(dir, { recursive: true, force: true }));

test("a live list is read once, then served from the fresh cache", async () => {
  reset();
  const first = await listAgyModelInventory("lyra", deps());
  assert.equal(first.provenance, "live");
  assert.equal(first.models.length, 8);
  assert.deepEqual(first.models[0], { id: "gemini-4-neon", label: "Gemini 4 Neon", efforts: ["low", "medium", "high", "xhigh"] });
  assert.deepEqual(calls, [["/fixture/agy", "models"]], "it runs `agy models`, never a turn");

  clock += 60_000;
  const second = await listAgyModelInventory("lyra", deps());
  assert.equal(second.provenance, "cached");
  assert.equal(calls.length, 1);

  // A caller cannot change the cache through the copy it receives.
  second.models[0]!.efforts!.push("max");
  assert.deepEqual((await listAgyModelInventory("lyra", deps())).models[0]?.efforts, ["low", "medium", "high", "xhigh"]);

  clock += 10 * 60_000;
  assert.equal((await listAgyModelInventory("lyra", deps())).provenance, "live", "a stale cache refreshes");
  assert.equal(calls.length, 2);
  assert.equal((await listAgyModelInventory("lyra", deps({ forceRefresh: true }))).provenance, "live");
  assert.equal(calls.length, 3);
});

test("a failed refresh keeps the last good list, including after a restart", async () => {
  reset();
  await listAgyModelInventory("lyra", deps());
  const saved = JSON.parse(await readFile(cacheFile, "utf8"));
  assert.equal(saved.version, 1);
  assert.doesNotMatch(JSON.stringify(saved), /lyra|fixture/, "the key names no familiar or path");

  for (const failure of [
    { code: 1, stdout: "" },
    { code: null, stdout: "" },
    { code: 0, stdout: "Error: Please sign in\n" },
  ]) {
    clearAgyModelCache(); // a restart: only the file remains
    answer = failure;
    const inventory = await listAgyModelInventory("lyra", deps({ forceRefresh: true }));
    assert.equal(inventory.provenance, "cached", JSON.stringify(failure));
    assert.equal(inventory.models.length, 8);
  }
  // Another familiar's environment has no fallback of its own.
  assert.deepEqual(await listAgyModelInventory("nova", deps({ forceRefresh: true })), { models: [], provenance: "unavailable" });
});

test("a turn takes the last good list without waiting for a refresh", async () => {
  reset();
  await listAgyModelInventory("lyra", deps());
  clock += 60 * 60_000; // long past fresh
  clearAgyModelCache(); // and after a restart
  const turn = await listAgyModelInventory("lyra", deps({ staleOk: true }));
  assert.equal(turn.provenance, "cached");
  assert.equal(turn.models.length, 8);
  assert.equal(calls.length, 1, "no `agy models` run before the turn");
  await rm(cacheFile, { force: true });
  clearAgyModelCache();
  assert.equal((await listAgyModelInventory("lyra", deps({ staleOk: true }))).provenance, "live", "with no list it reads one");
  assert.equal(calls.length, 2);
});

test("a corrupt cache file is ignored and replaced on the next good read", async () => {
  reset();
  await writeFile(cacheFile, "{not json");
  answer = { code: 1, stdout: "" };
  assert.equal((await listAgyModelInventory("lyra", deps())).provenance, "unavailable");
  answer = { code: 0, stdout };
  assert.equal((await listAgyModelInventory("lyra", deps())).provenance, "live");
  assert.equal(JSON.parse(await readFile(cacheFile, "utf8")).version, 1);
});

test("a poisoned cache entry is cleaned before use", async () => {
  reset();
  await writeFile(cacheFile, JSON.stringify({ version: 1, entries: {} }));
  await listAgyModelInventory("lyra", deps());
  const saved = JSON.parse(await readFile(cacheFile, "utf8"));
  const key = Object.keys(saved.entries)[0]!;
  saved.entries[key].models = [
    { id: "../../x", label: "bad" },
    { id: "gemini-4-neon", label: "Neon", efforts: ["max", "rm -rf"] },
    "string",
  ];
  await writeFile(cacheFile, JSON.stringify(saved));
  clearAgyModelCache();
  answer = { code: 1, stdout: "" };
  const inventory = await listAgyModelInventory("lyra", deps({ forceRefresh: true }));
  assert.deepEqual(inventory.models, [{ id: "gemini-4-neon", label: "Neon", efforts: ["max"] }]);
});

test("concurrent reads share one `agy models` run", async () => {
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
  const pending = [listAgyModelInventory("lyra", slow), listAgyModelInventory("lyra", slow)];
  release();
  const results = await Promise.all(pending);
  assert.equal(calls.length, 1);
  assert.deepEqual(results.map((result) => result.models.length), [8, 8]);
});

test("the runtime inventory keeps every AGY family and its efforts", async () => {
  reset();
  const inventory = await listRuntimeModelInventory("agy", "lyra", {
    listAgyInventory: (familiarId) => listAgyModelInventory(familiarId, deps()),
  });
  assert.equal(inventory.provenance, "live");
  assert.equal(inventory.models.length, 8, "families are not collapsed to the newest release");
  assert.deepEqual(inventory.models.find((model) => model.id === "claude-opus-5-5")?.efforts, ["low", "medium", "high"]);
  assert.equal(inventory.scope.credentialScope, "familiar");

  const unavailable = await listRuntimeModelInventory("agy", "lyra", {
    listAgyInventory: async () => ({ models: [], provenance: "unavailable" }),
  });
  assert.deepEqual(unavailable.models, []);
  assert.equal(unavailable.discoveryIssue, "discovery-failed");

  const remote = await listRuntimeModelInventory("agy", "lyra", {
    allowCliInventory: false,
    listAgyInventory: async () => assert.fail("an SSH binding never runs the local agy"),
  });
  assert.equal(remote.discoveryIssue, "remote-runtime");
});
