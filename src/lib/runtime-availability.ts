import { accessSync, constants, statSync } from "node:fs";
import path from "node:path";
import { harnessSpawnEnv } from "./harness-spawn-env.ts";

/**
 * Shared native-chat runtime availability contract (#3856).
 *
 * The chat send route spawns one of five local launch vehicles directly:
 * `coven run` (the default for codex/claude/…), or the copilot / grok /
 * hermes / opencode CLIs. "Available" here means one thing only: the EXACT
 * command the route is about to hand to `spawn()`, resolved inside the EXACT
 * environment that spawn will receive, points at a real launchable file.
 *
 * The evaluation is bounded and passive — filesystem metadata and permission
 * checks only. It never spawns a process, never prompts, and never touches the
 * user's message, so it is safe to run before every chat turn.
 * Authentication/provider health is deliberately out of scope: a runner that
 * launches but is signed out is "ready" here and must fail through its own
 * real output.
 */

export type DirectRunnerId =
  | "coven"
  | "codex"
  | "copilot"
  | "grok"
  | "hermes"
  | "opencode"
  | "openclaw";
/** A runtime launched by Coven rather than handed directly to Node's spawn. */
export type CovenBackedRunnerId = "claude";
export type RuntimeRunnerId = DirectRunnerId | CovenBackedRunnerId;

export type RuntimeAvailabilityState =
  | "ready"
  | "missing"
  | "unlaunchable"
  | "probe_failed"
  | "unsupported_runtime";

export const RUNTIME_AVAILABILITY_ERROR_CODES = {
  missing: "runtime_missing",
  unlaunchable: "runtime_unlaunchable",
  probe_failed: "runtime_probe_failed",
  unsupported_runtime: "runtime_unsupported",
  process_failed: "runtime_process_failed",
  /** Coven-backed launches distinguish an absent outer launcher from an
   * absent harness resolved by that launcher. */
  coven_missing: "runtime_coven_missing",
  claude_missing: "runtime_claude_missing",
} as const;

export type RuntimeAvailabilityErrorCode =
  (typeof RUNTIME_AVAILABILITY_ERROR_CODES)[keyof typeof RUNTIME_AVAILABILITY_ERROR_CODES];

export type RuntimeAvailability =
  | {
      state: "ready";
      runner: RuntimeRunnerId;
      /** Where the spawn command resolved. Diagnostic only — the spawn keeps
       * using the original command so resolution and launch cannot drift. */
      resolvedPath: string;
    }
  | {
      state: Exclude<RuntimeAvailabilityState, "ready">;
      runner: RuntimeRunnerId;
      code: RuntimeAvailabilityErrorCode;
      message: string;
      /** Present when a composite launch names the layer that failed. */
      component?: "coven" | "adapter";
    };

/** Wire-safe shape for status surfaces: state plus remediation copy, without
 * the resolved local filesystem path. */
export type RuntimeAvailabilitySummary =
  | { state: "ready" }
  | {
      state: Exclude<RuntimeAvailabilityState, "ready">;
      code: RuntimeAvailabilityErrorCode;
      message: string;
      /**
       * Which layer of a composite launch failed. Most direct runners leave
       * this unset; Codex routes through Coven and names the failing layer.
       */
      component?: "coven" | "adapter";
    };

export function summarizeRuntimeAvailability(
  availability: RuntimeAvailability,
): RuntimeAvailabilitySummary {
  if (availability.state === "ready") return { state: "ready" };
  return {
    state: availability.state,
    code: availability.code,
    message: availability.message,
    ...(availability.component ? { component: availability.component } : {}),
  };
}

/** Legacy injectable seam for filesystem simulations. The production probe
 * uses richer candidate inspection so POSIX execute permissions are checked. */
export type StatFileFn = (candidate: string) => boolean;

/** True when a fixed, non-executable argv artifact is readable by the child.
 * A Windows npm shim becomes `node <entry.js>`, so the entry must remain
 * readable in addition to the Node host being launchable. */
