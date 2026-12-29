import { randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { caveHome } from "./coven-paths.ts";
import {
  CavePrivateStateGrantError,
  canonicalPathForOverlap,
  cavePrivateStatePath,
  displayFolder,
  findPrivateStateOverlap,
  overlapsCavePrivateState,
  privateStateMoveMessage,
  privateStateOverlapMessage,
  privateStateRelation,
  type PrivateStateOverlap,
} from "./cave-private-state.ts";
import { withCaveHomeReconciledStore, withCaveHomeReconciledStores } from "./server/cave-home-migration.ts";
import { createTransactionQueue, writeJsonAtomic } from "./server/atomic-write.ts";
import { invalidateCachedStore, readCachedStore } from "./server/store-read-cache.ts";

import { loadProjects, projectForRoot, withProjectRegistryMutex, type ProjectRootChangeGuard } from "./cave-projects.ts";
import type { CaveProject } from "./cave-projects-types.ts";
import {
  accessLevelSatisfies,
  normalizeAccessLevel,
  requiredAccessLevel,
  resolveEffectiveAccess,
  type EffectiveProjectAccess,
  type ProjectAccessLevel,
  type ProjectPermissionSurface,
} from "./project-access-levels.ts";

export {
  requiredAccessLevel,
  type EffectiveProjectAccess,
  type ProjectAccessLevel,
  type ProjectPermissionSurface,
} from "./project-access-levels.ts";

export { CavePrivateStateGrantError } from "./cave-private-state.ts";

export type ProjectGrantSource = "bootstrap" | "human";
export type ProjectAccessDecision = "allow" | "deny";

export type ProjectGrant = {
  familiarId: string;
  projectId: string;
  /** v1 grants predate levels and unlocked every surface → migrate as "write". */
  access: ProjectAccessLevel;
  source: ProjectGrantSource;
  grantedAt: string;
};

export type GroupProjectGrant = {
  projectId: string;
  access: ProjectAccessLevel;
  grantedAt: string;
};

/**
 * A named group of familiars sharing a base set of project grants. Membership
 * is by explicit familiar id — deliberately NOT keyed off the free-text
 * `role` display label, which can be renamed at any time and must never
 * silently change access.
 */
export type FamiliarAccessGroup = {
  id: string;
  name: string;
  description?: string;
  memberFamiliarIds: string[];
  projectGrants: GroupProjectGrant[];
  createdAt: string;
  updatedAt: string;
};

export type GrantProposal = {
  id: string;
  proposedBy: string;
  targetFamiliarId: string;
  projectId: string;
  /** Level the grant will carry when accepted; legacy proposals imply "write". */
  access?: ProjectAccessLevel;
  status: "pending" | "accepting" | "accepted" | "rejected";
  createdAt: string;
  /** Set when the human accepts; the grant only materializes at `finalizesAt`. */
  acceptedAt?: string;
  /** End of the undo window. Absent on legacy/pending/rejected proposals. */
  finalizesAt?: string;
};

/**
 * Delayed acceptance (cave-6mdg): accepting a proposal opens a short undo
 * window instead of granting instantly. The grant materializes lazily once
 * the window elapses; until then the human can undo back to `pending`.
 */
export const GRANT_ACCEPT_UNDO_WINDOW_MS = 30_000;

export type PermissionAuditReason =
  | "grant"
  | "group"
  | "supreme"
  | "missing-grant"
  | "insufficient-access";

export type PermissionAuditEntry = {
  id: string;
  at: string;
  familiarId: string;
  projectId: string;
  surface: ProjectPermissionSurface;
  decision: ProjectAccessDecision;
  reason: PermissionAuditReason;
  /** Level the surface demanded. Legacy entries (v1, binary grants) omit it. */
  requiredAccess?: ProjectAccessLevel;
};

/**
 * Who performed a grant change. `permissionAudit` answers "was this familiar
 * allowed to do X"; this answers "who widened this, when, and from what" —
 * a different question the check log structurally cannot serve.
 */
export type GrantChangeActor = "loopback" | "mobile" | "system";

export type GrantChangeKind = "direct" | "group" | "project-removed" | "bootstrap";

export type GrantChangeEntry = {
  id: string;
  at: string;
  familiarId: string;
  projectId: string;
  /** Level before the change; null when there was no grant. */
  from: ProjectAccessLevel | null;
  /** Level after the change; null when the grant was removed. */
  to: ProjectAccessLevel | null;
  /** Where the write came from — the desktop, the paired phone, or the app itself. */
  actor: GrantChangeActor;
  /** Which surface of the model changed: a direct grant, a group grant, … */
  kind: GrantChangeKind;
  /** Provenance recorded on the grant itself (human, bootstrap, …). */
  source?: ProjectGrantSource;
  /** Access group id, when kind is "group". */
  groupId?: string;
};

export type ProjectPermissionRepairAudit = {
  at: string;
  kind: "orphan-project-repair";
  directGrants: number;
  groupGrants: number;
  proposals: number;
  orphanProjectIds: string[];
};

export type ProjectPermissionIntegrityReport = {
  directGrants: number;
  groupGrants: number;
  proposals: number;
  orphanProjectIds: string[];
};

type ProjectPermissionsFile = {
  version: 2;
  projectGrants: ProjectGrant[];
  accessGroups: FamiliarAccessGroup[];
  grantProposals: GrantProposal[];
  permissionAudit: PermissionAuditEntry[];
  /**
   * Grant-change log. Separate from permissionAudit on purpose: that array
   * holds 1000s of check decisions with a check-shaped schema, and widening it
   * would force every existing entry to be reinterpreted.
   */
  grantAudit: GrantChangeEntry[];
  repairAudit: ProjectPermissionRepairAudit[];
};

type HumanPermissionConfigFile = {
  version: 1;
  supremeFamiliarId: string;
  /**
   * Desktop opt-in (default false): verified-mobile requests — the human's
   * paired phone — may grant/revoke projects and decide grant proposals.
   * Mutable only from a loopback (desktop) origin; the phone can never flip
   * its own write access on.
   */
  allowMobileGrantMutations: boolean;
  /**
   * Desktop opt-in (default false): the human's paired phone may write
   * project files without a familiar context (the iOS Code editor's Save).
   * Familiar-scoped writes keep full grant enforcement regardless.
   */
  allowMobileFileWrites: boolean;
  /**
   * Desktop opt-in (default false): the human's paired phone may mutate the
   * canvas (generate/refine/annotate/delete artifacts, move layout). Off
   * keeps the iOS Canvas tab in view mode — the gallery and previews stay
   * fully readable.
   */
  allowMobileCanvasWrites: boolean;
  /**
   * Desktop opt-in (default false): the human's paired phone may review and
   * run one Bash block from a saved chat reply, confined to that project and
   * without network access. Terminal access stays desktop-only regardless.
   */
  allowMobileCommandRuns: boolean;
};

export type ProjectAccessContext = {
  familiarId: string | null | undefined;
};

const DEFAULT_SUPREME_FAMILIAR_ID = "supreme";

function permissionsFilePath(): string {
  return (
    process.env.CAVE_PROJECT_PERMISSIONS_PATH_OVERRIDE ??
    path.join(/* turbopackIgnore: true */ caveHome(), "project-permissions.json")
  );
}

function humanPermissionConfigPath(): string {
  return (
    process.env.CAVE_PERMISSION_CONFIG_PATH_OVERRIDE ??
    path.join(/* turbopackIgnore: true */ caveHome(), "permission-config.json")
  );
}

function emptyFile(): ProjectPermissionsFile {
  return {
    version: 2,
    projectGrants: [],
    accessGroups: [],
    grantProposals: [],
    permissionAudit: [],
    grantAudit: [],
    repairAudit: [],
  };
}

async function readJsonFile<T>(filePath: string): Promise<T | null> {
  try {
    return JSON.parse(await readFile(filePath, "utf8")) as T;
  } catch {
    return null;
  }
}

async function writeJsonFile(filePath: string, value: unknown): Promise<void> {
  await mkdir(path.dirname(filePath), { recursive: true });
  await writeFile(filePath, JSON.stringify(value, null, 2), "utf8");
  invalidateCachedStore(filePath);
}

const withWriteMutex = createTransactionQueue();

function withProjectPermissionsStore<T>(operation: () => Promise<T>): Promise<T> {
  if (process.env.CAVE_PROJECT_PERMISSIONS_PATH_OVERRIDE) return operation();
  return withCaveHomeReconciledStore("cave-project-permissions.json", operation);
}

const permissionStores = (): string[] =>
  process.env.CAVE_PROJECT_PERMISSIONS_PATH_OVERRIDE ? [] : ["cave-project-permissions.json"];

/**
 * One transaction over the project registry and the grants. The registry
 * mutex is held while the grants are read, checked and saved, so a project's
 * folder can't move between a check that read it and the write that relied
 * on it (#6451). The lock order is registry, then grants, everywhere.
 */
function withRegistryAndGrants<T>(operation: (projects: CaveProject[]) => Promise<T>): Promise<T> {
  const run = () => withProjectRegistryMutex((projects) => withWriteMutex(() => operation(projects)));
  const stores = [
    ...(process.env.CAVE_PROJECTS_PATH_OVERRIDE ? [] : ["cave-projects.json"]),
    ...permissionStores(),
  ];
  return stores.length === 0 ? run() : withCaveHomeReconciledStores(stores, run);
}

async function loadHumanPermissionConfigUnlocked(): Promise<HumanPermissionConfigFile> {
  const parsed = await readJsonFile<Partial<HumanPermissionConfigFile>>(humanPermissionConfigPath());
  const supremeFamiliarId = parsed?.supremeFamiliarId?.trim() || DEFAULT_SUPREME_FAMILIAR_ID;
  // The mobile write-access flags fail closed: anything but literal true is off.
  return {
    version: 1,
    supremeFamiliarId,
    allowMobileGrantMutations: parsed?.allowMobileGrantMutations === true,
    allowMobileFileWrites: parsed?.allowMobileFileWrites === true,
    allowMobileCanvasWrites: parsed?.allowMobileCanvasWrites === true,
    allowMobileCommandRuns: parsed?.allowMobileCommandRuns === true,
  };
}

export async function loadHumanPermissionConfig(): Promise<HumanPermissionConfigFile> {
  const config = await readCachedStore(humanPermissionConfigPath(), () =>
    process.env.CAVE_PERMISSION_CONFIG_PATH_OVERRIDE
      ? loadHumanPermissionConfigUnlocked()
      : withCaveHomeReconciledStore("cave-permission-config.json", loadHumanPermissionConfigUnlocked),
  );
  const fromEnv = process.env.CAVE_SUPREME_FAMILIAR_ID?.trim();
  if (fromEnv) return { ...config, supremeFamiliarId: fromEnv };
  return config;
}

export type MobileWriteAccessConfig = {
  allowMobileGrantMutations: boolean;
  allowMobileFileWrites: boolean;
  allowMobileCanvasWrites: boolean;
  allowMobileCommandRuns: boolean;
};

export async function loadMobileWriteAccess(): Promise<MobileWriteAccessConfig> {
  const { allowMobileGrantMutations, allowMobileFileWrites, allowMobileCanvasWrites, allowMobileCommandRuns } =
    await loadHumanPermissionConfig();
  return { allowMobileGrantMutations, allowMobileFileWrites, allowMobileCanvasWrites, allowMobileCommandRuns };
}

/**
 * Persist the desktop's mobile write-access opt-ins. Callers are responsible
 * for gating this behind a loopback-origin check — the phone must never be
 * able to enable its own write access.
 */
export async function updateMobileWriteAccess(
  patch: Partial<MobileWriteAccessConfig>,
): Promise<MobileWriteAccessConfig> {
  const operation = async () => withWriteMutex(async () => {
    const current = await loadHumanPermissionConfigUnlocked();
    const next: HumanPermissionConfigFile = {
      ...current,
      allowMobileGrantMutations:
        patch.allowMobileGrantMutations ?? current.allowMobileGrantMutations,
      allowMobileFileWrites: patch.allowMobileFileWrites ?? current.allowMobileFileWrites,
      allowMobileCanvasWrites: patch.allowMobileCanvasWrites ?? current.allowMobileCanvasWrites,
      allowMobileCommandRuns: patch.allowMobileCommandRuns ?? current.allowMobileCommandRuns,
    };
    await writeJsonFile(humanPermissionConfigPath(), next);
    return {
      allowMobileGrantMutations: next.allowMobileGrantMutations,
      allowMobileFileWrites: next.allowMobileFileWrites,
      allowMobileCanvasWrites: next.allowMobileCanvasWrites,
      allowMobileCommandRuns: next.allowMobileCommandRuns,
    };
  });
  if (process.env.CAVE_PERMISSION_CONFIG_PATH_OVERRIDE) return operation();
  return withCaveHomeReconciledStore("cave-permission-config.json", operation);
}

function normalizeGrant(grant: Partial<ProjectGrant>): ProjectGrant | null {
  if (typeof grant?.familiarId !== "string" || typeof grant?.projectId !== "string") return null;
  return {
    familiarId: grant.familiarId,
    projectId: grant.projectId,
    // v1 grants have no `access` and unlocked every surface — migrate as write.
    access: normalizeAccessLevel(grant.access),
    source: grant.source === "bootstrap" ? "bootstrap" : "human",
    grantedAt: typeof grant.grantedAt === "string" ? grant.grantedAt : new Date().toISOString(),
  };
}

function normalizeAccessGroup(group: Partial<FamiliarAccessGroup>): FamiliarAccessGroup | null {
  if (typeof group?.id !== "string" || typeof group?.name !== "string") return null;
  const now = new Date().toISOString();
  return {
    id: group.id,
    name: group.name,
    ...(typeof group.description === "string" && group.description
      ? { description: group.description }
      : {}),
    memberFamiliarIds: Array.isArray(group.memberFamiliarIds)
      ? group.memberFamiliarIds.filter((id): id is string => typeof id === "string" && !!id.trim())
      : [],
    projectGrants: Array.isArray(group.projectGrants)
      ? group.projectGrants
          .filter((grant) => typeof grant?.projectId === "string" && !!grant.projectId)
          .map((grant) => ({
            projectId: grant.projectId,
            access: normalizeAccessLevel(grant.access),
            grantedAt: typeof grant.grantedAt === "string" ? grant.grantedAt : now,
          }))
      : [],
    createdAt: typeof group.createdAt === "string" ? group.createdAt : now,
    updatedAt: typeof group.updatedAt === "string" ? group.updatedAt : now,
  };
}

async function loadProjectPermissionsUnlocked(): Promise<ProjectPermissionsFile> {
  let parsed: Partial<ProjectPermissionsFile>;
  try {
    parsed = JSON.parse(await readFile(permissionsFilePath(), "utf8"));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return emptyFile();
    throw error;
  }
  // v1 predates groups. A failed read or a broken grant list must never
  // become an empty, writable snapshot.
  if (!Array.isArray(parsed?.projectGrants) ||
      (parsed.accessGroups !== undefined && !Array.isArray(parsed.accessGroups))) {
    throw new Error("Unreadable project permission store");
  }
  const file: ProjectPermissionsFile = {
    version: 2,
    projectGrants: Array.isArray(parsed.projectGrants)
      ? parsed.projectGrants
          .map((grant) => normalizeGrant(grant))
          .filter((grant): grant is ProjectGrant => grant !== null)
      : [],
    accessGroups: Array.isArray(parsed.accessGroups)
      ? parsed.accessGroups
          .map((group) => normalizeAccessGroup(group))
          .filter((group): group is FamiliarAccessGroup => group !== null)
      : [],
    grantProposals: Array.isArray(parsed.grantProposals) ? parsed.grantProposals : [],
    permissionAudit: Array.isArray(parsed.permissionAudit) ? parsed.permissionAudit : [],
    // Absent on every store written before this log existed — an empty array
    // is the honest answer there, not a reconstruction.
    grantAudit: Array.isArray(parsed.grantAudit) ? parsed.grantAudit : [],
    repairAudit: Array.isArray(parsed.repairAudit) ? parsed.repairAudit : [],
  };
  materializeDueGrantProposals(file, new Date());
  return file;
}

export async function loadProjectPermissions(): Promise<ProjectPermissionsFile> {
  const file = await readCachedStore(permissionsFilePath(), () =>
    withProjectPermissionsStore(loadProjectPermissionsUnlocked),
  );
  // Keep delayed grant acceptance converging on wall-clock deadlines even
  // when served from the short-TTL read cache.
  materializeDueGrantProposals(file, new Date());
  return file;
}

/**
 * Flip `accepting` proposals whose undo window has elapsed to `accepted` and
 * materialize their grants. Runs in-memory on every load — reads converge on
 * the finalized state even if nothing writes; the next save persists it.
 * Returns true when anything changed.
 */
export function materializeDueGrantProposals(
  file: ProjectPermissionsFile,
  now: Date,
): boolean {
  let changed = false;
  for (const proposal of file.grantProposals) {
    if (proposal.status !== "accepting") continue;
    const finalizesAt = proposal.finalizesAt ? Date.parse(proposal.finalizesAt) : NaN;
    // Malformed/missing deadline: fail safe by finalizing (the human already
    // accepted; losing the undo window beats losing the decision).
    if (Number.isFinite(finalizesAt) && finalizesAt > now.getTime()) continue;
    proposal.status = "accepted";
    ensureProjectGrant(file, {
      familiarId: proposal.targetFamiliarId,
      projectId: proposal.projectId,
      source: "human",
      access: normalizeAccessLevel(proposal.access),
    });
    changed = true;
  }
  return changed;
}

async function saveProjectPermissions(file: ProjectPermissionsFile): Promise<void> {
  const filePath = permissionsFilePath();
  await mkdir(path.dirname(filePath), { recursive: true });
  // Repairs remove grants and append their audit record as one atomic state
  // change. A crash before rename leaves the prior valid permission file
  // authoritative; a later retry can safely inspect and repair it again.
  await writeJsonAtomic(filePath, file);
}

function ensureProjectGrant(
  file: ProjectPermissionsFile,
  input: {
    familiarId: string;
    projectId: string;
    source: ProjectGrantSource;
    access?: ProjectAccessLevel;
  },
): boolean {
  const access = normalizeAccessLevel(input.access);
  const existing = file.projectGrants.find(
    (grant) => grant.familiarId === input.familiarId && grant.projectId === input.projectId,
  );
  if (existing) {
    // Re-granting can move the level in either direction (write→read is the
    // human downgrading a familiar); source/grantedAt track the latest action.
    if (existing.access === access) return false;
    existing.access = access;
    existing.source = input.source;
    existing.grantedAt = new Date().toISOString();
    return true;
  }
  file.projectGrants.push({
    familiarId: input.familiarId,
    projectId: input.projectId,
    access,
    source: input.source,
    grantedAt: new Date().toISOString(),
  });
  return true;
}

export async function listProjectGrants(): Promise<ProjectGrant[]> {
  return (await loadProjectPermissions()).projectGrants;
}

export async function listGrantProposals(): Promise<GrantProposal[]> {
  return (await loadProjectPermissions()).grantProposals;
}

/**
 * Most-recent access-decision audit entries, newest first, capped to `limit`.
 * Powers the Permissions console's audit log; the audit array is append-only and
 * can grow without bound, so callers always read a bounded recent window.
 */
export async function listRecentPermissionAudit(limit = 200): Promise<PermissionAuditEntry[]> {
  const audit = (await loadProjectPermissions()).permissionAudit;
  return audit
    .slice()
    .sort((a, b) => b.at.localeCompare(a.at))
    .slice(0, Math.max(0, limit));
}

/**
 * A familiar's effective access to one project: union-max of its direct grant
 * and every access-group grant it inherits through membership. Supreme is
 * handled by callers (it bypasses grants entirely).
 */
export function effectiveProjectAccess(
  file: Pick<ProjectPermissionsFile, "projectGrants" | "accessGroups">,
  familiarId: string,
  projectId: string,
): EffectiveProjectAccess {
  return resolveEffectiveAccess({
    directGrants: file.projectGrants,
    groups: file.accessGroups ?? [],
    familiarId,
    projectId,
  });
}

export function canAccessProject(
  file: Pick<ProjectPermissionsFile, "projectGrants"> &
    Partial<Pick<ProjectPermissionsFile, "accessGroups">>,
  ctx: ProjectAccessContext,
  projectId: string,
  required: ProjectAccessLevel = "read",
): boolean {
  const familiarId = ctx.familiarId?.trim();
  if (!familiarId) return false;
  const effective = effectiveProjectAccess(
    { projectGrants: file.projectGrants, accessGroups: file.accessGroups ?? [] },
    familiarId,
    projectId,
  );
  return accessLevelSatisfies(effective.level, required);
}

/**
 * Filters a roster to the familiars that can use a project surface.  Keeping
 * this alongside the project filter makes the two sides of a Project →
 * Familiar picker use the same effective direct and group-grant rules as the
 * final server-side authorization check.
 */
export function filterFamiliarsForProject<T extends { id: string }>(
  file: Pick<ProjectPermissionsFile, "projectGrants"> &
    Partial<Pick<ProjectPermissionsFile, "accessGroups">>,
  familiars: readonly T[],
  projectId: string,
  surface: ProjectPermissionSurface = "session-launch",
): T[] {
  const required = requiredAccessLevel(surface);
  return familiars.filter((familiar) =>
    canAccessProject(file, { familiarId: familiar.id }, projectId, required),
  );
}

/** Every project the familiar can reach, with its effective level. */
export async function listAccessibleProjects(
  projects: CaveProject[],
  familiarId: string,
): Promise<{ project: CaveProject; access: ProjectAccessLevel }[]> {
  const permissions = await loadProjectPermissions();
  const accessible: { project: CaveProject; access: ProjectAccessLevel }[] = [];
  for (const project of projects) {
    const { level } = effectiveProjectAccess(permissions, familiarId, project.id);
    if (level) accessible.push({ project, access: level });
  }
  return accessible;
}

export async function filterProjectsForFamiliar(
  projects: CaveProject[],
  familiarId: string,
): Promise<CaveProject[]> {
  return (await listAccessibleProjects(projects, familiarId)).map((entry) => entry.project);
}

export class ProjectAccessDeniedError extends Error {
  status = 403;

  constructor(message = "project access denied") {
    super(message);
    this.name = "ProjectAccessDeniedError";
  }
}

/**
 * The projects among `projectIds` whose folder overlaps Cave's private state.
 * Write access there would let a familiar change its own grants, so no grant
 * may newly give it. A grant change passes the registry it holds locked
 * (`withRegistryAndGrants`), so the folders can't move under the check.
 */
function privateStateProjects(
  projects: readonly CaveProject[],
  projectIds: Iterable<string>,
): Map<string, CaveProject> {
  const wanted = new Set(projectIds);
  if (wanted.size === 0) return new Map();
  const privateState = canonicalPathForOverlap(cavePrivateStatePath());
  const overlapping = new Map<string, CaveProject>();
  for (const project of projects) {
    if (wanted.has(project.id) && overlapsCavePrivateState(project.root, privateState)) {
      overlapping.set(project.id, project);
    }
  }
  return overlapping;
}

/** Registered projects whose folder overlaps Cave's private state. */
export async function listPrivateStateProjectIds(): Promise<string[]> {
  const projects = await loadProjects();
  return [...privateStateProjects(projects, projects.map((project) => project.id)).keys()];
}

/**
 * Refuses moving a project's folder onto Cave's private state while anyone
 * can write to the project: the move would hand them that folder with no
 * grant changing (#6451). An accepted request inside its undo window counts,
 * since it becomes a grant without another check. Pass to `patchProject`.
 */
export const privateStateRootChangeGuard: ProjectRootChangeGuard = {
  stores: permissionStores,
  check: (project, nextRoot) => withWriteMutex(async () => {
    if (!overlapsCavePrivateState(nextRoot)) return;
    const file = await loadProjectPermissionsUnlocked();
    const writers = {
      familiarIds: file.projectGrants
        .filter((grant) => grant.projectId === project.id && grant.access === "write")
        .map((grant) => grant.familiarId),
      groupNames: file.accessGroups
        .filter((group) => group.projectGrants.some((grant) => grant.projectId === project.id && grant.access === "write"))
        .map((group) => group.name),
      acceptedFor: file.grantProposals
        .filter((proposal) => proposal.projectId === project.id && proposal.status === "accepting"
          && normalizeAccessLevel(proposal.access) === "write")
        .map((proposal) => proposal.targetFamiliarId),
    };
    if (writers.familiarIds.length + writers.groupNames.length + writers.acceptedFor.length === 0) return;
    throw new CavePrivateStateGrantError(
      { id: project.id, name: project.name, root: nextRoot },
      privateStateMoveMessage(project, nextRoot, writers),
    );
  }),
};

/**
 * When a Full access turn would be refused because a folder the familiar can
 * write overlaps Cave's private state, say which folder and how: its own
 * grant, which access groups, its workspace, or the chat's folder (#6451).
 */
export async function describePrivateStateWriteOverlap(input: {
  familiarId: string;
  familiarName: string;
  writableProjects: readonly CaveProject[];
  primaryProjectId?: string | null;
  familiarWorkspace?: string;
  primaryRoot: string;
}): Promise<PrivateStateOverlap | null> {
  const found = findPrivateStateOverlap(input);
  if (!found) return null;
  let sources: Pick<PrivateStateOverlap, "direct" | "groups"> = {};
  if (found.source === "project" && found.projectId) {
    const effective = effectiveProjectAccess(await loadProjectPermissions(), input.familiarId, found.projectId);
    sources = {
      direct: effective.direct === "write",
      groups: effective.groups
        .filter((group) => group.access === "write")
        .map((group) => ({ id: group.groupId, name: group.groupName })),
    };
  }
  const overlap = { ...found, ...sources };
  return {
    ...overlap,
    folder: displayFolder(found.root),
    relation: privateStateRelation(found.root),
    message: privateStateOverlapMessage(overlap, input.familiarName),
  };
}

/**
 * Refuse a group edit that newly gives Write over Cave's private state: the
 * group's own grant moving to Write, or a member gaining Write through it.
 * Existing grants, downgrades and unrelated edits pass, so a group that
 * already holds such a grant can still be renamed or narrowed.
 */
function assertNoNewPrivateStateWrite(input: {
  group: FamiliarAccessGroup;
  priorGrants: readonly GroupProjectGrant[];
  priorMembers: readonly string[];
  overlapping: Map<string, CaveProject>;
}): void {
  for (const [projectId, project] of input.overlapping) {
    const now = input.group.projectGrants.find((grant) => grant.projectId === projectId)?.access;
    const prior = input.priorGrants.find((grant) => grant.projectId === projectId)?.access;
    if (now !== "write") continue;
    if (prior !== "write") throw new CavePrivateStateGrantError(project);
    for (const familiarId of input.group.memberFamiliarIds) {
      if (input.priorMembers.includes(familiarId)) continue;
      throw new CavePrivateStateGrantError(
        project,
        `Adding ${familiarId} to ${input.group.name} would give it Write access to ${project.name} (${displayFolder(project.root)}), which holds Cave’s private state. Change ${project.name} to Read in ${input.group.name} first.`,
      );
    }
  }
}

export async function assertProjectAccess(
  ctx: ProjectAccessContext,
  projectId: string,
  surface: ProjectPermissionSurface,
): Promise<void> {
  const familiarId = ctx.familiarId?.trim();
  const permissions = await loadProjectPermissions();
  const required = requiredAccessLevel(surface);
  const effective = familiarId
    ? effectiveProjectAccess(permissions, familiarId, projectId)
    : null;
  const allowed = accessLevelSatisfies(effective?.level, required);

  let reason: PermissionAuditReason;
  if (allowed) {
    reason = effective?.direct ? "grant" : "group";
  } else {
    reason = effective?.level ? "insufficient-access" : "missing-grant";
  }

  await appendAudit({
    familiarId: familiarId || "unknown",
    projectId,
    surface,
    decision: allowed ? "allow" : "deny",
    reason,
    requiredAccess: required,
  });

  if (!allowed) throw new ProjectAccessDeniedError();
}

export async function assertProjectRootAccess(
  ctx: ProjectAccessContext,
  projectRoot: string | null | undefined,
  surface: ProjectPermissionSurface,
  options: { allowUnregisteredRoot?: boolean } = {},
): Promise<CaveProject | null> {
  if (!projectRoot?.trim()) return null;
  const project = projectForRoot(projectRoot, await loadProjects());
  if (!project) {
    if (options.allowUnregisteredRoot) return null;
    await assertProjectAccess(ctx, `unregistered:${projectRoot}`, surface);
    return null;
  }
  await assertProjectAccess(ctx, project.id, surface);
  return project;
}

/**
 * Append a grant-change record to an already-loaded file. Takes the file so it
 * lands inside the SAME lock+save as the mutation it describes — recording it
 * separately could leave a change with no record if the second write failed.
 */
function recordGrantChange(
  file: ProjectPermissionsFile,
  entry: Omit<GrantChangeEntry, "id" | "at">,
): void {
  file.grantAudit.push({ id: randomUUID(), at: new Date().toISOString(), ...entry });
}

/**
 * Effective access for a set of (familiar, project) pairs, as one snapshot.
 *
 * Group edits are logged by DIFFING effective access, not by echoing the edit:
 * adding a member to a group grants nothing they already hold directly, and
 * removing a group grant takes nothing away if another group still confers it.
 * Logging the edit itself would claim changes that did not happen.
 */
type EffectivePair = { familiarId: string; projectId: string };

function pairKey(familiarId: string, projectId: string): string {
  return `${familiarId}\u0000${projectId}`;
}

function effectiveSnapshot(
  file: ProjectPermissionsFile,
  pairs: readonly EffectivePair[],
): Map<string, ProjectAccessLevel | null> {
  const snapshot = new Map<string, ProjectAccessLevel | null>();
  for (const { familiarId, projectId } of pairs) {
    snapshot.set(
      pairKey(familiarId, projectId),
      effectiveProjectAccess(file, familiarId, projectId).level ?? null,
    );
  }
  return snapshot;
}

/**
 * Every (familiar, project) pair a group edit could move: the union of members
 * and project grants on BOTH sides of the edit, so removals are covered too.
 */
function groupPairs(
  before: Pick<FamiliarAccessGroup, "memberFamiliarIds" | "projectGrants"> | null,
  after: Pick<FamiliarAccessGroup, "memberFamiliarIds" | "projectGrants"> | null,
): EffectivePair[] {
  const familiars = new Set<string>([
    ...(before?.memberFamiliarIds ?? []),
    ...(after?.memberFamiliarIds ?? []),
  ]);
  const projects = new Set<string>([
    ...(before?.projectGrants ?? []).map((grant) => grant.projectId),
    ...(after?.projectGrants ?? []).map((grant) => grant.projectId),
  ]);
  const pairs: EffectivePair[] = [];
  for (const familiarId of familiars) {
    for (const projectId of projects) pairs.push({ familiarId, projectId });
  }
  return pairs;
}

/** Record one entry per pair whose EFFECTIVE level actually moved. */
function recordGroupEffectiveChanges(
  file: ProjectPermissionsFile,
  pairs: readonly EffectivePair[],
  before: Map<string, ProjectAccessLevel | null>,
  groupId: string,
  actor: GrantChangeActor,
): void {
  for (const { familiarId, projectId } of pairs) {
    const from = before.get(pairKey(familiarId, projectId)) ?? null;
    const to = effectiveProjectAccess(file, familiarId, projectId).level ?? null;
    if (from === to) continue;
    recordGrantChange(file, {
      familiarId,
      projectId,
      from,
      to,
      actor,
      kind: "group",
      groupId,
    });
  }
}

/**
 * Most-recent grant changes, newest first, capped to `limit`.
 *
 * Ties on `at` break on append order, not arbitrarily: a bulk "Set all" writes
 * many entries inside the same millisecond, and sorting on the timestamp alone
 * would report that burst in reverse.
 */
export async function listRecentGrantChanges(limit = 200): Promise<GrantChangeEntry[]> {
  const log = (await loadProjectPermissions()).grantAudit;
  return log
    .map((entry, index) => ({ entry, index }))
    .sort((a, b) => b.entry.at.localeCompare(a.entry.at) || b.index - a.index)
    .slice(0, Math.max(0, limit))
    .map(({ entry }) => entry);
}

async function appendAudit(entry: Omit<PermissionAuditEntry, "id" | "at">): Promise<void> {
  await withProjectPermissionsStore(() => withWriteMutex(async () => {
    const file = await loadProjectPermissionsUnlocked();
    file.permissionAudit.push({ id: randomUUID(), at: new Date().toISOString(), ...entry });
    await saveProjectPermissions(file);
  }));
}

/**
 * A direct grant change whose caller-supplied precondition no longer holds:
 * someone changed the familiar's grant after the caller looked (#6445). The
 * change is refused whole, so a stale Undo never overwrites a newer decision.
 */
export class StaleGrantError extends Error {
  readonly current: ProjectAccessLevel | null;
  constructor(current: ProjectAccessLevel | null) {
    super("project access changed since this request was made");
    this.name = "StaleGrantError";
    this.current = current;
  }
}

/** The familiar's current direct grant level on the project, or null for none. */
function directAccessIn(file: ProjectPermissionsFile, familiarId: string, projectId: string): ProjectAccessLevel | null {
  const grant = file.projectGrants.find(
    (entry) => entry.familiarId === familiarId && entry.projectId === projectId,
  );
  return grant ? normalizeAccessLevel(grant.access) : null;
}

function assertExpectedAccess(
  file: ProjectPermissionsFile,
  input: { familiarId: string; projectId: string; expectedAccess?: ProjectAccessLevel | null },
): void {
  if (input.expectedAccess === undefined) return;
  const current = directAccessIn(file, input.familiarId, input.projectId);
  if (current !== input.expectedAccess) throw new StaleGrantError(current);
}

export async function grantProjectToFamiliar(input: {
  familiarId: string;
  projectId: string;
  source: ProjectGrantSource;
  access?: ProjectAccessLevel;
  /** Who is making the change; defaults to the app itself. */
  actor?: GrantChangeActor;
  /**
   * The direct grant the caller saw (null = none). When given, a different
   * current grant refuses the change with {@link StaleGrantError}.
   */
  expectedAccess?: ProjectAccessLevel | null;
}): Promise<void> {
  await withRegistryAndGrants(async (projects) => {
    const overlapping = normalizeAccessLevel(input.access) === "write"
      ? privateStateProjects(projects, [input.projectId]) : new Map<string, CaveProject>();
    const file = await loadProjectPermissionsUnlocked();
    assertExpectedAccess(file, input);
    // Read the prior level first — ensureProjectGrant mutates in place, so
    // after it runs the "from" side of the change is gone.
    const before =
      file.projectGrants.find(
        (grant) => grant.familiarId === input.familiarId && grant.projectId === input.projectId,
      )?.access ?? null;
    // An existing Write grant stays as it is: only a person changes grants.
    const overlap = overlapping.get(input.projectId);
    if (overlap && before !== "write") throw new CavePrivateStateGrantError(overlap);
    if (ensureProjectGrant(file, input)) {
      recordGrantChange(file, {
        familiarId: input.familiarId,
        projectId: input.projectId,
        from: before,
        to: normalizeAccessLevel(input.access),
        actor: input.actor ?? "system",
        kind: "direct",
        source: input.source,
      });
      await saveProjectPermissions(file);
    }
  });
}

export async function revokeProjectFromFamiliar(input: {
  familiarId: string;
  projectId: string;
  /** Who is making the change; defaults to the app itself. */
  actor?: GrantChangeActor;
  /** As for {@link grantProjectToFamiliar}: the direct grant the caller expects to revoke. */
  expectedAccess?: ProjectAccessLevel | null;
}): Promise<boolean> {
  return withProjectPermissionsStore(() => withWriteMutex(async () => {
    const file = await loadProjectPermissionsUnlocked();
    assertExpectedAccess(file, input);
    const removed = file.projectGrants.find(
      (grant) => grant.familiarId === input.familiarId && grant.projectId === input.projectId,
    );
    const next = file.projectGrants.filter(
      (grant) => !(grant.familiarId === input.familiarId && grant.projectId === input.projectId),
    );
    if (next.length === file.projectGrants.length) return false;
    file.projectGrants = next;
    recordGrantChange(file, {
      familiarId: input.familiarId,
      projectId: input.projectId,
      from: removed?.access ?? null,
      to: null,
      actor: input.actor ?? "system",
      kind: "direct",
      source: removed?.source,
    });
    await saveProjectPermissions(file);
    return true;
  }));
}

/**
 * Remove every trace of a project from the permission store — direct grants,
 * access-group project grants, and pending proposals. Called when the project
 * is removed from the registry so no grant is orphaned (and can't silently
 * reactivate if the same project id is ever reused). Returns the counts cleaned.
 */
export async function revokeAllGrantsForProject(
  projectId: string,
): Promise<{ grants: number; groupGrants: number; proposals: number }> {
  return withProjectPermissionsStore(() => withWriteMutex(async () => {
    const file = await loadProjectPermissionsUnlocked();

    const removedGrants = file.projectGrants.filter((grant) => grant.projectId === projectId);
    const nextGrants = file.projectGrants.filter((grant) => grant.projectId !== projectId);
    const grants = file.projectGrants.length - nextGrants.length;
    file.projectGrants = nextGrants;
    // A registry removal drops access for every familiar at once; without a
    // record per familiar the cascade is the least visible change of all.
    for (const grant of removedGrants) {
      recordGrantChange(file, {
        familiarId: grant.familiarId,
        projectId,
        from: grant.access,
        to: null,
        actor: "system",
        kind: "project-removed",
        source: grant.source,
      });
    }

    let groupGrants = 0;
    for (const group of file.accessGroups) {
      const before = group.projectGrants.length;
      const dropped = group.projectGrants.filter((grant) => grant.projectId === projectId);
      group.projectGrants = group.projectGrants.filter((grant) => grant.projectId !== projectId);
      groupGrants += before - group.projectGrants.length;
      for (const grant of dropped) {
        for (const familiarId of group.memberFamiliarIds) {
          recordGrantChange(file, {
            familiarId,
            projectId,
            from: grant.access,
            to: null,
            actor: "system",
            kind: "project-removed",
            groupId: group.id,
          });
        }
      }
    }

    const nextProposals = file.grantProposals.filter((proposal) => proposal.projectId !== projectId);
    const proposals = file.grantProposals.length - nextProposals.length;
    file.grantProposals = nextProposals;

    if (grants > 0 || groupGrants > 0 || proposals > 0) await saveProjectPermissions(file);
    return { grants, groupGrants, proposals };
  }));
}

function orphanProjectIntegrity(
  file: Pick<ProjectPermissionsFile, "projectGrants" | "accessGroups" | "grantProposals">,
  knownProjectIds: ReadonlySet<string>,
): ProjectPermissionIntegrityReport {
  const orphanIds = new Set<string>();
  let directGrants = 0;
  let groupGrants = 0;
  let proposals = 0;
  for (const grant of file.projectGrants) {
    if (knownProjectIds.has(grant.projectId)) continue;
    directGrants += 1;
    orphanIds.add(grant.projectId);
  }
  for (const group of file.accessGroups) for (const grant of group.projectGrants) {
    if (knownProjectIds.has(grant.projectId)) continue;
    groupGrants += 1;
    orphanIds.add(grant.projectId);
  }
  for (const proposal of file.grantProposals) {
    if (knownProjectIds.has(proposal.projectId)) continue;
    proposals += 1;
    orphanIds.add(proposal.projectId);
  }
  return { directGrants, groupGrants, proposals, orphanProjectIds: [...orphanIds].sort() };
}

/** Read-only integrity check. It deliberately does not grant or prune anything. */
export async function inspectProjectPermissionIntegrity(): Promise<ProjectPermissionIntegrityReport> {
  const [projects, permissions] = await Promise.all([loadProjects(), loadProjectPermissions()]);
  return orphanProjectIntegrity(permissions, new Set(projects.map((project) => project.id)));
}

/**
 * Explicit human-invoked repair for legacy orphan grants. Removing records for
 * projects absent from the registry can only reduce access; an audit record is
 * persisted atomically with the cleanup, making retries after interruption
 * idempotent and reviewable.
 */
export async function repairOrphanProjectPermissions(): Promise<ProjectPermissionIntegrityReport> {
  return withRegistryAndGrants(async (projects) => {
    const knownProjectIds = new Set(projects.map((project) => project.id));
    const file = await loadProjectPermissionsUnlocked();
    const report = orphanProjectIntegrity(file, knownProjectIds);
    if (report.directGrants + report.groupGrants + report.proposals === 0) return report;
    file.projectGrants = file.projectGrants.filter((grant) => knownProjectIds.has(grant.projectId));
    for (const group of file.accessGroups) {
      group.projectGrants = group.projectGrants.filter((grant) => knownProjectIds.has(grant.projectId));
    }
    file.grantProposals = file.grantProposals.filter((proposal) => knownProjectIds.has(proposal.projectId));
    file.repairAudit.push({ at: new Date().toISOString(), kind: "orphan-project-repair", ...report });
    await saveProjectPermissions(file);
    return report;
  });
}

/** Initialize an automatically registered workspace once. Never restore revoked
 * grants or downgrade an existing group or direct grant on subsequent reads. */
export async function bootstrapWorkspaceAccess(familiarId: string, projectId: string, root: string): Promise<void> {
  const initialized = (file: ProjectPermissionsFile) =>
    effectiveProjectAccess(file, familiarId, projectId).level != null ||
    file.grantAudit.some(entry => entry.familiarId === familiarId && entry.projectId === projectId);
  if (initialized(await loadProjectPermissions())) return;
  await withRegistryAndGrants(async projects => {
    const project = projects.find(entry => entry.id === projectId);
    if (!project?.workspaceOwnerId || project.rootRealpath !== root || canonicalPathForOverlap(project.root) !== root || overlapsCavePrivateState(root)) return;
    // An automatic grant must not confer access to another registered folder.
    if (projects.some(other => other.id !== projectId && [other.root, other.rootRealpath].some(value => {
      if (!value) return false;
      const folder = canonicalPathForOverlap(value);
      return folder === root || folder.startsWith(root + path.sep) || root.startsWith(folder + path.sep);
    }))) return;
    const file = await loadProjectPermissionsUnlocked();
    if (initialized(file)) return;
    const grant = { familiarId, projectId, source: "bootstrap", access: "write" } as const;
    ensureProjectGrant(file, grant);
    recordGrantChange(file, { ...grant, from: null, to: grant.access, kind: "bootstrap", actor: "system" });
    await saveProjectPermissions(file);
  });
}

export async function bootstrapSupremeProjectGrants(projects: CaveProject[]): Promise<void> {
  const { supremeFamiliarId } = await loadHumanPermissionConfig();
  for (const project of projects) {
    try {
      await grantProjectToFamiliar({
        familiarId: supremeFamiliarId,
        projectId: project.id,
        source: "bootstrap",
      });
    } catch (error) {
      if (!(error instanceof CavePrivateStateGrantError)) throw error;
      // A folder holding Cave's private state gets Read, never Write.
      await grantProjectToFamiliar({
        familiarId: supremeFamiliarId,
        projectId: project.id,
        source: "bootstrap",
        access: "read",
      });
    }
  }
}

export async function createGrantProposal(input: {
  proposedBy: string;
  targetFamiliarId: string;
  projectId: string;
  access?: ProjectAccessLevel;
  claimedHumanApproval?: boolean;
}): Promise<GrantProposal> {
  const { supremeFamiliarId } = await loadHumanPermissionConfig();
  if (input.proposedBy !== supremeFamiliarId) {
    throw new ProjectAccessDeniedError("only Supreme can draft grant proposals");
  }
  if (input.targetFamiliarId === supremeFamiliarId) {
    throw new ProjectAccessDeniedError("Supreme cannot draft self-grants");
  }
  if (input.claimedHumanApproval) {
    throw new ProjectAccessDeniedError("relayed human approval is not accepted");
  }

  return withRegistryAndGrants(async (projects) => {
    if (normalizeAccessLevel(input.access) === "write") {
      const overlap = privateStateProjects(projects, [input.projectId]).get(input.projectId);
      if (overlap) throw new CavePrivateStateGrantError(overlap);
    }
    const file = await loadProjectPermissionsUnlocked();
    const proposal: GrantProposal = {
      id: randomUUID(),
      proposedBy: input.proposedBy,
      targetFamiliarId: input.targetFamiliarId,
      projectId: input.projectId,
      access: normalizeAccessLevel(input.access),
      status: "pending",
      createdAt: new Date().toISOString(),
    };
    file.grantProposals.push(proposal);
    await saveProjectPermissions(file);
    return proposal;
  });
}

export async function resolveGrantProposal(input: {
  proposalId: string;
  decision: "accepted" | "rejected";
}): Promise<GrantProposal> {
  return withRegistryAndGrants(async (projects) => {
    const file = await loadProjectPermissionsUnlocked();
    const grantProposal = file.grantProposals.find((proposal) => proposal.id === input.proposalId);
    if (!grantProposal) {
      throw new ProjectAccessDeniedError("grant proposal not found");
    }
    if (grantProposal.status !== "pending") {
      throw new ProjectAccessDeniedError("grant proposal is already resolved");
    }
    if (input.decision === "accepted" && normalizeAccessLevel(grantProposal.access) === "write") {
      const overlap = privateStateProjects(projects, [grantProposal.projectId]).get(grantProposal.projectId);
      if (overlap) throw new CavePrivateStateGrantError(overlap);
    }
    if (input.decision === "accepted") {
      // Delayed acceptance: no grant yet — the proposal parks in `accepting`
      // until the undo window elapses (materialized on the next load), so the
      // human can undo before it takes effect.
      const now = new Date();
      grantProposal.status = "accepting";
      grantProposal.acceptedAt = now.toISOString();
      grantProposal.finalizesAt = new Date(
        now.getTime() + GRANT_ACCEPT_UNDO_WINDOW_MS,
      ).toISOString();
    } else {
      grantProposal.status = "rejected";
    }
    await saveProjectPermissions(file);
    return grantProposal;
  });
}

/**
 * Revert an accepted-but-not-yet-finalized proposal back to `pending`. Only
 * possible during the undo window — once `finalizesAt` passes, loads have
 * already materialized the grant and the proposal reads as `accepted`.
 */
export async function undoGrantProposal(input: { proposalId: string }): Promise<GrantProposal> {
  return withProjectPermissionsStore(() => withWriteMutex(async () => {
    const file = await loadProjectPermissionsUnlocked();
    const grantProposal = file.grantProposals.find((proposal) => proposal.id === input.proposalId);
    if (!grantProposal) {
      throw new ProjectAccessDeniedError("grant proposal not found");
    }
    // Load already finalized due proposals, so `accepting` here is guaranteed
    // to still be inside its window.
    if (grantProposal.status !== "accepting") {
      throw new ProjectAccessDeniedError(
        grantProposal.status === "accepted"
          ? "grant already finalized — revoke the grant instead"
          : "grant proposal is not awaiting finalization",
      );
    }
    grantProposal.status = "pending";
    delete grantProposal.acceptedAt;
    delete grantProposal.finalizesAt;
    await saveProjectPermissions(file);
    return grantProposal;
  }));
}

// --- Access groups -----------------------------------------------------------
//
// Groups are mutated only through human-confirmed API routes (the same
// rejectRelayedApproval discipline as direct grants): a group grant is a real
// grant of project access to every member, so familiars must never be able to
// add themselves to a group or raise a group's level.

export class AccessGroupNotFoundError extends Error {
  status = 404;

  constructor(message = "access group not found") {
    super(message);
    this.name = "AccessGroupNotFoundError";
  }
}

function normalizeMemberIds(ids: string[] | undefined): string[] {
  if (!Array.isArray(ids)) return [];
  const seen = new Set<string>();
  const members: string[] = [];
  for (const raw of ids) {
    const id = typeof raw === "string" ? raw.trim() : "";
    if (!id || seen.has(id)) continue;
    seen.add(id);
    members.push(id);
  }
  return members;
}

function normalizeGroupGrants(
  grants: { projectId: string; access?: ProjectAccessLevel }[] | undefined,
  previous: GroupProjectGrant[],
): GroupProjectGrant[] {
  if (!Array.isArray(grants)) return previous;
  const now = new Date().toISOString();
  const previousById = new Map(previous.map((grant) => [grant.projectId, grant]));
  const seen = new Set<string>();
  const next: GroupProjectGrant[] = [];
  for (const raw of grants) {
    const projectId = typeof raw?.projectId === "string" ? raw.projectId.trim() : "";
    if (!projectId || seen.has(projectId)) continue;
    seen.add(projectId);
    const access = normalizeAccessLevel(raw.access);
    const before = previousById.get(projectId);
    next.push({
      projectId,
      access,
      grantedAt: before && before.access === access ? before.grantedAt : now,
    });
  }
  return next;
}

export async function listAccessGroups(): Promise<FamiliarAccessGroup[]> {
  return (await loadProjectPermissions()).accessGroups;
}

export async function createAccessGroup(input: {
  name: string;
  description?: string;
  memberFamiliarIds?: string[];
  projectGrants?: { projectId: string; access?: ProjectAccessLevel }[];
  /** Who is making the change; defaults to the app itself. */
  actor?: GrantChangeActor;
}): Promise<FamiliarAccessGroup> {
  const name = input.name.trim();
  if (!name) throw new Error("access group name is required");
  return withRegistryAndGrants(async (projects) => {
    const overlapping = privateStateProjects(
      projects,
      (input.projectGrants ?? []).map((grant) => grant?.projectId?.trim?.() ?? ""),
    );
    const file = await loadProjectPermissionsUnlocked();
    const now = new Date().toISOString();
    const group: FamiliarAccessGroup = {
      id: randomUUID(),
      name,
      ...(input.description?.trim() ? { description: input.description.trim() } : {}),
      memberFamiliarIds: normalizeMemberIds(input.memberFamiliarIds),
      projectGrants: normalizeGroupGrants(input.projectGrants, []),
      createdAt: now,
      updatedAt: now,
    };
    // A group can arrive already populated with members AND project grants,
    // granting several familiars access in one call.
    const pairs = groupPairs(null, group);
    const before = effectiveSnapshot(file, pairs);
    file.accessGroups.push(group);
    assertNoNewPrivateStateWrite({ group, priorGrants: [], priorMembers: [], overlapping });
    recordGroupEffectiveChanges(file, pairs, before, group.id, input.actor ?? "system");
    await saveProjectPermissions(file);
    return group;
  });
}

export async function updateAccessGroup(input: {
  groupId: string;
  projectGrant?: { projectId: string; access: ProjectAccessLevel | null; expectedAccess: ProjectAccessLevel | null };
  name?: string;
  description?: string | null;
  memberFamiliarIds?: string[];
  projectGrants?: { projectId: string; access?: ProjectAccessLevel }[];
  /** Who is making the change; defaults to the app itself. */
  actor?: GrantChangeActor;
}): Promise<FamiliarAccessGroup> {
  return withRegistryAndGrants(async (projects) => {
    const file = await loadProjectPermissionsUnlocked();
    const group = file.accessGroups.find((candidate) => candidate.id === input.groupId);
    if (!group) throw new AccessGroupNotFoundError();
    let projectGrants = input.projectGrants;
    if (input.projectGrant) {
      const { projectId, expectedAccess, access } = input.projectGrant;
      const existing = group.projectGrants.find(grant => grant.projectId === projectId);
      const current = existing ? normalizeAccessLevel(existing.access) : null;
      if (current !== expectedAccess) throw new StaleGrantError(current);
      if (!projects.some(project => project.id === projectId)) throw new Error("Project no longer registered");
      projectGrants = group.projectGrants.filter(grant => grant.projectId !== projectId);
      if (access) projectGrants.push({ projectId, access });
    }
    // Every project the group could grant after this edit: new members inherit
    // its existing grants too.
    const overlapping = privateStateProjects(projects, [
      ...group.projectGrants.map((grant) => grant.projectId),
      ...(projectGrants ?? []).map((grant) => grant?.projectId?.trim?.() ?? ""),
    ]);
    // Snapshot BEFORE the in-place edit — members and grants are rewritten
    // wholesale, so the prior side is otherwise unrecoverable.
    const priorShape = {
      memberFamiliarIds: [...group.memberFamiliarIds],
      projectGrants: group.projectGrants.map((grant) => ({ ...grant })),
    };
    if (input.name !== undefined) {
      const name = input.name.trim();
      if (!name) throw new Error("access group name is required");
      group.name = name;
    }
    if (input.description !== undefined) {
      const description = input.description?.trim();
      if (description) group.description = description;
      else delete group.description;
    }
    if (input.memberFamiliarIds !== undefined) {
      group.memberFamiliarIds = normalizeMemberIds(input.memberFamiliarIds);
    }
    group.projectGrants = normalizeGroupGrants(projectGrants, group.projectGrants);
    group.updatedAt = new Date().toISOString();
    const pairs = groupPairs(priorShape, group);
    // Recompute "before" against the pre-edit shape: swap the prior members and
    // grants back in, measure, then restore. Cheaper and less error-prone than
    // cloning the whole file.
    const editedMembers = group.memberFamiliarIds;
    const editedGrants = group.projectGrants;
    group.memberFamiliarIds = priorShape.memberFamiliarIds;
    group.projectGrants = priorShape.projectGrants;
    const before = effectiveSnapshot(file, pairs);
    group.memberFamiliarIds = editedMembers;
    group.projectGrants = editedGrants;
    assertNoNewPrivateStateWrite({
      group, priorGrants: priorShape.projectGrants, priorMembers: priorShape.memberFamiliarIds, overlapping,
    });
    recordGroupEffectiveChanges(file, pairs, before, group.id, input.actor ?? "system");
    await saveProjectPermissions(file);
    return group;
  });
}

export async function deleteAccessGroup(
  groupId: string,
  options: { actor?: GrantChangeActor } = {},
): Promise<boolean> {
  return withProjectPermissionsStore(() => withWriteMutex(async () => {
    const file = await loadProjectPermissionsUnlocked();
    const removed = file.accessGroups.find((group) => group.id === groupId) ?? null;
    const next = file.accessGroups.filter((group) => group.id !== groupId);
    if (next.length === file.accessGroups.length) return false;
    // Deleting a group takes away everything it conferred, from every member
    // at once — the widest single change the model allows.
    const pairs = groupPairs(removed, null);
    const before = effectiveSnapshot(file, pairs);
    file.accessGroups = next;
    recordGroupEffectiveChanges(file, pairs, before, groupId, options.actor ?? "system");
    await saveProjectPermissions(file);
    return true;
  }));
}
