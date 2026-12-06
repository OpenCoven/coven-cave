import { randomBytes } from "node:crypto";
import { realpathSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";

export type { CaveProject } from "./cave-projects-types.ts";
export {
  dedupeProjectsByRoot,
  normalizeProjectRoot,
  sortProjectsAlphabetically,
} from "./cave-projects-types.ts";
import type { CaveProject } from "./cave-projects-types.ts";
import { realpathNativeOrResolve } from "./server/canonical-path.ts";
import { readCachedStore } from "./server/store-read-cache.ts";
import { dedupeProjectsByRoot as dedupeByRoot } from "./cave-projects-types.ts";
import { caveHome } from "./coven-paths.ts";
import { withCaveHomeReconciledStore, withCaveHomeReconciledStores } from "./server/cave-home-migration.ts";

type ProjectsFile = {
  version: 1;
  projects: CaveProject[];
};

export function projectsFilePath(): string {
  return (
    process.env.CAVE_PROJECTS_PATH_OVERRIDE ??
    path.join(/* turbopackIgnore: true */ caveHome(), "projects.json")
  );
}

// Expand a leading ~ — a manually-typed ~/code/app was stored literally and
// never matched the daemon's absolute project_root, so Sessions/Git/Tasks
// stayed empty and the project looked dead (cave-psp8).
function expandHomeShortcut(root: string): string {
  const trimmed = root.trim();
  if (trimmed === "~") return homedir();
  if (trimmed.startsWith("~/") || trimmed.startsWith("~\\")) {
    return path.join(/* turbopackIgnore: true */ homedir(), trimmed.slice(2));
  }
  return trimmed;
}

/**
 * Server-side project root: {@link normalizeProjectRoot} PLUS `~` expansion.
 *
 * Deliberately NOT merged into the display normalizer (cave-zz12). Expanding
 * `~` changes what a root normalizes to, and roots are the keys of persisted
 * stores — IDB projectAvatars, cave:chat:project-overrides, comux pins and
 * order — so folding this into the shared normalizer silently re-keys them and
 * avatars and pins vanish for existing users. Unifying the two needs a
 * migration pass, tracked separately; until then the divergence is explicit
 * and named rather than an anonymous private duplicate.
 *
 * Not a security boundary either: resolveAllowedProjectPath / trustedProjectCwd
 * do their own validation and must not be routed through any display path.
 */
function normalizeRootExpandingHome(root: string): string {
  const normalized = expandHomeShortcut(root).replace(/\\/g, "/");
  let endIndex = normalized.length;
  while (endIndex > 0 && normalized[endIndex - 1] === "/") endIndex--;
  return normalized.slice(0, endIndex) || "/";
}

function nanoid(len = 10): string {
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  const bytes = randomBytes(len);
  return Array.from(bytes, (byte) => chars[byte % chars.length]).join("");
}

async function readFileOrNull(filePath: string): Promise<string | null> {
  try {
    return await readFile(filePath, "utf8");
  } catch {
    return null;
  }
}

async function writeProjectsFile(filePath: string, data: string): Promise<void> {
  await mkdir(path.dirname(filePath), { recursive: true });
  await writeFile(filePath, data, "utf8");
}

// Serialize mutating operations so concurrent API calls don't clobber each other.
let writeMutex: Promise<unknown> = Promise.resolve();
function withWriteMutex<T>(fn: () => Promise<T>): Promise<T> {
  const next = writeMutex.then(fn, fn);
  writeMutex = next.then(
    () => undefined,
    () => undefined,
  );
  return next;
}

function withProjectsStore<T>(operation: () => Promise<T>, alsoStores: readonly string[] = []): Promise<T> {
  const own = process.env.CAVE_PROJECTS_PATH_OVERRIDE ? [] : ["cave-projects.json"];
  if (alsoStores.length === 0) {
    return own.length === 0 ? operation() : withCaveHomeReconciledStore("cave-projects.json", operation);
  }
  // The store lock isn't reentrant, so a check that reads another store
  // shares this one acquisition instead of taking its own inside.
  return withCaveHomeReconciledStores([...own, ...alsoStores], operation);
}

/**
 * A check that runs inside the registry mutex before a project's folder
 * changes, and throws to refuse the move. `stores` are the other Cave stores
 * it reads; they are reconciled under the registry's own lock.
 */
export type ProjectRootChangeGuard = {
  stores: () => readonly string[];
  check: (project: CaveProject, nextRoot: string) => Promise<void>;
};

async function loadProjectsUnlocked(): Promise<CaveProject[]> {
  const raw = await readFileOrNull(projectsFilePath());
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as Partial<ProjectsFile>;
    if (!Array.isArray(parsed.projects)) return [];
    // Dedupe at the source of truth: the normalized path IS the project
    // identity. createProject/patchProject keep new writes one-per-root, but
    // duplicates persisted before that guard (or written by hand) would
    // otherwise leak into every server consumer (projectById,
    // trustedProjectCwd, permission filtering) while the UI hid them via
    // dedupeProjectsByRoot — a client/server divergence. Newest record wins;
    // the next mutation persists the deduped list, self-healing the file.
    // Serve ONE root form (cave-2x1em). createProject has persisted the
    // expanded root since cave-psp8, but records written before that still
    // hold a literal `~/...`, so the same folder reaches clients as two
    // different strings depending on when it was added — and roots are the
    // keys of the client's avatar, chat-override and comux stores.
    //
    // The display normalizer deliberately does NOT expand `~`: it runs in the
    // browser, which has no home directory. So the split is closed here, on
    // the side that knows the homedir, rather than by shipping one to the
    // client. `legacyRoot` carries the old key so the client can re-key what
    // it already stored; it is response-only and never written back.
    return dedupeByRoot(parsed.projects, normalizeRootExpandingHome).map((project) => {
      const expanded = normalizeRootExpandingHome(project.root);
      if (expanded === project.root) return project;
      return { ...project, root: expanded, legacyRoot: project.root };
    });
  } catch {
    return [];
  }
}

