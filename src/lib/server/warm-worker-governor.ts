import { execFile } from "node:child_process";
import os from "node:os";
import { promisify } from "node:util";

/**
 * Unified cross-pool memory & slot governor for persistent warm harness workers
 * (Slice 8A `HarnessWorkerPool` + Slice 8B `CodexAppServerPool`).
 *
 * Packaged 2-hour desktop soak testing showed that governing each pool with an
 * independent 4-worker cap allowed up to 8 concurrent parked workers across
 * pools (~388 MiB for lightweight shims; 1.2–2.4 GiB for real Claude/Codex CLIs
 * on 8–16 GiB laptops). This governor coordinates all pools behind:
 *
 * 1. Host-RAM-scaled global worker cap (`maxTotalWorkers`) and RSS ceiling
 *    (`maxTotalRssBytes`), with bounded env overrides.
 * 2. Synchronous cross-pool global LRU eviction on park & spawn (never evicts
 *    `busy` workers or the just-parked worker).
 * 3. Async, single-flight, throttled process-tree RSS measurement (`ps` on
 *    macOS/Linux, aggregating wrapper + descendant CLI children) that evicts
 *    oldest idle workers whenever total warm-worker RSS exceeds budget.
 * 4. Adaptive idle TTL that shortens automatically when slots are saturated,
 *    worker RSS reaches 75% of budget, or host free RAM drops below 10%.
 */

const execFileAsync = promisify(execFile);

const MIB = 1024 * 1024;
const GIB = 1024 * MIB;
const DEFAULT_RSS_PROBE_INTERVAL_MS = 15_000;
const PS_TIMEOUT_MS = 1_500;
const RSS_PRESSURE_RATIO = 0.75;
const FREE_MEM_PRESSURE_RATIO = 0.10;

export type GlobalWarmWorkerBudget = {
  maxTotalWorkers: number;
  maxTotalRssBytes: number;
  idleTtlMs: number;
  pressureIdleTtlMs: number;
};

export type GovernedWarmWorker = {
  readonly id: string;
  readonly pid: number | undefined;
  readonly state: "busy" | "idle" | "closed";
  readonly lastUsedAt: number;
  /** Gracefully terminate & detach this idle worker from its owning pool. */
  evictIdle: () => void;
};

export type WarmWorkerPoolAdapter = {
  readonly name: string;
  listWorkers: () => Iterable<GovernedWarmWorker>;
};

export type WarmWorkerGovernorStats = {
  totalWorkers: number;
  idleWorkers: number;
  busyWorkers: number;
  maxTotalWorkers: number;
  maxTotalRssBytes: number;
  lastMeasuredRssBytes: number;
  globalSlotEvictions: number;
  memoryPressureEvictions: number;
  effectiveIdleTtlMs: number;
};

export type MeasureWorkerRssFn = (
  rootPids: readonly number[],
) => Promise<ReadonlyMap<number, number>>;

export type WarmWorkerGovernorOptions = {
  maxTotalWorkers?: number;
  maxTotalRssBytes?: number;
  idleTtlMs?: number;
  pressureIdleTtlMs?: number;
  rssProbeIntervalMs?: number;
  now?: () => number;
  totalMemBytes?: () => number;
  freeMemBytes?: () => number;
  measureRss?: MeasureWorkerRssFn;
  env?: Record<string, string | undefined>;
};