export type ReadableFileFn = (candidate: string) => boolean;

export type RuntimeAvailabilityProbe = {
  runner: RuntimeRunnerId;
  /** The exact executable that will be passed to `spawn()`. */
  command: string;
  /** The exact environment object the spawn will receive. */
  env: Record<string, string | undefined>;
  /** Spawn cwd. Relative PATH entries resolve from this directory. */
  cwd?: string;
  /** Coven/Grok launch resolution found a Windows shim it could not safely
   * convert into a runnable command (`CovenLaunchCommand.unresolvedWindowsShim`). */
  unresolvedWindowsShim?: boolean;
  /** Launch resolution itself could not complete (for example, a PATH entry
   * could not be inspected). Never collapse this into a false missing state. */
  resolutionFailed?: boolean;
  /** Files consumed by the exact launch after argv[0] starts, such as a Node
   * script resolved from an npm shim. They must still exist at preflight. */
  requiredFiles?: readonly string[];
  platform?: NodeJS.Platform;
  statFile?: StatFileFn;
  readableFile?: ReadableFileFn;
};

/** A direct Hermes plan keeps the exact command, scoped environment, and
 * working directory together for preflight, capability probing, and spawn. */
export type HermesLaunchPlan = Extract<RuntimeAvailability, { state: "ready" }> & {
  command: string;
  env: NodeJS.ProcessEnv;
  cwd: string;
};

export type HermesLaunchResolution = HermesLaunchPlan | Exclude<RuntimeAvailability, { state: "ready" }>;

export type ResolveHermesLaunchOptions = {
  familiarId?: string | null;
  env?: NodeJS.ProcessEnv;
  cwd?: string;
  platform?: NodeJS.Platform;
  statFile?: StatFileFn;
};

/** The exact two executable boundaries of `coven run claude`. */
export type CovenBackedRuntimeAvailabilityProbe = {
  runner: CovenBackedRunnerId;
  covenCommand: string;
  env: Record<string, string | undefined>;
  requiredCovenFiles?: string[];
  unresolvedCovenWindowsShim?: boolean;
  platform?: NodeJS.Platform;
  statFile?: StatFileFn;
};

// The missing-runner remediation copy is shared with the post-spawn ENOENT
// race handler in the send route so the two failure paths can never drift.
// The Coven line is additionally pinned by the chat client, which shows its
// "Open Setup" recovery when the message matches /Coven CLI not found on
// PATH/i (src/components/chat-view.test.ts).
const MISSING_RUNNER_MESSAGES: Record<RuntimeRunnerId, string> = {
  coven: "Coven CLI not found on PATH. Open Setup to install it, then try again.",
  claude:
    "Claude Code CLI not found on PATH. Install it with `npm install -g @anthropic-ai/claude-code`, then run `claude doctor`.",
  codex:
    "Codex CLI not found on PATH. Install it with `npm install -g @openai/codex`, then try again.",
  copilot:
    "copilot CLI not found on PATH. Install it with `npm install -g @github/copilot`, then try again.",
  grok: "Grok Build CLI not found on PATH. Install Grok Build, sign in with `grok`, then try again.",
  hermes: "Hermes CLI not found on PATH. Install Hermes, then try again.",
  opencode:
    "OpenCode CLI not found on PATH. Install it with `npm install -g opencode-ai`, then try again.",
  openclaw:
    "OpenClaw CLI not found on PATH. Open Setup to install it, then try again.",
};

const RUNTIME_LAUNCH_FAILED_MESSAGES: Record<DirectRunnerId, string> = {
  coven: "Coven CLI failed to start. Check its installation and try again.",
  codex: "Codex CLI failed to start. Check its installation and try again.",
  copilot: "copilot CLI failed to start. Check its installation and try again.",
  grok: "Grok Build CLI failed to start. Check its installation and try again.",
  hermes: "Hermes CLI failed to start. Check its installation and try again.",
  opencode: "OpenCode CLI failed to start. Check its installation and try again.",
  openclaw: "OpenClaw CLI failed to start. Check its installation and try again.",
};

