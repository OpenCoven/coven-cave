import { normalizeAccessLevel, type ProjectAccessLevel } from "../project-access-levels";
import type { ConsoleAccessGroup, ConsoleGrant } from "../permissions-console";

type Level = ProjectAccessLevel | null;
type Target = { kind: "group" | "familiar"; id: string; level: Level };
type Snapshot = { grants: ConsoleGrant[]; accessGroups: ConsoleAccessGroup[] };

export async function readProjectGrantSnapshot() {
  const response = await fetch("/api/project-grants", { cache: "no-store" });
  if (!response.ok) throw new Error("Project access is unavailable.");
  const data = await response.json();
  const validGrant = (grant: Pick<ConsoleGrant, "projectId" | "access">) => grant && typeof grant.projectId === "string" &&
    (grant.access === undefined || grant.access === "read" || grant.access === "write");
  if (data?.ok === false || !Array.isArray(data?.grants) || !Array.isArray(data.accessGroups) ||
      !data.grants.every((grant: ConsoleGrant) => validGrant(grant) && typeof grant.familiarId === "string") ||
      !data.accessGroups.every((group: ConsoleAccessGroup) => group && typeof group.id === "string" &&
        Array.isArray(group.memberFamiliarIds) && Array.isArray(group.projectGrants) &&
        group.projectGrants.every(validGrant))) {
    throw new Error("Project access is unavailable.");
  }
  return data as Snapshot & {
    supremeFamiliarId?: string;
    integrity?: { directGrants: number; groupGrants: number; proposals: number; orphanProjectIds: unknown[] };
    privateStateProjectIds?: string[];
  };
}

function currentLevel(snapshot: Snapshot, projectId: string, target: Target): Level {
  if (target.kind === "familiar") {
    const grant = snapshot.grants.find(g => g.projectId === projectId && g.familiarId === target.id);
    return grant ? normalizeAccessLevel(grant.access) : null;
  }
  const group = snapshot.accessGroups.find(group => group.id === target.id);
  if (!group) throw new Error("An access group changed. Review the project in Permissions.");
  const grant = group.projectGrants.find(g => g.projectId === projectId);
  return grant ? normalizeAccessLevel(grant.access) : null;
}

// A request may commit before its response is lost. Remember both possible
// levels until a fresh read resolves the outcome for this setup attempt.
export type SetupGrantHistory = Map<string, readonly Level[]>;

export async function applySetupGrants(
  projectId: string,
  targets: Target[],
  history: SetupGrantHistory,
  onChange?: () => void,
) {
  const snapshot = await readProjectGrantSnapshot();
  for (const target of targets) {
    const key = JSON.stringify([projectId, target.kind, target.id]);
    const current = currentLevel(snapshot, projectId, target);
    if (current === target.level) continue;
    if (!(history.get(key) ?? [null]).includes(current)) {
      throw new Error("Access changed outside setup. Review the project in Permissions.");
    }
    const direct = target.kind === "familiar";
    const url = direct ? "/api/project-grants" : `/api/access-groups/${encodeURIComponent(target.id)}`;
    const change = { projectId, access: target.level, expectedAccess: current };
    history.set(key, [current, target.level]);
    const response = await fetch(url, {
      method: direct ? (target.level ? "POST" : "DELETE") : "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(direct ? { ...change, targetFamiliarId: target.id } : { projectGrant: change }),
    });
    if (!response.ok) {
      if (response.status < 500) history.set(key, [current]);
      const data = await response.json().catch(() => null);
      throw new Error(data?.error || "Couldn’t save project access. Try again.");
    }
    history.set(key, [target.level]);
    onChange?.();
  }
  const saved = await readProjectGrantSnapshot();
  if (targets.some(target => currentLevel(saved, projectId, target) !== target.level)) {
    throw new Error("Access changed during setup. Review the project in Permissions.");
  }
}
