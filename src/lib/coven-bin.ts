// coven-bin: resolve the `coven` binary and spawn env for child processes.
//
// Why this exists: when the Tauri-bundled cave .app is launched from Finder
// or Spotlight, macOS gives it a minimal PATH (/usr/bin:/bin:/usr/sbin:/sbin).
// Interactive-only shell setup (nvm, fnm, asdf, …) isn't applied, so the
// up-to-date `coven` symlinked into ~/.nvm/versions/node/<v>/bin doesn't get
// found — and if a stale Rust-installed `coven` lives at ~/.cargo/bin (or
// /usr/local/bin) it gets picked instead, often missing flags the cave
// relies on (--stream-json, --continue, etc.) and producing cryptic clap
// errors.
//
// Strategy:
//   1. Probe a small list of well-known coven install locations in priority
//      order (nvm/fnm node bin dirs, Windows npm global shims, pnpm global,
//      bun global, homebrew, ~/.local/bin, /usr/local/bin, then ~/.cargo/bin
//      as a last resort because it tends to be the stale one).
//   2. If none exist, fall back to the user's login-shell PATH by exec-ing
//      `$SHELL -ilc 'echo $PATH'` so anything the user has in their interactive
//      profile (custom rc edits, asdf, mise, etc.) still works.
//   3. Cache the result for the lifetime of the server process.
//
// Cave call sites that execute `coven` with dynamic argv should use
// `covenLaunchCommand()` for argv[0] plus fixed args, and `covenSpawnEnv()`
// for the env option.

import { execFile, execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  scrubInheritedProcessModeEnv,
  scrubSidecarInternalEnv,
  vaultFreeDiscoveryEnv,
} from "./child-spawn-env.ts";
import { covenHomePath } from "./coven-home.ts";
import { caveHome } from "./coven-paths.ts";
import { managedNodePaths, managedNodeSpawnEnv } from "./server/managed-node-toolchain.ts";
import { loadVaultMap } from "./vault.ts";
import { isWindowsRemoteExecutablePath } from "./windows-local-path.ts";

export { scrubSidecarInternalEnv } from "./child-spawn-env.ts";
export { isWindowsRemoteExecutablePath } from "./windows-local-path.ts";

let cachedBin: string | null = null;
// The spawn-PATH caches are process-wide on purpose (#5448). The custom server
// (server.mjs) and Next's route handlers each bundle their own copy of this
// module, so module-level caches would be per copy: the server's startup
// warm-up would fill one while the routes still ran the login shell on their
// first call. One globalThis slot lets every copy share discovery.
type SpawnPathState = {
  cachedPath: string | null;
  cachedToolPath: string | null;
  // One in-flight default-options discovery shared by concurrent async
  // callers. The onboarding preflight fans out several probes at once on a
  // fresh profile; without this each one would spawn its own login shell.
  pendingPathDiscovery: Promise<string> | null;
  // Every cache invalidation advances the generation. An async discovery
  // publishes its PATH only if no invalidation happened while it ran, so a
  // discovery started before a post-install refresh can never overwrite the
  // refreshed result. The sync API is unaffected: it computes and publishes
  // within one call.
  discoveryGeneration: number;
  /**
   * The login shell's own PATH, which every composed path above starts from
   * (#5621). Each consumer used to run the probe itself — the warmed coven
   * path, the never-warmed tool path, deadline-bounded discovery, and any sync
   * caller racing the warm-up — and each run blocks for the shell's rc startup
   * (2.5-3 s measured). Keyed by the env inputs that shape the answer.
   */
  loginShell?: { key: string; value: string | null };
  /**
   * Whether a persisted answer may stand in for the probe (#5643). True for a
   * fresh process; a refresh turns it off so an install is always probed live.
   */
  persistedAllowed?: boolean;
  /** Keys whose persisted answer is being re-checked in the background. */
  revalidating?: Set<string>;
  /** Healthy NVM/FNM bin dirs per candidate list (#5621): each check runs
   *  `node` and `npm` synchronously (~0.5 s measured per list). */
  toolchains?: Map<string, string[]>;
  pendingLoginShell?: { key: string; promise: Promise<string | null> } | null;
};
const SPAWN_PATH_STATE = Symbol.for("opencoven.cave.spawnPathState");
const pathState: SpawnPathState = ((globalThis as { [SPAWN_PATH_STATE]?: SpawnPathState })[
  SPAWN_PATH_STATE
] ??= { cachedPath: null, cachedToolPath: null, pendingPathDiscovery: null, discoveryGeneration: 0 });

export type CovenLaunchCommand = {
  command: string;
  fixedArgs: string[];
  /** Resolution exceeded a bounded discovery deadline; callers must not spawn. */
  resolutionTimedOut?: true;
  // A .cmd/.bat shim was found but its target could not be proven. Callers
  // that only need a version must report it as unknown instead of asking
  // Windows to run an ambiguous batch file (or substituting another binary).
  unresolvedWindowsShim?: true;
};

export type CovenSpawnEnvOptions = {
  /** Credential-free source env used only by PATH discovery subprocesses. */
  discoveryEnv?: NodeJS.ProcessEnv;
  /** Absolute timestamp after which no new discovery subprocess may start. */
  discoveryDeadline?: number;
  /** Clock seam for absolute discovery deadlines. */
  now?: () => number;
};

type DiscoveryOptions = {
  env: NodeJS.ProcessEnv;
  deadline?: number;
  now: () => number;
};

function discoveryOptions(options: CovenSpawnEnvOptions = {}): DiscoveryOptions {
  return {
    env: options.discoveryEnv ??
      vaultFreeDiscoveryEnv(process.env, loadVaultMap(true)),
    deadline: options.discoveryDeadline,
    now: options.now ?? Date.now,
  };
}

function remainingDiscoveryTimeout(
  maximum: number,
  deadline: number | undefined,
  now: () => number,
): number {
  if (deadline === undefined) return maximum;
  return Math.min(maximum, deadline - now());
}

const HOME = os.homedir();

type NodeRuntimeProbe = (
  command: string,
  args: string[],
  options: {
    timeout: number;
    stdio: "ignore";
    windowsHide: boolean;
    env: NodeJS.ProcessEnv;
    shell?: boolean;
  },
) => unknown;

/**
 * Keep only version-manager directories whose Node runtime can actually
 * start and which carry an npm launcher. A half-removed or incompatible
 * newer NVM/FNM install must not poison every Cave child process merely
 * because its directory still exists.
 */