export async function loadProjects(): Promise<CaveProject[]> {
  // Keyed on the resolved path so a CAVE_PROJECTS_PATH_OVERRIDE — which
  // `withProjectsStore` also honours by skipping the lock entirely — can never
  // be served the canonical store's entry, or the reverse.
  return readCachedStore(projectsFilePath(), () => withProjectsStore(loadProjectsUnlocked));
}

/** Registry mutex for callers that already reconcile every involved store. */
export function withProjectRegistryMutex<T>(
  operation: (projects: CaveProject[]) => Promise<T>,
): Promise<T> {
  return withWriteMutex(async () => operation(await loadProjectsUnlocked()));
}

/**
 * Coordinate a project-registry snapshot with a dependent durable write.
 *
 * The callback receives a registry snapshot while the same mutex that guards
 * create/patch/delete owns the registry. Consumers that persist a decision
 * based on project IDs must use this rather than loading first and writing a
 * different store later; otherwise a concurrent registration can turn a
 * valid permission record into a stale one between those two operations.
 */
export function withProjectRegistryLock<T>(
  operation: (projects: CaveProject[]) => Promise<T>,
): Promise<T> {
  return withProjectsStore(() => withProjectRegistryMutex(operation));
}

async function saveProjects(projects: CaveProject[]): Promise<void> {
  // Strip legacyRoot before it reaches disk. loadProjectsUnlocked attaches it
  // in memory so the client can follow a moved root, and every mutation path
  // (create/patch/delete) writes back the array that load returned — so without
  // this the transitional marker would be persisted, and then re-attached on
  // the next read of a record that no longer needs it. A response-only field
  // has to be stripped at the boundary that writes, not merely documented as
  // response-only.
  const file: ProjectsFile = {
    version: 1,
    projects: projects.map(({ legacyRoot: _legacyRoot, ...project }) => project),
  };
  await writeProjectsFile(projectsFilePath(), JSON.stringify(file, null, 2));
}

