"use client";

import { ExactPathGrants } from "@/components/exact-path-grants";
import { SearchInput } from "@/components/ui/search-input";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";

import { Icon, type IconName } from "@/lib/icon";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { EmptyState } from "@/components/ui/empty-state";
import { RelativeTime } from "@/components/ui/relative-time";
import { SettingsGroup } from "@/components/ui/settings-group";
import { Segmented } from "@/components/ui/settings-controls";
import { ProjectSettingsModal } from "@/components/project-settings-modal";
import { ProjectRootWorkspaceNotice } from "@/components/project-root-workspace-notice";
import { useAddProjectFlow } from "@/components/project-picker";
import { useProjects } from "@/lib/use-projects";
import type { ResolvedFamiliar } from "@/lib/familiar-resolve";
import { useUserProfile, userDisplayName } from "@/lib/user-profile";
import {
  accessLevelMeta,
  accessRollupLabel,
  auditDecisionMeta,
  auditReasonLabel,
  grantChangeMeta,
  grantChangeOriginLabel,
  grantLevelLabel,
  effectiveAccessRows,
  grantKey,
  grantSourceMeta,
  groupsForFamiliar,
  isSupreme,
  nameResolver,
  proposalStatusMeta,
  rollupAccessLevels,
  splitProposals,
  surfaceLabel,
  type ConsoleAccessGroup,
  type ConsoleAuditEntry,
  type ConsoleGrantChange,
  type ConsoleGrant,
  type ConsoleProject,
  type ConsoleProposal,
  type Tone,
} from "@/lib/permissions-console";
import type { ProjectAccessLevel } from "@/lib/project-access-levels";
import { publishProjectAccessChanged } from "@/lib/project-access-events";
import {
  PRIVATE_STATE_READ_ONLY_NOTE,
  PRIVATE_STATE_WRITE_NOTE,
  privateStateProjectIdsFrom,
  privateStateRefusal,
} from "@/lib/private-state-access";

/**
 * Which half of the protocol to render.
 *
 * `full` is the original tab: the per-familiar grant matrix plus everything
 * governing it. `activity` drops the matrix and the registry controls, keeping
 * only the panels that have no counterpart elsewhere — inherited groups,
 * pending requests, request history, access changes, and decisions.
 *
 * The split exists because Chat → Projects already owns a richer copy of that
 * matrix over the same `/api/project-grants`. Mounting this component in
 * `activity` mode beside it consolidates the two surfaces without duplicating
 * the governance panels into a second implementation that could drift.
 */
export type FamiliarProjectsVariant = "full" | "activity";

type Props = { familiar: ResolvedFamiliar; variant?: FamiliarProjectsVariant };

const toneVar: Record<Tone, string> = {
  positive: "var(--accent-presence)",
  negative: "var(--color-danger)",
  pending: "var(--accent-presence)",
  neutral: "var(--text-muted)",
};

/** Tinted icon (Phosphor icons inherit `currentColor`), coloured by a tone var. */
function ToneIcon({ tone, icon, size = 15 }: { tone: Tone; icon: IconName; size?: number }) {
  return (
    <span className="inline-flex shrink-0" style={{ color: toneVar[tone] }}>
      <Icon name={icon} width={size} height={size} />
    </span>
  );
}

/** A small status chip: tinted icon + label. */
function StatusChip({ tone, icon, label }: { tone: Tone; icon: IconName; label: string }) {
  return (
    <span
      className="inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[length:var(--text-xs)] font-medium"
      style={{ color: toneVar[tone], background: "color-mix(in oklab, currentColor 12%, transparent)" }}
    >
      <Icon name={icon} width={13} height={13} className="shrink-0" />
      {label}
    </span>
  );
}

/** Neutral metadata chip (surface name, …). */
function MetaChip({ children, title }: { children: ReactNode; title?: string }) {
  return (
    <span
      title={title}
      className="inline-flex items-center rounded-md border border-[var(--border-hairline)] px-1.5 py-0.5 text-[length:var(--text-2xs)] uppercase tracking-wide text-[var(--text-muted)]"
    >
      {children}
    </span>
  );
}

