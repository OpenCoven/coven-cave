import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import {
  WarmWorkerGovernor,
  computeGlobalWarmWorkerBudget,
  parsePsTreeRssBytes,
} from "./warm-worker-governor.ts";
import { HarnessWorkerPool, buildWarmWorkerPolicyKey } from "./harness-worker-pool.ts";
import { CodexAppServerPool, buildCodexAppServerPolicyKey } from "./codex-app-server-pool.ts";

const MIB = 1024 * 1024;
const GIB = 1024 * MIB;

test("computeGlobalWarmWorkerBudget scales slots, RSS cap, and idle TTL by host RAM and honors bounded env overrides", () => {
  const b8 = computeGlobalWarmWorkerBudget(8 * GIB, {});
  assert.equal(b8.maxTotalWorkers, 2);
  assert.equal(b8.maxTotalRssBytes, 512 * MIB);
  assert.equal(b8.idleTtlMs, 120_000);
  assert.equal(b8.pressureIdleTtlMs, 45_000);

  const b16 = computeGlobalWarmWorkerBudget(16 * GIB, {});
  assert.equal(b16.maxTotalWorkers, 3);
  assert.equal(b16.maxTotalRssBytes, 768 * MIB);
  assert.equal(b16.idleTtlMs, 180_000);

  const b32 = computeGlobalWarmWorkerBudget(32 * GIB, {});
  assert.equal(b32.maxTotalWorkers, 4);
  assert.equal(b32.maxTotalRssBytes, 1_280 * MIB);

  const b128 = computeGlobalWarmWorkerBudget(128 * GIB, {});
  assert.equal(b128.maxTotalWorkers, 6);
  assert.equal(b128.maxTotalRssBytes, 2_048 * MIB);
  assert.equal(b128.idleTtlMs, 300_000);

  const overridden = computeGlobalWarmWorkerBudget(16 * GIB, {
    COVEN_CAVE_MAX_WARM_WORKERS: "5",
    COVEN_CAVE_MAX_WARM_WORKER_RSS_MB: "1024",
    COVEN_CAVE_WARM_WORKER_IDLE_MS: "20000",
  });
  assert.equal(overridden.maxTotalWorkers, 5);
  assert.equal(overridden.maxTotalRssBytes, 1024 * MIB);
  assert.equal(overridden.idleTtlMs, 20_000);
  assert.equal(overridden.pressureIdleTtlMs, 20_000);

  const clamped = computeGlobalWarmWorkerBudget(16 * GIB, {
    COVEN_CAVE_MAX_WARM_WORKERS: "999",
    COVEN_CAVE_MAX_WARM_WORKER_RSS_MB: "10",
    COVEN_CAVE_WARM_WORKER_IDLE_MS: "100",
  });
  assert.equal(clamped.maxTotalWorkers, 16);
  assert.equal(clamped.maxTotalRssBytes, 128 * MIB);
  assert.equal(clamped.idleTtlMs, 5_000);
});

test("parsePsTreeRssBytes aggregates worker wrapper and all descendant child CLI processes", () => {
  const sample = [
    "  100     1  40000",
    "  101   100 180000",
    "  102   101  25000",
    "  200     1  90000",
    "  300     1 500000",
  ].join("\n");
  const rss = parsePsTreeRssBytes(sample, [100, 200, 999]);
  assert.equal(rss.get(100), (40_000 + 180_000 + 25_000) * 1024);
  assert.equal(rss.get(200), 90_000 * 1024);
  assert.equal(rss.has(999), false);
});

