import { AsyncLocalStorage } from "node:async_hooks";
import { execFile } from "node:child_process";
import { constants as fsConstants } from "node:fs";
import { createHash, randomBytes } from "node:crypto";
import {
  mkdir,
  lstat,
  open,
  readdir,
  rm,
} from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { windowsSystemRootEnvironment } from "../process-execution.ts";

const INTENT_NAME =
  /^(\d{24})-(\d+)-([a-f0-9]{16})-([a-f0-9]+)\.lock$/;
// Lamport's "choosing" marker. It carries no order field on purpose: it exists
// only during the window in which its owner has not yet published one.
const CHOOSING_NAME = /^(\d+)-([a-f0-9]{16})-([a-f0-9]+)\.choosing$/;
const execFileAsync = promisify(execFile);
const pendingIntentRemovals = new Map<
  string,
  { cleanup: Promise<void>; firstAttempt: Promise<boolean> }
>();
type HeldIntentLease = {
  active: boolean;
  pending: Set<Promise<void>>;
};
const heldIntentDirectories = new AsyncLocalStorage<ReadonlyMap<string, HeldIntentLease>>();

class InvalidIntentDirectoryError extends Error {}

function retryDelay(delayMs: number): Promise<void> {
  return new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, delayMs);
    timer.unref();
  });
}

/**
 * Retain cleanup ownership inside this module until the unique path is gone.
 * Callers may safely discard their release closure after one invocation.
 */
function scheduleIntentRemoval(pathname: string): Promise<boolean> {
  const existing = pendingIntentRemovals.get(pathname);
  if (existing) return existing.firstAttempt;

  let firstAttemptSettled = false;
  let resolveFirstAttempt!: (removed: boolean) => void;
  const firstAttempt = new Promise<boolean>((resolve) => {
    resolveFirstAttempt = resolve;
  });
  let cleanup!: Promise<void>;
  cleanup = (async () => {
    for (let attempt = 0; ; attempt += 1) {
      try {
        await rm(/* turbopackIgnore: true */ pathname, { force: true });
        if (!firstAttemptSettled) {
          firstAttemptSettled = true;
          resolveFirstAttempt(true);
        }
        return;
      } catch {
        if (!firstAttemptSettled) {
          firstAttemptSettled = true;
          resolveFirstAttempt(false);
        }
        await retryDelay(Math.min(1_000, 2 ** Math.min(attempt + 2, 10)));
      }
    }
  })().finally(() => {
    if (pendingIntentRemovals.get(pathname)?.cleanup === cleanup) {
      pendingIntentRemovals.delete(pathname);
    }
  });
  pendingIntentRemovals.set(pathname, { cleanup, firstAttempt });
  // The loop owns and observes every retry; callers only wait for the first
  // attempt so a persistent filesystem fault cannot stall the request path.
  void cleanup;
  return firstAttempt;
}

async function removeIntent(pathname: string): Promise<boolean> {
  return scheduleIntentRemoval(pathname);
}

function processIsAlive(pid: number): boolean {
  if (pid === process.pid) return true;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // Only definite absence can authorize reclamation of another owner.
    return !(error && typeof error === "object" && "code" in error && error.code === "ESRCH");
  }
}

async function readProcessIdentityFile(file: string, maximumBytes: number, assertBudget: () => void): Promise<string> {
  if (!Number.isSafeInteger(maximumBytes) || maximumBytes < 1 || maximumBytes > 65_536) {
    throw new RangeError("invalid process identity byte budget");
  }
  assertBudget();
  const handle = await open(file, fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW | fsConstants.O_NONBLOCK);
  try {
    assertBudget();
    const info = await handle.stat();
    assertBudget();
    if (!info.isFile()) throw new Error("process identity source is not a regular file");
    const bytes = Buffer.alloc(maximumBytes + 1);
    let size = 0;
    while (size < bytes.length) {
      assertBudget();
      const remaining = bytes.length - size;
      const { bytesRead } = await handle.read(bytes, size, remaining, null);
      assertBudget();
      if (!Number.isSafeInteger(bytesRead) || bytesRead < 0 || bytesRead > remaining) {
        throw new Error("invalid process identity read count");
      }
      if (bytesRead === 0) return bytes.toString("utf8", 0, size);
      size += bytesRead;
      if (size > maximumBytes) throw new Error("process identity byte budget exceeded");
    }
    throw new Error("process identity byte budget exceeded");
  } finally {
    await handle.close();
  }
}

