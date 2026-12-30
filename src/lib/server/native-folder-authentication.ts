import { existsSync } from "node:fs";
import { execFile } from "node:child_process";
import path from "node:path";

/**
 * `true` after a fresh Touch ID or Windows Hello approval, `false` when the
 * person declined or let the prompt time out, and `"unavailable"` when no
 * prompt can appear here: Linux, no helper, or no usable Touch ID or Windows
 * Hello (the helper exits 2). Callers must treat anything but `true` as refusal.
 */
export type ProjectFolderAuthentication = boolean | "unavailable";

type Host = { platform: NodeJS.Platform; env: Readonly<Record<string, string | undefined>> };

/** The program that shows this device's own prompt, or null when it has none. */
export function folderAuthenticationCommand(reason: string, host: Host = process) {
  if (host.platform === "darwin") {
    return {
      file: path.join(process.cwd(), "native", "confirm-project-folder"),
      args: [reason],
      env: { PATH: "/usr/bin:/bin:/usr/sbin:/sbin" } as Record<string, string>,
    };
  }
  // The desktop app names its own signed program when it starts this server.
  const app = host.env.COVEN_CAVE_OUTSIDE_JOB_LAUNCHER;
  if (host.platform !== "win32" || !app || !path.win32.isAbsolute(app)) return null;
  // Windows can't start a graphical program without these.
  const env: Record<string, string> = {};
  for (const name of ["SystemRoot", "SystemDrive", "USERPROFILE", "LOCALAPPDATA", "APPDATA", "TEMP"]) {
    const value = host.env[name];
    if (value) env[name] = value;
  }
  return { file: app, args: ["--coven-confirm-project-folder", reason], env };
}

/** OS authentication only: no caller-supplied approval or test environment switch. */
export function authenticateProjectFolder(reason: string): Promise<ProjectFolderAuthentication> {
  const command = folderAuthenticationCommand(reason);
  if (!command || !existsSync(/* turbopackIgnore: true */ command.file)) return Promise.resolve("unavailable");
  return new Promise((resolve) => {
    execFile(/* turbopackIgnore: true */ command.file, command.args, {
      windowsHide: true,
      timeout: 90_000,
      maxBuffer: 1024,
      env: { ...command.env, NODE_ENV: process.env.NODE_ENV ?? "production" },
    }, (error) => {
      if (error === null) return resolve(true);
      // Exit 2: this device can't check for a person. A string code means the
      // helper could not be started at all.
      // execFile reports the exit status as a number on `code`, despite its type.
      const code: unknown = (error as { code?: unknown }).code;
      resolve(code === 2 || typeof code === "string" ? "unavailable" : false);
    });
  });
}
