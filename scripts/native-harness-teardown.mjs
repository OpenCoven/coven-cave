// Fixture-root removal for the runtime activity harnesses (#6340).
//
// Each harness removes its temporary root only after it has proven every
// owner stopped: Cave server, provider, daemon (pid gone, no daemon.json or
// socket). Even then a late write under the Cave state directory can land
// between the recursive walk and the final rmdir, and `rm` throws ENOTEMPTY.
// Thrown out of a harness's `finally`, that crash lost `result.json` for a
// run whose suite had passed. This helper retries with linear backoff, and
// when the write persists it reports what is under the directory `rm` could
// not empty instead of throwing, so the run fails with evidence rather than
// without it. The caller decides how to record the failure.
import { execFile } from "node:child_process";
import { lstat, readdir as readdirDefault, rm as rmDefault } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { promisify } from "node:util";

const execute = promisify(execFile);
const EXIT_DEADLINE_MS = 5_000;
const IDENTITY_PROBE_MS = 2_000;

export async function readMacFixtureBirthToken(binary, pid, timeout = IDENTITY_PROBE_MS) {
  if (!Number.isInteger(pid) || pid <= 1 || pid > 0x7fffffff) {
    throw new Error("Invalid fixture daemon PID");
  }
  let stdout;
  try {
    ({ stdout } = await execute(binary, [String(pid)], { timeout, maxBuffer: 4096 }));
  } catch (error) {
    // The kernel helper classifies both ESRCH and a zombie as exited.
    if (error.code === 3) return null;
    throw error;
  }
  const [observedPid, , , , token, ...extra] = stdout.trim().split("\t");
  if (observedPid !== String(pid) || !new RegExp(`^macos:${pid}:\\d+:\\d+$`).test(token ?? "") || extra.length) {
    throw new Error("Invalid fixture daemon birth token");
  }
  return token;
}

const errorDetail = (error) => ({
  code: error?.code ?? null,
  message: error instanceof Error ? error.message : String(error),
});

async function observeOriginalExit({ pid, birthToken }, readBirthToken, { now, pause, exitBudgetMs }) {
  const started = now();
  const deadline = started + exitBudgetMs;
  while (true) {
    const remaining = Math.floor(deadline - now());
    if (remaining < 1) break;
    let token;
    try {
      token = await readBirthToken(pid, Math.min(remaining, IDENTITY_PROBE_MS));
    } catch (error) {
      return { status: "probe-error", elapsedMs: now() - started, error: errorDetail(error) };
    }
    const observed = now();
    if (observed > deadline) break;
    if (token !== birthToken) {
      return { status: token === null ? "exited" : "pid-reused", elapsedMs: observed - started, observedBirthToken: token };
    }
    await pause(Math.max(0, Math.min(100, deadline - now())));
  }
  return { status: "deadline-exceeded", elapsedMs: now() - started };
}

