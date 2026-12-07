import { lstat, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

export function createCaveHomeRecoveryFixture() {
  const roots: string[] = [];

  async function home(name: string) {
    const root = await mkdtemp(path.join(tmpdir(), `cave-home-${name}-`));
    roots.push(root);
    const coven = path.join(root, ".coven");
    process.env.COVEN_HOME = coven;
    delete process.env.COVEN_CAVE_HOME;
    delete process.env.COVEN_PREFERENCES_PATH;
    delete process.env.COVEN_THEME_PATH;
    delete process.env.COVEN_BACKDROP_PATH;
    await mkdir(coven, { recursive: true });
    return { root, coven, cave: path.join(coven, "cave") };
  }

  async function dispose() {
    for (const root of roots) await rm(root, { recursive: true, force: true });
  }

  return { home, dispose };
}

export async function json(target: string) {
  return JSON.parse(await readFile(target, "utf8"));
}

export async function kind(target: string) {
  try {
    const value = await lstat(target);
    return value.isSymbolicLink() ? "symlink" : value.isDirectory() ? "dir" : "file";
  } catch {
    return "missing";
  }
}

export async function denySymlink() {
  const error = new Error("Administrator privilege required") as NodeJS.ErrnoException;
  error.code = "EPERM";
  throw error;
}

// Native Windows requires Developer Mode or elevated privilege for file
// symlinks. Keep the tests that use a real link when the host permits one;
// the explicit `denySymlink` cases below still cover the normal fallback.
export async function probeNativeFileSymlink() {
  const root = await mkdtemp(path.join(tmpdir(), "cave-home-symlink-probe-"));
  const target = path.join(root, "target");
  const link = path.join(root, "link");
  try {
    await writeFile(target, "probe", "utf8");
    await symlink("target", link, "file");
    return true;
  } catch (error) {
    if (process.platform === "win32" && (error as NodeJS.ErrnoException).code === "EPERM") {
      return false;
    }
    throw error;
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

export const baseState = () => ({
  sessionFamiliar: {}, sessionTitles: {}, sessionArchived: {}, sessionSacrificed: {},
  sessionKeep: {}, sessionArchiveExtendedUntil: {}, sessionOwned: {}, mergedPrAutoArchived: {},
  travel: {
    manualOffline: false, hubUnreachableSince: null, lastHubReachableAt: null,
    staleCache: false, localSubdaemonWakeRequestedAt: null, localBindHost: "127.0.0.1",
    offlineQueue: [],
  },
});