export function runnableNodeToolchainDirs(
  directories: readonly string[],
  dependencies: {
    platform?: NodeJS.Platform;
    exists?: (file: string) => boolean;
    probe?: NodeRuntimeProbe;
    env?: NodeJS.ProcessEnv;
    deadline?: number;
    now?: () => number;
  } = {},
): string[] {
  const platform = dependencies.platform ?? process.platform;
  const exists = dependencies.exists ?? existsSync;
  const probe = dependencies.probe ?? execFileSync;
  const sourceEnv = dependencies.env ?? process.env;
  const now = dependencies.now ?? Date.now;

  return directories.filter((directory) => {
    const context = toolchainProbeContext(directory, { platform, exists, sourceEnv });
    if (!context) return false;
    const { node, npm, env, npmNeedsShell } = context;
    try {
      const nodeTimeout = remainingDiscoveryTimeout(1500, dependencies.deadline, now);
      if (nodeTimeout <= 0) return false;
      probe(node, ["--version"], {
        timeout: nodeTimeout,
        stdio: "ignore",
        windowsHide: true,
        env,
      });
      const npmTimeout = remainingDiscoveryTimeout(1500, dependencies.deadline, now);
      if (npmTimeout <= 0) return false;
      probe(npm, ["--version"], {
        timeout: npmTimeout,
        stdio: "ignore",
        windowsHide: true,
        env,
        shell: npmNeedsShell,
      });
      return remainingDiscoveryTimeout(
        Number.POSITIVE_INFINITY,
        dependencies.deadline,
        now,
      ) > 0;
    } catch {
      return false;
    }
  });
}

type NodeRuntimeProbeAsync = (
  ...args: Parameters<NodeRuntimeProbe>
) => Promise<unknown>;

/** execFile as a NodeRuntimeProbe: same command, args, timeout, env, and
 *  shell decision as the execFileSync default, resolved off the event loop. */
const execFileProbeAsync: NodeRuntimeProbeAsync = (command, args, options) =>
  new Promise((resolve, reject) => {
    execFile(
      /* turbopackIgnore: true */ command,
      args,
      {
        timeout: options.timeout,
        // Literal on purpose: the Windows console-window scanner reads source text.
        windowsHide: true,
        env: options.env,
        shell: options.shell,
      },
      (error) => (error ? reject(error) : resolve(undefined)),
    );
  });

/**
 * runnableNodeToolchainDirs() off the event loop, with the per-directory
 * node/npm health checks running in parallel. Identical admission rules and
 * budget accounting: each spawn re-checks the remaining discovery budget and
 * a directory is admitted only while budget remains after its npm probe.
 */
export async function runnableNodeToolchainDirsAsync(
  directories: readonly string[],
  dependencies: {
    platform?: NodeJS.Platform;
    exists?: (file: string) => boolean;
    probe?: NodeRuntimeProbeAsync;
    env?: NodeJS.ProcessEnv;
    deadline?: number;
    now?: () => number;
  } = {},
): Promise<string[]> {
  const platform = dependencies.platform ?? process.platform;
  const exists = dependencies.exists ?? existsSync;
  const probe = dependencies.probe ?? execFileProbeAsync;
  const sourceEnv = dependencies.env ?? process.env;
  const now = dependencies.now ?? Date.now;

  const verdicts = await Promise.all(
    directories.map(async (directory) => {
      const context = toolchainProbeContext(directory, { platform, exists, sourceEnv });
      if (!context) return false;
      const { node, npm, env, npmNeedsShell } = context;
      try {
        const nodeTimeout = remainingDiscoveryTimeout(1500, dependencies.deadline, now);
        if (nodeTimeout <= 0) return false;
        await probe(node, ["--version"], {
          timeout: nodeTimeout,
          stdio: "ignore",
          windowsHide: true,
          env,
        });
        const npmTimeout = remainingDiscoveryTimeout(1500, dependencies.deadline, now);
        if (npmTimeout <= 0) return false;
        await probe(npm, ["--version"], {
          timeout: npmTimeout,
          stdio: "ignore",
          windowsHide: true,
          env,
          shell: npmNeedsShell,
        });
        return remainingDiscoveryTimeout(
          Number.POSITIVE_INFINITY,
          dependencies.deadline,
          now,
        ) > 0;
      } catch {
        return false;
      }
    }),
  );
  return directories.filter((_, index) => verdicts[index]);
}

/** The node/npm launchers and scrubbed probe env for one version-manager
 *  directory, or null when it lacks either launcher. Shared by the sync and
 *  async health checks so they admit exactly the same directories. */
function toolchainProbeContext(
  directory: string,
  dependencies: {
    platform: NodeJS.Platform;
    exists: (file: string) => boolean;
    sourceEnv: NodeJS.ProcessEnv;
  },
): { node: string; npm: string; env: NodeJS.ProcessEnv; npmNeedsShell: boolean } | null {
  const { platform, exists, sourceEnv } = dependencies;
  const nodeName = platform === "win32" ? "node.exe" : "node";
  const npmNames = platform === "win32" ? ["npm.cmd", "npm.exe", "npm"] : ["npm"];
  const node = path.join(/* turbopackIgnore: true */ directory, nodeName);
  const npmName = npmNames.find((name) => exists(path.join(/* turbopackIgnore: true */ directory, name)));
  if (!exists(node) || !npmName) return null;
  const npm = path.join(/* turbopackIgnore: true */ directory, npmName);
  const env = scrubSidecarInternalEnv(
    withSearchPath(
      sourceEnv,
      [
        directory,
        environmentValue(sourceEnv, "PATH", platform),
      ].filter(Boolean).join(path.delimiter),
      platform,
    ),
    platform,
  );
  return { node, npm, env, npmNeedsShell: platform === "win32" && /\.(cmd|bat)$/i.test(npm) };
}

/** Version-manager bin directories under `root/<version>/<...segments>`,
 *  newest version first by lexicographic sort. Empty when the root is
 *  missing or unreadable. */
function versionManagerBinDirs(root: string, segments: string[]): string[] {
  if (!existsSync(/* turbopackIgnore: true */ root)) return [];
  try {
    return readdirSync(/* turbopackIgnore: true */ root)
      .map((v) => path.join(/* turbopackIgnore: true */ root, v, ...segments))
      .filter((d) => existsSync(/* turbopackIgnore: true */ d))
      .sort()
      .reverse();
  } catch {
    return [];
  }
}

const NVM_ROOT = path.join(/* turbopackIgnore: true */ HOME, ".nvm", "versions", "node");
const FNM_ROOT = path.join(/* turbopackIgnore: true */ HOME, ".fnm", "node-versions");

function toolchainKey(directories: readonly string[], discovery: DiscoveryOptions): string | null {
  // A deadline can cut the health checks short; only an unbounded answer is kept.
  if (discovery.deadline !== undefined) return null;
  return `${directories.join("\0")}\u0001${discovery.env.PATH ?? ""}`;
}

function rememberToolchains(key: string | null, dirs: string[]): string[] {
  if (key !== null) (pathState.toolchains ??= new Map()).set(key, dirs);
  return dirs;
}

function healthyToolchainDirs(directories: string[], discovery: DiscoveryOptions): string[] {
  if (directories.length === 0) return [];
  const key = toolchainKey(directories, discovery);
  const known = key === null ? undefined : pathState.toolchains?.get(key);
  if (known) return known;
  const generation = pathState.discoveryGeneration;
  const dirs = runnableNodeToolchainDirs(directories, {
    env: discovery.env,
    deadline: discovery.deadline,
    now: discovery.now,
  });
  return generation === pathState.discoveryGeneration ? rememberToolchains(key, dirs) : dirs;
}

