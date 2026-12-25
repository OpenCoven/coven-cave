/**
 * projects-index.ts
 *
 * Pure model for the Projects page index: one row per registered project,
 * the status filter and its counts, search, sort with pinned projects first,
 * and the card grid's sections. No React, no storage.
 */

import type { IconName } from "../icon.tsx";
import { projectOrganization } from "../project-organizations.ts";
import { gitHubRepoSlug } from "../github-repo-link.ts";
import { projectPageStatus, type ProjectPageStatus } from "./project-page-status.ts";
import { emptyProjectStats, type ProjectStats } from "./project-stats.ts";

export type IndexProject = {
  id: string;
  name: string;
  root: string;
  repoUrl?: string;
  color?: string;
  rootRealpath?: string;
  createdAt: string;
  updatedAt: string;
};

export type ProjectIndexRow<P extends IndexProject = IndexProject> = {
  project: P;
  stats: ProjectStats;
  status: ProjectPageStatus;
  pinned: boolean;
  /** `owner/repo`, or null when the project is not tied to a repository. */
  repoSlug: string | null;
  /** The root as shown: the home folder reads `~`. */
  displayRoot: string;
  /** The root as a row shows it: its head and last two folders, so the
   *  folder's own name never truncates away (issue 7164). */
  shortRoot: string;
};

export const INDEX_FILTERS = ["all", "active", "needs", "quiet"] as const;
export type IndexFilter = (typeof INDEX_FILTERS)[number];

export const INDEX_FILTER_LABELS: Record<IndexFilter, string> = {
  all: "All",
  active: "Active",
  needs: "Needs you",
  quiet: "Quiet",
};

export const INDEX_VIEWS = ["rows", "grid", "access"] as const;
export type IndexView = (typeof INDEX_VIEWS)[number];

export const INDEX_VIEW_LABELS: Record<IndexView, string> = {
  rows: "Rows",
  grid: "Grid",
  access: "Access",
};

/**
 * Rows and Grid are layouts of one list; Access is a different tool, so it is
 * its own toggle rather than a third layout (#6843). The stored view keeps
 * all three values, so a saved "access" still opens the matrix.
 */
export const INDEX_LAYOUTS = ["rows", "grid"] as const;
export type IndexLayout = (typeof INDEX_LAYOUTS)[number];

export const INDEX_SORT_KEYS = ["recent", "name", "tasks"] as const;
export type IndexSortKey = (typeof INDEX_SORT_KEYS)[number];
export type IndexSort = { key: IndexSortKey; dir: 1 | -1 };

/** Most recently active first. */
export const DEFAULT_INDEX_SORT: IndexSort = { key: "recent", dir: -1 };

/** The direction a column starts in when it becomes the sort key. */
const FIRST_DIRECTION: Record<IndexSortKey, 1 | -1> = { recent: -1, name: 1, tasks: -1 };

/** Clicking the active column flips it; another column starts in its own direction. */
export function nextIndexSort(current: IndexSort, key: IndexSortKey): IndexSort {
  if (current.key === key) return { key, dir: current.dir === 1 ? -1 : 1 };
  return { key, dir: FIRST_DIRECTION[key] };
}

/** `/Users/val/code/app` → `~/code/app`. Paths outside a home folder are unchanged. */
export function displayProjectRoot(root: string): string {
  const normalized = root.replace(/\\/g, "/");
  return normalized.replace(/^(?:[A-Za-z]:)?\/(?:Users|home)\/[^/]+(?=\/|$)/, "~");
}

/** A display root past three folders keeps its head (`~`, `/` or a drive) and
 *  its last two folders: `~/…/OpenCoven/coven-cave`. */
export function shortProjectRoot(root: string): string {
  const display = displayProjectRoot(root).replace(/\/+$/, "") || "/";
  const [head, ...rest] = display.split("/");
  if (rest.length <= 3) return display;
  return [head, "…", ...rest.slice(-2)].join("/");
}

/** Two-letter monogram from a project's first two words. */
export function projectInitials(name: string): string {
  const words = name.trim().split(/[\s\-_]+/).filter(Boolean);
  if (words.length === 0) return "?";
  if (words.length === 1) return [...words[0]].slice(0, 2).join("").toUpperCase();
  return (([...words[0]][0] ?? "") + ([...words[1]][0] ?? "")).toUpperCase();
}