async function processStartIdentity(pid: number, deadline?: number): Promise<string | null> {
  const assertWithinDeadline = () => {
    if (deadline !== undefined && (!Number.isFinite(deadline) || performance.now() >= deadline)) {
      throw new Error(`could not verify process identity for PID ${pid}: deadline expired`);
    }
  };
  const oracleTimeout = () => {
    const remaining = deadline === undefined ? 2_000 : Math.min(2_000, Math.floor(deadline - performance.now()));
    if (!Number.isSafeInteger(remaining) || remaining < 1) throw new Error("identity deadline expired");
    return remaining;
  };
  assertWithinDeadline();
  if (!processIsAlive(pid)) return null;
  try {
    if (process.platform === "linux") {
      const [statResult, bootResult] = await Promise.allSettled([
        readProcessIdentityFile(`/proc/${pid}/stat`, 65_536, assertWithinDeadline),
        readProcessIdentityFile("/proc/sys/kernel/random/boot_id", 256, assertWithinDeadline),
      ] as const);
      if (statResult.status === "rejected") throw statResult.reason;
      if (bootResult.status === "rejected") throw bootResult.reason;
      const stat = statResult.value;
      const bootId = bootResult.value;
      assertWithinDeadline();
      const commandEnd = stat.lastIndexOf(") ");
      const fields = stat.slice(commandEnd + 2).trim().split(/\s+/);
      const startTicks = fields[19];
      if (commandEnd < 0 || !/^\d+$/.test(startTicks ?? "")) {
        throw new Error(`invalid /proc stat for PID ${pid}`);
      }
      return `linux:${bootId.trim()}:${startTicks}`;
    }

    if (process.platform === "win32") {
      const script = [
        `$p = Get-CimInstance Win32_Process -Filter "ProcessId = ${pid}"`,
        `if ($null -ne $p) { $p.CreationDate.ToUniversalTime().Ticks }`,
      ].join("; ");
      const system = windowsSystemRootEnvironment(process.env);
      if (!system) throw new Error("Windows system directory is unresolved");
      const system32 = path.win32.join(system.root, "System32");
      const powerShell = path.win32.join(system32, "WindowsPowerShell", "v1.0");
      const env = system.env;
      env.PATH = system32;
      // Do not auto-load a caller-controlled module while asking for identity.
      env.PSModulePath = path.win32.join(powerShell, "Modules");
      const { stdout } = await execFileAsync(
        path.win32.join(powerShell, "powershell.exe"),
        ["-NoProfile", "-NonInteractive", "-Command", script],
        { env, windowsHide: true, shell: false, timeout: oracleTimeout(), maxBuffer: 4_096, killSignal: "SIGKILL" },
      );
      assertWithinDeadline();
      const startedAt = stdout.trim();
      if (startedAt) return `win32:${startedAt}`;
    } else {
      const env = Object.create(null) as NodeJS.ProcessEnv;
      env.PATH = "/usr/bin:/bin:/usr/sbin:/sbin";
      // Preserve legacy formatting context without inheriting credentials,
      // loader controls, user PATH or shell startup configuration.
      for (const key of ["LANG", "LC_ALL", "LC_TIME", "LC_CTYPE", "TZ"]) {
        const value = process.env[key];
        if (value !== undefined) env[key] = value;
      }
      const { stdout } = await execFileAsync(
        "/bin/ps",
        ["-o", "lstart=", "-p", String(pid)],
        { env, windowsHide: true, shell: false, timeout: oracleTimeout(), maxBuffer: 4_096, killSignal: "SIGKILL" },
      );
      assertWithinDeadline();
      const startedAt = stdout.trim().replace(/\s+/g, " ");
      if (startedAt) return `${process.platform}:${startedAt}`;
    }
  } catch (error) {
    if (!processIsAlive(pid)) return null;
    throw new Error(`could not verify process identity for PID ${pid}`, {
      cause: error,
    });
  }
  if (!processIsAlive(pid)) return null;
  throw new Error(`could not verify process identity for PID ${pid}`);
}

