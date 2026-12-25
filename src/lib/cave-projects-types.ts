/**
 * cave-projects-types.ts
 *
 * Client-safe type definitions and pure helpers extracted from cave-projects.ts.
 * Import these in "use client" components instead of cave-projects.ts directly
 * to avoid pulling node:fs/promises into the browser bundle.
 */

import type { ProjectAccessLevel } from "./project-access-levels.ts";

export type CaveProject = {
  id: string;
  name: string;
  root: string;
  color?: string;
  /** Set by the server when registering a familiar's own directory. */
  workspaceOwnerId?: string;
  /** Current workspace associations, resolved on project list reads. */
  workspaceFamiliarIds?: string[];
  /** Effective familiar access on familiar-scoped reads; absent on the operator registry view. */
  access?: ProjectAccessLevel;
  /**
   * Familiar-scoped reads only: the folder holds Cave's private state, so no
   * familiar can be given Write here (#6451, #7104).
   */
  privateState?: true;
  /** Canonical GitHub repository link (https://github.com/owner/repo), when tied to one. */
  repoUrl?: string;
  /**
   * The root string as it was persisted, present whenever the server had to
   * re-normalize it to return {@link CaveProject.root} (cave-2x1em).
   *
   * Usually that is a leading `~` being expanded, but the server normalizer
   * also trims, converts backslashes and drops trailing slashes — any of which
   * moves the key. The field is attached for all of them, not just `~`.
   *
   * Roots are the KEYS of client-side stores — IDB projectAvatars,
   * cave:chat:project-overrides, comux pins and order — so a record written
   * before the server started expanding (`~/code/app`) keys differently from
   * the same folder added today (`/Users/me/code/app`). Serving one consistent
   * form fixes the split, but it also moves the key out from under whatever
   * was already stored. This field carries the old key so the client can
   * re-key its stores.
   *
   * Response-only: `saveProjects` strips it before writing, so it never reaches
   * projects.json. That strip is the enforcement — every mutation path persists
   * the array `loadProjectsUnlocked` returned, so documenting the intent here
   * without stripping there would have written the marker to disk on the first
   * create/patch/delete after an upgrade.
   */
  legacyRoot?: string;
  /**
   * The folder a person pinned this project to (#6215): its root's realpath in
   * on-disk letter case when they registered it, moved its root, or confirmed
   * it in project settings. Chat refuses a launch that resolves outside it, so
   * a folder swapped for a symlink cannot carry the project's grant elsewhere.
   * Absent on records from before pinning until someone confirms the folder.
   */
  rootRealpath?: string;
  createdAt: string;
  updatedAt: string;
};

export function defaultFamiliarProject(projects: readonly CaveProject[], familiarId?: string | null, preferredId?: string | null) {
  return projects.find(project => project.id === preferredId)
    ?? (familiarId ? projects.find(project => project.workspaceFamiliarIds?.includes(familiarId)) : undefined);
}

/** Normalise a project root path to a canonical forward-slash, no-trailing-slash form. */
export function normalizeProjectRoot(root: string | null | undefined): string {
  return root?.trim().replace(/\\/g, "/").replace(/\/+$/, "") || "/";
}

// Share the bound comparison function across sorts in this runtime. Passing
// options to localeCompare sets up collation again on every comparison.
export const compareProjectLabels = new Intl.Collator(undefined, {
  sensitivity: "base",
  numeric: true,
}).compare;

export function compareProjectsAlphabetically(a: CaveProject, b: CaveProject): number {
  const byName = compareProjectLabels(a.name, b.name);
  if (byName !== 0) return byName;
  return compareProjectLabels(a.root, b.root);
}

function projectTimestamp(project: CaveProject): number {
  const updatedAt = Date.parse(project.updatedAt);
  if (Number.isFinite(updatedAt)) return updatedAt;
  const createdAt = Date.parse(project.createdAt);
  return Number.isFinite(createdAt) ? createdAt : Number.NEGATIVE_INFINITY;
}

/**
 * Collapse the list to one project per path. The normalized root is the
 * identity for dedupe purposes — ids are random and can diverge across
 * duplicate rows, but two entries pointing at the same path are the same
 * project. Newest record (by updatedAt, then createdAt) wins. Callers may
 * pass a stricter normalizer (e.g. the server-side tilde-expanding one) so
 * `~/code/app` and its absolute twin collapse too.
 */
export function dedupeProjectsByRoot(
  projects: CaveProject[],
  normalizeRoot: (root: string) => string = normalizeProjectRoot,
): CaveProject[] {
  const byRoot = new Map<string, CaveProject>();
  for (const project of projects) {
    const root = normalizeRoot(project.root);
    const existing = byRoot.get(root);
    if (!existing || projectTimestamp(project) > projectTimestamp(existing)) {
      byRoot.set(root, project);
    }
  }
  return [...byRoot.values()];
}

export function sortProjectsAlphabetically(projects: CaveProject[]): CaveProject[] {
  return dedupeProjectsByRoot(projects).sort(compareProjectsAlphabetically);
}

/**
 * Resolve a manually typed picker query to one project. Exact project names
 * win; otherwise the first alphabetized name/root match mirrors the visible
 * picker order. Blank or unmatched queries select nothing.
 */
export function projectForPickerQuery(
  projects: CaveProject[],
  query: string,
): CaveProject | null {
  const normalizedQuery = query.trim().toLowerCase();
  if (!normalizedQuery) return null;

  const visible = sortProjectsAlphabetically(projects).filter(
    (project) =>
      project.name.toLowerCase().includes(normalizedQuery) ||
      project.root.toLowerCase().includes(normalizedQuery),
  );
  return (
    visible.find((project) => project.name.trim().toLowerCase() === normalizedQuery) ??
    visible[0] ??
    null
  );
}