/**
 * The folder pin (#6215): a root's realpath in on-disk letter case, the
 * namespace Chat's launch gate compares in (#6216). Only registration, a root
 * change and confirm-folder set it, and each is a person naming the folder.
 * A root that is not a local absolute path gets no pin, so it never launches.
 */
function folderPin(root: string): string | undefined {
  if (!path.isAbsolute(root)) return undefined;
  try {
    return realpathSync.native(/* turbopackIgnore: true */ root);
  } catch {
    return undefined;
  }
}

export function createProject(input: {
  workspaceOwnerId?: string;
  name: string;
  root: string;
  color?: string;
  /** Canonical GitHub repository link — callers validate/normalize first. */
  repoUrl?: string;
}): Promise<CaveProject> {
  // Capture the named directory before awaiting registry I/O. A link changed
  // while registration waits must fail launch, not silently become its pin.
  const root = normalizeRootExpandingHome(input.root);
  const pin = folderPin(root);
  return withProjectsStore(() => withWriteMutex(async () => {
    const projects = await loadProjectsUnlocked();
    // One project per root. Creating at an already-registered root would persist
    // a duplicate on disk that the UI hides via dedupeProjectsByRoot but the
    // server (projectById / trustedProjectCwd) can still resolve to — a
    // client/server divergence. Return the existing project idempotently instead
    // ("this folder is already a project → here it is").
    const existing = projects.find((entry) => normalizeRootExpandingHome(entry.root) === root)
      ?? (input.workspaceOwnerId && pin ? projects.find(entry => entry.rootRealpath === pin && folderPin(entry.root) === pin) : undefined);
    if (existing) return existing;
    const now = new Date().toISOString();
    const project: CaveProject = {
      id: nanoid(),
      name: input.name.trim(),
      root,
      color: input.color,
      createdAt: now,
      updatedAt: now,
    };
    if (input.workspaceOwnerId) project.workspaceOwnerId = input.workspaceOwnerId;
    if (input.repoUrl) project.repoUrl = input.repoUrl;
    if (pin) project.rootRealpath = pin;
    await saveProjects([...projects, project]);
    return project;
  }));
}

export function patchProject(
  id: string,
  // color: string sets an explicit tint; null clears it (back to the auto
  // root-hash tint); undefined leaves it untouched. repoUrl follows the same
  // string-sets / null-clears / undefined-keeps contract. An applied root
  // change moves the folder pin (#6215) with it.
  patch: { name?: string; root?: string; color?: string | null; repoUrl?: string | null },
  rootChangeGuard?: ProjectRootChangeGuard,
  confirmedChange?: { previousRoot: string; realpath: string },
): Promise<CaveProject | null> {
  const guarded = rootChangeGuard && patch.root !== undefined ? rootChangeGuard : undefined;
  return withProjectsStore(() => withWriteMutex(async () => {
    const projects = await loadProjectsUnlocked();
    const idx = projects.findIndex((project) => project.id === id);
    if (idx < 0) return null;
    const current = projects[idx];
    // A root change that would collide with a *different* project is dropped —
    // it keeps the one-project-per-root invariant that createProject enforces, so
    // a rename-onto-another-root can't fork the on-disk store into two entries
    // for one path. Name/color still apply.
    let nextRoot = current.root;
    let rootChanged = false;
    if (patch.root !== undefined) {
      const candidate = normalizeRootExpandingHome(patch.root);
      const collides = projects.some(
        (entry) => entry.id !== id && normalizeRootExpandingHome(entry.root) === candidate,
      );
      if (!collides) {
        nextRoot = candidate;
        rootChanged = true;
      }
    }
    if (guarded && nextRoot !== current.root) await guarded.check(current, nextRoot);
    const updated: CaveProject = {
      ...current,
      name: patch.name !== undefined ? patch.name.trim() : current.name,
      root: nextRoot,
      updatedAt: new Date().toISOString(),
    };
    if (nextRoot !== current.root) delete updated.workspaceOwnerId;
    if (patch.color !== undefined) {
      if (patch.color === null) delete updated.color;
      else updated.color = patch.color;
    }
    if (patch.repoUrl !== undefined) {
      if (patch.repoUrl === null) delete updated.repoUrl;
      else updated.repoUrl = patch.repoUrl;
    }
    if (rootChanged) {
      const pin = folderPin(nextRoot);
      if (confirmedChange && (current.root !== confirmedChange.previousRoot || pin !== confirmedChange.realpath)) {
        return null;
      }
      if (pin) updated.rootRealpath = pin;
      else delete updated.rootRealpath;
    }
    const next = [...projects];
    next[idx] = updated;
    await saveProjects(next);
    return updated;
  }), guarded?.stores() ?? []);
}

