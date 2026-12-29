import { MOBILE_GATEWAY_RECOVERY, mobileGatewayFailureFromStderr, type MobileGatewayFailure } from "./daemon-mobile-gateway-failure.ts";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { execFile, spawn, type ChildProcess, type SpawnOptions } from "node:child_process";
import { promisify } from "node:util";
import { callDaemonTarget, localDaemonTarget, socketPath } from "./coven-daemon.ts";
import {
  covenLaunchCommand,
  covenWrapperSpawnEnv,
  type CovenLaunchCommand,
} from "./coven-bin.ts";
import { covenCliMissingError, isMissingExecutableError } from "./coven-spawn-error.ts";
import { harnessSpawnEnv } from "./harness-spawn-env.ts";
import { covenHomePath } from "./coven-home.ts";
import { waitForDaemonReadiness } from "./daemon-readiness.ts";
import { sanitizeAboutDiagnosticText } from "./about-diagnostics.ts";
import {
  assessDaemonStartupCompatibility,
  type DaemonStartupCompatibility,
  type DaemonStartupHealth,
} from "./daemon-startup-contract.ts";
import { RuntimeStartupCoordinator } from "./runtime-startup-throttle.ts";
import {
  beginDaemonLifecycleOperation,
  type DaemonLifecycleOperationHandle,
} from "./server/daemon-lifecycle-owner.ts";
import {
  runDaemonMutation,
  type DaemonMutationKind,
  type DaemonMutationRefusal,
} from "./server/daemon-mutation-owner.ts";
import {
  inspectDaemonAddress,
  reportsDaemonAddressInUse,
  type DaemonAddressOccupancy,
} from "./daemon-socket-occupancy.ts";
import {
  createDaemonDiagnosticContext,
  diagnosticError,
  recordDaemonDiagnosticEvent,
  type DaemonDiagnosticContext,
} from "./server/daemon-diagnostics.ts";
import {
  clearDaemonServiceConflictCache,
  daemonServiceRunning,
  findDaemonServiceManager,
  kickstartDaemonService,
  type DaemonServiceManager,
  type DaemonServiceTarget,
  type LaunchctlResult,
} from "./daemon-service-manager.ts";

/** The daemon Cave talks to — a service owns it only if it serves these. */
export function localDaemonServiceTarget(): DaemonServiceTarget {
  return { covenHome: covenHomePath(), socket: socketPath() };
}

export type DaemonStartResult =
  | {
    ok: true;
    alreadyRunning: true;
    readinessAttempts: number;
    elapsedMs: number;
    launchMode: "none";
    /**
     * A daemon is serving while the OS service that should own it is not
     * running — something else (usually an earlier Cave launch) holds the serve
     * lock. Restart hands the daemon back to the service (#5730).
     */
    serviceConflict?: { label: string };
  }
  | {
    ok: true;
    alreadyRunning: false;
    readinessAttempts: number;
    elapsedMs: number;
    /** `service`: an OS service manager (launchd) started the daemon. */
    launchMode: "shell" | "direct" | "service";
    runner: "still-running" | "exited";
    stdout: string;
    stderr: string;
  }
  | {
    ok: false;
    code:
      | "spawn_failed"
      | "runner_exited"
      | MobileGatewayFailure
      | "readiness_timeout"
      | "runtime_incompatible"
      | "restart_throttled"
      | "owner_unreachable"
      | "address_in_use"
      | "mutation_in_flight"
      | "duplicate_after_timeout";
    error: string;
    stdout: string;
    stderr: string;
    status: 409 | 429 | 500 | 504;
    readinessAttempts: number;
    elapsedMs: number;
    launchMode: "none" | "shell" | "direct" | "service";
    exitCode?: number | null;
    /** Present only when Cave owned a launch that failed its readiness window. */
    cleanup?: DaemonLaunchCleanup;
  };

/**
 * A failed daemon launch must not leave a retry-blocking process tree behind.
 * Deliberately omit PIDs and command lines: this crosses the API boundary.
 */
export type DaemonLaunchCleanup = {
  attempted: boolean;
  completed: boolean;
  mode: "windows-tree" | "process-group" | "child";
};

type DaemonLaunchCleanupDependencies = {
  platform?: NodeJS.Platform;
  terminateWindowsTree?: (pid: number) => Promise<boolean>;
  killProcessGroup?: (pid: number, signal: NodeJS.Signals) => void;
  waitForExit?: (child: ChildProcess, timeoutMs: number) => Promise<boolean>;
  processGroupAlive?: (pid: number) => boolean;
  waitForProcessGroupExit?: (pid: number, timeoutMs: number) => Promise<boolean>;
};

const execFileAsync = promisify(execFile);

function childExited(child: ChildProcess): boolean {
  return child.exitCode !== null || child.signalCode !== null;
}

async function waitForChildExit(child: ChildProcess, timeoutMs: number): Promise<boolean> {
  if (childExited(child)) return true;
  return new Promise((resolve) => {
    let settled = false;
    const settle = (value: boolean) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      child.off("close", onClose);
      child.off("error", onClose);
      resolve(value);
    };
    const onClose = () => settle(true);
    const timeout = setTimeout(() => settle(childExited(child)), timeoutMs);
    child.once("close", onClose);
    child.once("error", onClose);
  });
}

