// agy-bin: resolve and preflight the Antigravity CLI for direct chat (#6852).
//
// Install locations (AGY docs and the 1.5.27 Homebrew cask):
// - install.sh: ~/.local/bin/agy (macOS, Linux)
// - Homebrew cask `antigravity-cli`: /opt/homebrew/bin/agy or /usr/local/bin/agy,
//   a wrapper that disables AGY's self-update and execs the binary
// - install.ps1 / install.cmd: %LOCALAPPDATA%\agy\bin\agy.exe (Windows)
//
// The preflight runs only `agy --version` and `agy usage --json`. Neither
// starts a model turn. A signed-out turn otherwise waits 60 seconds for a
// browser sign-in before it fails, whatever --print-timeout says.

import { execFile } from "node:child_process";
import { statSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  covenLaunchCommandForBinary,
  covenSpawnEnv,
  refreshCovenSpawnEnv,
  type CovenLaunchCommand,
} from "./coven-bin";
import { AGY_MIN_VERSION } from "./agy-chat.ts";

let cachedBin: string | null = null;

export function agyCandidateBinNames(platform: NodeJS.Platform = process.platform): string[] {
  return platform === "win32" ? ["agy.exe", "agy.cmd", "agy"] : ["agy"];
}

/** Install directories that may be missing from a desktop app's PATH. */
export function agyFallbackDirs(
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
  home: string = os.homedir(),
): string[] {
  if (platform === "win32") {
    const localAppData = env.LOCALAPPDATA || path.win32.join(home, "AppData", "Local");
    // Runtime install folders, not bundled files: keep Turbopack's tracer out.
    return [path.win32.join(/* turbopackIgnore: true */ localAppData, "agy", "bin")];
  }
  return [path.join(/* turbopackIgnore: true */ home, ".local", "bin"), "/opt/homebrew/bin", "/usr/local/bin"];
}

function isLaunchable(candidate: string): boolean {
  try {
    const stat = statSync(candidate);
    return stat.isFile() || stat.isSymbolicLink();
  } catch {
    return false;
  }
}

function agyBinFromDirs(directories: readonly string[]): string | null {
  const seen = new Set<string>();
  for (const directory of directories) {
    if (!directory || seen.has(directory)) continue;
    seen.add(directory);
    for (const name of agyCandidateBinNames()) {
      // A runtime PATH probe, not a bundled file: keep Turbopack's tracer out.
      const candidate = path.join(/* turbopackIgnore: true */ directory, name);
      if (isLaunchable(candidate)) return candidate;
    }
  }
  return null;
}

function pathDirs(env: NodeJS.ProcessEnv): string[] {
  return (env.PATH ?? env.Path ?? "").split(path.delimiter).filter(Boolean);
}

/** Resolve AGY_BIN, then PATH, then the documented install directories. */
export function agyBin(env?: NodeJS.ProcessEnv): string {
  if (cachedBin) return cachedBin;
  const override = process.env.AGY_BIN;
  if (override && isLaunchable(override)) {
    cachedBin = override;
    return cachedBin;
  }
  const found = env
    ? agyBinFromDirs([...pathDirs(env), ...agyFallbackDirs()])
    : agyBinFromDirs(pathDirs(covenSpawnEnv()))
      ?? agyBinFromDirs([...pathDirs(refreshCovenSpawnEnv()), ...agyFallbackDirs()]);
  if (found) {
    cachedBin = found;
    return cachedBin;
  }
  return "agy";
}

export function agyLaunchCommand(env?: NodeJS.ProcessEnv): CovenLaunchCommand {
  return covenLaunchCommandForBinary(agyBin(env));
}

// ---------------------------------------------------------------- preflight

/** `1.5.27` from `agy --version`; null for anything else. */
export function parseAgyVersion(output: string): string | null {
  const match = /^\s*v?(\d+\.\d+\.\d+)\s*$/m.exec(output);
  return match?.[1] ?? null;
}