const RUNNER_LABELS: Record<RuntimeRunnerId, string> = {
  coven: "Coven CLI",
  claude: "Claude Code CLI",
  codex: "Codex CLI",
  copilot: "copilot CLI",
  grok: "Grok Build CLI",
  hermes: "Hermes CLI",
  opencode: "OpenCode CLI",
  openclaw: "OpenClaw CLI",
};

export function missingRunnerMessage(runner: RuntimeRunnerId): string {
  return MISSING_RUNNER_MESSAGES[runner];
}

export function runtimeLaunchFailedMessage(runner: DirectRunnerId): string {
  return RUNTIME_LAUNCH_FAILED_MESSAGES[runner];
}

export function localRuntimeLaunchError(
  runner: DirectRunnerId,
  errorCode: string | undefined,
): {
  code: "runtime_missing" | "runtime_launch_failed";
  message: string;
} {
  return errorCode === "ENOENT"
    ? { code: "runtime_missing", message: missingRunnerMessage(runner) }
    : {
        code: "runtime_launch_failed",
        message: runtimeLaunchFailedMessage(runner),
      };
}

/** A process that did start but exited unsuccessfully is distinct from a
 * missing or unlaunchable CLI. Its copy is safe to surface without provider
 * output, executable paths, or scoped environment values. */
export type RuntimeProcessFailureReason = "context_exhausted" | "configuration" | "cli_arguments" | "model_feature_conflict" | "unknown";

/** Classify private process diagnostics into fixed support-safe categories.
 * Never return a matched substring: paths, options and config values stay private.
 * Auth, quota and model rejection retain their existing earlier classifiers. */
