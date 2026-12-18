import { lstat, mkdir } from "node:fs/promises";

type XStorage = "X storage" | "X publication storage";

export async function pathKind(target: string): Promise<"missing" | "file" | "directory" | "other"> {
  try {
    const info = await lstat(/* turbopackIgnore: true */ target);
    if (info.isSymbolicLink()) return "other";
    if (info.isFile()) return "file";
    if (info.isDirectory()) return "directory";
    return "other";
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return "missing";
    throw error;
  }
}

export async function ensureRealDirectory(target: string, storage: XStorage = "X storage"): Promise<void> {
  let kind = await pathKind(target);
  if (kind === "missing") {
    await mkdir(/* turbopackIgnore: true */ target, { recursive: true });
    kind = await pathKind(target);
  }
  if (kind !== "directory") {
    throw new Error(`${storage} path is not a directory or is a symlink: ${target}`);
  }
}

export async function assertRegularFileOrMissing(target: string, storage: XStorage = "X storage"): Promise<void> {
  const kind = await pathKind(target);
  if (kind !== "missing" && kind !== "file") {
    throw new Error(`${storage} file must be a regular file, not a symlink: ${target}`);
  }
}

export function newestXRecordsFirst<T extends { updatedAt: string }>(records: readonly T[]): T[] {
  return [...records].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}
