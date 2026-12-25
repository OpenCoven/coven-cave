// Pure logic for the Permissions console (Settings → Permissions).
//
// The console surfaces the full project-permissions protocol — the grant matrix
// (which familiars can see which projects), the human-in-the-loop grant-proposal
// inbox (Supreme proposes → human accepts/rejects), and the access audit log
// (every allow/deny decision, with its surface + reason). This module holds the
// framework-free shaping/sorting/filtering so it can be unit-tested directly;
// the React surface (settings-permissions.tsx) stays a thin rendering layer.

import type { IconName } from "@/lib/icon";
import {
  resolveEffectiveAccess,
  type EffectiveProjectAccess,
  type ProjectAccessLevel,
} from "./project-access-levels.ts";

export type ConsoleFamiliar = { id: string; displayName?: string; name?: string };
export type ConsoleProject = { id: string; name: string; root: string; color?: string };

export type GrantSource = "bootstrap" | "human";
export type ConsoleGrant = {
  familiarId: string;
  projectId: string;
  /** Level of the direct grant; legacy (v1) rows omit it and mean "write". */
  access?: ProjectAccessLevel;
  source?: GrantSource;
  grantedAt?: string;
};

export type ConsoleAccessGroup = {
  id: string;
  name: string;
  description?: string;
  memberFamiliarIds: string[];
  projectGrants: { projectId: string; access?: ProjectAccessLevel; grantedAt?: string }[];
  createdAt?: string;
  updatedAt?: string;
};

export type ProposalStatus = "pending" | "accepting" | "accepted" | "rejected";
export type ConsoleProposal = {
  id: string;
  proposedBy: string;
  targetFamiliarId: string;
  projectId: string;
  access?: ProjectAccessLevel;
  status: ProposalStatus;
  createdAt: string;
  /** End of the undo window while `accepting`; the grant lands when it passes. */
  finalizesAt?: string;
};

export type AuditDecision = "allow" | "deny";
export type AuditReason = "grant" | "group" | "supreme" | "missing-grant" | "insufficient-access";
export type PermissionSurface =
  | "chat"
  | "session-launch"
  | "shell"
  | "file-browse"
  | "file-read"
  | "file-write"
  | "project-api"
  | "mobile"
  | "project-picker"
  | "project-sources";
export type ConsoleAuditEntry = {
  id: string;
  at: string;
  familiarId: string;
  projectId: string;
  surface: PermissionSurface;
  decision: AuditDecision;
  reason: AuditReason;
  requiredAccess?: ProjectAccessLevel;
};

/**
 * One entry from the grant-CHANGE log — who widened or narrowed access, and
 * from what. Distinct from ConsoleAuditEntry, which records access-check
 * decisions; the two answer different questions and are rendered separately.
 */
export type ConsoleGrantChange = {
  id: string;
  at: string;
  familiarId: string;
  projectId: string;
  /** Level before the change; null when there was no access. */
  from: ProjectAccessLevel | null;
  /** Level after the change; null when access was removed. */
  to: ProjectAccessLevel | null;
  actor: "loopback" | "mobile" | "system";
  kind: "direct" | "group" | "project-removed" | "bootstrap";
  groupId?: string;
};

/** Level name for a change log line; null is the no-access end of the range. */
export function grantLevelLabel(level: ProjectAccessLevel | null): string {
  if (level === "write") return "Full";
  if (level === "read") return "Read";
  return "No access";
}

/**
 * How a change reads at a glance. Direction is derived from the levels rather
 * than stored, so a widening and a narrowing are never mislabeled: rank the
 * two ends and compare.
 */
export function grantChangeMeta(change: Pick<ConsoleGrantChange, "from" | "to">): {
  label: string;
  icon: IconName;
  tone: Tone;
} {
  const rank = (level: ProjectAccessLevel | null): number =>
    level === "write" ? 2 : level === "read" ? 1 : 0;
  const direction = rank(change.to) - rank(change.from);
  // The arrow carries the direction; the tone only controls emphasis. A
  // widening is what you scan an audit log FOR, so it takes the accent — but
  // not the danger tone, which would cry wolf on every legitimate grant.
  if (direction > 0) {
    return { label: "Widened", icon: "ph:arrow-up", tone: "pending" };
  }
  if (direction < 0) {
    return { label: "Narrowed", icon: "ph:arrow-down", tone: "neutral" };
  }
  return { label: "Changed", icon: "ph:arrows-clockwise", tone: "neutral" };
}