/**
 * Familiar Studio → Projects tab — the project-permissions protocol, scoped to a
 * single familiar.
 *
 * The cross-familiar grant matrix used to live in a standalone Settings →
 * Permissions console. Now each familiar owns its access here: which projects it
 * can see (grant toggles), the access requests still awaiting your decision for
 * it, and a window of its recent allow/deny decisions. Everything is filtered to
 * `familiar.id`, and grant changes go straight to `/api/project-grants` with only
 * the target familiar + project (the route rejects relayed approvals).
 */
export function FamiliarStudioProjectsTab({ familiar, variant = "full" }: Props) {
  const showMatrix = variant === "full";
  const profileSnapshot = useUserProfile();
  const [projects, setProjects] = useState<ConsoleProject[]>([]);
  const [granted, setGranted] = useState<Set<string>>(new Set());
  const [grantMeta, setGrantMeta] = useState<Map<string, ConsoleGrant>>(new Map());
  const [accessGroups, setAccessGroups] = useState<ConsoleAccessGroup[]>([]);
  // Projects whose folder holds Cave's private state: Read only (#6451).
  const [writeBlocked, setWriteBlocked] = useState<ReadonlySet<string>>(new Set());
  const [supremeFamiliarId, setSupremeFamiliarId] = useState<string | null>(null);
  const [proposals, setProposals] = useState<ConsoleProposal[]>([]);
  const [audit, setAudit] = useState<ConsoleAuditEntry[]>([]);
  const [grantChanges, setGrantChanges] = useState<ConsoleGrantChange[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  // Keys mid-flight, so a row can't be double-toggled while its request runs.
  const [pending, setPending] = useState<Set<string>>(new Set());
  const [resolving, setResolving] = useState<Set<string>>(new Set());
  const publishedAcceptedProposalIdsRef = useRef<Set<string>>(new Set());

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [projRes, grantRes, proposalRes] = await Promise.all([
        fetch("/api/projects", { cache: "no-store" }).then((r) => r.json()),
        fetch("/api/project-grants", { cache: "no-store" }).then((r) => r.json()),
        fetch("/api/grant-proposals", { cache: "no-store" }).then((r) => r.json()),
      ]);
      setProjects(Array.isArray(projRes?.projects) ? projRes.projects : []);
      const grants = Array.isArray(grantRes?.grants) ? (grantRes.grants as ConsoleGrant[]) : [];
      setGranted(new Set(grants.map((g) => grantKey(g.familiarId, g.projectId))));
      setGrantMeta(new Map(grants.map((g) => [grantKey(g.familiarId, g.projectId), g])));
      setAccessGroups(
        Array.isArray(grantRes?.accessGroups) ? (grantRes.accessGroups as ConsoleAccessGroup[]) : [],
      );
      setSupremeFamiliarId(
        typeof grantRes?.supremeFamiliarId === "string" ? grantRes.supremeFamiliarId : null,
      );
      setWriteBlocked(privateStateProjectIdsFrom(grantRes));
      setAudit(Array.isArray(grantRes?.audit) ? (grantRes.audit as ConsoleAuditEntry[]) : []);
      setGrantChanges(
        Array.isArray(grantRes?.grantChanges) ? (grantRes.grantChanges as ConsoleGrantChange[]) : [],
      );
      const nextProposals = Array.isArray(proposalRes?.proposals)
        ? (proposalRes.proposals as ConsoleProposal[])
        : [];
      setProposals(nextProposals);
      for (const proposal of nextProposals) {
        if (
          proposal.status === "accepted"
          && !publishedAcceptedProposalIdsRef.current.has(proposal.id)
        ) {
          publishedAcceptedProposalIdsRef.current.add(proposal.id);
          publishProjectAccessChanged(proposal.projectId);
        }
      }
      setError(null);
    } catch {
      setError("Couldn’t load project access. Is the desktop reachable?");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // ── Registry CRUD (add · rename · relink · remove) ─────────────────────────
  // The grant matrix above manages *access*; these manage the registry itself.
  // useProjects supplies full CaveProject rows (with repoUrl) + the mutations;
  // every write refreshes the tab's own grant snapshot so the list stays honest.
  const {
    projects: registryProjects,
    createProject,
    createProjectOrThrow,
    renameProject,
    deleteProject,
    updateRepoUrl,
  } = useProjects({ familiarId: familiar.id });
  const [settingsProjectId, setSettingsProjectId] = useState<string | null>(null);
  const settingsProject = useMemo(
    () => registryProjects.find((project) => project.id === settingsProjectId) ?? null,
    [registryProjects, settingsProjectId],
  );
  const addFlow = useAddProjectFlow({
    familiarId: familiar.id,
    createProject,
    createProjectOrThrow,
    projects: registryProjects,
    onAdded: () => void load(),
  });
  const renameRegistryProject = useCallback(
    async (id: string, name: string) => {
      const ok = await renameProject(id, name);
      if (ok) void load();
      return ok;
    },
    [renameProject, load],
  );
  const removeRegistryProject = useCallback(
    async (id: string) => {
      const ok = await deleteProject(id);
      if (ok) void load();
      return ok;
    },
    [deleteProject, load],
  );

  const toggle = useCallback(
    async (projectId: string, next: boolean, access: ProjectAccessLevel = "write") => {
      const key = grantKey(familiar.id, projectId);
      // A level change keeps the grant on, so a failure restores what was
      // there, not the opposite of what was asked for.
      const wasGranted = granted.has(key);
      setPending((p) => new Set(p).add(key));
      // Optimistic.
      setGranted((g) => {
        const copy = new Set(g);
        if (next) copy.add(key);
        else copy.delete(key);
        return copy;
      });
      let refusal: string | null = null;
      try {
        const res = await fetch("/api/project-grants", {
          method: next ? "POST" : "DELETE",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(
            next
              ? { targetFamiliarId: familiar.id, projectId, access }
              : { targetFamiliarId: familiar.id, projectId },
          ),
        });
        // A Write grant on a folder holding Cave's private state is refused
        // with a reason worth showing as it is (#6451).
        refusal = res.ok ? null : await privateStateRefusal(res);
        if (!res.ok) throw new Error(String(res.status));
        publishProjectAccessChanged(projectId);
        setError(null);
        // Re-sync so grant metadata (level, source, time) reflects the server.
        await load();
      } catch {
        // Revert on failure.
        setGranted((g) => {
          const copy = new Set(g);
          if (wasGranted) copy.add(key);
          else copy.delete(key);
          return copy;
        });
        setError(refusal ?? "Couldn’t update that grant.");
      } finally {
        setPending((p) => {
          const copy = new Set(p);
          copy.delete(key);
          return copy;
        });
      }
    },
    [familiar.id, granted, load],
  );

  // Re-granting at a different level moves the direct grant read⇄write.
  const setAccess = useCallback(
    (projectId: string, access: ProjectAccessLevel) => toggle(projectId, true, access),
    [toggle],
  );

  const resolveProposal = useCallback(
    async (id: string, decision: "accepted" | "rejected" | "undo") => {
      setResolving((s) => new Set(s).add(id));
      let refusal: string | null = null;
      try {
        const res = await fetch(`/api/grant-proposals/${id}`, {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ decision }),
        });
        // Accepting a Write request on a folder holding Cave's private state
        // is refused with a reason that names the folder (#6451).
        refusal = res.ok ? null : await privateStateRefusal(res);
        if (!res.ok) throw new Error(String(res.status));
        setError(null);
        await load();
      } catch {
        setError(refusal ?? "Couldn’t record that decision.");
      } finally {
        setResolving((s) => {
          const copy = new Set(s);
          copy.delete(id);
          return copy;
        });
      }
    },
    [load],
  );

  const projectName = useMemo(() => nameResolver(projects, (p) => p.name), [projects]);

  const supreme = isSupreme(familiar.id, supremeFamiliarId);

  // Effective access = union-max of the direct grant + this familiar's access
  // groups, resolved with the SAME helper the server enforces with.
  const effectiveByProject = useMemo(() => {
    const rows = effectiveAccessRows({
      projects,
      grants: [...grantMeta.values()],
      groups: accessGroups,
      familiarId: familiar.id,
    });
    return new Map(rows.map((row) => [row.project.id, row.effective]));
  }, [projects, grantMeta, accessGroups, familiar.id]);

  // Per-root read vs write, rolled up over every project the familiar can
  // access (direct or through a group) at its EFFECTIVE level — the same
  // levels the chat runtime-scope preamble annotates from
  // listAccessibleProjects, so the header says what the preamble says.
  const accessibleCount = useMemo(
    () => projects.reduce((n, p) => (effectiveByProject.get(p.id)?.level ? n + 1 : n), 0),
    [projects, effectiveByProject],
  );
  const accessRollup = useMemo(
    () =>
      rollupAccessLevels(
        projects.map((project) => effectiveByProject.get(project.id)?.level ?? null),
      ),
    [projects, effectiveByProject],
  );
  const memberGroups = useMemo(
    () => groupsForFamiliar(accessGroups, familiar.id),
    [accessGroups, familiar.id],
  );

  // Grant-list filter — rosters run to dozens of projects, so the list is
  // searchable by name or path once it's big enough to need it.
  const [projectQuery, setProjectQuery] = useState("");
  const q = projectQuery.trim().toLowerCase();
  const visibleProjects = useMemo(
    () =>
      q
        ? projects.filter(
            (p) => p.name.toLowerCase().includes(q) || (p.root ?? "").toLowerCase().includes(q),
          )
        : projects,
    [projects, q],
  );

  // Decision history is an audit log — it grows unbounded, so it renders a
  // recent window with the rest one click away.
  const AUDIT_PREVIEW = 6;
  const [showAllAudit, setShowAllAudit] = useState(false);

  // Everything below is scoped to THIS familiar — the protocol relocated from a
  // cross-familiar console into each familiar's own tab.
  const famProposals = useMemo(
    () => proposals.filter((p) => p.targetFamiliarId === familiar.id),
    [proposals, familiar.id],
  );
  const { pending: pendingProposals, resolved: resolvedProposals } = useMemo(
    () => splitProposals(famProposals),
    [famProposals],
  );
  const famAudit = useMemo(
    () => audit.filter((e) => e.familiarId === familiar.id).sort((a, b) => b.at.localeCompare(a.at)),
    [audit, familiar.id],
  );
  // Access CHANGES for this familiar. The server already returns them newest
  // first (ties broken on append order, so a bulk edit reads in the order it
  // happened); filtering preserves that, so no re-sort here.
  const famChanges = useMemo(
    () => grantChanges.filter((e) => e.familiarId === familiar.id),
    [grantChanges, familiar.id],
  );
  const [showAllChanges, setShowAllChanges] = useState(false);

  if (loading) {
    return (
      <div aria-hidden className="animate-pulse space-y-3 px-1 py-2">
        {[0, 1, 2].map((i) => (
          <div key={i} className="h-16 rounded-lg bg-[var(--bg-hover)]" />
        ))}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {showMatrix ? <ExactPathGrants familiarId={familiar.id} /> : null}
      {showMatrix ? (
        <p className="px-1 text-[length:var(--text-sm)] text-[var(--text-muted)]">
          Choose which projects <span className="text-[var(--text-secondary)]">{familiar.display_name}</span>{" "}
          can see and work in. It only has visibility into the projects granted here — chats, sessions,
          file access, and the project picker all respect it. Changes apply immediately.
        </p>
      ) : (
        <p className="px-1 text-[length:var(--text-sm)] text-[var(--text-muted)]">
          Where{" "}
          <span className="text-[var(--text-secondary)]">{familiar.display_name}</span>’s access came
          from — groups it inherits, requests awaiting you, and every change and decision on record.
          Grant and revoke projects on the Access tab.
        </p>
      )}

      {error && (
        <p role="alert" className="px-1 text-[length:var(--text-sm)] text-[var(--color-danger)]">
          {error}
        </p>
      )}
      {addFlow.addError ? (
        <ProjectRootWorkspaceNotice
          className="px-1 text-[length:var(--text-sm)] text-[var(--color-danger)]"
          code={addFlow.addErrorCode}
          error={addFlow.addError}
        />
      ) : null}

      {/* ── Project access (the grant matrix, one familiar) ──
          Suppressed in `activity` mode: Chat → Projects already renders this
          map, and two live copies of the same grants is what this variant
          exists to end. */}
      {!showMatrix ? null : supreme ? (
        <SettingsGroup label="Project access" description="Supreme · all-access">
          <p className="flex items-center gap-2 px-4 py-3 text-[length:var(--text-sm)] text-[var(--text-muted)]">
            <ToneIcon tone="positive" icon="ph:seal-check" size={15} />
            This familiar has access to every project — its grants are managed by the protocol, not
            toggled here.
          </p>
        </SettingsGroup>
      ) : projects.length === 0 ? (
        <EmptyState
          icon="ph:folder"
          headline="No projects yet"
          subtitle="Register a project folder to grant this familiar access to it."
          actions={
            <Button variant="primary" size="sm" leadingIcon="ph:plus-bold" onClick={addFlow.beginAddProject}>
              Add project
            </Button>
          }
          compact
        />
      ) : (
        <SettingsGroup
          label="Project access"
          description={
            accessibleCount > 0
              ? `${accessibleCount} of ${projects.length} accessible · ${accessRollupLabel(accessRollup)}`
              : `${accessibleCount} of ${projects.length} accessible`
          }
        >
          <div className="flex justify-end border-b border-[var(--border-hairline)] px-4 py-2">
            <Button variant="secondary" size="sm" leadingIcon="ph:plus-bold" onClick={addFlow.beginAddProject}>
              Add project
            </Button>
          </div>
          {projects.length > 6 ? (
            <div className="border-b border-[var(--border-hairline)] px-4 py-2">
              <SearchInput
                value={projectQuery}
                onValueChange={setProjectQuery}
                onClear={() => setProjectQuery("")}
                placeholder="Filter projects…"
                aria-label="Filter projects by name or path"
              />
            </div>
          ) : null}
          {q && visibleProjects.length === 0 ? (
            <p className="px-4 py-3 text-[length:var(--text-sm)] text-[var(--text-muted)]">
              No projects match “{projectQuery.trim()}”.
            </p>
          ) : null}
          {visibleProjects.map((project) => {
            const key = grantKey(familiar.id, project.id);
            const on = granted.has(key);
            const busy = pending.has(key);
            const meta = grantMeta.get(key);
            const source = on && meta ? grantSourceMeta(meta.source, userDisplayName(profileSnapshot?.profile)) : null;
            const level: ProjectAccessLevel = meta?.access === "read" ? "read" : "write";
            const groupSources = effectiveByProject.get(project.id)?.groups ?? [];
            // A folder holding Cave's private state can be read, never
            // written. A Write grant made before that rule is flagged, and
            // stays for a person to narrow (#6451).
            const readOnly = writeBlocked.has(project.id);
            const risky = readOnly && on && level === "write";
            return (
              <div key={project.id} className="flex items-center justify-between gap-4 px-4 py-3">
                <div className="flex min-w-0 items-center gap-3">
                  <span
                    aria-hidden
                    className="size-2.5 shrink-0 rounded-full"
                    style={{ background: project.color || "var(--text-muted)" }}
                  />
                  <div className="min-w-0">
                    <p className="flex items-center gap-2 truncate text-[length:var(--text-base)] text-[var(--text-primary)]">
                      {project.name}
                      {source && (
                        <span
                          title={source.title}
                          className="rounded-full bg-[var(--bg-hover)] px-1.5 py-px text-[length:var(--text-2xs)] font-medium text-[var(--text-muted)]"
                        >
                          {source.label}
                        </span>
                      )}
                    </p>
                    <p className="truncate text-[length:var(--text-xs)] text-[var(--text-muted)]" title={project.root}>
                      {project.root}
                      {on && meta?.grantedAt && (
                        <>
                          {" · "}
                          <RelativeTime iso={meta.grantedAt} className="text-[var(--text-muted)]" />
                        </>
                      )}
                    </p>
                    {readOnly && (
                      <p
                        data-private-state={risky ? "write" : "read-only"}
                        className={`mt-1 flex items-start gap-1 text-[length:var(--text-xs)] ${
                          risky ? "text-[var(--color-warning)]" : "text-[var(--text-muted)]"
                        }`}
                      >
                        <Icon
                          name={risky ? "ph:warning-fill" : "ph:lock-simple"}
                          width={12}
                          height={12}
                          className="mt-0.5 shrink-0"
                          aria-hidden
                        />
                        <span>{risky ? PRIVATE_STATE_WRITE_NOTE : PRIVATE_STATE_READ_ONLY_NOTE}</span>
                      </p>
                    )}
                    {groupSources.length > 0 && (
                      <p className="mt-1 flex flex-wrap items-center gap-1.5">
                        {groupSources.map((g) => {
                          const levelMeta = accessLevelMeta(g.access);
                          return (
                            <span
                              key={g.groupId}
                              title={`Granted through the “${g.groupName}” access group — ${levelMeta.title}. Manage it on the Groups tab.`}
                              className="inline-flex items-center gap-1 rounded-full bg-[var(--bg-hover)] px-1.5 py-px text-[length:var(--text-2xs)] font-medium text-[var(--text-muted)]"
                            >
                              <Icon name="ph:users-three" width={11} height={11} className="shrink-0" aria-hidden />
                              {g.groupName} · {levelMeta.label}
                            </span>
                          );
                        })}
                      </p>
                    )}
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-2.5">
                  <IconButton
                    icon="ph:gear-six"
                    size="xs"
                    aria-label={`Project settings for ${project.name}`}
                    title="Rename, link a repository, or remove this project"
                    onClick={() => setSettingsProjectId(project.id)}
                  />
                  {on && (
                    <div className={busy ? "pointer-events-none opacity-60" : ""}>
                      <Segmented
                        options={readOnly && !risky ? (["read"] as const) : (["read", "write"] as const)}
                        value={level}
                        onChange={(candidate) => {
                          if (!busy && candidate !== level) void setAccess(project.id, candidate);
                        }}
                        getLabel={(option) => accessLevelMeta(option).label}
                        ariaLabel={`Access level for ${project.name}`}
                      />
                    </div>
                  )}
                  <button
                    type="button"
                    role="switch"
                    aria-checked={on}
                    aria-label={`${on ? "Revoke" : "Grant"} ${project.name} for ${familiar.display_name}`}
                    disabled={busy}
                    onClick={() => toggle(project.id, !on, readOnly ? "read" : "write")}
                    className={`focus-ring relative inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-[var(--radius-pill)] transition-colors duration-150 ${
                      on ? "bg-[var(--accent-presence)]" : "bg-[var(--bg-elevated)]"
                    } ${busy ? "opacity-60" : ""}`}
                  >
                    <span
                      className={`pointer-events-none mt-0.5 inline-block h-4 w-4 rounded-[var(--radius-pill)] bg-white shadow transition-transform duration-150 ${
                        on ? "translate-x-4" : "translate-x-0.5"
                      }`}
                    />
                  </button>
                </div>
              </div>
            );
          })}
        </SettingsGroup>
      )}

      {/* Activity mode carries no matrix, so an otherwise-silent familiar would
          render as a lone paragraph. Say so explicitly instead. */}
      {!showMatrix &&
      (supreme || memberGroups.length === 0) &&
      pendingProposals.length === 0 &&
      resolvedProposals.length === 0 &&
      famChanges.length === 0 &&
      famAudit.length === 0 ? (
        <EmptyState
          icon="ph:clock-counter-clockwise"
          headline="No access activity yet"
          subtitle={`Nothing has been requested, granted, or revoked for ${familiar.display_name}. Group membership and access changes will appear here.`}
          compact
        />
      ) : null}

      {/* ── Access groups this familiar belongs to ── */}
      {!supreme && memberGroups.length > 0 && (
        <SettingsGroup
          label={`Access groups (${memberGroups.length})`}
          description="Base project access inherited through group membership — manage groups on the Groups tab"
        >
          {memberGroups.map((group) => (
            <div key={group.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
              <div className="flex min-w-0 items-center gap-3">
                <ToneIcon tone="neutral" icon="ph:users-three" size={15} />
                <div className="min-w-0">
                  <p className="truncate text-[length:var(--text-base)] text-[var(--text-primary)]">{group.name}</p>
                  <p className="mt-0.5 truncate text-[length:var(--text-xs)] text-[var(--text-muted)]">
                    {group.projectGrants.length === 1
                      ? "1 project"
                      : `${group.projectGrants.length} projects`}
                    {" · "}
                    {group.memberFamiliarIds.length === 1
                      ? "1 member"
                      : `${group.memberFamiliarIds.length} members`}
                    {group.description ? ` · ${group.description}` : ""}
                  </p>
                </div>
              </div>
            </div>
          ))}
        </SettingsGroup>
      )}

      {/* ── Access requests awaiting you, for this familiar ── */}
      {pendingProposals.length > 0 && (
        <SettingsGroup label={`Access requests (${pendingProposals.length})`}>
          {pendingProposals.map((p) => {
            const busy = resolving.has(p.id);
            if (p.status === "accepting") {
              return (
                <div key={p.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                  <div className="min-w-0">
                    <p className="text-[length:var(--text-base)] text-[var(--text-primary)]">
                      Granting <span className="font-medium">{projectName(p.projectId)}</span> to
                      this familiar
                    </p>
                    <p className="mt-0.5 text-[length:var(--text-xs)] text-[var(--text-muted)]">
                      <FinalizeCountdown finalizesAt={p.finalizesAt} onElapsed={load} />
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <Button
                      variant="ghost"
                      onClick={() => resolveProposal(p.id, "undo")}
                      disabled={busy}
                      aria-label={`Undo granting ${projectName(p.projectId)} to ${familiar.display_name}`}
                    >
                      <Icon name="ph:arrow-counter-clockwise" width={14} height={14} aria-hidden />
                      Undo
                    </Button>
                  </div>
                </div>
              );
            }
            return (
              <div key={p.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                <div className="min-w-0">
                  <p className="text-[length:var(--text-base)] text-[var(--text-primary)]">
                    Grant <span className="font-medium">{projectName(p.projectId)}</span> to this
                    familiar
                  </p>
                  <p className="mt-0.5 text-[length:var(--text-xs)] text-[var(--text-muted)]">
                    proposed by the Supreme familiar · <RelativeTime iso={p.createdAt} />
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <Button
                    variant="ghost"
                    onClick={() => resolveProposal(p.id, "rejected")}
                    disabled={busy}
                    aria-label={`Reject granting ${projectName(p.projectId)} to ${familiar.display_name}`}
                  >
                    Reject
                  </Button>
                  <Button
                    variant="primary"
                    onClick={() => resolveProposal(p.id, "accepted")}
                    disabled={busy}
                    aria-label={`Accept granting ${projectName(p.projectId)} to ${familiar.display_name}`}
                  >
                    Accept
                  </Button>
                </div>
              </div>
            );
          })}
        </SettingsGroup>
      )}

      {resolvedProposals.length > 0 && (
        <SettingsGroup label="Request history">
          {resolvedProposals.map((p) => {
            const meta = proposalStatusMeta(p.status);
            return (
              <div key={p.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                <div className="min-w-0">
                  <p className="truncate text-[length:var(--text-base)] text-[var(--text-secondary)]">
                    Grant {projectName(p.projectId)} to this familiar
                  </p>
                  <p className="mt-0.5 text-[length:var(--text-xs)] text-[var(--text-muted)]">
                    <RelativeTime iso={p.createdAt} />
                  </p>
                </div>
                <StatusChip tone={meta.tone} icon={meta.icon} label={meta.label} />
              </div>
            );
          })}
        </SettingsGroup>
      )}

      {/* ── Access CHANGES for this familiar ──
          Distinct from the decision log below: this records who widened or
          narrowed a grant and from what, which the check log cannot answer. */}
      {famChanges.length > 0 && (
        <SettingsGroup label={`Recent access changes (${famChanges.length})`}>
          {(showAllChanges ? famChanges : famChanges.slice(0, AUDIT_PREVIEW)).map((e) => {
            const meta = grantChangeMeta(e);
            return (
              <div key={e.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5">
                <div className="flex min-w-0 items-center gap-3">
                  <ToneIcon tone={meta.tone} icon={meta.icon} size={15} />
                  <div className="min-w-0">
                    <p className="truncate text-[length:var(--text-sm)] text-[var(--text-primary)]">
                      {projectName(e.projectId)}
                    </p>
                    <p className="mt-0.5 text-[length:var(--text-xs)] text-[var(--text-muted)]">
                      {meta.label} · {grantLevelLabel(e.from)} → {grantLevelLabel(e.to)}
                    </p>
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <MetaChip title="Where this change came from">
                    {grantChangeOriginLabel(e)}
                  </MetaChip>
                  <RelativeTime iso={e.at} className="text-[length:var(--text-xs)] text-[var(--text-muted)]" />
                </div>
              </div>
            );
          })}
          {famChanges.length > AUDIT_PREVIEW ? (
            <div className="border-t border-[var(--border-hairline)] px-2 py-1">
              <Button
                variant="ghost"
                size="sm"
                fullWidth
                className="justify-start"
                onClick={() => setShowAllChanges((v) => !v)}
                aria-expanded={showAllChanges}
              >
                {showAllChanges ? "Show recent only" : `Show all ${famChanges.length} changes`}
              </Button>
            </div>
          ) : null}
        </SettingsGroup>
      )}

      {/* ── Recent access decisions for this familiar ── */}
      {famAudit.length > 0 && (
        <SettingsGroup label={`Recent decisions (${famAudit.length})`}>
          {(showAllAudit ? famAudit : famAudit.slice(0, AUDIT_PREVIEW)).map((e) => {
            const meta = auditDecisionMeta(e.decision);
            return (
              <div key={e.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5">
                <div className="flex min-w-0 items-center gap-3">
                  <ToneIcon tone={meta.tone} icon={meta.icon} size={15} />
                  <div className="min-w-0">
                    <p className="truncate text-[length:var(--text-sm)] text-[var(--text-primary)]">
                      {projectName(e.projectId)}
                    </p>
                    <p className="mt-0.5 text-[length:var(--text-xs)] text-[var(--text-muted)]">
                      {meta.label} · {auditReasonLabel(e.reason)}
                    </p>
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <MetaChip title="Permission surface">{surfaceLabel(e.surface)}</MetaChip>
                  <RelativeTime iso={e.at} className="text-[length:var(--text-xs)] text-[var(--text-muted)]" />
                </div>
              </div>
            );
          })}
          {famAudit.length > AUDIT_PREVIEW ? (
            <div className="border-t border-[var(--border-hairline)] px-2 py-1">
              <Button
                variant="ghost"
                size="sm"
                fullWidth
                className="justify-start"
                onClick={() => setShowAllAudit((v) => !v)}
                aria-expanded={showAllAudit}
              >
                {showAllAudit ? "Show recent only" : `Show all ${famAudit.length} decisions`}
              </Button>
            </div>
          ) : null}
        </SettingsGroup>
      )}

      {showMatrix ? (
        <>
          <ProjectSettingsModal
            project={settingsProject}
            onClose={() => setSettingsProjectId(null)}
            onSaveRepoUrl={updateRepoUrl}
            onRename={renameRegistryProject}
            onDelete={removeRegistryProject}
          />
          {addFlow.addProjectModal}
        </>
      ) : null}
    </div>
  );
}

// Live undo-window countdown for an `accepting` proposal (cave-6mdg). Ticks
// once a second; when the deadline passes it fires `onElapsed` exactly once so
// the parent reloads — the proposal now reads `accepted` and the grant shows
// up in the matrix.
function FinalizeCountdown({
  finalizesAt,
  onElapsed,
}: {
  finalizesAt?: string;
  onElapsed: () => void | Promise<void>;
}) {
  const deadline = finalizesAt ? Date.parse(finalizesAt) : NaN;
  const [now, setNow] = useState(() => Date.now());
  const remainingMs = Number.isFinite(deadline) ? deadline - now : 0;
  const elapsed = remainingMs <= 0;

  useEffect(() => {
    if (elapsed) {
      void onElapsed();
      return;
    }
    const timer = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(timer);
    // onElapsed is a stable useCallback in the parent; re-arming on `elapsed`
    // keeps exactly one interval alive and fires the reload once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [elapsed]);

  if (elapsed) return <>Grant finalized</>;
  const seconds = Math.max(1, Math.ceil(remainingMs / 1000));
  return (
    <>
      Accepted — takes effect in {seconds}s. Undo to keep it pending.
    </>
  );
}