async function terminateWindowsTree(pid: number): Promise<boolean> {
  try {
    await execFileAsync("taskkill", ["/pid", String(pid), "/t", "/f"], {
      windowsHide: true,
      timeout: 2_000,
    });
    return true;
  } catch {
    return false;
  }
}

async function terminateChild(child: ChildProcess, waitForExit: (child: ChildProcess, timeoutMs: number) => Promise<boolean>) {
  try {
    child.kill("SIGTERM");
  } catch {
    return false;
  }
  return waitForExit(child, 2_000);
}

function isMissingProcess(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === "ESRCH";
}

function processGroupAlive(pid: number): boolean {
  try {
    process.kill(-pid, 0);
    return true;
  } catch (error) {
    return !isMissingProcess(error);
  }
}

async function waitForProcessGroupExit(pid: number, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (!processGroupAlive(pid)) return true;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  return !processGroupAlive(pid);
}

/**
 * Terminates only the process tree Cave started after readiness has failed a
 * final health check. Windows taskkill owns the launcher and all descendants;
 * POSIX launches use an isolated process group so a foreground shell cannot
 * strand its daemon child. This is intentionally not used for a healthy
 * daemon, even if its launcher is still foregrounded.
 */
export async function terminateDaemonLaunchTree(
  child: ChildProcess,
  dependencies: DaemonLaunchCleanupDependencies = {},
): Promise<DaemonLaunchCleanup> {
  const platform = dependencies.platform ?? process.platform;
  const waitForExit = dependencies.waitForExit ?? waitForChildExit;
  const groupAlive = dependencies.processGroupAlive ?? processGroupAlive;
  const waitForGroupExit = dependencies.waitForProcessGroupExit ?? waitForProcessGroupExit;
  const pid = child.pid;

  if (platform === "win32") {
    const completed = pid === undefined
      ? await terminateChild(child, waitForExit)
      : await (dependencies.terminateWindowsTree ?? terminateWindowsTree)(pid);
    return { attempted: true, completed, mode: pid === undefined ? "child" : "windows-tree" };
  }

  if (pid === undefined) {
    return { attempted: true, completed: await terminateChild(child, waitForExit), mode: "child" };
  }

  const killProcessGroup = dependencies.killProcessGroup ?? ((groupPid, signal) => process.kill(-groupPid, signal));
  try {
    killProcessGroup(pid, "SIGTERM");
  } catch (error) {
    // A process that disappeared between readiness and cleanup is already
    // safe. Other failures are reported as incomplete cleanup diagnostics.
    if (isMissingProcess(error)) {
      return { attempted: true, completed: true, mode: "process-group" };
    }
    return { attempted: true, completed: false, mode: "process-group" };
  }
  await waitForExit(child, 500);
  if (!groupAlive(pid)) {
    return { attempted: true, completed: true, mode: "process-group" };
  }
  try {
    killProcessGroup(pid, "SIGKILL");
  } catch (error) {
    if (!isMissingProcess(error)) {
      return { attempted: true, completed: false, mode: "process-group" };
    }
  }
  return {
    attempted: true,
    completed: await waitForGroupExit(pid, 500),
    mode: "process-group",
  };
}

type StartLocalDaemonOptions = {
  restart?: boolean;
  /** Automatic recovery fails closed when another lifecycle owner is possible. */
  automatic?: boolean;
  healthTimeoutMs?: number;
  startTimeoutMs?: number;
  readinessPollMs?: number;
  /** Test seams keep launch ownership and timeout cleanup executable. */
  probe?: () => Promise<{ ok: boolean }>;
  /** Injectable health document that still exercises compatibility assessment. */
  readHealthDocument?: () => Promise<DaemonStartupHealth | null>;
  /** Injectable address-occupancy seam for deterministic already-bound tests. */
  inspectAddress?: () => Promise<DaemonAddressOccupancy>;
  /** Injectable command seam keeps fault scenarios independent of host PATH state. */
  launchCommand?: () => { command: string; args: string[]; shell?: boolean };
  /** Injectable environment seam keeps fault scenarios independent of credential stores. */
  spawnEnvironment?: () => NodeJS.ProcessEnv;
  spawnImpl?: (command: string, args: string[], options: SpawnOptions) => ChildProcess;
  terminateLaunchTree?: (child: ChildProcess) => Promise<DaemonLaunchCleanup>;
  inspectLifecycle?: () => Promise<DaemonLifecycleInspection>;
  /** OS service that owns the daemon (launchd), if any. Tests default to none. */
  findService?: () => Promise<DaemonServiceManager | null>;
  kickstartService?: (service: DaemonServiceManager, options: { restart: boolean }) => Promise<LaunchctlResult>;
  serviceRunning?: (service: DaemonServiceManager) => Promise<boolean | null>;
  /** Stops whatever daemon serves the socket (`coven daemon stop`). */
  stopDaemon?: () => Promise<void>;
  platform?: NodeJS.Platform;
  diagnostics?: DaemonDiagnosticContext;
  /** Set by `runLocalDaemonStart`: the lifecycle record this start owns. */
  lifecycle?: DaemonLifecycleOperationHandle;
};