/**
 * Pin a project to the folder its root resolves to now: the explicit
 * confirm-folder action in project settings (#6215). The root is validated
 * and pinned under the registry lock, so the pin always describes the root the
 * record holds, even if another edit moves that root concurrently. The root
 * itself is never rewritten; it keys client stores. Resolves null for an
 * unknown id and keeps the previous pin when validation fails.
 */
export function confirmProjectRoot(
  id: string,
  validateRoot: (root: string) => { ok: true; root: string } | { ok: false; error: string },
  expected?: { root: string; realpath: string },
): Promise<{ ok: true; project: CaveProject } | { ok: false; error: string } | null> {
  return withProjectsStore(() => withWriteMutex(async () => {
    const projects = await loadProjectsUnlocked();
    const idx = projects.findIndex((project) => project.id === id);
    if (idx < 0) return null;
    const validated = validateRoot(projects[idx].root);
    if (!validated.ok) return { ok: false, error: validated.error };
    const pin = folderPin(validated.root);
    if (!pin) return { ok: false, error: "root must be an absolute path" };
    if (expected && (projects[idx].root !== expected.root || pin !== expected.realpath)) {
      return { ok: false, error: "The folder changed during confirmation. Review the folder and confirm it again." };
    }
    const updated: CaveProject = {
      ...projects[idx],
      rootRealpath: pin,
      updatedAt: new Date().toISOString(),
    };
    const next = [...projects];
    next[idx] = updated;
    await saveProjects(next);
    return { ok: true, project: updated };
  }));
}

export function deleteProject(id: string): Promise<boolean> {
  return withProjectsStore(() => withWriteMutex(async () => {
    const projects = await loadProjectsUnlocked();
    const next = projects.filter((project) => project.id !== id);
    if (next.length === projects.length) return false;
    await saveProjects(next);
    return true;
  }));
}

export async function seedDefaultProjectsIfEmpty(): Promise<void> {
  // No-op: seeding with hard-coded developer paths makes no sense for other users.
  // Projects are created via the UI or POST /api/projects.
}

export function projectForRoot(
  root: string | null | undefined,
  projects: CaveProject[],
): CaveProject | null {
  if (!root?.trim()) return null;
  const normalized = normalizeRootExpandingHome(root);
  return projects.find((project) => normalizeRootExpandingHome(project.root) === normalized) ?? null;
}

// The on-disk path an existing local directory has right now. Only `~` is
// expanded: the path is otherwise taken as spelled, so a backslash stays part
// of a POSIX name. `.native` returns the on-disk letter case, matching the
// runtime cwd that resolveLocalRuntimeCwd persists.
function existingRealpath(root: string | null | undefined): string | null {
  if (!root?.trim()) return null;
  const expanded = expandHomeShortcut(root);
  if (!path.isAbsolute(expanded)) return null;
  try {
    return realpathSync.native(/* turbopackIgnore: true */ expanded);
  } catch {
    return null;
  }
}