function parseBoundedInt(
  raw: string | undefined,
  fallback: number,
  min: number,
  max: number,
): number {
  if (!raw) return fallback;
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return fallback;
  const parsed = Number.parseInt(trimmed, 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.max(min, Math.min(max, parsed));
}

/**
 * Compute RAM-scaled defaults for global warm-worker slots, RSS ceiling, and
 * normal vs. under-pressure idle TTLs, honoring bounded env overrides.
 */
export function computeGlobalWarmWorkerBudget(
  totalMemBytes: number = os.totalmem(),
  env: Record<string, string | undefined> = process.env,
): GlobalWarmWorkerBudget {
  let base: GlobalWarmWorkerBudget;
  if (totalMemBytes <= 8 * GIB) {
    base = {
      maxTotalWorkers: 2,
      maxTotalRssBytes: 512 * MIB,
      idleTtlMs: 2 * 60_000,
      pressureIdleTtlMs: 45_000,
    };
  } else if (totalMemBytes <= 16 * GIB) {
    base = {
      maxTotalWorkers: 3,
      maxTotalRssBytes: 768 * MIB,
      idleTtlMs: 3 * 60_000,
      pressureIdleTtlMs: 60_000,
    };
  } else if (totalMemBytes <= 32 * GIB) {
    base = {
      maxTotalWorkers: 4,
      maxTotalRssBytes: 1_280 * MIB,
      idleTtlMs: 4 * 60_000,
      pressureIdleTtlMs: 90_000,
    };
  } else {
    base = {
      maxTotalWorkers: 6,
      maxTotalRssBytes: 2_048 * MIB,
      idleTtlMs: 5 * 60_000,
      pressureIdleTtlMs: 120_000,
    };
  }

  const maxTotalWorkers = parseBoundedInt(
    env.COVEN_CAVE_MAX_WARM_WORKERS,
    base.maxTotalWorkers,
    1,
    16,
  );
  const maxRssMb = parseBoundedInt(
    env.COVEN_CAVE_MAX_WARM_WORKER_RSS_MB,
    Math.round(base.maxTotalRssBytes / MIB),
    128,
    8_192,
  );
  const idleTtlMs = parseBoundedInt(
    env.COVEN_CAVE_WARM_WORKER_IDLE_MS,
    base.idleTtlMs,
    5_000,
    3_600_000,
  );
  const pressureIdleTtlMs = Math.min(base.pressureIdleTtlMs, idleTtlMs);

  return {
    maxTotalWorkers,
    maxTotalRssBytes: maxRssMb * MIB,
    idleTtlMs,
    pressureIdleTtlMs,
  };
}

/**
 * Parse `ps -axo pid=,ppid=,rss=` output and aggregate RSS (in bytes) for each
 * requested root PID plus all of its descendant processes. Aggregating
 * descendants captures child CLIs (e.g. `claude` spawned under `coven run`).
 */
export function parsePsTreeRssBytes(
  psOutput: string,
  rootPids: readonly number[],
): Map<number, number> {
  const result = new Map<number, number>();
  if (rootPids.length === 0) return result;

  const rssByPid = new Map<number, number>();
  const childrenByPpid = new Map<number, number[]>();

  for (const rawLine of psOutput.split("\n")) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;
    const parts = trimmed.split(/\s+/);
    if (parts.length < 3) continue;
    const pid = Number.parseInt(parts[0]!, 10);
    const ppid = Number.parseInt(parts[1]!, 10);
    const rssKb = Number.parseInt(parts[2]!, 10);
    if (!Number.isFinite(pid) || pid <= 0 || !Number.isFinite(ppid) || !Number.isFinite(rssKb) || rssKb < 0) {
      continue;
    }
    rssByPid.set(pid, rssKb * 1024);
    let children = childrenByPpid.get(ppid);
    if (!children) {
      children = [];
      childrenByPpid.set(ppid, children);
    }
    children.push(pid);
  }

  for (const rootPid of rootPids) {
    if (!rssByPid.has(rootPid)) continue;
    let totalBytes = 0;
    const queue: number[] = [rootPid];
    const visited = new Set<number>([rootPid]);
    for (let head = 0; head < queue.length; head += 1) {
      const current = queue[head]!;
      totalBytes += rssByPid.get(current) ?? 0;
      const kids = childrenByPpid.get(current);
      if (!kids) continue;
      for (const kid of kids) {
        if (!visited.has(kid)) {
          visited.add(kid);
          queue.push(kid);
        }
      }
    }
    result.set(rootPid, totalBytes);
  }

  return result;
}

/**
 * Non-blocking best-effort RSS probe for worker process trees. Never throws
 * and degrades gracefully on platforms without POSIX `ps`.
 */