const WINDOWS_SHIM_LAUNCH_DIAGNOSTIC =
  "Cave could not safely resolve the Coven Windows command shim. Reinstall or update Coven, then restart Cave and try again.";

/**
 * Convert Coven discovery into a daemon command that never asks a command
 * shell to reinterpret paths or arguments. An unknown .cmd/.bat target is not
 * launchable: cmd.exe would both reintroduce the console popup and make
 * dynamic argv subject to shell parsing.
 */
export function directDaemonLaunchCommand(
  launch: CovenLaunchCommand = covenLaunchCommand(),
): { command: string; args: string[]; shell: false } {
  if (launch.unresolvedWindowsShim) {
    throw new Error(WINDOWS_SHIM_LAUNCH_DIAGNOSTIC);
  }
  return {
    command: launch.command,
    args: [...launch.fixedArgs, "daemon", "start"],
    shell: false,
  };
}

// Mirrors src-tauri/src/windows_process_job.rs.
const OUTSIDE_JOB_SENTINEL = "--coven-cave-internal-outside-job-v1";
const OUTSIDE_JOB_LAUNCHER_ENV = "COVEN_CAVE_OUTSIDE_JOB_LAUNCHER";

/**
 * On Windows, closing Cave ends every process in its job, which used to stop
 * the Coven that Chat and the terminal were still using (#7281). The desktop
 * app starts Coven outside that job, from the home folder so the service
 * doesn't hold Cave's own folder open. Anything unexpected keeps the direct
 * launch, whose errors name a missing Coven.
 */
export function outsideWindowsJobLaunch(
  launch: { command: string; args: string[] },
  env: NodeJS.ProcessEnv = process.env,
  exists: (file: string) => boolean = existsSync,
): { command: string; args: string[]; cwd?: string } {
  const launcher = env[OUTSIDE_JOB_LAUNCHER_ENV];
  if (!launcher || !path.win32.isAbsolute(launch.command)) return launch;
  if (!exists(launcher) || !exists(launch.command)) return launch;
  return { command: launcher, args: [OUTSIDE_JOB_SENTINEL, launch.command, ...launch.args], cwd: homedir() };
}

export type DaemonLifecycleInspection = {
  status: "running" | "stopped" | "stale" | "unknown";
};

export function parseDaemonLifecycleInspection(value: unknown): DaemonLifecycleInspection {
  if (!value || typeof value !== "object" || !("status" in value)) {
    return { status: "unknown" };
  }
  const status = value.status;
  return status === "running" || status === "stopped" || status === "stale"
    ? { status }
    : { status: "unknown" };
}

async function inspectDaemonLifecycle(
  diagnostics?: DaemonDiagnosticContext,
  operation?: string,
  attempt?: number,
): Promise<DaemonLifecycleInspection> {
  try {
    const { command, fixedArgs } = covenLaunchCommand();
    const { stdout } = await execFileAsync(
      command,
      [...fixedArgs, "daemon", "status", "--json"],
      {
        encoding: "utf8",
        env: covenWrapperSpawnEnv({
          ...harnessSpawnEnv(),
          ...(diagnostics ? {
            COVEN_CAVE_CORRELATION_ID: diagnostics.correlationId,
            COVEN_CAVE_DIAGNOSTIC_GENERATION: String(diagnostics.generation),
            ...(operation != null ? { COVEN_CAVE_DIAGNOSTIC_OPERATION: operation } : {}),
            ...(attempt != null ? { COVEN_CAVE_DIAGNOSTIC_ATTEMPT: String(attempt) } : {}),
          } : {}),
        }),
        // A cold launch on a slow machine can take several seconds to run the
        // CLI. Giving up early defers a start nobody else will make (#7281).
        timeout: 10_000,
        windowsHide: true,
      },
    );
    return parseDaemonLifecycleInspection(JSON.parse(stdout));
  } catch {
    return { status: "unknown" };
  }
}

async function stopLocalDaemon(): Promise<void> {
  const { command, fixedArgs } = covenLaunchCommand();
  await execFileAsync(command, [...fixedArgs, "daemon", "stop"], {
    encoding: "utf8",
    env: covenWrapperSpawnEnv(harnessSpawnEnv()),
    timeout: 10_000,
    windowsHide: true,
  });
}

// The Next server's own runtime settings. A daemon launched from Cave used to
// inherit them wholesale (PORT=3020, NODE_ENV=production, NEXT_DEPLOYMENT_ID,
// TURBOPACK, npm lifecycle vars), and every harness session it started then
// inherited them in turn — a dev server an agent starts would bind Cave's port
// (#5730).
// Package-manager lifecycle state mirrors server.ts's PTY boundary
// (NODE_ENV, INIT_CWD, PNPM_SCRIPT_SRC_DIR, the lowercase npm_* namespace);
// a user's own exported NPM_CONFIG_* stays.
const SERVER_RUNTIME_ENV_KEYS = new Set([
  "PORT",
  "HOSTNAME",
  "NODE_ENV",
  "TURBOPACK",
  "INIT_CWD",
  "PNPM_SCRIPT_SRC_DIR",
  OUTSIDE_JOB_LAUNCHER_ENV,
]);
const SERVER_RUNTIME_ENV_PREFIXES = ["NEXT_", "__NEXT", "npm_"];