/**
 * A registered root in the canonical on-disk namespace: `existing` is its
 * realpath when the directory exists (null otherwise), and `resolved` its
 * nearest-existing-ancestor form, which also places a root that does not
 * exist yet in that namespace for containment checks. Both are null for a
 * root that is not a local absolute path, so it never contains anything.
 */
export type CanonicalProjectRoot = (project: CaveProject) => {
  existing: string | null;
  resolved: string | null;
};

/**
 * Each registered root's canonical forms, resolved at most once for the life
 * of the returned function. Share one across the lookup steps of a single
 * registry answer so no root is canonicalized twice (#6216).
 */
export function canonicalProjectRootCache(): CanonicalProjectRoot {
  const cache = new Map<string, { existing: string | null; resolved: string | null }>();
  return (project) => {
    // A saved pin is directory identity, not another path to resolve. Keeping
    // it recognizes persisted resumes even after the registered alias moves.
    if (project.rootRealpath && path.isAbsolute(project.rootRealpath)) {
      return { existing: project.rootRealpath, resolved: project.rootRealpath };
    }
    let entry = cache.get(project.root);
    if (!entry) {
      const expanded = expandHomeShortcut(project.root);
      const existing = existingRealpath(project.root);
      const resolved = existing ?? (path.isAbsolute(expanded) ? realpathNativeOrResolve(expanded) : null);
      entry = { existing, resolved };
      cache.set(project.root, entry);
    }
    return entry;
  };
}

/**
 * Every registered project whose root is the same existing directory as
 * `root`, compared in the filesystem's canonical namespace.
 *
 * `projectForRoot` compares spellings, so a project registered through an
 * alias — a symlinked ancestor (macOS `/tmp -> /private/tmp` being the
 * everyday case) or another letter case on a case-insensitive volume — never
 * matched the realpathed cwd a chat persists and resumes from, and the resumed
 * turn failed closed as unregistered (#6210).
 *
 * Identity is the directory each spelling names right now: a path that does
 * not exist has none, and for this comparison a registered symlink retargeted
 * elsewhere stops naming its old target. Equality only, never containment or a
 * shared prefix, and a root that is not a local absolute path never takes part.
 */
export function projectsForCanonicalRoot(
  root: string | null | undefined,
  projects: CaveProject[],
  canonicalRoot: CanonicalProjectRoot = canonicalProjectRootCache(),
): CaveProject[] {
  const target = existingRealpath(root);
  if (!target) return [];
  return projects.filter((project) => canonicalRoot(project).existing === target);
}

/**
 * The one registered project {@link projectsForCanonicalRoot} finds. Two
 * records naming one directory are ambiguous, so this returns null rather than
 * choosing whose grant applies. Matching a project only selects which grant
 * the caller must hold; it concedes no access.
 */
export function projectForCanonicalRoot(
  root: string | null | undefined,
  projects: CaveProject[],
  canonicalRoot: CanonicalProjectRoot = canonicalProjectRootCache(),
): CaveProject | null {
  const matches = projectsForCanonicalRoot(root, projects, canonicalRoot);
  return new Set(matches.map((project) => project.id)).size === 1 ? matches[0] : null;
}

export function projectById(
  id: string | null | undefined,
  projects: CaveProject[],
): CaveProject | null {
  if (!id) return null;
  return projects.find((project) => project.id === id) ?? null;
}

/**
 * The server-trusted working directory for a card assigned to `projectId`: the
 * project's own root, loaded server-side. A card's `cwd` must never be taken
 * from a client body alongside a `projectId` — the two could contradict, and a
 * mismatched cwd then feeds board search (`cwd:` token), display, and the
 * no-project chat fallback (cave-pw83). Returns `{ ok: false }` when the id
 * doesn't resolve so the caller can reject with a 409.
 */
export async function trustedProjectCwd(
  projectId: string,
): Promise<{ ok: true; root: string } | { ok: false }> {
  const project = projectById(projectId, await loadProjects());
  return project ? { ok: true, root: project.root } : { ok: false };
}