export async function measureProcessTreeRssBytes(
  rootPids: readonly number[],
): Promise<Map<number, number>> {
  if (rootPids.length === 0 || (process.platform !== "darwin" && process.platform !== "linux")) {
    return new Map();
  }
  try {
    const { stdout } = await execFileAsync("ps", ["-axo", "pid=,ppid=,rss="], {
      timeout: PS_TIMEOUT_MS,
      maxBuffer: 4 * MIB,
      windowsHide: true,
    });
    return parsePsTreeRssBytes(stdout, rootPids);
  } catch {
    return new Map();
  }
}

export class WarmWorkerGovernor {
  readonly maxTotalWorkers: number;
  readonly maxTotalRssBytes: number;
  readonly idleTtlMs: number;
  readonly pressureIdleTtlMs: number;

  private readonly pools = new Set<WarmWorkerPoolAdapter>();
  private readonly rssProbeIntervalMs: number;
  private readonly now: () => number;
  private readonly totalMemBytes: () => number;
  private readonly freeMemBytes: () => number;
  private readonly measureRss: MeasureWorkerRssFn;

  private lastRssProbeAt = 0;
  private lastMeasuredRssBytes = 0;
  private inFlightRssCheck: Promise<number> | null = null;
  private globalSlotEvictions = 0;
  private memoryPressureEvictions = 0;

  constructor(options: WarmWorkerGovernorOptions = {}) {
    this.totalMemBytes = options.totalMemBytes ?? os.totalmem;
    this.freeMemBytes = options.freeMemBytes ?? os.freemem;
    const defaults = computeGlobalWarmWorkerBudget(this.totalMemBytes(), options.env ?? process.env);
    this.maxTotalWorkers = options.maxTotalWorkers ?? defaults.maxTotalWorkers;
    this.maxTotalRssBytes = options.maxTotalRssBytes ?? defaults.maxTotalRssBytes;
    this.idleTtlMs = options.idleTtlMs ?? defaults.idleTtlMs;
    this.pressureIdleTtlMs = Math.min(
      options.pressureIdleTtlMs ?? defaults.pressureIdleTtlMs,
      this.idleTtlMs,
    );
    this.rssProbeIntervalMs = options.rssProbeIntervalMs ?? DEFAULT_RSS_PROBE_INTERVAL_MS;
    this.now = options.now ?? Date.now;
    this.measureRss = options.measureRss ?? measureProcessTreeRssBytes;
  }

  registerPool(pool: WarmWorkerPoolAdapter): () => void {
    this.pools.add(pool);
    return () => {
      this.pools.delete(pool);
    };
  }

  private collectActiveWorkers(): GovernedWarmWorker[] {
    const workers: GovernedWarmWorker[] = [];
    for (const pool of this.pools) {
      for (const worker of pool.listWorkers()) {
        if (worker.state !== "closed") workers.push(worker);
      }
    }
    return workers;
  }

  /**
   * Adaptive idle TTL: shortens automatically when warm worker slots are
   * saturated, last measured worker RSS is >=75% of budget, or host free RAM
   * is below 10%.
   */
  effectiveIdleTtlMs(): number {
    const workers = this.collectActiveWorkers();
    const saturated = workers.length >= this.maxTotalWorkers;
    const highWorkerRss = this.lastMeasuredRssBytes >= this.maxTotalRssBytes * RSS_PRESSURE_RATIO;
    const totalMem = this.totalMemBytes();
    const lowFreeMem = totalMem > 0 && this.freeMemBytes() / totalMem < FREE_MEM_PRESSURE_RATIO;
    return saturated || highWorkerRss || lowFreeMem ? this.pressureIdleTtlMs : this.idleTtlMs;
  }

  /**
   * Enforce the global cross-pool worker slot ceiling synchronously by
   * evicting the globally oldest `idle` workers across all registered pools.
   */
  enforceGlobalCapacity(keepId?: string): number {
    let evicted = 0;
    for (;;) {
      const workers = this.collectActiveWorkers();
      if (workers.length <= this.maxTotalWorkers) break;
      let oldestIdle: GovernedWarmWorker | null = null;
      for (const candidate of workers) {
        if (candidate.id === keepId || candidate.state !== "idle") continue;
        if (!oldestIdle || candidate.lastUsedAt < oldestIdle.lastUsedAt) {
          oldestIdle = candidate;
        }
      }
      if (!oldestIdle) break;
      oldestIdle.evictIdle();
      this.globalSlotEvictions += 1;
      evicted += 1;
    }
    return evicted;
  }