test("WarmWorkerGovernor enforces cross-pool LRU slot cap, RSS ceiling eviction, and adaptive idle TTL across Claude + Codex pools", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "cave-governor-test-"));
  const idleScript = path.join(dir, "idle-worker.cjs");
  await writeFile(
    idleScript,
    `process.stdin.resume(); process.stdin.on("end", () => process.exit(0));`,
    "utf8",
  );

  let clock = 1_000;
  let freeRamBytes = 8 * GIB;
  const mockRssByPid = new Map<number, number>();
  const governor = new WarmWorkerGovernor({
    maxTotalWorkers: 3,
    maxTotalRssBytes: 512 * MIB,
    idleTtlMs: 180_000,
    pressureIdleTtlMs: 30_000,
    rssProbeIntervalMs: 0,
    now: () => clock,
    totalMemBytes: () => 16 * GIB,
    freeMemBytes: () => freeRamBytes,
    measureRss: async (pids) => {
      const out = new Map<number, number>();
      for (const pid of pids) {
        out.set(pid, mockRssByPid.get(pid) ?? 100 * MIB);
      }
      return out;
    },
  });

  const claudePool = new HarnessWorkerPool({
    maxWorkers: 4,
    now: () => clock,
    governor,
  });
  const codexPool = new CodexAppServerPool({
    maxWorkers: 4,
    now: () => clock,
    governor,
  });

  const claudePolicy = (id: string) =>
    buildWarmWorkerPolicyKey({
      harness: "claude",
      familiarId: "aria",
      cwd: dir,
      command: process.execPath,
      fixedArgs: [idleScript, id],
      model: null,
      speed: null,
      permission: null,
      runtimeAccessFingerprint: "fp",
      addDirs: [],
      writeScopeDigest: null,
      env: {},
    });

  const codexPolicy = (id: string) =>
    buildCodexAppServerPolicyKey({
      harness: "codex",
      familiarId: "cody",
      cwd: dir,
      command: process.execPath,
      fixedArgs: [idleScript, id],
      configArgs: [],
      permissionMode: "full",
      grantDirs: [],
      runtimeAccessFingerprint: "fp",
      env: {},
    });

  try {
    // 1. Spawn and park 2 Claude + 1 Codex worker (= 3 total, right at global cap).
    clock = 1_000;
    const c1 = claudePool.spawnWorker({
      command: process.execPath,
      args: [idleScript, "c1"],
      cwd: dir,
      env: process.env,
      policyKey: claudePolicy("c1"),
    });
    assert.equal(claudePool.park(c1, ["claude-1"]), true);

    clock = 2_000;
    const x1 = codexPool.spawnWorker({
      command: process.execPath,
      fixedArgs: [idleScript, "x1"],
      configArgs: [],
      cwd: dir,
      env: process.env,
      policyKey: codexPolicy("x1"),
    });
    assert.equal(codexPool.park(x1, ["codex-1"]), true);

    clock = 3_000;
    const c2 = claudePool.spawnWorker({
      command: process.execPath,
      args: [idleScript, "c2"],
      cwd: dir,
      env: process.env,
      policyKey: claudePolicy("c2"),
    });
    assert.equal(claudePool.park(c2, ["claude-2"]), true);

    assert.equal(governor.stats().totalWorkers, 3);
    // At global slot saturation, adaptive idle TTL drops to pressureIdleTtlMs.
    assert.equal(governor.effectiveIdleTtlMs(), 30_000);

    // 2. Spawning a 4th worker in Codex pool evicts the globally oldest idle
    //    worker across pools (`c1` in Claude pool, lastUsedAt=1000).
    clock = 4_000;
    const x2 = codexPool.spawnWorker({
      command: process.execPath,
      fixedArgs: [idleScript, "x2"],
      configArgs: [],
      cwd: dir,
      env: process.env,
      policyKey: codexPolicy("x2"),
    });
    assert.equal(codexPool.park(x2, ["codex-2"]), true);

    assert.equal(governor.stats().totalWorkers, 3);
    assert.equal(governor.stats().globalSlotEvictions, 1);
    assert.equal(claudePool.checkout(["claude-1"], claudePolicy("c1")), null, "oldest Claude worker evicted across pools");
    assert.equal(codexPool.stats().total, 2);
    assert.equal(claudePool.stats().total, 1);

    // 3. RSS-ceiling eviction: simulate heavy real-CLI RSS (300 MiB each = 900 MiB > 512 MiB cap).
    //    Governor evicts oldest idle workers (`x1` @ 2000, `c2` @ 3000) while preserving
    //    the newest worker `x2` (@ 4000, 300 MiB <= 512 MiB).
    for (const w of [x1, c2, x2]) {
      if (w.pid) mockRssByPid.set(w.pid, 300 * MIB);
    }
    const rssEvicted = await governor.reclaimOverBudgetMemory(x2.id, true);
    assert.equal(rssEvicted, 2);
    assert.equal(governor.stats().totalWorkers, 1);
    assert.equal(governor.stats().memoryPressureEvictions, 2);
    assert.equal(governor.stats().lastMeasuredRssBytes, 300 * MIB);
    assert.notEqual(codexPool.checkout(["codex-2"], codexPolicy("x2")), null, "newest worker kept warm under RSS cap");

    // 4. Low host free RAM (<10%) also triggers pressureIdleTtlMs even with 1 worker.
    freeRamBytes = 1 * GIB; // 1/16 = 6.25% < 10%
    assert.equal(governor.effectiveIdleTtlMs(), 30_000);
    freeRamBytes = 8 * GIB;
    assert.equal(governor.effectiveIdleTtlMs(), 180_000);
  } finally {
    await Promise.all([claudePool.drainAll(), codexPool.drainAll()]);
    await rm(dir, { recursive: true, force: true });
  }
});
