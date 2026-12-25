/**
 * access-page.ts
 *
 * Pure derivations for the Familiar → Projects "Project access" page: the
 * workspaces/repositories section split, the none → read → full click cycle,
 * the toolbar's access counts, the search filter, and the minimal mutation
 * set behind "Set all" / "Reset all". No React, no fetch — everything here
 * unit-tests in isolation, and the component binds these to
 * /api/project-grants (POST upserts a direct grant at a level, DELETE
 * removes it).
 */

import { normalizeProjectRoot } from "../cave-projects-types.ts";
import type { ProjectAccessLevel } from "../project-access-levels.ts";

/** Tri-state a row pill can show: no grant, read, or full ("write"). */
export type AccessState = "none" | ProjectAccessLevel;

export type ProjectSection = "workspaces" | "repositories";

export const SECTION_ORDER: readonly ProjectSection[] = ["workspaces", "repositories"];

export const SECTION_LABELS: Record<ProjectSection, string> = {
  workspaces: "Workspaces",
  repositories: "Repositories",
};

/**
 * Roots inside a `.coven/workspaces` tree are familiar workspaces; every
 * other registered project is treated as a repository. Purely path-based —
 * mirrors isFamiliarWorkspaceRoot's default prefix without needing $HOME
 * (client code never knows the absolute workspaces root).
 */
export function classifyProjectSection(root: string | null | undefined): ProjectSection {
  const norm = normalizeProjectRoot(root);
  return /\/\.coven\/workspaces(\/|$)/.test(norm) ? "workspaces" : "repositories";
}

/** Stable partition of an (already sorted) project list into the two sections. */
export function splitProjectsBySection<T extends { root: string }>(
  projects: readonly T[],
): Record<ProjectSection, T[]> {
  const workspaces: T[] = [];
  const repositories: T[] = [];
  for (const project of projects) {
    (classifyProjectSection(project.root) === "workspaces" ? workspaces : repositories).push(project);
  }
  return { workspaces, repositories };
}

/** One renderable section: a labeled, ordered slice of the project list. */
export type SectionModel<T> = {
  key: ProjectSection | "all";
  label: string;
  projects: T[];
};

/**
 * The list the page actually renders, per the grouping toggle. Grouped mode
 * yields the workspaces/repositories split (empty sections omitted); flat
 * mode yields a single "All projects" section, preserving the input order
 * (the registry is already sorted alphabetically). Uniform shape either way,
 * so section heads and Set-all render identically in both modes.
 */
export function sectionModels<T extends { root: string }>(
  projects: readonly T[],
  grouped: boolean,
): SectionModel<T>[] {
  if (!grouped) {
    return projects.length > 0 ? [{ key: "all", label: "All projects", projects: [...projects] }] : [];
  }
  const split = splitProjectsBySection(projects);
  return SECTION_ORDER.filter((section) => split[section].length > 0).map((section) => ({
    key: section,
    label: SECTION_LABELS[section],
    projects: split[section],
  }));
}

/** Click cycle on a row: none → read → full (write) → none. */
export function nextAccessState(current: AccessState, writeBlocked = false): AccessState {
  if (current === "none") return "read";
  // A folder holding Cave's private state can't get Write (#6451).
  if (current === "read") return writeBlocked ? "none" : "write";
  return "none";
}

/** Pill face per state. `action` narrates what the next click does (titles,
 *  aria-labels), so the cycle is discoverable without documentation. */
export function accessStateMeta(state: AccessState, writeBlocked = false): {
  label: string;
  action: string;
} {
  if (state === "read") return { label: "Read", action: writeBlocked ? "remove access" : "grant full access" };
  if (state === "write") return { label: "Full", action: "remove access" };
  return { label: "No access", action: "grant read access" };
}

/**
 * Why the level on a pill can't move the way the cycle suggests.
 *
 * - `limit`: the folder holds Cave's private state, so Read is the most anyone
 *   gets. The grant can still be removed.
 * - `group`: the whole level comes from an access group. There is no direct
 *   grant to remove and nothing higher to add, so a click changes nothing.
 *
 * `note` is the sentence shown beside the pill. A lock is never only a colour
 * or a tooltip.
 */
export type AccessLock = { kind: "limit" | "group"; note: string };

export function accessLock(row: {
  state: AccessState;
  direct: ProjectAccessLevel | null;
  groupNames: readonly string[];
  writeBlocked?: boolean;
}): AccessLock | null {
  if (row.state === "none") return null;
  const next = nextAccessState(row.state, row.writeBlocked);
  const limited = Boolean(row.writeBlocked) && row.state === "read";
  if (next === "none" && !row.direct) {
    const names = row.groupNames.join(", ") || "an access group";
    return {
      kind: "group",
      note: `${limited ? "Cave’s private folder: Read only. " : ""}Set by ${names}. Edit the group to change it.`,
    };
  }
  return limited ? { kind: "limit", note: "Cave’s private folder: Read is the most it allows." } : null;
}

export type AccessCounts = { none: number; read: number; write: number };

/** Toolbar tally — one dot per state, counted over EVERY project (never the
 *  filtered subset), so the numbers always describe the familiar's whole map. */
export function accessCounts(states: Iterable<AccessState>): AccessCounts {
  const counts: AccessCounts = { none: 0, read: 0, write: 0 };
  for (const state of states) counts[state] += 1;
  return counts;
}

/** Case-insensitive name/path substring filter (same contract the hub used). */
export function filterProjectsByQuery<T extends { name: string; root: string }>(
  projects: readonly T[],
  query: string,
): T[] {
  const q = query.trim().toLowerCase();
  if (!q) return [...projects];
  return projects.filter(
    (p) => p.name.toLowerCase().includes(q) || p.root.toLowerCase().includes(q),
  );
}

export type AccessOp =
  | { projectId: string; op: "grant"; access: ProjectAccessLevel }
  | { projectId: string; op: "revoke" };

/**
 * The minimal real mutations behind "Set all"/"Reset all": no-ops are skipped
 * (already at the target level, or nothing to revoke), so a bulk action never
 * fires redundant requests. `direct` maps projectId → the familiar's direct
 * grant level; group-inherited access is not a direct grant and is therefore
 * never "revoked" here (the protocol has no deny overrides).
 */
export function setAllOps(
  projectIds: readonly string[],
  direct: ReadonlyMap<string, ProjectAccessLevel>,
  target: AccessState,
  /** Projects that can't get Write: "Set all to Full" gives them Read at most. */
  writeBlocked: ReadonlySet<string> = new Set(),
): AccessOp[] {
  const ops: AccessOp[] = [];
  for (const projectId of projectIds) {
    const current = direct.get(projectId) ?? null;
    if (target === "none") {
      if (current) ops.push({ projectId, op: "revoke" });
    } else if (target === "write" && writeBlocked.has(projectId)) {
      if (!current) ops.push({ projectId, op: "grant", access: "read" });
    } else if (current !== target) {
      ops.push({ projectId, op: "grant", access: target });
    }
  }
  return ops;
}