export function classifyRuntimeProcessFailure(text: unknown): RuntimeProcessFailureReason {
  if (typeof text !== "string") return "unknown";
  const bounded = text.slice(-16_384);
  if (/(?:^|\n)\s*(?:error:\s*)?Daybreak is unavailable for model [\w./-]+(?:[.!]|\s*)$/im.test(bounded)) return "model_feature_conflict";
  if (/\b(?:ran out of (?:room|space) in (?:the )?(?:model['’]s )?context window|context[_ ]length[_ ]exceeded|(?:maximum )?context (?:window|length) (?:has been |is |was )?exceeded|input exceeds (?:the )?(?:maximum )?context (?:window|length))\b/i.test(bounded)) return "context_exhausted";
  if (/(?:^|\n)\s*(?:error:\s*)?(?:error loading (?:configuration|config)\b|failed to load (?:configuration|config)\b|TOML parse error\b)/i.test(bounded)) return "configuration";
  if (/(?:^|\n)\s*(?:error:\s*)?(?:unexpected argument|unrecognized (?:option|subcommand)|unknown option)\b/i.test(bounded)) return "cli_arguments";
  return "unknown";
}

function safeRuntimeProcessFailureReason(value: unknown): RuntimeProcessFailureReason {
  return value === "context_exhausted" || value === "configuration" || value === "cli_arguments" || value === "model_feature_conflict" ? value : "unknown";
}

export function runtimeProcessFailure(
  runner: DirectRunnerId | CovenBackedRunnerId,
  options: { exitCode?: number | null; emittedDiagnostic?: boolean; reason?: RuntimeProcessFailureReason } = {},
): {
  code: typeof RUNTIME_AVAILABILITY_ERROR_CODES.process_failed;
  message: string;
} {
  if (runner === "grok") {
    return {
      code: RUNTIME_AVAILABILITY_ERROR_CODES.process_failed,
      message: "Grok Build exited before returning a response. Complete its interactive sign-in by running `grok` in a terminal, then retry.",
    };
  }
  const label = runner === "hermes" ? "Hermes" : RUNNER_LABELS[runner];
  const reason = safeRuntimeProcessFailureReason(options.reason);
  const guidance = reason === "model_feature_conflict"
    ? "Codex could not use Daybreak with the selected model. Select a Daybreak-compatible Codex model, then retry."
    : reason === "context_exhausted"
    ? `${label} reached its context limit. Start a new chat with a shorter message or less attached context.`
    : reason === "configuration"
      ? `${label}'s configuration could not be loaded. Check its local configuration in a terminal, then retry.`
      : reason === "cli_arguments"
        ? `${label} rejected its launch arguments. Check that Coven and the selected CLI versions are compatible, then retry.`
        : null;
  if (guidance) return { code: RUNTIME_AVAILABILITY_ERROR_CODES.process_failed, message: guidance };
  const exitCode =
    typeof options.exitCode === "number" && Number.isInteger(options.exitCode)
      ? ` (exit code ${options.exitCode})`
      : "";
  const diagnostic = options.emittedDiagnostic
    ? " The runtime emitted diagnostic output, which Cave withheld to protect local data."
    : " The runtime did not emit an error message.";
  return {
    code: RUNTIME_AVAILABILITY_ERROR_CODES.process_failed,
    message: `${label} exited with an error${exitCode} before returning a response.${diagnostic} Check the local runtime configuration, then try again.`,
  };
}

/**
 * Coven's stream-json `result` frame carries the harness's own failure
 * reason in `error`: a Codex `turn.failed`/`error` event message, or
 * "Codex exited with <code>: <stderr tail>". Return only the child-authored
 * part, for redacted diagnostic capture. The bare "<Runner> exited with
 * <code>" wrapper is Coven's own text and restates the exit code, so it is
 * not evidence that the runtime explained its failure.
 */
export function covenRelayedRunError(error: unknown): string | null {
  if (typeof error !== "string") return null;
  const trimmed = error.trim();
  if (!trimmed) return null;
  const wrapper = /^[\w .-]{1,40} exited with (?:-?\d+|an unknown status)(?::\s*([\s\S]*))?$/.exec(trimmed);
  if (!wrapper) return trimmed;
  return wrapper[1]?.trim() || null;
}

/**
 * A persisted, support-shareable account of the launch plan that actually
 * failed. This intentionally describes provenance without serialising local
 * paths, PATH values, prompts, credentials, or child diagnostic output.
 */
export type RuntimeLaunchDiagnostics = {
  schemaVersion: 1;
  runner: DirectRunnerId | CovenBackedRunnerId;
  failure: { kind: "process-exit"; exitCode: number | null; emittedDiagnostic: boolean; reason?: RuntimeProcessFailureReason };
  launcher?: RuntimeLaunchDiagnosticCommand;
  adapter?: RuntimeLaunchDiagnosticCommand;
  privacy: "paths-and-environment-values-redacted";
};

type RuntimeLaunchDiagnosticCommand = {
  command: string;
  availability: RuntimeAvailabilityState;
  source: "absolute-command" | "PATH" | "coven-adapter" | "unresolved";
  pathEntryIndex?: number;
  installKind?: "managed" | "node-package" | "system" | "user-local" | "custom";
};

type RuntimeLaunchDiagnosticInput = {
  /** Stable, allow-listed logical role; never derive this from a local path. */
  identity: "coven" | "codex";
  command: string;
  availability: RuntimeAvailability | null | undefined;
  env: Record<string, string | undefined>;
  source?: "coven-adapter";
};

function diagnosticInstallKind(resolvedPath: string): RuntimeLaunchDiagnosticCommand["installKind"] {
  const normalized = resolvedPath.replaceAll("\\", "/").toLowerCase();
  if (normalized.includes("/opencoven/coven-cave/toolchains/")) return "managed";
  if (normalized.includes("/node_modules/")) return "node-package";
  if (normalized.startsWith("/usr/") || normalized.startsWith("/opt/")) return "system";
  if (normalized.includes("/.local/") || normalized.includes("/appdata/")) return "user-local";
  return "custom";
}

function diagnosticCommand(
  input: RuntimeLaunchDiagnosticInput,
  platform: NodeJS.Platform,
): RuntimeLaunchDiagnosticCommand {
  const availability = input.availability;
  if (!availability || availability.state !== "ready") {
    return { command: input.identity, availability: availability?.state ?? "probe_failed", source: input.source ?? "unresolved" };
  }
  if (input.source === "coven-adapter") {
    return { command: input.identity, availability: "ready", source: "coven-adapter" };
  }
  if (isPathLike(input.command, platform)) {
    return {
      command: input.identity,
      availability: "ready",
      source: "absolute-command",
      installKind: diagnosticInstallKind(availability.resolvedPath),
    };
  }
  const pathApi = platform === "win32" ? path.win32 : path.posix;
  const resolvedDirectory = pathApi.dirname(availability.resolvedPath);
  const pathEntryIndex = pathEntries(input.env, platform).findIndex((entry) => {
    const candidateDirectory = pathApi.isAbsolute(entry)
      ? entry
      : pathApi.resolve(process.cwd(), entry);
    const normalize = (value: string) => {
      const normalized = pathApi.normalize(value);
      return platform === "win32" ? normalized.toLowerCase() : normalized;
    };
    return normalize(candidateDirectory) === normalize(resolvedDirectory);
  });
  return {
    command: input.identity,
    availability: "ready",
    source: "PATH",
    ...(pathEntryIndex >= 0 ? { pathEntryIndex } : {}),
    installKind: diagnosticInstallKind(availability.resolvedPath),
  };
}

export function runtimeLaunchDiagnostics(input: {
  runner: DirectRunnerId | CovenBackedRunnerId;
  exitCode?: number | null;
  emittedDiagnostic: boolean;
  reason?: RuntimeProcessFailureReason;
  launcher?: RuntimeLaunchDiagnosticInput;
  adapter?: RuntimeLaunchDiagnosticInput;
  platform?: NodeJS.Platform;
}): RuntimeLaunchDiagnostics {
  const platform = input.platform ?? process.platform;
  return {
    schemaVersion: 1,
    runner: input.runner,
    failure: {
      kind: "process-exit",
      exitCode: typeof input.exitCode === "number" && Number.isInteger(input.exitCode) ? input.exitCode : null,
      emittedDiagnostic: input.emittedDiagnostic,
      ...(input.reason !== undefined ? { reason: safeRuntimeProcessFailureReason(input.reason) } : {}),
    },
    ...(input.launcher ? { launcher: diagnosticCommand(input.launcher, platform) } : {}),
    ...(input.adapter ? { adapter: diagnosticCommand(input.adapter, platform) } : {}),
    privacy: "paths-and-environment-values-redacted",
  };
}

type CandidateInspection = "launchable" | "missing" | "unlaunchable";

type CommandResolution =
  | { state: "launchable"; resolvedPath: string }
  | { state: "missing" | "unlaunchable" };

type InspectCandidateFn = (candidate: string) => CandidateInspection;

function isMissingCandidateError(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException)?.code;
  return code === "ENOENT" || code === "ENOTDIR";
}

function defaultInspectCandidate(
  candidate: string,
  platform: NodeJS.Platform,
): CandidateInspection {
  try {
    // `candidate` is a host executable path resolved from the spawn env's PATH
    // at runtime, never a bundled module. Without the ignore, Turbopack treats
    // it as a specifier, globs the checkout root, and traces the whole project.
    if (!statSync(/* turbopackIgnore: true */ candidate).isFile()) return "unlaunchable";
  } catch (error) {
    if (isMissingCandidateError(error)) return "missing";
    throw error;
  }
  if (platform !== "win32") {
    try {
      accessSync(/* turbopackIgnore: true */ candidate, constants.X_OK);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException)?.code;
      if (code === "EACCES" || code === "EPERM") return "unlaunchable";
      if (isMissingCandidateError(error)) return "missing";
      throw error;
    }
  }
  return "launchable";
}

function inspectWithStatFile(candidate: string, statFile: StatFileFn): CandidateInspection {
  return statFile(candidate) ? "launchable" : "missing";
}

function defaultReadableFile(candidate: string): boolean {
  try {
    if (!statSync(/* turbopackIgnore: true */ candidate).isFile()) return false;
    accessSync(/* turbopackIgnore: true */ candidate, constants.R_OK);
    return true;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException)?.code;
    if (code === "ENOENT" || code === "ENOTDIR" || code === "EACCES" || code === "EPERM") {
      return false;
    }
    throw error;
  }
}

function pathEntries(env: Record<string, string | undefined>, platform: NodeJS.Platform): string[] {
  // Windows conventionally exposes its environment entry as `Path`. Prefer it
  // there so a copied Windows spawn environment is not accidentally shadowed
  // by a host-provided POSIX `PATH` during cross-platform resolution.
  const raw = platform === "win32"
    ? env.Path ?? env.PATH ?? env.path ?? ""
    : env.PATH ?? env.Path ?? env.path ?? "";
  const delimiter = platform === "win32" ? ";" : ":";
  // Cap the walk so a pathological PATH cannot turn the per-turn gate into
  // unbounded filesystem work.
  return raw
    .split(delimiter)
    .filter(Boolean)
    .slice(0, 512);
}

/** Candidate filenames a bare `spawn(name)` can actually launch. Windows'
 * CreateProcess only appends/starts native executables — a `.cmd`/`.bat`
 * npm shim is real on disk yet unlaunchable through a direct spawn. */
function spawnCandidates(name: string, platform: NodeJS.Platform): string[] {
  if (platform !== "win32") return [name];
  if (path.win32.extname(name)) return [name];
  return [`${name}.exe`, `${name}.com`];
}

/** Candidate filenames a PATHEXT-aware Windows shell can invoke. */
function pathExtCandidates(name: string, env: Record<string, string | undefined>): string[] {
  if (path.win32.extname(name)) return [name];
  const exts = (env.PATHEXT ?? ".COM;.EXE;.BAT;.CMD").split(";").filter(Boolean);
  const candidates = new Set<string>();
  for (const ext of exts) {
    candidates.add(`${name}${ext}`);
    // Windows filesystems are case-insensitive; the POSIX filesystems the
    // test-suite simulates win32 on are not.
    candidates.add(`${name}${ext.toLowerCase()}`);
  }
  return [...candidates];
}

/** Candidate filenames that prove a runner IS installed even though this
 * direct spawn cannot start it. A bare name diagnoses its PATHEXT shims; an
 * explicit native-executable name (`hermes.exe`) also diagnoses sibling
 * shims of its base name (`hermes.cmd`) — a `.cmd`-only install behind an
 * `.exe` spawn is unlaunchable, not missing. */
function shimOnlyCandidates(name: string, env: Record<string, string | undefined>): string[] {
  const ext = path.win32.extname(name);
  if (!ext) return pathExtCandidates(name, env);
  if (!/^\.(exe|com)$/i.test(ext)) return [name];
  return pathExtCandidates(name.slice(0, -ext.length), env);
}

function isPathLike(command: string, platform: NodeJS.Platform): boolean {
  if (command.includes("/")) return true;
  if (platform === "win32" && (command.includes("\\") || /^[A-Za-z]:/.test(command))) {
    return true;
  }
  return false;
}

function resolveCommand(
  command: string,
  env: Record<string, string | undefined>,
  platform: NodeJS.Platform,
  inspectCandidate: InspectCandidateFn,
  candidatesFor: (name: string) => string[],
  cwd: string,
): CommandResolution {
  let sawUnlaunchable = false;
  const inspect = (candidate: string): CommandResolution | null => {
    const inspection = inspectCandidate(candidate);
    if (inspection === "launchable") return { state: "launchable", resolvedPath: candidate };
    if (inspection === "unlaunchable") sawUnlaunchable = true;
    return null;
  };

  if (isPathLike(command, platform)) {
    // Launch plans only ever produce absolute path-like commands (discovered
    // binaries, process.execPath, or resolved package targets). Inspect them
    // as given.
    for (const candidate of candidatesFor(command)) {
      const resolved = inspect(candidate);
      if (resolved) return resolved;
    }
    return { state: sawUnlaunchable ? "unlaunchable" : "missing" };
  }
  const joiner = platform === "win32" ? path.win32 : path.posix;
  for (const dir of pathEntries(env, platform)) {
    for (const candidate of candidatesFor(command)) {
      // Node resolves relative PATH entries from the child's cwd, not the
      // server cwd that happened to build this availability report.
      //
      // `cwd` defaults to process.cwd(), so without the ignore Turbopack
      // globs the project root here and pulls every file at that level --
      // next.config.ts among them -- into the standalone NFT bundle. These
      // are host PATH entries probed at runtime, never module specifiers.
      const full = joiner.isAbsolute(dir)
        ? joiner.join(/* turbopackIgnore: true */ dir, candidate)
        : joiner.resolve(/* turbopackIgnore: true */ cwd, dir, candidate);
      const resolved = inspect(full);
      if (resolved) return resolved;
    }
  }
  return { state: sawUnlaunchable ? "unlaunchable" : "missing" };
}

function notReady(
  runner: RuntimeRunnerId,
  state: Exclude<RuntimeAvailabilityState, "ready">,
  message: string,
): RuntimeAvailability {
  return { state, runner, code: RUNTIME_AVAILABILITY_ERROR_CODES[state], message };
}

function unlaunchableRunnerMessage(runner: RuntimeRunnerId): string {
  return `${RUNNER_LABELS[runner]} was found but is not executable. Restore executable permissions or reinstall it, then try again.`;
}

/**
 * Classify whether the exact spawn this probe describes can start.
 *
 * - `ready`      — the spawn command resolves to a real file in the spawn env.
 * - `missing`    — nothing resolves anywhere the spawn would look.
 * - `unlaunchable` — something was found, but this launch method cannot run
 *   it (an unconverted Windows shim or `.cmd`-only install behind a direct
 *   spawn).
 * - `probe_failed` — the check itself failed (e.g. EACCES statting a PATH
 *   entry); deliberately NOT reported as "not installed".
 */
export function evaluateRuntimeAvailability(
  probe: RuntimeAvailabilityProbe,
): RuntimeAvailability {
  const { runner, command, env } = probe;
  const platform = probe.platform ?? process.platform;
  const cwd = probe.cwd ?? process.cwd();
  const inspectCandidate: InspectCandidateFn = probe.statFile
    ? (candidate) => inspectWithStatFile(candidate, probe.statFile!)
    : (candidate) => defaultInspectCandidate(candidate, platform);
  const readableFile = probe.readableFile ?? defaultReadableFile;
  const label = RUNNER_LABELS[runner];
  try {
    if (probe.resolutionFailed) {
      return notReady(
        runner,
        "probe_failed",
        `Could not verify the ${label} launch command before starting it, so this turn was not run. Check file permissions on its install location, then try again.`,
      );
    }
    if (probe.unresolvedWindowsShim) {
      return notReady(
        runner,
        "unlaunchable",
        `${label} was found as a Windows launcher shim that cannot be converted into a directly runnable command. Reinstall it so a native executable is on PATH, then try again.`,
      );
    }
    const resolved = resolveCommand(command, env, platform, inspectCandidate, (name) =>
      spawnCandidates(name, platform),
      cwd,
    );
    if (resolved.state !== "launchable") {
      if (resolved.state === "unlaunchable") {
        return notReady(runner, "unlaunchable", unlaunchableRunnerMessage(runner));
      }
      if (platform === "win32") {
        const shimOnly = resolveCommand(command, env, platform, inspectCandidate, (name) =>
          shimOnlyCandidates(name, env),
          cwd,
        );
        if (shimOnly.state === "launchable") {
          return notReady(
            runner,
            "unlaunchable",
            `${label} is installed as a Windows command shim that a direct launch cannot run. Reinstall it so a native executable is on PATH, then try again.`,
          );
        }
      }
      return notReady(runner, "missing", missingRunnerMessage(runner));
    }
    for (const requiredFile of probe.requiredFiles ?? []) {
      if (!readableFile(requiredFile)) {
        return notReady(
          runner,
          "unlaunchable",
          `${label} has a resolved launch command, but a required launch artifact is unavailable. Reinstall it, then try again.`,
        );
      }
    }
    return { state: "ready", runner, resolvedPath: resolved.resolvedPath };
  } catch {
    // Keep the message value-free: stat errors embed local filesystem paths,
    // and OpenCode diagnostics in particular must never surface them.
    return notReady(
      runner,
      "probe_failed",
      `Could not verify the ${label} launch command before starting it, so this turn was not run. Check file permissions on its install location, then try again.`,
    );
  }
}

/** Resolve Hermes's native direct launch once. An env-scoped `HERMES_BIN`
 * override is authoritative so the verified command and spawned command
 * cannot drift. Windows deliberately uses `hermes.exe`; non-native launchers
 * remain unlaunchable rather than being delegated to a shell wrapper. */
export function resolveHermesLaunch(
  options: ResolveHermesLaunchOptions = {},
): HermesLaunchResolution {
  const platform = options.platform ?? process.platform;
  const env = options.env ?? harnessSpawnEnv(options.familiarId);
  const cwd = options.cwd ?? process.cwd();
  const command =
    env.HERMES_BIN?.trim() ||
    (platform === "win32" ? "hermes.exe" : "hermes");
  const windowsExtension = platform === "win32"
    ? path.win32.extname(command).toLowerCase()
    : "";
  const availability = evaluateRuntimeAvailability({
    runner: "hermes",
    command,
    env,
    cwd,
    platform,
    statFile: options.statFile,
    unresolvedWindowsShim:
      platform === "win32" &&
      windowsExtension !== "" &&
      windowsExtension !== ".exe" &&
      windowsExtension !== ".com",
  });
  return availability.state === "ready"
    ? { ...availability, command: availability.resolvedPath, env, cwd }
    : availability;
}

function remapCovenBackedFailure(
  failure: Exclude<RuntimeAvailability, { state: "ready" }>,
  runner: CovenBackedRunnerId,
  missingCode: RuntimeAvailabilityErrorCode,
): RuntimeAvailability {
  return {
    ...failure,
    runner,
    ...(failure.state === "missing" ? { code: missingCode } : {}),
  };
}

/**
 * Verify both the outer Coven command and the Claude command that Coven will
 * resolve in the identical child environment. The check is intentionally
 * passive: no shell lookup or capability process can hide a missing Claude.
 */
export function evaluateCovenBackedRuntimeAvailability(
  probe: CovenBackedRuntimeAvailabilityProbe,
): RuntimeAvailability {
  const outer = evaluateRuntimeAvailability({
    runner: "coven",
    command: probe.covenCommand,
    env: probe.env,
    requiredFiles: probe.requiredCovenFiles,
    unresolvedWindowsShim: probe.unresolvedCovenWindowsShim,
    platform: probe.platform,
    statFile: probe.statFile,
  });
  if (outer.state !== "ready") {
    return remapCovenBackedFailure(
      outer,
      probe.runner,
      RUNTIME_AVAILABILITY_ERROR_CODES.coven_missing,
    );
  }

  const inner = evaluateRuntimeAvailability({
    runner: probe.runner,
    command: probe.runner,
    env: probe.env,
    platform: probe.platform,
    statFile: probe.statFile,
  });
  if (inner.state !== "ready") {
    return remapCovenBackedFailure(
      inner,
      probe.runner,
      RUNTIME_AVAILABILITY_ERROR_CODES.claude_missing,
    );
  }
  return inner;
}
