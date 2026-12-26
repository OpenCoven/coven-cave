import { spawn, type ChildProcessByStdio } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import type { Readable, Writable } from "node:stream";
import { StringDecoder } from "node:string_decoder";
import {
  getSharedWarmWorkerGovernor,
  type GovernedWarmWorker,
  type WarmWorkerGovernor,
} from "./warm-worker-governor.ts";

/**
 * Bounded pool of persistent warm harness workers (`coven run <harness>
 * --stream-json --stream-json-input`).
 *
 * Eliminates cold CLI process startup, plugin/hook initialization, and MCP
 * bootstrap (~400–2,000 ms per turn) on subsequent turns of the same
 * conversation while strictly isolating workers by conversation identity,
 * familiar, working directory, model/speed, runtime grants, write-scope
 * digest, and scrubbed launch environment.
 *
 * Fail-closed invariants:
 * - Any change in permissions, grants, write-scope, MCP config, model, speed,
 *   or Vault/launch env produces a new `policyKey` and immediately evicts and
 *   terminates the stale parked worker.
 * - Workers are checked out exclusively for one active turn at a time.
 * - Any error, Stop, detach kill, scope refusal, or unexpected exit evicts
 *   and terminates the worker immediately; a dead warm worker that produced no
 *   output on Turn 2+ falls back transparently to a cold spawn.
 */

export const DEFAULT_MAX_WARM_WORKERS = 4;
export const DEFAULT_WARM_WORKER_IDLE_TTL_MS = 5 * 60_000;
const KILL_GRACE_MS = 1_500;
const SHUTDOWN_DRAIN_BUDGET_MS = 1_200;

export type WarmWorkerPolicyInput = {
  harness: string;
  familiarId: string;
  cwd: string;
  command: string;
  fixedArgs: readonly string[];
  model: string | null;
  speed: string | null;
  /** Fixed when the worker starts, and paid for, so it is part of the key. */
  fastMode?: boolean;
  permission: string | null;
  runtimeAccessFingerprint: string;
  addDirs: readonly string[];
  writeScopeDigest: string | null;
  env: Record<string, string | undefined>;
};

export type WarmWorkerTurnCallbacks = {
  onLine: (line: string) => void;
  onStderr: (chunk: Buffer) => void;
};

export type WarmWorkerTurnOutcome = {
  /** True when the worker emitted a per-turn JSONL `result` frame. */
  completed: boolean;
  /** Non-null only if the child process exited during the turn. */
  exitCode: number | null;
  /** True if any stdout line or stderr chunk was observed during this turn. */
  receivedAnyOutput: boolean;
  /** True if spawning or writing stdin failed synchronously/asynchronously. */
  launchError?: NodeJS.ErrnoException;
};

export type WarmWorkerPoolStats = {
  total: number;
  idle: number;
  busy: number;
  hits: number;
  misses: number;
  evictions: number;
};

type WarmWorkerChild = ChildProcessByStdio<Writable, Readable, Readable>;

type ActiveTurnState = {
  callbacks: WarmWorkerTurnCallbacks;
  receivedAnyOutput: boolean;
  sawResult: boolean;
  resolve: (outcome: WarmWorkerTurnOutcome) => void;
};

export function warmHarnessWorkersEnabled(env: Record<string, string | undefined> = process.env): boolean {
  const raw = env.COVEN_CAVE_WARM_WORKERS?.trim().toLowerCase();
  if (raw === "0" || raw === "false" || raw === "off" || raw === "no") return false;
  return true;
}

/** Harnesses empirically verified to support multi-turn `--stream-json-input` via `coven run`. */
export function isWarmStreamInputHarness(harness: string): boolean {
  return harness === "claude";
}