async function healthyToolchainDirsAsync(directories: string[], discovery: DiscoveryOptions): Promise<string[]> {
  if (directories.length === 0) return [];
  const key = toolchainKey(directories, discovery);
  const known = key === null ? undefined : pathState.toolchains?.get(key);
  if (known) return known;
  const generation = pathState.discoveryGeneration;
  const dirs = await runnableNodeToolchainDirsAsync(directories, {
    env: discovery.env,
    deadline: discovery.deadline,
    now: discovery.now,
  });
  return generation === pathState.discoveryGeneration ? rememberToolchains(key, dirs) : dirs;
}

function nodeNvmBinDirs(discovery: DiscoveryOptions): string[] {
  return healthyToolchainDirs(versionManagerBinDirs(NVM_ROOT, ["bin"]), discovery);
}

function fnmBinDirs(discovery: DiscoveryOptions): string[] {
  return healthyToolchainDirs(versionManagerBinDirs(FNM_ROOT, ["installation", "bin"]), discovery);
}

function nodeNvmBinDirsAsync(discovery: DiscoveryOptions): Promise<string[]> {
  return healthyToolchainDirsAsync(versionManagerBinDirs(NVM_ROOT, ["bin"]), discovery);
}

function fnmBinDirsAsync(discovery: DiscoveryOptions): Promise<string[]> {
  return healthyToolchainDirsAsync(versionManagerBinDirs(FNM_ROOT, ["installation", "bin"]), discovery);
}

function windowsNpmBinDirs(discovery: DiscoveryOptions): string[] {
  if (process.platform === "win32") {
    const dirs = [
      discovery.env.APPDATA
        ? path.join(/* turbopackIgnore: true */ discovery.env.APPDATA, "npm")
        : null,
      discovery.env.npm_config_prefix ?? null,
    ].filter((d): d is string => !!d && existsSync(/* turbopackIgnore: true */ d));
    return Array.from(new Set(dirs));
  }
  return [];
}

function candidateDirs(discovery = discoveryOptions()): string[] {
  return assembleCandidateDirs(nodeNvmBinDirs(discovery), fnmBinDirs(discovery), discovery);
}

/** candidateDirs() with the NVM/FNM health checks off the event loop. */
async function candidateDirsAsync(discovery: DiscoveryOptions): Promise<string[]> {
  const [nvm, fnm] = await Promise.all([
    nodeNvmBinDirsAsync(discovery),
    fnmBinDirsAsync(discovery),
  ]);
  return assembleCandidateDirs(nvm, fnm, discovery);
}

function assembleCandidateDirs(
  nvmDirs: readonly string[],
  fnmDirs: readonly string[],
  discovery: DiscoveryOptions,
): string[] {
  const managed = managedNodePaths();
  return [
    // Cave's verified user-scoped Node/npm lane precedes opportunistic host
    // managers. It never edits system PATH; this only affects Cave children.
    managed?.npmBin,
    managed ? path.dirname(managed.node) : null,
    ...nvmDirs,
    ...fnmDirs,
    ...windowsNpmBinDirs(discovery),
    path.join(/* turbopackIgnore: true */ HOME, "Library", "pnpm"),
    path.join(/* turbopackIgnore: true */ HOME, ".bun", "bin"),
    "/opt/homebrew/bin",
    "/usr/local/bin",
    path.join(/* turbopackIgnore: true */ HOME, ".local", "bin"),
    // Grok Build's official installer uses ~/.grok/bin on macOS, Linux, and
    // Windows. A desktop app can start without the user's shell PATH, so keep
    // the direct runtime discoverable even when the installer could not add
    // its symlink or profile entry.
    path.join(/* turbopackIgnore: true */ HOME, ".grok", "bin"),
    // ~/.cargo/bin last: often holds a stale `cargo install` of coven that's
    // missing flags. Prefer the npm-published binary when both exist.
    path.join(/* turbopackIgnore: true */ HOME, ".cargo", "bin"),
  ].filter((d): d is string => !!d && existsSync(/* turbopackIgnore: true */ d));
}

/**
 * Pick the spawnable launcher from `where` output. npm's global installs
 * write three launchers per package (an extensionless POSIX script, a .cmd
 * shim, and a .ps1), and `where` lists the extensionless one first — but a
 * bare Windows spawn() can only execute .exe/.com, and a .cmd needs
 * covenLaunchCommandForBinary() to resolve its package target into a direct
 * native or `node <script>` spawn. Keep the order emitted by `where`, though:
 * it reflects PATH
 * precedence. Picking a later .exe over an earlier npm .cmd shim can launch a
 * stale or unrelated executable after an update.
 */
export function pickWindowsLauncher(lines: string[]): string | null {
  const candidates = lines.map((line) => line.trim()).filter(Boolean);
  return (
    candidates.find((line) => /\.(?:exe|com|cmd|bat)$/i.test(line)) ??
    candidates[0] ??
    null
  );
}

function loginShellKey(discovery: DiscoveryOptions): string {
  const env = discovery.env as Record<string, string | undefined>;
  return [env["SHELL"], env["HOME"], env["ZDOTDIR"], env["PATH"]].map((value) => value ?? "").join("\0");
}

function cachedLoginShell(key: string): string | null | undefined {
  return pathState.loginShell?.key === key ? pathState.loginShell.value : undefined;
}

// ── Persisted login-shell answer (#5643) ────────────────────────────────────
//
// The probe costs 2.5-3 s with a real rc, and a fresh process pays it before
// any route that builds a spawn environment can answer: every app launch. The
// answer rarely changes between launches, so the last one is kept on disk
// under the same key. A fresh process uses it at once and re-checks it with
// one background probe; if the shell now answers differently, the composed
// paths are dropped so the next caller composes from the new answer.

type PersistedLoginShell = { key: string; value: string | null };

/** Null unless the Cave home is absolute: a relative home (an env var left as
 *  the string "undefined") must never direct a write into the cwd (#5645). */
function persistedLoginShellFile(): string | null {
  const home = caveHome();
  if (!path.isAbsolute(home)) return null;
  return path.join(/* turbopackIgnore: true */ home, "spawn-login-path.json");
}

function readPersistedLoginShell(key: string): string | null | undefined {
  if (pathState.persistedAllowed === false) return undefined;
  const file = persistedLoginShellFile();
  if (!file) return undefined;
  try {
    const parsed = JSON.parse(readFileSync(/* turbopackIgnore: true */ file, "utf8")) as PersistedLoginShell;
    if (parsed?.key !== key) return undefined;
    return typeof parsed.value === "string" ? parsed.value : null;
  } catch {
    return undefined;
  }
}