function identityHash(identity: string): string {
  return createHash("sha256").update(identity).digest("hex").slice(0, 16);
}

function intentOwner(
  name: string,
): { pid: number; startIdentityHash: string } | null {
  const match = INTENT_NAME.exec(name);
  if (!match) return null;
  const pid = Number(match[2]);
  return Number.isSafeInteger(pid) && pid > 0
    ? { pid, startIdentityHash: match[3] }
    : null;
}

function choosingOwner(
  name: string,
): { pid: number; startIdentityHash: string } | null {
  const match = CHOOSING_NAME.exec(name);
  if (!match) return null;
  const pid = Number(match[1]);
  return Number.isSafeInteger(pid) && pid > 0
    ? { pid, startIdentityHash: match[2] }
    : null;
}

export type ProcessIntentLockOptions = {
  intentsDirectory: string;
  /** Integer acquisition budget from 1 through 2,147,483,647 milliseconds. */
  timeoutMs?: number;
  label: string;
};

function timeoutError(label: string): Error {
  return new Error(`timed out waiting for ${label} lock`);
}

function assertBeforeDeadline(deadline: number, label: string): void {
  if (performance.now() >= deadline) throw timeoutError(label);
}

async function waitBeforeRetry(deadline: number, label: string): Promise<void> {
  const remainingMs = deadline - performance.now();
  if (remainingMs <= 0) throw timeoutError(label);
  await new Promise<void>((resolve) =>
    setTimeout(
      resolve,
      Math.min(remainingMs, 10 + Math.floor(Math.random() * 20)),
    ),
  );
  assertBeforeDeadline(deadline, label);
}

function assertIntentDirectory(
  info: Awaited<ReturnType<typeof lstat>>,
  label: string,
): void {
  if (info.isSymbolicLink() || !info.isDirectory()) {
    throw new InvalidIntentDirectoryError(
      `${label} lock directory must be a real directory, not a symlink`,
    );
  }
}

/**
 * Cross-process FIFO lock where every contender owns one immutable intent
 * file. Release removes only the caller's unique file. Dead owners are
 * recovered only on definite process absence. Live mismatched identities are
 * preserved: their caller-dependent hashes do not prove PID incarnation.
 */
