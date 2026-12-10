/**
 * project-access-matrix.ts
 *
 * Pure model for the Projects page's access views: the projects × familiars
 * matrix on the index and the per-familiar rows on a project's Access tab.
 *
 * A click cycles a familiar's DIRECT grant: none → read → full → none. What a
 * familiar inherits from an access group is shown but never revoked here;
 * groups are edited on Familiar → Projects.
 */

import {
  resolveEffectiveAccess,
  type AccessGroupShape,
  type DirectGrantShape,
  type ProjectAccessLevel,
} from "../project-access-levels.ts";
import { accessStateMeta, nextAccessState, type AccessOp, type AccessState } from "./access-page.ts";

export type AccessCell = {
  projectId: string;
  familiarId: string;
  /** What the familiar can do here: the most permissive of its own grant and its groups'. */
  state: AccessState;
  /** The familiar's own grant, which a click cycles. */
  direct: ProjectAccessLevel | null;
  /** Groups that grant this project to the familiar, with their level. */
  groups: { name: string; access: ProjectAccessLevel }[];
  /** True when nothing but a group grants the access shown. */
  inherited: boolean;
  /** The project's folder holds Cave's private state, so Full is never offered. */
  writeBlocked: boolean;
};

export function accessCell(args: {
  grants: readonly DirectGrantShape[];
  groups: readonly AccessGroupShape[];
  familiarId: string;
  projectId: string;
  writeBlocked: boolean;
}): AccessCell {
  const effective = resolveEffectiveAccess({
    directGrants: args.grants as DirectGrantShape[],
    groups: args.groups as AccessGroupShape[],
    familiarId: args.familiarId,
    projectId: args.projectId,
  });
  return {
    projectId: args.projectId,
    familiarId: args.familiarId,
    state: effective.level ?? "none",
    direct: effective.direct,
    groups: effective.groups.map((source) => ({ name: source.groupName, access: source.access })),
    inherited: effective.level !== null && effective.direct === null,
    writeBlocked: args.writeBlocked,
  };
}

function levelLabel(state: AccessState): string {
  return state === "write" ? "Full" : state === "read" ? "Read" : "No access";
}

/** The cell's face: "—", "Read", "Full", or the same with "· group" when inherited. */
export function accessCellLabel(cell: Pick<AccessCell, "state" | "inherited">): string {
  if (cell.state === "none") return "—";
  return cell.inherited ? `${levelLabel(cell.state)} · group` : levelLabel(cell.state);
}

/** The direct grant a click would leave. */
export function nextDirectState(cell: Pick<AccessCell, "direct" | "writeBlocked">): AccessState {
  return nextAccessState(cell.direct ?? "none", cell.writeBlocked);
}

/** The request a click sends. */
export function accessCellOp(cell: Pick<AccessCell, "projectId" | "direct" | "writeBlocked">): AccessOp {
  const next = nextDirectState(cell);
  return next === "none"
    ? { projectId: cell.projectId, op: "revoke" }
    : { projectId: cell.projectId, op: "grant", access: next };
}

/** The effective level once the click lands: a group's level still applies. */
export function stateAfterClick(cell: Pick<AccessCell, "direct" | "writeBlocked" | "groups">): AccessState {
  const next = nextDirectState(cell);
  if (next === "write" || cell.groups.some((group) => group.access === "write")) return "write";
  if (next === "read" || cell.groups.length > 0) return "read";
  return "none";
}

function groupPhrase(groups: AccessCell["groups"]): string {
  const names = groups.map((group) => group.name);
  if (names.length === 1) return `the ${names[0]} group`;
  if (names.length === 2) return `the ${names[0]} and ${names[1]} groups`;
  return `the ${names.slice(0, -1).join(", ")} and ${names.at(-1)} groups`;
}

/** Where the access shown comes from, as a sentence fragment without a full stop. */
export function accessSourcePhrase(cell: Pick<AccessCell, "state" | "direct" | "groups">): string {
  if (cell.state === "none") return "No access";
  const level = levelLabel(cell.state);
  if (cell.groups.length === 0) return level;
  if (cell.direct === null) return `${level} via ${groupPhrase(cell.groups)}`;
  return `${level}: its own grant is ${levelLabel(cell.direct)}, and ${groupPhrase(cell.groups)} also grants it`;
}

/** What the next click does, as an imperative fragment. */
export function accessClickPhrase(cell: Pick<AccessCell, "direct" | "writeBlocked" | "groups">): string {
  const next = nextDirectState(cell);
  if (next === "none") {
    return cell.groups.length > 0
      ? "remove its own grant; group access stays"
      : accessStateMeta(cell.direct ?? "none", cell.writeBlocked).action;
  }
  return accessStateMeta(cell.direct ?? "none", cell.writeBlocked).action;
}

/** The status line for a hovered or focused cell. */
export function accessCellSentence(
  cell: AccessCell,
  names: { familiar: string; project: string },
): string {
  return `${names.familiar} · ${names.project}: ${accessSourcePhrase(cell)}. Click to ${accessClickPhrase(cell)}.`;
}

/** The accessible name of a cell's button. */
export function accessCellAriaLabel(
  cell: AccessCell,
  names: { familiar: string; project: string },
): string {
  return `${names.familiar} on ${names.project}: ${accessSourcePhrase(cell)}. Activate to ${accessClickPhrase(cell)}.`;
}