export function buildIndexRows<P extends IndexProject>(args: {
  projects: readonly P[];
  stats: ReadonlyMap<string, ProjectStats>;
  pins: ReadonlySet<string>;
  now: number;
}): ProjectIndexRow<P>[] {
  return args.projects.map((project) => {
    const stats = args.stats.get(project.id) ?? emptyProjectStats();
    return {
      project,
      stats,
      status: projectPageStatus(stats, args.now),
      pinned: args.pins.has(project.id),
      repoSlug: gitHubRepoSlug(project.repoUrl),
      displayRoot: displayProjectRoot(project.root),
      shortRoot: shortProjectRoot(project.root),
    };
  });
}

/** Case-insensitive substring match on name, path and repository slug. */
export function rowMatchesQuery(row: ProjectIndexRow, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return (
    row.project.name.toLowerCase().includes(q) ||
    row.project.root.toLowerCase().includes(q) ||
    row.displayRoot.toLowerCase().includes(q) ||
    (row.repoSlug?.toLowerCase().includes(q) ?? false)
  );
}

export function rowMatchesFilter(row: ProjectIndexRow, filter: IndexFilter): boolean {
  if (filter === "active") return row.stats.running > 0;
  if (filter === "needs") return row.stats.needsYou > 0;
  if (filter === "quiet") return row.stats.running === 0 && row.stats.needsYou === 0;
  return true;
}

/** Tab counts over the rows the search leaves, so a count never promises more than its tab shows. */
export function indexFilterCounts(rows: readonly ProjectIndexRow[], query: string): Record<IndexFilter, number> {
  const counts: Record<IndexFilter, number> = { all: 0, active: 0, needs: 0, quiet: 0 };
  for (const row of rows) {
    if (!rowMatchesQuery(row, query)) continue;
    for (const filter of INDEX_FILTERS) if (rowMatchesFilter(row, filter)) counts[filter] += 1;
  }
  return counts;
}

function activityMs(row: ProjectIndexRow): number {
  const last = row.stats.lastActiveAt ? Date.parse(row.stats.lastActiveAt) : Number.NaN;
  if (Number.isFinite(last)) return last;
  // A project nobody has worked in yet sorts by when it was registered.
  const created = Date.parse(row.project.createdAt);
  return Number.isFinite(created) ? created : 0;
}

function compareNames(a: ProjectIndexRow, b: ProjectIndexRow): number {
  return (
    a.project.name.localeCompare(b.project.name, undefined, { sensitivity: "base", numeric: true }) ||
    a.project.root.localeCompare(b.project.root, undefined, { sensitivity: "base", numeric: true })
  );
}

function compareBy(key: IndexSortKey, a: ProjectIndexRow, b: ProjectIndexRow): number {
  if (key === "name") return compareNames(a, b);
  if (key === "tasks") return a.stats.open - b.stats.open;
  return activityMs(a) - activityMs(b);
}

/** Search, then the status filter, then sort. Pinned projects always lead. */
export function visibleIndexRows<Row extends ProjectIndexRow>(
  rows: readonly Row[],
  options: { filter: IndexFilter; query: string; sort: IndexSort },
): Row[] {
  return rows
    .filter((row) => rowMatchesQuery(row, options.query) && rowMatchesFilter(row, options.filter))
    .sort((a, b) => {
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      return compareBy(options.sort.key, a, b) * options.sort.dir || compareNames(a, b);
    });
}

export const PINNED_SECTION_KEY = "__pinned";

export type IndexSection<Row extends ProjectIndexRow = ProjectIndexRow> = {
  key: string;
  label: string;
  rows: Row[];
  /** Collapsed sections show a peek of their names instead of cards. */
  collapsed: boolean;
};

/**
 * The card grid's sections: Pinned first, then one per organization in the
 * order its first project appears. While a search is active, Pinned folds
 * back into the organizations and nothing stays collapsed, so a match is
 * never hidden.
 */
export function indexSections<Row extends ProjectIndexRow>(
  rows: readonly Row[],
  options: { searching: boolean; collapsed: ReadonlySet<string> },
): IndexSection<Row>[] {
  const sections: IndexSection<Row>[] = [];
  const pinned = options.searching ? [] : rows.filter((row) => row.pinned);
  if (pinned.length > 0) {
    sections.push({
      key: PINNED_SECTION_KEY,
      label: "Pinned",
      rows: pinned,
      collapsed: options.collapsed.has(PINNED_SECTION_KEY),
    });
  }
  const byKey = new Map<string, IndexSection<Row>>();
  for (const row of rows) {
    if (!options.searching && row.pinned) continue;
    const organization = projectOrganization(row.project);
    let section = byKey.get(organization.key);
    if (!section) {
      section = {
        key: organization.key,
        label: organization.label,
        rows: [],
        collapsed: !options.searching && options.collapsed.has(organization.key),
      };
      byKey.set(organization.key, section);
      sections.push(section);
    }
    section.rows.push(row);
  }
  return sections;
}