export async function acquireProcessIntentLock(
  options: ProcessIntentLockOptions,
): Promise<() => Promise<void>> {
  const timeoutMs = options.timeoutMs ?? 15_000;
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 2_147_483_647) {
    throw new RangeError("process-intent timeout must be an integer from 1 through 2147483647 milliseconds");
  }
  const deadline = performance.now() + timeoutMs;
  assertBeforeDeadline(deadline, options.label);
  let intentsInfo;
  try {
    intentsInfo = await lstat(
      /* turbopackIgnore: true */ options.intentsDirectory,
    );
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    assertBeforeDeadline(deadline, options.label);
    await mkdir(
      /* turbopackIgnore: true */ options.intentsDirectory,
      { recursive: true },
    );
    assertBeforeDeadline(deadline, options.label);
    intentsInfo = await lstat(
      /* turbopackIgnore: true */ options.intentsDirectory,
    );
  }
  assertBeforeDeadline(deadline, options.label);
  assertIntentDirectory(intentsInfo, options.label);
  let ownStartIdentity: string | null;
  try {
    ownStartIdentity = await processStartIdentity(process.pid, deadline);
  } catch (error) {
    assertBeforeDeadline(deadline, options.label);
    throw error;
  }
  assertBeforeDeadline(deadline, options.label);
  if (!ownStartIdentity) {
    throw new Error(`could not verify current process identity for ${options.label}`);
  }
  const ownIdentityHash = identityHash(ownStartIdentity);
  // ── Lamport's choosing phase ───────────────────────────────────────────────
  // The ticket below is taken BEFORE the intent file exists, and an `await`
  // separates the two. A process descheduled in that window registers late
  // carrying an early ticket, and can then win the comparison against a
  // contender that has already decided it was oldest — so both enter the
  // critical section and one update is lost. The window is not theoretical:
  // measured at median 2.6 ms, p95 10.4 ms and max 19.8 ms under 10x CPU load,
  // against contenders that reach this function well under a millisecond
  // apart (issue #5443).
  //
  // This marker closes it. It is published before the ticket is taken and
  // removed once the intent is visible, and no contender compares tickets
  // while any marker is live. That is the guard the bakery algorithm requires
  // and this implementation was missing.
  const choosingName =
    `${process.pid}-${ownIdentityHash}-${randomBytes(8).toString("hex")}.choosing`;
  const choosingPath = path.join(
    /* turbopackIgnore: true */ options.intentsDirectory,
    choosingName,
  );
  assertBeforeDeadline(deadline, options.label);
  const choosingHandle = await open(
    /* turbopackIgnore: true */ choosingPath,
    "wx",
    0o600,
  );
  let ownPath: string;
  let publishedIntentPath: string | undefined;
  try {
    // Inside the removal guard, not before it: a rejecting close() would
    // otherwise escape with the marker still on disk, and because the marker
    // names a process that is still running, the liveness check below would
    // read it as an active chooser and stall every other contender until they
    // timed out. The guard this change adds is exactly what would make that
    // stall total, so its cleanup cannot depend on close() succeeding.
    try {
      assertBeforeDeadline(deadline, options.label);
      await choosingHandle.writeFile(`${process.pid} ${new Date().toISOString()}\n`);
    } finally {
      await choosingHandle.close();
    }
    assertBeforeDeadline(deadline, options.label);
    const order = process.hrtime.bigint().toString().padStart(24, "0");
    const ownName =
      `${order}-${process.pid}-${ownIdentityHash}-` +
      `${randomBytes(8).toString("hex")}.lock`;
    ownPath = path.join(
      /* turbopackIgnore: true */ options.intentsDirectory,
      ownName,
    );
    assertBeforeDeadline(deadline, options.label);
    const handle = await open(
      /* turbopackIgnore: true */ ownPath,
      "wx",
      0o600,
    );
    publishedIntentPath = ownPath;
    try {
      assertBeforeDeadline(deadline, options.label);
      await handle.writeFile(`${process.pid} ${new Date().toISOString()}\n`);
    } finally {
      await handle.close();
    }
  } catch (error) {
    if (publishedIntentPath) await removeIntent(publishedIntentPath);
    throw error;
  } finally {
    // Cleared whether or not the intent was published: a marker outliving its
    // owner's attempt would stall every other contender until the liveness
    // reclaim below noticed, and on the success path it must be gone before
    // this process waits, so it never blocks on itself.
    await removeIntent(choosingPath);
  }
  const ownName = path.basename(ownPath);
  try {
    while (true) {
      assertBeforeDeadline(deadline, options.label);
      try {
        assertIntentDirectory(
          await lstat(
            /* turbopackIgnore: true */ options.intentsDirectory,
          ),
          options.label,
        );
        const entries = await readdir(
          /* turbopackIgnore: true */ options.intentsDirectory,
        );
        assertBeforeDeadline(deadline, options.label);
        // Lamport: do not compare tickets while anyone is still choosing one.
        // A live marker means some process has taken a ticket that may sort
        // ahead of ours and has not published it yet; deciding now is exactly
        // the double-acquisition this guard exists to prevent.
        let chooserIsLive = false;
        for (const entry of entries) {
          if (entry === choosingName) continue;
          const chooser = choosingOwner(entry);
          if (!chooser) continue;
          const chooserIdentity = await processStartIdentity(chooser.pid, deadline);
          assertBeforeDeadline(deadline, options.label);
          // Human-formatted start identities depend on caller TZ/locale.
          // A different hash cannot prove a different incarnation. Preserve
          // live or uncertain owners until native incarnation proof exists.
          if (chooserIdentity === null) {
            await removeIntent(
              path.join(
                /* turbopackIgnore: true */ options.intentsDirectory,
                entry,
              ),
            );
            continue;
          }
          chooserIsLive = true;
          break;
        }
        if (chooserIsLive) {
          await waitBeforeRetry(deadline, options.label);
          continue;
        }
        const names = entries
          .filter((name) => intentOwner(name) !== null)
          .sort();
        assertBeforeDeadline(deadline, options.label);
        const oldest = names[0];
        if (oldest === ownName) {
          let released = false;
          return async () => {
            if (released) return;
            released = true;
            await removeIntent(ownPath);
          };
        }
        if (oldest) {
          const owner = intentOwner(oldest)!;
          const currentIdentity = await processStartIdentity(owner.pid, deadline);
          assertBeforeDeadline(deadline, options.label);
          // A mismatched legacy hash is not proof of PID reuse: differing
          // caller environments can hash the same live process differently.
          // Reclaim only definite absence; incarnation recovery is unproven.
          if (currentIdentity === null) {
            const removed = await removeIntent(
              path.join(
                /* turbopackIgnore: true */ options.intentsDirectory,
                oldest,
              ),
            );
            assertBeforeDeadline(deadline, options.label);
            if (!removed) {
              await waitBeforeRetry(deadline, options.label);
            }
            continue;
          }
        }
        await waitBeforeRetry(deadline, options.label);
      } catch (error) {
        if (error instanceof InvalidIntentDirectoryError) throw error;
        if (performance.now() >= deadline) throw timeoutError(options.label);
        await waitBeforeRetry(deadline, options.label);
      }
    }
  } catch (error) {
    await removeIntent(ownPath);
    throw error;
  }
}