function writePersistedLoginShell(key: string, value: string | null): void {
  const file = persistedLoginShellFile();
  if (!file) return;
  try {
    const current = readPersistedLoginShellRaw(file);
    if (current?.key === key && current.value === value) return;
    mkdirSync(/* turbopackIgnore: true */ path.dirname(file), { recursive: true });
    const temp = `${file}.${process.pid}.tmp`;
    writeFileSync(/* turbopackIgnore: true */ temp, JSON.stringify({ key, value } satisfies PersistedLoginShell));
    renameSync(/* turbopackIgnore: true */ temp, file);
  } catch {
    // Best effort: the next launch simply probes.
  }
}

function readPersistedLoginShellRaw(file: string): PersistedLoginShell | null {
  try {
    return JSON.parse(readFileSync(/* turbopackIgnore: true */ file, "utf8")) as PersistedLoginShell;
  } catch {
    return null;
  }
}

/** The persisted answer for `key`, adopted for this process with one
 *  background re-check; undefined when there is none to use. */
function adoptPersistedLoginShell(discovery: DiscoveryOptions, key: string): string | null | undefined {
  const persisted = readPersistedLoginShell(key);
  if (persisted === undefined) return undefined;
  pathState.loginShell = { key, value: persisted };
  const revalidating = (pathState.revalidating ??= new Set());
  if (!revalidating.has(key)) {
    revalidating.add(key);
    const generation = pathState.discoveryGeneration;
    void probeLoginShellAsync({ ...discovery, deadline: undefined }).then(({ value, timedOut: expired }) => {
      revalidating.delete(key);
      if (expired || generation !== pathState.discoveryGeneration) return;
      writePersistedLoginShell(key, value);
      if (pathState.loginShell?.key !== key || pathState.loginShell.value === value) return;
      pathState.loginShell = { key, value };
      pathState.cachedPath = null;
      pathState.cachedToolPath = null;
    }, () => revalidating.delete(key));
  }
  return persisted;
}

/** A probe that ran out of time says nothing about the shell; never keep it. */
function timedOut(error: unknown): boolean {
  const failure = error as { code?: unknown; signal?: unknown } | null;
  return failure?.code === "ETIMEDOUT" || failure?.signal === "SIGTERM";
}

function loginShellPath(discovery: DiscoveryOptions): string | null {
  // Windows has no POSIX login shell to source — the `-ilc` probe below would
  // always fail. Skip it (callers fall back to the registry/system PATH).
  if (process.platform === "win32") return null;
  const key = loginShellKey(discovery);
  const cached = cachedLoginShell(key);
  if (cached !== undefined) return cached;
  const persisted = adoptPersistedLoginShell(discovery, key);
  if (persisted !== undefined) return persisted;
  // Read SHELL through a deliberately opaque accessor so Turbopack's static
  // analysis can't union the value with a string literal like "/bin/zsh"
  // and treat it as a file pattern that matches the whole project tree.
  // The fallback below uses a runtime concatenation for the same reason.
  const env = discovery.env as Record<string, string | undefined>;
  const shell = env["SHELL"] ?? ["/bin", "zsh"].join("/");
  const timeout = remainingDiscoveryTimeout(4000, discovery.deadline, discovery.now);
  if (timeout <= 0) return null;
  const generation = pathState.discoveryGeneration;
  try {
    const out = execFileSync(/* turbopackIgnore: true */ shell, ["-ilc", "echo $PATH"], {
      windowsHide: true,
      encoding: "utf-8",
      timeout,
      env: discovery.env,
    }).trim();
    const value = out || null;
    if (generation === pathState.discoveryGeneration) {
      pathState.loginShell = { key, value };
      writePersistedLoginShell(key, value);
    }
    return value;
  } catch (error) {
    if (!timedOut(error) && generation === pathState.discoveryGeneration) {
      pathState.loginShell = { key, value: null };
    }
    return null;
  }
}

/**
 * Same probe as loginShellPath(), off the event loop. A slow login shell
 * (measured at 3.2 s of rc-file startup on a fresh profile, issue #5448)
 * otherwise blocks every other request for the whole probe, and the first
 * document waits on it before it can render. Async callers on the onboarding
 * preflight path use this; the sync variant stays for sync callers.
 */
function loginShellPathAsync(discovery: DiscoveryOptions): Promise<string | null> {
  if (process.platform === "win32") return Promise.resolve(null);
  const key = loginShellKey(discovery);
  const cached = cachedLoginShell(key);
  if (cached !== undefined) return Promise.resolve(cached);
  const persisted = adoptPersistedLoginShell(discovery, key);
  if (persisted !== undefined) return Promise.resolve(persisted);
  const pending = pathState.pendingLoginShell;
  if (pending && pending.key === key) return pending.promise;
  const generation = pathState.discoveryGeneration;
  const promise = probeLoginShellAsync(discovery).then(({ value, timedOut: expired }) => {
    if (!expired && generation === pathState.discoveryGeneration) {
      pathState.loginShell = { key, value };
      writePersistedLoginShell(key, value);
    }
    return value;
  }).finally(() => {
    if (pathState.pendingLoginShell?.promise === promise) pathState.pendingLoginShell = null;
  });
  pathState.pendingLoginShell = { key, promise };
  return promise;
}

function probeLoginShellAsync(discovery: DiscoveryOptions): Promise<{ value: string | null; timedOut: boolean }> {
  const env = discovery.env as Record<string, string | undefined>;
  const shell = env["SHELL"] ?? ["/bin", "zsh"].join("/");
  const timeout = remainingDiscoveryTimeout(4000, discovery.deadline, discovery.now);
  if (timeout <= 0) return Promise.resolve({ value: null, timedOut: true });
  return new Promise((resolve) => {
    execFile(
      /* turbopackIgnore: true */ shell,
      ["-ilc", "echo $PATH"],
      { windowsHide: true, encoding: "utf-8", timeout, env: discovery.env },
      (error, stdout) => {
        if (error) {
          resolve({ value: null, timedOut: timedOut(error) });
          return;
        }
        const out = String(stdout).trim();
        resolve({ value: out || null, timedOut: false });
      },
    );
  });
}

/**
 * Parse the `Path` value out of `reg query <key> /v Path` output. For
 * REG_EXPAND_SZ values, expand %VAR% references against `env`
 * (case-insensitively, leaving unknown variables intact — both matching
 * Windows' own expansion); REG_SZ values are returned verbatim.
 * Exported for tests.
 */
export function windowsPathFromRegQuery(
  output: string,
  env: NodeJS.ProcessEnv = process.env,
): string | null {
  const match = /^\s*Path\s+(REG_SZ|REG_EXPAND_SZ)\s+(.+)$/im.exec(output);
  const type = match?.[1];
  const value = match?.[2]?.trim();
  if (!type || !value) return null;
  if (type.toUpperCase() !== "REG_EXPAND_SZ") return value;
  const lookup = new Map(
    Object.entries(env).map(([key, val]) => [key.toUpperCase(), val] as const),
  );
  return value.replace(
    /%([^%;=]+)%/g,
    (whole, name: string) => lookup.get(name.toUpperCase()) ?? whole,
  );
}

