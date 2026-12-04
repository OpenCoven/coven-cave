import { lstat, readdir } from "node:fs/promises";
import path from "node:path";

// Recursive fs.watch can coalesce atomic editor saves or omit a filename.
// Compare metadata periodically; only changed paths need a byte comparison.
export async function createSourceReconciler(source, sync, { include = () => true, syncExisting = false } = {}) {
  async function snapshot() {
    const versions = new Map();
    const entries = await readdir(source, { recursive: true, withFileTypes: true });
    for (const entry of entries) {
      const filename = path.join(entry.parentPath, entry.name);
      const relative = path.relative(source, filename);
      if (!include(relative, entry)) continue;
      if (entry.isDirectory()) {
        versions.set(relative, "directory");
        continue;
      }
      try {
        const info = await lstat(filename, { bigint: true });
        versions.set(relative, [info.ino, info.size, info.ctimeNs, info.mtimeNs].join(":"));
      } catch (error) {
        if (error.code !== "ENOENT" && error.code !== "ENOTDIR") throw error;
      }
    }
    return versions;
  }

  let previous = syncExisting ? new Map() : await snapshot();
  return async function reconcile() {
    const current = await snapshot();
    for (const [file, version] of current) {
      if (previous.get(file) !== version) await sync(file);
    }
    for (const file of previous.keys()) {
      if (!current.has(file)) await sync(file);
    }
    previous = current;
  };
}