  /**
   * Async, single-flight, throttled memory-ceiling enforcement. Sums process-
   * tree RSS across all tracked workers and evicts oldest idle workers until
   * estimated total RSS is back within `maxTotalRssBytes`.
   */
  async reclaimOverBudgetMemory(keepId?: string, force = false): Promise<number> {
    if (this.inFlightRssCheck) {
      if (!force) return this.inFlightRssCheck;
      await this.inFlightRssCheck;
    }
    const now = this.now();
    if (!force && this.lastRssProbeAt > 0 && now - this.lastRssProbeAt < this.rssProbeIntervalMs) {
      return 0;
    }

    const workers = this.collectActiveWorkers();
    const pids = workers
      .map((w) => w.pid)
      .filter((pid): pid is number => typeof pid === "number" && pid > 0);
    if (pids.length === 0) {
      this.lastMeasuredRssBytes = 0;
      return 0;
    }

    this.lastRssProbeAt = now;
    const task = (async () => {
      try {
        const rssByPid = await this.measureRss(pids);
        if (rssByPid.size === 0) return 0;

        // Re-collect current workers after awaiting async probe.
        const liveWorkers = this.collectActiveWorkers();
        let totalRssBytes = 0;
        for (const w of liveWorkers) {
          if (w.pid) totalRssBytes += rssByPid.get(w.pid) ?? 0;
        }
        this.lastMeasuredRssBytes = totalRssBytes;
        if (totalRssBytes <= this.maxTotalRssBytes) return 0;

        // Evict oldest idle workers first (preserving `keepId` unless it alone
        // keeps total RSS over budget after every other idle worker is gone).
        const idleCandidates = liveWorkers
          .filter((w) => w.state === "idle")
          .sort((a, b) => {
            if (a.id === keepId && b.id !== keepId) return 1;
            if (b.id === keepId && a.id !== keepId) return -1;
            return a.lastUsedAt - b.lastUsedAt;
          });

        let evicted = 0;
        let remainingRss = totalRssBytes;
        for (const candidate of idleCandidates) {
          if (remainingRss <= this.maxTotalRssBytes) break;
          if (candidate.state !== "idle") continue;
          const workerRss = candidate.pid ? (rssByPid.get(candidate.pid) ?? 0) : 0;
          candidate.evictIdle();
          remainingRss = Math.max(0, remainingRss - workerRss);
          this.memoryPressureEvictions += 1;
          evicted += 1;
        }
        this.lastMeasuredRssBytes = remainingRss;
        return evicted;
      } finally {
        this.inFlightRssCheck = null;
      }
    })();

    this.inFlightRssCheck = task;
    return task;
  }

  stats(): WarmWorkerGovernorStats {
    const workers = this.collectActiveWorkers();
    let idleWorkers = 0;
    let busyWorkers = 0;
    for (const worker of workers) {
      if (worker.state === "idle") idleWorkers += 1;
      else if (worker.state === "busy") busyWorkers += 1;
    }
    return {
      totalWorkers: workers.length,
      idleWorkers,
      busyWorkers,
      maxTotalWorkers: this.maxTotalWorkers,
      maxTotalRssBytes: this.maxTotalRssBytes,
      lastMeasuredRssBytes: this.lastMeasuredRssBytes,
      globalSlotEvictions: this.globalSlotEvictions,
      memoryPressureEvictions: this.memoryPressureEvictions,
      effectiveIdleTtlMs: this.effectiveIdleTtlMs(),
    };
  }
}

declare global {
  // eslint-disable-next-line no-var
  var __covenCaveWarmWorkerGovernor: WarmWorkerGovernor | undefined;
}

export function getSharedWarmWorkerGovernor(): WarmWorkerGovernor {
  if (!globalThis.__covenCaveWarmWorkerGovernor) {
    globalThis.__covenCaveWarmWorkerGovernor = new WarmWorkerGovernor();
  }
  return globalThis.__covenCaveWarmWorkerGovernor;
}