function parseBoundedInt(raw: string | undefined, fallback: number, min: number, max: number): number {
  if (!raw || !/^\d+$/.test(raw.trim())) return fallback;
  const parsed = Number.parseInt(raw.trim(), 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.max(min, Math.min(max, parsed));
}

export function formatStreamJsonUserMessage(prompt: string): string {
  return `${JSON.stringify({
    type: "user",
    message: {
      role: "user",
      content: prompt,
    },
  })}\n`;
}

/**
 * Fast pre-check + JSON parse for a per-turn terminal `"type": "result"` frame
 * emitted by `coven run --stream-json`.
 */
export function isStreamJsonResultLine(rawLine: string): boolean {
  const line = rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine;
  if (!line.startsWith("{") || !line.endsWith("}") || !line.includes('"result"')) {
    return false;
  }
  try {
    const parsed = JSON.parse(line) as { type?: unknown };
    return parsed?.type === "result";
  } catch {
    return false;
  }
}

function hashLaunchEnv(env: Record<string, string | undefined>): string {
  const hash = createHash("sha256");
  const keys = Object.keys(env).sort();
  for (const key of keys) {
    const value = env[key];
    if (value === undefined) continue;
    hash.update(key);
    hash.update("=");
    hash.update(value);
    hash.update("\0");
  }
  return hash.digest("hex");
}

/**
 * Immutable SHA-256 fingerprint of every security, sandbox, routing, and
 * environment boundary governing a warm worker. Any change yields a distinct
 * key so stale workers are evicted rather than reused across policy changes.
 */
export function buildWarmWorkerPolicyKey(input: WarmWorkerPolicyInput): string {
  const canonical = JSON.stringify({
    version: 1,
    harness: input.harness,
    familiarId: input.familiarId,
    cwd: input.cwd,
    command: input.command,
    fixedArgs: [...input.fixedArgs],
    model: input.model,
    speed: input.speed,
    fastMode: input.fastMode === true,
    permission: input.permission,
    runtimeAccessFingerprint: input.runtimeAccessFingerprint,
    addDirs: [...input.addDirs].sort(),
    writeScopeDigest: input.writeScopeDigest,
    envFingerprint: hashLaunchEnv(input.env),
  });
  return createHash("sha256").update(canonical).digest("hex");
}

function normalizeKeys(keys: ReadonlyArray<string | null | undefined>): string[] {
  const result: string[] = [];
  const seen = new Set<string>();
  for (const key of keys) {
    const trimmed = key?.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    result.push(trimmed);
  }
  return result;
}

export class WarmHarnessWorker {
  readonly id: string;
  readonly child: WarmWorkerChild;
  readonly policyKey: string;
  readonly keys = new Set<string>();
  state: "busy" | "idle" | "closed" = "busy";
  lastUsedAt: number;
  idleTimer: ReturnType<typeof setTimeout> | null = null;

  private readonly stdoutDecoder = new StringDecoder("utf8");
  private stdoutBuffer = "";
  private activeTurn: ActiveTurnState | null = null;
  private exitCode: number | null = null;
  private closed = false;
  private stdinBroken = false;
  private killTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly closeWaiters = new Set<() => void>();
  private readonly onClosed: (worker: WarmHarnessWorker) => void;
  private readonly launcherCleanup?: () => void;

  constructor(options: {
    child: WarmWorkerChild;
    policyKey: string;
    onClosed: (worker: WarmHarnessWorker) => void;
    launcherCleanup?: () => void;
    now?: () => number;
  }) {
    this.id = randomUUID();
    this.child = options.child;
    this.policyKey = options.policyKey;
    this.onClosed = options.onClosed;
    this.launcherCleanup = options.launcherCleanup;
    this.lastUsedAt = (options.now ?? Date.now)();

    this.child.stdin.on("error", () => {
      this.stdinBroken = true;
    });

    this.child.stdout.on("data", (data: Buffer) => {
      const chunk = this.stdoutDecoder.write(data);
      if (chunk) this.consumeStdoutChunk(chunk);
    });

    this.child.stderr.on("data", (data: Buffer) => {
      const turn = this.activeTurn;
      if (!turn) return;
      turn.receivedAnyOutput = true;
      turn.callbacks.onStderr(data);
    });

    this.child.once("error", (err: NodeJS.ErrnoException) => {
      this.markClosed(null, err);
    });

    this.child.once("close", (code) => {
      this.markClosed(typeof code === "number" ? code : null);
    });
  }

  get pid(): number | undefined {
    return this.child.pid;
  }

  get isClosed(): boolean {
    return this.closed || this.state === "closed" || this.stdinBroken || this.child.killed;
  }

  private consumeStdoutChunk(chunk: string): void {
    this.stdoutBuffer += chunk;
    let idx: number;
    while ((idx = this.stdoutBuffer.indexOf("\n")) >= 0) {
      const line = this.stdoutBuffer.slice(0, idx);
      this.stdoutBuffer = this.stdoutBuffer.slice(idx + 1);
      this.deliverLine(line);
    }
  }

  private deliverLine(line: string): void {
    const turn = this.activeTurn;
    if (!turn) return;
    if (line.length > 0) turn.receivedAnyOutput = true;
    turn.callbacks.onLine(line);
    if (isStreamJsonResultLine(line)) {
      turn.sawResult = true;
      this.activeTurn = null;
      turn.resolve({
        completed: true,
        exitCode: null,
        receivedAnyOutput: true,
      });
    }
  }

  private markClosed(code: number | null, launchError?: NodeJS.ErrnoException): void {
    if (this.closed) return;
    this.closed = true;
    this.exitCode = code;
    this.state = "closed";
    if (this.idleTimer) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
    if (this.killTimer) {
      clearTimeout(this.killTimer);
      this.killTimer = null;
    }

    const trailing = this.stdoutDecoder.end();
    if (trailing) this.consumeStdoutChunk(trailing);
    if (this.stdoutBuffer) {
      const tail = this.stdoutBuffer;
      this.stdoutBuffer = "";
      this.deliverLine(tail);
    }

    const pending = this.activeTurn;
    if (pending) {
      this.activeTurn = null;
      pending.resolve({
        completed: pending.sawResult,
        exitCode: this.exitCode,
        receivedAnyOutput: pending.receivedAnyOutput,
        ...(launchError ? { launchError } : {}),
      });
    }

    try {
      this.launcherCleanup?.();
    } catch {
      /* best-effort cleanup */
    }
    this.onClosed(this);
    for (const waiter of this.closeWaiters) waiter();
    this.closeWaiters.clear();
  }

  /**
   * Send one user turn over JSONL stdin and resolve as soon as the worker
   * emits its per-turn `"type": "result"` frame (or exits unexpectedly).
   */
  runTurn(prompt: string, callbacks: WarmWorkerTurnCallbacks): Promise<WarmWorkerTurnOutcome> {
    if (this.isClosed || this.activeTurn) {
      return Promise.resolve({
        completed: false,
        exitCode: this.exitCode,
        receivedAnyOutput: false,
      });
    }
    this.state = "busy";
    return new Promise<WarmWorkerTurnOutcome>((resolve) => {
      const turnState: ActiveTurnState = {
        callbacks,
        receivedAnyOutput: false,
        sawResult: false,
        resolve,
      };
      this.activeTurn = turnState;
      try {
        const frame = formatStreamJsonUserMessage(prompt);
        this.child.stdin.write(frame, "utf8", (err) => {
          if (err && this.activeTurn === turnState) {
            this.stdinBroken = true;
            this.activeTurn = null;
            this.terminate(true);
            resolve({
              completed: false,
              exitCode: this.exitCode,
              receivedAnyOutput: turnState.receivedAnyOutput,
              launchError: err as NodeJS.ErrnoException,
            });
          }
        });
      } catch (err) {
        this.stdinBroken = true;
        if (this.activeTurn === turnState) {
          this.activeTurn = null;
          this.terminate(true);
          resolve({
            completed: false,
            exitCode: this.exitCode,
            receivedAnyOutput: turnState.receivedAnyOutput,
            launchError: err as NodeJS.ErrnoException,
          });
        }
      }
    });
  }

  /**
   * Terminate the worker. When `force` is false (idle eviction / shutdown),
   * closes stdin cleanly first so `coven` and `claude` can exit 0, with a
   * bounded SIGTERM → SIGKILL backstop. When `force` is true (Stop / error),
   * sends SIGTERM immediately.
   */
  terminate(force = false): void {
    if (this.closed) return;
    if (this.idleTimer) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
    try {
      this.child.stdin.end();
    } catch {
      /* already closed */
    }
    if (force) {
      try {
        this.child.kill("SIGTERM");
      } catch {
        /* already exited */
      }
    }
    if (!this.killTimer) {
      const delayMs = force ? KILL_GRACE_MS : KILL_GRACE_MS;
      this.killTimer = setTimeout(() => {
        if (this.closed) return;
        try {
          this.child.kill(force ? "SIGKILL" : "SIGTERM");
        } catch {
          /* already exited */
        }
        if (!force) {
          this.killTimer = setTimeout(() => {
            if (this.closed) return;
            try {
              this.child.kill("SIGKILL");
            } catch {
              /* already exited */
            }
          }, KILL_GRACE_MS);
          this.killTimer.unref?.();
        }
      }, delayMs);
      this.killTimer.unref?.();
    }
  }

  waitForClose(timeoutMs = SHUTDOWN_DRAIN_BUDGET_MS): Promise<void> {
    if (this.closed) return Promise.resolve();
    return new Promise((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        this.closeWaiters.delete(finish);
        resolve();
      };
      this.closeWaiters.add(finish);
      const timer = setTimeout(finish, timeoutMs);
      timer.unref?.();
    });
  }
}