/** The daemon's launch environment, minus the Cave server's runtime settings. */
export function daemonLaunchEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const out: Record<string, string | undefined> = {};
  for (const [key, value] of Object.entries(env)) {
    if (SERVER_RUNTIME_ENV_KEYS.has(key)) continue;
    if (SERVER_RUNTIME_ENV_PREFIXES.some((prefix) => key.startsWith(prefix))) continue;
    out[key] = value;
  }
  // Next's type augmentation marks NODE_ENV required; dropping it is the point.
  return out as NodeJS.ProcessEnv;
}

/**
 * Process output can contain local paths, npm configuration, and credentials.
 * Keep the bounded, structured launch result useful without turning a failed
 * start into a diagnostics exfiltration path.
 */
export function sanitizeDaemonStartDiagnostic(value: string): string {
  return sanitizeAboutDiagnosticText(value);
}

const daemonStartCoordinator = new RuntimeStartupCoordinator<DaemonStartResult>();
export type DaemonStartOperation = {
  diagnostics: DaemonDiagnosticContext;
  result: Promise<DaemonStartResult>;
};

function hasTestSeam(options: StartLocalDaemonOptions): boolean {
  return Boolean(
    options.probe
    || options.readHealthDocument
    || options.spawnImpl
    || options.terminateLaunchTree
    || options.inspectAddress
    || options.launchCommand
    || options.spawnEnvironment
    || options.findService
    || options.kickstartService
    || options.platform,
  );
}

/**
 * One next step for an address someone else already holds. Deliberately names
 * no socket path, PID, or command line: this crosses the API boundary, and the
 * diagnostics sanitizer would redact a home-relative path into uselessness
 * anyway.
 */
const ADDRESS_IN_USE_DIAGNOSTIC =
  "Another process is already using the local Coven daemon address. Stop that process, or restart Cave so it can reconnect, then try again.";

export function startLocalDaemonOperation(
  options: StartLocalDaemonOptions = {},
): DaemonStartOperation {
  const diagnostics = options.diagnostics ?? createDaemonDiagnosticContext();
  if (hasTestSeam(options)) {
    return {
      diagnostics,
      // A test that does not model a service manager must never find (and
      // kick) the real launchd job on the machine running the suite.
      result: runLocalDaemonStart({
        findService: async () => null,
        ...options,
        diagnostics,
      }),
    };
  }
  const kind: DaemonMutationKind = options.automatic ? "recovery" : options.restart ? "restart" : "start";
  const refusedResult = (refusal: DaemonMutationRefusal): DaemonStartResult => {
    const result: DaemonStartResult = {
      ok: false,
      code: refusal.code,
      error: refusal.code === "mutation_in_flight"
        ? `Cave is already ${MUTATION_PROGRESS_COPY[refusal.inFlight]} the daemon. Wait for that to finish, then try again.`
        : `Cave's last attempt to ${refusal.previous === "restart" ? "restart" : "start"} the daemon timed out and may still be finishing. Try again in ${Math.ceil(refusal.retryAfterMs / 1_000)} seconds.`,
      stdout: "",
      stderr: "",
      status: 409,
      readinessAttempts: 0,
      elapsedMs: 0,
      launchMode: "none",
    };
    recordDaemonDiagnosticEvent(diagnostics, {
      component: "next",
      operation: options.automatic ? "daemon-recovery" : "daemon-start",
      phase: "admission",
      outcome: "deferred",
      process: { pid: process.pid },
      endpoint: { kind: "local-socket", classification: refusal.code },
      error: diagnosticError(result.error, result.code),
    });
    return result;
  };
  const result = runDaemonMutation<DaemonStartResult>({
    kind,
    run: () => runAdmittedLocalDaemonStart({ ...options, diagnostics }),
    outcome: (started) => (started.ok ? "ok" : started.code),
    probeReady: () => localDaemonReadyNow(diagnostics),
    reconciled: () => ({
      ok: true,
      alreadyRunning: true,
      readinessAttempts: 1,
      elapsedMs: 0,
      launchMode: "none",
    }),
    refused: refusedResult,
  });
  return { diagnostics, result };
}

const MUTATION_PROGRESS_COPY: Record<DaemonMutationKind, string> = {
  start: "starting",
  recovery: "recovering",
  restart: "restarting",
};

/**
 * Health proof for the mutation owner's reconcile step: a daemon that became
 * ready after its start timed out settles that start instead of replaying it.
 */
async function localDaemonReadyNow(diagnostics: DaemonDiagnosticContext): Promise<boolean> {
  const response = await callDaemonTarget<DaemonStartupHealth>(localDaemonTarget(), {
    path: "/api/v1/health",
    timeoutMs: 1_500,
    retryTransportFailure: false,
    diagnostics,
    diagnosticOperation: "daemon-mutation-reconcile",
  });
  return Boolean(response.ok && response.data && assessDaemonStartupCompatibility(response.data).ok);
}