/** "Coven Cave, Coven Docs, Coven UI +3" for a collapsed section. */
export function sectionNamePeek(names: readonly string[], shown = 3): string {
  const head = names.slice(0, shown).join(", ");
  const rest = names.length - shown;
  return rest > 0 ? `${head} +${rest}` : head;
}

/**
 * Why an empty status tab is disabled, as its description. All is never
 * disabled, and neither is the tab already chosen: a tab that empties while
 * you are on it keeps you there, with its empty state, rather than jumping.
 */
export const EMPTY_FILTER_REASONS: Record<Exclude<IndexFilter, "all">, string> = {
  active: "No project is running anything right now.",
  needs: "Nothing needs you right now.",
  quiet: "Every project has seen work lately.",
};

/**
 * The status tabs worth showing (issue 7164): All, then each state that some
 * but not every project is in, judged over the whole registry so the bar
 * keeps its shape while you type. The tab you are on always stays.
 */
export function visibleIndexFilters(registry: Readonly<Record<IndexFilter, number>>, selected: IndexFilter): IndexFilter[] {
  return INDEX_FILTERS.filter(
    (id) => id === "all" || id === selected || (registry[id] > 0 && registry[id] < registry.all),
  );
}

export function filterTabDisabled(id: IndexFilter, count: number, selected: IndexFilter): boolean {
  return id !== "all" && id !== selected && count === 0;
}

export type IndexEmptyAction = "clear-search" | "show-all" | "start-task";

/** The index's empty state: one icon, one sentence, one action. */
export function indexEmptyState(
  filter: IndexFilter,
  query: string,
): { icon: IconName; headline: string; action: { label: string; kind: IndexEmptyAction } } {
  const q = query.trim();
  if (q) return { icon: "ph:magnifying-glass", headline: `No projects match “${q}”.`, action: { label: "Clear search", kind: "clear-search" } };
  if (filter === "active") {
    return { icon: "ph:play", headline: EMPTY_FILTER_REASONS.active, action: { label: "Start a task in a project", kind: "start-task" } };
  }
  if (filter === "needs") {
    return { icon: "ph:check-circle", headline: EMPTY_FILTER_REASONS.needs, action: { label: "Show all projects", kind: "show-all" } };
  }
  if (filter === "quiet") {
    return { icon: "ph:moon", headline: EMPTY_FILTER_REASONS.quiet, action: { label: "Show all projects", kind: "show-all" } };
  }
  return { icon: "ph:folder-open", headline: "No projects to show.", action: { label: "Show all projects", kind: "show-all" } };
}

/** The subtitle in parts, so "3 need you" can link to that tab. */
export function indexSummaryParts(rows: readonly ProjectIndexRow[]): { lead: string; needs: number } {
  const total = rows.length;
  const active = rows.filter((row) => row.stats.running > 0).length;
  const needs = rows.filter((row) => row.stats.needsYou > 0).length;
  const lead = [`${total} project${total === 1 ? "" : "s"}`, ...(active > 0 ? [`${active} active`] : [])].join(" · ");
  return { lead, needs };
}

/** "13 projects · 4 active · 3 need you" under the page title. */
export function indexSummary(rows: readonly ProjectIndexRow[]): string {
  const total = rows.length;
  const active = rows.filter((row) => row.stats.running > 0).length;
  const needs = rows.filter((row) => row.stats.needsYou > 0).length;
  const parts = [`${total} project${total === 1 ? "" : "s"}`];
  if (active > 0) parts.push(`${active} active`);
  if (needs > 0) parts.push(`${needs} ${needs === 1 ? "needs" : "need"} you`);
  return parts.join(" · ");
}

/** "14 open · 3 for you", or the empty phrase. */
export function taskSummary(stats: Pick<ProjectStats, "open" | "needsYou">): string {
  if (stats.open === 0) return "No open tasks";
  return stats.needsYou > 0 ? `${stats.open} open · ${stats.needsYou} for you` : `${stats.open} open`;
}

/** Moves a roving row index by `delta`, staying inside the list. */
export function moveRowFocus(current: number | null, delta: 1 | -1, count: number): number | null {
  if (count <= 0) return null;
  if (current === null) return delta === 1 ? 0 : count - 1;
  return Math.min(count - 1, Math.max(0, current + delta));
}
