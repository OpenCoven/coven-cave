/**
 * Which projects the Tasks board shows, remembered per familiar.
 *
 * `null` means every project, and is stored as nothing at all, so the default
 * costs no storage and picks up new projects by itself. Each familiar has its
 * own small key, read once per session and written only when the choice changes.
 */

export type ProjectSelection = ReadonlySet<string> | null;

const PREFIX = "cave:board:projects:";
const cache = new Map<string, ProjectSelection>();

/** One key per familiar; several at once share a key, whatever their order. */
export function boardProjectScope(
  activeFamiliarId: string | null,
  scopeFamiliarIds?: ReadonlySet<string>,
): string {
  if (scopeFamiliarIds) return scopeFamiliarIds.size ? [...scopeFamiliarIds].sort().join(",") : "all";
  return activeFamiliarId ?? "all";
}

export function readProjectSelection(scope: string): ProjectSelection {
  const cached = cache.get(scope);
  if (cached !== undefined) return cached;
  let selection: ProjectSelection = null;
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(PREFIX + scope) ?? "null");
    const ids = Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === "string" && id !== "") : [];
    if (ids.length > 0) selection = new Set(ids);
  } catch {
    // Unreadable or blocked storage: show every project.
  }
  cache.set(scope, selection);
  return selection;
}

export function writeProjectSelection(scope: string, selection: ProjectSelection): void {
  cache.set(scope, selection);
  try {
    if (selection) window.localStorage.setItem(PREFIX + scope, JSON.stringify([...selection]));
    else window.localStorage.removeItem(PREFIX + scope);
  } catch {
    // The choice still holds for this session.
  }
}

/** The saved choice limited to projects that have tasks here. When none of
 *  them do any more, show everything rather than an empty board. */
export function effectiveProjectSelection(
  selection: ProjectSelection,
  available: readonly string[],
): ProjectSelection {
  if (!selection) return null;
  const present = available.filter((id) => selection.has(id));
  return present.length === 0 || present.length === available.length ? null : new Set(present);
}

/** From "all", choosing a project narrows to it. After that each choice adds
 *  or removes one, and removing the last (or adding every one) means all. */
export function toggleProject(
  selection: ProjectSelection,
  id: string,
  available: readonly string[],
): ProjectSelection {
  const next = new Set(selection ?? []);
  if (!next.delete(id)) next.add(id);
  return next.size === 0 || available.every((project) => next.has(project)) ? null : next;
}

/** Test-only: forget what this session has read. */
export function resetProjectSelectionsForTests(): void {
  cache.clear();
}