/** Where the change came from, in the console's words. */
export function grantChangeOriginLabel(change: Pick<ConsoleGrantChange, "actor" | "kind">): string {
  const where =
    change.actor === "mobile" ? "from the phone" : change.actor === "loopback" ? "on this desktop" : "by the app";
  switch (change.kind) {
    case "group":
      return `via an access group · ${where}`;
    case "project-removed":
      return "project removed from the registry";
    case "bootstrap":
      return "bootstrap";
    default:
      return where;
  }
}

export type AuditFilter = "all" | AuditDecision;

export type AuditRun = ConsoleAuditEntry & {
  /** How many identical checks in a row this line stands for. */
  count: number;
};

/**
 * Fold a run of identical checks into one line that keeps the newest time. One
 * chat turn checks the same project over and over, which buried the decision
 * that differed. Expects the newest entry first.
 */
export function foldAudit(entries: readonly ConsoleAuditEntry[]): AuditRun[] {
  const runs: AuditRun[] = [];
  for (const entry of entries) {
    const last = runs.at(-1);
    if (last && last.projectId === entry.projectId && last.decision === entry.decision
      && last.reason === entry.reason && last.surface === entry.surface && last.familiarId === entry.familiarId) {
      last.count += 1;
    } else {
      runs.push({ ...entry, count: 1 });
    }
  }
  return runs;
}

/** Stable key for a (familiar, project) grant pair. */
export const grantKey = (familiarId: string, projectId: string): string =>
  `${familiarId}::${projectId}`;

/** Display name for a familiar, falling back through displayName → name → id. */
export function familiarLabel(f: ConsoleFamiliar): string {
  return f.displayName?.trim() || f.name?.trim() || f.id;
}

/** Case-insensitive substring match; empty query matches everything. */
export function matchesQuery(haystack: string, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return haystack.toLowerCase().includes(q);
}

/**
 * Sort familiars for the access matrix: the Supreme familiar is pinned first
 * (it is the all-access root of the protocol), then the rest alphabetically by
 * label so the list is scannable and stable.
 */
export function sortFamiliars(
  familiars: ConsoleFamiliar[],
  supremeFamiliarId: string | null,
): ConsoleFamiliar[] {
  return [...familiars].sort((a, b) => {
    const aSupreme = supremeFamiliarId != null && a.id === supremeFamiliarId;
    const bSupreme = supremeFamiliarId != null && b.id === supremeFamiliarId;
    if (aSupreme !== bSupreme) return aSupreme ? -1 : 1;
    return familiarLabel(a).localeCompare(familiarLabel(b));
  });
}

export type AccessRow = { familiar: ConsoleFamiliar; projects: ConsoleProject[] };

/**
 * Build the access matrix rows for a search query. A familiar appears when its
 * own label matches (then all projects show) or when at least one of its
 * projects matches (then only the matching projects show). With an empty query
 * every familiar + project is shown.
 */
export function filterAccess(
  familiars: ConsoleFamiliar[],
  projects: ConsoleProject[],
  supremeFamiliarId: string | null,
  query: string,
): AccessRow[] {
  const sorted = sortFamiliars(familiars, supremeFamiliarId);
  const q = query.trim();
  return sorted
    .map((familiar) => {
      const familiarMatches = matchesQuery(familiarLabel(familiar), q);
      const visibleProjects = familiarMatches
        ? projects
        : projects.filter(
            (p) => matchesQuery(p.name, q) || matchesQuery(p.root, q),
          );
      return { familiar, projects: visibleProjects, familiarMatches };
    })
    .filter((row) => !q || row.familiarMatches || row.projects.length > 0)
    .map(({ familiar, projects: rowProjects }) => ({ familiar, projects: rowProjects }));
}

