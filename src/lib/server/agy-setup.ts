// Settings → Antigravity CLI (#6857): report the install and run the one
// install or update Cave owns, the Homebrew cask. Fixed argv, no shell, one
// run at a time. Never `agy update` or `agy install`.

import { existsSync, realpathSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { agyBin, agyLaunchCommand, agyPreflight, resetAgyPreflightCache, type AgyPreflight } from "../agy-bin.ts";
import { AGY_MIN_VERSION } from "../agy-chat.ts";
import {
  AGY_CASK,
  agyInstallSource,
  agySetupGuidance,
  type AgySetupAction,
  type AgySetupStatus,
} from "../agy-install.ts";
import { harnessSpawnEnv, warmHarnessSpawnPath } from "../harness-spawn-env.ts";
import { clearAgyModelCache } from "./agy-models.ts";
import { runInstallProcess, type InstallProcessResult } from "../../app/api/onboarding/install/install-process.ts";

const BREW_PATHS = ["/opt/homebrew/bin/brew", "/usr/local/bin/brew"];
const BREW_TIMEOUT_MS = 10 * 60_000;

export type AgySetupDependencies = {
  platform?: NodeJS.Platform;
  home?: string;
  env?: () => NodeJS.ProcessEnv;
  /** The resolved `agy`, or null when none is installed. */
  resolveAgy?: (env: NodeJS.ProcessEnv) => string | null;
  realPath?: (file: string) => string | null;
  brew?: () => string | null;
  preflight?: (launch: { command: string; fixedArgs: string[] }, env: NodeJS.ProcessEnv) => Promise<AgyPreflight>;
  run?: (command: string, args: string[], options: { timeoutMs: number; env: NodeJS.ProcessEnv }) => Promise<InstallProcessResult>;
};

function defaultResolveAgy(env: NodeJS.ProcessEnv): string | null {
  const resolved = agyBin(env);
  return path.isAbsolute(resolved) && existsSync(resolved) ? resolved : null;
}

function defaultRealPath(file: string): string | null {
  try {
    return realpathSync(file);
  } catch {
    return null;
  }
}

function defaultBrew(): string | null {
  return BREW_PATHS.find((candidate) => existsSync(candidate)) ?? null;
}

async function environment(deps: AgySetupDependencies): Promise<NodeJS.ProcessEnv> {
  if (deps.env) return deps.env();
  await warmHarnessSpawnPath();
  return harnessSpawnEnv();
}

export async function readAgySetupStatus(deps: AgySetupDependencies = {}): Promise<AgySetupStatus> {
  const platform = deps.platform ?? process.platform;
  const env = await environment(deps);
  const resolved = (deps.resolveAgy ?? defaultResolveAgy)(env);
  const brew = platform === "darwin" ? (deps.brew ?? defaultBrew)() : null;
  const source = agyInstallSource({
    resolvedPath: resolved,
    realPath: resolved ? (deps.realPath ?? defaultRealPath)(resolved) : null,
    platform,
    home: deps.home ?? os.homedir(),
    localAppData: env.LOCALAPPDATA ?? null,
  });
  let version: string | null = null;
  let signIn: AgySetupStatus["signIn"] = "unknown";
  let belowFloor = false;
  if (resolved) {
    // The launcher chat uses, which also handles a Windows command shim.
    const launch = deps.resolveAgy ? { command: resolved, fixedArgs: [] as string[] } : agyLaunchCommand(env);
    const preflight = await (deps.preflight ?? ((agyLaunch, scopedEnv) =>
      agyPreflight({ launch: agyLaunch as ReturnType<typeof agyLaunchCommand>, env: scopedEnv, cacheKey: "settings" })))(launch, env)
      .catch((): AgyPreflight => ({ state: "unknown", version: null }));
    version = preflight.version;
    belowFloor = preflight.state === "outdated";
    signIn = preflight.state === "ready" ? "signed-in" : preflight.state === "signed_out" ? "signed-out" : "unknown";
  }
  const guidance = agySetupGuidance({ source, platform, brewAvailable: Boolean(brew), belowFloor, minimumVersion: AGY_MIN_VERSION });
  return {
    installed: Boolean(resolved),
    source,
    version,
    minimumVersion: AGY_MIN_VERSION,
    belowFloor,
    signIn,
    canInstall: source === "missing" && Boolean(brew),
    canUpdate: source === "homebrew" && Boolean(brew),
    ...guidance,
  };
}

export type AgySetupRunResult =
  | { ok: true; status: AgySetupStatus }
  | { ok: false; code: "busy" | "not_available" | "failed"; error: string; status?: AgySetupStatus };

let running = false;

/** Run `brew install|upgrade --cask antigravity-cli`, then re-read the install. */
export async function runAgySetupAction(action: AgySetupAction, deps: AgySetupDependencies = {}): Promise<AgySetupRunResult> {
  if (running) return { ok: false, code: "busy", error: "An Antigravity CLI install or update is already running." };
  running = true;
  try {
    const before = await readAgySetupStatus(deps);
    const allowed = action === "install" ? before.canInstall : before.canUpdate;
    if (!allowed) {
      return {
        ok: false,
        code: "not_available",
        error: action === "install"
          ? "Cave can install the Antigravity CLI only with Homebrew on macOS, when it isn't installed yet."
          : "Cave can update the Antigravity CLI only when Homebrew installed it.",
        status: before,
      };
    }
    const brew = (deps.brew ?? defaultBrew)();
    if (!brew) return { ok: false, code: "not_available", error: "Homebrew wasn't found.", status: before };
    const env = await environment(deps);
    const result = await (deps.run ?? runInstallProcess)(
      brew,
      [action === "install" ? "install" : "upgrade", "--cask", AGY_CASK],
      { timeoutMs: BREW_TIMEOUT_MS, env: { ...env, HOMEBREW_NO_ENV_HINTS: "1" } },
    );
    // A new binary invalidates the cached sign-in check and model list.
    resetAgyPreflightCache();
    clearAgyModelCache();
    const after = await readAgySetupStatus(deps);
    if (result.code !== 0) {
      return {
        ok: false,
        code: "failed",
        error: result.signal
          ? `Homebrew didn't finish within ${BREW_TIMEOUT_MS / 60_000} minutes.`
          : `Homebrew couldn't ${action} the Antigravity CLI. Run \`brew ${action === "install" ? "install" : "upgrade"} --cask ${AGY_CASK}\` in a terminal to see why.`,
        status: after,
      };
    }
    return { ok: true, status: after };
  } finally {
    running = false;
  }
}