export function agyVersionAtLeast(version: string, minimum: string = AGY_MIN_VERSION): boolean {
  const a = version.split(".").map(Number);
  const b = minimum.split(".").map(Number);
  for (let index = 0; index < 3; index += 1) {
    if ((a[index] ?? 0) !== (b[index] ?? 0)) return (a[index] ?? 0) > (b[index] ?? 0);
  }
  return true;
}

export type AgyPreflight =
  | { state: "ready"; version: string }
  | { state: "outdated"; version: string }
  | { state: "signed_out"; version: string | null }
  | { state: "unknown"; version: string | null };

export type AgyRunner = (
  command: string,
  args: string[],
  env: NodeJS.ProcessEnv,
  timeoutMs: number,
) => Promise<{ code: number | null; stdout: string; stderr: string }>;

const defaultRunner: AgyRunner = (command, args, env, timeoutMs) =>
  new Promise((resolve) => {
    execFile(
      command,
      args,
      { env, timeout: timeoutMs, windowsHide: true, maxBuffer: 256 * 1024, encoding: "utf8" },
      (error, stdout, stderr) => {
        const code = error
          ? typeof (error as NodeJS.ErrnoException & { code?: unknown }).code === "number"
            ? ((error as unknown as { code: number }).code)
            : null
          : 0;
        resolve({ code, stdout: String(stdout ?? ""), stderr: String(stderr ?? "") });
      },
    );
  });

const READY_TTL_MS = 10 * 60_000;
/** Check the selected executable, without launching a model turn. It prints
 * its help on stderr. */
export async function agySupportsUnrestricted(launch: CovenLaunchCommand, env: NodeJS.ProcessEnv): Promise<boolean> {
  const result = await defaultRunner(launch.command, [...launch.fixedArgs, "--help"], env, 10_000);
  return result.code === 0 && `${result.stdout}\n${result.stderr}`.split(/\s+/).includes("--dangerously-skip-permissions");
}

let readyCache: { key: string; at: number; version: string } | null = null;

/** For tests. */
export function resetAgyPreflightCache(): void {
  readyCache = null;
  cachedBin = null;
}

/**
 * Check the version floor and sign-in before a chat turn. A ready result is
 * cached for ten minutes per launcher and familiar environment; a failure is
 * never cached, so signing in takes effect on the next message.
 */
export async function agyPreflight(input: {
  launch: CovenLaunchCommand;
  env: NodeJS.ProcessEnv;
  cacheKey: string;
  now?: () => number;
  run?: AgyRunner;
}): Promise<AgyPreflight> {
  const now = input.now ?? Date.now;
  const run = input.run ?? defaultRunner;
  const key = `${input.launch.command}\u0000${input.cacheKey}`;
  if (readyCache && readyCache.key === key && now() - readyCache.at < READY_TTL_MS) {
    return { state: "ready", version: readyCache.version };
  }
  const versionRun = await run(input.launch.command, [...input.launch.fixedArgs, "--version"], input.env, 10_000);
  const version = versionRun.code === 0 ? parseAgyVersion(versionRun.stdout) : null;
  if (version && !agyVersionAtLeast(version)) return { state: "outdated", version };
  const usage = await run(input.launch.command, [...input.launch.fixedArgs, "usage", "--json"], input.env, 15_000);
  if (usage.code === 0) {
    if (!version) return { state: "unknown", version: null };
    readyCache = { key, at: now(), version };
    return { state: "ready", version };
  }
  // Signed out: "Please sign in" on stderr and exit 1, at once.
  if (usage.code === 1 && /\bsign in\b/i.test(usage.stderr)) return { state: "signed_out", version };
  return { state: "unknown", version };
}

export function agyPreflightMessage(preflight: AgyPreflight): string | null {
  switch (preflight.state) {
    case "outdated":
      return `Antigravity CLI ${preflight.version} is older than ${AGY_MIN_VERSION}, the oldest version Cave supports. Update it the way it was installed (for Homebrew: \`brew upgrade --cask antigravity-cli\`), then retry.`;
    case "signed_out":
      return "Antigravity CLI is signed out. Run `agy` in a terminal to sign in, then retry.";
    default:
      return null;
  }
}
