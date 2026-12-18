import { lstat, mkdir, readFile, realpath, stat } from "node:fs/promises";
import path from "node:path";
import { isAllowedNewProjectRoot } from "./project-paths.ts";
import { covenHome, familiarWorkspacesRoot, parseFamiliarWorkspacesStrict } from "../coven-paths.ts";
import { createProject, loadProjects } from "../cave-projects.ts";
import { overlapsCavePrivateState } from "../cave-private-state.ts";
import { parseFamiliarsToml } from "../onboarding-familiars.ts";
import { bootstrapWorkspaceAccess } from "../project-permissions.ts";
import { loadVisibleFamiliarRoster } from "./familiar-roster.ts";
import { removedFamiliarIds } from "./familiar-tombstones.ts";
import { isValidFamiliarId } from "./familiar-id.ts";

type Actor = { id: string; display_name?: string };

/** Only trusted roster entries or local declarations may provision a workspace.
 * Request parameters select from this list and never supply a filesystem root. */
export async function familiarWorkspaceProjects(roster: readonly Actor[] = [], provisionLocalRoster = true) {
  const file = path.join(/* turbopackIgnore: true */ covenHome(), "familiars.toml");
  const [raw, removed, existing] = await Promise.all([
    readFile(file, "utf8").catch(error => { if (error.code === "ENOENT") return ""; throw error; }),
    removedFamiliarIds(), loadProjects(),
  ]);
  const declaredRoots = parseFamiliarWorkspacesStrict(raw);
  const actors = new Map(roster.map(actor => [actor.id, actor.display_name || actor.id]));
  const declarations = parseFamiliarsToml(raw);
  for (const entry of declarations) actors.set(entry.id, entry.displayName || entry.id);
  for (const id of declaredRoots.keys()) if (!actors.has(id)) actors.set(id, id);
  const provision = new Set([...declarations.map(entry => entry.id), ...(provisionLocalRoster ? roster.map(actor => actor.id) : [])]);
  // Daemon-only familiars remain discoverable between roster refreshes.
  for (const project of existing) {
    const id = project.workspaceOwnerId;
    if (id && !actors.has(id)) actors.set(id, id);
  }
  const owners = new Map<string, string[]>();
  for (const [id, name] of actors) {
    if (!isValidFamiliarId(id) || removed.has(id)) continue;
    const custom = declaredRoots.get(id);
    const folder = custom ?? path.join(/* turbopackIgnore: true */ familiarWorkspacesRoot(), id);
    let root: string;
    try {
      if (!custom && provision.has(id)) await mkdir(folder, { recursive: true });
      if (!custom && (await lstat(folder)).isSymbolicLink()) continue;
      root = await realpath(folder);
      if (!isAllowedNewProjectRoot(root) || overlapsCavePrivateState(root) || !(await stat(root)).isDirectory()) continue;
    } catch (error) {
      if (["ENOENT", "ENOTDIR", "EEXIST", "EACCES", "EPERM", "ELOOP"].includes((error as NodeJS.ErrnoException).code ?? "")) continue;
      throw error;
    }
    const project = existing.find(p => p.root === folder || p.root === root || p.rootRealpath === root)
      ?? await createProject({ name: custom ? path.basename(folder) : name, root: folder, workspaceOwnerId: id });
    if (project.rootRealpath !== root || await realpath(project.root).catch(() => null) !== root) continue;
    if (project.workspaceOwnerId) await bootstrapWorkspaceAccess(id, project.id, root);
    owners.set(project.id, [...(owners.get(project.id) ?? []), id]);
  }
  return (await loadProjects()).map(project => ({
    ...project, workspaceFamiliarIds: owners.get(project.id) ?? [],
  }));
}

/** A first request can precede the roster screen, especially in a detached chat.
 * Verify a daemon-only actor before provisioning its conventional directory. */
export async function projectsIncludingFamiliarWorkspace(familiarId: string) {
  const projects = await familiarWorkspaceProjects();
  if (projects.some(project => project.workspaceFamiliarIds.includes(familiarId))) return projects;
  const roster = await loadVisibleFamiliarRoster();
  if (!roster.ok) return projects;
  const actor = roster.roster.find(entry => entry.id === familiarId);
  return actor ? familiarWorkspaceProjects([actor], roster.target.mode === "local") : projects;
}