/** Headline counts for the access tab. `grants` counts non-Supreme grant links. */
export function accessSummary(
  familiars: ConsoleFamiliar[],
  projects: ConsoleProject[],
  granted: ReadonlySet<string>,
  supremeFamiliarId: string | null,
): { familiars: number; projects: number; grants: number } {
  let grants = 0;
  for (const familiar of familiars) {
    if (supremeFamiliarId != null && familiar.id === supremeFamiliarId) continue;
    for (const project of projects) {
      if (granted.has(grantKey(familiar.id, project.id))) grants += 1;
    }
  }
  return { familiars: familiars.length, projects: projects.length, grants };
}

export function isSupreme(
  familiarId: string,
  supremeFamiliarId: string | null,
): boolean {
  return supremeFamiliarId != null && familiarId === supremeFamiliarId;
}

/**
 * Split proposals into the actionable inbox (pending awaiting a decision plus
 * accepting inside their undo window, oldest first so the human works the
 * queue FIFO) and the resolved history (newest first).
 */
export function splitProposals(proposals: ConsoleProposal[]): {
  pending: ConsoleProposal[];
  resolved: ConsoleProposal[];
} {
  const actionable = (p: ConsoleProposal) => p.status === "pending" || p.status === "accepting";
  const pending = proposals
    .filter(actionable)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const resolved = proposals
    .filter((p) => !actionable(p))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return { pending, resolved };
}

export function pendingProposalCount(proposals: ConsoleProposal[]): number {
  return proposals.reduce((n, p) => (p.status === "pending" ? n + 1 : n), 0);
}

export type Tone = "pending" | "positive" | "negative" | "neutral";

export function proposalStatusMeta(status: ProposalStatus): {
  label: string;
  icon: IconName;
  tone: Tone;
} {
  switch (status) {
    case "accepted":
      return { label: "Accepted", icon: "ph:check-circle-fill", tone: "positive" };
    case "accepting":
      return { label: "Granting…", icon: "ph:hourglass", tone: "pending" };
    case "rejected":
      return { label: "Rejected", icon: "ph:x-circle-fill", tone: "negative" };
    default:
      return { label: "Awaiting you", icon: "ph:hourglass", tone: "pending" };
  }
}

/** Human-readable labels for the protocol surfaces. */
export const SURFACE_LABEL: Record<PermissionSurface, string> = {
  chat: "Chat",
  "session-launch": "Session launch",
  shell: "Shell",
  "file-browse": "File browse",
  "file-read": "File read",
  "file-write": "File write",
  "project-api": "Project API",
  mobile: "Mobile",
  "project-picker": "Project picker",
  "project-sources": "Project sources",
};

export function surfaceLabel(surface: PermissionSurface): string {
  return SURFACE_LABEL[surface] ?? surface;
}

export function auditDecisionMeta(decision: AuditDecision): {
  label: string;
  icon: IconName;
  tone: Tone;
} {
  return decision === "allow"
    ? { label: "Allowed", icon: "ph:check-circle-fill", tone: "positive" }
    : { label: "Denied", icon: "ph:x-circle-fill", tone: "negative" };
}

export function auditReasonLabel(reason: AuditReason): string {
  switch (reason) {
    case "supreme":
      return "all-access familiar";
    case "grant":
      return "explicit grant";
    case "group":
      return "access group";
    case "missing-grant":
      return "no grant";
    case "insufficient-access":
      return "read-only grant";
    default:
      return reason;
  }
}

export function grantSourceMeta(source: GrantSource | undefined, displayName = "You"): {
  label: string;
  title: string;
} {
  return source === "bootstrap"
    ? { label: "Auto", title: "Granted automatically when the project was registered" }
    : { label: displayName, title: displayName === "You" ? "Granted by you" : `Granted by ${displayName}` };
}

/**
 * Filter + order the audit log: newest first, narrowed by decision and a free
 * text query that matches the resolved familiar/project label or the surface.
 */
