// Pure selection logic for the automation familiar filter / picker. The empty
// set is the canonical "All" state. No React — unit-tested in isolation.

import { toggleSetMember } from "./toggle-set-member.ts";

/**
 * Plain click (`multi=false`) selects only `id`. ⌘/Ctrl click (`multi=true`)
 * toggles `id` in/out of the current set; emptying the set returns the "All"
 * state (empty set).
 */
export function toggleFamiliarSelection(
  current: ReadonlySet<string>,
  id: string,
  multi: boolean,
): Set<string> {
  if (!multi) return new Set([id]);
  return toggleSetMember(current, id);
}

/**
 * The selection once a chat with `familiarId` is open, so the chat on screen is
 * always one the selection includes (#7057). One selected familiar switches to
 * the chat's; several keep their places and gain it. "All" already includes it.
 */
export function selectionForOpenedChat(
  current: Set<string>,
  familiarId: string,
): Set<string> {
  if (current.size === 0 || current.has(familiarId)) return current;
  return current.size === 1 ? new Set([familiarId]) : new Set([...current, familiarId]);
}

/** The canonical "All" selection (empty set). */
export function selectAll(): Set<string> {
  return new Set();
}

/** True when nothing is explicitly selected — i.e. "All". */
export function isAllSelected(selected: ReadonlySet<string>): boolean {
  return selected.size === 0;
}

/**
 * Does a single item (a card/event/etc. owned by `familiarId`) pass a scope
 * selection? Empty scope → everything. A `null`/`undefined` owner only passes
 * the "All" scope. Mirrors {@link automationMatchesFilter} for single-owner
 * surfaces (board, calendar, inbox).
 */
export function familiarInScope(
  scope: ReadonlySet<string>,
  familiarId: string | null | undefined,
): boolean {
  if (scope.size === 0) return true;
  return familiarId != null && scope.has(familiarId);
}

/**
 * Does an automation pass the filter? Empty filter → everything. Otherwise the
 * automation must be scoped to at least one selected familiar.
 */
export function automationMatchesFilter(
  automationFamiliars: readonly string[],
  filter: ReadonlySet<string>,
): boolean {
  if (filter.size === 0) return true;
  return automationFamiliars.some((id) => filter.has(id));
}