export type HarnessWorkerPoolOptions = {
  maxWorkers?: number;
  idleTtlMs?: number;
  now?: () => number;
  spawnImpl?: typeof spawn;
  governor?: WarmWorkerGovernor;
};

export class HarnessWorkerPool {
  private readonly workers = new Set<WarmHarnessWorker>();
  private readonly byKey = new Map<string, WarmHarnessWorker>();
  private readonly maxWorkers: number;
  private readonly idleTtlMs: number;
  private readonly explicitIdleTtlMs: boolean;
  private readonly now: () => number;
  private readonly spawnImpl: typeof spawn;
  private readonly governor: WarmWorkerGovernor | null;
  private hits = 0;
  private misses = 0;
  private evictions = 0;
  private closing = false;

  constructor(options: HarnessWorkerPoolOptions = {}) {
    this.governor = options.governor ?? null;
    this.maxWorkers = options.maxWorkers ?? parseBoundedInt(
      process.env.COVEN_CAVE_MAX_WARM_WORKERS,
      this.governor?.maxTotalWorkers ?? DEFAULT_MAX_WARM_WORKERS,
      1,
      16,
    );
    this.explicitIdleTtlMs = options.idleTtlMs !== undefined;
    this.idleTtlMs = options.idleTtlMs ?? parseBoundedInt(
      process.env.COVEN_CAVE_WARM_WORKER_IDLE_MS,
      this.governor?.idleTtlMs ?? DEFAULT_WARM_WORKER_IDLE_TTL_MS,
      5_000,
      3_600_000,
    );
    this.now = options.now ?? Date.now;
    this.spawnImpl = options.spawnImpl ?? spawn;

    if (this.governor) {
      this.governor.registerPool({
        name: "coven-stream-json",
        listWorkers: (): GovernedWarmWorker[] =>
          [...this.workers].map((worker) => ({
            id: worker.id,
            pid: worker.pid,
            state: worker.state,
            lastUsedAt: worker.lastUsedAt,
            evictIdle: () => {
              if (worker.state === "idle") {
                this.evictions += 1;
                this.destroy(worker, false);
              }
            },
          })),
      });
    }
  }