export function filterAudit(
  entries: ConsoleAuditEntry[],
  opts: {
    decision: AuditFilter;
    query: string;
    familiarName: (id: string) => string;
    projectName: (id: string) => string;
  },
): ConsoleAuditEntry[] {
  const q = opts.query.trim();
  return [...entries]
    .filter((e) => opts.decision === "all" || e.decision === opts.decision)
    .filter((e) => {
      if (!q) return true;
      const hay = `${opts.familiarName(e.familiarId)} ${opts.projectName(e.projectId)} ${surfaceLabel(
        e.surface,
      )} ${auditReasonLabel(e.reason)}`;
      return matchesQuery(hay, q);
    })
    .sort((a, b) => b.at.localeCompare(a.at));
}

/** Index a list by id into a lookup that falls back to the id when absent. */
export function nameResolver<T extends { id: string }>(
  items: T[],
  label: (item: T) => string,
): (id: string) => string {
  const map = new Map(items.map((item) => [item.id, label(item)]));
  return (id: string) => map.get(id) ?? id;
}

// --- Access levels + groups --------------------------------------------------

export function accessLevelMeta(level: ProjectAccessLevel): {
  label: string;
  icon: IconName;
  title: string;
} {
  return level === "write"
    ? { label: "Read + write", icon: "ph:pencil-simple", title: "May read files and use write surfaces (file writes, shell)" }
    : { label: "Read", icon: "ph:book-open", title: "May browse, read files, and chat — write surfaces stay locked" };
}

/**
 * One project row in a familiar's effective-access view: its direct grant (the
 * toggleable part) plus every access-group grant it inherits, resolved to the
 * union-max effective level the enforcement chokepoint will apply.
 */
export type EffectiveAccessRow = {
  project: ConsoleProject;
  effective: EffectiveProjectAccess;
};

/**
 * Resolve every project against a familiar's direct grants + group memberships
 * using the SAME union-max resolver the server enforces with. Rows are returned
 * for all projects (granted or not) so the studio tab can render toggles.
 */
export function effectiveAccessRows(args: {
  projects: ConsoleProject[];
  grants: ConsoleGrant[];
  groups: ConsoleAccessGroup[];
  familiarId: string;
}): EffectiveAccessRow[] {
  return args.projects.map((project) => ({
    project,
    effective: resolveEffectiveAccess({
      directGrants: args.grants,
      groups: args.groups,
      familiarId: args.familiarId,
      projectId: project.id,
    }),
  }));
}

/** Groups the familiar belongs to, for the studio tab's membership summary. */
export function groupsForFamiliar(
  groups: ConsoleAccessGroup[],
  familiarId: string,
): ConsoleAccessGroup[] {
  return groups
    .filter((group) => group.memberFamiliarIds.includes(familiarId))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
}
/**
 * A familiar's (or access group's) granted roots, split by read vs write. The
 * two counts are what the UI rollup lines render — the at-a-glance answer to
 * "can this familiar write anywhere?" that the chat runtime-scope preamble
 * spells out root by root.
 */
export type AccessRollup = { read: number; write: number };

/**
 * Roll up per-root access levels into read vs write counts. Levels are the
 * EFFECTIVE levels (union-max of direct + group grants) — the same levels the
 * chat runtime-scope preamble annotates from listAccessibleProjects — so the
 * UI and the preamble tell the same story. Non-grants (null/undefined) are
 * skipped: the rollup counts the access a familiar holds, not the whole
 * registry.
 */
export function rollupAccessLevels(
  levels: Iterable<ProjectAccessLevel | null | undefined>,
): AccessRollup {
  let read = 0;
  let write = 0;
  for (const level of levels) {
    if (level === "read") read += 1;
    else if (level === "write") write += 1;
  }
  return { read, write };
}

/**
 * At-a-glance summary of a rollup, in the preamble's own vocabulary:
 * "3 read-only · 2 read + write". Zero-count levels are dropped so a fully
 * read-only familiar reads as "3 read-only" rather than "3 read-only · 0 read
 * + write"; an empty rollup reads as "no access".
 */
export function accessRollupLabel(rollup: AccessRollup): string {
  const parts: string[] = [];
  if (rollup.read > 0) parts.push(`${rollup.read} read-only`);
  if (rollup.write > 0) parts.push(`${rollup.write} read + write`);
  if (parts.length === 0) return "no access";
  return parts.join(" · ");
}