export async function settleNativeFixtureDaemon({
  identity, covenHome, readStatePid, readBirthToken, stop, receiptPath, inspect = lstat,
  now = () => performance.now(), pause = sleep, exitBudgetMs = EXIT_DEADLINE_MS,
}) {
  const result = {
    beforeStop: { status: "unverified" },
    stop: { status: "not-run", receiptPath },
    originalExit: { status: "not-observed" },
  };
  try {
    if (!identity?.birthToken) throw new Error("Fixture daemon identity was not captured");
    const statePid = await readStatePid();
    const birthToken = statePid === identity.pid ? await readBirthToken(statePid, IDENTITY_PROBE_MS) : null;
    const owned = statePid === identity.pid && birthToken === identity.birthToken;
    result.beforeStop = { status: owned ? "owned" : "identity-mismatch", statePid, observedBirthToken: birthToken };
  } catch (error) {
    result.beforeStop.error = errorDetail(error);
  }
  if (result.beforeStop.status === "owned") {
    let receipt;
    try {
      receipt = await stop();
    } catch (error) {
      receipt = error.receipt;
      result.stop.error = errorDetail(error);
    }
    const succeeded = !result.stop.error && receipt?.exitCode === 0 &&
      receipt.outputComplete === true && receipt.cleanupComplete === true && !receipt.timedOut && !receipt.cancelled;
    Object.assign(result.stop, {
      status: succeeded ? "succeeded" : "failed",
      exitCode: receipt?.exitCode ?? null,
      anchorSignal: receipt?.anchorSignal ?? null,
      rootExitCode: receipt?.owner?.rootExitCode ?? null,
      rootSignal: receipt?.owner?.rootExitCode < 0 ? -receipt.owner.rootExitCode : null,
      timedOut: receipt?.timedOut ?? null,
      elapsedMs: receipt?.elapsedMs ?? null,
      outputComplete: receipt?.outputComplete ?? false,
      cleanupComplete: receipt?.cleanupComplete ?? false,
    });
    if (succeeded) result.originalExit = await observeOriginalExit(identity, readBirthToken, { now, pause, exitBudgetMs });
  }
  const statePaths = await Promise.all(["daemon.json", "coven.sock"].map(async (name) => {
    try {
      await inspect(join(covenHome, name));
      return [name, { status: "present" }];
    } catch (error) {
      return [name, error.code === "ENOENT" ? { status: "absent" } : { status: "unreadable", error: errorDetail(error) }];
    }
  }));
  result.statePaths = Object.fromEntries(statePaths);
  result.noDaemonState = statePaths.every(([, observation]) => observation.status === "absent");
  result.daemonStopped = result.stop.status === "succeeded" && ["exited", "pid-reused"].includes(result.originalExit.status);
  return result;
}

/** Bounded so a runaway writer cannot turn the report into a directory dump. */
export const LATE_WRITE_LISTING_LIMIT = 50;

/**
 * @param {string} root the fixture root to remove
 * @param {object} [options]
 * @param {typeof rmDefault} [options.rm]
 * @param {typeof readdirDefault} [options.readdir]
 * @param {number} [options.maxRetries] rm's own retry budget for EBUSY/ENOTEMPTY/EPERM
 * @param {number} [options.retryDelay] linear backoff step in milliseconds
 * @returns {Promise<{removed: true} | {removed: false, code: string, path: string, message: string, entries: string[] | null, truncated: boolean}>}
 *   `entries` lists paths relative to `path`, recursively, sorted and capped
 *   at LATE_WRITE_LISTING_LIMIT; `[]` means the directory was empty by the
 *   time it was listed (a transient writer), `null` means it could not be
 *   listed at all.
 */
export async function removeFixtureRoot(root, {
  rm = rmDefault, readdir = readdirDefault, maxRetries = 5, retryDelay = 200,
} = {}) {
  if (typeof root !== "string" || root.length === 0) {
    throw new TypeError("removeFixtureRoot needs the fixture root path");
  }
  try {
    await rm(root, { recursive: true, force: true, maxRetries, retryDelay });
    return { removed: true };
  } catch (error) {
    const offending = typeof error?.path === "string" && error.path.length > 0 ? error.path : root;
    let entries = null;
    let truncated = false;
    try {
      const listed = (await readdir(offending, { recursive: true })).map(String).sort();
      truncated = listed.length > LATE_WRITE_LISTING_LIMIT;
      entries = truncated ? listed.slice(0, LATE_WRITE_LISTING_LIMIT) : listed;
    } catch {
      entries = null;
    }
    return {
      removed: false,
      code: typeof error?.code === "string" ? error.code : "UNKNOWN",
      path: offending,
      message: error instanceof Error ? error.message : String(error),
      entries,
      truncated,
    };
  }
}

/**
 * The record a harness stores in its report when the root could not be
 * removed, in the shape every harness shares.
 */
export function lateWriteRecord(removal) {
  return {
    code: removal.code, path: removal.path, message: removal.message,
    entries: removal.entries, truncated: removal.truncated,
  };
}