/** The bounded restart lane: crash-loop protection around one admitted start. */
function runAdmittedLocalDaemonStart(options: StartLocalDaemonOptions & { diagnostics: DaemonDiagnosticContext }) {
  const { diagnostics } = options;
  return daemonStartCoordinator.run(
    () => runLocalDaemonStart(options),
    (retryAfterMs) => {
      const throttledResult: DaemonStartResult = {
        ok: false,
        code: "restart_throttled",
        error: `Cave paused repeated daemon restarts. Try again in ${Math.ceil(retryAfterMs / 1_000)} seconds.`,
        stdout: "",
        stderr: "",
        status: 429,
        readinessAttempts: 0,
        elapsedMs: 0,
        launchMode: "none",
      };
      recordDaemonDiagnosticEvent(diagnostics, {
        component: "next",
        operation: options.automatic ? "daemon-recovery" : "daemon-start",
        phase: "admission",
        outcome: "deferred",
        process: { pid: process.pid },
        endpoint: { kind: "local-socket", classification: "restart-throttled" },
        error: diagnosticError(throttledResult.error, throttledResult.code),
      });
      return throttledResult;
    },
    (operationResult) => operationResult.ok,
  );
}

export function startLocalDaemon(
  options: StartLocalDaemonOptions = {},
): Promise<DaemonStartResult> {
  return startLocalDaemonOperation(options).result;
}

async function runLocalDaemonStart(
  options: StartLocalDaemonOptions,
): Promise<DaemonStartResult> {
  const diagnostics = options.diagnostics ?? createDaemonDiagnosticContext();
  const operation = options.automatic ? "daemon-recovery" : "daemon-start";
  const startedAt = Date.now();
  // The lifecycle owner projects `starting`/`recovering` from this record
  // while the start runs, so a status poll never reads a daemon that is
  // booting as `stopped` (#6298).
  const lifecycleOperation = beginDaemonLifecycleOperation(
    options.automatic ? "recovery" : options.restart ? "restart" : "start",
  );
  recordDaemonDiagnosticEvent(diagnostics, {
    component: "next",
    operation,
    phase: "startup",
    outcome: "started",
    process: { pid: process.pid },
    endpoint: { kind: "local-socket", classification: "local-daemon" },
  });
  try {
    const result = await runLocalDaemonStartCore({ ...options, diagnostics, lifecycle: lifecycleOperation });
    recordDaemonDiagnosticEvent(diagnostics, {
      component: "next",
      operation,
      phase: "startup",
      durationMs: Date.now() - startedAt,
      outcome: result.ok ? "succeeded" : result.code === "readiness_timeout"
        ? "timed-out"
        : result.code === "owner_unreachable" || result.code === "restart_throttled"
          ? "deferred"
          : "failed",
      process: { pid: process.pid },
      endpoint: {
        kind: "local-socket",
        classification: result.ok
          ? result.alreadyRunning ? "already-running" : "ready"
          : result.code,
        status: result.ok ? 200 : result.status,
      },
      error: result.ok ? null : diagnosticError(result.error, result.code),
    });
    return result;
  } catch (error) {
    recordDaemonDiagnosticEvent(diagnostics, {
      component: "next",
      operation,
      phase: "startup",
      durationMs: Date.now() - startedAt,
      outcome: "failed",
      process: { pid: process.pid },
      endpoint: { kind: "local-socket", classification: "unexpected-error" },
      error: diagnosticError(error, "unexpected-error"),
    });
    throw error;
  } finally {
    lifecycleOperation.end();
  }
}

