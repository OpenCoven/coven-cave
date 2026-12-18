import { execFile } from "node:child_process";
import { realpath, stat } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { covenLaunchCommand, covenWrapperSpawnEnv } from "./coven-bin.ts";
import { exactSemver } from "./exact-semver.ts";

const execFileAsync = promisify(execFile);

let cachedInstalledVersion: { key: string; version: string } | null = null;

async function resolveCovenStatKey(
  command: string,
  fixedArgs: string[],
  env: NodeJS.ProcessEnv,
): Promise<string | null> {
  try {
    const hasSep = command.includes("/") || command.includes("\\");
    let candidate: string | null = null;
    if (hasSep) {
      candidate = command;
    } else {
      const pathValue = env.PATH ?? env.Path ?? "";
      for (const dir of pathValue.split(path.delimiter)) {
        if (!dir) continue;
        const probePath = path.join(/* turbopackIgnore: true */ dir, command);
        try {
          const st = await stat(/* turbopackIgnore: true */ probePath);
          if (st.isFile()) {
            candidate = probePath;
            break;
          }
        } catch {
          /* continue */
        }
      }
    }
    if (!candidate) return null;
    const resolved = await realpath(/* turbopackIgnore: true */ candidate);
    const info = await stat(/* turbopackIgnore: true */ resolved);
    if (!info.isFile()) return null;
    const now = Date.now();
    if (now - info.mtimeMs < 2_000) return null;
    const parts = [`${resolved}\0${info.size}\0${info.mtimeMs}\0${info.ctimeMs}\0${info.ino}`];
    for (const arg of fixedArgs) {
      if (arg.includes("/") || arg.includes("\\")) {
        try {
          const argReal = await realpath(/* turbopackIgnore: true */ arg);
          const argStat = await stat(/* turbopackIgnore: true */ argReal);
          if (argStat.isFile()) {
            if (now - argStat.mtimeMs < 2_000) return null;
            parts.push(`${argReal}\0${argStat.size}\0${argStat.mtimeMs}\0${argStat.ctimeMs}\0${argStat.ino}`);
            continue;
          }
        } catch {
          /* non-file arg */
        }
      }
      parts.push(arg);
    }
    return parts.join("\0");
  } catch {
    return null;
  }
}

export { exactSemver };

export function firstSemver(text: string): string | null {
  const match = /\bv?(\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?)\b/.exec(text);
  return match?.[1] ?? null;
}

/** Prefer the CLI's stdout when stderr contains an unrelated version string. */
export function covenVersionFromOutput(stdout: string, stderr: string): string | null {
  return firstSemver(stdout) ?? firstSemver(stderr);
}

export function displayCovenVersion({
  daemonVersion,
  installedVersion,
}: {
  daemonVersion?: string;
  installedVersion: string | null;
}): string | undefined {
  // On a local desktop, the daemon can be an older process left running
  // across a Coven CLI update. Settings describes the installed CLI the user
  // will launch next, so prefer that verified version whenever discovery found
  // one. Hub responses have no installedVersion and continue to display the
  // version reported by the remote daemon.
  const installed = exactSemver(installedVersion);
  if (installed && installed !== "0.0.0") return installed;

  const daemon = exactSemver(daemonVersion);
  if (daemon && daemon !== "0.0.0") return daemon;
  return undefined;
}

export async function installedCovenVersion(): Promise<string | null> {
  try {
    const { command, fixedArgs } = covenLaunchCommand();
    const env = covenWrapperSpawnEnv();
    const statKey = await resolveCovenStatKey(command, fixedArgs, env);
    if (statKey && cachedInstalledVersion?.key === statKey) {
      return cachedInstalledVersion.version;
    }
    const { stdout, stderr } = await execFileAsync(command, [...fixedArgs, "--version"], {
      windowsHide: true,
      env,
      timeout: 2500,
    });
    const version = covenVersionFromOutput(stdout, stderr);
    if (statKey && version) {
      cachedInstalledVersion = { key: statKey, version };
    }
    return version;
  } catch {
    return null;
  }
}