/** "4 full · 4 read" under a familiar's name; "No access" when it reaches nothing. */
export function accessTally(states: Iterable<AccessState>): string {
  let full = 0;
  let read = 0;
  for (const state of states) {
    if (state === "write") full += 1;
    else if (state === "read") read += 1;
  }
  if (full === 0 && read === 0) return "No access";
  return `${full} full · ${read} read`;
}

export type FamiliarAccessOp = { familiarId: string; op: AccessOp };

/**
 * The requests behind a project's "Set all": every familiar's direct grant
 * moves to the target. No-ops are skipped, a folder holding Cave's private
 * state takes Read where Full was asked, and group access is left alone.
 */
export function setAllFamiliarOps(
  cells: readonly Pick<AccessCell, "familiarId" | "projectId" | "direct" | "writeBlocked">[],
  target: AccessState,
): FamiliarAccessOp[] {
  const ops: FamiliarAccessOp[] = [];
  for (const cell of cells) {
    if (target === "none") {
      if (cell.direct) ops.push({ familiarId: cell.familiarId, op: { projectId: cell.projectId, op: "revoke" } });
      continue;
    }
    const level: ProjectAccessLevel = target === "write" && cell.writeBlocked ? "read" : target;
    // A private-state folder is never widened or narrowed by a Full request it can't honour.
    if (target === "write" && cell.writeBlocked && cell.direct) continue;
    if (cell.direct === level) continue;
    ops.push({ familiarId: cell.familiarId, op: { projectId: cell.projectId, op: "grant", access: level } });
  }
  return ops;
}

/** Familiars that can at least read the project, in roster order. */
export function familiarsWithAccess<Familiar extends { id: string }>(
  familiars: readonly Familiar[],
  cells: readonly Pick<AccessCell, "familiarId" | "state">[],
): Familiar[] {
  const reach = new Set(cells.filter((cell) => cell.state !== "none").map((cell) => cell.familiarId));
  return familiars.filter((familiar) => reach.has(familiar.id));
}

/** The cell as it would read with this own grant: a draft edit before Save. */
export function withDirect(cell: AccessCell, direct: ProjectAccessLevel | null): AccessCell {
  const groupWrite = cell.groups.some((group) => group.access === "write");
  const state: AccessState =
    direct === "write" || groupWrite ? "write" : direct === "read" || cell.groups.length > 0 ? "read" : "none";
  return { ...cell, direct, state, inherited: state !== "none" && direct === null };
}

/** The accessible name of a cell outside edit mode: what it is, not what a press does. */
export function accessCellViewLabel(cell: AccessCell, names: { familiar: string; project: string }): string {
  return `${names.familiar} on ${names.project}: ${accessSourcePhrase(cell)}`;
}

/** Full and Read counts for a familiar's column. */
export function accessTotals(states: Iterable<AccessState>): { full: number; read: number } {
  let full = 0;
  let read = 0;
  for (const state of states) {
    if (state === "write") full += 1;
    else if (state === "read") read += 1;
  }
  return { full, read };
}

/** "4 Full, 2 Read", spelled out for the column total's accessible name. */
export function accessTotalsLabel(totals: { full: number; read: number }): string {
  if (totals.full === 0 && totals.read === 0) return "No access";
  return `${totals.full} Full, ${totals.read} Read`;
}

/**
 * True when every familiar has the same access to a project, so the row says
 * nothing the default would not. "Differs from default" hides these rows.
 */
export function rowIsUniform(states: readonly AccessState[]): boolean {
  return states.every((state) => state === states[0]);
}

/** Draft edits, keyed `familiarId:projectId`, as the requests Save sends. */
export function draftAccessOps(draft: ReadonlyMap<string, ProjectAccessLevel | null>): FamiliarAccessOp[] {
  return [...draft].map(([key, direct]) => {
    const split = key.indexOf(":");
    const familiarId = key.slice(0, split);
    const projectId = key.slice(split + 1);
    return {
      familiarId,
      op: direct === null ? { projectId, op: "revoke" } : { projectId, op: "grant", access: direct },
    };
  });
}

export type GridPosition = { row: number; col: number };

/**
 * Where an arrow, Home or End key moves focus in the matrix, or null for any
 * other key. Column 0 is the project name; the familiars follow.
 */
export function moveGridFocus(
  at: GridPosition,
  key: string,
  size: { rows: number; cols: number },
): GridPosition | null {
  if (size.rows <= 0 || size.cols <= 0) return null;
  const clamp = (value: number, max: number) => Math.min(max - 1, Math.max(0, value));
  switch (key) {
    case "ArrowUp":
      return { row: clamp(at.row - 1, size.rows), col: at.col };
    case "ArrowDown":
      return { row: clamp(at.row + 1, size.rows), col: at.col };
    case "ArrowLeft":
      return { row: at.row, col: clamp(at.col - 1, size.cols) };
    case "ArrowRight":
      return { row: at.row, col: clamp(at.col + 1, size.cols) };
    case "Home":
      return { row: at.row, col: 0 };
    case "End":
      return { row: at.row, col: size.cols - 1 };
    default:
      return null;
  }
}
