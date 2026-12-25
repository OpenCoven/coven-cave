/**
 * projects-page-state.ts
 *
 * What the Projects page remembers between visits, and where the page is
 * pointed. Parsers take raw stored strings and return a valid value or the
 * default, so a hand-edited or outdated entry can never break the page.
 *
 * The index view has its own key: `cave:projects:view` belongs to the
 * Familiar → Projects access console, whose values (grid, rows, tree) differ.
 */

import {
  DEFAULT_INDEX_SORT,
  INDEX_SORT_KEYS,
  INDEX_VIEWS,
  type IndexSort,
  type IndexSortKey,
  type IndexView,
} from "./projects-index.ts";

export const INDEX_VIEW_STORAGE_KEY = "cave:projects:index-view";
export const INDEX_SORT_STORAGE_KEY = "cave:projects:sort";
export const PINS_STORAGE_KEY = "cave:projects:pins";
export const COLLAPSED_STORAGE_KEY = "cave:projects:collapsed";
export const ROUTE_STORAGE_KEY = "cave:projects:route";

export function parseIndexView(raw: string | null | undefined): IndexView {
  return (INDEX_VIEWS as readonly string[]).includes(raw ?? "") ? (raw as IndexView) : "rows";
}

export function parseIndexSort(raw: string | null | undefined): IndexSort {
  if (!raw) return DEFAULT_INDEX_SORT;
  try {
    const value = JSON.parse(raw) as { key?: unknown; dir?: unknown } | null;
    if (
      value &&
      typeof value === "object" &&
      (INDEX_SORT_KEYS as readonly unknown[]).includes(value.key) &&
      (value.dir === 1 || value.dir === -1)
    ) {
      return { key: value.key as IndexSortKey, dir: value.dir };
    }
  } catch {
    // Fall through to the default.
  }
  return DEFAULT_INDEX_SORT;
}

export function parseIdList(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const value: unknown = JSON.parse(raw);
    if (!Array.isArray(value)) return [];
    return [...new Set(value.filter((entry): entry is string => typeof entry === "string" && entry.length > 0))];
  } catch {
    return [];
  }
}

/** Adds the id when absent, removes it when present. Order of the rest is kept. */
export function toggleId(ids: readonly string[], id: string): string[] {
  return ids.includes(id) ? ids.filter((entry) => entry !== id) : [...ids, id];
}

/** Drops ids of projects that are no longer registered. */
export function pruneIds(ids: readonly string[], known: ReadonlySet<string>): string[] {
  return ids.filter((id) => known.has(id));
}

export const PROJECT_TABS = ["overview", "chats", "tasks", "sources", "access", "settings"] as const;
export type ProjectTab = (typeof PROJECT_TABS)[number];

export const PROJECT_TAB_LABELS: Record<ProjectTab, string> = {
  overview: "Overview",
  chats: "Chats",
  tasks: "Tasks",
  sources: "Sources",
  access: "Access",
  settings: "Settings",
};

/** The index, or one project on one of its tabs. */
export type ProjectsRoute = { projectId: string | null; tab: ProjectTab };

export const INDEX_ROUTE: ProjectsRoute = { projectId: null, tab: "overview" };

export function isProjectTab(value: unknown): value is ProjectTab {
  return (PROJECT_TABS as readonly unknown[]).includes(value);
}

export function parseProjectsRoute(raw: string | null | undefined): ProjectsRoute {
  if (!raw) return INDEX_ROUTE;
  try {
    const value = JSON.parse(raw) as { projectId?: unknown; tab?: unknown } | null;
    if (value && typeof value === "object" && typeof value.projectId === "string" && value.projectId) {
      return { projectId: value.projectId, tab: isProjectTab(value.tab) ? value.tab : "overview" };
    }
  } catch {
    // Fall through to the index.
  }
  return INDEX_ROUTE;
}

export function sameRoute(a: ProjectsRoute, b: ProjectsRoute): boolean {
  return a.projectId === b.projectId && (a.projectId === null || a.tab === b.tab);
}

/**
 * The route to show once the registry is known. A remembered project that
 * was removed since falls back to the index instead of an empty page.
 */
export function resolveProjectsRoute(route: ProjectsRoute, known: ReadonlySet<string>): ProjectsRoute {
  if (route.projectId === null) return INDEX_ROUTE;
  return known.has(route.projectId) ? route : INDEX_ROUTE;
}