async function runLocalDaemonStartCore({
  restart: restartRequested = false,
  automatic = false,
  healthTimeoutMs = 1500,
  startTimeoutMs = 8000,
  readinessPollMs = 250,
  probe: probeOverride,
  readHealthDocument: readHealthDocumentOverride,
  inspectAddress = () => inspectDaemonAddress({ socketPath: socketPath() }),
  launchCommand = directDaemonLaunchCommand,
  spawnEnvironment = harnessSpawnEnv,
  spawnImpl = spawn,
  terminateLaunchTree = terminateDaemonLaunchTree,
  inspectLifecycle,
  findService = () => findDaemonServiceManager({ expected: localDaemonServiceTarget() }),
  kickstartService = (service, options) => kickstartDaemonService(service, options),
  serviceRunning = (service) => daemonServiceRunning(service),
  stopDaemon = stopLocalDaemon,
  platform = process.platform,
  diagnostics = createDaemonDiagnosticContext(),
  lifecycle,
}: StartLocalDaemonOptions = {}): Promise<DaemonStartResult> {
  // The lifecycle preflight below is the whole point of the automatic path, and
  // `restart` skips it. Both flags arrive from a request body, so an automatic
  // request never restarts — otherwise `{automatic, restart}` spawns a competing
  // daemon against a live owner.
  const restart = automatic ? false : restartRequested;
  const compatibilityState: { current: DaemonStartupCompatibility | null } = { current: null };
  const currentCompatibility = (): DaemonStartupCompatibility | null => compatibilityState.current;
  const readHealthDocument = readHealthDocumentOverride ?? (async () => {
    const response = await callDaemonTarget<DaemonStartupHealth>(localDaemonTarget(), {
      path: "/api/v1/health",
      timeoutMs: healthTimeoutMs,
      retryTransportFailure: false,
      diagnostics,
      diagnosticOperation: automatic ? "daemon-recovery-health" : "daemon-start-health",
    });
    return response.ok && response.data ? response.data : null;
  });
  const probe = probeOverride ?? (async () => {
    const health = await readHealthDocument();
    if (!health) return { ok: false };
    compatibilityState.current = assessDaemonStartupCompatibility(health);
    return { ok: compatibilityState.current.ok };
  });
  const startedAt = Date.now();
  // One lookup per start: reading LaunchAgents and asking launchctl is cheap
  // but not free, and every branch below agrees on the same answer.
  let serviceLookup: Promise<DaemonServiceManager | null> | null = null;
  const service = () => (serviceLookup ??= findService().catch(() => null));
  const alreadyRunning = async (readinessAttempts: number): Promise<DaemonStartResult> => {
    let serviceConflict: { label: string } | null = null;
    const owner = await service();
    if (owner && (await serviceRunning(owner).catch(() => null)) === false) {
      serviceConflict = { label: owner.label };
    }
    return {
      ok: true,
      alreadyRunning: true,
      readinessAttempts,
      elapsedMs: Date.now() - startedAt,
      launchMode: "none",
      ...(serviceConflict ? { serviceConflict } : {}),
    };
  };
  async function startThroughService(owner: DaemonServiceManager): Promise<DaemonStartResult> {
    const baseAttempts = restart ? 0 : 1;
    // A restart while the service's job is not running means another daemon
    // holds the serve lock. Stop it first, or the service's fresh instance just
    // exits on the lock again. This is how Restart hands a displaced daemon
    // back to its service.
    if (restart && (await serviceRunning(owner).catch(() => null)) === false) {
      lifecycle?.phase("stopping");
      try {
        await stopDaemon().catch(() => undefined);
      } finally {
        lifecycle?.phase(null);
      }
    }
    // Whatever happens next, the cached "who owns the daemon" reading is stale.
    clearDaemonServiceConflictCache();
    const kicked = await kickstartService(owner, { restart }).catch((error: unknown) => ({
      code: 1,
      stdout: "",
      stderr: error instanceof Error ? error.message : String(error),
    }));
    if (kicked.code !== 0) {
      return {
        ok: false,
        code: "spawn_failed",
        error: sanitizeDaemonStartDiagnostic(
          `Cave asked launchd to start Coven's system service (${owner.label}) and it refused: ${kicked.stderr.trim() || kicked.stdout.trim() || `exit ${kicked.code}`}`,
        ),
        stdout: sanitizeDaemonStartDiagnostic(kicked.stdout),
        stderr: sanitizeDaemonStartDiagnostic(kicked.stderr),
        status: 500,
        readinessAttempts: baseAttempts,
        elapsedMs: Date.now() - startedAt,
        launchMode: "service",
      };
    }
    const readiness = await waitForDaemonReadiness({
      probe,
      timeoutMs: startTimeoutMs,
      pollMs: readinessPollMs,
      runnerExitGraceMs: startTimeoutMs,
      // launchctl returns once the job is asked to start; health is the only
      // authority for the whole deadline.
      runnerExited: () => true,
    });
    if (readiness.ready || (await probe()).ok) {
      return {
        ok: true,
        alreadyRunning: false,
        readinessAttempts: baseAttempts + readiness.attempts,
        elapsedMs: Date.now() - startedAt,
        launchMode: "service",
        runner: "exited",
        stdout: sanitizeDaemonStartDiagnostic(kicked.stdout),
        stderr: sanitizeDaemonStartDiagnostic(kicked.stderr),
      };
    }
    const compatibility = currentCompatibility();
    if (compatibility && !compatibility.ok) {
      return {
        ok: false,
        code: "runtime_incompatible",
        error: compatibility.diagnostic,
        stdout: "",
        stderr: "",
        status: 409,
        readinessAttempts: baseAttempts + readiness.attempts + 1,
        elapsedMs: Date.now() - startedAt,
        launchMode: "service",
      };
    }
    return {
      ok: false,
      code: "readiness_timeout",
      error: `Coven's system service (${owner.label}) did not become ready. Check \`launchctl print ${owner.target}\` and the daemon's error log.`,
      stdout: "",
      stderr: "",
      status: 504,
      readinessAttempts: baseAttempts + readiness.attempts + 1,
      elapsedMs: Date.now() - startedAt,
      launchMode: "service",
    };
  }

  if (!restart) {
    const initialProbe = await probe();
    const compatibility = currentCompatibility();
    if (compatibility && !compatibility.ok) {
      return {
        ok: false,
        code: "runtime_incompatible",
        error: compatibility.diagnostic,
        stdout: "",
        stderr: "",
        status: 409,
        readinessAttempts: 1,
        elapsedMs: Date.now() - startedAt,
        launchMode: "none",
      };
    }
    if (initialProbe.ok) {
      return alreadyRunning(1);
    }
  }

  // An OS service owns the daemon: hand the start to it rather than racing it
  // for the serve lock with a daemon of Cave's own (#5730). This comes before
  // the lifecycle and address preflights: those read Cave's own view (a CLI
  // that may be shadowed, an address the service itself may hold) and would
  // otherwise refuse without ever asking the actual owner to start.
  const owner = await service();
  if (owner) {
    return startThroughService(owner);
  }

  if (automatic && !restart) {
    const lifecycle = await (inspectLifecycle ?? (() => inspectDaemonLifecycle(diagnostics, automatic ? "daemon-recovery" : "daemon-start", 1)))();
    if (lifecycle.status === "running") {
      return alreadyRunning(2);
    }
    if (lifecycle.status !== "stopped") {
      return {
        ok: false,
        code: "owner_unreachable",
        error: lifecycle.status === "stale"
          ? "daemon owner is still running but health is unavailable; automatic recovery deferred"
          : "daemon lifecycle could not be confirmed; automatic recovery deferred",
        stdout: "",
        stderr: "",
        status: 409,
        readinessAttempts: 2,
        elapsedMs: Date.now() - startedAt,
        launchMode: "none",
      };
    }
  }

  // Reaching here without `restart` means the health probe already failed, so
  // an address that is nonetheless bound belongs to something Cave cannot
  // adopt. Spawning against it produces a launcher that dies on its own bind
  // and a diagnostic that names neither cause nor next step, so refuse by name
  // instead. `restart` skips this deliberately: the address it would find
  // occupied is the very daemon the caller asked to replace.
  if (!restart) {
    const occupancy = await inspectAddress();
    if (occupancy === "occupied") {
      return {
        ok: false,
        code: "address_in_use",
        error: ADDRESS_IN_USE_DIAGNOSTIC,
        stdout: "",
        stderr: "",
        status: 409,
        readinessAttempts: automatic ? 2 : 1,
        elapsedMs: Date.now() - startedAt,
        launchMode: "none",
      };
    }
  }

  const launchMode = "direct";
  let launch: ReturnType<NonNullable<StartLocalDaemonOptions["launchCommand"]>>;
  try {
    launch = launchCommand();
    if (launch.shell) {
      throw new Error(WINDOWS_SHIM_LAUNCH_DIAGNOSTIC);
    }
  } catch (error) {
    return {
      ok: false,
      code: "spawn_failed",
      error: sanitizeDaemonStartDiagnostic(
        error instanceof Error ? error.message : WINDOWS_SHIM_LAUNCH_DIAGNOSTIC,
      ),
      stdout: "",
      stderr: "",
      status: 500,
      readinessAttempts: restart ? 0 : automatic ? 2 : 1,
      elapsedMs: Date.now() - startedAt,
      launchMode,
    };
  }
  const spawnEnv = spawnEnvironment();
  const { command, args, cwd } = platform === "win32"
    ? outsideWindowsJobLaunch(launch)
    : { ...launch, cwd: undefined };
  const child = spawnImpl(command, args, {
    cwd,
    stdio: ["ignore", "pipe", "pipe"],
    // POSIX uses an owned process group so timeout cleanup cannot strand a
    // foreground launcher's daemon descendant. Windows owns its launch tree via
    // taskkill /T instead, where detached process groups do not provide this.
    detached: platform !== "win32",
    // The daemon must never hold scoped vault secrets: daemon-launched
    // sessions would inherit them wholesale. Scoped keys flow only through
    // Cave's own per-familiar spawn path (cave-4nu6).
    env: covenWrapperSpawnEnv({
      ...daemonLaunchEnv(spawnEnv),
      COVEN_CAVE_CORRELATION_ID: diagnostics.correlationId,
      COVEN_CAVE_DIAGNOSTIC_GENERATION: String(diagnostics.generation),
      COVEN_CAVE_DIAGNOSTIC_OPERATION: automatic ? "daemon-recovery" : "daemon-start",
      COVEN_CAVE_DIAGNOSTIC_ATTEMPT: "1",
    }, platform),
    shell: false,
    windowsHide: true,
  });
  let stdout = "";
  let stderr = "";
  let exitCode: number | null | undefined;
  let spawnError: Error | null = null;
  child.stdout?.on("data", (d) => (stdout += d.toString()));
  child.stderr?.on("data", (d) => (stderr += d.toString()));
  child.on("close", (code) => { exitCode = code; });
  child.on("error", (error) => { spawnError = error; });
  // TypeScript's control-flow analysis cannot observe event-callback writes
  // across an await. Read through a closure so the post-readiness state keeps
  // its declared Error | null shape.
  const launchError = () => spawnError;

  const readiness = await waitForDaemonReadiness({
    probe,
    timeoutMs: startTimeoutMs,
    pollMs: readinessPollMs,
    // `coven daemon start` deliberately exits after handing its detached
    // service to the OS. Under a cold first-run filesystem, that service can
    // take longer than the old 1.5 s launcher grace to publish its socket.
    // Health—not the short-lived launcher—is the authority for the entire
    // startup deadline.
    runnerExitGraceMs: startTimeoutMs,
    runnerExited: () => spawnError !== null || exitCode !== undefined,
    // A missing or non-executable binary never handed anything to the OS;
    // waiting out the deadline would only delay the named failure.
    runnerFailed: () => spawnError !== null,
  });
  if (readiness.ready) {
    return {
      ok: true,
      alreadyRunning: false,
      readinessAttempts: readiness.attempts,
      elapsedMs: Date.now() - startedAt,
      launchMode,
      runner: readiness.runnerExited ? "exited" : "still-running",
      stdout: sanitizeDaemonStartDiagnostic(stdout),
      stderr: sanitizeDaemonStartDiagnostic(stderr),
    };
  }
  const compatibility = currentCompatibility();
  if (compatibility && !compatibility.ok) {
    const cleanup = await terminateLaunchTree(child);
    return {
      ok: false,
      code: "runtime_incompatible",
      error: compatibility.diagnostic,
      stdout: sanitizeDaemonStartDiagnostic(stdout),
      stderr: sanitizeDaemonStartDiagnostic(stderr),
      status: 409,
      readinessAttempts: readiness.attempts,
      elapsedMs: Date.now() - startedAt,
      launchMode,
      cleanup,
    };
  }
  const error = launchError();
  if (error) {
    if (isMissingExecutableError(error)) {
      const missing = covenCliMissingError();
      return {
        ok: false, code: "spawn_failed", error: sanitizeDaemonStartDiagnostic(missing.error),
        stdout: sanitizeDaemonStartDiagnostic(stdout), stderr: sanitizeDaemonStartDiagnostic(stderr),
        status: 500, readinessAttempts: readiness.attempts, elapsedMs: Date.now() - startedAt, launchMode,
      };
    }
    return {
      ok: false, code: "spawn_failed", error: sanitizeDaemonStartDiagnostic(error.message),
      stdout: sanitizeDaemonStartDiagnostic(stdout), stderr: sanitizeDaemonStartDiagnostic(stderr),
      status: 500, readinessAttempts: readiness.attempts, elapsedMs: Date.now() - startedAt, launchMode,
    };
  }
  // waitForDaemonReadiness has already made its deadline probe. Recheck once
  // immediately before cleanup so a just-published healthy daemon is never
  // terminated merely because its foreground launcher has exited or remains
  // attached. If this final probe is still unhealthy, clean up the owned tree
  // even when the launcher reported an early exit: an escaped descendant is
  // not allowed to survive an unsuccessful launch.
  if ((await probe()).ok) {
    return {
      ok: true,
      alreadyRunning: false,
      readinessAttempts: readiness.attempts + 1,
      elapsedMs: Date.now() - startedAt,
      launchMode,
      runner: exitCode === undefined ? "still-running" : "exited",
      stdout: sanitizeDaemonStartDiagnostic(stdout),
      stderr: sanitizeDaemonStartDiagnostic(stderr),
    };
  }
  // Capture this before cleanup. The owned-tree terminator deliberately
  // causes the child to close (often with a null code after SIGTERM); that is
  // evidence that cleanup worked, not that the launcher exited before its
  // readiness deadline.
  const runnerExitedBeforeCleanup = exitCode !== undefined;
  const gatewayFailure = runnerExitedBeforeCleanup ? mobileGatewayFailureFromStderr(stderr) : undefined;
  const cleanup = await terminateLaunchTree(child);
  // The preflight above cannot close the window between its probe and the
  // daemon's bind, and it never runs at all for `restart`. When the launcher
  // itself blames the address, that is a better answer than the exit it caused:
  // "the launcher exited" describes the symptom, this describes the cause.
  if (!gatewayFailure && reportsDaemonAddressInUse(stdout, stderr)) {
    return {
      ok: false,
      code: "address_in_use",
      error: ADDRESS_IN_USE_DIAGNOSTIC,
      stdout: sanitizeDaemonStartDiagnostic(stdout),
      stderr: sanitizeDaemonStartDiagnostic(stderr),
      status: 409,
      readinessAttempts: readiness.attempts + 1,
      elapsedMs: Date.now() - startedAt,
      launchMode,
      exitCode,
      cleanup,
    };
  }
  if (runnerExitedBeforeCleanup) {
    return {
      ok: false,
      code: gatewayFailure ?? "runner_exited",
      error: gatewayFailure ? MOBILE_GATEWAY_RECOVERY[gatewayFailure] : "daemon launcher exited before health became ready",
      stdout: sanitizeDaemonStartDiagnostic(stdout), stderr: sanitizeDaemonStartDiagnostic(stderr),
      status: 500, readinessAttempts: readiness.attempts + 1, elapsedMs: Date.now() - startedAt, launchMode, exitCode, cleanup,
    };
  }
  return {
    ok: false, code: "readiness_timeout", error: "daemon readiness timed out",
    stdout: sanitizeDaemonStartDiagnostic(stdout), stderr: sanitizeDaemonStartDiagnostic(stderr),
    status: 504, readinessAttempts: readiness.attempts + 1, elapsedMs: Date.now() - startedAt, launchMode, cleanup,
  };
}