// Windows equivalent of loginShellPath(): SHELL is unset there, so the
// login-shell probe always fails and refreshCovenSpawnEnv() could never see
// PATH entries added after launch. Installers (including our onboarding
// `npm i -g @opencoven/cli` flow) register new tool dirs by editing the
// machine/user Path in the registry and broadcasting WM_SETTINGCHANGE —
// which already-running processes never receive. Re-reading the registry is
// how a refresh actually picks those up without an app restart.
function windowsRegistryPath(discovery: DiscoveryOptions): string | null {
  const systemRoot = discovery.env.SystemRoot ?? Object.entries(discovery.env).find(
    ([key]) => key.toUpperCase() === "SYSTEMROOT",
  )?.[1];
  const regExecutable = systemRoot
    ? path.join(/* turbopackIgnore: true */ systemRoot, "System32", "reg.exe")
    : null;
  if (!regExecutable || !path.isAbsolute(regExecutable) || !existsSync(regExecutable)) {
    return null;
  }
  // Machine PATH first, then user PATH — the same order Windows itself uses
  // when it builds a process environment.
  const keys = [
    "HKLM\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Environment",
    "HKCU\\Environment",
  ];
  const parts: string[] = [];
  for (const key of keys) {
    const timeout = remainingDiscoveryTimeout(2000, discovery.deadline, discovery.now);
    if (timeout <= 0) break;
    try {
      const out = execFileSync(regExecutable, ["query", key, "/v", "Path"], {
        windowsHide: true,
        encoding: "utf-8",
        timeout,
        env: discovery.env,
      });
      const value = windowsPathFromRegQuery(out, discovery.env);
      if (value) parts.push(value);
    } catch {
      /* key or value missing — keep whatever the other hive provides */
    }
  }
  return parts.length > 0 ? parts.join(path.delimiter) : null;
}

export const COVEN_WINDOWS_NOT_FOUND_DIAGNOSTIC =
  "Coven CLI was not found in Cave's launch environment. Install or repair @opencoven/cli, restart Cave, and try again.";

function verifiedAbsoluteBinary(
  candidate: string,
  platform: NodeJS.Platform = process.platform,
): string | null {
  const pathApi = platform === "win32" ? path.win32 : path;
  const crossHostAbsolute = platform !== process.platform && path.isAbsolute(candidate);
  if (!pathApi.isAbsolute(candidate) && !crossHostAbsolute) return null;
  // A Cave-owned local daemon/CLI must not be sourced from another machine.
  // Besides crossing the local trust boundary, probing one synchronously can
  // defeat the bounded onboarding/status request when the share is offline.
  if (platform === "win32" && isWindowsRemoteExecutablePath(candidate)) {
    return null;
  }
  const absolute = crossHostAbsolute
    ? path.resolve(/* turbopackIgnore: true */ candidate)
    : pathApi.resolve(/* turbopackIgnore: true */ candidate);
  try {
    const canonical = realpathSync(/* turbopackIgnore: true */ absolute);
    if (platform === "win32" && isWindowsRemoteExecutablePath(canonical)) return null;
    const st = statSync(/* turbopackIgnore: true */ canonical);
    return st.isFile() ? canonical : null;
  } catch {
    return null;
  }
}

/** Read one process environment key case-insensitively on Windows. */
export function environmentValue(
  env: NodeJS.ProcessEnv,
  key: string,
  platform: NodeJS.Platform,
): string | undefined {
  if (platform !== "win32") return env[key];
  const wanted = key.toUpperCase();
  return Object.entries(env).find(([name]) => name.toUpperCase() === wanted)?.[1];
}

/**
 * Copy `env` with its search path replaced, under the key the host actually
 * uses. Exported for tests.
 *
 * `{ ...env, PATH: value }` is wrong on Windows and silently so. The variable
 * is case-insensitive to Windows but an ordinary own property to JavaScript,
 * and a process launched from PowerShell, cmd, Explorer, or the Tauri shell
 * inherits it spelled `Path`. Spreading such an environment and then assigning
 * `PATH` therefore does not overwrite anything — it ADDS a second key, leaving
 * the untouched `Path` ahead of it in insertion order. Every case-insensitive
 * reader here (`environmentValue`, `augmentedSpawnPath`) takes the FIRST match,
 * so it reads the original value and the replacement is inert. Only a shell
 * that exports the name as `PATH` — MSYS/Git Bash, POSIX — ever saw the
 * intended value, which is why the same command behaved differently in two
 * terminals on one machine (cave-6bb4m).
 *
 * What that cost: `covenBin()` builds Cave's priority-ordered search path
 * precisely so the npm-published CLI outranks a stale `cargo install` copy in
 * `~/.cargo/bin` (see this module's header). Dropping it fell back to raw PATH
 * order, `~/.cargo/bin` sorts first on a typical Windows developer machine, and
 * the maintenance gate refused a supported install with
 * `coven-version-unsupported` while naming nothing.
 */
export function withSearchPath(
  env: NodeJS.ProcessEnv,
  pathValue: string,
  platform: NodeJS.Platform = process.platform,
): NodeJS.ProcessEnv {
  const next: NodeJS.ProcessEnv = { ...env };
  if (platform !== "win32") {
    next.PATH = pathValue;
    return next;
  }
  // Collapse every spelling to one key so no reader can pick a stale twin,
  // and keep the casing the host supplied so the child sees a normal
  // environment rather than a second variable Windows would merge unpredictably.
  let key: string | null = null;
  for (const name of Object.keys(next)) {
    if (name.toUpperCase() !== "PATH") continue;
    if (key === null) key = name;
    else delete next[name];
  }
  next[key ?? "PATH"] = pathValue;
  return next;
}

/**
 * Resolve Coven from one explicit environment without invoking `where.exe`.
 *
 * Windows' executable search checks the child cwd before PATH. Research and
 * onboarding operate inside user-controlled project/workspace directories,
 * so a bare `where coven` or `spawn("coven")` can select a planted launcher.
 * Only an existing absolute override or a launcher inside an absolute PATH
 * entry is eligible here. Relative entries fail closed, and so does anything
 * rooted at `\\` that is not a drive letter behind a device prefix — the
 * boundary is every spelling that can leave this machine, not only `UNC`.
 */