/**
 * Runs an operation under the process-intent lock while allowing nested store
 * transactions in the same async call chain to reuse that exact lock. Other
 * processes and unrelated async callers still queue on the on-disk intent.
 */
export function withProcessIntentLock<T>(
  options: ProcessIntentLockOptions,
  operation: () => Promise<T>,
): Promise<T> {
  const key = path.resolve(options.intentsDirectory);
  const held = heldIntentDirectories.getStore();
  const inheritedLease = held?.get(key);
  if (inheritedLease?.active) {
    let nested: Promise<T>;
    try {
      nested = operation();
    } catch (error) {
      nested = Promise.reject(error);
    }
    const observed = nested.then(
      () => {},
      () => {},
    );
    inheritedLease.pending.add(observed);
    void observed.then(() => inheritedLease.pending.delete(observed));
    return nested;
  }
  return (async () => {
    const release = await acquireProcessIntentLock(options);
    const lease: HeldIntentLease = { active: true, pending: new Set() };
    const next = new Map(held ?? []);
    next.set(key, lease);
    let result: T | undefined;
    let operationError: unknown;
    let operationFailed = false;
    try {
      result = await heldIntentDirectories.run(next, operation);
    } catch (error) {
      operationFailed = true;
      operationError = error;
    } finally {
      while (lease.pending.size > 0) {
        await Promise.all([...lease.pending]);
      }
      lease.active = false;
      try {
        await release();
      } catch (releaseError) {
        if (!operationFailed) throw releaseError;
      }
    }
    if (operationFailed) throw operationError;
    return result as T;
  })();
}