  stats(): WarmWorkerPoolStats {
    let idle = 0;
    let busy = 0;
    for (const worker of this.workers) {
      if (worker.state === "idle") idle += 1;
      else if (worker.state === "busy") busy += 1;
    }
    return {
      total: this.workers.size,
      idle,
      busy,
      hits: this.hits,
      misses: this.misses,
      evictions: this.evictions,
    };
  }

  /**
   * Look up an idle warm worker matching any of `conversationKeys` AND the
   * exact immutable `policyKey`. If a parked worker exists for this
   * conversation under a stale/different policy, it is immediately evicted and
   * terminated so no stale permissions, grants, or env can linger.
   */
  checkout(
    conversationKeys: ReadonlyArray<string | null | undefined>,
    policyKey: string,
  ): WarmHarnessWorker | null {
    if (this.closing) return null;
    const keys = normalizeKeys(conversationKeys);
    let matched: WarmHarnessWorker | null = null;
    for (const key of keys) {
      const candidate = this.byKey.get(key);
      if (!candidate) continue;
      if (candidate.isClosed) {
        this.detachWorker(candidate);
        continue;
      }
      if (candidate.policyKey !== policyKey) {
        // Policy, grant, model, speed, or env changed — retire stale worker.
        this.destroy(candidate, false);
        continue;
      }
      if (candidate.state !== "idle") {
        // Never share an in-flight worker across concurrent turns.
        continue;
      }
      matched = candidate;
      break;
    }
    if (!matched) {
      this.misses += 1;
      return null;
    }
    if (matched.idleTimer) {
      clearTimeout(matched.idleTimer);
      matched.idleTimer = null;
    }
    matched.state = "busy";
    matched.lastUsedAt = this.now();
    this.hits += 1;
    return matched;
  }