export function covenBinaryFromEnvironment(
  env: NodeJS.ProcessEnv,
  platform: NodeJS.Platform = process.platform,
): string | null {
  const override = environmentValue(env, "COVEN_BIN", platform)?.trim();
  if (override) {
    const verified = verifiedAbsoluteBinary(override, platform);
    if (verified) return verified;
  }

  const pathApi = platform === "win32" ? path.win32 : path;
  const pathValue = environmentValue(env, "PATH", platform);
  if (!pathValue) return null;
  const names = platform === "win32"
    ? ["coven.cmd", "coven.exe", "coven.com", "coven.bat"]
    : ["coven"];
  const seen = new Set<string>();
  for (const configuredDir of pathValue.split(pathApi.delimiter)) {
    const normalizedDir = configuredDir.trim().replace(/^"|"$/g, "");
    if (!normalizedDir || !pathApi.isAbsolute(normalizedDir)) continue;
    if (platform === "win32" && isWindowsRemoteExecutablePath(normalizedDir)) {
      continue;
    }
    const directory = pathApi.resolve(/* turbopackIgnore: true */ normalizedDir);
    const dedupeKey = platform === "win32" ? directory.toLowerCase() : directory;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    for (const name of names) {
      const verified = verifiedAbsoluteBinary(
        pathApi.join(/* turbopackIgnore: true */ directory, name),
        platform,
      );
      if (verified) return verified;
    }
  }
  return null;
}

/**
 * Explain a `COVEN_BIN` value that `verifiedAbsoluteBinary` refused, so the
 * operator learns which part of it to fix. Only reached on the failure path.
 */
export function covenOverrideRejection(
  candidate: string,
  platform: NodeJS.Platform = process.platform,
): string {
  const pathApi = platform === "win32" ? path.win32 : path;
  if (!pathApi.isAbsolute(candidate) && !path.isAbsolute(candidate)) {
    return "it is not an absolute path";
  }
  if (platform === "win32" && isWindowsRemoteExecutablePath(candidate)) {
    return "it is not on a local drive";
  }
  try {
    const canonical = realpathSync(/* turbopackIgnore: true */ candidate);
    if (platform === "win32" && isWindowsRemoteExecutablePath(canonical)) {
      return "it resolves off this machine";
    }
    return statSync(/* turbopackIgnore: true */ canonical).isFile()
      ? "it could not be verified"
      : "it is not a file";
  } catch {
    return "it does not exist";
  }
}

/** Resolve an existing absolute Coven launcher. Windows never returns a bare name. */
export function covenBin(): string {
  if (cachedBin) return cachedBin;

  // Explicit override always wins. Useful for local dev when a checkout-built
  // ~/.cargo/bin/coven is newer than the npm-bundled one in ~/.nvm/.../bin.
  const envBin = process.env.COVEN_BIN?.trim();
  if (envBin) {
    const verified = verifiedAbsoluteBinary(envBin);
    if (verified) {
      cachedBin = verified;
      return cachedBin;
    }
    // An override that fails verification used to vanish: resolution fell
    // through to the managed copy with no error anywhere, so the only way to
    // find out was to read the code. The warning stays on this cached,
    // process-level entry point rather than inside `covenBinaryFromEnvironment`,
    // which callers invoke per request with a supplied environment.
    console.warn(
      `[coven-bin] ignoring COVEN_BIN=${envBin} - ${covenOverrideRejection(envBin)}; falling back to discovery`,
    );
  }

  const discovery = discoveryOptions();
  const resolved = covenBinaryFromEnvironment(
    withSearchPath(
      discovery.env,
      augmentedSpawnPath(false, discovery),
      process.platform,
    ),
    process.platform,
  );
  if (resolved) {
    cachedBin = resolved;
    return cachedBin;
  }

  // CreateProcess searches the child cwd before PATH for bare executable
  // names. A Research/project directory must never get to supply `coven.exe`
  // through a bare fallback or relative PATH entry merely because the real CLI
  // is absent from Cave's verified search path.
  if (process.platform === "win32") throw new Error(COVEN_WINDOWS_NOT_FOUND_DIAGNOSTIC);
  cachedBin = "coven";
  return cachedBin;
}

function windowsShimTargetFromFile(shimPath: string): string | null {
  const binDir = path.dirname(shimPath);
  try {
    const shim = readFileSync(/* turbopackIgnore: true */ shimPath, "utf-8");
    // npm's cmd-shim generator quotes the package entry point relative to
    // either `%dp0%` (its shim-directory variable) or `%~dp0` (the batch
    // parameter form). Do not infer a package name: an npm `bin` target may
    // be JavaScript, extensionless, or any other file Node can execute.
    for (const line of shim.split(/\r?\n/)) {
      // Standard npm shims first test and assign a local node.exe. Those are
      // setup statements, not the package command to invoke. Only accept
      // quoted `%dp0` paths from a command line; the final one is the entry
      // point for the older `node <script>` shim form as well.
      if (/^\s*(?:@?if\s+exist|@?set(?:local)?\b|@?call\b|@?rem\b|::|:)/i.test(line)) {
        continue;
      }
      const targets = Array.from(line.matchAll(/"([^"]+)"/g))
        .map((match) => match[1]?.trim())
        .map((target) => target && /^%~?dp0%?[\\/]+(.+)$/i.exec(target)?.[1])
        .filter((target): target is string => !!target && !target.includes("%"));
      const relativeTarget = targets.at(-1)?.replace(/[\\/]+/g, path.sep);
      if (!relativeTarget) continue;
      const candidate = path.resolve(/* turbopackIgnore: true */ binDir, relativeTarget);
      if (existsSync(/* turbopackIgnore: true */ candidate)) {
        return candidate;
      }
    }
  } catch {
    /* unreadable or missing shim: leave it unresolved */
  }
  return null;
}

export function windowsShimLaunchCommandForBinary(
  binary: string,
  platform: NodeJS.Platform = process.platform,
): CovenLaunchCommand {
  if (platform !== "win32" || !/\.(cmd|bat)$/i.test(binary)) {
    return { command: binary, fixedArgs: [] };
  }

  const script = windowsShimTargetFromFile(binary);
  if (!script) {
    return { command: binary, fixedArgs: [], unresolvedWindowsShim: true };
  }
  const verifiedScript = verifiedAbsoluteBinary(script, platform);
  if (!verifiedScript) {
    return { command: binary, fixedArgs: [], unresolvedWindowsShim: true };
  }
  if (/\.(?:exe|com)$/i.test(verifiedScript)) {
    return { command: verifiedScript, fixedArgs: [] };
  }
  return { command: process.execPath, fixedArgs: [verifiedScript] };
}

export function covenLaunchCommandForBinary(
  binary: string,
  platform: NodeJS.Platform = process.platform,
): CovenLaunchCommand {
  return windowsShimLaunchCommandForBinary(binary, platform);
}

export function covenLaunchCommand(): CovenLaunchCommand {
  return covenLaunchCommandForBinary(covenBin());
}

/**
 * Value for COVEN_HARNESS_ADAPTER_DIRS in coven child processes: the user's
 * own value (if any) with COVEN_HOME/adapters appended.
 *
 * Released Coven CLIs (≤0.0.53) only auto-trust manifests in
 * COVEN_HOME/adapters whose id matches a built-in install recipe (hermes
 * today). The manifests Cave scaffolds there for other runtimes (copilot,
 * opencode, …) are silently ignored, so `coven run copilot` failed with
 * "unsupported harness" even though the manifest existed and parsed. The
 * CLI's sanctioned path for other external harnesses is this env var, so
 * every coven spawn points it at the directory Cave writes manifests into.
 * The CLI dedups against recipe-trusted manifests and tolerates a missing
 * directory. Exported for tests.
 */
