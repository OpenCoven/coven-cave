import { createHash, randomUUID } from "node:crypto";
import { lstat, mkdir, readFile, realpath } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { caveHome } from "./coven-paths.ts";
import { cavePrivateStatePath } from "./cave-private-state.ts";
import { writeJsonAtomic } from "./server/atomic-write.ts";
import { withProcessIntentLock } from "./server/process-intent-lock.ts";

export type ExactPathGrant = { path: string; access: "read" | "write" };
export type PathGrantSnapshot = { familiarId: string; sessionId: string; revision: string | null; paths: ExactPathGrant[]; homeIdentity?: string };
type Options = { home?: string; storeRoot?: string; withLock?: typeof withProcessIntentLock };
export class RuntimePathGrantError extends Error {
  readonly status: number;
  constructor(message: string, status = 409) { super(message); this.status = status; }
}
export const runtimePathGrantStoreRoot = () => path.join(/* turbopackIgnore: true */ cavePrivateStatePath(), "runtime-path-grants");

function assertScope(familiarId: string, sessionId: string) {
  if (!/^[a-z0-9_-]{1,64}$/.test(familiarId) || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,159}$/.test(sessionId)) {
    throw new RuntimePathGrantError("Choose a valid familiar and conversation ID.", 400);
  }
}
export function xAccountPaths(home = homedir()): ExactPathGrant[] {
  return [".xurl", ".xurl.migrating", ".xurl.migrating.bak", ".twurlrc"].map((name) => ({
    path: path.join(/* turbopackIgnore: true */ home, name), access: name === ".twurlrc" ? "read" : "write",
  }));
}

/** Inspect metadata only. No credential file is opened or created. */
export async function validateExactPaths(paths: readonly ExactPathGrant[], home = homedir()): Promise<void> {
  const expected = xAccountPaths(home);
  if (paths.length !== 4 || paths.some((entry, i) => entry.path !== expected[i].path || entry.access !== expected[i].access)) {
    throw new RuntimePathGrantError("Only the four exact X account paths are supported.", 400);
  }
  const canonicalHome = await realpath(/* turbopackIgnore: true */ home);
  for (const entry of paths) {
    // Missing final names are intentional. The parent must already exist and
    // is pinned again before every launch; never grant a nearest ancestor.
    if (await realpath(/* turbopackIgnore: true */ path.dirname(entry.path)) !== canonicalHome) {
      throw new RuntimePathGrantError("An X account path changed its parent.");
    }
    try {
      const info = await lstat(/* turbopackIgnore: true */ entry.path);
      if (info.isSymbolicLink()) throw new RuntimePathGrantError("An X account path is a symlink. Remove the alias before granting access.");
      if (!info.isFile() && !info.isDirectory()) throw new RuntimePathGrantError("An X account path is not a file or directory.");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  }
}

function storeFile(familiarId: string, sessionId: string, options: Options) {
  assertScope(familiarId, sessionId);
  const key = createHash("sha256").update(`${familiarId}\0${sessionId}`).digest("hex");
  return path.join(/* turbopackIgnore: true */ options.storeRoot ?? runtimePathGrantStoreRoot(), `${key}.json`);
}

async function assertStoreDirectory(root: string, create = false, managed = false) {
  if (create) await mkdir(/* turbopackIgnore: true */ root, { recursive: true, mode: 0o700 });
  // Refuse a symlink in place of the grant directory itself.
  const info = await lstat(/* turbopackIgnore: true */ root);
  if (!info.isDirectory() || info.isSymbolicLink()) throw new RuntimePathGrantError("Runtime grant storage is unavailable.");
  if (managed) {
    const [home, directory] = await Promise.all([realpath(/* turbopackIgnore: true */ caveHome()), realpath(/* turbopackIgnore: true */ root)]);
    const relative = path.relative(/* turbopackIgnore: true */ home, directory);
    if (!relative || relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
      throw new RuntimePathGrantError("Runtime grant storage must remain inside protected Cave state.");
    }
  }
}

export async function loadPathGrant(familiarId: string, sessionId: string, options: Options = {}): Promise<PathGrantSnapshot> {
  const file = storeFile(familiarId, sessionId, options);
  let record: { familiarId?: unknown; sessionId?: unknown; revision?: unknown; enabled?: unknown; homeIdentity?: unknown };
  try {
    await assertStoreDirectory(path.dirname(file), false, !options.storeRoot);
    if ((await lstat(/* turbopackIgnore: true */ file)).isSymbolicLink()) throw new RuntimePathGrantError("Runtime grant storage is unavailable.");
    record = JSON.parse(await readFile(/* turbopackIgnore: true */ file, "utf8"));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { familiarId, sessionId, revision: null, paths: [] };
    throw new RuntimePathGrantError("Runtime grant storage is unavailable. Review it before launching.");
  }
  if (record.familiarId !== familiarId || record.sessionId !== sessionId || typeof record.enabled !== "boolean" ||
      typeof record.revision !== "string" || !/^[0-9a-f-]{36}$/.test(record.revision) || (record.enabled && (familiarId !== "charm" || typeof record.homeIdentity !== "string"))) {
    throw new RuntimePathGrantError("Runtime grant storage is invalid. Review it before launching.");
  }
  return { familiarId, sessionId, revision: record.revision, paths: record.enabled ? xAccountPaths(options.home) : [], ...(record.enabled ? { homeIdentity: record.homeIdentity as string } : {}) };
}

export async function setPathGrant(input: { familiarId: string; sessionId: string; enabled: boolean; expectedRevision: string | null }, options: Options = {}): Promise<PathGrantSnapshot> {
  if (input.familiarId !== "charm") throw new RuntimePathGrantError("X account path grants are scoped to Charm.", 400);
  const file = storeFile(input.familiarId, input.sessionId, options);
  await assertStoreDirectory(path.dirname(file), true, !options.storeRoot);
  return (options.withLock ?? withProcessIntentLock)({ intentsDirectory: path.join(/* turbopackIgnore: true */ path.dirname(file), "intents"), label: "runtime-path-grants" }, async () => {
    const before = await loadPathGrant(input.familiarId, input.sessionId, options);
    if (before.revision !== input.expectedRevision) throw new RuntimePathGrantError("The grant changed. Reload it before saving.");
    if (input.enabled) await validateExactPaths(xAccountPaths(options.home), options.home);
    const revision = randomUUID();
    await writeJsonAtomic(file, { familiarId: input.familiarId, sessionId: input.sessionId, revision, enabled: input.enabled, homeIdentity: await realpath(/* turbopackIgnore: true */ options.home ?? homedir()) });
    return loadPathGrant(input.familiarId, input.sessionId, options);
  });
}

export async function assertPathGrantCurrent(snapshot: PathGrantSnapshot, options: Options = {}): Promise<void> {
  const current = await loadPathGrant(snapshot.familiarId, snapshot.sessionId, options);
  if (current.revision !== snapshot.revision) throw new RuntimePathGrantError("The runtime path grant changed. Start a fresh turn.");
  if (current.paths.length) {
    if (current.homeIdentity !== await realpath(/* turbopackIgnore: true */ options.home ?? homedir())) throw new RuntimePathGrantError("The account paths changed their home directory. Review the grant before continuing.");
    await validateExactPaths(current.paths, options.home);
  }
}