  /** Evict any parked worker associated with these keys (e.g. fresh session or delete). */
  evictKeys(conversationKeys: ReadonlyArray<string | null | undefined>, force = false): void {
    const seen = new Set<WarmHarnessWorker>();
    for (const key of normalizeKeys(conversationKeys)) {
      const worker = this.byKey.get(key);
      if (worker && !seen.has(worker)) {
        seen.add(worker);
        this.destroy(worker, force);
      }
    }
  }

  /** Spawn a brand-new warm-capable worker checked out as `busy`. */
  spawnWorker(options: {
    command: string;
    args: readonly string[];
    cwd: string;
    env: NodeJS.ProcessEnv;
    policyKey: string;
    launcherCleanup?: () => void;
  }): WarmHarnessWorker {
    const child = this.spawnImpl(/* turbopackIgnore: true */ options.command, [...options.args], {
      cwd: options.cwd,
      env: options.env,
      shell: false,
      windowsHide: true,
      stdio: ["pipe", "pipe", "pipe"],
    }) as WarmWorkerChild;
    const worker = new WarmHarnessWorker({
      child,
      policyKey: options.policyKey,
      launcherCleanup: options.launcherCleanup,
      now: this.now,
      onClosed: (closedWorker) => this.detachWorker(closedWorker),
    });
    this.workers.add(worker);
    this.governor?.enforceGlobalCapacity(worker.id);
    return worker;
  }

  /**
   * Park a healthy worker after a successful turn so the next turn on this
   * conversation hits warm. Enforces LRU capacity and idle TTL automatically.
   */
  park(
    worker: WarmHarnessWorker,
    conversationKeys: ReadonlyArray<string | null | undefined>,
  ): boolean {
    const keys = normalizeKeys(conversationKeys);
    if (this.closing || worker.isClosed || keys.length === 0 || !this.workers.has(worker)) {
      this.destroy(worker, false);
      return false;
    }
    // Replace any older worker registered under the same conversation keys.
    for (const key of keys) {
      const existing = this.byKey.get(key);
      if (existing && existing !== worker) {
        this.destroy(existing, false);
      }
      this.byKey.set(key, worker);
      worker.keys.add(key);
    }
    worker.state = "idle";
    worker.lastUsedAt = this.now();
    const effectiveIdleTtlMs =
      !this.explicitIdleTtlMs && this.governor
        ? this.governor.effectiveIdleTtlMs()
        : this.idleTtlMs;
    if (worker.idleTimer) clearTimeout(worker.idleTimer);
    worker.idleTimer = setTimeout(() => {
      if (worker.state === "idle") {
        this.evictions += 1;
        this.destroy(worker, false);
      }
    }, effectiveIdleTtlMs);
    worker.idleTimer.unref?.();

    this.enforceCapacity(worker);
    if (this.governor) {
      this.governor.enforceGlobalCapacity(worker.id);
      void this.governor.reclaimOverBudgetMemory(worker.id);
    }
    return true;
  }