export function covenAdapterDirsEnvValue(
  existing: string | undefined,
  covenHome?: string,
): string {
  const home = covenHome?.trim() || path.join(/* turbopackIgnore: true */ HOME, ".coven");
  const adaptersDir = path.join(/* turbopackIgnore: true */ home, "adapters");
  const dirs = (existing ?? "").split(path.delimiter).filter(Boolean);
  if (dirs.includes(adaptersDir)) return dirs.join(path.delimiter);
  return [...dirs, adaptersDir].join(path.delimiter);
}

/**
 * Augmented spawn env with PATH containing the user's interactive-shell PATH
 * plus the candidate dirs (in priority order), so subprocesses launched from
 * a Finder-spawned cave can still resolve nested tooling (codex, claude,
 * git, gh, …).
 */
function augmentedSpawnPath(
  preferLaunchPath: boolean,
  discovery: DiscoveryOptions,
): string {
  const fromSystem = process.platform === "win32"
    ? windowsRegistryPath(discovery)
    : loginShellPath(discovery);
  return composeSpawnPath(fromSystem, candidateDirs(discovery), preferLaunchPath, discovery);
}

/** augmentedSpawnPath() with the login-shell probe and the NVM/FNM toolchain
 *  health checks off the event loop and running concurrently. The Windows
 *  registry read stays synchronous (`reg query` is fast and has no rc files
 *  to source). */
async function augmentedSpawnPathAsync(
  preferLaunchPath: boolean,
  discovery: DiscoveryOptions,
): Promise<string> {
  const [fromSystem, candidates] = await Promise.all([
    process.platform === "win32"
      ? Promise.resolve(windowsRegistryPath(discovery))
      : loginShellPathAsync(discovery),
    candidateDirsAsync(discovery),
  ]);
  return composeSpawnPath(fromSystem, candidates, preferLaunchPath, discovery);
}

/** Merge the discovered system PATH with the launch PATH and Cave's candidate
 *  dirs. One composition for both the sync and async discovery paths so
 *  managed-tool priority and launch-PATH precedence cannot drift apart. */
function composeSpawnPath(
  fromSystem: string | null,
  candidates: readonly string[],
  preferLaunchPath: boolean,
  discovery: DiscoveryOptions,
): string {
  // Windows retains the casing it inherited for environment keys (normally
  // `Path`). After copying the environment, `env.PATH` therefore cannot be
  // relied on even though `process.env.PATH` is case-insensitive. Read it
  // case-insensitively so a desktop launch PATH remains first for Queue tools.
  const launchPathValue = discovery.env.PATH ?? Object.entries(discovery.env).find(
    ([key]) => key.toUpperCase() === "PATH",
  )?.[1];
  const launchPath = launchPathValue ? launchPathValue.split(path.delimiter) : [];
  const systemPath = fromSystem ? fromSystem.split(path.delimiter) : [];
  // `coven` intentionally prefers its managed install locations over a stale
  // shell binary. General Queue tools must do the opposite: a desktop launch
  // should honor the user's PATH before falling back to Cave's helpful extras.
  const parts = preferLaunchPath
    ? [...launchPath, ...systemPath, ...candidates]
    : [...candidates, ...systemPath, ...launchPath];
  const seen = new Set<string>();
  return parts.filter((part) => !!part && !seen.has(part) && (seen.add(part), true)).join(path.delimiter);
}

export const COVEN_WINDOWS_HIDE_NATIVE_WINDOW_ENV =
  "COVEN_WINDOWS_HIDE_NATIVE_WINDOW";

/**
 * Mark only Cave-owned Coven-wrapper launches as GUI children on Windows.
 * The npm wrapper keeps ordinary terminal invocations interactive unless this
 * exact opt-in is present; user-selected project tools never inherit it.
 */
export function withCovenWrapperWindowPolicy(
  env: NodeJS.ProcessEnv,
  platform: NodeJS.Platform = process.platform,
  appOwnedCovenLaunch = true,
): NodeJS.ProcessEnv {
  const next = { ...env };
  for (const key of Object.keys(next)) {
    if (
      (platform === "win32" ? key.toUpperCase() : key)
      === COVEN_WINDOWS_HIDE_NATIVE_WINDOW_ENV
    ) {
      delete next[key];
    }
  }
  if (appOwnedCovenLaunch && platform === "win32") {
    next[COVEN_WINDOWS_HIDE_NATIVE_WINDOW_ENV] = "1";
  }
  return next;
}

function spawnEnv(
  pathValue: string,
  includeManagedNode = true,
): NodeJS.ProcessEnv {
  let env: NodeJS.ProcessEnv = withSearchPath(process.env, pathValue);
  if (includeManagedNode) {
    const managed = managedNodeSpawnEnv(env);
    // `managedNodeSpawnEnv` returns a whole environment whose search path is
    // spelled `PATH`. Merging that over one Windows spelled `Path` would leave
    // the pre-managed value sitting ahead of it, so re-normalise to a single
    // key instead of assigning in place.
    if (managed) {
      env = withSearchPath({ ...env, ...managed }, managed.PATH ?? pathValue);
    }
  }
  env.COVEN_HARNESS_ADAPTER_DIRS = covenAdapterDirsEnvValue(
    process.env.COVEN_HARNESS_ADAPTER_DIRS,
    covenHomePath(process.env, HOME, process.platform),
  );
  // npm emits `npm warn Unknown env config <key>` to stderr for any config
  // key it no longer recognizes (e.g. a stale `_jsr-registry`,
  // `minimum-release-age`, or `manage-package-manager-versions` left in the
  // user's ~/.npmrc or environment). We surface interleaved stdout+stderr in
  // the Tools panel, so those benign warnings pollute the installer output.
  // Quiet npm to error-level only — real failures still come through, the
  // config-parse noise does not. Non-npm children ignore this variable.
  if (env.NPM_CONFIG_LOGLEVEL === undefined && env.npm_config_loglevel === undefined) {
    env.NPM_CONFIG_LOGLEVEL = "error";
  }
  // This is the shared baseline for Coven itself, harnesses, onboarding
  // probes, npm, SSH, and user-selected tools. A wrapper-only control signal
  // must never ride that generic environment into an unrelated child, and
  // neither must the server's own NODE_ENV: the daemon, every harness it
  // starts, and every shell under them otherwise run in Cave's process mode
  // (#5731). The PTY terminal already drops it; this keeps the two in step.
  return withCovenWrapperWindowPolicy(
    scrubSidecarInternalEnv(scrubInheritedProcessModeEnv(env)),
    process.platform,
    false,
  );
}

export function covenSpawnEnv(options: CovenSpawnEnvOptions = {}): NodeJS.ProcessEnv {
  if (pathState.cachedPath !== null) return spawnEnv(pathState.cachedPath);
  const discovery = discoveryOptions(options);
  const pathValue = augmentedSpawnPath(false, discovery);
  if (discovery.deadline === undefined || discovery.now() < discovery.deadline) {
    pathState.cachedPath = pathValue;
  }
  return spawnEnv(pathValue);
}