  destroy(worker: WarmHarnessWorker, force = true): void {
    this.detachWorker(worker);
    worker.terminate(force);
  }

  async drainAll(timeoutMs = SHUTDOWN_DRAIN_BUDGET_MS): Promise<void> {
    this.closing = true;
    const snapshot = [...this.workers];
    for (const worker of snapshot) {
      this.detachWorker(worker);
      worker.terminate(false);
    }
    await Promise.all(snapshot.map((worker) => worker.waitForClose(timeoutMs)));
    for (const worker of snapshot) {
      if (!worker.isClosed) worker.terminate(true);
    }
    this.closing = false;
  }

  /** Synchronous termination for `process.on("exit")` where async drain cannot run. */
  terminateAllSync(): void {
    this.closing = true;
    const snapshot = [...this.workers];
    for (const worker of snapshot) {
      this.detachWorker(worker);
      worker.terminate(true);
    }
  }

  private enforceCapacity(keep: WarmHarnessWorker): void {
    while (this.workers.size > this.maxWorkers) {
      let oldestIdle: WarmHarnessWorker | null = null;
      for (const candidate of this.workers) {
        if (candidate === keep || candidate.state !== "idle") continue;
        if (!oldestIdle || candidate.lastUsedAt < oldestIdle.lastUsedAt) {
          oldestIdle = candidate;
        }
      }
      if (!oldestIdle) break;
      this.evictions += 1;
      this.destroy(oldestIdle, false);
    }
  }

  private detachWorker(worker: WarmHarnessWorker): void {
    if (worker.idleTimer) {
      clearTimeout(worker.idleTimer);
      worker.idleTimer = null;
    }
    this.workers.delete(worker);
    for (const key of worker.keys) {
      if (this.byKey.get(key) === worker) {
        this.byKey.delete(key);
      }
    }
    worker.keys.clear();
  }
}

declare global {
  // eslint-disable-next-line no-var
  var __covenCaveWarmHarnessWorkerPool: HarnessWorkerPool | undefined;
  // eslint-disable-next-line no-var
  var __covenCaveDrainWarmHarnessWorkers: (() => Promise<void>) | undefined;
  // eslint-disable-next-line no-var
  var __covenCaveWarmHarnessExitHookInstalled: boolean | undefined;
}

export function getSharedHarnessWorkerPool(): HarnessWorkerPool {
  if (!globalThis.__covenCaveWarmHarnessWorkerPool) {
    const pool = new HarnessWorkerPool({ governor: getSharedWarmWorkerGovernor() });
    globalThis.__covenCaveWarmHarnessWorkerPool = pool;
    globalThis.__covenCaveDrainWarmHarnessWorkers = () => pool.drainAll();
    if (!globalThis.__covenCaveWarmHarnessExitHookInstalled) {
      globalThis.__covenCaveWarmHarnessExitHookInstalled = true;
      process.once("beforeExit", () => {
        void pool.drainAll(400);
      });
      process.once("exit", () => {
        pool.terminateAllSync();
      });
    }
  }
  return globalThis.__covenCaveWarmHarnessWorkerPool;
}

export function drainWarmHarnessWorkers(timeoutMs = SHUTDOWN_DRAIN_BUDGET_MS): Promise<void> {
  const pool = globalThis.__covenCaveWarmHarnessWorkerPool;
  if (!pool) return Promise.resolve();
  return pool.drainAll(timeoutMs);
}