function invalidatePathCaches(): void {
  // A refresh follows an install: probe the shell live from now on.
  pathState.persistedAllowed = false;
  pathState.cachedPath = null;
  pathState.cachedToolPath = null;
  pathState.loginShell = undefined;
  pathState.toolchains = undefined;
  pathState.pendingLoginShell = null;
  pathState.pendingPathDiscovery = null;
  pathState.discoveryGeneration += 1;
}

/**
 * covenSpawnEnv() for async callers: identical PATH composition and cache,
 * but the login-shell probe runs off the event loop and concurrent callers
 * with default discovery options share one subprocess. Prefer this on request
 * paths; keep covenSpawnEnv() for sync call sites.
 */
export async function covenSpawnEnvAsync(
  options: CovenSpawnEnvOptions = {},
): Promise<NodeJS.ProcessEnv> {
  if (pathState.cachedPath !== null) return spawnEnv(pathState.cachedPath);
  const shareable =
    options.discoveryEnv === undefined &&
    options.discoveryDeadline === undefined &&
    options.now === undefined;
  let pending = shareable ? pathState.pendingPathDiscovery : null;
  if (pending === null) {
    const discovery = discoveryOptions(options);
    const generation = pathState.discoveryGeneration;
    const started: Promise<string> = augmentedSpawnPathAsync(false, discovery)
      .then((pathValue) => {
        const fresh = discovery.deadline === undefined || discovery.now() < discovery.deadline;
        if (fresh && generation === pathState.discoveryGeneration && pathState.cachedPath === null) {
          pathState.cachedPath = pathValue;
        }
        return pathValue;
      })
      .finally(() => {
        if (pathState.pendingPathDiscovery === started) pathState.pendingPathDiscovery = null;
      });
    if (shareable) pathState.pendingPathDiscovery = started;
    pending = started;
  }
  return spawnEnv(await pending);
}

/** Refresh off the event loop, retaining the last verified PATH for warm
 * synchronous readers until the new generation is ready. Overlapping refreshes
 * still retire older discoveries, but cannot force unrelated harness launches
 * into a synchronous login-shell probe while the newest discovery runs. */
export async function refreshCovenSpawnEnvAsync(
  options: CovenSpawnEnvOptions = {},
): Promise<NodeJS.ProcessEnv> {
  const previousPath = pathState.cachedPath;
  const previousToolPath = pathState.cachedToolPath;
  invalidatePathCaches();
  const discovery = discoveryOptions(options);
  const generation = pathState.discoveryGeneration;
  const started = augmentedSpawnPathAsync(false, discovery)
    .then((pathValue) => {
      const fresh = discovery.deadline === undefined || discovery.now() < discovery.deadline;
      if (fresh && generation === pathState.discoveryGeneration) {
        pathState.cachedPath = pathValue;
        pathState.cachedToolPath = null;
      }
      return pathValue;
    })
    .finally(() => {
      if (pathState.pendingPathDiscovery === started) pathState.pendingPathDiscovery = null;
    });
  // Restore only the already verified cache. The refresh itself does not read
  // it, and generation guards keep an older result from replacing a newer one.
  pathState.cachedPath = previousPath;
  pathState.cachedToolPath = previousToolPath;
  pathState.pendingPathDiscovery = started;
  return spawnEnv(await started);
}

let pendingChatRuntimeRecheck: Promise<void> | undefined;

/** Share concurrent Chat rechecks. A later click starts fresh discovery. */
export function recheckChatRuntimeDiscovery(): Promise<void> {
  pendingChatRuntimeRecheck ??= refreshCovenSpawnEnvAsync({
    discoveryDeadline: Date.now() + 2_500,
  }).then(() => undefined).finally(() => {
    pendingChatRuntimeRecheck = undefined;
  });
  return pendingChatRuntimeRecheck;
}

/**
 * Opt one exact Cave-owned Coven CLI invocation into the npm wrapper's native
 * no-window policy. Call this only at a call site whose resolved command is
 * `coven`; generic harness/tool environments deliberately stay scrubbed.
 */
export function covenWrapperSpawnEnv(
  env: NodeJS.ProcessEnv = covenSpawnEnv(),
  platform: NodeJS.Platform = process.platform,
): NodeJS.ProcessEnv {
  return withCovenWrapperWindowPolicy(env, platform, true);
}

/**
 * Augmented, scrubbed environment for user-selected project tooling (Git,
 * GitHub CLI). Preserve the actual launch/login PATH before Cave's
 * fallback directories so Finder/Spotlight launches behave like the user's
 * shell and a deliberately selected tool is never shadowed by Cave's own
 * binary-discovery priority.
 */
export function caveToolSpawnEnv(): NodeJS.ProcessEnv {
  pathState.cachedToolPath ??= augmentedSpawnPath(true, discoveryOptions());
  return spawnEnv(pathState.cachedToolPath, false);
}

/**
 * caveToolSpawnEnv() for async callers (#5621): the same composition, with the
 * login-shell probe off the event loop and joined to the server's warm-up when
 * that is still running. The git/gh queue pollers start at page load, before
 * the warm-up finishes, and the sync variant ran the shell (3 s) on the loop.
 */
export async function caveToolSpawnEnvAsync(): Promise<NodeJS.ProcessEnv> {
  if (pathState.cachedToolPath === null) {
    const generation = pathState.discoveryGeneration;
    const composed = await augmentedSpawnPathAsync(true, discoveryOptions());
    if (generation === pathState.discoveryGeneration) pathState.cachedToolPath ??= composed;
    if (pathState.cachedToolPath === null) return spawnEnv(composed, false);
  }
  return spawnEnv(pathState.cachedToolPath, false);
}

/**
 * Environment for running the GitHub CLI (#5795): the tool environment above,
 * so `gh` is found wherever the user's shell finds it, with its prompts off.
 * The desktop sidecar's own PATH holds only node's and coven's folders, so a
 * Homebrew `gh` in /opt/homebrew/bin read as missing: Create PR pushed, then
 * said "gh not found", and the PR lookup quietly cached "no PR".
 */
export async function githubCliSpawnEnvAsync(): Promise<NodeJS.ProcessEnv> {
  return { ...(await caveToolSpawnEnvAsync()), GH_PROMPT_DISABLED: "1" };
}

export function refreshCovenSpawnEnv(
  options: CovenSpawnEnvOptions = {},
): NodeJS.ProcessEnv {
  invalidatePathCaches();
  return covenSpawnEnv(options);
}

/**
 * Drop both executable and PATH discovery caches after a global CLI install.
 * A long-running desktop Cave process otherwise keeps launching the binary it
 * resolved before npm rewrote its shim or registered a new global bin dir.
 */
export function refreshCovenBin(): string {
  cachedBin = null;
  invalidatePathCaches();
  return covenBin();
}
